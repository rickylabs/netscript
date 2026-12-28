import { DbError } from '@netscript/database/contracts';
import type { DbTransactionHandle } from '@netscript/database/ports';
import type { DbTransactionScope } from '@netscript/database/runtime';
import type { DbSpaceDescriptor } from '@netscript/database-drizzle';
import type { DbHooks } from '@netscript/database-drizzle/hooks';
import type { DbInstrumentation } from '@netscript/database-drizzle/telemetry';
import { mapMssqlError, resolveMssqlCallbackError } from '../domain/errors.ts';
import type { MssqlPoolPort, MssqlTransactionPort } from '../ports/pool.ts';
import type { MssqlDatabaseHandle, MssqlRuntimeAdapters } from './types.ts';

export interface ActiveMssqlTarget {
  readonly target: string;
  readonly pool: MssqlPoolPort;
  readonly scope: DbTransactionScope;
  readonly hooks?: DbHooks;
  readonly telemetry?: DbInstrumentation;
  readonly defaultOperation?: string;
  readonly spacesById: Map<string, DbSpaceDescriptor>;
  connectedObserved: boolean;
  readonly activeByTx: WeakMap<
    DbTransactionHandle,
    {
      readonly txPort: MssqlTransactionPort;
      readonly operationName?: string;
    }
  >;
}

export const RUNTIME_SYMBOL: unique symbol = Symbol('netscript.mssql.runtime');

function getRuntimeCarrier<TDriverDb>(
  db: MssqlDatabaseHandle<Record<string, DbSpaceDescriptor>, TDriverDb>,
): {
  readonly targets: Map<string, ActiveMssqlTarget>;
  readonly spaceTarget: Map<string, string>;
  readonly adapters: MssqlRuntimeAdapters<TDriverDb>;
} {
  const carrier = Reflect.get(db, RUNTIME_SYMBOL) as {
    readonly targets: Map<string, ActiveMssqlTarget>;
    readonly spaceTarget: Map<string, string>;
    readonly adapters: MssqlRuntimeAdapters<TDriverDb>;
  } | undefined;
  if (!carrier) throw new DbError('db.tx.context_mismatch');
  return carrier;
}

/** Unwrap a lifetime-fenced Drizzle `NodeMsSqlDatabase` inside an active transaction. */
export function unwrapMssqlDrizzle<TDriverDb = unknown>(
  db: MssqlDatabaseHandle<Record<string, DbSpaceDescriptor>, TDriverDb>,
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
  rt.scope.assertActive(tx, active.txPort.rawHandle, space.id);

  return carrier.adapters.createGuardedDb(active.txPort.rawHandle, {
    target: targetName,
    space: space.id,
    txDepth: tx.depth,
    signal: tx.signal,
    hooks: rt.hooks,
    telemetry: rt.telemetry,
    operationName: options?.operationName ?? active.operationName ?? rt.defaultOperation,
    assertActive: () => rt.scope.assertActive(tx, active.txPort.rawHandle, space.id),
    onAbort: () => {
      void active.txPort.retire();
    },
    runNested: <T>(nestedWork: (txDb: TDriverDb) => Promise<T>): Promise<T> =>
      runMssqlTransaction(
        rt,
        [space.id],
        (nestedTx) =>
          nestedWork(
            unwrapMssqlDrizzle<TDriverDb>(db, space, nestedTx, {
              operationName: options?.operationName,
            }),
          ),
        { signal: tx.signal },
      ),
  });
}

/** Execute an explicit `BEGIN TRANSACTION` or nested `SAVE TRANSACTION` block on SQL Server. */
export async function runMssqlTransaction<T>(
  rt: ActiveMssqlTarget,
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
      parentActive.txPort.rawHandle,
      spaceIds,
      async (nestedTx) => {
        rt.activeByTx.set(nestedTx, {
          txPort: parentActive.txPort,
          operationName: options.operationName ?? parentActive.operationName,
        });
        try {
          await parentActive.txPort.batch(`SAVE TRANSACTION ${spName}`, nestedTx.signal);
        } catch (error) {
          throw mapMssqlError(error, { target: rt.target, space: spaceIds[0] });
        }
        try {
          return await work(nestedTx);
        } catch (error) {
          try {
            await parentActive.txPort.batch(`ROLLBACK TRANSACTION ${spName}`);
          } catch {
            await parentActive.txPort.retire();
          }
          throw resolveMssqlCallbackError(error, { target: rt.target, space: spaceIds[0] });
        }
      },
      options.signal,
    );
  }

  if (options.signal?.aborted) {
    throw new DbError('db.connection.timeout', { target: rt.target, space: spaceIds[0] });
  }

  const checkoutStart = performance.now();
  let txPort: MssqlTransactionPort;
  try {
    await rt.pool.ensureConnected(options.signal);
    if (!rt.connectedObserved) {
      if (rt.hooks) {
        await rt.hooks.observe('onConnect', { target: rt.target, space: spaceIds[0]! });
      }
      rt.connectedObserved = true;
    }
    txPort = await rt.pool.beginTransaction(options.signal);
  } catch (error) {
    throw mapMssqlError(error, { target: rt.target, space: spaceIds[0] });
  }
  let committed = false;
  let rolledBack = false;
  try {
    const result = await rt.scope.run(
      txPort.rawHandle,
      spaceIds,
      async (tx) => {
        rt.activeByTx.set(tx, { txPort, operationName: options.operationName });
        let value: T;
        try {
          value = await work(tx);
        } catch (error) {
          if (txPort.active) {
            try {
              await txPort.rollback();
              rolledBack = true;
            } catch {
              await txPort.retire();
            }
          }
          throw resolveMssqlCallbackError(error, { target: rt.target, space: spaceIds[0] });
        }

        if (tx.signal.aborted || options.signal?.aborted) {
          if (txPort.active) {
            try {
              await txPort.rollback();
              rolledBack = true;
            } catch {
              await txPort.retire();
            }
          }
          throw new DbError('db.connection.timeout', { target: rt.target, space: spaceIds[0] });
        }

        try {
          await txPort.commit(tx.signal);
          committed = true;
        } catch (error) {
          await txPort.retire();
          throw mapMssqlError(error, { target: rt.target, space: spaceIds[0], commitPhase: true });
        }

        return value;
      },
      options.signal,
    );

    if (committed && rt.hooks) {
      await rt.hooks.observe('afterCommit', { target: rt.target, space: spaceIds[0]! });
    }
    return result;
  } catch (error) {
    if (!committed && !rolledBack && txPort.active) {
      try {
        await txPort.rollback();
        rolledBack = true;
      } catch {
        await txPort.retire();
      }
    }
    if (rolledBack && rt.hooks) {
      await rt.hooks.observe('afterRollback', { target: rt.target, space: spaceIds[0]! });
    }
    throw error;
  } finally {
    rt.telemetry?.useTime(performance.now() - checkoutStart);
  }
}
