import { DbError } from '@netscript/database/contracts';
import type { DbHooks, DbQueryContext } from '@netscript/database-drizzle/hooks';
import type { DbInstrumentation } from '@netscript/database-drizzle/telemetry';
import { type Connection, drizzle, type PostgresDatabase } from 'drizzle-orm/postgres';
import { mapPostgresError } from '../domain/errors.ts';
import type { PostgresClientPort } from '../ports/pool.ts';

/** Per-dispatch guard verifying transaction lifetime, hooks, telemetry, and error sanitization. */
export interface DrizzleDispatchGuard {
  readonly target: string;
  readonly space: string;
  readonly rlsActive: boolean;
  readonly txDepth: number;
  readonly signal: AbortSignal;
  readonly hooks?: DbHooks;
  readonly telemetry?: DbInstrumentation;
  readonly operationName?: string;
  assertActive(): void;
  runNested<T>(work: () => Promise<T>): Promise<T>;
}

function classifySqlOperation(sqlText: string): DbQueryContext['operation'] {
  const head = sqlText.trimStart().slice(0, 16).toUpperCase();
  if (head.startsWith('SELECT') || head.startsWith('WITH')) return 'SELECT';
  if (head.startsWith('INSERT')) return 'INSERT';
  if (head.startsWith('UPDATE')) return 'UPDATE';
  if (head.startsWith('DELETE')) return 'DELETE';
  return 'OTHER';
}

function extractCollection(sqlText: string, fallback: string): string {
  const match = sqlText.match(
    /\b(?:FROM|INTO|UPDATE)\s+(?:"?[a-z_][a-z0-9_]*"?\.)?"?([a-z_][a-z0-9_]*)"?/i,
  );
  return match?.[1] ?? fallback;
}

function hasWhereClause(sqlText: string): boolean {
  return /\bWHERE\b/i.test(sqlText);
}

/** Run a query in its span. Without telemetry, or without a name for the query, only run it. */
function observed<T>(
  client: PostgresClientPort,
  guard: DrizzleDispatchGuard,
  query: DbQueryContext,
  statement: string | undefined,
  exec: () => PromiseLike<T>,
  sanitized: (error: unknown) => DbError,
): PromiseLike<T> {
  const { operationName, rlsActive, txDepth, telemetry } = guard;
  const scope = { rlsActive, txDepth, statement, dialect: 'postgres' } as const;
  if (telemetry?.operation) {
    // The binding of a connection takes one query at a time, and a caller can send several.
    const name = telemetry.operation(query.space, query.operation, query.collection);
    if (!name) return exec();
    return telemetry.observe(name, scope, async () => {
      try {
        return await exec();
      } catch (error) {
        // The span of a failed query has the code that the caller gets, or `unknown` for an error without one.
        const mapped = sanitized(error);
        throw mapped.code === 'db.connection.unavailable' ? error : mapped;
      }
    });
  }
  return operationName ? client.runInstrumented(operationName, scope, exec) : exec();
}

/**
 * Wrap a checked-out physical `PostgresClientPort` in a lifetime-fenced `PostgresDatabase`.
 * Every query verifies `guard.assertActive()`, forwards `guard.signal`, dispatches synchronous
 * hooks, binds per-connection telemetry, and converts driver errors to sanitized `DbError`s.
 */
