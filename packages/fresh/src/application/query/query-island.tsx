/**
 * `QueryIsland` — island-level TanStack Query provider.
 *
 * Every island that uses TanStack Query hooks must be wrapped in a
 * `QueryClientProvider`. In the browser, `QueryIsland` supplies the shared
 * tab-lifetime `QueryClient` from {@link getIslandQueryClient}. During SSR,
 * `QueryIsland` creates a fresh per-render `QueryClient` (or reuses an
 * enclosing `QueryClientProvider` context) and never reads or writes the
 * module-level singleton.
 *
 * @module
 */

import { QueryClientContext, QueryClientProvider } from '@tanstack/preact-query';
import { useContext, useRef } from 'preact/hooks';
import { IS_BROWSER } from '../../internal/fresh-compat.ts';
import { createIslandQueryClient, getIslandQueryClient } from './query-client.ts';
import type { IslandQueryClient, QueryIslandChildren } from './query-types.ts';

/**
 * Props for the `QueryIsland` wrapper.
 */
export interface QueryIslandProps {
  /** Island content. */
  children: QueryIslandChildren;
  /** Override the default QueryClient (for testing or custom SSR roots). */
  queryClient?: IslandQueryClient;
}

/**
 * Island-level TanStack Query provider.
 *
 * @example
 * ```tsx
 * import { QueryIsland } from '@netscript/fresh/query';
 * import type { JSX } from 'preact';
 *
 * declare function MyComponent(): JSX.Element;
 *
 * export default function MyIsland() {
 *   return (
 *     <QueryIsland>
 *       <MyComponent />
 *     </QueryIsland>
 *   );
 * }
 * ```
 */
export function QueryIsland({ children, queryClient }: QueryIslandProps): object {
  const inheritedClient = useContext(QueryClientContext);
  const serverClientRef = useRef<IslandQueryClient | undefined>(undefined);

  let client: IslandQueryClient;
  if (queryClient) {
    client = queryClient;
  } else if (inheritedClient) {
    client = inheritedClient;
  } else if (IS_BROWSER) {
    client = getIslandQueryClient();
  } else {
    serverClientRef.current ??= createIslandQueryClient();
    client = serverClientRef.current;
  }

  return (
    <QueryClientProvider client={client}>
      {children}
    </QueryClientProvider>
  );
}
