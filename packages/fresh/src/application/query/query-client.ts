/**
 * Island-scoped TanStack `QueryClient` lifecycle.
 *
 * Fresh server-renders islands before hydrating them in the browser, so client
 * and server lifecycles are split by `IS_BROWSER`:
 *
 * - **Browser (`IS_BROWSER === true`):** All Fresh islands on a page share one
 *   tab-lifetime `QueryClient` singleton via {@link getIslandQueryClient},
 *   enabling query deduplication across islands, a shared cache, and
 *   cross-island mutation invalidation.
 * - **Server / SSR (`IS_BROWSER === false`):** The module-level singleton is
 *   never read or written. `<QueryIsland>` creates a fresh `QueryClient` once
 *   per render and provides it through Preact context (`QueryClientProvider`),
 *   so one request's seeded query data cannot leak into another request's SSR
 *   HTML. Direct calls to {@link getIslandQueryClient} on the server return an
 *   isolated throwaway `QueryClient` that is not connected to `<QueryIsland>`
 *   and must not be used to seed or hydrate render data; use `useQueryClient()`
 *   inside the island instead.
 *
 * @module
 */

import { QueryClient } from '@tanstack/query-core';
import { DEFAULT_GC_TIME, DEFAULT_STALE_TIME } from '@netscript/sdk/query-client';
import { IS_BROWSER } from '../../internal/fresh-compat.ts';
import type { IslandQueryClient } from './query-types.ts';

let islandQueryClient: QueryClient | undefined;

/**
 * Create a fresh `QueryClient` configured with NetScript's island defaults.
 *
 * Used internally to isolate every SSR render and to initialize the browser
 * tab singleton.
 */
export function createIslandQueryClient(): IslandQueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // Prevents immediate refetch after server hydration
        staleTime: DEFAULT_STALE_TIME,
        // Matches server KV cache default TTL
        gcTime: DEFAULT_GC_TIME,
        // Server-first: no refetch on window focus by default
        refetchOnWindowFocus: false,
      },
    },
  });
}

/**
 * Get (or create) the browser island `QueryClient`.
 *
 * In the browser (`IS_BROWSER === true`), returns the shared tab-lifetime
 * singleton used across all Fresh islands on the page.
 *
 * During server-side rendering (`!IS_BROWSER`), returns an isolated throwaway
 * `QueryClient` without reading or writing any module-level singleton. Because
 * that client is not attached to the active `<QueryIsland>`, it **must not** be
 * used to seed or hydrate render data during SSR; call `useQueryClient()`
 * inside the island instead.
 *
 * @example
 * ```ts
 * const queryClient = getIslandQueryClient();
 * ```
 */
export function getIslandQueryClient(): IslandQueryClient {
  if (!IS_BROWSER) {
    return createIslandQueryClient();
  }
  if (!islandQueryClient) {
    islandQueryClient = createIslandQueryClient();
  }
  return islandQueryClient;
}

/**
 * Reset the browser island `QueryClient` singleton.
 *
 * Primarily useful for testing. In production, the singleton lives for the
 * lifetime of the browser tab and is never populated during SSR.
 */
export function resetIslandQueryClient(): void {
  if (islandQueryClient) {
    islandQueryClient.clear();
    islandQueryClient = undefined;
  }
}
