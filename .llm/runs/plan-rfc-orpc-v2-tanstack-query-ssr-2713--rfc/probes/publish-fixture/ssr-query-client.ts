import { QueryClient } from '@tanstack/query-core';
import { ssrClientRegistry } from './_internal.ts';

/**
 * Package-owned alias for the underlying TanStack QueryClient supplied to `queryFn` context
 * (`@netscript/fresh/query/ssr`), matching `IslandQueryClient` in `@netscript/fresh/query`.
 */
export type SsrQueryFnClient = QueryClient;

/** Options accepted by `dehydrateQueryClient` (Phase A S2). */
export interface DehydrateQueryClientOptions {
  /** Include `query.meta` entries in dehydrated output. Default: `false` (SSR-safe). */
  readonly includeMeta?: boolean;
  /**
   * Include paused mutations in dehydrated output for non-SSR `QueryClient`s.
   * Default: `false` for `SsrQueryClient` (strictly enforced — passing `true` throws `TypeError`);
   * `true` for non-SSR `QueryClient`s.
   */
  readonly includeMutations?: boolean;
}

/** Options for creating a request-scoped SSR QueryClient (`@netscript/fresh/query/ssr`). */
export interface SsrQueryClientOptions {
  /** Request abort signal (e.g. `ctx.signal` from `definePage` or `ctx.req.signal`). */
  readonly signal?: AbortSignal;
  /**
   * Optional total SSR prefetch deadline in milliseconds.
   * Must be a finite positive number (> 0); invalid values throw `RangeError` synchronously.
   */
  readonly deadlineMs?: number;
  /** Freshness window applied to prefetched entries (default: `30_000` ms). */
  readonly staleTime?: number;
  /**
   * Cache retention window during the SSR request.
   * Default: `Number.POSITIVE_INFINITY` so fast queries are NEVER evicted while slower siblings
   * are still running in `Promise.all`; `dispose()` releases all entries via `clear()`.
   */
  readonly gcTime?: number;
  /** Retry count for SSR prefetches (default: `false` / `0` — fail fast on SSR). */
  readonly retry?: number | boolean;
}

/**
 * Request-scoped SSR QueryClient handle with explicit abort and disposal lifecycle (`@netscript/fresh/query/ssr`).
 * Selects the guarded TanStack query-execution and cache surface directly from `SsrQueryFnClient`
 * so both `.bind(qc)` and typed arrow-forwarding compile with zero casts while rejecting incompatible
 * `queryFn` callbacks (including extra capabilities not supplied by the runtime client).
 */
export type SsrQueryClient =
  & Pick<
    SsrQueryFnClient,
    | 'fetchQuery'
    | 'prefetchQuery'
    | 'ensureQueryData'
    | 'fetchInfiniteQuery'
    | 'prefetchInfiniteQuery'
    | 'ensureInfiniteQueryData'
    | 'query'
    | 'infiniteQuery'
    | 'refetchQueries'
    | 'invalidateQueries'
    | 'resetQueries'
    | 'getQueryData'
    | 'setQueryData'
    | 'cancelQueries'
    | 'clear'
  >
  & {
    /** Composite signal aborted on request cancellation, `deadlineMs` expiry, or `dispose()`. */
    readonly signal: AbortSignal;
    /** Abort in-flight work, cancel queries, await cooperative client-observable cleanup, clear cache, and release timers/listeners. */
    dispose(): Promise<void>;
    /** Explicit Resource Management hook (`await using qc = createSsrQueryClient(...)`). */
    [Symbol.asyncDispose](): Promise<void>;
  };

