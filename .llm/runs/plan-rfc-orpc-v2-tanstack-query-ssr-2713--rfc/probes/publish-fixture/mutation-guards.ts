import type { QueryClient } from '@tanstack/query-core';
import { freezeCacheConfig, type SsrLifecycle } from './_internal.ts';

/** Mutation option fields the SSR client restricts. */
export interface SsrMutationPolicyFields {
  /** Only `'always'` (or omitted) is supported on the server. */
  readonly networkMode?: unknown;
  /** Only `false`, `0`, or omitted is supported on the server. */
  readonly retry?: unknown;
  /** Only `0` or omitted is supported on the server. */
  readonly retryDelay?: unknown;
}

/** Mutation-side helpers the SSR client needs from {@link installMutationGuards}. */
export interface MutationGuards {
  /** Settle every paused mutation immediately (used on closure). */
  readonly drainPausedMutations: () => void;
  /** Throw `TypeError` for mutation options the server does not support. */
  readonly assertSupportedSsrMutationOptions: (opts: SsrMutationPolicyFields | undefined) => void;
}

/**
 * Install the SSR lifecycle guards on a client's `MutationCache`, every built or added `Mutation`,
 * and `defaultMutationOptions`: the supported-option boundary, wrapped `mutationFn`s,
 * closure-aware lifecycle callbacks, and non-stalling paused-mutation shutdown.
 */
export function installMutationGuards(qc: QueryClient, lc: SsrLifecycle): MutationGuards {
  const { isClosed, abortReason, closureReason, trackInFlight } = lc;
  const mutationCache = qc.getMutationCache();
  type BuiltMutation = ReturnType<typeof mutationCache.build>;
  freezeCacheConfig(mutationCache);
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

  const wrappedMutationFns = new WeakSet<(...args: never[]) => unknown>();
  const mutationFnWrappers = new WeakMap<
    (...args: unknown[]) => unknown,
    (...args: unknown[]) => Promise<unknown>
  >();
  const wrapMutationFn = (
    fn: (...args: unknown[]) => unknown,
  ): (...args: unknown[]) => Promise<unknown> => {
    if (wrappedMutationFns.has(fn as (...args: never[]) => unknown)) {
      return fn as (...args: unknown[]) => Promise<unknown>;
    }
    const cachedWrapper = mutationFnWrappers.get(fn);
    if (cachedWrapper) return cachedWrapper;
    const wrappedFn = (...args: unknown[]): Promise<unknown> => {
      if (isClosed()) {
        return Promise.reject(closureReason());
      }
      const p = Promise.resolve().then(() => {
        if (isClosed()) {
          return Promise.reject(closureReason());
        }
        return fn(...args);
      });
      return trackInFlight(p);
    };
    wrappedMutationFns.add(wrappedFn as (...args: never[]) => unknown);
    mutationFnWrappers.set(fn, wrappedFn);
    return wrappedFn;
  };

  // Option-level mutation lifecycle callbacks are awaited by `Mutation.execute()`, so once the client
  // is closed they must not run. `mutation.options` becomes an accessor over a Proxy that reads these
  // keys at call time, which also covers callbacks assigned directly to `mutation.options`. The same
  // Proxy wraps `mutationFn` when TanStack reads it, so a `mutationFn` replaced mid-execution (for
  // example inside `onMutate`) is still never invoked after closure.
  const mutationLifecycleKeys: ReadonlySet<PropertyKey> = new Set([
    'onMutate',
    'onSuccess',
    'onError',
    'onSettled',
  ]);
  const closureAwareOptions = new WeakSet<object>();
  const toClosureAwareMutationOptions = <TOpts extends object>(opts: TOpts): TOpts => {
    if (closureAwareOptions.has(opts)) return opts;
    // Proxy a shallow mutable copy: a frozen input would make the call-time overrides violate the
    // Proxy invariants for non-configurable, non-writable properties.
    const proxy = new Proxy({ ...opts }, {
      get(target, key, receiver) {
        if (mutationLifecycleKeys.has(key) && isClosed()) return undefined;
        const value = Reflect.get(target, key, receiver);
        if (key === 'mutationFn' && typeof value === 'function') {
          return wrapMutationFn(value as (...args: unknown[]) => unknown);
        }
        return value;
      },
    });
    closureAwareOptions.add(proxy);
    return proxy;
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

  const origDefaultMutationOptions = qc.defaultMutationOptions.bind(qc);
  qc.defaultMutationOptions =
    ((opts?: Parameters<QueryClient['defaultMutationOptions']>[0]) =>
      wrapMutationOptions(origDefaultMutationOptions(opts))) as QueryClient[
        'defaultMutationOptions'
      ];

  const guardMutation = (mutation: BuiltMutation): BuiltMutation => {
    if (guardedMutations.has(mutation)) return mutation;
    guardedMutations.add(mutation);

    let currentMutationOptions = toClosureAwareMutationOptions(mutation.options);
    Object.defineProperty(mutation, 'options', {
      configurable: true,
      enumerable: true,
      get: () => currentMutationOptions,
      set: (next: typeof mutation.options) => {
        currentMutationOptions = toClosureAwareMutationOptions(next);
      },
    });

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

  return { drainPausedMutations, assertSupportedSsrMutationOptions };
}
