import { QueryClient } from '@tanstack/query-core';
import { ssrClientRegistry, type SsrLifecycle } from './_internal.ts';
import type { HydrateFromDehydratedOptions } from './hydration-codec.ts';
import { installMutationGuards } from './mutation-guards.ts';
import { installQueryGuards } from './query-guards.ts';

/**
 * Package-owned alias for the underlying TanStack QueryClient supplied to `queryFn` context
 * (`@netscript/fresh/query/ssr`), matching `IslandQueryClient` in `@netscript/fresh/query`.
 */
export type SsrQueryFnClient = QueryClient;

/** Options accepted by `dehydrateQueryClient` (`@netscript/fresh/query/ssr`). */
export interface DehydrateQueryClientOptions {
  /** Custom JSON serializer handlers matching browser hydration configuration. */
  readonly serializer?: HydrateFromDehydratedOptions['serializer'];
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
   * Values outside (0, 2_147_483_647] or non-finite values throw `RangeError`.
   */
  readonly deadlineMs?: number;
  /** Freshness window applied to prefetched entries (default: `30_000` ms). */
  readonly staleTime?: number;
  /**
   * Cache retention window during the SSR request.
   * Default: `Number.POSITIVE_INFINITY` so fast queries are never evicted while slower siblings
   * are still running in `Promise.all`; `dispose()` releases all entries via `clear()`.
   */
  readonly gcTime?: number;
  /** Optional default serializer applied cleanly by `dehydrateQueryClient` / helpers. */
  readonly serializer?: HydrateFromDehydratedOptions['serializer'];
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

/**
 * Create a request-scoped SSR QueryClient (`@netscript/fresh/query/ssr`).
 *
 * SSR queries never retry: every query option source is normalized to `retry: false` and
 * `retryDelay: 0`, so no retry timer can outlive the request and user `retry`/`retryDelay`
 * callbacks are never invoked on the server. A failed prefetch is not dehydrated, so the browser
 * island refetches it under its own retry policy.
 */
export function createSsrQueryClient(
  options: SsrQueryClientOptions = {},
): SsrQueryClient {
  if (
    options.deadlineMs !== undefined &&
    (!Number.isFinite(options.deadlineMs) || options.deadlineMs <= 0 ||
      options.deadlineMs > 2_147_483_647)
  ) {
    throw new RangeError('deadlineMs must be a finite positive number at most 2147483647');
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
        retry: false,
        retryDelay: 0,
        refetchOnWindowFocus: false,
        networkMode: 'always',
      },
      mutations: {
        retry: false,
        retryDelay: 0,
        networkMode: 'always',
      },
    },
  });

  const isClosed = (): boolean => disposed || controller.signal.aborted;

  // Reason for calls made after closure: `dispose()`'s AbortError once disposed, otherwise the
  // signal's reason.
  const abortReason = (): unknown =>
    disposed
      ? new DOMException('SSR QueryClient is disposed', 'AbortError')
      : (controller.signal.reason ??
        new DOMException('SSR QueryClient aborted', 'AbortError'));

  // Reason for work already queued or running when the client closed: the first closure cause
  // (`ssr.signal.reason`), even if `dispose()` ran in the same turn.
  const closureReason = (): unknown => controller.signal.reason ?? abortReason();

  const trackInFlight = <T>(p: Promise<T>): Promise<T> => {
    inFlight.add(p);
    const detach = (): void => {
      inFlight.delete(p);
    };
    p.then(detach, detach);
    return p;
  };

  // Single-use per-query revert allowance and abort-dispatch depth, shared with the query guards.
  const revert: SsrLifecycle['revert'] = { query: null, inAbortDispatch: 0 };
  const lifecycle: SsrLifecycle = {
    isClosed,
    abortReason,
    closureReason,
    trackInFlight,
    signal: controller.signal,
    revert,
  };

  // A query function can mount its client repeatedly. Release TanStack's
  // process-wide focus and connectivity subscriptions before notifying abort listeners.
  const origMount = qc.mount.bind(qc);
  const origUnmount = qc.unmount.bind(qc);
  let mounts = 0;
  qc.mount = () => {
    if (isClosed()) throw abortReason();
    mounts++;
    origMount();
  };
  qc.unmount = () => {
    if (mounts === 0) return;
    mounts--;
    origUnmount();
  };

  const dispatchAbort = (reason: unknown): void => {
    if (controller.signal.aborted) return;
    while (mounts > 0) qc.unmount();
    revert.inAbortDispatch += 1;
    try {
      controller.abort(reason);
    } finally {
      revert.inAbortDispatch -= 1;
    }
  };

  installQueryGuards(qc, lifecycle);
  const { drainPausedMutations, assertSupportedSsrMutationOptions } = installMutationGuards(
    qc,
    lifecycle,
  );

  const onParentAbort = (): void => {
    if (deadlineTimer !== undefined) {
      clearTimeout(deadlineTimer);
      deadlineTimer = undefined;
    }
    dispatchAbort(
      options.signal?.reason ?? new DOMException('Aborted', 'AbortError'),
    );
    void qc.cancelQueries();
    drainPausedMutations();
  };

  if (options.signal?.aborted) {
    dispatchAbort(
      options.signal.reason ?? new DOMException('Aborted', 'AbortError'),
    );
  } else {
    options.signal?.addEventListener('abort', onParentAbort, { once: true });
    if (options.deadlineMs !== undefined) {
      deadlineTimer = setTimeout(() => {
        deadlineTimer = undefined;
        options.signal?.removeEventListener('abort', onParentAbort);
        dispatchAbort(
          new DOMException(
            `SSR prefetch deadline (${options.deadlineMs}ms) exceeded`,
            'TimeoutError',
          ),
        );
        void qc.cancelQueries();
        drainPausedMutations();
      }, options.deadlineMs);
    }
  }

  const dispose = (): Promise<void> => {
    if (disposePromise) return disposePromise;
    disposed = true;
    if (deadlineTimer !== undefined) {
      clearTimeout(deadlineTimer);
      deadlineTimer = undefined;
    }
    options.signal?.removeEventListener('abort', onParentAbort);
    // Allocate and cache `disposePromise` before dispatching abort or calling `qc.cancelQueries()`,
    // so reentrant `dispose()` calls from any synchronous subscriber (`AbortSignal`, `QueryCache`,
    // `QueryObserver`, or `MutationCache`) receive the exact same Promise (`===`).
    let resolveDispose!: () => void;
    let rejectDispose!: (err: unknown) => void;
    disposePromise = new Promise<void>((resolve, reject) => {
      resolveDispose = resolve;
      rejectDispose = reject;
    });
    dispatchAbort(abortReason());
    void (async (): Promise<void> => {
      try {
        await qc.cancelQueries();
        drainPausedMutations();
        while (inFlight.size > 0) {
          await Promise.allSettled([...inFlight]);
          drainPausedMutations();
        }
        qc.clear();
        resolveDispose();
      } catch (err) {
        rejectDispose(err);
      }
    })();
    return disposePromise;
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
  const origInvalidateQueries = qc.invalidateQueries.bind(qc);
  const origResetQueries = qc.resetQueries.bind(qc);
  const origSetQueryData = qc.setQueryData.bind(qc) as (...args: unknown[]) => unknown;
  const origSetQueriesData = qc.setQueriesData.bind(qc) as (...args: unknown[]) => unknown;
  const origResumePausedMutations = qc.resumePausedMutations.bind(qc);
  const origSetDefaultOptions = qc.setDefaultOptions.bind(qc);
  const origSetQueryDefaults = qc.setQueryDefaults.bind(qc);
  const origSetMutationDefaults = qc.setMutationDefaults.bind(qc);

  const fetchQuery: SsrQueryClient['fetchQuery'] = (opts) => {
    if (isClosed()) return Promise.reject(abortReason());
    return origFetchQuery(opts);
  };
  const prefetchQuery: SsrQueryClient['prefetchQuery'] = (opts) => {
    if (isClosed()) return Promise.resolve();
    return origPrefetchQuery(opts);
  };
  const ensureQueryData: SsrQueryClient['ensureQueryData'] = (opts) => {
    if (isClosed()) return Promise.reject(abortReason());
    return origEnsureQueryData(opts);
  };
  const fetchInfiniteQuery: SsrQueryClient['fetchInfiniteQuery'] = (opts) => {
    if (isClosed()) return Promise.reject(abortReason());
    return origFetchInfiniteQuery(opts);
  };
  const prefetchInfiniteQuery: SsrQueryClient['prefetchInfiniteQuery'] = (
    opts,
  ) => {
    if (isClosed()) return Promise.resolve();
    return origPrefetchInfiniteQuery(opts);
  };
  const ensureInfiniteQueryData: SsrQueryClient['ensureInfiniteQueryData'] = (
    opts,
  ) => {
    if (isClosed()) return Promise.reject(abortReason());
    return origEnsureInfiniteQueryData(opts);
  };
  const query: SsrQueryClient['query'] = (opts) => {
    if (isClosed()) return Promise.reject(abortReason());
    return origQuery(opts);
  };
  const infiniteQuery: SsrQueryClient['infiniteQuery'] = (opts) => {
    if (isClosed()) return Promise.reject(abortReason());
    return origInfiniteQuery(opts);
  };
  const refetchQueries: SsrQueryClient['refetchQueries'] = (
    filters,
    refetchOpts,
  ) => {
    if (isClosed()) {
      return refetchOpts?.throwOnError ? Promise.reject(abortReason()) : Promise.resolve();
    }
    return origRefetchQueries(filters, refetchOpts);
  };
  const invalidateQueries: SsrQueryClient['invalidateQueries'] = (
    filters,
    invalidateOpts,
  ) => {
    if (isClosed()) {
      return invalidateOpts?.throwOnError ? Promise.reject(abortReason()) : Promise.resolve();
    }
    return origInvalidateQueries(filters, invalidateOpts);
  };
  const resetQueries: SsrQueryClient['resetQueries'] = (
    filters,
    resetOpts,
  ) => {
    if (isClosed()) {
      return resetOpts?.throwOnError ? Promise.reject(abortReason()) : Promise.resolve();
    }
    return origResetQueries(filters, resetOpts);
  };
  const setQueryData = ((...args: unknown[]) => {
    if (isClosed()) throw abortReason();
    return origSetQueryData(...args);
  }) as SsrQueryClient['setQueryData'];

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
  qc.invalidateQueries = invalidateQueries;
  qc.resetQueries = resetQueries;
  qc.setQueryData = setQueryData;
  qc.setQueriesData = ((...args: unknown[]) => {
    if (isClosed()) throw abortReason();
    return origSetQueriesData(...args);
  }) as QueryClient['setQueriesData'];
  qc.resumePausedMutations = (() => {
    if (isClosed()) return Promise.reject(abortReason());
    return origResumePausedMutations();
  }) as QueryClient['resumePausedMutations'];
  qc.setDefaultOptions = ((
    ...args: Parameters<QueryClient['setDefaultOptions']>
  ) => {
    if (isClosed()) throw abortReason();
    const nextDefaults = args[0];
    assertSupportedSsrMutationOptions(nextDefaults?.mutations);
    origSetDefaultOptions({
      ...nextDefaults,
      queries: {
        ...nextDefaults?.queries,
        retry: false,
        retryDelay: 0,
      },
      mutations: {
        ...nextDefaults?.mutations,
        networkMode: 'always',
        retry: false,
        retryDelay: 0,
      },
    });
  }) as QueryClient['setDefaultOptions'];
  qc.setQueryDefaults = ((
    ...args: Parameters<QueryClient['setQueryDefaults']>
  ) => {
    if (isClosed()) throw abortReason();
    origSetQueryDefaults(args[0], { ...args[1], retry: false, retryDelay: 0 });
  }) as QueryClient['setQueryDefaults'];
  qc.setMutationDefaults = ((
    ...args: Parameters<QueryClient['setMutationDefaults']>
  ) => {
    if (isClosed()) throw abortReason();
    assertSupportedSsrMutationOptions(args[1]);
    origSetMutationDefaults(args[0], {
      ...args[1],
      networkMode: 'always',
      retry: false,
      retryDelay: 0,
    });
  }) as QueryClient['setMutationDefaults'];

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
    invalidateQueries,
    resetQueries,
    getQueryData: qc.getQueryData.bind(qc),
    setQueryData,
    cancelQueries: qc.cancelQueries.bind(qc),
    clear: qc.clear.bind(qc),
    dispose,
    [Symbol.asyncDispose]: dispose,
  };
  const internal = {
    queryClient: qc,
    serializer: options.serializer,
    isDisposed: () => disposed,
  };
  ssrClientRegistry.set(adapter, internal);
  ssrClientRegistry.set(qc, internal);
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
