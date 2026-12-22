/**
 * Declarative definition for one embedded PostgreSQL realtime query.
 */
export interface RealtimeQueryConfig<
  TArgs extends Record<string, unknown> = Record<string, unknown>,
  TRow extends Record<string, unknown> = Record<string, unknown>,
> {
  /** Drizzle `pgTable` binding (must define a single primary-key column). */
  readonly table: object;
  /** Optional Standard Schema v1 or Zod synchronous args validator. */
  readonly args?:
    | Readonly<{
      readonly parse: (input: unknown) => TArgs;
    }>
    | Readonly<{
      readonly '~standard': Readonly<{
        readonly version: 1;
        readonly vendor: string;
        readonly validate: (
          value: unknown,
        ) =>
          | Readonly<{ readonly value: TArgs; readonly issues?: undefined }>
          | Readonly<{ readonly issues: readonly unknown[] }>;
      }>;
    }>;
  /** Explicit allowlist of column keys exposed by collections and row events. */
  readonly columns?: readonly (keyof TRow & string)[];
  /** Optional filter builder returning column equality / filter predicates for the query. */
  readonly where?: (
    ctx: Readonly<{
      readonly args: TArgs;
      readonly auth: Readonly<{ readonly userId: string | null } & Record<string, unknown>>;
    }>,
  ) => Record<string, unknown> | null;
  /** Optional sort direction by primary key. */
  readonly order?: 'asc' | 'desc';
  /** Optional row cap for live collection baselines. */
  readonly limit?: number;
}

/**
 * Column-pruned row change emitted by embedded PostgreSQL realtime subscriptions.
 */
export type RealtimeEvent<TRow extends Record<string, unknown> = Record<string, unknown>> =
  | Readonly<{
    readonly op: 'insert';
    readonly row: TRow;
    readonly oldRow: null;
    readonly pk: string;
    readonly lsn: string;
    readonly idempotencyKey: string;
  }>
  | Readonly<{
    readonly op: 'update';
    readonly row: TRow;
    readonly oldRow: Partial<TRow>;
    readonly pk: string;
    readonly lsn: string;
    readonly idempotencyKey: string;
    readonly matchesNew: boolean;
  }>
  | Readonly<{
    readonly op: 'delete';
    readonly row: null;
    readonly oldRow: Partial<TRow>;
    readonly pk: string;
    readonly lsn: string;
    readonly idempotencyKey: string;
  }>;

/**
 * Live in-process collection synchronized from PostgreSQL logical WAL.
 */
export interface RealtimeCollection<
  TRow extends Record<string, unknown> = Record<string, unknown>,
> {
  /** Current ordered snapshot of matching rows (strictly column-pruned). */
  list(): readonly TRow[];
  /** Subscribe to commit-ordered deltas with shared commit LSN. Returns an unsubscriber. */
  onChange(
    listener: (
      change: Readonly<{
        readonly events: readonly RealtimeEvent<TRow>[];
        readonly state: readonly TRow[];
        readonly lsn: string;
      }>,
    ) => void,
  ): () => void;
  /** Subscribe to collection stream errors. Returns an unsubscriber. */
  onError(listener: (error: Error) => void): () => void;
  /** Release the live collection subscription. */
  dispose(): void;
}

/**
 * Managed embedded PostgreSQL realtime runtime serving live collections and event taps
 * strictly in-process without exposing any HTTP polling routes.
 */
export interface EmbeddedRealtimeRuntime<
  TQueries extends Readonly<Record<string, RealtimeQueryConfig>> = Readonly<
    Record<string, RealtimeQueryConfig>
  >,
> extends AsyncDisposable {
  /** Open a live collection for a registered query. */
  subscribe<K extends keyof TQueries & string>(
    queryName: K,
    args?: Record<string, unknown>,
    options?: Readonly<{
      readonly auth?: Readonly<{ readonly userId: string | null } & Record<string, unknown>>;
    }>,
  ): Promise<RealtimeCollection>;
  /** Subscribe to commit-ordered, column-pruned row events for a registered query. */
  onEvent<K extends keyof TQueries & string>(
    queryName: K,
    listener: (event: RealtimeEvent, lsn: string) => void | Promise<void>,
    options?: Readonly<{
      readonly args?: Record<string, unknown>;
      readonly auth?: Readonly<{ readonly userId: string | null } & Record<string, unknown>>;
    }>,
  ): () => void;
  /** Provision publication/slot prerequisites and begin consuming logical WAL. */
  start(): Promise<void>;
  /** Stop WAL consumption and release all underlying connections cleanly. */
  stop(): Promise<void>;
  /** Register a terminal fatal-error listener. Returns an unsubscriber. */
  onFatalError(listener: (error: Error) => void): () => void;
}

