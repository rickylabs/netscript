import type { CommitResult } from '@netscript/database/driver';
import type { TursoMode, TursoSyncHandle } from '../domain/capabilities.ts';

/** What a call is for. */
export interface TursoCallOptions {
  /** Signal of the caller. After an abort the caller gets no answer, also of a sent statement. */
  readonly signal?: AbortSignal;
  /** `begin` for a statement that opens a transaction. */
  readonly phase?: 'begin' | 'query';
  /** Registered space, for the `DbError`. */
  readonly space?: string;
}

/**
 * Serialized async connection port unifying Turso Local, Sync, and External drivers. Each method
 * rejects with a `DbError` when the driver fails.
 */
export interface TursoConnectionPort {
  /** Active Turso runtime mode for this connection. */
  readonly mode: TursoMode;
  /** Stable opaque handle identity for `DbTransactionScope`. */
  readonly rawConnection: object;
  /** Explicit sync controller available only when `mode === 'Sync'`. */
  readonly sync?: TursoSyncHandle;
  /** Whether the underlying connection has been closed. */
  readonly closed: boolean;
  /** Whether an explicit transaction is currently open on the connection. */
  inTransaction: boolean;
  /** Execute a statement returning zero or more rows (array or object mode). */
  all(
    sqlText: string,
    params: readonly unknown[],
    rowMode?: 'array' | 'object',
    options?: TursoCallOptions,
  ): Promise<unknown[]>;
  /** Execute a statement returning at most one row (array or object mode). */
  get(
    sqlText: string,
    params: readonly unknown[],
    rowMode?: 'array' | 'object',
    options?: TursoCallOptions,
  ): Promise<unknown | undefined>;
  /** Execute a mutation statement returning driver metadata. */
  run(sqlText: string, params: readonly unknown[], options?: TursoCallOptions): Promise<unknown>;
  /** Execute one raw SQL statement (DDL or transaction control). */
  exec(sqlText: string, options?: TursoCallOptions): Promise<void>;
  /** Send `COMMIT` and describe its result. A refused transaction is rolled back. */
  commit(options?: Omit<TursoCallOptions, 'phase'>): Promise<CommitResult>;
  /**
   * Run an async critical section (e.g. a transaction) alone on this connection. The connection
   * stays locked until `work` has ended, also after an abort.
   */
  withExclusive<T>(
    work: (exclusive: TursoConnectionPort) => Promise<T>,
    options?: TursoCallOptions,
  ): Promise<T>;
  /** Close the connection cleanly. Idempotent. */
  close(): Promise<void>;
}
