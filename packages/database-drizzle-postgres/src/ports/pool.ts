import type { CommitResult } from '@netscript/database/driver';
import type { DbQueryScope } from '@netscript/database-drizzle/telemetry';

/** Row result returned by a physical PostgreSQL query. */
export interface PostgresQueryResult<Row = Record<string, unknown>> {
  readonly rows: readonly Row[];
  readonly rowCount: number | null;
  readonly command?: string | null;
}

/** Query dispatch options accepted by a physical PostgreSQL client. */
export interface PostgresQueryOptions {
  readonly mode?: 'object' | 'array';
  readonly name?: string;
  readonly shape?: unknown;
  readonly signal?: AbortSignal;
  readonly timeout?: number;
  /** What the statement does for the caller. Defaults to `query`. */
  readonly phase?: 'begin' | 'query';
  readonly space?: string;
  readonly rlsContext?: boolean;
  /**
   * Reject with the default error and do not call `mapError`, because the caller measures the call
   * and translates its error afterwards, or keeps it to itself.
   */
  readonly measured?: boolean;
  /** Set for a migration: an exception that it raises itself keeps its text. */
  readonly migration?: boolean;
}

/** Signal and names for the end of a transaction. */
export type PostgresEndOptions = Pick<PostgresQueryOptions, 'signal' | 'space' | 'rlsContext'>;

/** Compiled space-scoped prepared query contract passed between `adapters/` and `application/`. */
export interface CompiledPreparedQueryPort {
  readonly name: string | undefined;
  readonly sql: string;
  readonly mode: 'arrays' | 'objects' | 'raw' | 'call';
  readonly shape: unknown;
  fillParams(placeholderValues?: Record<string, unknown>): readonly unknown[];
  mapResult(result: PostgresQueryResult<unknown>): unknown;
  bind(placeholderValues?: Record<string, unknown>): unknown;
}

/** Narrow physical PostgreSQL connection port. */
export interface PostgresClientPort {
  /** Underlying driver connection token used for identity binding and Drizzle construction. */
  readonly rawConnection: object;
  /** Backend process identifier when reported by the server. */
  readonly backendPid: number | undefined;
  /** True when the physical connection is currently closed. */
  readonly closed: boolean;
  /** True when the physical connection is currently inside or failed in a transaction. */
  readonly inTransaction: boolean;
  /** Execute a parameterized SQL statement on this physical connection. */
  query<Row = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
    options?: PostgresQueryOptions,
  ): Promise<PostgresQueryResult<Row>>;
  /** Send `COMMIT` and describe what the server answered. Never rejects. */
  commit(options?: PostgresEndOptions): Promise<CommitResult>;
  /**
   * Undo the transaction, or the part after a savepoint. Never rejects, so it cannot replace the
   * error behind it. Resolves to `false` when the server did not confirm it. The caller then
   * destroys the connection.
   */
  rollback(options?: { readonly signal?: AbortSignal; readonly savepoint?: string }): Promise<
    boolean
  >;
  /** Execute a parameterized query with Drizzle's per-connection instrumentation, when enabled. */
  runInstrumented<T>(
    operationName: string,
    scope: DbQueryScope,
    work: () => PromiseLike<T>,
  ): Promise<T>;
  /** Physically destroy this connection so the pool never reuses its backend. */
  destroy(): Promise<void>;
}

/** Narrow physical PostgreSQL connection pool port. */
export interface PostgresPoolPort {
  /** Logical target identifier. */
  readonly target: string;
  /** Current pool size metrics snapshot. */
  poolCounts(): { readonly connections: number; readonly pendingRequests: number };
  /** Check out one dedicated physical connection. */
  acquire(
    signal?: AbortSignal,
    options?: Pick<PostgresQueryOptions, 'measured'>,
  ): Promise<PostgresClientPort>;
  /** Return a clean connection (or reclaim a destroyed connection) to the pool. */
  release(client: PostgresClientPort): void;
  /** Execute work on an independent connection outside any active transaction. */
  outsideTransaction<T>(work: (client: PostgresClientPort) => Promise<T>): Promise<T>;
  /**
   * Optional shared-connection pipelined query for non-transactional, non-RLS reads/writes
   * when per-connection telemetry or cancellation checkout is not required.
   */
  queryPipelined?<Row = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
    options?: PostgresQueryOptions,
  ): Promise<PostgresQueryResult<Row>>;
  /** Close all connections in the pool cleanly. */
  end(): Promise<void>;
}
