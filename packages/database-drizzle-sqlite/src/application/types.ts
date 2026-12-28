import type { DbHooks } from '@netscript/database-drizzle/hooks';
import type { DbInstrumentation } from '@netscript/database-drizzle/telemetry';
import type { SqliteErrors } from '../domain/errors.ts';
import type { SqliteConnectionPort } from '../ports/connection.ts';

/** Options supplied to `sqlite(options)` for one SQLite target. */
export interface SqliteTargetOptions {
  /** SQLite file path, `:memory:`, `file:` URL, or lazy resolver such as `fromAspire('main')`. */
  readonly connection: string | (() => string);
  /** SQLite busy timeout in milliseconds. Defaults to `5000`. */
  readonly busyTimeoutMs?: number;
  /** Open the SQLite database read-only (`{ readOnly: true }` + `PRAGMA query_only = ON`). */
  readonly readOnly?: boolean;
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
}

/** Validated immutable configuration for a SQLite target. */
export interface SqliteTargetConfig {
  /** Fixed SQLite dialect discriminator. */
  readonly dialect: 'sqlite';
  /** Frozen SQLite target options. */
  readonly options: SqliteTargetOptions;
}

/** Space-scoped execution handle exposed on `db.spaces.<id>`. */
export interface SqliteSpaceHandle<S extends object = object, TDriverDb = unknown> {
  /** Validated space descriptor. */
  readonly descriptor:
    & Omit<
      ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>,
      'schema'
    >
    & { readonly schema: S };
  /** Configured target name owning this space. */
  readonly target: string;
  /** Run a standalone unit of work on the serialized SQLite connection. */
  execute<T>(
    work: (drizzleDb: TDriverDb) => Promise<T>,
    options?: { readonly signal?: AbortSignal; readonly operationName?: string },
  ): Promise<T>;
  /** Refused on SQLite (`db.capability.unsupported`). */
  pipeline<T>(work: (drizzleDb: TDriverDb) => Promise<T>): Promise<T>;
  /** Refused on SQLite (`db.capability.unsupported`). */
  parallel<T>(work: (drizzleDb: TDriverDb) => Promise<T>): Promise<T>;
}

/** Connected multi-target, multi-space SQLite database handle. */
export interface SqliteDatabaseHandle<
  TSpaces extends Record<
    string,
    ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>
  > = Record<string, ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>>,
  TDriverDb = unknown,
> extends AsyncDisposable {
  /** Configured primary database target. */
  readonly target: string;
  /** Verified capabilities of this SQLite target. */
  readonly capabilities: (typeof import('../domain/capabilities.ts'))['sqliteCapabilities'];
  /** Close all SQLite connections cleanly. Safe to call repeatedly. */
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
    readonly [K in keyof TSpaces]: SqliteSpaceHandle<TSpaces[K]['schema'], TDriverDb>;
  };
  /** Ordered space descriptors per target. */
  readonly orderedSpaces: Readonly<
    Record<
      string,
      readonly ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>[]
    >
  >;
  /** Run an explicit `BEGIN IMMEDIATE` transaction. Nested calls use savepoints. */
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
export interface SqliteDatabaseDefinition<
  TSpaces extends Record<
    string,
    ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>
  > = Record<string, ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>>,
  TDriverDb = unknown,
> {
  /** Open serialized connections for all declared SQLite targets. */
  connect(): Promise<SqliteDatabaseHandle<TSpaces, TDriverDb>>;
}

/** L1 single-space shortcut configuration for `defineAppDatabase(...)`. */
export interface SqliteAppDatabaseConfig<S extends object = object> {
  /** Logical target name. Defaults to `'main'`. */
  readonly targetName?: string;
  /** SQLite target configuration created with `sqlite(...)`. */
  readonly target: SqliteTargetConfig;
  /** Single SQLite space descriptor created with `defineDbSpace(...)`. */
  readonly space:
    & Omit<
      ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>,
      'schema'
    >
    & { readonly schema: S };
}

/** Internal adapter factory hooks injected by `mod.ts` to preserve Doctrine 05 layering. */
export interface SqliteRuntimeAdapters<TDriverDb = unknown> {
  openConnection(config: {
    readonly target: string;
    readonly location: string;
    readonly busyTimeoutMs?: number;
    readonly readOnly?: boolean;
    readonly errors?: SqliteErrors;
  }): SqliteConnectionPort;
  createGuardedDb(
    connection: SqliteConnectionPort,
    guard: {
      readonly target: string;
      readonly space: string;
      readonly txDepth: number;
      readonly signal: AbortSignal;
      readonly hooks?: DbHooks;
      readonly telemetry?: DbInstrumentation;
      readonly operationName?: string;
      readonly errors: SqliteErrors;
      assertActive(): void;
      runNested<T>(work: (txDb: TDriverDb) => Promise<T>): Promise<T>;
    },
  ): TDriverDb;
}
