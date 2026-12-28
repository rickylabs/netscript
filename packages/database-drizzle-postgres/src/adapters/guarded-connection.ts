import { DbError } from '@netscript/database/contracts';
import type { DbQueryContext } from '@netscript/database-drizzle/hooks';
import { type Connection, type PostgresClient, PostgresDatabase } from 'drizzle-orm/postgres';
import { markPostgresDriverError, resolvePostgresError } from '../domain/error-boundary.ts';
import { classifySqlOperation, extractCollection, hasWhereClause } from '../domain/sql-meta.ts';
import type { PostgresClientPort, PostgresPoolPort, PostgresQueryResult } from '../ports/pool.ts';
import {
  type DrizzleDispatchGuard,
  GuardedPostgresSession,
  observedQuery,
  type ParallelDispatchGuard,
} from './guarded-session.ts';
import { compilePreparedQuery, EMPTY_RELATIONS, SHARED_DIALECT } from './prepared-query.ts';

export { compilePreparedQuery };
export type { DrizzleDispatchGuard, ParallelDispatchGuard };

function wrapDriverClient(
  methods: Record<string, unknown>,
  proto: object | null = null,
): PostgresClient {
  return Object.assign(Object.create(proto), methods);
}

/**
 * Wrap a checked-out physical `PostgresClientPort` in a lifetime-fenced `PostgresDatabase`.
 * Shares the stateless JIT-enabled `PgDialect` and uses a concrete client wrapper + `PostgresSession`
 * subclass rather than per-call `Proxy` traps or `drizzle()` re-initialization.
 */
export function createGuardedDrizzleDatabase(
  client: PostgresClientPort,
  guard: DrizzleDispatchGuard,
): PostgresDatabase {
  const rawConn = client.rawConnection as Connection;
  const trackMeta = guard.hooks !== undefined || guard.telemetry !== undefined;

  async function dispatch<T>(
    sqlText: string,
    exec: () => PromiseLike<T>,
    statement?: string,
  ): Promise<T> {
    guard.assertActive();
    guard.onInFlightDelta?.(1);
    if (!trackMeta) {
      try {
        return await exec();
      } catch (error) {
        markPostgresDriverError(error);
        throw resolvePostgresError(error, {
          target: guard.target,
          space: guard.space,
          rlsContext: guard.rlsActive,
          phase: 'query',
          mapError: guard.mapError,
        });
      } finally {
        guard.onInFlightDelta?.(-1);
      }
    }

    const baseCtx: DbQueryContext = {
      target: guard.target,
      space: guard.space,
      operation: classifySqlOperation(sqlText),
      collection: extractCollection(sqlText, guard.space),
      hasWhere: hasWhereClause(sqlText),
    };
    guard.hooks?.query('beforeQuery', baseCtx);
    const start = performance.now();
    try {
      const result = await observedQuery(client, guard, baseCtx, statement, exec);
      guard.hooks?.query('afterQuery', { ...baseCtx, durationMs: performance.now() - start });
      return result;
    } catch (error) {
      guard.hooks?.query('onError', { ...baseCtx, durationMs: performance.now() - start });
      markPostgresDriverError(error);
      throw resolvePostgresError(error, {
        target: guard.target,
        space: guard.space,
        rlsContext: guard.rlsActive,
        phase: 'query',
        mapError: guard.mapError,
      });
    } finally {
      guard.onInFlightDelta?.(-1);
    }
  }

  function runNestedTx(arg1: unknown, arg2?: unknown): Promise<unknown> {
    const fn = typeof arg1 === 'function' ? arg1 : arg2;
    if (typeof fn !== 'function') {
      throw new DbError('db.tx.context_mismatch', { target: guard.target, space: guard.space });
    }
    return guard.runNested(() =>
      (fn as (txClient: PostgresClient) => Promise<unknown>)(guardedClient)
    );
  }

  const guardedClient: PostgresClient = wrapDriverClient({
    query(
      sqlText: string,
      params?: readonly unknown[],
      opts?: Record<string, unknown>,
    ): Promise<unknown> {
      const mergedOpts = guard.signal
        ? { ...(opts ?? {}), signal: guard.signal }
        : (opts ?? undefined);
      return dispatch(
        sqlText,
        () =>
          (rawConn.query as (
            s: string,
            p?: readonly unknown[],
            o?: Record<string, unknown>,
          ) => Promise<unknown>)(sqlText, params ?? [], mergedOpts),
        sqlText,
      );
    },
    bulkInsert(
      table: string,
      columns: Readonly<Record<string, unknown>>,
      rows: readonly unknown[],
      opts?: Record<string, unknown>,
    ): Promise<unknown> {
      const mergedOpts = guard.signal
        ? { ...(opts ?? {}), signal: guard.signal }
        : (opts ?? undefined);
      return dispatch(
        `INSERT INTO ${table}`,
        () =>
          (rawConn.bulkInsert as (
            t: string,
            c: Readonly<Record<string, unknown>>,
            r: readonly unknown[],
            o?: Record<string, unknown>,
          ) => Promise<unknown>)(table, columns, rows, mergedOpts),
      );
    },
    bulkUpdate(
      table: string,
      columns: Readonly<Record<string, unknown>>,
      rows: readonly unknown[],
      opts?: Record<string, unknown>,
    ): Promise<unknown> {
      const mergedOpts = guard.signal
        ? { ...(opts ?? {}), signal: guard.signal }
        : (opts ?? undefined);
      return dispatch(
        `UPDATE ${table} WHERE`,
        () =>
          (rawConn.bulkUpdate as (
            t: string,
            c: Readonly<Record<string, unknown>>,
            r: readonly unknown[],
            o?: Record<string, unknown>,
          ) => Promise<unknown>)(table, columns, rows, mergedOpts),
      );
    },
    transaction(arg1: unknown, arg2?: unknown): Promise<unknown> {
      return runNestedTx(arg1, arg2);
    },
    begin(arg1: unknown, arg2?: unknown): Promise<unknown> {
      return runNestedTx(arg1, arg2);
    },
  });

  const session = new GuardedPostgresSession(guardedClient, client, rawConn, guard);
  const db = new PostgresDatabase(SHARED_DIALECT, session, EMPTY_RELATIONS);
  Object.defineProperty(db, '$client', {
    value: guardedClient,
    configurable: true,
    writable: true,
  });
  return db;
}

