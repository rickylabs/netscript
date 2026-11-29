import type { QueryClient } from '@tanstack/query-core';

/** Internal SSR client metadata shared only within `@netscript/fresh`. */
export interface SsrClientInternal {
  readonly queryClient: QueryClient;
  readonly isDisposed: () => boolean;
}

/** Package-internal registry mapping public `SsrQueryClient` adapters to their private guarded `QueryClient`. */
export const ssrClientRegistry: WeakMap<object, SsrClientInternal> = new WeakMap();