export function createGuardedDrizzleDatabase(
  client: PostgresClientPort,
  guard: DrizzleDispatchGuard,
): PostgresDatabase {
  const rawConn = client.rawConnection as Connection;

  // A bulk call has no statement of its own. Its `sqlText` only names the command and the table.
  async function dispatch<T>(
    sqlText: string,
    exec: () => PromiseLike<T>,
    statement?: string,
  ): Promise<T> {
    guard.assertActive();
    const operation = classifySqlOperation(sqlText);
    const collection = extractCollection(sqlText, guard.space);
    const baseCtx: DbQueryContext = {
      target: guard.target,
      space: guard.space,
      operation,
      collection,
      hasWhere: hasWhereClause(sqlText),
    };
    const sanitized = (error: unknown) =>
      mapPostgresError(error, {
        target: guard.target,
        space: guard.space,
        rlsContext: guard.rlsActive,
      });
    guard.hooks?.query('beforeQuery', baseCtx);
    const start = performance.now();
    try {
      const result = await observed(client, guard, baseCtx, statement, exec, sanitized);
      guard.hooks?.query('afterQuery', { ...baseCtx, durationMs: performance.now() - start });
      return result;
    } catch (error) {
      guard.hooks?.query('onError', { ...baseCtx, durationMs: performance.now() - start });
      throw sanitized(error);
    }
  }

  const guardedClient = new Proxy(rawConn, {
    get(targetObj, prop, receiver) {
      if (prop === 'query') {
        return (
          sqlText: string,
          params?: readonly unknown[],
          opts?: Record<string, unknown>,
        ) => {
          const mergedOpts = { ...(opts ?? {}), signal: guard.signal };
          return dispatch(
            sqlText,
            () =>
              (targetObj.query as (
                s: string,
                p?: readonly unknown[],
                o?: Record<string, unknown>,
              ) => Promise<unknown>)(sqlText, params ?? [], mergedOpts),
            sqlText,
          );
        };
      }
      if (prop === 'bulkInsert') {
        return (
          table: string,
          columns: Readonly<Record<string, unknown>>,
          rows: readonly unknown[],
          opts?: Record<string, unknown>,
        ) =>
          dispatch(
            `INSERT INTO ${table}`,
            () =>
              (targetObj.bulkInsert as (
                t: string,
                c: Readonly<Record<string, unknown>>,
                r: readonly unknown[],
                o?: Record<string, unknown>,
              ) => Promise<unknown>)(table, columns, rows, {
                ...(opts ?? {}),
                signal: guard.signal,
              }),
          );
      }
      if (prop === 'bulkUpdate') {
        return (
          table: string,
          columns: Readonly<Record<string, unknown>>,
          rows: readonly unknown[],
          opts?: Record<string, unknown>,
        ) =>
          dispatch(
            `UPDATE ${table} WHERE`,
            () =>
              (targetObj.bulkUpdate as (
                t: string,
                c: Readonly<Record<string, unknown>>,
                r: readonly unknown[],
                o?: Record<string, unknown>,
              ) => Promise<unknown>)(table, columns, rows, {
                ...(opts ?? {}),
                signal: guard.signal,
              }),
          );
      }
      if (prop === 'transaction' || prop === 'begin') {
        return (
          arg1: unknown,
          arg2?: unknown,
        ) => {
          const fn = typeof arg1 === 'function' ? arg1 : arg2;
          if (typeof fn !== 'function') {
            throw new DbError('db.tx.context_mismatch', {
              target: guard.target,
              space: guard.space,
            });
          }
          return guard.runNested(() =>
            (fn as (txClient: Connection) => Promise<unknown>)(guardedClient)
          );
        };
      }
      const value = Reflect.get(targetObj, prop, receiver);
      return typeof value === 'function' ? value.bind(targetObj) : value;
    },
  });

  const db = drizzle({ client: guardedClient, paramsInErrors: false });

  // Unwrap DrizzleQueryError on every prepared query so callers always receive sanitized DbError.
  const session = Reflect.get(db, 'session') as
    | {
      prepareQuery: (
        ...args: readonly unknown[]
      ) => { execute: (...execArgs: readonly unknown[]) => Promise<unknown> };
    }
    | undefined;
  if (session && typeof session.prepareQuery === 'function') {
    const origPrepareQuery = session.prepareQuery.bind(session);
    session.prepareQuery = (...args: readonly unknown[]) => {
      const prepared = origPrepareQuery(...args);
      const origExecute = prepared.execute.bind(prepared);
      prepared.execute = async (...execArgs: readonly unknown[]) => {
        try {
          return await origExecute(...execArgs);
        } catch (error) {
          throw mapPostgresError(error, {
            target: guard.target,
            space: guard.space,
            rlsContext: guard.rlsActive,
          });
        }
      };
      return prepared;
    };
  }

  // Prevent root-pool fan-out APIs (`pipeline`, `parallel`) from escaping the scoped transaction.
  const denyFanout = (): never => {
    throw new DbError('db.tx.context_mismatch', {
      target: guard.target,
      space: guard.space,
    });
  };
  Object.defineProperty(db, 'pipeline', { value: denyFanout, configurable: true });
  Object.defineProperty(db, 'parallel', { value: denyFanout, configurable: true });

  return db;
}
