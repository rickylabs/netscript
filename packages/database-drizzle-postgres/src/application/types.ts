import type { DbDriverErrorMapper } from '@netscript/database/contracts';
import type { DbHooks } from '@netscript/database-drizzle/hooks';
import type { DbInstrumentation } from '@netscript/database-drizzle/telemetry';
import type {
  CompiledPreparedQueryPort,
  PostgresClientPort,
  PostgresPoolPort,
} from '../ports/pool.ts';

/** Options supplied to `postgres(options)` for one PostgreSQL 18 target. */
export interface PostgresTargetOptions {
  /** PostgreSQL URI, ADO.NET connection string, or lazy resolver such as `fromAspire('main')`. */
  readonly connection: string | (() => string);
  /** Maximum pooled connections for this target. Defaults to driver default. */
  readonly max?: number;
  /** Idle eviction timeout in milliseconds. */
  readonly idleTimeoutMillis?: number;
  /** Acquire timeout in milliseconds. */
  readonly acquireTimeoutMillis?: number;
  /** Optional ordered query interceptors and lifecycle observers. */
  readonly hooks?: ReturnType<
    (typeof import('@netscript/database-drizzle/hooks'))['createDbHooks']
  >;
  /** Optional sanitized OTel instrumentation created with `@netscript/database-drizzle/telemetry`. */
  readonly telemetry?: ReturnType<
    (typeof import('@netscript/database-drizzle/telemetry'))['instrument']
  >;
  /** Optional default operation key used for telemetry attribution. */
  readonly defaultOperation?: string;
  /** Optional tenant NOLOGIN role name. Defaults to `'netscript_app_tenant'`. */
  readonly tenantRole?: string;
  /**
   * Optional synchronous error mapper invoked at the driver boundary before raw
   * driver details are discarded. Return an application `Error` to replace the
   * default `DbError`, or `undefined` to keep it.
   */
  readonly mapError?: (
    raw: unknown,
    context: {
      readonly phase: 'acquire' | 'begin' | 'query' | 'transaction' | 'commit' | 'rollback';
      readonly target?: string;
      readonly space?: string;
      readonly sqlState?: string;
      readonly constraint?: string;
      readonly defaultError: InstanceType<
        (typeof import('@netscript/database/contracts'))['DbError']
      >;
    },
  ) => Error | undefined;
}

/** Validated immutable configuration for a PostgreSQL 18 target. */
export interface PostgresTargetConfig {
  /** Fixed PostgreSQL dialect discriminator. */
  readonly dialect: 'postgres';
  /** Frozen PostgreSQL target options. */
  readonly options: PostgresTargetOptions;
}

/** Space-scoped execution handle exposed on `db.spaces.<id>`. */
export interface PostgresSpaceHandle<S extends object = object, TDriverDb = unknown> {
  /** Validated space descriptor. */
  readonly descriptor:
    & Omit<
      ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>,
      'schema'
    >
    & { readonly schema: S };
  /** Configured target name owning this space. */
  readonly target: string;
  /** Run a standalone unit of work; RLS-enabled spaces automatically wrap in a tenant-scoped transaction. */
  execute<T>(
    work: (drizzleDb: TDriverDb) => Promise<T>,
    options?: { readonly signal?: AbortSignal; readonly operationName?: string },
  ): Promise<T>;
  /** Pipeline queries without a transaction. Refused inside active transactions and on RLS spaces. */
  pipeline<T>(work: (drizzleDb: TDriverDb) => Promise<T>): Promise<T>;
  /** Fan queries out across connections without a transaction. Refused inside active transactions and on RLS spaces. */
  parallel<T>(work: (drizzleDb: TDriverDb) => Promise<T>): Promise<T>;
  /**
   * Compile a Drizzle prepared query once for this space so repeated executions
   * skip query-builder AST construction and reuse PostgreSQL named prepared statements.
   * Respects active transactions, three-principal RLS, hooks, telemetry, and error sanitization.
   */
  prepare<
    TPrepared extends {
      execute(placeholderValues?: Record<string, unknown>): Promise<unknown>;
    },
  >(
    build: (drizzleDb: TDriverDb) => TPrepared,
  ): {
    readonly name: string | undefined;
    execute(
      placeholderValues?: Record<string, unknown>,
      options?: { readonly signal?: AbortSignal; readonly operationName?: string },
    ): Promise<Awaited<ReturnType<TPrepared['execute']>>>;
    bind(
      placeholderValues?: Record<string, unknown>,
    ): TPrepared extends { bind(placeholderValues?: Record<string, unknown>): infer TBound }
      ? TBound
      : unknown;
  };
}

/** Connected multi-target, multi-space PostgreSQL 18 database handle. */
export interface PostgresDatabaseHandle<
  TSpaces extends Record<
    string,
    ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>
  > = Record<string, ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>>,
  TDriverDb = unknown,
