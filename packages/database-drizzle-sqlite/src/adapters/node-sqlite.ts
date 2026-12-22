import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { DbError } from '@netscript/database/contracts';
import { mapSqliteError } from '../domain/errors.ts';
import type { SqliteConnectionPort } from '../ports/connection.ts';

function normalizeParam(value: unknown): SQLInputValue {
  if (value === null || value === undefined) return null;
  if (
    typeof value === 'string' || typeof value === 'number' || typeof value === 'bigint' ||
    value instanceof Uint8Array
  ) {
    return value;
  }
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (value instanceof Date) return value.toISOString();
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  return String(value);
}

function normalizeParams(params: readonly unknown[]): SQLInputValue[] {
  return params.map(normalizeParam);
}

/**
 * Open a zero-FFI `node:sqlite` (`DatabaseSync`) connection wrapped in a FIFO async
 * serialization queue so concurrent transactions and standalone queries never interleave.
 */
export function openNodeSqliteConnection(config: {
  readonly target: string;
  readonly location: string;
  readonly busyTimeoutMs?: number;
}): SqliteConnectionPort {
  let db: DatabaseSync;
  try {
    db = new DatabaseSync(config.location);
    const busyMs = Math.max(0, Math.floor(config.busyTimeoutMs ?? 5000));
    db.exec(`PRAGMA busy_timeout = ${busyMs}`);
    db.exec('PRAGMA foreign_keys = ON');
    if (config.location !== ':memory:') {
      db.exec('PRAGMA journal_mode = WAL');
    }
  } catch (error) {
    throw mapSqliteError(error, { target: config.target });
  }

  let closed = false;
  let inTransaction = false;
  let queue: Promise<void> = Promise.resolve();
  const rawConnection = Object.freeze({ target: config.target });

  function assertOpen(): void {
    if (closed) {
      throw new DbError('db.connection.unavailable', { target: config.target });
    }
  }

  type ArrayModeStatement = ReturnType<DatabaseSync['prepare']> & {
    setReturnArrays?(enabled: boolean): void;
  };

  function directAll(
    sqlText: string,
    params: readonly unknown[],
    rowMode: 'array' | 'object' = 'array',
  ): unknown[] {
    assertOpen();
    const stmt = db.prepare(sqlText) as ArrayModeStatement;
    if (rowMode === 'array') {
      if (typeof stmt.setReturnArrays === 'function') {
        stmt.setReturnArrays(true);
        return stmt.all(...normalizeParams(params)) as unknown[];
      }
      const rows = stmt.all(...normalizeParams(params)) as Record<string, unknown>[];
      return rows.map((row) => Object.values(row));
    }
    return stmt.all(...normalizeParams(params)) as unknown[];
  }

  function directGet(
    sqlText: string,
    params: readonly unknown[],
    rowMode: 'array' | 'object' = 'array',
  ): unknown | undefined {
    assertOpen();
    const stmt = db.prepare(sqlText) as ArrayModeStatement;
    if (rowMode === 'array') {
      if (typeof stmt.setReturnArrays === 'function') {
        stmt.setReturnArrays(true);
        return stmt.get(...normalizeParams(params));
      }
      const row = stmt.get(...normalizeParams(params)) as Record<string, unknown> | undefined;
      return row ? Object.values(row) : undefined;
    }
    return stmt.get(...normalizeParams(params));
  }

  function directRun(
    sqlText: string,
    params: readonly unknown[],
  ): { readonly changes: number | bigint; readonly lastInsertRowid: number | bigint } {
    assertOpen();
    const stmt = db.prepare(sqlText);
    const result = stmt.run(...normalizeParams(params));
    return {
      changes: result.changes,
      lastInsertRowid: result.lastInsertRowid,
    };
  }

  function directExec(sqlText: string): void {
    assertOpen();
    db.exec(sqlText);
  }

  function enqueue<T>(
    work: () => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    if (signal?.aborted) {
      return Promise.reject(new DbError('db.connection.timeout', { target: config.target }));
    }
    const previous = queue;
    let release!: () => void;
    queue = new Promise<void>((resolve) => {
      release = resolve;
    });
    return previous.then(async () => {
      try {
        if (signal?.aborted) {
          throw new DbError('db.connection.timeout', { target: config.target });
        }
        return await work();
      } finally {
        release();
      }
    });
  }

  const exclusiveView: SqliteConnectionPort = {
    rawConnection,
    get closed() {
      return closed;
    },
    get inTransaction() {
      return inTransaction;
    },
    set inTransaction(value: boolean) {
      inTransaction = value;
    },
    all(sqlText, params, rowMode) {
      return Promise.resolve().then(() => directAll(sqlText, params, rowMode));
    },
    get(sqlText, params, rowMode) {
      return Promise.resolve().then(() => directGet(sqlText, params, rowMode));
    },
    run(sqlText, params) {
      return Promise.resolve().then(() => directRun(sqlText, params));
    },
    exec(sqlText) {
      return Promise.resolve().then(() => directExec(sqlText));
    },
    withExclusive<T>(work: (exclusive: SqliteConnectionPort) => Promise<T>): Promise<T> {
      return work(exclusiveView);
    },
    close() {
      if (!closed) {
        closed = true;
        inTransaction = false;
        try {
          db.close();
        } catch {
          // Idempotent close.
        }
      }
      return Promise.resolve();
    },
  };

  return {
    rawConnection,
    get closed() {
      return closed;
    },
    get inTransaction() {
      return inTransaction;
    },
    set inTransaction(value: boolean) {
      inTransaction = value;
    },
    all(sqlText, params, rowMode) {
      return enqueue(() => Promise.resolve(directAll(sqlText, params, rowMode)));
    },
    get(sqlText, params, rowMode) {
      return enqueue(() => Promise.resolve(directGet(sqlText, params, rowMode)));
    },
    run(sqlText, params) {
      return enqueue(() => Promise.resolve(directRun(sqlText, params)));
    },
    exec(sqlText) {
      return enqueue(() => {
        directExec(sqlText);
        return Promise.resolve();
      });
    },
    withExclusive<T>(
      work: (exclusive: SqliteConnectionPort) => Promise<T>,
      signal?: AbortSignal,
    ): Promise<T> {
      return enqueue(() => work(exclusiveView), signal);
    },
    close() {
      return enqueue(() => exclusiveView.close());
    },
  };
}
