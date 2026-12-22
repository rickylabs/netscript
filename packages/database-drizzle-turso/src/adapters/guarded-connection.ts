import { DbError } from '@netscript/database/contracts';
import type { DbHooks, DbQueryContext } from '@netscript/database-drizzle/hooks';
import type { DbInstrumentation } from '@netscript/database-drizzle/telemetry';
import { drizzle, type SqliteRemoteDatabase } from 'drizzle-orm/sqlite-proxy';
import { mapTursoError } from '../domain/errors.ts';
import type { TursoConnectionPort } from '../ports/connection.ts';

/** Per-dispatch guard verifying transaction lifetime, hooks, telemetry, and error sanitization. */
export interface TursoDispatchGuard {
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
  const match = sqlText.match(/\b(?:FROM|INTO|UPDATE)\s+[`"]?([a-z_][a-z0-9_]*)[`"]?/i);
  return match?.[1] ?? fallback;
}

function hasWhereClause(sqlText: string): boolean {
  return /\bWHERE\b/i.test(sqlText);
}

/**
 * Wrap a `TursoConnectionPort` in a lifetime-fenced async `SqliteRemoteDatabase`
 * via `drizzle-orm/sqlite-proxy`, with hooks, sanitized `DbError` mapping, and nested
 * savepoint transaction routing.
 */
export function createGuardedTursoDatabase(
  connection: TursoConnectionPort,
  guard: TursoDispatchGuard,
): SqliteRemoteDatabase {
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
      throw mapTursoError(error, { target: guard.target, space: guard.space });
    }
  }

  function getRow(
    sqlText: string,
    params: unknown[],
    rowMode?: 'array',
  ): Promise<unknown[] | undefined>;
  function getRow(
    sqlText: string,
    params: unknown[],
    rowMode: 'object',
  ): Promise<Record<string, unknown> | undefined>;
  function getRow(
    sqlText: string,
    params: unknown[],
    rowMode?: 'array' | 'object',
  ): Promise<Record<string, unknown> | undefined>;
  function getRow(
    sqlText: string,
    params: unknown[],
    rowMode?: 'array' | 'object',
  ): Promise<unknown[] | Record<string, unknown> | undefined> {
    return dispatch(sqlText, () => connection.get(sqlText, params, rowMode ?? 'array')) as Promise<
      unknown[] | Record<string, unknown> | undefined
    >;
  }

  function allRows(sqlText: string, params: unknown[], rowMode?: 'array'): Promise<unknown[][]>;
  function allRows(
    sqlText: string,
    params: unknown[],
    rowMode: 'object',
  ): Promise<Record<string, unknown>[]>;
  function allRows(
    sqlText: string,
    params: unknown[],
    rowMode?: 'array' | 'object',
  ): Promise<Record<string, unknown>[]>;
  function allRows(
    sqlText: string,
    params: unknown[],
    rowMode?: 'array' | 'object',
  ): Promise<unknown[][] | Record<string, unknown>[]> {
    return dispatch(sqlText, () => connection.all(sqlText, params, rowMode ?? 'array')) as Promise<
      unknown[][] | Record<string, unknown>[]
    >;
  }

  const db = drizzle({
    get: getRow,
    all: allRows,
    run(sqlText: string, params: unknown[]) {
      return dispatch(sqlText, () => connection.run(sqlText, params));
    },
  });

  Object.defineProperty(db, 'transaction', {
    configurable: true,
    value: <T>(fn: (txDb: SqliteRemoteDatabase) => Promise<T>): Promise<T> => {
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
      ) => {
        execute: (...execArgs: readonly unknown[]) => Promise<unknown>;
        all?: (...execArgs: readonly unknown[]) => Promise<unknown>;
        get?: (...execArgs: readonly unknown[]) => Promise<unknown>;
        run?: (...execArgs: readonly unknown[]) => Promise<unknown>;
        values?: (...execArgs: readonly unknown[]) => Promise<unknown>;
      };
    }
    | undefined;
  if (session && typeof session.prepareQuery === 'function') {
    const origPrepare = session.prepareQuery.bind(session);
    session.prepareQuery = (...args: readonly unknown[]) => {
      const prepared = origPrepare(...args);
      for (const method of ['execute', 'all', 'get', 'run', 'values'] as const) {
        const fn = prepared[method];
        if (typeof fn !== 'function') continue;
        const bound = fn.bind(prepared);
        prepared[method] = async (...execArgs: readonly unknown[]) => {
          try {
            return await bound(...execArgs);
          } catch (error) {
            throw mapTursoError(error, { target: guard.target, space: guard.space });
          }
        };
      }
      return prepared;
    };
  }

  return db;
}
