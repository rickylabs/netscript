import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { CommitResult } from '@netscript/database/driver';
import { createSqliteErrors, isSqliteRefusal, type SqliteErrors } from '../domain/errors.ts';
import type { SqliteCallOptions, SqliteConnectionPort } from '../ports/connection.ts';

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
    // Let DatabaseSync surface missing-directory or permission failures.
  }
}

/** Wait for the lock until `signal` aborts, then reject with the reason of the signal. */
function untilAborted(lock: Promise<void>, signal: AbortSignal | undefined): Promise<void> {
  if (!signal) return lock;
  return new Promise<void>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) return abort();
    signal.addEventListener('abort', abort, { once: true });
    void lock.then(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    });
  });
}

function connectionClosed(): Error {
  return Object.assign(new Error('The database is closed.'), { code: 'ERR_SQLITE_CLOSED' });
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
  readonly errors?: SqliteErrors;
}): SqliteConnectionPort {
  const errors = config.errors ?? createSqliteErrors(config.target);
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
    throw errors.translate(error, { phase: 'acquire' });
  }

  let closed = false;
  let inTransaction = false;
  let queue: Promise<void> = Promise.resolve();
  const rawConnection = Object.freeze({ target: config.target });

  /** The one place where an error of a running statement gets its translation. */
  function fail(error: unknown, options: SqliteCallOptions | undefined): Error {
    const { phase = 'query', space, signal } = options ?? {};
    return errors.translate(error, { phase, space, signal });
  }

  /** A statement starts only on an open connection and for a caller that still waits. */
  function assertReady(options: SqliteCallOptions | undefined): void {
    options?.signal?.throwIfAborted();
    if (closed) throw connectionClosed();
  }

  type ArrayModeStatement = ReturnType<DatabaseSync['prepare']> & {
    setReturnArrays?(enabled: boolean): void;
  };

  function directAll(
    sqlText: string,
    params: readonly unknown[],
    rowMode: 'array' | 'object' = 'array',
    options?: SqliteCallOptions,
  ): unknown[] {
    try {
      assertReady(options);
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
      throw fail(error, options);
    }
  }

  function directGet(
    sqlText: string,
    params: readonly unknown[],
    rowMode: 'array' | 'object' = 'array',
    options?: SqliteCallOptions,
  ): unknown | undefined {
    try {
      assertReady(options);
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
      throw fail(error, options);
    }
  }

  function directRun(
    sqlText: string,
    params: readonly unknown[],
    options?: SqliteCallOptions,
  ): { readonly changes: number | bigint; readonly lastInsertRowid: number | bigint } {
    try {
      assertReady(options);
      const stmt = db.prepare(sqlText);
      const result = stmt.run(...normalizeParams(params));
      return {
        changes: result.changes,
        lastInsertRowid: result.lastInsertRowid,
      };
    } catch (error) {
      throw fail(error, options);
    }
  }

  function directExec(sqlText: string, options?: SqliteCallOptions): void {
    try {
      assertReady(options);
      db.exec(sqlText);
    } catch (error) {
      throw fail(error, options);
    }
  }

  function directCommit(site: Omit<SqliteCallOptions, 'phase'> = {}): CommitResult {
    try {
      assertReady(site);
    } catch (error) {
      return errors.commitFailed('not_sent', error, site);
    }
    try {
      db.exec('COMMIT');
      return { outcome: 'committed' };
    } catch (error) {
      let undone = false;
      try {
        // SQLite confirms this only while the transaction is still open, so nothing was written.
        db.exec('ROLLBACK');
        undone = true;
      } catch {
        // SQLite ended the transaction itself.
      }
      const outcome = undone && isSqliteRefusal(error) ? 'refused' : 'unknown';
      return errors.commitFailed(outcome, error, site);
    } finally {
      inTransaction = false;
    }
  }

  function directClose(): void {
    if (closed) return;
    closed = true;
    inTransaction = false;
    try {
      db.close();
    } catch {
      // Idempotent close.
    }
  }

  /** Wait for the connection. The next caller gets it when the returned function has run. */
  async function lock(options?: SqliteCallOptions): Promise<() => void> {
    const previous = queue;
    const { promise, resolve: release } = Promise.withResolvers<void>();
    queue = previous.then(() => promise);
    try {
      await untilAborted(previous, options?.signal);
      return release;
    } catch (error) {
      release();
      throw errors.translate(error, {
        phase: 'acquire',
        space: options?.space,
        signal: options?.signal,
      });
    }
  }

  async function alone<T>(work: () => T | Promise<T>, options?: SqliteCallOptions): Promise<T> {
    const release = await lock(options);
    try {
      return await work();
    } finally {
      release();
    }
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
    all: (sqlText, params, rowMode, options) =>
      Promise.try(directAll, sqlText, params, rowMode, options),
    get: (sqlText, params, rowMode, options) =>
      Promise.try(directGet, sqlText, params, rowMode, options),
    run: (sqlText, params, options) => Promise.try(directRun, sqlText, params, options),
    exec: (sqlText, options) => Promise.try(directExec, sqlText, options),
    commit: (options) => Promise.try(directCommit, options),
    withExclusive: (work) => work(exclusiveView),
    close: () => Promise.try(directClose),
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
    all: (sqlText, params, rowMode, options) =>
      alone(() => directAll(sqlText, params, rowMode, options), options),
    get: (sqlText, params, rowMode, options) =>
      alone(() => directGet(sqlText, params, rowMode, options), options),
    run: (sqlText, params, options) => alone(() => directRun(sqlText, params, options), options),
    exec: (sqlText, options) => alone(() => directExec(sqlText, options), options),
    commit: (options) => alone(() => directCommit(options)),
    withExclusive: (work, options) => alone(() => work(exclusiveView), options),
    close: () => alone(directClose),
  };
}
