import { DbError } from '@netscript/database/contracts';
import type { DbOperations, DbTransactionHandle } from '@netscript/database/ports';
import { createTransactionScope } from '@netscript/database/runtime';
import { type DbSpaceDescriptor, orderSpaces } from '@netscript/database-drizzle';
import { postgresCapabilities, resolvePostgresConnection } from '../domain/capabilities.ts';
import { mapPostgresError } from '../domain/errors.ts';
import { targetIdentifier } from '../domain/identifiers.ts';
import { TENANT_ROLE_NAME } from '../domain/principals.ts';
import { assertNoActiveProbe, EFFECT_TX_PROBE_NAME } from '../domain/probes.ts';
import type { PostgresClientPort } from '../ports/pool.ts';
import {
  type ActiveTargetRuntime,
  runTargetTransaction,
  RUNTIME_SYMBOL,
  runTransactionOnClient,
  unwrapPostgresDrizzle,
} from './transaction.ts';
import type {
  PostgresAppDatabaseConfig,
  PostgresDatabaseDefinition,
  PostgresDatabaseHandle,
  PostgresRuntimeAdapters,
  PostgresSpaceHandle,
  PostgresTargetConfig,
  PostgresTargetOptions,
} from './types.ts';

export { unwrapPostgresDrizzle };
export type {
  PostgresAppDatabaseConfig,
  PostgresDatabaseDefinition,
  PostgresDatabaseHandle,
  PostgresRuntimeAdapters,
  PostgresSpaceHandle,
  PostgresTargetConfig,
  PostgresTargetOptions,
};

/** Create a validated PostgreSQL 18 target configuration. */
export function createPostgresTarget(options: PostgresTargetOptions): PostgresTargetConfig {
  if (!options || typeof options !== 'object') {
    throw new TypeError('Expected PostgreSQL target options.');
  }
  if (typeof options.connection !== 'string' && typeof options.connection !== 'function') {
    throw new TypeError('PostgreSQL target requires a connection string or resolver.');
  }
  return Object.freeze({ dialect: 'postgres' as const, options: Object.freeze({ ...options }) });
}

/** Create an L2 PostgreSQL 18 database definition binding explicit targets and spaces. */
export function buildPostgresDatabaseDefinition<
  TSpaces extends Record<string, DbSpaceDescriptor> = Record<string, DbSpaceDescriptor>,
  TDriverDb = unknown,
