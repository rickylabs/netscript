import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { DbError } from '@netscript/database/contracts';
import { mapSqliteError, markSqliteDriverError } from '../domain/errors.ts';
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

function ensureParentDirSync(location: string): void {
  if (location === ':memory:' || location.startsWith('file:')) return;
  const slash = Math.max(location.lastIndexOf('/'), location.lastIndexOf('\\'));
  if (slash <= 0) return;
  const dir = location.slice(0, slash);
  if (!dir || dir === '.' || /^[a-zA-Z]:$/.test(dir)) return;
  try {
    Deno.mkdirSync(dir, { recursive: true });
  } catch {
    // Let DatabaseSync surface missing-directory or permission failures via mapSqliteError.
  }
}

function raceWithAbort<T>(
  work: Promise<T>,
  signal: AbortSignal | undefined,
  target: string,
): Promise<T> {
  if (!signal) return work;
  if (signal.aborted) {
    work.catch(() => {});
    return Promise.reject(new DbError('db.connection.timeout', { target }));
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      reject(new DbError('db.connection.timeout', { target }));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    work.then(
      (value) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

function isSqliteBusyError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const errcode = Reflect.get(error, 'errcode');
  if (errcode === 5 || errcode === 6) return true;
  const errstr = String(Reflect.get(error, 'errstr') ?? '');
  const code = String(Reflect.get(error, 'code') ?? '');
  const message = String(Reflect.get(error, 'message') ?? '');
  return /SQLITE_BUSY|SQLITE_LOCKED|database is locked|database table is locked/i.test(
    `${code} ${errstr} ${message}`,
  );
}

function sleepSync(ms: number): void {
  const sab = new Int32Array(new SharedArrayBuffer(4));
  Atomics.wait(sab, 0, 0, ms);
}

/**
 * Open a zero-FFI `node:sqlite` (`DatabaseSync`) connection wrapped in a FIFO async
 * serialization queue so concurrent transactions and standalone queries never interleave.
 */
export function openNodeSqliteConnection(config: {
  readonly target: string;
  readonly location: string;
  readonly busyTimeoutMs?: number;
  readonly readOnly?: boolean;
}): SqliteConnectionPort {
  let db: DatabaseSync;
  try {
    if (config.readOnly) {
      db = config.location === ':memory:'
        ? new DatabaseSync(':memory:')
        : new DatabaseSync(config.location, { readOnly: true });
      const busyMs = Math.max(0, Math.floor(config.busyTimeoutMs ?? 5000));
      db.exec(`PRAGMA busy_timeout = ${busyMs}`);
      db.exec('PRAGMA query_only = ON');
    } else {
      ensureParentDirSync(config.location);
      db = new DatabaseSync(config.location);
      try {
        const busyMs = Math.max(0, Math.floor(config.busyTimeoutMs ?? 5000));
        const deadline = Date.now() + Math.min(Math.max(busyMs, 250), 5000);
        db.exec(`PRAGMA busy_timeout = ${busyMs}`);
        db.exec('PRAGMA foreign_keys = ON');
        if (config.location !== ':memory:') {
          // Retry transient SQLITE_BUSY during initial WAL transition across concurrent processes,
          // and skip the write-lock switch entirely once the database is already in WAL mode.
          for (let attempt = 0;; attempt++) {
            try {
              const row = db.prepare('PRAGMA journal_mode').get() as
                | { readonly journal_mode?: string }
                | undefined;
              if (String(row?.journal_mode ?? '').toLowerCase() !== 'wal') {
                db.exec('PRAGMA journal_mode = WAL');
              }
              break;
            } catch (error) {
              if (!isSqliteBusyError(error) || Date.now() >= deadline) {
                throw error;
              }
              sleepSync(Math.min(15 * (attempt + 1), 100));
            }
          }
        }
      } catch (error) {
        try {
          db.close();
        } catch {
          // Preserve root error.
        }
        throw error;
      }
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
    try {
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
    } catch (error) {
      markSqliteDriverError(error);
      throw mapSqliteError(error, { target: config.target });
    }
  }

  function directGet(
    sqlText: string,
    params: readonly unknown[],
    rowMode: 'array' | 'object' = 'array',
  ): unknown | undefined {
    assertOpen();
    try {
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
    } catch (error) {
      markSqliteDriverError(error);
      throw mapSqliteError(error, { target: config.target });
    }
  }

  function directRun(
    sqlText: string,
    params: readonly unknown[],
  ): { readonly changes: number | bigint; readonly lastInsertRowid: number | bigint } {
    assertOpen();
    try {
      const stmt = db.prepare(sqlText);
      const result = stmt.run(...normalizeParams(params));
      return {
        changes: result.changes,
        lastInsertRowid: result.lastInsertRowid,
      };
    } catch (error) {
      markSqliteDriverError(error);
      throw mapSqliteError(error, { target: config.target });
    }
  }

  function directExec(sqlText: string): void {
    assertOpen();
    try {
      db.exec(sqlText);
    } catch (error) {
      markSqliteDriverError(error);
      throw mapSqliteError(error, { target: config.target });
    }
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
    const run = previous.then(async () => {
      try {
        if (signal?.aborted) {
          throw new DbError('db.connection.timeout', { target: config.target });
        }
        return await raceWithAbort(work(), signal, config.target);
      } finally {
        release();
      }
    });
    return raceWithAbort(run, signal, config.target);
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
    all(sqlText, params, rowMode, signal) {
      if (signal?.aborted) {
        return Promise.reject(new DbError('db.connection.timeout', { target: config.target }));
      }
      return Promise.resolve().then(() => directAll(sqlText, params, rowMode));
    },
    get(sqlText, params, rowMode, signal) {
      if (signal?.aborted) {
        return Promise.reject(new DbError('db.connection.timeout', { target: config.target }));
      }
      return Promise.resolve().then(() => directGet(sqlText, params, rowMode));
    },
    run(sqlText, params, signal) {
      if (signal?.aborted) {
        return Promise.reject(new DbError('db.connection.timeout', { target: config.target }));
      }
      return Promise.resolve().then(() => directRun(sqlText, params));
    },
    exec(sqlText, signal) {
      if (signal?.aborted) {
        return Promise.reject(new DbError('db.connection.timeout', { target: config.target }));
      }
      return Promise.resolve().then(() => directExec(sqlText));
    },
    withExclusive<T>(
      work: (exclusive: SqliteConnectionPort) => Promise<T>,
      signal?: AbortSignal,
    ): Promise<T> {
      return raceWithAbort(work(exclusiveView), signal, config.target);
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
    all(sqlText, params, rowMode, signal) {
      return enqueue(() => Promise.resolve(directAll(sqlText, params, rowMode)), signal);
    },
    get(sqlText, params, rowMode, signal) {
      return enqueue(() => Promise.resolve(directGet(sqlText, params, rowMode)), signal);
    },
    run(sqlText, params, signal) {
      return enqueue(() => Promise.resolve(directRun(sqlText, params)), signal);
    },
    exec(sqlText, signal) {
      return enqueue(() => {
        directExec(sqlText);
        return Promise.resolve();
      }, signal);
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
