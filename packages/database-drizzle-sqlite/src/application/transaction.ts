import { DbError } from '@netscript/database/contracts';
import type { DbTransactionHandle } from '@netscript/database/ports';
import type { DbTransactionScope } from '@netscript/database/runtime';
import type { DbSpaceDescriptor } from '@netscript/database-drizzle';
import type { DbHooks } from '@netscript/database-drizzle/hooks';
import type { DbInstrumentation } from '@netscript/database-drizzle/telemetry';
import { mapSqliteError, resolveSqliteCallbackError } from '../domain/errors.ts';
import type { SqliteConnectionPort } from '../ports/connection.ts';
import type { SqliteDatabaseHandle, SqliteRuntimeAdapters } from './types.ts';

export interface ActiveSqliteTarget {
  readonly target: string;
  readonly connection: SqliteConnectionPort;
  readonly scope: DbTransactionScope;
  readonly hooks?: DbHooks;
  readonly telemetry?: DbInstrumentation;
  readonly defaultOperation?: string;
  readonly spacesById: Map<string, DbSpaceDescriptor>;
  connectedObserved: boolean;
  readonly activeByTx: WeakMap<
    DbTransactionHandle,
    {
      readonly exclusive: SqliteConnectionPort;
      readonly operationName?: string;
    }
  >;
}

export const RUNTIME_SYMBOL: unique symbol = Symbol('netscript.sqlite.runtime');

function getRuntimeCarrier<TDriverDb>(
  db: SqliteDatabaseHandle<Record<string, DbSpaceDescriptor>, TDriverDb>,
): {
  readonly targets: Map<string, ActiveSqliteTarget>;
  readonly spaceTarget: Map<string, string>;
  readonly adapters: SqliteRuntimeAdapters<TDriverDb>;
} {
  const carrier = Reflect.get(db, RUNTIME_SYMBOL) as {
    readonly targets: Map<string, ActiveSqliteTarget>;
    readonly spaceTarget: Map<string, string>;
    readonly adapters: SqliteRuntimeAdapters<TDriverDb>;
  } | undefined;
  if (!carrier) throw new DbError('db.tx.context_mismatch');
  return carrier;
}

/** Unwrap a lifetime-fenced Drizzle SQLite handle inside an active transaction. */
export function unwrapSqliteDrizzle<TDriverDb = unknown>(
  db: SqliteDatabaseHandle<Record<string, DbSpaceDescriptor>, TDriverDb>,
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
      runSqliteTransaction(
        rt,
        [space.id],
        (nestedTx) =>
          nestedWork(
            unwrapSqliteDrizzle<TDriverDb>(db, space, nestedTx, {
              operationName: options?.operationName,
            }),
          ),
        { signal: tx.signal, operationName: options?.operationName },
      ),
  });
}

/** Execute an explicit `BEGIN IMMEDIATE` or nested savepoint transaction on one serialized connection. */
export async function runSqliteTransaction<T>(
  rt: ActiveSqliteTarget,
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
          throw mapSqliteError(error, { target: rt.target, space: spaceIds[0] });
        }
        let result: T;
        try {
          result = await work(nestedTx);
        } catch (error) {
          try {
            await parentActive.exclusive.exec(`ROLLBACK TO SAVEPOINT ${spName}`);
            await parentActive.exclusive.exec(`RELEASE SAVEPOINT ${spName}`);
          } catch {
            // Preserve the originating failure.
          }
          throw resolveSqliteCallbackError(error, { target: rt.target, space: spaceIds[0] });
        }
        try {
          await parentActive.exclusive.exec(`RELEASE SAVEPOINT ${spName}`, nestedTx.signal);
          return result;
        } catch (error) {
          try {
            await parentActive.exclusive.exec(`ROLLBACK TO SAVEPOINT ${spName}`);
            await parentActive.exclusive.exec(`RELEASE SAVEPOINT ${spName}`);
          } catch {
            // Preserve the originating failure.
          }
          throw mapSqliteError(error, { target: rt.target, space: spaceIds[0] });
        }
      },
      options.signal,
    );
  }

  const checkoutStart = performance.now();
  return await rt.connection.withExclusive(async (exclusive) => {
    let committed = false;
    let rolledBack = false;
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
            await exclusive.exec('BEGIN IMMEDIATE', tx.signal);
          } catch (error) {
            throw mapSqliteError(error, { target: rt.target, space: spaceIds[0] });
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
            throw resolveSqliteCallbackError(error, { target: rt.target, space: spaceIds[0] });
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
            throw mapSqliteError(error, {
              target: rt.target,
              space: spaceIds[0],
              commitPhase: true,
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
