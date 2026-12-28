import { DbError } from '@netscript/database/contracts';
import type { DbTransactionHandle } from '@netscript/database/ports';
import type { DbTransactionScope } from '@netscript/database/runtime';
import type { DbSpaceDescriptor } from '@netscript/database-drizzle';
import type { DbHooks } from '@netscript/database-drizzle/hooks';
import type { DbInstrumentation } from '@netscript/database-drizzle/telemetry';
import { mapMysqlError, resolveMysqlCallbackError } from '../domain/errors.ts';
import type { MysqlClientPort, MysqlPoolPort } from '../ports/pool.ts';
import type { MysqlDatabaseHandle, MysqlRuntimeAdapters } from './types.ts';

export interface ActiveMysqlTarget {
  readonly target: string;
  readonly pool: MysqlPoolPort;
  readonly scope: DbTransactionScope;
  readonly hooks?: DbHooks;
  readonly telemetry?: DbInstrumentation;
  readonly defaultOperation?: string;
  readonly spacesById: Map<string, DbSpaceDescriptor>;
  readonly connectedClients: WeakSet<object>;
  readonly activeByTx: WeakMap<
    DbTransactionHandle,
    {
      readonly client: MysqlClientPort;
      readonly operationName?: string;
    }
  >;
}

export const RUNTIME_SYMBOL: unique symbol = Symbol('netscript.mysql.runtime');

function getRuntimeCarrier<TDriverDb>(
  db: MysqlDatabaseHandle<Record<string, DbSpaceDescriptor>, TDriverDb>,
): {
  readonly targets: Map<string, ActiveMysqlTarget>;
  readonly spaceTarget: Map<string, string>;
  readonly adapters: MysqlRuntimeAdapters<TDriverDb>;
} {
  const carrier = Reflect.get(db, RUNTIME_SYMBOL) as {
    readonly targets: Map<string, ActiveMysqlTarget>;
    readonly spaceTarget: Map<string, string>;
    readonly adapters: MysqlRuntimeAdapters<TDriverDb>;
  } | undefined;
  if (!carrier) throw new DbError('db.tx.context_mismatch');
  return carrier;
}

/** Unwrap a lifetime-fenced Drizzle `MySql2Database` for one space inside an active transaction. */
export function unwrapMysqlDrizzle<TDriverDb = unknown>(
  db: MysqlDatabaseHandle<Record<string, DbSpaceDescriptor>, TDriverDb>,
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
  rt.scope.assertActive(tx, active.client.rawConnection, space.id);

  return carrier.adapters.createGuardedDb(active.client, {
    target: targetName,
    space: space.id,
    txDepth: tx.depth,
    signal: tx.signal,
    hooks: rt.hooks,
    telemetry: rt.telemetry,
    operationName: options?.operationName ?? active.operationName ?? rt.defaultOperation,
    assertActive: () => rt.scope.assertActive(tx, active.client.rawConnection, space.id),
    onAbort: () => {
      void active.client.destroy();
    },
    runNested: <T>(nestedWork: (txDb: TDriverDb) => Promise<T>): Promise<T> =>
      runMysqlTransaction(
        rt,
        [space.id],
        (nestedTx) =>
          nestedWork(
            unwrapMysqlDrizzle<TDriverDb>(db, space, nestedTx, {
              operationName: options?.operationName,
            }),
          ),
        { signal: tx.signal, operationName: options?.operationName },
      ),
  });
}

