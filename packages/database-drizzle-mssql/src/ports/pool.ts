import type { CommitResult } from '@netscript/database/driver';

/** What a statement is for. */
export interface MssqlQueryOptions {
  /** Signal of the caller. An abort retires the connection of a transaction. */
  readonly signal?: AbortSignal;
  /** `begin` for a statement that opens a transaction. */
  readonly phase?: 'begin' | 'query';
  /** Registered space, for the `DbError`. */
  readonly space?: string;
}

/** Active SQL Server transaction pinned to one physical TDS connection. */
export interface MssqlTransactionPort {
  /** Underlying serialized `mssql.Transaction` request facade for `DbTransactionScope` identity & Drizzle requests. */
  readonly rawHandle: object;
  /** Whether this transaction is still active. */
  readonly active: boolean;
  /**
   * Execute a raw SQL batch on the pinned transaction connection (e.g. savepoints). It rejects with
   * a `DbError`.
   */
  batch<T = Record<string, unknown>>(
    sqlText: string,
    options?: MssqlQueryOptions,
  ): Promise<readonly T[]>;
  /** Commit the transaction and describe its result. Retires the connection without a confirmation. */
  commit(options?: Omit<MssqlQueryOptions, 'phase'>): Promise<CommitResult>;
  /**
   * Roll back the transaction. Resolves to `true` when the server confirmed it, and retires the
   * physical connection otherwise.
   */
  rollback(): Promise<boolean>;
  /** Cancel any in-flight request and forcibly retire the physical TDS connection. */
  retire(): Promise<void>;
}

/**
 * Narrow pool port managing SQL Server connection pools and pinned transactions. Each call rejects
 * with a `DbError`.
 */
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
    options?: MssqlQueryOptions,
  ): Promise<readonly T[]>;
  /** Begin a new pinned `mssql.Transaction` on this pool. */
  beginTransaction(options?: MssqlQueryOptions): Promise<MssqlTransactionPort>;
  /** Close all connections in the pool. Safe to call repeatedly. */
  close(): Promise<void>;
}
