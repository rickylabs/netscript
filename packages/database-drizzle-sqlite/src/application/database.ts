import { DbError } from '@netscript/database/contracts';
import type { DbOperations, DbTransactionHandle } from '@netscript/database/ports';
import { createTransactionScope } from '@netscript/database/runtime';
import { type DbSpaceDescriptor, orderSpaces } from '@netscript/database-drizzle';
import type { DbInstrumentation } from '@netscript/database-drizzle/telemetry';
import { resolveSqliteLocation, sqliteCapabilities } from '../domain/capabilities.ts';
import { mapSqliteError, resolveSqliteCallbackError } from '../domain/errors.ts';
import { targetIdentifier } from '../domain/identifiers.ts';
import {
  type ActiveSqliteTarget,
  runSqliteTransaction,
  RUNTIME_SYMBOL,
  unwrapSqliteDrizzle,
} from './transaction.ts';
import type {
  SqliteAppDatabaseConfig,
  SqliteDatabaseDefinition,
  SqliteDatabaseHandle,
  SqliteRuntimeAdapters,
  SqliteSpaceHandle,
  SqliteTargetConfig,
  SqliteTargetOptions,
} from './types.ts';

const FOR_DIALECT = Symbol.for('@netscript/database-drizzle/telemetry.forDialect');

function bindSqliteTelemetry(
  telemetry: DbInstrumentation | undefined,
): DbInstrumentation | undefined {
  const bind = telemetry && Reflect.get(telemetry, FOR_DIALECT);
  return typeof bind === 'function'
    ? (bind as (dialect: 'sqlite') => DbInstrumentation).call(telemetry, 'sqlite')
    : telemetry;
}

export { unwrapSqliteDrizzle };
export type {
  SqliteAppDatabaseConfig,
  SqliteDatabaseDefinition,
  SqliteDatabaseHandle,
  SqliteRuntimeAdapters,
  SqliteSpaceHandle,
  SqliteTargetConfig,
  SqliteTargetOptions,
};

