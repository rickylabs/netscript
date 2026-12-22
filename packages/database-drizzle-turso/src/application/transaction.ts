import { DbError } from '@netscript/database/contracts';
import type { DbTransactionHandle } from '@netscript/database/ports';
import type { DbTransactionScope } from '@netscript/database/runtime';
import type { DbSpaceDescriptor } from '@netscript/database-drizzle';
import type { DbHooks } from '@netscript/database-drizzle/hooks';
import type { DbInstrumentation } from '@netscript/database-drizzle/telemetry';
import { mapTursoError } from '../domain/errors.ts';
import type { TursoConnectionPort } from '../ports/connection.ts';
import type { TursoDatabaseHandle, TursoRuntimeAdapters } from './types.ts';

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
    runNested: <T>(nestedWork: () => Promise<T>): Promise<T> =>
      runTursoTransaction(rt, [space.id], () => nestedWork(), { signal: tx.signal }),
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
        await parentActive.exclusive.exec(`SAVEPOINT ${spName}`);
        try {
          const result = await work(nestedTx);
          await parentActive.exclusive.exec(`RELEASE SAVEPOINT ${spName}`);
          return result;
        } catch (error) {
          try {
            await parentActive.exclusive.exec(`ROLLBACK TO SAVEPOINT ${spName}`);
            await parentActive.exclusive.exec(`RELEASE SAVEPOINT ${spName}`);
          } catch {
            // Preserve originating failure.
          }
          throw mapTursoError(error, { target: rt.target, space: spaceIds[0] });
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
          await exclusive.exec(beginSql);
          exclusive.inTransaction = true;
          let outcome: T;
          try {
            outcome = await work(tx);
          } catch (error) {
            if (exclusive.inTransaction) {
              try {
                await exclusive.exec('ROLLBACK');
                rolledBack = true;
              } finally {
                exclusive.inTransaction = false;
              }
            }
            throw mapTursoError(error, { target: rt.target, space: spaceIds[0] });
          }

          if (tx.signal.aborted || options.signal?.aborted) {
            if (exclusive.inTransaction) {
              try {
                await exclusive.exec('ROLLBACK');
                rolledBack = true;
              } finally {
                exclusive.inTransaction = false;
              }
            }
            throw new DbError('db.connection.timeout', { target: rt.target, space: spaceIds[0] });
          }

          try {
            await exclusive.exec('COMMIT');
            exclusive.inTransaction = false;
            committed = true;
          } catch (error) {
            exclusive.inTransaction = false;
            throw mapTursoError(error, {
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
