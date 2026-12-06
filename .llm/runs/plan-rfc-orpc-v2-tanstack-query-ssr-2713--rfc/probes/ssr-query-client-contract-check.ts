/**
 * Compile-time soundness & implementability fixture for `@netscript/fresh/query/ssr` (`SsrQueryClient`).
 *
 * Verified via `deno check --no-lock --no-config --import-map <map>` (executed automatically by
 * `probes/run-ga-drift.ts --orpc-version <ver>`):
 * 1. Explicit delegation adapter implements `SsrQueryClient` using both direct `.bind(qc)` and
 *    typed arrow-function forwarding with ZERO `as never`, ZERO `TS2322`, and ZERO `TS2345`.
 * 2. All four real `@orpc/tanstack-query` option builders (`queryOptions`, `liveOptions`,
 *    `streamedOptions`, `infiniteOptions`) plus inline tuple callbacks compile cleanly.
 * 3. `SsrQueryClient` is directly assignable to `@netscript/fresh/query`'s `dehydrateQueryClient` /
 *    `QueryIsland` / `HydrationBoundary` structural client union without casts.
 * 4. All six incompatible inline callback contexts — including `QueryClient & { nonexistentCapability(): number }` —
 *    are rejected at compile time via `@ts-expect-error`.
 */

import { type } from '@orpc/contract';
import { createRouterClient, os, type RouterClient } from '@orpc/server';
import { createTanstackQueryUtils } from '@orpc/tanstack-query';
import { QueryClient } from 'npm:@tanstack/query-core@5.108.4';

/** Package-owned alias for the underlying TanStack QueryClient passed to `queryFn` context. */
export type SsrQueryFnClient = QueryClient;

/** Request-scoped SSR query client handle (`@netscript/fresh/query/ssr`). */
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
    /** Idempotently cancel in-flight work, await client-observable cleanup, and clear cached entries. */
    dispose(): Promise<void>;
    /** `await using` alias for `dispose()`. */
    [Symbol.asyncDispose](): Promise<void>;
  };

/** Package-internal registry shape (`packages/fresh/src/application/query-ssr/_internal.ts`). */
interface SsrClientInternal {
  readonly queryClient: QueryClient;
  readonly isDisposed: () => boolean;
}

const ssrClientRegistry: WeakMap<object, SsrClientInternal> = new WeakMap();

/** Explicit delegation adapter exercising BOTH arrow-function forwarding AND `.bind(qc)` with zero casts. */
export function createExplicitDelegationAdapter(): SsrQueryClient {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Number.POSITIVE_INFINITY } },
  });
  const controller = new AbortController();
  let disposed = false;
  const dispose = async (): Promise<void> => {
    disposed = true;
    if (!controller.signal.aborted) controller.abort();
    await qc.cancelQueries();
    qc.clear();
  };

  // Typed arrow-function forwarding (zero `as never`, zero `TS2345`)
  const fetchQuery: SsrQueryClient['fetchQuery'] = (options) => qc.fetchQuery(options);
  const prefetchQuery: SsrQueryClient['prefetchQuery'] = (options) => qc.prefetchQuery(options);
  const ensureQueryData: SsrQueryClient['ensureQueryData'] = (options) =>
    qc.ensureQueryData(options);
  const fetchInfiniteQuery: SsrQueryClient['fetchInfiniteQuery'] = (options) =>
    qc.fetchInfiniteQuery(options);
  const prefetchInfiniteQuery: SsrQueryClient['prefetchInfiniteQuery'] = (options) =>
    qc.prefetchInfiniteQuery(options);
  const ensureInfiniteQueryData: SsrQueryClient['ensureInfiniteQueryData'] = (options) =>
    qc.ensureInfiniteQueryData(options);
  const query: SsrQueryClient['query'] = (options) => qc.query(options);
  const infiniteQuery: SsrQueryClient['infiniteQuery'] = (options) => qc.infiniteQuery(options);
  const refetchQueries: SsrQueryClient['refetchQueries'] = (filters, options) =>
    qc.refetchQueries(filters, options);

  // Direct `.bind(qc)` forwarding (zero `as never`, zero `TS2322`)
  const boundAdapter: SsrQueryClient = {
    signal: controller.signal,
    fetchQuery: qc.fetchQuery.bind(qc),
    prefetchQuery: qc.prefetchQuery.bind(qc),
    ensureQueryData: qc.ensureQueryData.bind(qc),
    fetchInfiniteQuery: qc.fetchInfiniteQuery.bind(qc),
    prefetchInfiniteQuery: qc.prefetchInfiniteQuery.bind(qc),
    ensureInfiniteQueryData: qc.ensureInfiniteQueryData.bind(qc),
    query: qc.query.bind(qc),
    infiniteQuery: qc.infiniteQuery.bind(qc),
    refetchQueries: qc.refetchQueries.bind(qc),
    invalidateQueries: qc.invalidateQueries.bind(qc),
    resetQueries: qc.resetQueries.bind(qc),
    getQueryData: qc.getQueryData.bind(qc),
    setQueryData: qc.setQueryData.bind(qc),
    cancelQueries: qc.cancelQueries.bind(qc),
    clear: qc.clear.bind(qc),
    dispose,
    [Symbol.asyncDispose]: dispose,
  };
  void boundAdapter;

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
  ssrClientRegistry.set(adapter, { queryClient: qc, isDisposed: () => disposed });
  return adapter;
}