/** Create a request-scoped SSR QueryClient (`@netscript/fresh/query/ssr`). */
export function createSsrQueryClient(
  options: SsrQueryClientOptions = {},
): SsrQueryClient {
  if (
    options.deadlineMs !== undefined &&
    (!Number.isFinite(options.deadlineMs) || options.deadlineMs <= 0)
  ) {
    throw new RangeError('deadlineMs must be a finite positive number');
  }

  const controller = new AbortController();
  const inFlight = new Set<Promise<unknown>>();
  let disposed = false;
  let disposePromise: Promise<void> | undefined;
  let deadlineTimer: ReturnType<typeof setTimeout> | undefined;

  const qc = new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: options.staleTime ?? 30_000,
        gcTime: options.gcTime ?? Number.POSITIVE_INFINITY,
        retry: options.retry ?? false,
        refetchOnWindowFocus: false,
      },
    },
  });

  const abortReason = (): unknown =>
    disposed
      ? new DOMException('SSR QueryClient is disposed', 'AbortError')
      : (controller.signal.reason ??
        new DOMException('SSR QueryClient aborted', 'AbortError'));

  const onParentAbort = (): void => {
    if (!controller.signal.aborted) {
      controller.abort(
        options.signal?.reason ?? new DOMException('Aborted', 'AbortError'),
      );
    }
    void qc.cancelQueries();
  };

  if (options.signal?.aborted) {
    controller.abort(
      options.signal.reason ?? new DOMException('Aborted', 'AbortError'),
    );
  } else {
    options.signal?.addEventListener('abort', onParentAbort, { once: true });
    if (options.deadlineMs !== undefined) {
      deadlineTimer = setTimeout(() => {
        if (!controller.signal.aborted) {
          controller.abort(
            new DOMException(
              `SSR prefetch deadline (${options.deadlineMs}ms) exceeded`,
              'TimeoutError',
            ),
          );
        }
        void qc.cancelQueries();
      }, options.deadlineMs);
    }
  }

  const wrappedQueryFns = new WeakSet<(...args: never[]) => unknown>();
  const wrapOptions = <TOpts extends { queryFn?: unknown }>(
    opts: TOpts,
  ): TOpts => {
    if (typeof opts.queryFn !== 'function') return opts;
    const origFn = opts.queryFn as (ctx: { signal?: AbortSignal }) => unknown;
    if (wrappedQueryFns.has(origFn)) return opts;
    const wrappedFn = (ctx: { signal?: AbortSignal }): Promise<unknown> => {
      if (disposed || controller.signal.aborted) {
        return Promise.reject(abortReason());
      }
      const combinedSignal = ctx?.signal
        ? AbortSignal.any([ctx.signal, controller.signal])
        : controller.signal;
      const p = Promise.resolve().then(() => {
        if (disposed || controller.signal.aborted) {
          return Promise.reject(abortReason());
        }
        return origFn({ ...ctx, signal: combinedSignal });
      });
      inFlight.add(p);
      const detach = (): void => {
        inFlight.delete(p);
      };
      p.then(detach, detach);
      return p;
    };
    wrappedQueryFns.add(wrappedFn);
    return { ...opts, queryFn: wrappedFn };
  };

  const origDefaultQueryOptions = qc.defaultQueryOptions.bind(qc);
  qc.defaultQueryOptions =
    ((opts: Parameters<QueryClient['defaultQueryOptions']>[0]) =>
      wrapOptions(origDefaultQueryOptions(opts))) as QueryClient[
        'defaultQueryOptions'
      ];

  // Guard QueryCache.build, Query.fetch, and MutationCache.build so a captured context.client cannot escape lifecycle disposal.
  const queryCache = qc.getQueryCache();
  const origBuildQuery = queryCache.build.bind(queryCache);
  const guardedQueries = new WeakSet<object>();
  queryCache.build = ((
    clientArg: QueryClient,
    buildOpts: Parameters<typeof queryCache.build>[1],
    state?: Parameters<typeof queryCache.build>[2],
  ) => {
    if (disposed || controller.signal.aborted) throw abortReason();
    const query = origBuildQuery(clientArg, buildOpts, state);
    if (!guardedQueries.has(query)) {
      guardedQueries.add(query);
      const origQueryFetch = query.fetch.bind(query);
      query.fetch = ((
        fetchOpts?: Parameters<typeof query.fetch>[0],
        fetchMeta?: Parameters<typeof query.fetch>[1],
      ) => {
        if (disposed || controller.signal.aborted) {
          return Promise.reject(abortReason());
        }
        const guardedOpts = fetchOpts ? wrapOptions(fetchOpts as { queryFn?: unknown }) : fetchOpts;
        return origQueryFetch(
          guardedOpts as Parameters<typeof query.fetch>[0],
          fetchMeta,
        );
      }) as typeof query.fetch;
    }
    return query;
  }) as typeof queryCache.build;

  const mutationCache = qc.getMutationCache();
  const origBuildMutation = mutationCache.build.bind(mutationCache);
  mutationCache.build = ((
    clientArg: QueryClient,
    mutOpts: Parameters<typeof mutationCache.build>[1],
    state?: Parameters<typeof mutationCache.build>[2],
  ) => {
    if (disposed || controller.signal.aborted) throw abortReason();
    return origBuildMutation(clientArg, mutOpts, state);
  }) as typeof mutationCache.build;

  const dispose = (): Promise<void> => {
    if (disposePromise) return disposePromise;
    disposed = true;
    if (deadlineTimer !== undefined) {
      clearTimeout(deadlineTimer);
      deadlineTimer = undefined;
    }
    options.signal?.removeEventListener('abort', onParentAbort);
    const pending = (async (): Promise<void> => {
      await qc.cancelQueries();
      if (inFlight.size > 0) await Promise.allSettled([...inFlight]);
      qc.clear();
    })();
    disposePromise = pending;
    if (!controller.signal.aborted) controller.abort(abortReason());
    return pending;
  };

  const origFetchQuery = qc.fetchQuery.bind(qc);
  const origPrefetchQuery = qc.prefetchQuery.bind(qc);
  const origEnsureQueryData = qc.ensureQueryData.bind(qc);
  const origFetchInfiniteQuery = qc.fetchInfiniteQuery.bind(qc);
  const origPrefetchInfiniteQuery = qc.prefetchInfiniteQuery.bind(qc);
  const origEnsureInfiniteQueryData = qc.ensureInfiniteQueryData.bind(qc);
  const origQuery = qc.query.bind(qc);
  const origInfiniteQuery = qc.infiniteQuery.bind(qc);
  const origRefetchQueries = qc.refetchQueries.bind(qc);

  const fetchQuery: SsrQueryClient['fetchQuery'] = (opts) => {
    if (disposed || controller.signal.aborted) {
      return Promise.reject(abortReason());
    }
    return origFetchQuery(opts);
  };
  const prefetchQuery: SsrQueryClient['prefetchQuery'] = (opts) => {
    if (disposed || controller.signal.aborted) return Promise.resolve();
    return origPrefetchQuery(opts);
  };
  const ensureQueryData: SsrQueryClient['ensureQueryData'] = (opts) => {
    if (disposed || controller.signal.aborted) {
      return Promise.reject(abortReason());
    }
    return origEnsureQueryData(opts);
  };
  const fetchInfiniteQuery: SsrQueryClient['fetchInfiniteQuery'] = (opts) => {
    if (disposed || controller.signal.aborted) {
      return Promise.reject(abortReason());
    }
    return origFetchInfiniteQuery(opts);
  };
  const prefetchInfiniteQuery: SsrQueryClient['prefetchInfiniteQuery'] = (
    opts,
  ) => {
    if (disposed || controller.signal.aborted) return Promise.resolve();
    return origPrefetchInfiniteQuery(opts);
  };
  const ensureInfiniteQueryData: SsrQueryClient['ensureInfiniteQueryData'] = (
    opts,
  ) => {
    if (disposed || controller.signal.aborted) {
      return Promise.reject(abortReason());
    }
    return origEnsureInfiniteQueryData(opts);
  };
  const query: SsrQueryClient['query'] = (opts) => {
    if (disposed || controller.signal.aborted) {
      return Promise.reject(abortReason());
    }
    return origQuery(opts);
  };
  const infiniteQuery: SsrQueryClient['infiniteQuery'] = (opts) => {
    if (disposed || controller.signal.aborted) {
      return Promise.reject(abortReason());
    }
    return origInfiniteQuery(opts);
  };
  const refetchQueries: SsrQueryClient['refetchQueries'] = (
    filters,
    refetchOpts,
  ) => {
    if (disposed || controller.signal.aborted) {
      return refetchOpts?.throwOnError ? Promise.reject(abortReason()) : Promise.resolve();
    }
    return origRefetchQueries(filters, refetchOpts);
  };

  // Install the exact same guards on the internal qc so callbacks capturing `context.client` inherit identical bounds.
  qc.fetchQuery = fetchQuery;
  qc.prefetchQuery = prefetchQuery;
  qc.ensureQueryData = ensureQueryData;
  qc.fetchInfiniteQuery = fetchInfiniteQuery;
  qc.prefetchInfiniteQuery = prefetchInfiniteQuery;
  qc.ensureInfiniteQueryData = ensureInfiniteQueryData;
  qc.query = query;
  qc.infiniteQuery = infiniteQuery;
  qc.refetchQueries = refetchQueries;

  const adapter: SsrQueryClient = {
    signal: controller.signal,
    fetchQuery,
    prefetchQuery,
    ensureQueryData,
    fetchInfiniteQuery,
    prefetchInfiniteQuery,
    ensureInfiniteQueryData,
    query,
    infiniteQuery,
    refetchQueries,
    invalidateQueries: qc.invalidateQueries.bind(qc),
    resetQueries: qc.resetQueries.bind(qc),
    getQueryData: qc.getQueryData.bind(qc),
    setQueryData: qc.setQueryData.bind(qc),
    cancelQueries: qc.cancelQueries.bind(qc),
    clear: qc.clear.bind(qc),
    dispose,
    [Symbol.asyncDispose]: dispose,
  };
  ssrClientRegistry.set(adapter, {
    queryClient: qc,
    isDisposed: () => disposed,
  });
  return adapter;
}

/** Run an SSR loader callback with an auto-disposed `SsrQueryClient`. */
export function withSsrQueryClient<TResult>(
  run: (queryClient: SsrQueryClient) => Promise<TResult>,
): Promise<TResult>;
/** Run an SSR loader callback with options and an auto-disposed `SsrQueryClient`. */
export function withSsrQueryClient<TResult>(
  options: SsrQueryClientOptions,
  run: (queryClient: SsrQueryClient) => Promise<TResult>,
): Promise<TResult>;
export async function withSsrQueryClient<TResult>(
  optionsOrRun:
    | SsrQueryClientOptions
    | ((queryClient: SsrQueryClient) => Promise<TResult>),
  maybeRun?: (queryClient: SsrQueryClient) => Promise<TResult>,
): Promise<TResult> {
  const options = typeof optionsOrRun === 'function' ? undefined : optionsOrRun;
  const run = typeof optionsOrRun === 'function' ? optionsOrRun : maybeRun!;
  const client = createSsrQueryClient(options);
  try {
    return await run(client);
  } finally {
    await client.dispose();
  }
}
