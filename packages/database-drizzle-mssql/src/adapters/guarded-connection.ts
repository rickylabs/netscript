import { DbError } from '@netscript/database/contracts';
import type { DbHooks, DbQueryContext } from '@netscript/database-drizzle/hooks';
import type { DbInstrumentation } from '@netscript/database-drizzle/telemetry';
import { drizzle, type NodeMsSqlDatabase } from 'drizzle-orm/node-mssql';
import type mssql from 'mssql';
import { mapMssqlError, markMssqlDriverError } from '../domain/errors.ts';

const FOR_DIALECT = Symbol.for('@netscript/database-drizzle/telemetry.forDialect');

function bindMssqlTelemetry(
  telemetry: DbInstrumentation | undefined,
): DbInstrumentation | undefined {
  const bind = telemetry && Reflect.get(telemetry, FOR_DIALECT);
  return typeof bind === 'function'
    ? (bind as (dialect: 'mssql') => DbInstrumentation).call(telemetry, 'mssql')
    : telemetry;
}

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
  onAbort?(): void;
  runNested<T>(work: (txDb: NodeMsSqlDatabase) => Promise<T>): Promise<T>;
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

function raceWithAbort<T>(
  work: Promise<T>,
  signal: AbortSignal,
  target: string,
  space: string,
  cancel: () => void,
): Promise<T> {
  if (signal.aborted) {
    cancel();
    work.catch(() => {});
    return Promise.reject(new DbError('db.connection.timeout', { target, space }));
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const handleAbort = () => {
      if (settled) return;
      settled = true;
      cancel();
      reject(new DbError('db.connection.timeout', { target, space }));
    };
    signal.addEventListener('abort', handleAbort, { once: true });
    work.then(
      (val) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', handleAbort);
        resolve(val);
      },
      (err) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', handleAbort);
        reject(err);
      },
    );
  });
}

/**
 * Wrap a `mssql.ConnectionPool` or serialized `mssql.Transaction` in a lifetime-fenced
 * `NodeMsSqlDatabase`, with hook dispatch, telemetry observation, abort/timeout racing,
 * sanitized `DbError` mapping, nested `SAVE TRANSACTION` routing, and fail-closed
 * `db.query` RQBv2 refusal.
 */
export function createGuardedMssqlDatabase(
  requestSource: object,
  guard: MssqlDispatchGuard,
): NodeMsSqlDatabase {
  const source = requestSource as Pick<mssql.ConnectionPool, 'request'>;
  const telemetry = bindMssqlTelemetry(guard.telemetry);

  async function dispatch<T>(
    sqlText: string,
    req: mssql.Request,
    exec: () => Promise<T>,
  ): Promise<T> {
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
    const run = () =>
      raceWithAbort(exec(), guard.signal, guard.target, guard.space, () => {
        try {
          if (typeof req.cancel === 'function') req.cancel();
        } catch {
          // Best-effort cancel.
        }
        guard.onAbort?.();
      });
    try {
      const operationName = telemetry?.operation
        ? telemetry.operation(guard.space, baseCtx.operation, baseCtx.collection)
        : guard.operationName;
      const result = telemetry && operationName
        ? await telemetry.observe(
          operationName,
          {
            rlsActive: false,
            txDepth: guard.txDepth,
            statement: sqlText,
            dialect: 'mssql',
          },
          async () => {
            try {
              return await run();
            } catch (error) {
              // The span of a failed query has the same DbError code that the caller gets.
              throw mapMssqlError(error, { target: guard.target, space: guard.space });
            }
          },
        )
        : await run();
      guard.hooks?.query('afterQuery', { ...baseCtx, durationMs: performance.now() - start });
      return result;
    } catch (error) {
      markMssqlDriverError(error);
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
                targetObj,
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
          throw mapMssqlError(error, { target: guard.target, space: guard.space });
        }
      };
      return prepared;
    };
  }

  return db;
}
