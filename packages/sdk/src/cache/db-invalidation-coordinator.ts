import { createSingleflight } from '@netscript/kv/singleflight';
import {
  buildDbCachePrefix,
  buildDbCacheQueryKey,
  type DbCacheCommitInput,
  type DbCacheCoordinator,
  type DbCacheCoordinatorOptions,
  encodeMonotonicWatermark,
} from './db-invalidation-core.ts';

/**
 * Create a generation-fenced, singleflight-coalesced server query cache coordinator.
 *
 * Guarantees that concurrent misses coalesce via `@netscript/kv/singleflight`, in-flight
 * loads racing with committed invalidations never poison L1 or L2 caches, missed local
 * notifications cannot serve stale data, and generation-store outages bypass directly to
 * the live authorized loader while queueing invalidations durably in `pendingStore`.
 *
 * @param options Registry, generation store, optional L2 `CacheQuery`, pending store, and timing controls.
 * @returns Configured {@link DbCacheCoordinator}.
 * @example
 * ```ts
 * import {
 *   createDbCacheCoordinator,
 *   createMemoryDbCacheGenerationStore,
 *   defineDbCacheRegistry,
 * } from '@netscript/sdk/cache/db-invalidation';
 * const coordinator = createDbCacheCoordinator({
 *   registry: defineDbCacheRegistry([
 *     { target: 'main', space: 'orders', entity: 'orders', scope: 'tenant' },
 *   ]),
 *   generationStore: createMemoryDbCacheGenerationStore(),
 * });
 * ```
 */
