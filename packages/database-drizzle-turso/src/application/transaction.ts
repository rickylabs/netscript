import { DbError } from '@netscript/database/contracts';
import type { DbTransactionHandle } from '@netscript/database/ports';
import type { DbTransactionScope } from '@netscript/database/runtime';
import type { DbSpaceDescriptor } from '@netscript/database-drizzle';
import type { DbHooks } from '@netscript/database-drizzle/hooks';
import type { DbInstrumentation } from '@netscript/database-drizzle/telemetry';
import {
  assertNotWasmDriver,
  normalizeTursoLocalPath,
  normalizeTursoRemoteUrl,
  resolveOptionalToken,
  resolveRequiredString,
} from '../domain/capabilities.ts';
import { mapTursoError, resolveTursoCallbackError } from '../domain/errors.ts';
import type { TursoConnectionPort } from '../ports/connection.ts';
import type { TursoDatabaseHandle, TursoRuntimeAdapters, TursoTargetConfig } from './types.ts';

export function resolveTursoConnectArgs(
  name: string,
  targetCfg: TursoTargetConfig,
): Parameters<TursoRuntimeAdapters['openConnection']>[0] {
  const cfg = targetCfg.options;
  const rawConn = resolveRequiredString(cfg.connection, name);
  assertNotWasmDriver(cfg.driver, rawConn, name);
  if (targetCfg.mode === 'External') {
    return {
      target: name,
      mode: targetCfg.mode,
      location: normalizeTursoRemoteUrl(rawConn, name),
      authToken: resolveOptionalToken(cfg.authToken),
    };
  }
  const location = normalizeTursoLocalPath(rawConn, name);
  if (targetCfg.mode === 'Sync') {
    if (location === ':memory:') throw new DbError('db.capability.unsupported', { target: name });
    return {
      target: name,
      mode: targetCfg.mode,
      location,
      remoteUrl: normalizeTursoRemoteUrl(resolveRequiredString(cfg.sync!.remoteUrl, name), name),
      authToken: resolveOptionalToken(cfg.sync!.authToken ?? cfg.authToken),
      pullOnConnect: cfg.sync?.pullOnConnect,
    };
  }
  return {
    target: name,
    mode: targetCfg.mode,
    location,
    busyTimeoutMs: cfg.busyTimeoutMs,
    multiprocessWal: cfg.multiprocessWal,
  };
}

export interface ActiveTursoTarget {
  readonly target: string;
  readonly connection: TursoConnectionPort;
  readonly scope: DbTransactionScope;
  readonly hooks?: DbHooks;
  readonly telemetry?: DbInstrumentation;
  readonly defaultOperation?: string;
  readonly spacesById: Map<string, DbSpaceDescriptor>;
  connectedObserved: boolean;
  readonly activeByTx: WeakMap<
    DbTransactionHandle,
    {
      readonly exclusive: TursoConnectionPort;
      readonly operationName?: string;
    }
  >;
}

export const RUNTIME_SYMBOL: unique symbol = Symbol('netscript.turso.runtime');

function getRuntimeCarrier<TDriverDb>(
  db: TursoDatabaseHandle<Record<string, DbSpaceDescriptor>, TDriverDb>,
): {
  readonly targets: Map<string, ActiveTursoTarget>;
  readonly spaceTarget: Map<string, string>;
  readonly adapters: TursoRuntimeAdapters<TDriverDb>;
} {
  const carrier = Reflect.get(db, RUNTIME_SYMBOL) as {
    readonly targets: Map<string, ActiveTursoTarget>;
    readonly spaceTarget: Map<string, string>;
    readonly adapters: TursoRuntimeAdapters<TDriverDb>;
  } | undefined;
  if (!carrier) throw new DbError('db.tx.context_mismatch');
  return carrier;
}