// Verify assignability to `@netscript/fresh/query` inline union (`IslandQueryClient | SsrClientSubset`)
type IslandQueryClient = QueryClient;
type FreshQueryAcceptedClient =
  | IslandQueryClient
  | (Pick<IslandQueryClient, 'getQueryData' | 'setQueryData' | 'cancelQueries' | 'clear'> & {
    readonly signal: AbortSignal;
    dispose(): Promise<void>;
  });

function acceptFreshQueryClient(_client: FreshQueryAcceptedClient): void {}

const router = {
  ping: os.handler(() => ({ ok: true as const })),
  paged: os
    .input(type<{ cursor: number }>())
    .handler(({ input }) => ({ items: [input.cursor], nextCursor: input.cursor + 1 })),
  stream: os.handler(async function* () {
    yield { chunk: 1 };
  }),
};
const client: RouterClient<typeof router> = createRouterClient(router);
const utils = createTanstackQueryUtils(client);

async function _verifyPositiveContracts(): Promise<void> {
  const ssr = createExplicitDelegationAdapter();
  acceptFreshQueryClient(ssr);

  // All 4 real @orpc/tanstack-query option builders:
  const r1: { ok: true } = await ssr.fetchQuery(utils.ping.queryOptions());
  await ssr.prefetchQuery(utils.ping.queryOptions());
  const r2: { ok: true } = await ssr.ensureQueryData(utils.ping.queryOptions());
  const r3: { ok: true } = await ssr.query(utils.ping.queryOptions());
  await ssr.prefetchQuery(utils.stream.liveOptions());
  await ssr.prefetchQuery(utils.stream.streamedOptions());

  const infOpts = utils.paged.infiniteOptions({
    input: (pageParam: number) => ({ cursor: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (last) => last.nextCursor,
  });
  const inf = await ssr.fetchInfiniteQuery(infOpts);
  const _pages: Array<{ items: number[]; nextCursor: number }> = inf.pages;
  await ssr.prefetchInfiniteQuery(infOpts);
  await ssr.ensureInfiniteQueryData(infOpts);
  await ssr.infiniteQuery(infOpts);

  // Typed inline callback receiving exact tuple queryKey, AbortSignal, and QueryClient:
  await ssr.fetchQuery({
    queryKey: ['users', 42] as const,
    queryFn: ({ queryKey, signal, client: c }) => {
      const _prefix: 'users' = queryKey[0];
      const _id: number = queryKey[1];
      const _aborted: boolean = signal.aborted;
      c.getQueryData(queryKey);
      return Promise.resolve({ _prefix, _id, _aborted });
    },
  });
  void r1;
  void r2;
  void r3;
  void _pages;
}

async function _verifyNegativeContracts(ssr: SsrQueryClient): Promise<void> {
  // 1. Incompatible queryKey type (`string` instead of tuple/array)
  await ssr.fetchQuery({
    queryKey: ['users'],
    // @ts-expect-error queryKey must be readonly unknown[], not string
    queryFn: ({ queryKey }: { queryKey: string }) => Promise.resolve(queryKey.toUpperCase()),
  });

  // 2. Incompatible client primitive (`number` instead of QueryClient)
  await ssr.fetchQuery({
    queryKey: ['users'],
    // @ts-expect-error client must be QueryClient, not number
    queryFn: ({ client: c }: { client: number }) => Promise.resolve(c + 1),
  });

  // 3. Extra unimplementable capability on client (`QueryClient & { nonexistentCapability(): number }`)
  await ssr.fetchQuery({
    queryKey: ['users'],
    // @ts-expect-error adapter cannot supply extra nonexistentCapability on QueryClient
    queryFn: ({
      client: c,
    }: {
      client: QueryClient & { nonexistentCapability(): number };
    }) => Promise.resolve(c.nonexistentCapability()),
  });

  // 4. Incompatible signal type (`string` instead of `AbortSignal`)
  await ssr.fetchQuery({
    queryKey: ['users'],
    // @ts-expect-error signal must be AbortSignal, not string
    queryFn: ({ signal }: { signal: string }) => Promise.resolve(signal.length),
  });

  // 5. Mismatched queryKey tuple (`[number, string]` vs `['users', 42]`)
  await ssr.fetchQuery({
    queryKey: ['users', 42] as const,
    // @ts-expect-error queryKey tuple mismatch ([string, number] vs [number, string])
    queryFn: ({ queryKey }: { queryKey: readonly [number, string] }) =>
      Promise.resolve(queryKey[0] + 1),
  });

  // 6. Mismatched infinite pageParam (`string` vs numeric `initialPageParam: 0`)
  await ssr.fetchInfiniteQuery({
    queryKey: ['items'] as const,
    initialPageParam: 0,
    getNextPageParam: () => undefined,
    // @ts-expect-error pageParam must match initialPageParam (number), not string
    queryFn: ({ pageParam }: { pageParam: string }) => Promise.resolve(pageParam.toUpperCase()),
  });
}

void _verifyPositiveContracts;
void _verifyNegativeContracts;