export function createDbCacheCoordinator(
  options: DbCacheCoordinatorOptions,
): DbCacheCoordinator {
  const bypassOnStoreError = options.bypassOnStoreError !== false;
  const defaultCacheTimeMs = options.defaultCacheTimeMs ?? 300_000;
  const now = options.now ?? Date.now;
  const singleflight = createSingleflight({
    softTtlMs: options.softTtlMs ?? 0,
    staleWhileRevalidateMs: options.staleWhileRevalidateMs ?? 0,
    ...(options.maxCachedEntries !== undefined
      ? { maxCachedEntries: options.maxCachedEntries }
      : {}),
    now,
  });

  const activeFlightKeysByPrefix = new Map<string, Set<string>>();
  let pendingCounter = 0;

  const trackFlightKey = (prefix: string, flightKey: string): void => {
    let set = activeFlightKeysByPrefix.get(prefix);
    if (!set) {
      set = new Set<string>();
      activeFlightKeysByPrefix.set(prefix, set);
    }
    set.add(flightKey);
  };

  const forgetLocal = (prefix?: string): void => {
    if (prefix === undefined) {
      singleflight.clear();
      activeFlightKeysByPrefix.clear();
      return;
    }
    const keys = activeFlightKeysByPrefix.get(prefix);
    if (keys) {
      for (const k of keys) singleflight.forget(k);
      activeFlightKeysByPrefix.delete(prefix);
    }
  };

  const toError = (err: unknown): Error => err instanceof Error ? err : new Error(String(err));

  async function readWithMetadata<TData>(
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
  > {
    const entry = options.registry.resolve(request.target, request.space, request.entity);
    if (!entry) {
      throw new TypeError(
        `Unregistered DB cache entity '${request.target}.${request.space}.${request.entity}'.`,
      );
    }
    const prefix = buildDbCachePrefix({
      target: entry.target,
      space: entry.space,
      entity: entry.entity,
      scope: entry.scope,
      tenantId: entry.scope === 'tenant' ? request.tenantId : undefined,
    });

    let generationBefore: number;
    try {
      generationBefore = await options.generationStore.getGeneration(prefix);
    } catch (error) {
      const err = toError(error);
      options.onStoreError?.(err);
      if (!bypassOnStoreError) throw err;
      const value = await request.loader();
      return Object.freeze({
        value,
        shared: false,
        stale: false,
        source: 'bypass' as const,
        generation: null,
        fenceTripped: false,
      });
    }

    const l2Key = buildDbCacheQueryKey({
      prefix,
      generation: generationBefore,
      queryKey: request.queryKey,
    });
    const flightKey = `${prefix}:g:${generationBefore}:${JSON.stringify(request.queryKey)}`;
    trackFlightKey(prefix, flightKey);

    const softTtlMs = request.softTtlMs ?? entry.softTtlMs;
    const staleWhileRevalidateMs = request.staleWhileRevalidateMs ?? entry.staleWhileRevalidateMs;
    const cacheTimeMs = request.cacheTimeMs ?? entry.cacheTimeMs ?? defaultCacheTimeMs;

    let loadedFrom: 'cache' | 'loader' = 'cache';
    let fenceTripped = false;

    const result = await singleflight.execute<TData>(
      flightKey,
      async () => {
        if (options.cacheQuery) {
          const cached = await options.cacheQuery.getCachedData<TData>(l2Key);
          if (cached !== null) {
            let genCheck: number | null = generationBefore;
            try {
              genCheck = await options.generationStore.getGeneration(prefix);
            } catch (error) {
              options.onStoreError?.(toError(error));
              genCheck = null;
            }
            if (genCheck === generationBefore) {
              loadedFrom = 'cache';
              return cached;
            }
          }
        }

        loadedFrom = 'loader';
        const fresh = await request.loader();

        let generationAfter: number | null = null;
        try {
          generationAfter = await options.generationStore.getGeneration(prefix);
        } catch (error) {
          options.onStoreError?.(toError(error));
        }

        if (generationAfter !== generationBefore) {
          fenceTripped = true;
          singleflight.forget(flightKey);
          return fresh;
        }

        if (options.cacheQuery) {
          await options.cacheQuery.setCachedData(l2Key, fresh, cacheTimeMs);
        }
        return fresh;
      },
      {
        ...(softTtlMs !== undefined ? { softTtlMs } : {}),
        ...(staleWhileRevalidateMs !== undefined ? { staleWhileRevalidateMs } : {}),
      },
    );

    if (fenceTripped) {
      singleflight.forget(flightKey);
    }

    return Object.freeze({
      value: result.value,
      shared: result.shared,
      stale: result.stale,
      source: result.shared ? 'loader' : loadedFrom,
      generation: generationBefore,
      fenceTripped,
    });
  }

  const flushPending: DbCacheCoordinator['flushPending'] = async () => {
    if (!options.pendingStore) {
      return Object.freeze({ flushed: 0, remaining: 0 });
    }
    const records = await options.pendingStore.list();
    let flushed = 0;
    for (const rec of records) {
      try {
        await options.generationStore.advance(rec.prefix, rec.watermark);
        forgetLocal(rec.prefix);
        await options.cacheQuery?.invalidateQueries([rec.prefix]);
        await options.pendingStore.acknowledge(rec.id);
        flushed += 1;
      } catch (error) {
        options.onStoreError?.(toError(error));
        break;
      }
    }
    const remaining = Math.max(0, records.length - flushed);
    return Object.freeze({ flushed, remaining });
  };

  return Object.freeze({
    async read<TData>(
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
    ): Promise<TData> {
      return (await readWithMetadata<TData>(request)).value;
    },
    readWithMetadata,
    async applyCommit(input: DbCacheCommitInput) {
      const watermark = encodeMonotonicWatermark(input.watermark);
      const affected = options.registry.resolveAffected({
        target: input.target,
        space: input.space,
        entity: input.entity,
      });
      if (affected.length === 0) {
        return Object.freeze({ queued: false, results: Object.freeze([]) });
      }

      const prefixes = affected.map((entry) =>
        buildDbCachePrefix({
          target: entry.target,
          space: entry.space,
          entity: entry.entity,
          scope: entry.scope,
          tenantId: entry.scope === 'tenant' ? input.tenantId : undefined,
        })
      );

      let queuedAny = false;
      const results: {
        readonly prefix: string;
        readonly advanced: boolean;
        readonly generation: number | null;
        readonly watermark: string;
      }[] = [];

      for (const prefix of prefixes) {
        forgetLocal(prefix);
        await options.cacheQuery?.invalidateQueries([prefix]);
        try {
          const outcome = await options.generationStore.advance(prefix, watermark);
          results.push(Object.freeze({
            prefix,
            advanced: outcome.advanced,
            generation: outcome.generation,
            watermark: outcome.watermark,
          }));
        } catch (error) {
          const err = toError(error);
          options.onStoreError?.(err);
          if (!options.pendingStore) throw err;
          pendingCounter += 1;
          await options.pendingStore.enqueue(Object.freeze({
            id: `${now()}-${pendingCounter}-${prefix}`,
            prefix,
            watermark,
            createdAt: now(),
          }));
          queuedAny = true;
          results.push(Object.freeze({
            prefix,
            advanced: false,
            generation: null,
            watermark,
          }));
        }
      }

      return Object.freeze({ queued: queuedAny, results: Object.freeze(results) });
    },
    flushPending,
    forgetLocal,
  });
}
