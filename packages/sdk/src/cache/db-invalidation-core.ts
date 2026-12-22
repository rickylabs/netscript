const PG_LSN_PATTERN = /^([0-9A-Fa-f]{1,8})\/([0-9A-Fa-f]{1,8})$/;
const HEX16_PATTERN = /^[0-9a-fA-F]{16}$/;
const UINT_DECIMAL_PATTERN = /^\d+$/;
const MAX_UINT64 = 0xffff_ffff_ffff_ffffn;

/** Visibility and tenant-isolation scope of a cached database entity. */
export type DbCacheScope = 'tenant' | 'public' | 'cross-tenant';

/** Declarative registration for one cacheable table or materialized view. */
export interface DbCacheRegistryEntry {
  /** Logical database target identifier. */
  readonly target: string;
  /** Owning NetScript space identifier. */
  readonly space: string;
  /** Physical table or view name. */
  readonly entity: string;
  /** Isolation scope governing cache prefix derivation. */
  readonly scope: DbCacheScope;
  /** Upstream source entities whose commits also invalidate this derived entry. */
  readonly dependsOn?: readonly Readonly<{
    readonly target?: string;
    readonly space: string;
    readonly entity: string;
  }>[];
  /** Optional default soft-TTL in milliseconds for singleflight coalescing. */
  readonly softTtlMs?: number;
  /** Optional default stale-while-revalidate window in milliseconds. */
  readonly staleWhileRevalidateMs?: number;
  /** Optional L2 KV cache expiry in milliseconds. */
  readonly cacheTimeMs?: number;
}

/** Validated immutable registry mapping database entities to cache scopes and dependencies. */
export interface DbCacheRegistry {
  /** Registered entries in declaration order. */
  readonly entries: readonly DbCacheRegistryEntry[];
  /** Look up one registered entity by `(target, space, entity)`. */
  resolve(target: string, space: string, entity: string): DbCacheRegistryEntry | undefined;
  /** Resolve an entity and every registered derived entry depending on it. */
  resolveAffected(
    source: Readonly<{ readonly target: string; readonly space: string; readonly entity: string }>,
  ): readonly DbCacheRegistryEntry[];
}

/** Shared monotonic generation and watermark store (in-memory or Redis/Garnet). */
export interface DbCacheGenerationStore {
  /** Read the current generation counter for a cache prefix (defaults to `0`). */
  getGeneration(prefix: string): Promise<number>;
  /** Read the current generations for multiple prefixes in order. */
  getGenerations?(prefixes: readonly string[]): Promise<readonly number[]>;
  /** Read the highest recorded 16-char hex watermark for a cache prefix, or `null`. */
  getWatermark(prefix: string): Promise<string | null>;
  /**
   * Atomically advance a prefix's watermark and increment its generation strictly when
   * `watermark` is greater than the currently stored watermark.
   */
  advance(
    prefix: string,
    watermark: string,
  ): Promise<
    Readonly<{
      readonly advanced: boolean;
      readonly generation: number;
      readonly watermark: string;
    }>
  >;
}

/** Durable record representing one database invalidation queued during a cache-store outage. */
export interface PendingInvalidationRecord {
  /** Stable record identifier for idempotent acknowledgement after replay. */
  readonly id: string;
  /** Target cache prefix to advance on recovery. */
  readonly prefix: string;
  /** Monotonic 16-char lowercase hex watermark to apply. */
  readonly watermark: string;
  /** Epoch milliseconds when this pending invalidation was durably enqueued. */
  readonly createdAt: number;
}

/** Durable persistence port retaining pending invalidations across store outages and restarts. */
export interface PendingInvalidationStorePort {
  /** Durably persist one pending invalidation before returning. */
  enqueue(record: PendingInvalidationRecord): Promise<void>;
  /** List all unacknowledged pending invalidations in replay order. */
  list(): Promise<readonly PendingInvalidationRecord[]>;
  /** Remove one pending invalidation strictly after durable generation advancement. */
  acknowledge(id: string): Promise<void>;
}

/** Narrow structural Redis/Garnet command client accepted without depending on `ioredis`. */
export interface RedisEvalClient {
  /** Execute a Lua script atomically (`EVAL script numkeys key... arg...`). */
  eval(script: string, numKeys: number, ...keysAndArgs: (string | number)[]): Promise<unknown>;
  /** Read one string key (`GET key`), returning `null` when absent. */
  get(key: string): Promise<string | null>;
  /** Optional batched multi-get (`MGET key...`). */
  mget?(...keys: string[]): Promise<readonly (string | null)[]>;
}

