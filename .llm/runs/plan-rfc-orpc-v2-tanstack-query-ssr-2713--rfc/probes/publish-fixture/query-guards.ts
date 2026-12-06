import { CancelledError, type QueryClient } from '@tanstack/query-core';
import { freezeCacheConfig, type SsrLifecycle } from './_internal.ts';

/**
 * Install the SSR lifecycle guards on a client's `QueryCache`, every built or added `Query`, and
 * `defaultQueryOptions`: wrapped `queryFn`s, the read-time no-retry policy, closure-aware
 * behaviors, cancellation revert bracketing, and closed-state rejection of every write.
 */
export function installQueryGuards(qc: QueryClient, lc: SsrLifecycle): void {
  const { isClosed, abortReason, closureReason, trackInFlight, signal, revert } = lc;
  const queryCache = qc.getQueryCache();
  type BuiltQuery = ReturnType<typeof queryCache.build>;
  freezeCacheConfig(queryCache);
  const guardedQueries = new WeakSet<object>();

  // A fetch already running when the client closes is cancelled by `cancelQueries()`, and TanStack
  // rejects it with its internal `CancelledError`. Every query execution path (`fetchQuery`,
  // `ensureQueryData`, `query`, their infinite variants, `refetchQueries`, retained handles) goes
  // through the guarded `query.fetch`, which surfaces the cause that cancelled it instead
  // (`ssr.signal.reason`: the parent's reason, the deadline's `TimeoutError`, or `dispose()`'s
  // AbortError) so a loader awaiting `fetchQuery` learns why the request stopped.
  const translateClosureRejection = (err: unknown): never => {
    if (isClosed() && err instanceof CancelledError) throw closureReason();
    throw err;
  };

  type QueryFnLike = (ctx: { signal?: AbortSignal }) => unknown;
  const wrappedQueryFns = new WeakSet<QueryFnLike>();
  const queryFnWrappers = new WeakMap<QueryFnLike, QueryFnLike>();
  const wrapQueryFn = (origFn: QueryFnLike): QueryFnLike => {
    if (wrappedQueryFns.has(origFn)) return origFn;
    const cached = queryFnWrappers.get(origFn);
    if (cached) return cached;
    const wrappedFn = (ctx: { signal?: AbortSignal }): Promise<unknown> => {
      if (isClosed()) {
        return Promise.reject(closureReason());
      }
      const combinedSignal = ctx?.signal
        ? AbortSignal.any([ctx.signal, signal])
        : signal;
      const p = Promise.resolve().then(() => {
        if (isClosed()) {
          return Promise.reject(closureReason());
        }
        return origFn({ ...ctx, signal: combinedSignal });
      });
      return trackInFlight(p);
    };
    wrappedQueryFns.add(wrappedFn);
    queryFnWrappers.set(origFn, wrappedFn);
    return wrappedFn;
  };

  // SSR queries never retry. TanStack evaluates `retryDelay` before `retry` on every failure and
  // then sleeps on a timer it never clears, so the policy keeps user callbacks from running and
  // keeps any retry timer from outliving the request. `query.options` is an accessor over a Proxy
  // that applies the policy whenever TanStack reads it, so writes made later (by a
  // `behavior.onFetch`, a cache subscriber, or direct assignment) cannot reintroduce retries.
  type BehaviorContext = { options: object; fetchFn: () => unknown; readonly signal: AbortSignal };
  type BehaviorLike = { onFetch: (context: BehaviorContext, query: unknown) => void };
  const isBehaviorLike = (value: unknown): value is BehaviorLike =>
    typeof value === 'object' && value !== null && 'onFetch' in value &&
    typeof value.onFetch === 'function';
  // A `fetchFn` a behavior installs is user code, like a `queryFn`: never start it once closed,
  // defer it a microtask so an immediate `dispose()` wins, and track it so `dispose()` awaits it.
  const guardFetchFn = (fetchFn: () => unknown) => (): Promise<unknown> => {
    if (isClosed()) return Promise.reject(closureReason());
    return trackInFlight(
      Promise.resolve().then(() => (isClosed() ? Promise.reject(closureReason()) : fetchFn())),
    );
  };
  const wrappedBehaviors = new WeakSet<object>();
  const behaviorWrappers = new WeakMap<object, BehaviorLike>();
  const queryPolicyOptions = new WeakSet<object>();
  const toQueryPolicyOptions = <TOpts extends object>(opts: TOpts): TOpts => {
    if (queryPolicyOptions.has(opts)) return opts;
    // Proxy a shallow mutable copy: a frozen input would make the read-time overrides violate the
    // Proxy invariants for non-configurable, non-writable properties.
    const proxy = new Proxy({ ...opts }, {
      get(target, key, receiver) {
        if (key === 'retry') return false;
        if (key === 'retryDelay') return 0;
        const value = Reflect.get(target, key, receiver);
        if (key === 'queryFn' && typeof value === 'function') {
          return wrapQueryFn(value as QueryFnLike);
        }
        if (key === 'behavior' && isBehaviorLike(value)) return wrapBehavior(value);
        return value;
      },
    });
    queryPolicyOptions.add(proxy);
    return proxy;
  };
  const wrapBehavior = (behavior: BehaviorLike): BehaviorLike => {
    if (wrappedBehaviors.has(behavior)) return behavior;
    const cached = behaviorWrappers.get(behavior);
    if (cached) return cached;
    const wrapped: BehaviorLike = {
      onFetch(context, query) {
        const originalFetchFn = context.fetchFn;
        // The behavior sees the combined signal (TanStack's fetch signal and the client's), read
        // through TanStack's getter so its signal-consumed bookkeeping still runs.
        let combined: AbortSignal | undefined;
        const behaviorContext = new Proxy(context, {
          get(target, key, receiver) {
            if (key !== 'signal') return Reflect.get(target, key, receiver);
            combined ??= AbortSignal.any([target.signal, signal]);
            return combined;
          },
        });
        behavior.onFetch(behaviorContext, query);
        // A behavior may replace `context.options` or `context.fetchFn`: re-apply the policy and
        // guard an installed `fetchFn` like a `queryFn`.
        context.options = toQueryPolicyOptions(context.options);
        if (context.fetchFn !== originalFetchFn) context.fetchFn = guardFetchFn(context.fetchFn);
      },
    };
    wrappedBehaviors.add(wrapped);
    behaviorWrappers.set(behavior, wrapped);
    return wrapped;
  };

  const wrapOptions = <
    TOpts extends { queryFn?: unknown; retry?: unknown; retryDelay?: unknown },
  >(
    opts: TOpts,
  ): TOpts => {
    let nextOpts = opts;
    if (typeof opts.queryFn === 'function') {
      const wrappedFn = wrapQueryFn(opts.queryFn as QueryFnLike);
      if (wrappedFn !== opts.queryFn) nextOpts = { ...nextOpts, queryFn: wrappedFn };
    }
    if (nextOpts.retry !== false || nextOpts.retryDelay !== 0) {
      nextOpts = { ...nextOpts, retry: false, retryDelay: 0 };
    }
    return nextOpts;
  };

  const origDefaultQueryOptions = qc.defaultQueryOptions.bind(qc);
  qc.defaultQueryOptions =
    ((opts: Parameters<QueryClient['defaultQueryOptions']>[0]) =>
      wrapOptions(origDefaultQueryOptions(opts))) as QueryClient[
        'defaultQueryOptions'
      ];

  // Guard QueryCache, MutationCache, and every built/added Query & Mutation handle so neither a
  // captured `context.client` nor retained cache/query/mutation handles can mutate caches or run
  // callbacks after parent abort, deadline expiry, or `dispose()`.
  const guardQuery = (query: BuiltQuery): BuiltQuery => {
    if (guardedQueries.has(query)) return query;
    guardedQueries.add(query);

    let currentQueryOptions = toQueryPolicyOptions(query.options);
    Object.defineProperty(query, 'options', {
      configurable: true,
      enumerable: true,
      get: () => currentQueryOptions,
      set: (next: typeof query.options) => {
        currentQueryOptions = toQueryPolicyOptions(next);
      },
    });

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
      ).catch(translateClosureRejection);
    }) as typeof query.fetch;

    const origSetData = query.setData.bind(query);
    query.setData = ((...args: Parameters<typeof query.setData>) => {
      if (isClosed()) throw abortReason();
      return origSetData(...args);
    }) as typeof query.setData;

    const origSetState = query.setState.bind(query);
    query.setState = ((...args: Parameters<typeof query.setState>) => {
      if (isClosed()) {
        if (revert.query !== query) throw abortReason();
        // Consume the single internal revert allowance AND zero `revert.inAbortDispatch` BEFORE calling
        // `origSetState`, so any `QueryCache` or `QueryObserver` subscriber invoked synchronously
        // inside `origSetState -> #dispatch` fails closed on `setState()`, `invalidate()`, and `reset()`!
        revert.query = null;
        const savedInAbortDispatch = revert.inAbortDispatch;
        revert.inAbortDispatch = 0;
        try {
          return origSetState(...args);
        } finally {
          revert.inAbortDispatch = savedInAbortDispatch;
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
        if (revert.inAbortDispatch > 0) return;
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
    // TanStack decides from `#abortSignalConsumed` and the retryer, not from `fetchStatus` (a
    // non-manual `setData()` during a fetch marks the query idle while its retryer is still pending),
    // so arm the single-use revert allowance whenever the LAST observer is removed: the retryer's
    // `cancel()` is a no-op once resolved. `queryCache.notify` clears the allowance before notifying
    // cache subscribers so `observerRemoved` and `updated` subscribers still fail closed.
    const origRemoveObserver = query.removeObserver.bind(query);
    query.removeObserver = ((...args: Parameters<typeof query.removeObserver>) => {
      const prevRevert = revert.query;
      if (query.getObserversCount() === 1 && query.observers.includes(args[0])) {
        revert.query = query;
      }
      revert.inAbortDispatch += 1;
      try {
        return origRemoveObserver(...args);
      } finally {
        revert.query = prevRevert;
        revert.inAbortDispatch -= 1;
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

    // Synchronous-only bracketing: arm `revert.query` ONLY when `revert === true`
    // (the exact condition under which TanStack `onCancel` calls `this.setState(revertState)`),
    // consume it BEFORE `origSetState` notifies subscribers, and clear in `finally` before returning.
    const origCancel = query.cancel.bind(query);
    query.cancel = ((...args: Parameters<typeof query.cancel>) => {
      const cancelOpts = args[0];
      const prevRevert = revert.query;
      if (cancelOpts?.revert === true) {
        revert.query = query;
      }
      revert.inAbortDispatch += 1;
      try {
        return origCancel(...args);
      } finally {
        revert.query = prevRevert;
        revert.inAbortDispatch -= 1;
      }
    }) as typeof query.cancel;

    return query;
  };

  const origQueryCacheNotify = queryCache.notify.bind(queryCache);
  queryCache.notify = ((event: Parameters<typeof queryCache.notify>[0]) => {
    // Never let any `QueryCache` subscriber (including `updated` or `observerRemoved`) inherit a
    // pending internal cancellation revert allowance OR abort-dispatch `invalidate()` suppression!
    const savedRevert = revert.query;
    const savedInAbortDispatch = revert.inAbortDispatch;
    revert.query = null;
    revert.inAbortDispatch = 0;
    try {
      origQueryCacheNotify(event);
    } finally {
      revert.query = savedRevert;
      revert.inAbortDispatch = savedInAbortDispatch;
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

}
