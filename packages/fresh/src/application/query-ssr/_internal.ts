import type { HydrateFromDehydratedOptions } from './hydration-codec.ts';
import type { QueryClient } from '@tanstack/query-core';

/** Internal SSR client metadata shared only within `@netscript/fresh`. */
export interface SsrClientInternal {
  readonly queryClient: QueryClient;
  readonly serializer?: HydrateFromDehydratedOptions['serializer'];
  readonly isDisposed: () => boolean;
}

/** Package-internal registry mapping public `SsrQueryClient` adapters to their private guarded `QueryClient`. */
export const ssrClientRegistry: WeakMap<object, SsrClientInternal> = new WeakMap();

/** Lifecycle state shared by the SSR client and its guard modules (package-internal). */
export interface SsrLifecycle {
  /** `true` once the client is disposed or its signal has aborted. */
  readonly isClosed: () => boolean;
  /** Reason for calls made after closure (`disposed ? AbortError : signal.reason`). */
  readonly abortReason: () => unknown;
  /** Reason for work already queued or running when the client closed (`signal.reason`). */
  readonly closureReason: () => unknown;
  /** Registers a promise that `dispose()` awaits. */
  readonly trackInFlight: <T>(p: Promise<T>) => Promise<T>;
  /** The client's composite abort signal. */
  readonly signal: AbortSignal;
  /** Cancellation bracketing shared by the query guards and abort dispatch. */
  readonly revert: { query: object | null; inAbortDispatch: number };
}

/** Freeze a cache's callback `config` so no code holding the client can install one later. */
export function freezeCacheConfig(cache: object): void {
  const current = Reflect.get(cache, 'config') ?? {};
  Object.defineProperty(cache, 'config', {
    value: Object.freeze({ ...current }),
    writable: false,
    enumerable: true,
    configurable: false,
  });
}
