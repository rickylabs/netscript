import type { DbHooks } from '@netscript/database-drizzle/hooks';
import type { DbInstrumentation } from '@netscript/database-drizzle/telemetry';
import type { TursoMode, TursoSyncHandle, TursoSyncPolicy } from '../domain/capabilities.ts';
import type { TursoErrors } from '../domain/errors.ts';
import type { TursoConnectionPort } from '../ports/connection.ts';

/** Options supplied to `turso(options)` for one Turso target. */
export interface TursoTargetOptions {
  /** Turso runtime mode: `'Local'`, `'Sync'`, or `'External'` (zero FFI). Defaults to `'Local'`. */
  readonly mode?: TursoMode;
  /**
   * Connection location or lazy resolver (`fromAspire('main')`):
   * - `'Local'` / `'Sync'`: local file path (or `:memory:` for `'Local'`).
   * - `'External'`: remote `libsql://`, `https://`, or `http://` URL.
   */
  readonly connection: string | (() => string);
  /** Optional auth token or lazy resolver for `'External'` mode. */
  readonly authToken?: string | (() => string | undefined);
  /** Required synchronization policy when `mode === 'Sync'`. */
  readonly sync?: TursoSyncPolicy;
  /** Optional driver hint; WASM drivers are refused fail-closed with `db.capability.unsupported`. */
  readonly driver?: string;
  /** Busy timeout in milliseconds for file-backed Local/Sync targets. Defaults to `5000`. */
  readonly busyTimeoutMs?: number;
  /** Enable `experimental: ['multiprocess_wal']` on file-backed Local targets. Defaults to `true`. */
  readonly multiprocessWal?: boolean;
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

/** Validated immutable configuration for a Turso target. */
export interface TursoTargetConfig {
  /** Fixed Turso dialect discriminator. */
  readonly dialect: 'turso';
  /** Resolved Turso runtime mode. */
  readonly mode: TursoMode;
  /** Frozen Turso target options. */
  readonly options: TursoTargetOptions;
}

/** Space-scoped execution handle exposed on `db.spaces.<id>`. */
export interface TursoSpaceHandle<S extends object = object, TDriverDb = unknown> {
  /** Validated space descriptor. */
  readonly descriptor:
    & Omit<
      ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>,
      'schema'
    >
    & { readonly schema: S };
  /** Configured target name owning this space. */
  readonly target: string;
  /** Run a standalone unit of work on the serialized Turso connection. */
  execute<T>(
    work: (drizzleDb: TDriverDb) => Promise<T>,
    options?: { readonly signal?: AbortSignal; readonly operationName?: string },
  ): Promise<T>;
  /** Refused on Turso (`db.capability.unsupported`). */
  pipeline<T>(work: (drizzleDb: TDriverDb) => Promise<T>): Promise<T>;
  /** Refused on Turso (`db.capability.unsupported`). */
  parallel<T>(work: (drizzleDb: TDriverDb) => Promise<T>): Promise<T>;
}

/** Connected multi-target, multi-space Turso database handle. */
export interface TursoDatabaseHandle<
  TSpaces extends Record<
    string,
    ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>
  > = Record<string, ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>>,
  TDriverDb = unknown,
> extends AsyncDisposable {
  /** Configured primary database target. */
  readonly target: string;
  /** Runtime mode of the primary target. */
  readonly mode: TursoMode;
  /** Verified capabilities of this Turso target. */
  readonly capabilities: (typeof import('../domain/capabilities.ts'))['tursoCapabilities'];
  /** Explicit sync controller for the primary target when `mode === 'Sync'`. */
  readonly sync?: TursoSyncHandle;
  /** Explicit sync controllers keyed by target name for all `Sync`-mode targets. */
  readonly syncTargets: Readonly<Record<string, TursoSyncHandle>>;
  /** Close all Turso connections cleanly. Safe to call repeatedly. */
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
    readonly [K in keyof TSpaces]: TursoSpaceHandle<TSpaces[K]['schema'], TDriverDb>;
  };
  /** Ordered space descriptors per target. */
  readonly orderedSpaces: Readonly<
    Record<
      string,
      readonly ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>[]
    >
  >;
  /** Run an explicit transaction (`BEGIN IMMEDIATE` / `BEGIN`). Nested calls use savepoints. */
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
export interface TursoDatabaseDefinition<
  TSpaces extends Record<
    string,
    ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>
  > = Record<string, ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>>,
  TDriverDb = unknown,
> {
  /** Open serialized connections for all declared Turso targets. */
  connect(): Promise<TursoDatabaseHandle<TSpaces, TDriverDb>>;
}

/** L1 single-space shortcut configuration for `defineAppDatabase(...)`. */
export interface TursoAppDatabaseConfig<S extends object = object> {
  /** Logical target name. Defaults to `'main'`. */
  readonly targetName?: string;
  /** Turso target configuration created with `turso(...)`. */
  readonly target: TursoTargetConfig;
  /** Single Turso space descriptor created with `defineDbSpace(...)`. */
  readonly space:
    & Omit<
      ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>,
      'schema'
    >
    & { readonly schema: S };
}

/** Internal adapter factory hooks injected by `mod.ts` to preserve Doctrine 05 layering. */
export interface TursoRuntimeAdapters<TDriverDb = unknown> {
  openConnection(config: {
    readonly target: string;
    readonly mode: TursoMode;
    readonly location: string;
    readonly remoteUrl?: string;
    readonly authToken?: string;
    readonly pullOnConnect?: boolean;
    readonly busyTimeoutMs?: number;
    readonly multiprocessWal?: boolean;
    readonly errors?: TursoErrors;
  }): Promise<TursoConnectionPort>;
  createGuardedDb(
    connection: TursoConnectionPort,
    guard: {
      readonly target: string;
      readonly space: string;
      readonly txDepth: number;
      readonly signal: AbortSignal;
      readonly hooks?: DbHooks;
      readonly telemetry?: DbInstrumentation;
      readonly operationName?: string;
      readonly errors: TursoErrors;
      assertActive(): void;
      runNested<T>(work: (txDb: TDriverDb) => Promise<T>): Promise<T>;
    },
  ): TDriverDb;
}
