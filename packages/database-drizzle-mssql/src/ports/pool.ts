/** Active SQL Server transaction pinned to one physical TDS connection. */
export interface MssqlTransactionPort {
  /** Underlying `mssql.Transaction` object for `DbTransactionScope` identity & Drizzle requests. */
  readonly rawHandle: object;
  /** Whether this transaction is still active. */
  readonly active: boolean;
  /** Execute a raw SQL batch on the pinned transaction connection (e.g. savepoints). */
  batch<T = Record<string, unknown>>(sqlText: string): Promise<readonly T[]>;
  /** Commit the transaction. */
  commit(): Promise<void>;
  /** Roll back the transaction. */
  rollback(): Promise<void>;
}

/** Narrow pool port managing SQL Server connection pools and pinned transactions. */
export interface MssqlPoolPort {
  /** Underlying `mssql.ConnectionPool` object for Drizzle standalone queries. */
  readonly rawPool: object;
  /** Whether the pool has been closed. */
  readonly closed: boolean;
  /** Ensure the underlying pool is connected before dispatching queries. */
  ensureConnected(): Promise<void>;
  /** Execute a simple parameterized or batch query on the pool. */
  query<T = Record<string, unknown>>(
    sqlText: string,
    params?: Readonly<Record<string, unknown>>,
  ): Promise<readonly T[]>;
  /** Begin a new pinned `mssql.Transaction` on this pool. */
  beginTransaction(): Promise<MssqlTransactionPort>;
  /** Close all connections in the pool. Safe to call repeatedly. */
  close(): Promise<void>;
}