/** One committed database mutation event triggering monotonic cache invalidation. */
export interface DbCacheCommitInput {
  /** Logical database target identifier. */
  readonly target: string;
  /** Owning NetScript space identifier. */
  readonly space: string;
  /** Mutated source table or refreshed materialized view name. */
  readonly entity: string;
  /** Commit LSN (`X/Y`) or monotonic unsigned 64-bit watermark token. */
  readonly watermark: string | bigint | number;
  /** Tenant identifier required when invalidating a `'tenant'`-scoped entity. */
  readonly tenantId?: string;
}

/** Configuration for constructing a generation-fenced {@link DbCacheCoordinator}. */
export interface DbCacheCoordinatorOptions {
  /** Validated cache registry for target entities and derived views. */
  readonly registry: DbCacheRegistry;
  /** Shared monotonic generation store (e.g. Redis/Garnet or in-memory). */
  readonly generationStore: DbCacheGenerationStore;
  /** Optional durable pending-invalidation store for cache-store outage recovery. */
  readonly pendingStore?: PendingInvalidationStorePort;
  /** Optional L2 `CacheQuery`-compatible store for cross-request persistence. */
  readonly cacheQuery?: Readonly<{
    getCachedData<TData>(
      queryKey: readonly (string | number | boolean | null)[],
    ): Promise<TData | null>;
    setCachedData<TData>(
      queryKey: readonly (string | number | boolean | null)[],
      data: TData,
      cacheTime?: number,
    ): Promise<void>;
    invalidateQueries(
      queryKeyPrefix: readonly (string | number | boolean | null)[],
    ): Promise<void>;
  }>;
  /** Default singleflight fresh soft-TTL in milliseconds (default `0`). */
  readonly softTtlMs?: number;
  /** Default singleflight stale-while-revalidate window in milliseconds (default `0`). */
  readonly staleWhileRevalidateMs?: number;
  /** Maximum bounded singleflight entries retained in memory (default `4096`). */
  readonly maxCachedEntries?: number;
  /** Default L2 cache TTL in milliseconds when `cacheQuery` is provided (default `300_000`). */
  readonly defaultCacheTimeMs?: number;
  /** Bypass cache directly to the live authorized loader on generation-store outage (default `true`). */
  readonly bypassOnStoreError?: boolean;
  /** Optional clock provider in epoch milliseconds (default `Date.now`). */
  readonly now?: () => number;
  /** Optional observer for generation-store degradation or recovery events. */
  readonly onStoreError?: (error: Error) => void;
}

/** Generation-fenced, singleflight-coalesced server query cache coordinator. */
export interface DbCacheCoordinator {
  /** Execute a generation-fenced cached read and return the resolved value. */
  read<TData>(
    request: Readonly<{
      readonly target: string;
      readonly space: string;
      readonly entity: string;
      readonly tenantId?: string;
      readonly queryKey: readonly (string | number | boolean | null)[];
      readonly loader: () => Promise<TData>;
      readonly softTtlMs?: number;
      readonly staleWhileRevalidateMs?: number;
      readonly cacheTimeMs?: number;
    }>,
  ): Promise<TData>;
  /** Execute a generation-fenced cached read and return execution metadata (`shared`, `stale`, `source`). */
  readWithMetadata<TData>(
    request: Readonly<{
      readonly target: string;
      readonly space: string;
      readonly entity: string;
      readonly tenantId?: string;
      readonly queryKey: readonly (string | number | boolean | null)[];
      readonly loader: () => Promise<TData>;
      readonly softTtlMs?: number;
      readonly staleWhileRevalidateMs?: number;
      readonly cacheTimeMs?: number;
    }>,
  ): Promise<
    Readonly<{
      readonly value: TData;
      readonly shared: boolean;
      readonly stale: boolean;
      readonly source: 'cache' | 'loader' | 'bypass';
      readonly generation: number | null;
      readonly fenceTripped: boolean;
    }>
  >;
  /** Apply a committed database invalidation across matching and dependent prefixes. */
  applyCommit(
    input: DbCacheCommitInput,
  ): Promise<
    Readonly<{
      readonly queued: boolean;
      readonly results: readonly Readonly<{
        readonly prefix: string;
        readonly advanced: boolean;
        readonly generation: number | null;
        readonly watermark: string;
      }>[];
    }>
  >;
  /** Replay all durably queued pending invalidations and acknowledge succeeded records. */
  flushPending(): Promise<Readonly<{ readonly flushed: number; readonly remaining: number }>>;
  /** Evict all in-memory singleflight entries for one prefix or the entire coordinator. */
  forgetLocal(prefix?: string): void;
}