/**
 * Configuration for declaring a tenant-safe PostgreSQL WAL CDC projection.
 */
export interface CdcStreamProjectionOptions<
  TRow extends Record<string, unknown> = Record<string, unknown>,
> {
  /** Owning NetScript space identifier. */
  readonly space: string;
  /** Projection name used for the deterministic replication slot `ns_<space>_<name>`. */
  readonly name: string;
  /** PostgreSQL schema name (defaults to `space`). */
  readonly schema?: string;
  /** Physical table names subscribed within this space. */
  readonly tables: readonly Readonly<{
    readonly table: string;
    readonly pkColumns: readonly string[];
    readonly tenantColumn?: string;
  }>[];
  /** Explicit allowlist of columns permitted to leave the WAL boundary. */
  readonly fields: readonly (keyof TRow & string)[];
  /** Deterministic tenant-scoped stream key resolver; empty/missing values fail closed. */
  readonly routingKey: (row: Readonly<Record<string, unknown>>) => string;
  /** Logical entity type label attached to projected changes (defaults to `<space>.<name>`). */
  readonly entityType?: string;
  /** Whether to run an exported-snapshot `REPEATABLE READ` backfill before live WAL resume. */
  readonly initialSnapshot?: boolean;
  /** Whether rows require tenant routing verification (defaults to `true`). */
  readonly tenantScoped?: boolean;
}

/**
 * Validated, immutable PostgreSQL WAL CDC stream projection contract.
 */
export interface CdcStreamProjection<
  TRow extends Record<string, unknown> = Record<string, unknown>,
> {
  /** Owning NetScript space identifier. */
  readonly space: string;
  /** Projection name within the owning space. */
  readonly name: string;
  /** PostgreSQL schema containing the subscribed tables. */
  readonly schema: string;
  /** Deterministic PostgreSQL logical replication slot (`ns_<space>_<name>`). */
  readonly slotName: string;
  /** Deterministic PostgreSQL logical publication (`ns_pub_<space>_<name>`). */
  readonly publicationName: string;
  /** Logical entity type label attached to projected changes. */
  readonly entityType: string;
  /** Validated physical table subscriptions with PK and tenant columns. */
  readonly tables: readonly Readonly<{
    readonly table: string;
    readonly pkColumns: readonly string[];
    readonly tenantColumn: string | null;
  }>[];
  /** Explicit allowlist of columns permitted across the WAL boundary. */
  readonly fields: readonly (keyof TRow & string)[];
  /** Whether exported-snapshot backfill runs before live WAL streaming. */
  readonly initialSnapshot: boolean;
  /** Whether rows require fail-closed tenant routing verification. */
  readonly tenantScoped: boolean;
  /** Deterministic tenant-scoped stream key resolver. */
  readonly routingKey: (row: Readonly<Record<string, unknown>>) => string;
}

/**
 * Column-pruned, tenant-routed change emitted inside a `CdcCommit`.
 */
export interface CdcProjectedChange<
  TRow extends Record<string, unknown> = Record<string, unknown>,
> {
  /** Projected mutation kind (`'upsert'` or `'delete'`). */
  readonly op: 'upsert' | 'delete';
  /** Logical entity type label for downstream consumers. */
  readonly entityType: string;
  /** Resolved tenant-scoped Durable Stream routing key. */
  readonly streamKey: string;
  /** Physical PostgreSQL table name. */
  readonly table: string;
  /** Deterministic scalar or composite primary key text. */
  readonly pk: string;
  /** Column-pruned post-mutation row (`null` on deletes). */
  readonly row: Partial<TRow> | null;
  /** Column-pruned pre-mutation row (`null` on inserts). */
  readonly oldRow: Partial<TRow> | null;
  /** Transaction commit-record LSN (`X/Y`). */
  readonly commitLsn: string;
  /** Transaction end LSN (`X/Y`) used for WAL acknowledgement. */
  readonly endLsn: string;
  /** Source generation identifier (systemId, timeline, slot, epoch). */
  readonly sourceGenerationId: string;
  /** Zero-based change ordinal within the committed batch. */
  readonly changeOrdinal: number;
  /** Reconnect-safe idempotency key (`<space>.<name>:<pk>:<commitLsn>`). */
  readonly idempotencyKey: string;
  /** True when produced during initial exported-snapshot backfill. */
  readonly isSnapshot: boolean;
}

/**
 * Preflight inspection result verifying PostgreSQL logical WAL and replica identity readiness.
 */
