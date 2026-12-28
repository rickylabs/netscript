import { DbError } from '@netscript/database/contracts';
import { callbackError, settleTransaction } from '@netscript/database/driver';
import type { DbTransactionHandle } from '@netscript/database/ports';
import type { DbTransactionScope } from '@netscript/database/runtime';
import type { DbSpaceDescriptor } from '@netscript/database-drizzle';
import type { DbHooks } from '@netscript/database-drizzle/hooks';
import type { DbInstrumentation } from '@netscript/database-drizzle/telemetry';
import type { MysqlErrors } from '../domain/errors.ts';
import type { MysqlClientPort, MysqlPoolPort } from '../ports/pool.ts';
import type { MysqlDatabaseHandle, MysqlRuntimeAdapters } from './types.ts';

export interface ActiveMysqlTarget {
  readonly target: string;
  readonly pool: MysqlPoolPort;
  readonly scope: DbTransactionScope;
  readonly hooks?: DbHooks;
  readonly telemetry?: DbInstrumentation;
  readonly defaultOperation?: string;
  readonly errors: MysqlErrors;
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
    errors: rt.errors,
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

function assertSpaces(rt: ActiveMysqlTarget, spaceIds: readonly string[]): void {
  if (!spaceIds.length) {
    throw new DbError('db.tx.context_mismatch', { target: rt.target });
  }
  for (const id of spaceIds) {
    if (!rt.spacesById.has(id)) {
      throw new DbError('db.tx.context_mismatch', { target: rt.target, space: id });
    }
  }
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
    /** The connection must not serve another caller. */
    readonly onRetire: () => void;
  },
): Promise<T> {
  assertSpaces(rt, spaceIds);
  const { rawConnection } = client;
  const { signal, operationName, onRetire } = options;
  const space = spaceIds[0]!;
  const location = { target: rt.target, space };

  return await settleTransaction<T>({
    connection: rawConnection,
    signal,
    async run(done) {
      if (!rt.connectedClients.has(rawConnection)) {
        await rt.hooks?.observe('onConnect', location);
        rt.connectedClients.add(rawConnection);
      }
      return await rt.scope.run(rawConnection, spaceIds, async (tx) => {
        rt.activeByTx.set(tx, { client, operationName });
        await client.query('START TRANSACTION', [], { signal: tx.signal, phase: 'begin', space });
        client.inTransaction = true;
        return done(await work(tx));
      }, signal);
    },
    commit: () => client.commit({ signal, space }),
    async rollback() {
      if (signal?.aborted || client.closed || !client.inTransaction) return false;
      try {
        await client.query('ROLLBACK');
        client.inTransaction = false;
        return true;
      } catch {
        return false;
      }
    },
    retire: onRetire,
    observe: (phase) => Promise.resolve(rt.hooks?.observe(phase, location)),
  });
}

/** Execute an explicit or nested savepoint transaction on one pooled MySQL connection. */
export async function runMysqlTransaction<T>(
  rt: ActiveMysqlTarget,
  spaceIds: readonly string[],
  work: (tx: DbTransactionHandle) => Promise<T>,
  options: { readonly signal?: AbortSignal; readonly operationName?: string } = {},
): Promise<T> {
  assertSpaces(rt, spaceIds);
  const { signal, operationName } = options;
  const space = spaceIds[0]!;

  const existing = rt.scope.current();
  if (existing) {
    const parent = rt.activeByTx.get(existing);
    if (!parent) throw new DbError('db.tx.context_mismatch', { target: rt.target });
    const { client } = parent;
    const savepoint = `ns_sp_${existing.depth + 1}`;
    return await rt.scope.run(client.rawConnection, spaceIds, async (tx) => {
      rt.activeByTx.set(tx, { client, operationName: operationName ?? parent.operationName });
      const begin = { signal: tx.signal, phase: 'begin', space } as const;
      await client.query(`SAVEPOINT ${savepoint}`, [], begin);
      try {
        const value = await work(tx);
        await client.query(`RELEASE SAVEPOINT ${savepoint}`, [], { signal: tx.signal, space });
        return value;
      } catch (error) {
        try {
          await client.query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
          await client.query(`RELEASE SAVEPOINT ${savepoint}`);
        } catch {
          // Without a confirmed rollback, the outer transaction could commit half of this one.
          await client.destroy();
        }
        throw callbackError(error);
      }
    }, signal);
  }

  const checkoutStart = performance.now();
  const client = await rt.pool.acquire(signal);
  let retire = false;
  try {
    return await runMysqlTransactionOnClient(rt, client, spaceIds, work, {
      signal,
      operationName,
      onRetire: () => {
        retire = true;
      },
    });
  } finally {
    if (retire || client.closed || client.inTransaction) await client.destroy();
    rt.pool.release(client);
    rt.telemetry?.useTime(performance.now() - checkoutStart);
  }
}
