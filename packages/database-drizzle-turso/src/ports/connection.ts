import type { TursoMode, TursoSyncHandle } from '../domain/capabilities.ts';

/** Serialized async connection port unifying Turso Local, Sync, and External drivers. */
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
    signal?: AbortSignal,
  ): Promise<unknown[]>;
  /** Execute a statement returning at most one row (array or object mode). */
  get(
    sqlText: string,
    params: readonly unknown[],
    rowMode?: 'array' | 'object',
    signal?: AbortSignal,
  ): Promise<unknown | undefined>;
  /** Execute a mutation statement returning driver metadata. */
  run(sqlText: string, params: readonly unknown[], signal?: AbortSignal): Promise<unknown>;
  /** Execute one raw SQL statement (DDL or transaction control). */
  exec(sqlText: string, signal?: AbortSignal): Promise<void>;
  /** Serialize an async critical section (e.g. a transaction) exclusively on this connection. */
  withExclusive<T>(
    work: (exclusive: TursoConnectionPort) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T>;
  /** Close the connection cleanly. Idempotent. */
  close(): Promise<void>;
}
