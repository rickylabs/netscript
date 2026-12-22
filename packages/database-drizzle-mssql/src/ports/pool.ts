/** Active SQL Server transaction pinned to one physical TDS connection. */
export interface MssqlTransactionPort {
  /** Underlying serialized `mssql.Transaction` request facade for `DbTransactionScope` identity & Drizzle requests. */
  readonly rawHandle: object;
  /** Whether this transaction is still active. */
  readonly active: boolean;
  /** Execute a raw SQL batch on the pinned transaction connection (e.g. savepoints). */
  batch<T = Record<string, unknown>>(
    sqlText: string,
    signal?: AbortSignal,
  ): Promise<readonly T[]>;
  /** Commit the transaction. */
  commit(signal?: AbortSignal): Promise<void>;
  /** Roll back the transaction; retires the physical connection if rollback fails. */
  rollback(): Promise<void>;
  /** Cancel any in-flight request and forcibly retire the physical TDS connection. */
  retire(): Promise<void>;
}

/** Narrow pool port managing SQL Server connection pools and pinned transactions. */
export interface MssqlPoolPort {
  /** Underlying `mssql.ConnectionPool` object for Drizzle standalone queries. */
  readonly rawPool: object;
  /** Whether the pool has been closed. */
  readonly closed: boolean;
  /** Ensure the underlying pool is connected before dispatching queries. */
  ensureConnected(signal?: AbortSignal): Promise<void>;
  /** Execute a simple parameterized or batch query on the pool with optional abort racing. */
  query<T = Record<string, unknown>>(
    sqlText: string,
    params?: Readonly<Record<string, unknown>>,
    signal?: AbortSignal,
  ): Promise<readonly T[]>;
  /** Begin a new pinned `mssql.Transaction` on this pool. */
  beginTransaction(signal?: AbortSignal): Promise<MssqlTransactionPort>;
  /** Close all connections in the pool. Safe to call repeatedly. */
  close(): Promise<void>;
}
