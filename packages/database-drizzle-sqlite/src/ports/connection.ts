/** Serialized async connection port bridging `node:sqlite` into Drizzle. */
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
    signal?: AbortSignal,
  ): Promise<unknown[]>;
  /** Execute a statement returning at most one row (array or object mode). */
  get(
    sqlText: string,
    params: readonly unknown[],
    rowMode?: 'array' | 'object',
    signal?: AbortSignal,
  ): Promise<unknown | undefined>;
  /** Execute a mutation statement returning changes metadata. */
  run(
    sqlText: string,
    params: readonly unknown[],
    signal?: AbortSignal,
  ): Promise<{ readonly changes: number | bigint; readonly lastInsertRowid: number | bigint }>;
  /** Execute one raw SQL statement (DDL or transaction control). */
  exec(sqlText: string, signal?: AbortSignal): Promise<void>;
  /** Serialize an async critical section (e.g. a transaction) exclusively on this connection. */
  withExclusive<T>(
    work: (exclusive: SqliteConnectionPort) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T>;
  /** Close the database cleanly. Idempotent. */
  close(): Promise<void>;
}
