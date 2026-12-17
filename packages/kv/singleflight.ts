/**
 * @module @netscript/kv/singleflight
 *
 * Opt-in fenced read-through caching and singleflight request coalescing with soft-TTL /
 * stale-while-revalidate caching for `@netscript/kv`.
 *
 * @example
 * ```ts
 * import { createSingleflight } from '@netscript/kv/singleflight';
 *
 * const sf = createSingleflight({ softTtlMs: 500, staleWhileRevalidateMs: 2_000 });
 * const value = await sf.do('dashboard:summary', () => Promise.resolve({ ok: true }));
 * ```
 */

export {
  createSingleflight,
  DEFAULT_SINGLEFLIGHT_MAX_CACHED_ENTRIES,
  type SingleflightCallOptions,
  type SingleflightGroup,
  type SingleflightOptions,
  type SingleflightResult,
} from './src/singleflight.ts';

export type {
  AtomicCheck,
  AtomicMutation,
  AtomicResult,
  KvEntry,
  KvKey,
  KvListOptions,
  KvSetOptions,
  KvStore,
} from './types/mod.ts';
export type { FencedKv, FillLimits, FillStore, OpenFill } from './types/fill.ts';
export {
  type CacheEviction,
  type CacheKey,
  type ReadCache,
  type ReadCacheEvent,
  type ReadCacheOptions,
  type ReadCacheResult,
  ReadCacheUnavailable,
} from './src/read-cache/contract.ts';
export { evictCacheKeys } from './src/read-cache/keys.ts';
export { createReadCache } from './src/read-cache/cache.ts';
