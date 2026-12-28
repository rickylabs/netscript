import { DbError } from '@netscript/database/contracts';
import type { DbOperations, DbTransactionHandle } from '@netscript/database/ports';
import { createTransactionScope } from '@netscript/database/runtime';
import { type DbSpaceDescriptor, orderSpaces } from '@netscript/database-drizzle';
import type { DbInstrumentation } from '@netscript/database-drizzle/telemetry';
import {
  assertNotWasmDriver,
  tursoCapabilities,
  type TursoMode,
  type TursoSyncHandle,
} from '../domain/capabilities.ts';
import { mapTursoError, resolveTursoCallbackError } from '../domain/errors.ts';
import { targetIdentifier } from '../domain/identifiers.ts';
import {
  type ActiveTursoTarget,
  raceTursoSignal,
  resolveTursoConnectArgs,
  RUNTIME_SYMBOL,
  runTursoTransaction,
  unwrapTursoDrizzle,
} from './transaction.ts';
import type {
  TursoAppDatabaseConfig,
  TursoDatabaseDefinition,
  TursoDatabaseHandle,
  TursoRuntimeAdapters,
  TursoSpaceHandle,
  TursoTargetConfig,
  TursoTargetOptions,
} from './types.ts';

const FOR_DIALECT = Symbol.for('@netscript/database-drizzle/telemetry.forDialect');

function bindTursoTelemetry(
  telemetry: DbInstrumentation | undefined,
): DbInstrumentation | undefined {
  const bind = telemetry && Reflect.get(telemetry, FOR_DIALECT);
  return typeof bind === 'function'
    ? (bind as (dialect: 'turso') => DbInstrumentation).call(telemetry, 'turso')
    : telemetry;
}

export { unwrapTursoDrizzle };
export type {
  TursoAppDatabaseConfig,
  TursoDatabaseDefinition,
  TursoDatabaseHandle,
  TursoRuntimeAdapters,
  TursoSpaceHandle,
  TursoTargetConfig,
  TursoTargetOptions,
};

const VALID_MODES = new Set<TursoMode>(['Local', 'Sync', 'External']);

/** Create a validated Turso target configuration, refusing WASM drivers fail-closed. */
export function createTursoTarget(options: TursoTargetOptions): TursoTargetConfig {
  if (!options || typeof options !== 'object') {
    throw new TypeError('Expected Turso target options.');
  }
  const mode: TursoMode = options.mode ?? 'Local';
  if (!VALID_MODES.has(mode)) {
    throw new TypeError(`Invalid Turso mode: ${String(mode)}`);
  }
  assertNotWasmDriver(
    options.driver,
    typeof options.connection === 'string' ? options.connection : undefined,
  );
  if (typeof options.connection !== 'string' && typeof options.connection !== 'function') {
    throw new TypeError('Turso target requires a connection path/URL or resolver.');
  }
  if (mode === 'Sync') {
    if (!options.sync || typeof options.sync !== 'object') {
      throw new TypeError("Turso mode 'Sync' requires an explicit sync policy with remoteUrl.");
    }
    if (
      typeof options.sync.remoteUrl !== 'string' && typeof options.sync.remoteUrl !== 'function'
    ) {
      throw new TypeError("Turso mode 'Sync' requires sync.remoteUrl.");
    }
    assertNotWasmDriver(
      options.driver,
      typeof options.sync.remoteUrl === 'string' ? options.sync.remoteUrl : undefined,
    );
  }
  return Object.freeze({
    dialect: 'turso' as const,
    mode,
    options: Object.freeze({ ...options, mode }),
  });
}

/** Create a multi-target Turso database definition binding explicit targets and spaces. */
export function buildTursoDatabaseDefinition<
  TSpaces extends Record<string, DbSpaceDescriptor> = Record<string, DbSpaceDescriptor>,
  TDriverDb = unknown,