/**
 * Create a pool-backed `PostgresDatabase` for `space.parallel(...)` so concurrent fan-out
 * never holds an upfront connection (preventing deadlock on `max: 1` pools).
 */
export function createParallelDrizzleDatabase(
  pool: PostgresPoolPort,
  guard: ParallelDispatchGuard,
): PostgresDatabase {
  const fullGuard: DrizzleDispatchGuard = {
    target: guard.target,
    space: guard.space,
    rlsActive: false,
    txDepth: 0,
    signal: guard.signal,
    hooks: guard.hooks,
    telemetry: guard.telemetry,
    operationName: guard.operationName,
    allowPipeline: false,
    allowParallel: true,
    pool,
    mapError: guard.mapError,
    onInFlightDelta: guard.onInFlightDelta,
    assertActive: guard.assertActive,
    runNested: () =>
      Promise.reject(
        new DbError('db.tx.context_mismatch', { target: guard.target, space: guard.space }),
      ),
  };

  const trackMeta = guard.hooks !== undefined || guard.telemetry !== undefined;
  const poolBackedClient: PostgresClient = wrapDriverClient({
    async query(
      sqlText: string,
      params?: readonly unknown[],
      opts?: Record<string, unknown>,
    ): Promise<unknown> {
      guard.assertActive();
      const ctx: DbQueryContext | undefined = trackMeta
        ? {
          target: guard.target,
          space: guard.space,
          operation: classifySqlOperation(sqlText),
          collection: extractCollection(sqlText, guard.space),
          hasWhere: hasWhereClause(sqlText),
        }
        : undefined;
      if (guard.hooks && ctx) guard.hooks.query('beforeQuery', ctx);
      const start = trackMeta ? performance.now() : 0;
      guard.onInFlightDelta?.(1);
      try {
        const mode = opts?.mode === 'array' ? 'array' as const : 'object' as const;
        const name = typeof opts?.name === 'string' ? opts.name : undefined;
        const shape = opts?.shape;
        let result: PostgresQueryResult<unknown>;
        if (pool.queryPipelined && !guard.telemetry && !guard.signal) {
          result = await pool.queryPipelined(sqlText, params ?? [], {
            mode,
            name,
            shape,
            space: guard.space,
            phase: 'query',
          });
        } else {
          const client = await pool.acquire(guard.signal);
          let retire = false;
          try {
            const run = () =>
              client.query(sqlText, params ?? [], {
                mode,
                name,
                shape,
                signal: guard.signal,
                space: guard.space,
                phase: 'query',
              });
            result = guard.telemetry && ctx
              ? await observedQuery(client, fullGuard, ctx, sqlText, run)
              : await run();
          } catch (err) {
            if (guard.signal?.aborted || client.closed || client.inTransaction) retire = true;
            throw err;
          } finally {
            if (retire || guard.signal?.aborted || client.closed || client.inTransaction) {
              await client.destroy();
            }
            pool.release(client);
          }
        }
        if (guard.hooks && ctx) {
          guard.hooks.query('afterQuery', { ...ctx, durationMs: performance.now() - start });
        }
        return result;
      } catch (error) {
        if (guard.hooks && ctx) {
          guard.hooks.query('onError', { ...ctx, durationMs: performance.now() - start });
        }
        markPostgresDriverError(error);
        throw resolvePostgresError(error, {
          target: guard.target,
          space: guard.space,
          rlsContext: false,
          phase: 'query',
          mapError: guard.mapError,
        });
      } finally {
        guard.onInFlightDelta?.(-1);
      }
    },
    bulkInsert(): never {
      throw new DbError('db.tx.context_mismatch', { target: guard.target, space: guard.space });
    },
    bulkUpdate(): never {
      throw new DbError('db.tx.context_mismatch', { target: guard.target, space: guard.space });
    },
    transaction(): never {
      throw new DbError('db.tx.context_mismatch', { target: guard.target, space: guard.space });
    },
    begin(): never {
      throw new DbError('db.tx.context_mismatch', { target: guard.target, space: guard.space });
    },
  });

  const session = new GuardedPostgresSession(poolBackedClient, undefined, undefined, fullGuard);
  const db = new PostgresDatabase(SHARED_DIALECT, session, EMPTY_RELATIONS);
  Object.defineProperty(db, '$client', {
    value: poolBackedClient,
    configurable: true,
    writable: true,
  });
  return db;
}
