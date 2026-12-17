/** Public read-cache policy and result types. @module */

/** Opaque, instance-owned token created by ReadCache.key(). */
export type CacheKey = { readonly __cacheKey: unique symbol };

/** Worst outcome among the requested invalidations. */
export type CacheEviction = 'evicted' | 'queued' | 'dropped';

/** Low-cardinality events without keys, payloads or exception details. */
export type ReadCacheEvent =
  | 'lookupError'
  | 'fillError'
  | 'evictionError'
  | 'evictionCapacity'
  | 'queued'
  | 'repaired'
  | 'dropped'
  | 'expired'
  | 'abandoned';

/** Construction policy for one visibility and representation namespace. */
export interface ReadCacheOptions {
  /** Version this whenever the value or visibility policy changes. */
  readonly namespace: string;
  /** Absolute lifetime from marker creation, 1–86,400,000 ms. */
  readonly ttlMs: number;
  /** Caller and loader deadline, 1–30,000 ms. Defaults to 2,000. */
  readonly loadMs?: number;
  /** Entire inline eviction budget, 1–1,000 ms. Defaults to 100. */
  readonly evictionMs?: number;
  /** Maximum simultaneous origin loads, 1–1,024. Defaults to 64. */
  readonly loaders?: number;
  /** Concurrent readers per key including the leader, 1–4,096. Defaults to 512. */
  readonly waitersPerKey?: number;
  /** Maximum distinct keys awaiting repair, 1–16,384. Defaults to 1,024. */
  readonly repairKeys?: number;
  /** Permit bounded origin reads without a fill on lookup errors. Defaults to false. */
  readonly fallbackOnStorageError?: boolean;
  /** Observe storage and repair outcomes. Observer failures are isolated. */
  readonly onEvent?: (event: ReadCacheEvent) => void;
}

/** A successful read. Only the origin caller reports a miss. */
export interface ReadCacheResult<T> {
  /** Authoritative snapshot or null for a missing row. */
  readonly value: T | null;
  /** True on a storage hit or a shared result. */
  readonly hit: boolean;
}

/** Read-through cache owned by the caller. */
export interface ReadCache<T> {
  /** Include every visibility dimension and normalized identifier in this tuple. */
  key(partition: string, ...parts: string[]): CacheKey;
  /** Read after authorization. Load from an authoritative source on a miss. */
  read(
    key: CacheKey,
    load: (signal: AbortSignal) => Promise<T | null>,
    options?: { signal?: AbortSignal },
  ): Promise<ReadCacheResult<T>>;
  /** Invalidate up to 16 keys belonging to this cache. */
  evict(keys: readonly CacheKey[]): Promise<CacheEviction>;
  /** Stop reads and local repairs without closing the supplied KV adapter. */
  close(): Promise<void>;
}

/** Redacted infrastructure failure. Origin errors and caller cancellation pass through. */
export class ReadCacheUnavailable extends Error {
  /** Stable discriminator across package boundaries. */
  readonly code: 'READ_CACHE_UNAVAILABLE' = 'READ_CACHE_UNAVAILABLE';
  /** Failure category suitable for metrics. */
  readonly reason: 'capacity' | 'deadline' | 'storage';

  /** Construct a failure without exposing a storage exception. */
  constructor(reason: 'capacity' | 'deadline' | 'storage') {
    super('Read cache unavailable');
    this.name = 'ReadCacheUnavailable';
    this.reason = reason;
  }
}