export interface PostgresCdcPreflightReport {
  /** Logical database target identifier. */
  readonly target: string;
  /** Observed PostgreSQL `wal_level` setting. */
  readonly walLevel: string;
  /** Observed PostgreSQL `max_replication_slots` setting. */
  readonly maxReplicationSlots: number;
  /** Observed PostgreSQL `max_wal_senders` setting. */
  readonly maxWalSenders: number;
  /** Verified PostgreSQL publication name. */
  readonly publication: string;
  /** PostgreSQL `IDENTIFY_SYSTEM` cluster identifier. */
  readonly systemId: string;
  /** PostgreSQL `IDENTIFY_SYSTEM` timeline number. */
  readonly timeline: number;
  /** Verified subscribed tables and their replica identity keys. */
  readonly verifiedTables: readonly Readonly<{
    readonly schema: string;
    readonly table: string;
    readonly replicaIdentity: 'd' | 'n' | 'f' | 'i';
    readonly keyColumns: readonly string[];
  }>[];
}

/**
 * Configuration for creating a live PostgreSQL 18 `DbCdcPort` over `drizzle-orm/postgres/cdc`.
 */
export interface PostgresCdcPortOptions {
  /** Logical database target identifier. */
  readonly target: string;
  /** Replication-capable PostgreSQL connection URL (e.g. `replication_reader`). */
  readonly connection: string;
  /** Registered CDC projections served by this port. */
  readonly projections: readonly CdcStreamProjection[];
  /** Slot contention policy (`'error'` by default). */
  readonly onSlotBusy?: 'error' | 'evict';
  /** Slot invalidation policy (`'error'` by default; `system-changed` always stays terminal). */
  readonly onSlotInvalidated?: 'error' | 'recreate';
  /** Maximum events per chunk from `replicate()` before internal transaction assembly. */
  readonly maxTransactionEvents?: number;
  /** Optional backfill timeout in milliseconds. */
  readonly backfillTimeoutMs?: number;
  /** Optional sanitized non-secret diagnostic warning hook. */
  readonly onWarning?: (
    warning: Readonly<{ readonly kind: string; readonly detail: string }>,
  ) => void;
  /** Optional fatal error observer (invoked after clean teardown on unrecoverable errors). */
  readonly onFatalError?: (error: Error) => void;
  /** Optional retry delay curve; return `null` to stop retrying. */
  readonly retryDelayMs?: (attempt: number, error: Error) => number | null;
}

/**
 * Coalesced, advisory-locked PostgreSQL `REFRESH MATERIALIZED VIEW CONCURRENTLY` coordinator.
 */
export interface MaterializedViewRefresher extends AsyncDisposable {
  /** Record a committed WAL watermark for this view and schedule debounced refresh. */
  markDirty(watermark: string): Promise<void>;
  /** Execute or coalesce a concurrent refresh immediately under advisory lock. */
  refreshNow(): Promise<
    Readonly<{
      readonly refreshed: boolean;
      readonly publishedWatermark: string | null;
      readonly pendingWatermark: string | null;
    }>
  >;
  /** Read from the view when fresh, or run live fallback / wait within deadline when dirty. */
  readWithFreshness<T>(
    options: Readonly<{
      readonly readView: () => Promise<T>;
      readonly liveFallback?: () => Promise<T>;
      readonly readDeadlineMs?: number;
      readonly signal?: AbortSignal;
    }>,
  ): Promise<Readonly<{ readonly data: T; readonly source: 'view' | 'live-fallback' }>>;
  /** Inspect current durable watermark state. */
  getState(): Promise<
    Readonly<{
      readonly target: string;
      readonly space: string;
      readonly view: string;
      readonly pendingWatermark: string | null;
      readonly publishedWatermark: string | null;
      readonly dirty: boolean;
    }>
  >;
  /** Cancel pending debounce timers and release pooled connections. */
  close(): Promise<void>;
}

/**
 * One durable downstream consumer composed inside `createCdcFanoutDeliverer`.
 */
export interface CdcDurableSink {
  /** Stable operator-visible sink identifier. */
  readonly name: string;
  /**
   * Durably accept a committed CDC batch. Must return `{ status: 'delivered' }` only after
   * durable persistence; any other status or rejection prevents PG WAL acknowledgement.
   */
  deliver(
    commit: Readonly<{
      readonly checkpoint: string;
      readonly changes: readonly Readonly<{
        readonly space: string;
        readonly eventId: string;
        readonly payload: unknown;
      }>[];
    }>,
  ): Promise<
    | Readonly<{ readonly status: 'delivered' }>
    | Readonly<{
      readonly status: 'rejected' | 'cancelled' | 'delivery-unknown';
      readonly reason?: string;
    }>
  >;
}