/** Execute `START TRANSACTION` .. `COMMIT` / `ROLLBACK` on an already-acquired connection. */
export async function runMysqlTransactionOnClient<T>(
  rt: ActiveMysqlTarget,
  client: MysqlClientPort,
  spaceIds: readonly string[],
  work: (tx: DbTransactionHandle) => Promise<T>,
  options: {
    readonly signal?: AbortSignal;
    readonly operationName?: string;
    readonly onRetire?: () => void;
  } = {},
): Promise<{ readonly value: T; readonly retire: boolean }> {
  if (!spaceIds.length) {
    throw new DbError('db.tx.context_mismatch', { target: rt.target });
  }
  for (const id of spaceIds) {
    if (!rt.spacesById.has(id)) {
      throw new DbError('db.tx.context_mismatch', { target: rt.target, space: id });
    }
  }

  let retire = false;
  const markRetire = () => {
    retire = true;
    options.onRetire?.();
  };
  let committed = false;
  let rolledBack = false;

  try {
    if (!rt.connectedClients.has(client.rawConnection)) {
      if (rt.hooks) {
        await rt.hooks.observe('onConnect', { target: rt.target, space: spaceIds[0]! });
      }
      rt.connectedClients.add(client.rawConnection);
    }

    const result = await rt.scope.run(
      client.rawConnection,
      spaceIds,
      async (tx) => {
        rt.activeByTx.set(tx, { client, operationName: options.operationName });
        try {
          await client.query('START TRANSACTION', [], tx.signal);
        } catch (error) {
          markRetire();
          throw mapMysqlError(error, { target: rt.target, space: spaceIds[0] });
        }
        client.inTransaction = true;

        let value: T;
        try {
          value = await work(tx);
        } catch (error) {
          if (tx.signal.aborted || options.signal?.aborted || client.closed) {
            markRetire();
          } else if (client.inTransaction) {
            try {
              await client.query('ROLLBACK');
              rolledBack = true;
            } catch {
              markRetire();
            } finally {
              client.inTransaction = false;
            }
          }
          throw resolveMysqlCallbackError(error, { target: rt.target, space: spaceIds[0] });
        }

        if (client.closed) {
          markRetire();
          throw new DbError('db.connection.unavailable', { target: rt.target, space: spaceIds[0] });
        }

        if (tx.signal.aborted || options.signal?.aborted) {
          markRetire();
          throw new DbError('db.connection.timeout', { target: rt.target, space: spaceIds[0] });
        }

        try {
          await client.query('COMMIT', [], tx.signal, true);
          client.inTransaction = false;
          committed = true;
        } catch (error) {
          markRetire();
          client.inTransaction = false;
          throw mapMysqlError(error, { target: rt.target, space: spaceIds[0], commitPhase: true });
        }

        return value;
      },
      options.signal,
    );

    if (committed && rt.hooks) {
      await rt.hooks.observe('afterCommit', { target: rt.target, space: spaceIds[0]! });
    }
    return { value: result, retire };
  } catch (error) {
    if (!committed && !rolledBack && client.inTransaction && !retire) {
      try {
        await client.query('ROLLBACK');
        rolledBack = true;
      } catch {
        markRetire();
      } finally {
        client.inTransaction = false;
      }
    }
    if (rolledBack && rt.hooks) {
      await rt.hooks.observe('afterRollback', { target: rt.target, space: spaceIds[0]! });
    }
    throw error;
  }
}

/** Execute an explicit or nested savepoint transaction on one pooled MySQL connection. */
export async function runMysqlTransaction<T>(
  rt: ActiveMysqlTarget,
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
      parentActive.client.rawConnection,
      spaceIds,
      async (nestedTx) => {
        rt.activeByTx.set(nestedTx, {
          client: parentActive.client,
          operationName: options.operationName ?? parentActive.operationName,
        });
        try {
          await parentActive.client.query(`SAVEPOINT ${spName}`, [], nestedTx.signal);
        } catch (error) {
          throw mapMysqlError(error, { target: rt.target, space: spaceIds[0] });
        }
        let result: T;
        try {
          result = await work(nestedTx);
        } catch (error) {
          try {
            await parentActive.client.query(`ROLLBACK TO SAVEPOINT ${spName}`);
            await parentActive.client.query(`RELEASE SAVEPOINT ${spName}`);
          } catch {
            await parentActive.client.destroy();
          }
          throw resolveMysqlCallbackError(error, { target: rt.target, space: spaceIds[0] });
        }
        try {
          await parentActive.client.query(`RELEASE SAVEPOINT ${spName}`, [], nestedTx.signal);
          return result;
        } catch (error) {
          try {
            await parentActive.client.query(`ROLLBACK TO SAVEPOINT ${spName}`);
            await parentActive.client.query(`RELEASE SAVEPOINT ${spName}`);
          } catch {
            await parentActive.client.destroy();
          }
          throw mapMysqlError(error, { target: rt.target, space: spaceIds[0] });
        }
      },
      options.signal,
    );
  }

  const checkoutStart = performance.now();
  let client: MysqlClientPort;
  try {
    client = await rt.pool.acquire(options.signal);
  } catch (error) {
    throw mapMysqlError(error, { target: rt.target, space: spaceIds[0] });
  }
  let retire = false;
  try {
    const outcome = await runMysqlTransactionOnClient(rt, client, spaceIds, work, {
      ...options,
      onRetire: () => {
        retire = true;
      },
    });
    retire = retire || outcome.retire;
    return outcome.value;
  } catch (error) {
    if (options.signal?.aborted || client.closed || client.inTransaction) {
      retire = true;
    }
    throw error;
  } finally {
    if (retire || options.signal?.aborted || client.closed || client.inTransaction) {
      await client.destroy();
    }
    rt.pool.release(client);
    rt.telemetry?.useTime(performance.now() - checkoutStart);
  }
}