> extends AsyncDisposable {
  /** Configured primary database target. */
  readonly target: string;
  /** Verified capabilities of this PostgreSQL 18 target. */
  readonly capabilities: (typeof import('../domain/capabilities.ts'))['postgresCapabilities'];
  /** Release all target connection pools and flush telemetry. Safe to call repeatedly. */
  close(): Promise<void>;
  /** Check connectivity within the supplied deadline. */
  checkHealth(
    options?: { readonly timeoutMs?: number; readonly signal?: AbortSignal },
  ): Promise<
    & { readonly target: string; readonly durationMs?: number }
    & (
      | { readonly healthy: true }
      | {
        readonly healthy: false;
        readonly code: 'db.connection.unavailable' | 'db.connection.timeout';
      }
    )
  >;
  /** Take a point-in-time aggregate metrics snapshot without exporting queries or values. */
  snapshotMetrics(): {
    readonly queries: number;
    readonly failures: number;
    readonly inFlight: number;
    readonly durationMs: number;
  };
  /** Space handles keyed by registered space ID. */
  readonly spaces: {
    readonly [K in keyof TSpaces]: PostgresSpaceHandle<TSpaces[K]['schema'], TDriverDb>;
  };
  /** Ordered space descriptors per target. */
  readonly orderedSpaces: Readonly<
    Record<
      string,
      readonly ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>[]
    >
  >;
  /** Run an explicit transaction on one checked-out connection. Nested calls use savepoints. */
  transaction<T>(
    fn: (
      tx: Parameters<
        Parameters<
          ReturnType<
            (typeof import('@netscript/database/runtime'))['createTransactionScope']
          >['run']
        >[2]
      >[0],
    ) => Promise<T>,
    options?: {
      readonly signal?: AbortSignal;
      readonly target?: string;
      readonly spaces?: readonly string[];
    },
  ): Promise<T>;
  /** Run an explicit multi-space transaction receiving Drizzle handles keyed by space ID. */
  withSpaces<T>(
    spaces: readonly ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>[],
    fn: (
      handles: Readonly<Record<string, TDriverDb>>,
      tx: Parameters<
        Parameters<
          ReturnType<
            (typeof import('@netscript/database/runtime'))['createTransactionScope']
          >['run']
        >[2]
      >[0],
    ) => Promise<T>,
    options?: { readonly signal?: AbortSignal; readonly operationName?: string },
  ): Promise<T>;
}

/** Lazy composition root returned by `defineDatabase(...)` / `defineAppDatabase(...)`. */
export interface PostgresDatabaseDefinition<
  TSpaces extends Record<
    string,
    ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>
  > = Record<string, ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>>,
  TDriverDb = unknown,
> {
  /** Validate and open pooled connections for all declared targets. */
  connect(): Promise<PostgresDatabaseHandle<TSpaces, TDriverDb>>;
}

/** L1 single-space shortcut configuration for `defineAppDatabase(...)`. */
export interface PostgresAppDatabaseConfig<S extends object = object> {
  /** Logical target name. Defaults to `'main'`. */
  readonly targetName?: string;
  /** PostgreSQL target configuration created with `postgres(...)`. */
  readonly target: PostgresTargetConfig;
  /** Single PostgreSQL space descriptor created with `defineDbSpace(...)`. */
  readonly space:
    & Omit<
      ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>,
      'schema'
    >
    & { readonly schema: S };
}

/** Internal adapter factory hooks injected by `mod.ts` to preserve Doctrine 05 layering. */
export interface PostgresRuntimeAdapters<TDriverDb = unknown> {
  createPool(config: {
    readonly target: string;
    readonly url: string;
    readonly max?: number;
    readonly idleTimeoutMillis?: number;
    readonly acquireTimeoutMillis?: number;
    readonly telemetry?: DbInstrumentation;
    readonly mapError?: DbDriverErrorMapper;
  }): PostgresPoolPort;
  createGuardedDb(
    client: PostgresClientPort,
    guard: {
      readonly target: string;
      readonly space: string;
      readonly rlsActive: boolean;
      readonly txDepth: number;
      readonly inTransaction?: boolean;
      readonly signal?: AbortSignal;
      readonly hooks?: DbHooks;
      readonly telemetry?: DbInstrumentation;
      readonly operationName?: string;
      readonly allowPipeline?: boolean;
      readonly allowParallel?: boolean;
      readonly pool?: PostgresPoolPort;
      readonly mapError?: DbDriverErrorMapper;
      readonly onInFlightDelta?: (delta: number) => void;
      assertActive(): void;
      runNested<T>(work: () => Promise<T>): Promise<T>;
    },
  ): TDriverDb;
  createParallelDb?(
    pool: PostgresPoolPort,
    guard: {
      readonly target: string;
      readonly space: string;
      readonly signal?: AbortSignal;
      readonly hooks?: DbHooks;
      readonly telemetry?: DbInstrumentation;
      readonly operationName?: string;
      readonly mapError?: DbDriverErrorMapper;
      readonly onInFlightDelta?: (delta: number) => void;
      assertActive(): void;
    },
  ): TDriverDb;
  compilePreparedQuery?<TPrepared>(
    build: (drizzleDb: TDriverDb) => TPrepared,
  ): CompiledPreparedQueryPort;
}