function assertSegment(value: string, label: string): string {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0')) {
    throw new TypeError(`DB cache ${label} must be a non-empty string without null bytes.`);
  }
  return encodeURIComponent(value.trim());
}

/**
 * Encode a PostgreSQL LSN (`hi/lo`) or unsigned 64-bit integer into a fixed-width
 * 16-character lowercase zero-padded hexadecimal string suitable for exact Lua 5.1
 * lexicographic comparison without 53-bit float truncation.
 *
 * @param watermark PostgreSQL LSN (`'0/16B3748'`), 16-char hex string, decimal string, bigint, or safe non-negative integer.
 * @returns Fixed-width 16-char lowercase hex watermark string.
 * @example
 * ```ts
 * import { encodeMonotonicWatermark } from '@netscript/sdk/cache/db-invalidation';
 * const wm = encodeMonotonicWatermark('0/16B3748');
 * ```
 */
export function encodeMonotonicWatermark(watermark: string | bigint | number): string {
  if (typeof watermark === 'bigint') {
    if (watermark < 0n || watermark > MAX_UINT64) {
      throw new RangeError('Monotonic watermark bigint must be within unsigned 64-bit range.');
    }
    return watermark.toString(16).padStart(16, '0');
  }
  if (typeof watermark === 'number') {
    if (!Number.isSafeInteger(watermark) || watermark < 0) {
      throw new RangeError('Monotonic watermark number must be a non-negative safe integer.');
    }
    return BigInt(watermark).toString(16).padStart(16, '0');
  }
  if (typeof watermark !== 'string') {
    throw new TypeError('Monotonic watermark must be a PostgreSQL LSN string, bigint, or number.');
  }
  const trimmed = watermark.trim();
  const lsnMatch = PG_LSN_PATTERN.exec(trimmed);
  if (lsnMatch) {
    const hi = BigInt(`0x${lsnMatch[1]!}`);
    const lo = BigInt(`0x${lsnMatch[2]!}`);
    return ((hi << 32n) | lo).toString(16).padStart(16, '0');
  }
  if (HEX16_PATTERN.test(trimmed)) return trimmed.toLowerCase();
  if (UINT_DECIMAL_PATTERN.test(trimmed)) {
    const value = BigInt(trimmed);
    if (value > MAX_UINT64) {
      throw new RangeError('Monotonic watermark decimal exceeds unsigned 64-bit range.');
    }
    return value.toString(16).padStart(16, '0');
  }
  throw new TypeError('Invalid monotonic watermark format.');
}

/**
 * Compare two PostgreSQL LSNs or encoded monotonic watermarks (`-1 | 0 | 1`).
 *
 * @param left First watermark token.
 * @param right Second watermark token.
 * @returns `-1` when `left < right`, `0` when equal, `1` when `left > right`.
 * @example
 * ```ts
 * import { compareWatermarks } from '@netscript/sdk/cache/db-invalidation';
 * const order = compareWatermarks('0/16B3748', '0/16B3790');
 * ```
 */
