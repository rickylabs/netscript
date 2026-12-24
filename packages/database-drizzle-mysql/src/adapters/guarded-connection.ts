import { DbError } from '@netscript/database/contracts';
import type { DbHooks, DbQueryContext } from '@netscript/database-drizzle/hooks';
import type { DbInstrumentation } from '@netscript/database-drizzle/telemetry';
import { drizzle, type MySql2Database } from 'drizzle-orm/mysql2';
import type { Connection } from 'mysql2/promise';
import { mapMysqlError } from '../domain/errors.ts';
import type { MysqlClientPort } from '../ports/pool.ts';

/** Per-dispatch guard verifying transaction lifetime, hooks, telemetry, and error sanitization. */
export interface MysqlDispatchGuard {
  readonly target: string;
  readonly space: string;
  readonly txDepth: number;
  readonly signal: AbortSignal;
  readonly hooks?: DbHooks;
  readonly telemetry?: DbInstrumentation;
  readonly operationName?: string;
  assertActive(): void;
  onAbort?(): void;
  runNested<T>(work: (txDb: MySql2Database) => Promise<T>): Promise<T>;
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
  const match = sqlText.match(/\b(?:FROM|INTO|UPDATE)\s+[`"]?([a-z_][a-z0-9_]*)[`"]?/i);
  return match?.[1] ?? fallback;
}

function hasWhereClause(sqlText: string): boolean {
  return /\bWHERE\b/i.test(sqlText);
}

function extractSqlString(arg: unknown): string {
  if (typeof arg === 'string') return arg;
  if (arg && typeof arg === 'object' && 'sql' in arg && typeof arg.sql === 'string') {
    return arg.sql;
  }
  return '';
}

function raceWithAbort<T>(
  work: Promise<T>,
  signal: AbortSignal,
  target: string,
  space: string,
  onAbort: () => void,
): Promise<T> {
  if (signal.aborted) {
    onAbort();
    work.catch(() => {});
    return Promise.reject(new DbError('db.connection.timeout', { target, space }));
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const handleAbort = () => {
      if (settled) return;
      settled = true;
      onAbort();
      reject(new DbError('db.connection.timeout', { target, space }));
    };
    signal.addEventListener('abort', handleAbort, { once: true });
    work.then(
      (value) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', handleAbort);
        resolve(value);
      },
      (error) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', handleAbort);
        reject(error);
      },
    );
  });
}

/**
 * Wrap a checked-out `MysqlClientPort` in a lifetime-fenced `MySql2Database`
 * with hook dispatch, telemetry observation, abort racing, sanitized `DbError`
 * mapping, and nested savepoint routing.
 */
export function createGuardedMysqlDatabase(
  client: MysqlClientPort,
  guard: MysqlDispatchGuard,
): MySql2Database {
  const rawConn = client.rawConnection as Connection;

  async function dispatch<T>(sqlText: string, exec: () => Promise<T>): Promise<T> {
    guard.assertActive();
    const baseCtx: DbQueryContext = {
      target: guard.target,
      space: guard.space,
      operation: classifySqlOperation(sqlText),
      collection: extractCollection(sqlText, guard.space),
      hasWhere: hasWhereClause(sqlText),
    };
    guard.hooks?.query('beforeQuery', baseCtx);
    const start = performance.now();
    const sanitized = (error: unknown) =>
      mapMysqlError(error, { target: guard.target, space: guard.space });
    // The span of a failed query has the code that the caller gets, or `unknown` for an error without one.
    const run = async () => {
      try {
        return await raceWithAbort(exec(), guard.signal, guard.target, guard.space, () => {
          guard.onAbort?.();
          void client.destroy();
        });
      } catch (error) {
        const mapped = sanitized(error);
        throw mapped.code === 'db.connection.unavailable' ? error : mapped;
      }
    };
    try {
      const operationName = guard.telemetry?.operation
        ? guard.telemetry.operation(guard.space, baseCtx.operation, baseCtx.collection)
        : guard.operationName;
      const result = guard.telemetry && operationName
        ? await guard.telemetry.observe(
          operationName,
          {
            rlsActive: false,
            txDepth: guard.txDepth,
            statement: sqlText,
            dialect: 'mysql',
          },
          run,
        )
        : await run();
      guard.hooks?.query('afterQuery', { ...baseCtx, durationMs: performance.now() - start });
      return result;
    } catch (error) {
      guard.hooks?.query('onError', { ...baseCtx, durationMs: performance.now() - start });
      throw sanitized(error);
    }
  }

  const guardedConn = new Proxy(rawConn, {
    get(targetObj, prop, receiver) {
      if (prop === 'query' || prop === 'execute') {
        return (...args: readonly unknown[]) => {
          const sqlText = extractSqlString(args[0]);
          return dispatch(
            sqlText,
            () =>
              (Reflect.get(targetObj, prop) as (...a: readonly unknown[]) => Promise<unknown>)
                .apply(targetObj, [...args]),
          );
        };
      }
      const value = Reflect.get(targetObj, prop, receiver);
      return typeof value === 'function' ? value.bind(targetObj) : value;
    },
  });

  const db = drizzle({ client: guardedConn });

  Object.defineProperty(db, 'transaction', {
    configurable: true,
    value: <T>(fn: (txDb: MySql2Database) => Promise<T>): Promise<T> => {
      guard.assertActive();
      if (typeof fn !== 'function') {
        throw new DbError('db.tx.context_mismatch', {
          target: guard.target,
          space: guard.space,
        });
      }
      return guard.runNested((txDb) => fn(txDb));
    },
  });

  const session = Reflect.get(db, 'session') as
    | {
      prepareQuery: (
        ...args: readonly unknown[]
      ) => { execute: (...execArgs: readonly unknown[]) => Promise<unknown> };
    }
    | undefined;
  if (session && typeof session.prepareQuery === 'function') {
    const origPrepare = session.prepareQuery.bind(session);
    session.prepareQuery = (...args: readonly unknown[]) => {
      const prepared = origPrepare(...args);
      const origExecute = prepared.execute.bind(prepared);
      prepared.execute = async (...execArgs: readonly unknown[]) => {
        try {
          return await origExecute(...execArgs);
        } catch (error) {
          throw mapMysqlError(error, { target: guard.target, space: guard.space });
        }
      };
      return prepared;
    };
  }

  return db;
}
