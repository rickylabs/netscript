import type { MysqlConnectionSettings } from '@netscript/database/connection-strings/mysql';
import type { DbHooks } from '@netscript/database-drizzle/hooks';
import type { DbInstrumentation } from '@netscript/database-drizzle/telemetry';
import type { MysqlErrors } from '../domain/errors.ts';
import type { MysqlClientPort, MysqlPoolPort } from '../ports/pool.ts';

/** Options supplied to `mysql(options)` for one MySQL 8.0/8.4 target. */
export interface MysqlTargetOptions {
  /** MySQL URI, Aspire ADO.NET settings string, or lazy resolver such as `fromAspire('main')`. */
  readonly connection: string | (() => string);
  /** Maximum pooled connections for this target. Defaults to `10`. */
  readonly max?: number;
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

/** Validated immutable configuration for a MySQL target. */
export interface MysqlTargetConfig {
  /** Fixed MySQL dialect discriminator. */
  readonly dialect: 'mysql';
  /** Frozen MySQL target options. */
  readonly options: MysqlTargetOptions;
}

/** Space-scoped execution handle exposed on `db.spaces.<id>`. */
export interface MysqlSpaceHandle<S extends object = object, TDriverDb = unknown> {
  /** Validated space descriptor. */
  readonly descriptor:
    & Omit<
      ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>,
      'schema'
    >
    & { readonly schema: S };
  /** Configured target name owning this space. */
  readonly target: string;
  /** Run a standalone unit of work on one checked-out MySQL connection. */
  execute<T>(
    work: (drizzleDb: TDriverDb) => Promise<T>,
    options?: { readonly signal?: AbortSignal; readonly operationName?: string },
  ): Promise<T>;
  /** Refused on MySQL (`db.capability.unsupported`). */
  pipeline<T>(work: (drizzleDb: TDriverDb) => Promise<T>): Promise<T>;
  /** Refused on MySQL (`db.capability.unsupported`). */
  parallel<T>(work: (drizzleDb: TDriverDb) => Promise<T>): Promise<T>;
}

/** Connected multi-target, multi-space MySQL database handle. */
export interface MysqlDatabaseHandle<
  TSpaces extends Record<
    string,
    ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>
  > = Record<string, ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>>,
  TDriverDb = unknown,
> extends AsyncDisposable {
  /** Configured primary database target. */
  readonly target: string;
  /** Verified capabilities of this MySQL target. */
  readonly capabilities: (typeof import('../domain/capabilities.ts'))['mysqlCapabilities'];
  /** Release all pooled MySQL connections cleanly. Safe to call repeatedly. */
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
    readonly [K in keyof TSpaces]: MysqlSpaceHandle<TSpaces[K]['schema'], TDriverDb>;
  };
  /** Ordered space descriptors per target. */
  readonly orderedSpaces: Readonly<
    Record<
      string,
      readonly ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>[]
    >
  >;
  /** Run an explicit `START TRANSACTION` block on one connection. Nested calls use savepoints. */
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
export interface MysqlDatabaseDefinition<
  TSpaces extends Record<
    string,
    ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>
  > = Record<string, ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>>,
  TDriverDb = unknown,
> {
  /** Validate and open connection pools for all declared MySQL targets. */
  connect(): Promise<MysqlDatabaseHandle<TSpaces, TDriverDb>>;
}

/** L1 single-space shortcut configuration for `defineAppDatabase(...)`. */
export interface MysqlAppDatabaseConfig<S extends object = object> {
  /** Logical target name. Defaults to `'main'`. */
  readonly targetName?: string;
  /** MySQL target configuration created with `mysql(...)`. */
  readonly target: MysqlTargetConfig;
  /** Single MySQL space descriptor created with `defineDbSpace(...)`. */
  readonly space:
    & Omit<
      ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>,
      'schema'
    >
    & { readonly schema: S };
}

/** Internal adapter factory hooks injected by `mod.ts` to preserve Doctrine 05 layering. */
export interface MysqlRuntimeAdapters<TDriverDb = unknown> {
  createPool(config: {
    readonly target: string;
    readonly settings: MysqlConnectionSettings;
    readonly max?: number;
    readonly errors?: MysqlErrors;
  }): MysqlPoolPort;
  createGuardedDb(
    client: MysqlClientPort,
    guard: {
      readonly target: string;
      readonly space: string;
      readonly txDepth: number;
      readonly signal: AbortSignal;
      readonly hooks?: DbHooks;
      readonly telemetry?: DbInstrumentation;
      readonly operationName?: string;
      readonly errors: MysqlErrors;
      assertActive(): void;
      onAbort?(): void;
      runNested<T>(work: (txDb: TDriverDb) => Promise<T>): Promise<T>;
    },
  ): TDriverDb;
}