>(
  config: {
    readonly targets: Readonly<Record<string, PostgresTargetConfig>>;
    readonly spaces: Readonly<Record<string, readonly DbSpaceDescriptor[]>>;
  },
  adapters: PostgresRuntimeAdapters<TDriverDb>,
): PostgresDatabaseDefinition<TSpaces, TDriverDb> {
  const targetNames = Object.keys(config.targets);
  if (targetNames.length === 0) {
    throw new TypeError('defineDatabase requires at least one PostgreSQL target.');
  }
  const orderedByTarget: Record<string, readonly DbSpaceDescriptor[]> = {};
  const spaceTarget = new Map<string, string>();

  for (const name of targetNames) {
    targetIdentifier(name);
    const targetCfg = config.targets[name]!;
    if (targetCfg.dialect !== 'postgres') {
      throw new DbError('db.capability.unsupported', { target: name });
    }
    const targetSpaces = config.spaces[name] ?? [];
    for (const sp of targetSpaces) {
      if (sp.dialect !== 'postgres') {
        throw new DbError('db.capability.unsupported', { target: name, space: sp.id });
      }
      if (spaceTarget.has(sp.id)) {
        throw new TypeError(`Duplicate database space binding: ${sp.id}`);
      }
      spaceTarget.set(sp.id, name);
    }
    orderedByTarget[name] = targetSpaces.length > 0 ? orderSpaces(targetSpaces) : Object.freeze([]);
  }
  for (const bindingTarget of Object.keys(config.spaces)) {
    if (!(bindingTarget in config.targets)) {
      throw new TypeError(`Spaces bound to unknown target: ${bindingTarget}`);
    }
  }

  return Object.freeze({
    connect(): Promise<PostgresDatabaseHandle<TSpaces, TDriverDb>> {
      const primaryTarget = targetNames[0]!;
      const targets = new Map<string, ActiveTargetRuntime>();

      for (const name of targetNames) {
        const cfg = config.targets[name]!.options;
        const url = resolvePostgresConnection(cfg.connection, name);
        const pool = adapters.createPool({
          target: name,
          url,
          max: cfg.max,
          idleTimeoutMillis: cfg.idleTimeoutMillis,
          acquireTimeoutMillis: cfg.acquireTimeoutMillis,
          telemetry: cfg.telemetry,
        });
        const spacesById = new Map<string, DbSpaceDescriptor>();
        for (const sp of orderedByTarget[name]!) spacesById.set(sp.id, sp);

        targets.set(name, {
          target: name,
          pool,
          scope: createTransactionScope(name),
          hooks: cfg.hooks,
          telemetry: cfg.telemetry,
          defaultOperation: cfg.defaultOperation,
          tenantRole: cfg.tenantRole ?? TENANT_ROLE_NAME,
          spacesById,
          connectedClients: new WeakSet(),
          activeByTx: new WeakMap(),
        });
      }

      const spaceHandles: Record<string, PostgresSpaceHandle<object, TDriverDb>> = {};

      const handle: PostgresDatabaseHandle<TSpaces, TDriverDb> = {
        target: primaryTarget,
        capabilities: postgresCapabilities,
        spaces: spaceHandles as PostgresDatabaseHandle<TSpaces, TDriverDb>['spaces'],
        orderedSpaces: Object.freeze({ ...orderedByTarget }),
        async transaction<T>(
          fn: (tx: DbTransactionHandle) => Promise<T>,
          options?: {
            readonly signal?: AbortSignal;
            readonly target?: string;
            readonly spaces?: readonly string[];
          },
        ): Promise<T> {
          const targetName = options?.target ?? primaryTarget;
          const rt = targets.get(targetName);
          if (!rt) throw new DbError('db.tx.context_mismatch', { target: targetName });
          const ids = options?.spaces ?? orderedByTarget[targetName]!.map((s) => s.id);
          return await runTargetTransaction(rt, ids, fn, { signal: options?.signal });
        },
        async withSpaces<T>(
          selectedSpaces: readonly DbSpaceDescriptor[],
          fn: (
            handles: Readonly<Record<string, TDriverDb>>,
            tx: DbTransactionHandle,
          ) => Promise<T>,
          options?: { readonly signal?: AbortSignal; readonly operationName?: string },
        ): Promise<T> {
          if (!selectedSpaces.length) {
            throw new DbError('db.tx.context_mismatch', { target: primaryTarget });
          }
          const resolvedTarget = spaceTarget.get(selectedSpaces[0]!.id);
          if (!resolvedTarget) {
            throw new DbError('db.tx.context_mismatch', { space: selectedSpaces[0]!.id });
          }
          for (const sp of selectedSpaces) {
            if (spaceTarget.get(sp.id) !== resolvedTarget) {
              throw new DbError('db.tx.context_mismatch', {
                target: resolvedTarget,
                space: sp.id,
              });
            }
          }
          const rt = targets.get(resolvedTarget)!;
          return await runTargetTransaction(
            rt,
            selectedSpaces.map((s) => s.id),
            (tx) => {
              const map: Record<string, TDriverDb> = {};
              for (const sp of selectedSpaces) {
                map[sp.id] = unwrapPostgresDrizzle<TDriverDb>(handle, sp, tx, {
                  operationName: options?.operationName,
                });
              }
              return fn(Object.freeze(map), tx);
            },
            { signal: options?.signal, operationName: options?.operationName },
          );
        },
        async checkHealth(
          options?: { readonly timeoutMs?: number; readonly signal?: AbortSignal },
        ): Promise<DbOperations.DbHealthReport> {
          const start = performance.now();
          const rt = targets.get(primaryTarget)!;
          const timeoutMs = options?.timeoutMs ?? 5000;
          const timeoutController = new AbortController();
          const timer = setTimeout(() => timeoutController.abort(), timeoutMs);
          const signal = options?.signal
            ? AbortSignal.any([options.signal, timeoutController.signal])
            : timeoutController.signal;
          let client: PostgresClientPort | undefined;
          let retire = false;
          try {
            client = await rt.pool.acquire(signal);
            await client.query('SELECT 1 AS ok', [], { signal, timeout: timeoutMs });
            return Object.freeze({
              target: primaryTarget,
              healthy: true as const,
              durationMs: performance.now() - start,
            });
          } catch (error) {
            retire = true;
            const mapped = mapPostgresError(error, { target: primaryTarget });
            return Object.freeze({
              target: primaryTarget,
              healthy: false as const,
              code: mapped.code === 'db.connection.timeout'
                ? 'db.connection.timeout' as const
                : 'db.connection.unavailable' as const,
              durationMs: performance.now() - start,
            });
          } finally {
            clearTimeout(timer);
            if (client) {
              if (retire || client.closed || client.inTransaction) await client.destroy();
              rt.pool.release(client);
            }
          }
        },
        snapshotMetrics(): DbOperations.QueryMetricsSnapshot {
          let queries = 0;
          let failures = 0;
          let inFlight = 0;
          let durationMs = 0;
          for (const rt of targets.values()) {
            const snap = rt.telemetry?.snapshotMetrics();
            if (!snap) continue;
            queries += snap.queries;
            failures += snap.failures;
            inFlight += snap.inFlight;
            durationMs += snap.durationMs;
          }
          return Object.freeze({ queries, failures, inFlight, durationMs });
        },
        async close(): Promise<void> {
          await Promise.all(Array.from(targets.values(), (rt) => rt.pool.end()));
        },
        async [Symbol.asyncDispose](): Promise<void> {
          await handle.close();
        },
      };

      Object.defineProperty(handle, RUNTIME_SYMBOL, {
        value: { targets, spaceTarget, adapters },
        enumerable: false,
      });

      for (const [targetName, ordered] of Object.entries(orderedByTarget)) {
        const rt = targets.get(targetName)!;
        for (const descriptor of ordered) {
          spaceHandles[descriptor.id] = Object.freeze({
            descriptor,
            target: targetName,
            async execute<T>(
              work: (drizzleDb: TDriverDb) => Promise<T>,
              execOpts?: { readonly signal?: AbortSignal; readonly operationName?: string },
            ): Promise<T> {
              assertNoActiveProbe(EFFECT_TX_PROBE_NAME, targetName);
              const existingTx = rt.scope.current();
              if (existingTx) {
                const guarded = unwrapPostgresDrizzle<TDriverDb>(handle, descriptor, existingTx, {
                  operationName: execOpts?.operationName,
                });
                return await work(guarded);
              }
              // RLS-enabled spaces automatically wrap standalone calls in a tenant transaction.
              if (descriptor.rls?.enabled) {
                return await runTargetTransaction(
                  rt,
                  [descriptor.id],
                  (tx) =>
                    work(
                      unwrapPostgresDrizzle<TDriverDb>(handle, descriptor, tx, {
                        operationName: execOpts?.operationName,
                      }),
                    ),
                  execOpts,
                );
              }
              const checkoutStart = performance.now();
              const client = await rt.pool.acquire(execOpts?.signal);
              let retire = false;
              const controller = new AbortController();
              const signal = execOpts?.signal
                ? AbortSignal.any([execOpts.signal, controller.signal])
                : controller.signal;
              try {
                if (!rt.connectedClients.has(client.rawConnection)) {
                  if (rt.hooks) {
                    await rt.hooks.observe('onConnect', {
                      target: targetName,
                      space: descriptor.id,
                    });
                  }
                  rt.connectedClients.add(client.rawConnection);
                }
                let live = true;
                const guarded = adapters.createGuardedDb(client, {
                  target: targetName,
                  space: descriptor.id,
                  rlsActive: false,
                  txDepth: 0,
                  signal,
                  hooks: rt.hooks,
                  telemetry: rt.telemetry,
                  operationName: execOpts?.operationName ?? rt.defaultOperation,
                  assertActive: () => {
                    if (!live || signal.aborted) {
                      throw new DbError('db.tx.context_mismatch', {
                        target: targetName,
                        space: descriptor.id,
                      });
                    }
                  },
                  runNested: <R>(nested: () => Promise<R>): Promise<R> => {
                    if (rt.scope.current()) {
                      return runTargetTransaction(rt, [descriptor.id], () => nested(), { signal });
                    }
                    return runTransactionOnClient(rt, client, [descriptor.id], () => nested(), {
                      signal,
                    }).then(
                      (res) => {
                        if (res.retire) retire = true;
                        return res.value;
                      },
                      (err) => {
                        if (client.closed || client.inTransaction) retire = true;
                        throw err;
                      },
                    );
                  },
                });
                try {
                  return await work(guarded);
                } finally {
                  live = false;
                  controller.abort();
                }
              } catch (error) {
                if (execOpts?.signal?.aborted || client.closed || client.inTransaction) {
                  retire = true;
                }
                throw mapPostgresError(error, { target: targetName, space: descriptor.id });
              } finally {
                if (retire || execOpts?.signal?.aborted || client.closed || client.inTransaction) {
                  await client.destroy();
                }
                rt.pool.release(client);
                rt.telemetry?.useTime(performance.now() - checkoutStart);
              }
            },
            pipeline<T>(work: (drizzleDb: TDriverDb) => Promise<T>): Promise<T> {
              assertNoActiveProbe(EFFECT_TX_PROBE_NAME, targetName);
              if (rt.scope.current()) {
                return Promise.reject(
                  new DbError('db.tx.context_mismatch', {
                    target: targetName,
                    space: descriptor.id,
                  }),
                );
              }
              if (descriptor.rls?.enabled) {
                return Promise.reject(
                  new DbError('db.capability.unsupported', {
                    target: targetName,
                    space: descriptor.id,
                  }),
                );
              }
              return spaceHandles[descriptor.id]!.execute(work);
            },
            parallel<T>(work: (drizzleDb: TDriverDb) => Promise<T>): Promise<T> {
              assertNoActiveProbe(EFFECT_TX_PROBE_NAME, targetName);
              if (rt.scope.current()) {
                return Promise.reject(
                  new DbError('db.tx.context_mismatch', {
                    target: targetName,
                    space: descriptor.id,
                  }),
                );
              }
              if (descriptor.rls?.enabled) {
                return Promise.reject(
                  new DbError('db.capability.unsupported', {
                    target: targetName,
                    space: descriptor.id,
                  }),
                );
              }
              return spaceHandles[descriptor.id]!.execute(work);
            },
          });
        }
      }

      return Promise.resolve(Object.freeze(handle));
    },
  });
}
