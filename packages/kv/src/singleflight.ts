/**
 * Singleflight per-key request coalescing and optional soft-TTL /
 * stale-while-revalidate caching to prevent cache-stampede thundering herds.
 *
 * @example
 * ```ts
 * import { createSingleflight } from '@netscript/kv/singleflight';
 *
 * const fetchUserFromDb = (id: string) => Promise.resolve({ id });
 * const sf = createSingleflight();
 * const user = await sf.do('user:42', () => fetchUserFromDb('42'));
 * void user;
 * ```
 *
 * @module
 */

/** Default maximum number of cached soft-TTL entries retained in memory. */
export const DEFAULT_SINGLEFLIGHT_MAX_CACHED_ENTRIES = 4096;

/** Metadata returned alongside a coalesced result from {@link SingleflightGroup.execute}. */
export interface SingleflightResult<T> {
  /** Resolved loader value or cached entry value. */
  readonly value: T;
  /** `true` when this caller joined an existing in-flight loader for the same key. */
  readonly shared: boolean;
  /** `true` when the value was served from the soft-TTL stale-while-revalidate window. */
  readonly stale: boolean;
}

/** Per-group configuration options for {@link createSingleflight}. */
export interface SingleflightOptions {
  /** Default fresh soft-TTL in milliseconds after a successful load (default: `0`). */
  readonly softTtlMs?: number;
  /** Default stale-while-revalidate window in milliseconds after `softTtlMs` expires (default: `0`). */
  readonly staleWhileRevalidateMs?: number;
  /** Maximum cached soft-TTL/SWR entries kept in memory before LRU eviction (default: `4096`). */
  readonly maxCachedEntries?: number;
  /** Optional clock provider in epoch milliseconds (default: `Date.now`). */
  readonly now?: () => number;
  /** Optional observer invoked when a background SWR refresh rejects. */
  readonly onBackgroundError?: (key: string, error: unknown) => void;
}

/** Per-invocation overrides accepted by {@link SingleflightGroup.execute} and {@link SingleflightGroup.do}. */
export interface SingleflightCallOptions {
  /** Overrides the group `softTtlMs` for this load result. */
  readonly softTtlMs?: number;
  /** Overrides the group `staleWhileRevalidateMs` for this load result. */
  readonly staleWhileRevalidateMs?: number;
}

/** Singleflight coalescer instance returned by {@link createSingleflight}. */
export interface SingleflightGroup {
  /**
   * Coalesces concurrent invocations sharing `key` onto a single active `loader` call
   * and returns the resolved value directly.
   *
   * @param key Cache/coalescing key.
   * @param loader Async producer executed at most once per concurrent miss.
   * @param options Optional per-call soft-TTL and SWR overrides.
   * @returns Resolved value from `loader` or active soft-TTL cache.
   */
  do<T>(
    key: string,
    loader: () => Promise<T>,
    options?: SingleflightCallOptions,
  ): Promise<T>;

  /**
   * Coalesces concurrent invocations sharing `key` and returns `{ value, shared, stale }` metadata.
   *
   * @param key Cache/coalescing key.
   * @param loader Async producer executed at most once per concurrent miss.
   * @param options Optional per-call soft-TTL and SWR overrides.
   * @returns Coalesced value plus `shared` and `stale` flags.
   */
  execute<T>(
    key: string,
    loader: () => Promise<T>,
    options?: SingleflightCallOptions,
  ): Promise<SingleflightResult<T>>;

  /** Evicts any cached or in-flight entry for `key` so subsequent calls reload cleanly. */
  forget(key: string): void;

  /** Evicts all cached and in-flight entries across the group. */
  clear(): void;

  /** Number of keys currently executing an in-flight loader. */
  readonly inFlightCount: number;

  /** Number of keys currently stored in the bounded soft-TTL/SWR cache. */
  readonly cachedCount: number;
}

interface InFlightEntry {
  promise?: Promise<unknown>;
  readonly epoch: number;
}

interface CachedEntry {
  readonly value: unknown;
  readonly freshUntilMs: number;
  readonly staleUntilMs: number;
}

function assertNonNegativeFinite(name: string, value: number): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`Singleflight ${name} must be a non-negative finite number.`);
  }
  return value;
}

/**
 * Creates a bounded per-key singleflight coalescer with error isolation and
 * optional soft-TTL stale-while-revalidate caching.
 *
 * When multiple concurrent callers request the same `key`, only one `loader`
 * invocation executes. If `loader` rejects, the in-flight slot is cleared
 * before subsequent calls retry, and all callers sharing that failed flight
 * receive the same rejection.
 *
 * @param options Group configuration for soft-TTL, SWR, cache capacity, clock, and error hook.
 * @returns Configured {@link SingleflightGroup} coalescer.
 * @example
 * ```ts
 * import { createSingleflight } from '@netscript/kv/singleflight';
 *
 * const queryStats = () => Promise.resolve({ visits: 1 });
 * const group = createSingleflight({ softTtlMs: 1_000, staleWhileRevalidateMs: 5_000 });
 * const value = await group.do('stats:daily', () => queryStats());
 * void value;
 * ```
 */
