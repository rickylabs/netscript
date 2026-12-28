import type { CommitResult } from '@netscript/database/driver';

/** What a statement is for. */
export interface MysqlQueryOptions {
  /** Signal of the caller. An abort destroys the connection. */
  readonly signal?: AbortSignal;
  /** `begin` for a statement that opens a transaction. */
  readonly phase?: 'begin' | 'query';
  /** Registered space, for the `DbError`. */
  readonly space?: string;
}

/** Narrow client port wrapping one checked-out `mysql2/promise` pool connection. */
export interface MysqlClientPort {
  /** Underlying `mysql2/promise` connection identity for `DbTransactionScope`. */
  readonly rawConnection: object;
  /** Whether the connection has been destroyed or retired. */
  readonly closed: boolean;
  /** Whether an explicit SQL transaction is open on this connection. */
  inTransaction: boolean;
  /** Execute a parameterized MySQL query and return row records. It rejects with a `DbError`. */
  query<T = Record<string, unknown>>(
    sqlText: string,
    params?: readonly unknown[],
    options?: MysqlQueryOptions,
  ): Promise<readonly T[]>;
  /** Send `COMMIT` and describe its result. Without a confirmation the connection is destroyed. */
  commit(options?: Omit<MysqlQueryOptions, 'phase'>): Promise<CommitResult>;
  /** Permanently destroy the physical TCP connection so it cannot re-enter the pool. */
  destroy(): Promise<void>;
}

/** Narrow pool port managing MySQL connection checkout, release, and shutdown. */
export interface MysqlPoolPort {
  /** Check out one dedicated connection from the pool. It rejects with a `DbError`. */
  acquire(signal?: AbortSignal): Promise<MysqlClientPort>;
  /** Return a clean connection to the pool (or drop a destroyed one). */
  release(client: MysqlClientPort): void;
  /** Close all pooled connections. Safe to call repeatedly. */
  end(): Promise<void>;
}