function raceWithSignal<T>(
  work: Promise<T>,
  signal: AbortSignal,
  target: string,
): Promise<T> {
  if (signal.aborted) {
    work.catch(() => {});
    return Promise.reject(new DbError('db.connection.timeout', { target }));
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      reject(new DbError('db.connection.timeout', { target }));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    work.then(
      (value) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

/** Create a validated SQLite target configuration. */
export function createSqliteTarget(options: SqliteTargetOptions): SqliteTargetConfig {
  if (!options || typeof options !== 'object') {
    throw new TypeError('Expected SQLite target options.');
  }
  if (typeof options.connection !== 'string' && typeof options.connection !== 'function') {
    throw new TypeError('SQLite target requires a connection path or resolver.');
  }
  return Object.freeze({ dialect: 'sqlite' as const, options: Object.freeze({ ...options }) });
}

/** Create a multi-target SQLite database definition binding explicit targets and spaces. */
export function buildSqliteDatabaseDefinition<
  TSpaces extends Record<string, DbSpaceDescriptor> = Record<string, DbSpaceDescriptor>,
  TDriverDb = unknown,
>(
  config: {
    readonly targets: Readonly<Record<string, SqliteTargetConfig>>;
    readonly spaces: Readonly<Record<string, readonly DbSpaceDescriptor[]>>;
  },
  adapters: SqliteRuntimeAdapters<TDriverDb>,
): SqliteDatabaseDefinition<TSpaces, TDriverDb> {
  const targetNames = Object.keys(config.targets);
  if (targetNames.length === 0) {
    throw new TypeError('defineDatabase requires at least one SQLite target.');
  }
  const orderedByTarget: Record<string, readonly DbSpaceDescriptor[]> = {};
  const spaceTarget = new Map<string, string>();

  for (const name of targetNames) {
    targetIdentifier(name);
    const targetCfg = config.targets[name]!;
    if (targetCfg.dialect !== 'sqlite') {
      throw new DbError('db.capability.unsupported', { target: name });
    }
    const targetSpaces = config.spaces[name] ?? [];
    for (const sp of targetSpaces) {
      if (sp.dialect !== 'sqlite' || sp.rls?.enabled || sp.adoptPublic || sp.extensions.length) {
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
    connect(): Promise<SqliteDatabaseHandle<TSpaces, TDriverDb>> {
      const primaryTarget = targetNames[0]!;
      const targets = new Map<string, ActiveSqliteTarget>();

      for (const name of targetNames) {
        const cfg = config.targets[name]!.options;
        const location = resolveSqliteLocation(cfg.connection, name);
        const connection = adapters.openConnection({
          target: name,
          location,
          busyTimeoutMs: cfg.busyTimeoutMs,
          readOnly: cfg.readOnly,
        });
        const spacesById = new Map<string, DbSpaceDescriptor>();
        for (const sp of orderedByTarget[name]!) spacesById.set(sp.id, sp);
        targets.set(name, {
          target: name,
          connection,
          scope: createTransactionScope(name),
          hooks: cfg.hooks,
          telemetry: bindSqliteTelemetry(cfg.telemetry),
          defaultOperation: cfg.defaultOperation,
          spacesById,
          connectedObserved: false,
          activeByTx: new WeakMap(),
        });
      }

      const spaceHandles: Record<string, SqliteSpaceHandle<object, TDriverDb>> = {};

      const handle: SqliteDatabaseHandle<TSpaces, TDriverDb> = {
        target: primaryTarget,
        capabilities: sqliteCapabilities,
        spaces: spaceHandles as SqliteDatabaseHandle<TSpaces, TDriverDb>['spaces'],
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
          return await runSqliteTransaction(rt, ids, fn, { signal: options?.signal });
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
          return await runSqliteTransaction(
            rt,
            selectedSpaces.map((s) => s.id),
            (tx) => {
              const map: Record<string, TDriverDb> = {};
              for (const sp of selectedSpaces) {
                map[sp.id] = unwrapSqliteDrizzle<TDriverDb>(handle, sp, tx, {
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
          try {
            if (signal.aborted) {
              throw new DbError('db.connection.timeout', { target: primaryTarget });
            }
            await raceWithSignal(
              rt.connection.get('SELECT 1 AS ok', [], 'object', signal),
              signal,
              primaryTarget,
            );
            return Object.freeze({
              target: primaryTarget,
              healthy: true as const,
              durationMs: performance.now() - start,
            });
          } catch (error) {
            const mapped = mapSqliteError(error, { target: primaryTarget });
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
          await Promise.all(Array.from(targets.values(), (rt) => rt.connection.close()));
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
              const existingTx = rt.scope.current();
              if (existingTx) {
                return await work(
                  unwrapSqliteDrizzle<TDriverDb>(handle, descriptor, existingTx, {
                    operationName: execOpts?.operationName,
                  }),
                );
              }
              const checkoutStart = performance.now();
              const controller = new AbortController();
              const signal = execOpts?.signal
                ? AbortSignal.any([execOpts.signal, controller.signal])
                : controller.signal;
              if (!rt.connectedObserved) {
                if (rt.hooks) {
                  await rt.hooks.observe('onConnect', {
                    target: targetName,
                    space: descriptor.id,
                  });
                }
                rt.connectedObserved = true;
              }
              let live = true;
              const guarded = adapters.createGuardedDb(rt.connection, {
                target: targetName,
                space: descriptor.id,
                txDepth: 0,
                signal,
                hooks: rt.hooks,
                telemetry: rt.telemetry,
                operationName: execOpts?.operationName ?? rt.defaultOperation,
                assertActive: () => {
                  if (!live || signal.aborted || rt.connection.closed) {
                    throw new DbError('db.tx.context_mismatch', {
                      target: targetName,
                      space: descriptor.id,
                    });
                  }
                },
                runNested: <R>(nested: (txDb: TDriverDb) => Promise<R>): Promise<R> =>
                  runSqliteTransaction(
                    rt,
                    [descriptor.id],
                    (nestedTx) =>
                      nested(
                        unwrapSqliteDrizzle<TDriverDb>(handle, descriptor, nestedTx, {
                          operationName: execOpts?.operationName,
                        }),
                      ),
                    { signal, operationName: execOpts?.operationName },
                  ),
              });
              try {
                return await work(guarded);
              } catch (error) {
                throw resolveSqliteCallbackError(error, {
                  target: targetName,
                  space: descriptor.id,
                });
              } finally {
                live = false;
                controller.abort();
                rt.telemetry?.useTime(performance.now() - checkoutStart);
              }
            },
            pipeline<T>(): Promise<T> {
              return Promise.reject(
                new DbError('db.capability.unsupported', {
                  target: targetName,
                  space: descriptor.id,
                }),
              );
            },
            parallel<T>(): Promise<T> {
              return Promise.reject(
                new DbError('db.capability.unsupported', {
                  target: targetName,
                  space: descriptor.id,
                }),
              );
            },
          });
        }
      }

      return Promise.resolve(Object.freeze(handle));
    },
  });
}
