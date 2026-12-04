/**
 * @module @netscript/kv/singleflight
 *
 * Opt-in singleflight request coalescing and optional soft-TTL /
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
