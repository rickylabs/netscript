import type { CommitResult } from '@netscript/database/driver';

/** What a call is for. */
export interface SqliteCallOptions {
  /** Signal of the caller. It ends the wait for the connection, not a running statement. */
  readonly signal?: AbortSignal;
  /** `begin` for a statement that opens a transaction. */
  readonly phase?: 'begin' | 'query';
  /** Registered space, for the `DbError`. */
  readonly space?: string;
}

/**
 * Serialized async connection port bridging `node:sqlite` into Drizzle. Each method rejects with a
 * `DbError` when the driver fails.
 */
export interface SqliteConnectionPort {
  /** Stable opaque handle identity for `DbTransactionScope`. */
  readonly rawConnection: object;
  /** Whether the underlying database has been closed. */
  readonly closed: boolean;
  /** Whether an explicit transaction is currently open on the connection. */
  inTransaction: boolean;
  /** Execute a statement returning zero or more rows (array or object mode). */
  all(
    sqlText: string,
    params: readonly unknown[],
    rowMode?: 'array' | 'object',
    options?: SqliteCallOptions,
  ): Promise<unknown[]>;
  /** Execute a statement returning at most one row (array or object mode). */
  get(
    sqlText: string,
    params: readonly unknown[],
    rowMode?: 'array' | 'object',
    options?: SqliteCallOptions,
  ): Promise<unknown | undefined>;
  /** Execute a mutation statement returning changes metadata. */
  run(
    sqlText: string,
    params: readonly unknown[],
    options?: SqliteCallOptions,
  ): Promise<{ readonly changes: number | bigint; readonly lastInsertRowid: number | bigint }>;
  /** Execute one raw SQL statement (DDL or transaction control). */
  exec(sqlText: string, options?: SqliteCallOptions): Promise<void>;
  /** Send `COMMIT` and describe its result. A refused transaction is rolled back. */
  commit(options?: Omit<SqliteCallOptions, 'phase'>): Promise<CommitResult>;
  /**
   * Run an async critical section (e.g. a transaction) alone on this connection. The connection
   * stays locked until `work` has ended, also after an abort.
   */
  withExclusive<T>(
    work: (exclusive: SqliteConnectionPort) => Promise<T>,
    options?: SqliteCallOptions,
  ): Promise<T>;
  /** Close the database cleanly. Idempotent. */
  close(): Promise<void>;
}