export function raceTursoSignal<T>(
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

/** Unwrap a lifetime-fenced Drizzle Turso handle inside an active transaction. */
export function unwrapTursoDrizzle<TDriverDb = unknown>(
  db: TursoDatabaseHandle<Record<string, DbSpaceDescriptor>, TDriverDb>,
  space: DbSpaceDescriptor,
  tx: DbTransactionHandle,
  options?: { readonly operationName?: string },
): TDriverDb {
  const carrier = getRuntimeCarrier(db);
  const targetName = carrier.spaceTarget.get(space.id);
  if (!targetName || tx.target !== targetName) {
    throw new DbError('db.tx.context_mismatch', { target: tx.target, space: space.id });
  }
  const rt = carrier.targets.get(targetName);
  if (!rt) throw new DbError('db.tx.context_mismatch', { target: targetName, space: space.id });
  const active = rt.activeByTx.get(tx);
  if (!active) throw new DbError('db.tx.context_mismatch', { target: targetName, space: space.id });
  rt.scope.assertActive(tx, active.exclusive.rawConnection, space.id);

  return carrier.adapters.createGuardedDb(active.exclusive, {
    target: targetName,
    space: space.id,
    txDepth: tx.depth,
    signal: tx.signal,
    hooks: rt.hooks,
    telemetry: rt.telemetry,
    operationName: options?.operationName ?? active.operationName ?? rt.defaultOperation,
    assertActive: () => rt.scope.assertActive(tx, active.exclusive.rawConnection, space.id),
    runNested: <T>(nestedWork: (txDb: TDriverDb) => Promise<T>): Promise<T> =>
      runTursoTransaction(
        rt,
        [space.id],
        (nestedTx) =>
          nestedWork(
            unwrapTursoDrizzle<TDriverDb>(db, space, nestedTx, {
              operationName: options?.operationName,
            }),
          ),
        { signal: tx.signal, operationName: options?.operationName },
      ),
  });
}

/** Execute an explicit or nested savepoint transaction on one serialized Turso connection. */
export async function runTursoTransaction<T>(
  rt: ActiveTursoTarget,
  spaceIds: readonly string[],
  work: (tx: DbTransactionHandle) => Promise<T>,
  options: { readonly signal?: AbortSignal; readonly operationName?: string } = {},
): Promise<T> {
  if (!spaceIds.length) {
    throw new DbError('db.tx.context_mismatch', { target: rt.target });
  }
  for (const id of spaceIds) {
    if (!rt.spacesById.has(id)) {
      throw new DbError('db.tx.context_mismatch', { target: rt.target, space: id });
    }
  }

  const existing = rt.scope.current();
  if (existing) {
    const parentActive = rt.activeByTx.get(existing);
    if (!parentActive) throw new DbError('db.tx.context_mismatch', { target: rt.target });
    const spName = `ns_sp_${existing.depth + 1}`;
    return await rt.scope.run(
      parentActive.exclusive.rawConnection,
      spaceIds,
      async (nestedTx) => {
        rt.activeByTx.set(nestedTx, {
          exclusive: parentActive.exclusive,
          operationName: options.operationName ?? parentActive.operationName,
        });
        try {
          await parentActive.exclusive.exec(`SAVEPOINT ${spName}`, nestedTx.signal);
        } catch (error) {
          throw mapTursoError(error, {
            target: rt.target,
            space: spaceIds[0],
            mode: parentActive.exclusive.mode,
          });
        }
        let result: T;
        try {
          result = await work(nestedTx);
        } catch (error) {
          try {
            await parentActive.exclusive.exec(`ROLLBACK TO SAVEPOINT ${spName}`);
            await parentActive.exclusive.exec(`RELEASE SAVEPOINT ${spName}`);
          } catch {
            // Preserve originating failure.
          }
          throw resolveTursoCallbackError(error, {
            target: rt.target,
            space: spaceIds[0],
            mode: parentActive.exclusive.mode,
          });
        }
        try {
          await parentActive.exclusive.exec(`RELEASE SAVEPOINT ${spName}`, nestedTx.signal);
          return result;
        } catch (error) {
          try {
            await parentActive.exclusive.exec(`ROLLBACK TO SAVEPOINT ${spName}`);
            await parentActive.exclusive.exec(`RELEASE SAVEPOINT ${spName}`);
          } catch {
            // Preserve originating failure.
          }
          throw mapTursoError(error, {
            target: rt.target,
            space: spaceIds[0],
            mode: parentActive.exclusive.mode,
          });
        }
      },
      options.signal,
    );
  }

  const checkoutStart = performance.now();
  return await rt.connection.withExclusive(async (exclusive) => {
    let committed = false;
    let rolledBack = false;
    const beginSql = exclusive.mode === 'External' ? 'BEGIN' : 'BEGIN IMMEDIATE';
    try {
      if (!rt.connectedObserved) {
        if (rt.hooks) {
          await rt.hooks.observe('onConnect', { target: rt.target, space: spaceIds[0]! });
        }
        rt.connectedObserved = true;
      }
      const value = await rt.scope.run(
        exclusive.rawConnection,
        spaceIds,
        async (tx) => {
          rt.activeByTx.set(tx, { exclusive, operationName: options.operationName });
          try {
            await exclusive.exec(beginSql, tx.signal);
          } catch (error) {
            throw mapTursoError(error, {
              target: rt.target,
              space: spaceIds[0],
              mode: exclusive.mode,
            });
          }
          exclusive.inTransaction = true;
          let outcome: T;
          try {
            outcome = await work(tx);
          } catch (error) {
            if (exclusive.inTransaction) {
              try {
                await exclusive.exec('ROLLBACK');
                rolledBack = true;
              } catch {
                // Preserve the originating caller error even if ROLLBACK fails.
              } finally {
                exclusive.inTransaction = false;
              }
            }
            throw resolveTursoCallbackError(error, {
              target: rt.target,
              space: spaceIds[0],
              mode: exclusive.mode,
            });
          }

          if (exclusive.closed) {
            exclusive.inTransaction = false;
            throw new DbError('db.connection.unavailable', {
              target: rt.target,
              space: spaceIds[0],
            });
          }

          if (tx.signal.aborted || options.signal?.aborted) {
            if (exclusive.inTransaction) {
              try {
                await exclusive.exec('ROLLBACK');
                rolledBack = true;
              } catch {
                // Best-effort rollback on pre-COMMIT abort.
              } finally {
                exclusive.inTransaction = false;
              }
            }
            throw new DbError('db.connection.timeout', { target: rt.target, space: spaceIds[0] });
          }

          try {
            await exclusive.exec('COMMIT', tx.signal);
            exclusive.inTransaction = false;
            committed = true;
          } catch (error) {
            exclusive.inTransaction = false;
            throw mapTursoError(error, {
              target: rt.target,
              space: spaceIds[0],
              commitPhase: true,
              mode: exclusive.mode,
            });
          }
          return outcome;
        },
        options.signal,
      );

      if (committed && rt.hooks) {
        await rt.hooks.observe('afterCommit', { target: rt.target, space: spaceIds[0]! });
      }
      return value;
    } catch (error) {
      if (!committed && !rolledBack && exclusive.inTransaction) {
        try {
          await exclusive.exec('ROLLBACK');
          rolledBack = true;
        } catch {
          // Preserve the originating error.
        } finally {
          exclusive.inTransaction = false;
        }
      }
      if (rolledBack && rt.hooks) {
        await rt.hooks.observe('afterRollback', { target: rt.target, space: spaceIds[0]! });
      }
      throw error;
    } finally {
      rt.telemetry?.useTime(performance.now() - checkoutStart);
    }
  }, options.signal);
}