export function compareWatermarks(
  left: string | bigint | number,
  right: string | bigint | number,
): -1 | 0 | 1 {
  const a = encodeMonotonicWatermark(left);
  const b = encodeMonotonicWatermark(right);
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/**
 * Derive a deterministic, collision-free cache prefix for a target entity and isolation scope.
 *
 * @param input Target, space, entity, isolation scope, and optional tenant identifier.
 * @returns Deterministic cache prefix string.
 * @example
 * ```ts
 * import { buildDbCachePrefix } from '@netscript/sdk/cache/db-invalidation';
 * const prefix = buildDbCachePrefix({
 *   target: 'main',
 *   space: 'orders',
 *   entity: 'orders',
 *   scope: 'tenant',
 *   tenantId: 't_1',
 * });
 * ```
 */
export function buildDbCachePrefix(
  input: Readonly<{
    readonly target: string;
    readonly space: string;
    readonly entity: string;
    readonly scope: DbCacheScope;
    readonly tenantId?: string;
  }>,
): string {
  const t = assertSegment(input.target, 'target');
  const s = assertSegment(input.space, 'space');
  const e = assertSegment(input.entity, 'entity');
  if (input.scope === 'tenant') {
    if (!input.tenantId || !input.tenantId.trim()) {
      throw new TypeError('Tenant-scoped DB cache prefix requires a non-empty tenantId.');
    }
    return `db:${t}:${s}:${e}:tenant:${assertSegment(input.tenantId, 'tenantId')}`;
  }
  if (input.tenantId !== undefined) {
    throw new TypeError(
      `DB cache scope '${input.scope}' must not supply tenantId when deriving a prefix.`,
    );
  }
  return `db:${t}:${s}:${e}:${input.scope}`;
}

/**
 * Build a generation-fenced `CacheQuery` key tuple prefixed by the entity cache prefix.
 *
 * @param input Prefix, non-negative integer generation, and caller query key segments.
 * @returns Frozen query key tuple safe for `CacheQuery` storage and prefix invalidation.
 * @example
 * ```ts
 * import { buildDbCacheQueryKey } from '@netscript/sdk/cache/db-invalidation';
 * const key = buildDbCacheQueryKey({
 *   prefix: 'db:main:orders:orders:tenant:t_1',
 *   generation: 3,
 *   queryKey: ['list', 'open'],
 * });
 * ```
 */
export function buildDbCacheQueryKey(
  input: Readonly<{
    readonly prefix: string;
    readonly generation: number;
    readonly queryKey: readonly (string | number | boolean | null)[];
  }>,
): readonly (string | number | boolean | null)[] {
  if (!input.prefix.trim()) throw new TypeError('DB cache prefix must be non-empty.');
  if (!Number.isSafeInteger(input.generation) || input.generation < 0) {
    throw new RangeError('DB cache generation must be a non-negative safe integer.');
  }
  return Object.freeze([input.prefix, `g:${input.generation}`, ...input.queryKey]);
}

/**
 * Validate and freeze a declarative database cache registry.
 *
 * @param entries Registered table and materialized-view cache entries.
 * @returns Frozen {@link DbCacheRegistry} supporting direct and dependent entity lookup.
 * @example
 * ```ts
 * import { defineDbCacheRegistry } from '@netscript/sdk/cache/db-invalidation';
 * const registry = defineDbCacheRegistry([
 *   { target: 'main', space: 'orders', entity: 'orders', scope: 'tenant' },
 * ]);
 * ```
 */
export function defineDbCacheRegistry(
  entries: readonly DbCacheRegistryEntry[],
): DbCacheRegistry {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new TypeError('defineDbCacheRegistry requires at least one entry.');
  }
  const byKey = new Map<string, DbCacheRegistryEntry>();
  const dependents = new Map<string, DbCacheRegistryEntry[]>();
  const frozenEntries: DbCacheRegistryEntry[] = [];

  const entityKey = (target: string, space: string, entity: string): string =>
    `${assertSegment(target, 'target')}:${assertSegment(space, 'space')}:${
      assertSegment(entity, 'entity')
    }`;

  for (const raw of entries) {
    const key = entityKey(raw.target, raw.space, raw.entity);
    if (byKey.has(key)) {
      throw new TypeError(
        `Duplicate DB cache registry entry for '${raw.target}.${raw.space}.${raw.entity}'.`,
      );
    }
    const frozen: DbCacheRegistryEntry = Object.freeze({
      ...raw,
      ...(raw.dependsOn
        ? {
          dependsOn: Object.freeze(
            raw.dependsOn.map(
              (dep: NonNullable<DbCacheRegistryEntry['dependsOn']>[number]) =>
                Object.freeze({ ...dep }),
            ),
          ),
        }
        : {}),
    });
    byKey.set(key, frozen);
    frozenEntries.push(frozen);
  }

  for (const entry of frozenEntries) {
    for (const dep of entry.dependsOn ?? []) {
      const depKey = entityKey(dep.target ?? entry.target, dep.space, dep.entity);
      const list = dependents.get(depKey) ?? [];
      list.push(entry);
      dependents.set(depKey, list);
    }
  }

  return Object.freeze({
    entries: Object.freeze(frozenEntries),
    resolve(target: string, space: string, entity: string): DbCacheRegistryEntry | undefined {
      return byKey.get(entityKey(target, space, entity));
    },
    resolveAffected(
      source: Readonly<
        { readonly target: string; readonly space: string; readonly entity: string }
      >,
    ): readonly DbCacheRegistryEntry[] {
      const key = entityKey(source.target, source.space, source.entity);
      const out: DbCacheRegistryEntry[] = [];
      const seen = new Set<string>();
      const push = (entry: DbCacheRegistryEntry | undefined): void => {
        if (!entry) return;
        const k = entityKey(entry.target, entry.space, entry.entity);
        if (seen.has(k)) return;
        seen.add(k);
        out.push(entry);
      };
      push(byKey.get(key));
      for (const dep of dependents.get(key) ?? []) push(dep);
      return Object.freeze(out);
    },
  });
}
