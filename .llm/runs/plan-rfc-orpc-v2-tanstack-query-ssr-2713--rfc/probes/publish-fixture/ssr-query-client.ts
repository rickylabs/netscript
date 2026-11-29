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

  const abortReason = (): unknown =>
    disposed
      ? new DOMException('SSR QueryClient is disposed', 'AbortError')
      : (controller.signal.reason ??
        new DOMException('SSR QueryClient aborted', 'AbortError'));

  // Single-use per-query revert allowance consumed BEFORE calling `origSetState`, so synchronous
  // `QueryCache` / `QueryObserver` subscribers notified during cancellation ALWAYS see `null`!
  let pendingCancelRevertQuery: object | null = null;
  let inAbortDispatch = 0;

  const dispatchAbort = (reason: unknown): void => {
    if (controller.signal.aborted) return;
    inAbortDispatch += 1;
    try {
      controller.abort(reason);
    } finally {
      inAbortDispatch -= 1;
    }
  };

  const queryCache = qc.getQueryCache();
  type BuiltQuery = ReturnType<typeof queryCache.build>;
  const guardedQueries = new WeakSet<object>();

  const mutationCache = qc.getMutationCache();
  type BuiltMutation = ReturnType<typeof mutationCache.build>;
  const guardedMutations = new WeakSet<object>();
  const origContinueByMutation = new WeakMap<object, () => Promise<unknown>>();
  const activeMutations = new Set<BuiltMutation>();

  const drainPausedMutations = (): void => {
    const candidates = new Set<BuiltMutation>([
      ...activeMutations,
      ...(mutationCache.getAll() as BuiltMutation[]),
    ]);
    for (const mutation of candidates) {
      if (mutation.state.isPaused) {
        const resume = origContinueByMutation.get(mutation);
        if (resume) {
          void resume().catch(() => undefined);
        }
      }
    }
  };

  const onParentAbort = (): void => {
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

  const trackInFlight = <T>(p: Promise<T>): Promise<T> => {
    inFlight.add(p);
    const detach = (): void => {
      inFlight.delete(p);
    };
    p.then(detach, detach);
    return p;
  };

  const wrappedRetryFns = new WeakSet<(...args: never[]) => unknown>();
  const wrapRetry = (retry: unknown): unknown => {
    if (retry === undefined || retry === false || retry === 0) return retry;
    if (
      typeof retry === 'function' &&
      wrappedRetryFns.has(retry as (...args: never[]) => unknown)
    ) {
      return retry;
    }
    const wrapped = (failureCount: number, error: unknown): boolean => {
      if (isClosed()) return false;
      if (typeof retry === 'function') {
        return Boolean(
          (retry as (fc: number, err: unknown) => unknown)(failureCount, error),
        );
      }
      if (typeof retry === 'number') return failureCount < retry;
      if (retry === true) return true;
      return false;
    };
    wrappedRetryFns.add(wrapped as (...args: never[]) => unknown);
    return wrapped;
  };

  const wrappedRetryDelayFns = new WeakSet<(...args: never[]) => unknown>();
  const wrapRetryDelay = (retryDelay: unknown): unknown => {
    if (typeof retryDelay !== 'function') return retryDelay;
    if (
      wrappedRetryDelayFns.has(retryDelay as (...args: never[]) => unknown)
    ) {
      return retryDelay;
    }
    const wrapped = (failureCount: number, error: unknown): number => {
      if (isClosed()) return 0;
      return (retryDelay as (fc: number, err: unknown) => number)(
        failureCount,
        error,
      );
    };
    wrappedRetryDelayFns.add(wrapped as (...args: never[]) => unknown);
    return wrapped;
  };

  const wrappedQueryFns = new WeakSet<(...args: never[]) => unknown>();
  const wrapOptions = <
    TOpts extends { queryFn?: unknown; retry?: unknown; retryDelay?: unknown },
  >(
    opts: TOpts,
  ): TOpts => {
    let nextOpts = opts;
    if (typeof opts.queryFn === 'function') {
      const origFn = opts.queryFn as (ctx: { signal?: AbortSignal }) => unknown;
      if (!wrappedQueryFns.has(origFn)) {
        const wrappedFn = (ctx: { signal?: AbortSignal }): Promise<unknown> => {
          if (isClosed()) {
            return Promise.reject(abortReason());
          }
          const combinedSignal = ctx?.signal
            ? AbortSignal.any([ctx.signal, controller.signal])
            : controller.signal;
          const p = Promise.resolve().then(() => {
            if (isClosed()) {
              return Promise.reject(abortReason());
            }
            return origFn({ ...ctx, signal: combinedSignal });
          });
          return trackInFlight(p);
        };
        wrappedQueryFns.add(wrappedFn);
        nextOpts = { ...nextOpts, queryFn: wrappedFn };
      }
    }
    if (nextOpts.retry !== undefined) {
      const wrappedRetry = wrapRetry(nextOpts.retry);
      if (wrappedRetry !== nextOpts.retry) {
        nextOpts = { ...nextOpts, retry: wrappedRetry };
      }
    }
    if (typeof nextOpts.retryDelay === 'function') {
      const wrappedDelay = wrapRetryDelay(nextOpts.retryDelay);
      if (wrappedDelay !== nextOpts.retryDelay) {
        nextOpts = { ...nextOpts, retryDelay: wrappedDelay };
      }
    }
    return nextOpts;
  };

  const wrappedMutationFns = new WeakSet<(...args: never[]) => unknown>();
  const wrapMutationFn = (
    fn: (...args: unknown[]) => unknown,
  ): (...args: unknown[]) => Promise<unknown> => {
    if (wrappedMutationFns.has(fn as (...args: never[]) => unknown)) {
      return fn as (...args: unknown[]) => Promise<unknown>;
    }
    const wrappedFn = (...args: unknown[]): Promise<unknown> => {
      if (isClosed()) {
        return Promise.reject(abortReason());
      }
      const p = Promise.resolve().then(() => {
        if (isClosed()) {
          return Promise.reject(abortReason());
        }
        return fn(...args);
      });
      return trackInFlight(p);
    };
    wrappedMutationFns.add(wrappedFn as (...args: never[]) => unknown);
    return wrappedFn;
  };

  const assertSupportedSsrMutationOptions = (
    opts:
      | {
        readonly networkMode?: unknown;
        readonly retry?: unknown;
        readonly retryDelay?: unknown;
      }
      | undefined,
  ): void => {
    if (!opts) return;
    if (opts.networkMode !== undefined && opts.networkMode !== 'always') {
      throw new TypeError(
        `SSR QueryClient mutations only support networkMode: 'always' (received ${
          String(opts.networkMode)
        })`,
      );
    }
    if (opts.retry !== undefined && opts.retry !== false && opts.retry !== 0) {
      throw new TypeError(
        'SSR QueryClient mutations do not support retries (retry must be false, 0, or undefined)',
      );
    }
    if (opts.retryDelay !== undefined && opts.retryDelay !== 0) {
      throw new TypeError(
        'SSR QueryClient mutations do not support retryDelay (retries are disabled on SSR; retryDelay must be 0 or undefined)',
      );
    }
  };

  const wrapMutationOptions = <
    TOpts extends {
      mutationFn?: unknown;
      networkMode?: unknown;
      retry?: unknown;
      retryDelay?: unknown;
    },
  >(
    opts: TOpts,
  ): TOpts => {
    assertSupportedSsrMutationOptions(opts);
    let nextOpts: TOpts = {
      ...opts,
      networkMode: 'always',
      retry: false,
      retryDelay: 0,
    };
    if (typeof opts.mutationFn === 'function') {
      const origFn = opts.mutationFn as (...args: unknown[]) => unknown;
      const wrapped = wrapMutationFn(origFn);
      if (wrapped !== origFn) {
        nextOpts = { ...nextOpts, mutationFn: wrapped };
      }
    }
    return nextOpts;
  };

  const origDefaultQueryOptions = qc.defaultQueryOptions.bind(qc);
  qc.defaultQueryOptions =
    ((opts: Parameters<QueryClient['defaultQueryOptions']>[0]) =>
      wrapOptions(origDefaultQueryOptions(opts))) as QueryClient[
        'defaultQueryOptions'
      ];

  const origDefaultMutationOptions = qc.defaultMutationOptions.bind(qc);
  qc.defaultMutationOptions =
    ((opts?: Parameters<QueryClient['defaultMutationOptions']>[0]) =>
      wrapMutationOptions(origDefaultMutationOptions(opts))) as QueryClient[
        'defaultMutationOptions'
      ];

  // Guard QueryCache, MutationCache, and every built/added Query & Mutation handle so neither a
  // captured `context.client` nor retained cache/query/mutation handles can mutate caches or run
  // callbacks after parent abort, deadline expiry, or `dispose()`.
  const guardQuery = (query: BuiltQuery): BuiltQuery => {
    if (guardedQueries.has(query)) return query;
    guardedQueries.add(query);

    const ensureQueryOptionsGuarded = (): void => {
      const wrapped = wrapOptions(
        query.options as {
          queryFn?: unknown;
          retry?: unknown;
          retryDelay?: unknown;
        },
      );
      if (wrapped !== query.options) {
        query.options = wrapped as typeof query.options;
      }
    };
    ensureQueryOptionsGuarded();

    const origQueryFetch = query.fetch.bind(query);
    query.fetch = ((
      fetchOpts?: Parameters<typeof query.fetch>[0],
      fetchMeta?: Parameters<typeof query.fetch>[1],
    ) => {
      if (isClosed()) {
        return Promise.reject(abortReason());
      }
      ensureQueryOptionsGuarded();
      const guardedOpts = fetchOpts ? wrapOptions(fetchOpts as { queryFn?: unknown }) : fetchOpts;
      return origQueryFetch(
        guardedOpts as Parameters<typeof query.fetch>[0],
        fetchMeta,
      );
    }) as typeof query.fetch;

    const origSetData = query.setData.bind(query);
    query.setData = ((...args: Parameters<typeof query.setData>) => {
      if (isClosed()) throw abortReason();
      return origSetData(...args);
    }) as typeof query.setData;

    const origSetState = query.setState.bind(query);
    query.setState = ((...args: Parameters<typeof query.setState>) => {
      if (isClosed()) {
        if (pendingCancelRevertQuery !== query) throw abortReason();
        // Consume the single internal revert allowance AND zero `inAbortDispatch` BEFORE calling
        // `origSetState`, so any `QueryCache` or `QueryObserver` subscriber invoked synchronously
        // inside `origSetState -> #dispatch` fails closed on `setState()`, `invalidate()`, and `reset()`!
        pendingCancelRevertQuery = null;
        const savedInAbortDispatch = inAbortDispatch;
        inAbortDispatch = 0;
        try {
          return origSetState(...args);
        } finally {
          inAbortDispatch = savedInAbortDispatch;
        }
      }
      return origSetState(...args);
    }) as typeof query.setState;

    const origSetOptions = query.setOptions.bind(query);
    query.setOptions = ((nextOpts?: Parameters<typeof query.setOptions>[0]) => {
      if (isClosed()) throw abortReason();
      const guardedOpts = nextOpts ? wrapOptions(nextOpts as { queryFn?: unknown }) : nextOpts;
      return origSetOptions(guardedOpts as Parameters<typeof query.setOptions>[0]);
    }) as typeof query.setOptions;

    const origInvalidate = query.invalidate.bind(query);
    query.invalidate = (() => {
      if (isClosed()) {
        // `@orpc/tanstack-query`'s `liveQuery`/`streamedQuery` `listenAbort` callbacks invoke
        // `query.invalidate()` synchronously inside `AbortController.abort()` / `query.cancel()`:
        // suppress state mutation cleanly without throwing out of Web `EventTarget` dispatch;
        // all direct post-closure calls throw `abortReason()` synchronously!
        if (inAbortDispatch > 0) return;
        throw abortReason();
      }
      origInvalidate();
    }) as typeof query.invalidate;

    const origReset = query.reset.bind(query);
    query.reset = (() => {
      if (isClosed()) throw abortReason();
      origReset();
    }) as typeof query.reset;

    const origAddObserver = query.addObserver.bind(query);
    query.addObserver = ((...args: Parameters<typeof query.addObserver>) => {
      if (isClosed()) throw abortReason();
      return origAddObserver(...args);
    }) as typeof query.addObserver;

    // `Query.removeObserver()` invokes `this.#retryer.cancel({ revert: true })` directly when the
    // last observer unsubscribes from a signal-consuming or paused query, bypassing `query.cancel()`.
    // Arm the single-use revert allowance only when removing the last observer on an active query;
    // `queryCache.notify` clears `pendingCancelRevertQuery` before notifying cache subscribers so
    // `observerRemoved` and `updated` subscribers still fail closed on `query.setState()`.
    const origRemoveObserver = query.removeObserver.bind(query);
    query.removeObserver = ((...args: Parameters<typeof query.removeObserver>) => {
      const prevRevert = pendingCancelRevertQuery;
      if (query.getObserversCount() === 1 && query.state.fetchStatus !== 'idle') {
        pendingCancelRevertQuery = query;
      }
      inAbortDispatch += 1;
      try {
        return origRemoveObserver(...args);
      } finally {
        pendingCancelRevertQuery = prevRevert;
        inAbortDispatch -= 1;
      }
    }) as typeof query.removeObserver;

    const origOnFocus = query.onFocus.bind(query);
    query.onFocus = (() => {
      if (isClosed()) return;
      origOnFocus();
    }) as typeof query.onFocus;

    const origOnOnline = query.onOnline.bind(query);
    query.onOnline = (() => {
      if (isClosed()) return;
      origOnOnline();
    }) as typeof query.onOnline;

    // Synchronous-only bracketing: arm `pendingCancelRevertQuery` ONLY when `revert === true`
    // (the exact condition under which TanStack `onCancel` calls `this.setState(revertState)`),
    // consume it BEFORE `origSetState` notifies subscribers, and clear in `finally` before returning.
    const origCancel = query.cancel.bind(query);
    query.cancel = ((...args: Parameters<typeof query.cancel>) => {
      const cancelOpts = args[0];
      const prevRevert = pendingCancelRevertQuery;
      if (cancelOpts?.revert === true) {
        pendingCancelRevertQuery = query;
      }
      inAbortDispatch += 1;
      try {
        return origCancel(...args);
      } finally {
        pendingCancelRevertQuery = prevRevert;
        inAbortDispatch -= 1;
      }
    }) as typeof query.cancel;

    return query;
  };

  const origQueryCacheNotify = queryCache.notify.bind(queryCache);
  queryCache.notify = ((event: Parameters<typeof queryCache.notify>[0]) => {
    // Never let any `QueryCache` subscriber (including `updated` or `observerRemoved`) inherit a
    // pending internal cancellation revert allowance OR abort-dispatch `invalidate()` suppression!
    const savedRevert = pendingCancelRevertQuery;
    const savedInAbortDispatch = inAbortDispatch;
    pendingCancelRevertQuery = null;
    inAbortDispatch = 0;
    try {
      origQueryCacheNotify(event);
    } finally {
      pendingCancelRevertQuery = savedRevert;
      inAbortDispatch = savedInAbortDispatch;
    }
  }) as typeof queryCache.notify;

  const origBuildQuery = queryCache.build.bind(queryCache);
  queryCache.build = ((
    clientArg: QueryClient,
    buildOpts: Parameters<typeof queryCache.build>[1],
    state?: Parameters<typeof queryCache.build>[2],
  ) => {
    if (isClosed()) throw abortReason();
    return guardQuery(origBuildQuery(clientArg, buildOpts, state));
  }) as typeof queryCache.build;

  const origAddQuery = queryCache.add.bind(queryCache);
  queryCache.add = ((queryArg: Parameters<typeof queryCache.add>[0]) => {
    if (isClosed()) throw abortReason();
    guardQuery(queryArg as BuiltQuery);
    origAddQuery(queryArg);
  }) as typeof queryCache.add;

  const origCacheOnFocus = queryCache.onFocus.bind(queryCache);
  queryCache.onFocus = (() => {
    if (isClosed()) return;
    origCacheOnFocus();
  }) as typeof queryCache.onFocus;

  const origCacheOnOnline = queryCache.onOnline.bind(queryCache);
  queryCache.onOnline = (() => {
    if (isClosed()) return;
    origCacheOnOnline();
  }) as typeof queryCache.onOnline;

  const guardMutation = (mutation: BuiltMutation): BuiltMutation => {
    if (guardedMutations.has(mutation)) return mutation;
    guardedMutations.add(mutation);

    const ensureMutationOptionsGuarded = (): void => {
      assertSupportedSsrMutationOptions(mutation.options);
      mutation.options.networkMode = 'always';
      mutation.options.retry = false;
      mutation.options.retryDelay = 0;
      const currentFn = mutation.options.mutationFn;
      if (typeof currentFn === 'function') {
        mutation.options.mutationFn = wrapMutationFn(
          currentFn as (...args: unknown[]) => unknown,
        ) as typeof mutation.options.mutationFn;
      }
    };
    ensureMutationOptionsGuarded();

    const origExecute = mutation.execute.bind(mutation);
    mutation.execute = ((variables: Parameters<typeof mutation.execute>[0]) => {
      if (isClosed()) return Promise.reject(abortReason());
      try {
        ensureMutationOptionsGuarded();
      } catch (err) {
        return Promise.reject(err);
      }
      activeMutations.add(mutation);
      const p = origExecute(variables);
      const detachActive = (): void => {
        activeMutations.delete(mutation);
      };
      p.then(detachActive, detachActive);
      return trackInFlight(p);
    }) as typeof mutation.execute;

    const origContinue = mutation.continue.bind(mutation);
    origContinueByMutation.set(mutation, origContinue);
    mutation.continue = (() => {
      if (isClosed()) return Promise.reject(abortReason());
      try {
        ensureMutationOptionsGuarded();
      } catch (err) {
        return Promise.reject(err);
      }
      return trackInFlight(origContinue());
    }) as typeof mutation.continue;

    const origSetMutationOptions = mutation.setOptions.bind(mutation);
    mutation.setOptions = ((
      nextOpts: Parameters<typeof mutation.setOptions>[0],
    ) => {
      if (isClosed()) throw abortReason();
      origSetMutationOptions(wrapMutationOptions(nextOpts));
    }) as typeof mutation.setOptions;

    const origAddMutationObserver = mutation.addObserver.bind(mutation);
    mutation.addObserver = ((
      ...args: Parameters<typeof mutation.addObserver>
    ) => {
      if (isClosed()) throw abortReason();
      origAddMutationObserver(...args);
    }) as typeof mutation.addObserver;

    return mutation;
  };

  const origBuildMutation = mutationCache.build.bind(mutationCache);
  mutationCache.build = ((
    clientArg: QueryClient,
    mutOpts: Parameters<typeof mutationCache.build>[1],
    state?: Parameters<typeof mutationCache.build>[2],
  ) => {
    if (isClosed()) throw abortReason();
    return guardMutation(
      origBuildMutation(clientArg, wrapMutationOptions(mutOpts), state),
    );
  }) as typeof mutationCache.build;

  const origAddMutation = mutationCache.add.bind(mutationCache);
  mutationCache.add = ((
    mutationArg: Parameters<typeof mutationCache.add>[0],
  ) => {
    if (isClosed()) throw abortReason();
    assertSupportedSsrMutationOptions((mutationArg as BuiltMutation).options);
    guardMutation(mutationArg as BuiltMutation);
    origAddMutation(mutationArg);
  }) as typeof mutationCache.add;

  const origCanRun = mutationCache.canRun.bind(mutationCache);
  mutationCache.canRun = ((
    mutationArg: Parameters<typeof mutationCache.canRun>[0],
  ) => {
    // Once closed, `wrappedMutationFn` always rejects immediately without invoking user code, so
    // unblocking paused scoped mutations lets their pending `execute()` promises settle on shutdown.
    if (isClosed()) return true;
    return origCanRun(mutationArg);
  }) as typeof mutationCache.canRun;

  const origRunNext = mutationCache.runNext.bind(mutationCache);
  mutationCache.runNext = ((
    mutationArg: Parameters<typeof mutationCache.runNext>[0],
  ) => {
    if (isClosed()) {
      drainPausedMutations();
      return Promise.resolve();
    }
    return origRunNext(mutationArg);
  }) as typeof mutationCache.runNext;

  const origCacheResumePaused = mutationCache.resumePausedMutations.bind(
    mutationCache,
  );
  mutationCache.resumePausedMutations = (() => {
    if (isClosed()) return Promise.reject(abortReason());
    return origCacheResumePaused();
  }) as typeof mutationCache.resumePausedMutations;

  const dispose = (): Promise<void> => {
    if (disposePromise) return disposePromise;
    disposed = true;
    if (deadlineTimer !== undefined) {
      clearTimeout(deadlineTimer);
      deadlineTimer = undefined;
    }
    options.signal?.removeEventListener('abort', onParentAbort);
    // Allocate and cache `disposePromise` BEFORE dispatching abort OR calling `qc.cancelQueries()`,
    // so reentrant `dispose()` calls from ANY synchronous subscriber (`AbortSignal`, `QueryCache`,
    // `QueryObserver`, or `MutationCache`) receive the EXACT same Promise (`===`)!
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
        qc.unmount();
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
  const origMount = qc.mount.bind(qc);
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
  qc.mount = (() => {
    if (isClosed()) throw abortReason();
    origMount();
  }) as QueryClient['mount'];
  qc.setDefaultOptions = ((
    ...args: Parameters<QueryClient['setDefaultOptions']>
  ) => {
    if (isClosed()) throw abortReason();
    const nextDefaults = args[0];
    assertSupportedSsrMutationOptions(nextDefaults?.mutations);
    origSetDefaultOptions({
      ...nextDefaults,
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
    origSetQueryDefaults(...args);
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
