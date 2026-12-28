import { DbError } from '@netscript/database/contracts';
import { callbackError, settleTransaction } from '@netscript/database/driver';
import type { DbTransactionHandle } from '@netscript/database/ports';
import type { DbTransactionScope } from '@netscript/database/runtime';
import type { DbSpaceDescriptor } from '@netscript/database-drizzle';
import type { DbHooks } from '@netscript/database-drizzle/hooks';
import type { DbInstrumentation } from '@netscript/database-drizzle/telemetry';
import type { SqliteErrors } from '../domain/errors.ts';
import type { SqliteConnectionPort } from '../ports/connection.ts';
import type { SqliteDatabaseHandle, SqliteRuntimeAdapters } from './types.ts';

export interface ActiveSqliteTarget {
  readonly target: string;
  readonly connection: SqliteConnectionPort;
  readonly scope: DbTransactionScope;
  readonly hooks?: DbHooks;
  readonly telemetry?: DbInstrumentation;
  readonly defaultOperation?: string;
  readonly errors: SqliteErrors;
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
    errors: rt.errors,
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

  const { signal, operationName } = options;
  const space = spaceIds[0]!;
  const location = { target: rt.target, space };

  const existing = rt.scope.current();
  if (existing) {
    const parent = rt.activeByTx.get(existing);
    if (!parent) throw new DbError('db.tx.context_mismatch', { target: rt.target });
    const { exclusive } = parent;
    const savepoint = `ns_sp_${existing.depth + 1}`;
    return await rt.scope.run(exclusive.rawConnection, spaceIds, async (tx) => {
      rt.activeByTx.set(tx, { exclusive, operationName: operationName ?? parent.operationName });
      const begin = { signal: tx.signal, phase: 'begin', space } as const;
      await exclusive.exec(`SAVEPOINT ${savepoint}`, begin);
      try {
        const value = await work(tx);
        await exclusive.exec(`RELEASE SAVEPOINT ${savepoint}`, { signal: tx.signal, space });
        return value;
      } catch (error) {
        try {
          await exclusive.exec(`ROLLBACK TO SAVEPOINT ${savepoint}`);
          await exclusive.exec(`RELEASE SAVEPOINT ${savepoint}`);
        } catch {
          // Preserve the originating failure.
        }
        throw callbackError(error);
      }
    }, signal);
  }

  const checkoutStart = performance.now();
  return await rt.connection.withExclusive(async (exclusive) => {
    try {
      return await settleTransaction<T>({
        signal,
        async run(done) {
          if (!rt.connectedObserved) {
            await rt.hooks?.observe('onConnect', location);
            rt.connectedObserved = true;
          }
          return await rt.scope.run(exclusive.rawConnection, spaceIds, async (tx) => {
            rt.activeByTx.set(tx, { exclusive, operationName });
            await exclusive.exec('BEGIN IMMEDIATE', { signal: tx.signal, phase: 'begin', space });
            exclusive.inTransaction = true;
            return done(await work(tx));
          }, signal);
        },
        commit: () => exclusive.commit({ signal, space }),
        async rollback() {
          if (!exclusive.inTransaction) return false;
          try {
            await exclusive.exec('ROLLBACK');
            return true;
          } catch {
            return false;
          } finally {
            exclusive.inTransaction = false;
          }
        },
        observe: (phase) => Promise.resolve(rt.hooks?.observe(phase, location)),
      });
    } finally {
      rt.telemetry?.useTime(performance.now() - checkoutStart);
    }
  }, { signal, space });
}