export function createSingleflight(options: SingleflightOptions = {}): SingleflightGroup {
  const defaultSoftTtlMs = assertNonNegativeFinite('softTtlMs', options.softTtlMs ?? 0);
  const defaultSwrMs = assertNonNegativeFinite(
    'staleWhileRevalidateMs',
    options.staleWhileRevalidateMs ?? 0,
  );
  const maxCachedEntries = options.maxCachedEntries ?? DEFAULT_SINGLEFLIGHT_MAX_CACHED_ENTRIES;
  if (!Number.isInteger(maxCachedEntries) || maxCachedEntries < 0) {
    throw new RangeError('Singleflight maxCachedEntries must be a non-negative integer.');
  }

  const now = options.now ?? Date.now;
  const inFlight = new Map<string, InFlightEntry>();
  const cached = new Map<string, CachedEntry>();
  const forgottenKeyEpochs = new Map<string, number>();
  const maxForgottenKeyEpochs = maxCachedEntries > 0
    ? Math.max(maxCachedEntries, 64)
    : DEFAULT_SINGLEFLIGHT_MAX_CACHED_ENTRIES;
  let globalEpoch = 0;

  const getKeyEpoch = (key: string): number => globalEpoch + (forgottenKeyEpochs.get(key) ?? 0);

  const writeCache = (
    key: string,
    value: unknown,
    softTtlMs: number,
    swrMs: number,
    callEpoch: number,
  ): void => {
    if (maxCachedEntries === 0 || (softTtlMs === 0 && swrMs === 0)) {
      return;
    }
    if (getKeyEpoch(key) !== callEpoch) {
      return;
    }
    const loadedAtMs = now();
    cached.delete(key);
    while (cached.size >= maxCachedEntries) {
      const oldest = cached.keys().next().value;
      if (oldest === undefined) break;
      cached.delete(oldest);
    }
    cached.set(key, {
      value,
      freshUntilMs: loadedAtMs + softTtlMs,
      staleUntilMs: loadedAtMs + softTtlMs + swrMs,
    });
  };

  const launchFlight = <T>(
    key: string,
    loader: () => Promise<T>,
    softTtlMs: number,
    swrMs: number,
  ): Promise<T> => {
    const callEpoch = getKeyEpoch(key);
    const entry: InFlightEntry = { epoch: callEpoch };
    const flightPromise: Promise<T> = (async () => {
      try {
        const value = await loader();
        writeCache(key, value, softTtlMs, swrMs, callEpoch);
        return value;
      } finally {
        if (inFlight.get(key) === entry) {
          inFlight.delete(key);
        }
      }
    })();
    entry.promise = flightPromise;
    inFlight.set(key, entry);
    return flightPromise;
  };

  const execute = async <T>(
    key: string,
    loader: () => Promise<T>,
    callOptions?: SingleflightCallOptions,
  ): Promise<SingleflightResult<T>> => {
    const softTtlMs = assertNonNegativeFinite(
      'softTtlMs',
      callOptions?.softTtlMs ?? defaultSoftTtlMs,
    );
    const swrMs = assertNonNegativeFinite(
      'staleWhileRevalidateMs',
      callOptions?.staleWhileRevalidateMs ?? defaultSwrMs,
    );

    const existingCache = cached.get(key);
    if (existingCache) {
      const currentMs = now();
      if (currentMs < existingCache.freshUntilMs) {
        cached.delete(key);
        cached.set(key, existingCache);
        return { value: existingCache.value as T, shared: false, stale: false };
      }
      if (currentMs < existingCache.staleUntilMs) {
        cached.delete(key);
        cached.set(key, existingCache);
        if (!inFlight.has(key)) {
          const refresh = launchFlight(key, loader, softTtlMs, swrMs);
          refresh.catch((error: unknown) => {
            options.onBackgroundError?.(key, error);
          });
        }
        return { value: existingCache.value as T, shared: false, stale: true };
      }
      cached.delete(key);
    }

    const active = inFlight.get(key);
    if (active) {
      const value = (await active.promise) as T;
      return { value, shared: true, stale: false };
    }

    const value = await launchFlight(key, loader, softTtlMs, swrMs);
    return { value, shared: false, stale: false };
  };

  return {
    async do<T>(
      key: string,
      loader: () => Promise<T>,
      callOptions?: SingleflightCallOptions,
    ): Promise<T> {
      const result = await execute(key, loader, callOptions);
      return result.value;
    },
    execute,
    forget(key: string): void {
      if (inFlight.has(key)) {
        const nextEpoch = (forgottenKeyEpochs.get(key) ?? 0) + 1;
        forgottenKeyEpochs.delete(key);
        while (forgottenKeyEpochs.size >= maxForgottenKeyEpochs) {
          const oldest = forgottenKeyEpochs.keys().next().value;
          if (oldest === undefined) break;
          forgottenKeyEpochs.delete(oldest);
        }
        forgottenKeyEpochs.set(key, nextEpoch);
      }
      cached.delete(key);
      inFlight.delete(key);
    },
    clear(): void {
      globalEpoch += 1;
      forgottenKeyEpochs.clear();
      cached.clear();
      inFlight.clear();
    },
    get inFlightCount(): number {
      return inFlight.size;
    },
    get cachedCount(): number {
      return cached.size;
    },
  };
}
