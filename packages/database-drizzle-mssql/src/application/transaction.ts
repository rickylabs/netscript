import { DbError } from '@netscript/database/contracts';
import { callbackError, settleTransaction } from '@netscript/database/driver';
import type { DbTransactionHandle } from '@netscript/database/ports';
import type { DbTransactionScope } from '@netscript/database/runtime';
import type { DbSpaceDescriptor } from '@netscript/database-drizzle';
import type { DbHooks } from '@netscript/database-drizzle/hooks';
import type { DbInstrumentation } from '@netscript/database-drizzle/telemetry';
import type { MssqlErrors } from '../domain/errors.ts';
import type { MssqlPoolPort, MssqlTransactionPort } from '../ports/pool.ts';
import type { MssqlDatabaseHandle, MssqlRuntimeAdapters } from './types.ts';

export interface ActiveMssqlTarget {
  readonly target: string;
  readonly pool: MssqlPoolPort;
  readonly scope: DbTransactionScope;
  readonly hooks?: DbHooks;
  readonly telemetry?: DbInstrumentation;
  readonly defaultOperation?: string;
  readonly errors: MssqlErrors;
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
    errors: rt.errors,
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
  const { signal, operationName } = options;
  const space = spaceIds[0]!;
  const location = { target: rt.target, space };

  const existing = rt.scope.current();
  if (existing) {
    const parent = rt.activeByTx.get(existing);
    if (!parent) throw new DbError('db.tx.context_mismatch', { target: rt.target });
    const { txPort } = parent;
    const savepoint = `ns_sp_${existing.depth + 1}`;
    return await rt.scope.run(txPort.rawHandle, spaceIds, async (tx) => {
      rt.activeByTx.set(tx, { txPort, operationName: operationName ?? parent.operationName });
      const begin = { signal: tx.signal, phase: 'begin', space } as const;
      await txPort.batch(`SAVE TRANSACTION ${savepoint}`, begin);
      try {
        return await work(tx);
      } catch (error) {
        try {
          await txPort.batch(`ROLLBACK TRANSACTION ${savepoint}`);
        } catch {
          // Without a confirmed rollback, the outer transaction could commit half of this one.
          await txPort.retire();
        }
        throw callbackError(error);
      }
    }, signal);
  }

  if (signal?.aborted) throw new DbError('db.connection.timeout', location);
  const checkoutStart = performance.now();
  await rt.pool.ensureConnected(signal);
  if (!rt.connectedObserved) {
    await rt.hooks?.observe('onConnect', location);
    rt.connectedObserved = true;
  }
  const txPort = await rt.pool.beginTransaction({ signal, space });
  try {
    return await settleTransaction<T>({
      signal,
      run: (done) =>
        rt.scope.run(txPort.rawHandle, spaceIds, async (tx) => {
          rt.activeByTx.set(tx, { txPort, operationName });
          return done(await work(tx));
        }, signal),
      commit: () => txPort.commit({ signal, space }),
      rollback: () => txPort.rollback(),
      retire: () => txPort.retire(),
      observe: (phase) => Promise.resolve(rt.hooks?.observe(phase, location)),
    });
  } finally {
    rt.telemetry?.useTime(performance.now() - checkoutStart);
  }
}
