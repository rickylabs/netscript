import { DbError } from '@netscript/database/contracts';
import type { DbHooks, DbQueryContext } from '@netscript/database-drizzle/hooks';
import type { DbInstrumentation } from '@netscript/database-drizzle/telemetry';
import { drizzle, type NodeMsSqlDatabase } from 'drizzle-orm/node-mssql';
import type mssql from 'mssql';
import { mapMssqlError } from '../domain/errors.ts';

/** Per-dispatch guard verifying transaction lifetime, hooks, telemetry, and RQBv2 gating. */
export interface MssqlDispatchGuard {
  readonly target: string;
  readonly space: string;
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
    /\b(?:FROM|INTO|UPDATE)\s+(?:\[?[a-z_][a-z0-9_]*\]?\.)?\[?([a-z_][a-z0-9_]*)\]?/i,
  );
  return match?.[1] ?? fallback;
}

function hasWhereClause(sqlText: string): boolean {
  return /\bWHERE\b/i.test(sqlText);
}

/**
 * Wrap a `mssql.ConnectionPool` or `mssql.Transaction` in a lifetime-fenced
 * `NodeMsSqlDatabase`, with hook dispatch, sanitized `DbError` mapping, nested
 * `SAVE TRANSACTION` routing, and fail-closed `db.query` RQBv2 refusal.
 */
export function createGuardedMssqlDatabase(
  requestSource: object,
  guard: MssqlDispatchGuard,
): NodeMsSqlDatabase {
  const source = requestSource as Pick<mssql.ConnectionPool, 'request'>;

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
    try {
      const result = await exec();
      guard.hooks?.query('afterQuery', { ...baseCtx, durationMs: performance.now() - start });
      return result;
    } catch (error) {
      guard.hooks?.query('onError', { ...baseCtx, durationMs: performance.now() - start });
      throw mapMssqlError(error, { target: guard.target, space: guard.space });
    }
  }

  const guardedClient: Pick<mssql.ConnectionPool, 'request'> = {
    request(): mssql.Request {
      guard.assertActive();
      const rawReq = source.request();
      return new Proxy(rawReq, {
        get(targetObj, prop, receiver) {
          if (prop === 'query' || prop === 'batch') {
            return (sqlText: string, ...rest: readonly unknown[]) =>
              dispatch(
                String(sqlText ?? ''),
                () =>
                  (Reflect.get(targetObj, prop) as (...a: readonly unknown[]) => Promise<unknown>)
                    .apply(targetObj, [sqlText, ...rest]),
              );
          }
          const value = Reflect.get(targetObj, prop, receiver);
          return typeof value === 'function' ? value.bind(targetObj) : value;
        },
      });
    },
  };

  const db = drizzle({ client: guardedClient, paramsInErrors: false });

  // Fail-closed gate on relational query builder (`db.query.*`) until drizzle-orm@1.0.0 GA verifies MSSQL RQBv2.
  Object.defineProperty(db, 'query', {
    configurable: true,
    get(): never {
      throw new DbError('db.capability.unsupported', {
        target: guard.target,
        space: guard.space,
      });
    },
  });

  Object.defineProperty(db, 'transaction', {
    configurable: true,
    value: <T>(fn: (txDb: NodeMsSqlDatabase) => Promise<T>): Promise<T> => {
      guard.assertActive();
      if (typeof fn !== 'function') {
        throw new DbError('db.tx.context_mismatch', {
          target: guard.target,
          space: guard.space,
        });
      }
      return guard.runNested(() => fn(db));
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
          throw mapMssqlError(error, { target: guard.target, space: guard.space });
        }
      };
      return prepared;
    };
  }

  return db;
}