>(
  config: {
    readonly targets: Readonly<Record<string, TursoTargetConfig>>;
    readonly spaces: Readonly<Record<string, readonly DbSpaceDescriptor[]>>;
  },
  adapters: TursoRuntimeAdapters<TDriverDb>,
): TursoDatabaseDefinition<TSpaces, TDriverDb> {
  const targetNames = Object.keys(config.targets);
  if (targetNames.length === 0) {
    throw new TypeError('defineDatabase requires at least one Turso target.');
  }
  const orderedByTarget: Record<string, readonly DbSpaceDescriptor[]> = {};
  const spaceTarget = new Map<string, string>();

  for (const name of targetNames) {
    targetIdentifier(name);
    const targetCfg = config.targets[name]!;
    if (targetCfg.dialect !== 'turso') {
      throw new DbError('db.capability.unsupported', { target: name });
    }
    assertNotWasmDriver(targetCfg.options.driver, undefined, name);
    const targetSpaces = config.spaces[name] ?? [];
    for (const sp of targetSpaces) {
      if (sp.dialect !== 'turso' || sp.rls?.enabled || sp.adoptPublic || sp.extensions.length) {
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
    async connect(): Promise<TursoDatabaseHandle<TSpaces, TDriverDb>> {
      const primaryTarget = targetNames[0]!;
      const targets = new Map<string, ActiveTursoTarget>();
      const syncTargets: Record<string, TursoSyncHandle> = {};

      try {
        for (const name of targetNames) {
          const targetCfg = config.targets[name]!;
          const cfg = targetCfg.options;
          const connection = await adapters.openConnection(
            resolveTursoConnectArgs(name, targetCfg),
          );
          if (connection.sync) syncTargets[name] = connection.sync;

          const spacesById = new Map<string, DbSpaceDescriptor>();
          for (const sp of orderedByTarget[name]!) spacesById.set(sp.id, sp);
          targets.set(name, {
            target: name,
            connection,
            scope: createTransactionScope(name),
            hooks: cfg.hooks,
            telemetry: bindTursoTelemetry(cfg.telemetry),
            defaultOperation: cfg.defaultOperation,
            spacesById,
            connectedObserved: false,
            activeByTx: new WeakMap(),
          });
        }
      } catch (error) {
        await Promise.all(
          Array.from(targets.values(), (rt) => rt.connection.close().catch(() => {})),
        );
        throw error;
      }

      const spaceHandles: Record<string, TursoSpaceHandle<object, TDriverDb>> = {};
      const primaryRuntime = targets.get(primaryTarget)!;
      const frozenSyncTargets = Object.freeze({ ...syncTargets });

      const handle: TursoDatabaseHandle<TSpaces, TDriverDb> = {
        target: primaryTarget,
        mode: primaryRuntime.connection.mode,
        capabilities: tursoCapabilities,
        ...(primaryRuntime.connection.sync ? { sync: primaryRuntime.connection.sync } : {}),
        syncTargets: frozenSyncTargets,
        spaces: spaceHandles as TursoDatabaseHandle<TSpaces, TDriverDb>['spaces'],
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
          return await runTursoTransaction(rt, ids, fn, { signal: options?.signal });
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
          return await runTursoTransaction(
            rt,
            selectedSpaces.map((s) => s.id),
            (tx) => {
              const map: Record<string, TDriverDb> = {};
              for (const sp of selectedSpaces) {
                map[sp.id] = unwrapTursoDrizzle<TDriverDb>(handle, sp, tx, {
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
            await raceTursoSignal(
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
            const mapped = mapTursoError(error, {
              target: primaryTarget,
              mode: rt.connection.mode,
            });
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
                  unwrapTursoDrizzle<TDriverDb>(handle, descriptor, existingTx, {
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
                  runTursoTransaction(
                    rt,
                    [descriptor.id],
                    (nestedTx) =>
                      nested(
                        unwrapTursoDrizzle<TDriverDb>(handle, descriptor, nestedTx, {
                          operationName: execOpts?.operationName,
                        }),
                      ),
                    { signal, operationName: execOpts?.operationName },
                  ),
              });
              try {
                return await work(guarded);
              } catch (error) {
                throw resolveTursoCallbackError(error, {
                  target: targetName,
                  space: descriptor.id,
                  mode: rt.connection.mode,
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

      return Object.freeze(handle);
    },
  });
}
