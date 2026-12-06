---
rfc: 0015
title: TanStack Query v2 SSR hydration, cache invalidation, and streamed queries for @netscript/sdk and @netscript/fresh
status: Accepted
authors: ["@rickylabs"]
created: 2026-11-29
updated: 2026-12-04
tracking-issue: https://github.com/rickylabs/netscript/issues/2713
target-milestone: 0.1.0
---

# TanStack Query v2 SSR hydration, cache invalidation, and streamed queries for @netscript/sdk and @netscript/fresh

> **Status: Accepted 2026-12-06 (`rfc: 0015`).** Tracking issue: [#2713](https://github.com/rickylabs/netscript/issues/2713). Every statement about current NetScript, Fresh, TanStack Query, or oRPC behavior below is tagged as **source-inspected** (baseline `origin/main` `0b400469f`, Deno `2.9.8`, `@orpc/*@^1.16.6` on `main`, `@tanstack/query-core@^5.108.4`, `@tanstack/preact-query@^5.108.4`, `@fresh/core@^2.3.3` on `main` pre-`RFC 0017` code cut-over) or **measured** (verified against real `@orpc/tanstack-query@2.0.0-beta.54`, `@orpc/client@2.0.0-beta.54`, `@orpc/server@2.0.0-beta.54`, `@tanstack/query-core@5.108.4`, `@tanstack/preact-query@5.108.4`, and `@fresh/core@2.3.3` via version-selectable drift runner `.llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/probes/run-ga-drift.ts --orpc-version 2.0.0-beta.54` executing `.llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/probes/v2-tanstack-query-ssr-probes.ts` with `--sanitize-ops --sanitize-resources`: `16 passed | 0 failed`, zero leaks, zero leftover temp maps, zero edits to `packages/`, `plugins/`, `deno.json`, or `deno.lock`); target APIs, contracts, and slices are tagged as **derived**.
>
> **Owner Decisions Ratified (2026-12-04, `Q1=A`, `Q2=A`, `Q3=A`):**
> 1. **`Q1=A` — Single zero-compatibility `0.1.0` design:** Collapse the earlier Phase A (`0.0.11`) / Phase B (`0.1.0`) split into one clean `0.1.0` overhaul built simultaneously on **oRPC v2 GA ([RFC 0013](./0013-orpc-v2-readiness.md)) + Drizzle ORM v1 ([Accepted RFC 0019](./0019-drizzle-v1-database-architecture.md)) + Fresh 3 ([Accepted RFC 0017](./0017-fresh3-unified-web-runtime.md))**, following RFC 0019's No-Compatibility Law (zero legacy `codec: 'json-v1'` / untagged plain-state auto-upgrade, zero `@deprecated path?: string[]` / `queryPath` / `experimental_*` / `queryFnOptions` / `refetchMode: 'replace'`, zero zero-arg `IslandQueryOptions.queryFn` compat shim). *(Note: the isolated [`#1245`](https://github.com/rickylabs/netscript/issues/1245) fail-closed `getIslandQueryClient()` SSR throw and `clientKey` falsy-input fix land natively in `0.1.0` via S1/S3; if any `0.0.11` hardening cut needs `#1245` earlier, those two small guards can be cherry-picked standalone without carrying any v1 query-compat layer.)*
> 2. **`Q2=A` — Fresh 3 integration & `definePage()` ergonomics:** Keep `withSsrQueryClient` explicitly composed inside `definePage().withResource(...)` with **zero `.withSsrQueryClient()` builder sugar** on `@netscript/fresh/builders`, keeping `@netscript/fresh/builders` decoupled from TanStack Query and keeping Fresh 3 (`@netscript/fresh-runtime`, Vite 8 + Nitro v3 `.output/`, Preact 11, vendored `devalue`, per-request `AsyncLocalStorage<ServerRenderContext>`) cleanly integrated through `@netscript/fresh/query/ssr`.
> 3. **`Q3=A` — `StreamQuerySSRUtilsPlugin` defaults & Drizzle v1 (`RFC 0019` W4) cache invalidation:** Lock `liveOptions` (awaits chunk #1 on SSR) for immediate HTML state vs `streamedOptions` (`StreamQuerySSRUtilsPlugin` applies top-level `settleOnFirstData: true` when `isServer: true` for connect-only `[]` SSR while keeping browser streams open), and integrate Drizzle v1 (`RFC 0019` §4a–4b & W4) server cache / Realtime / typed view (`pgView`, `pgMaterializedView`) / Redis generation / `@netscript/kv/singleflight` invalidation end-to-end into RFC 0015's cache lifecycle.
>
> **Companion RFCs and issues:** [RFC 0001](./0001-sdk-client-contributions.md), [RFC 0009](./0009-authorizing-stream-proxy.md), [RFC 0010](./0010-frontend-contribution.md) (`#922`), [RFC 0011](./0011-in-process-service-link.md) (`#451`), [RFC 0012](./0012-orpc-router-client-pipeline.md) (`#2671`), [RFC 0013](./0013-orpc-v2-readiness.md) (`#2672`), [Accepted RFC 0017](./0017-fresh3-unified-web-runtime.md) (Fresh 3 web runtime), and [Accepted RFC 0019](./0019-drizzle-v1-database-architecture.md) (Drizzle v1 & W4 server caching); coordinated with `#1245`, `#2618`, `#2712`, `#2714`, `#2715`, and `#2717`. Upstream oRPC references `#2298` (SSR stream cancellation) and `#2305` (type-aware structural sharing) refer to `middleapi/orpc` issues/PRs.

## Summary

`@netscript/sdk` and `@netscript/fresh` currently bridge oRPC v1 (`^1.16.6`) into TanStack Query v5 (`^5.108.4`) with untagged bare JSON dehydration, a `useEffect`-only `<HydrationBoundary>`, no request-scoped SSR `QueryClient` lifecycle, untied server-to-browser invalidation seams, and an **active SSR cross-request singleton leak** because Fresh server-renders island internals while `<QueryIsland>` and `<HydrationBoundary>` fall back to module-scoped `getIslandQueryClient()` (**source-inspected** & **measured**). Upstream `@orpc/tanstack-query@2.0.0-beta.54` introduces `createHydrationOptions({ serializer })`, `StreamQuerySSRUtilsPlugin`, SSR stream cancellation (upstream oRPC `#2298`), serialized input keys, and type-aware structural sharing (upstream oRPC `#2305`), while our probes reveal five production hazards if adopted naively: (1) raw `createHydrationOptions()` silently corrupts untagged strings/objects into `undefined`, throws `TypeError` on `null`, and passes unknown/disabled named handler tags through as raw wire strings; (2) serializer divergence between Fresh island serialization (`jsonify` today on Fresh 2.3.3, migrating to `@netscript/fresh-runtime`'s vendored `devalue` in Fresh 3 `RFC 0017`) and `<QueryHydrationScript>` (`JSON.stringify`) strips custom prototypes and drops or rejects rich JS built-ins; (3) `StreamQuerySSRUtilsPlugin` settles `streamedOptions` on connection with `[]` while `liveOptions` awaits chunk #1 (and rejects empty streams), reading `settleOnFirstData` at the top level; (4) TanStack Query's `environmentManager.isServer()` is hardcoded `true` whenever `"Deno" in globalThis`, even with `window` shimmed; and (5) `gcTime: 0` on an observer-less SSR `QueryClient` evicts fast queries while slower siblings run in `Promise.all`.

This RFC specifies a **single, zero-compatibility `0.1.0`** F-5/F-7/F-14/F-15/F-16 doctrine-clean design (**derived**) synchronized with **oRPC v2 GA + Drizzle v1 (`RFC 0019`) + Fresh 3 (`RFC 0017`)**:
- **Two dedicated ≤ 20-export subpaths** with **+0 export growth** and **0 new per-entrypoint doc-lint diagnostic identities** on all existing barrels, **0 standalone `deno doc --lint` diagnostics**, and zero new `arch-debt.md` entries:
  - **`@netscript/sdk/query-client/hydration`** (`6` exports: `defineQueryDataSerializerHandler`, `getQueryClientHydrationConfig`, `QueryClientHydrationConfig`, `QueryDataSerializerHandler`, `QueryDataSerializerOptions`, `SsrStreamingMode`), and
  - **`@netscript/fresh/query/ssr`** (`8` exports on a pure re-export `mod.ts`: `SsrQueryFnClient`, `SsrQueryClient`, `SsrQueryClientOptions`, `DehydrateQueryClientOptions`, `DehydratedStateCodec`, `HydrateFromDehydratedOptions`, `createSsrQueryClient`, `withSsrQueryClient`).
- **One strict canonical wire envelope (`codec: 'orpc-rpc-json-v2'`):** Zero `json-v1` / `'plain'` untagged auto-upgrade fallback. Both Fresh 3 island props (`@netscript/fresh-runtime` vendored `devalue`) and `<QueryHydrationScript>` transfer pre-encoded pure-JSON `{ json, meta }` wrapped under `codec: 'orpc-rpc-json-v2'`. Pre-flight `prepareDehydratedState` enforces `codec === 'orpc-rpc-json-v2'`, checks every `meta` handler key against resolved `activeHandlerKeys` (failing closed on missing custom handlers or disabled built-ins), and decodes all queries upfront with **0 partial cache mutations**.
- **Air-tight `SsrQueryClient` lifecycle & outbound SSR security:** `gcTime: Number.POSITIVE_INFINITY`, SSR queries never retry (`retry: false`, `retryDelay: 0` enforced via read-time Proxy), full TanStack `5.108.4` execution-surface + `QueryCache`/`MutationCache` + retained `Query`/`Mutation` + `behavior.onFetch` + microtask-invocation abort guards, reentrant `dispose()` / `[Symbol.asyncDispose]()` caching its promise before abort dispatch and awaiting client-observable cooperative cleanup, fail-closed `getIslandQueryClient()` SSR throw (`#1245`), retained failure-field scrubbing, `meta` omission, strict `SsrQueryClient` mutation exclusion, and RFC 0010 (`#922`) raw-input secret/`PrincipalPort` presence-only redaction across full HTML, Fresh 3 partials (`Fresh-Partial: true` / `fresh-partial=true`), and `<QueryHydrationScript>`.
- **Fresh 3 + Drizzle v1 end-to-end cache invalidation:** Compose `withSsrQueryClient` inside `definePage().withResource(...)` with zero extra builder sugar on `definePage()`; pair `CacheQuery.invalidate` / `invalidateQueries`, `invalidateServerQueryCache` (`/_netscript/query-cache/invalidate`), and Drizzle v1 (`RFC 0019` §4a–4b & W4) WAL `defineRealtimeQueries` / `defineCdcStreamProjection` / `pgView` / `pgMaterializedView` Redis-generation invalidation with oRPC v2 `liveOptions` and unified `0.1.0` `IslandQueryOptions` hooks.

## Motivation

### 1. Active SSR cross-request cache leak today (**source-inspected** & **measured**)

`packages/fresh/src/application/query/query-client.ts:9-12` claims islands do not server-render through `getIslandQueryClient()`. That assumption is false:

- Fresh server-renders island component trees synchronously to emit initial HTML (`@fresh/core@2.3.3/src/runtime/server/preact_hooks.ts:303`; preserved in Fresh 3 under `@netscript/fresh-runtime/src/server/render-hooks.ts` with `AsyncLocalStorage<ServerRenderContext>` per [RFC 0017](./0017-fresh3-unified-web-runtime.md#L342)).
- `getIslandQueryClient()` (`packages/fresh/src/application/query/query-client.ts:34-50`) creates a process-global module singleton with **no SSR guard** despite its `@throws` JSDoc (`query-client.ts:26-27`, tracked in `#1245`).
- Both `<QueryIsland>` (`packages/fresh/src/application/query/query-island.tsx:45`) and `<HydrationBoundary>` (`packages/fresh/src/application/query/hydration-script.tsx:61`) unconditionally execute `queryClient ?? getIslandQueryClient()` without reading Preact `QueryClientContext`.
- Consequently, Request A writes tenant/user data into the shared server singleton and Request B reads it during concurrent SSR (**measured**, Probe P5a).

### 2. Serializer divergence, silent corruption & legacy compat dead weight (**source-inspected** & **measured**)

- **`<QueryHydrationScript>` vs island prop serialization (Probe P1a):** `<QueryHydrationScript>` (`hydration-script.tsx:73-75`) calls raw `JSON.stringify`, crashing with `TypeError` on `BigInt` and degrading `Date`/`Set`/`Map`/`URL`/`NaN`/`Infinity`/`undefined`; island prop serializers (`jsonify` on Fresh 2.3.3 and vendored `devalue` in Fresh 3 `packages/fresh-runtime/src/server/serialization.ts`) strip custom class prototypes and convert pending `Promise`s into non-hydratable objects (Probe P1d).
- **Silent mismatch traps in raw `createHydrationOptions()` (Probe P1c):** Hydrating untagged strings/objects into a client running raw `createHydrationOptions()` turns `"hello"` and `{ id: 1 }` into `undefined`, throws `TypeError` on `null`, and leaves missing/disabled named serializer tags as raw wire strings (`"10.00"`). Running deserialization lazily inside TanStack's `hydrate()` loop also mutates Query 0 before throwing on Query 1.
- **No legacy compat shim needed (`Q1=A`):** Carrying `json-v1` fallback decoding, `@deprecated path?: string[]`, `experimental_*` v1 aliases, and zero-arg `IslandQueryOptions.queryFn` shims into `0.1.0` creates dead surface across every consumer boundary. Enforcing canonical `codec: 'orpc-rpc-json-v2'` end-to-end eliminates all ambiguity.

### 3. `HydrationBoundary` first-paint flash, missing SSR lifecycle & eviction hazard (**source-inspected** & **measured**)

- `HydrationBoundary` (`hydration-script.tsx:63-68`) currently hydrates only inside `useEffect`, causing first-paint flash during SSR and initial client render.
- No `createSsrQueryClient` / `withSsrQueryClient` lifecycle helper exists in `@netscript/fresh/query`, so loaders construct bare `QueryClient`s without `ctx.signal`, `deadlineMs`, or disposal cleanup. Setting `gcTime: 0` on an observer-less SSR `QueryClient` evicts fast queries while slower siblings run in `Promise.all` (Probe P5c).
- `StreamQuerySSRUtilsPlugin@2.0.0-beta.54` is asymmetric (`streamedOptions` settles on connect as `[]`; `liveOptions` awaits chunk #1) and defaults to `environmentManager.isServer()`, which TanStack hardcodes to `true` in Deno even with `window` shimmed (Probes P2a, P2b).

### 4. Broken assignability, Drizzle v1 cache/SSR decoupling & dead double payloads (**source-inspected** & **measured**)

- `IslandQueryOptions.queryFn` (`packages/fresh/src/application/query/query-types.ts:132`) is typed as zero-arg `() => Promise<TData> | TData`, rejecting v2 DataTag options (`ServiceProcedureQueryResult.queryFn(context)`) while defaulting a 4th generic naively breaks 1–3 explicit type-arg hook calls (`TS2345`, Probe P6). `useInfiniteQuery`/`useSuspenseInfiniteQuery` (`hooks.ts:228,239`) also drop `TPageParam`, and `clientKey(props)` (`packages/sdk/src/query/query-factory.ts:236`) branches on truthiness rather than `props !== undefined` (`#1245`).
- `packages/cli/src/kernel/assets/resource-slice/(_shared)/resource-loaders.ts.template:15-22` (whose companion `ResourceIsland.tsx.template` ignores `dehydratedState` completely!) and `docs/site/tutorials/live-dashboard/04-definePage-QueryIsland.md:127-134` emit **both** `initialData` and `dehydratedState` for the **same query**, shipping dead duplicate SSR payloads.
- Server-tier `CacheQuery` invalidation (`packages/sdk/src/cache/cache-query.ts:332,364`), `DEFAULT_QUERY_CACHE_INVALIDATION_PATH` (`packages/fresh/src/application/query/cache-invalidation/mod.ts:8`), and Drizzle v1's W4 WAL invalidation contract ([RFC 0019](./0019-drizzle-v1-database-architecture.md#L821-L855)) need an explicit browser + SSR hydration integration contract in `0.1.0`.

## Guide-level explanation

> **Derived `0.1.0` design (`Q1=A`, `Q2=A`, `Q3=A`).** All recipes use framework-generic `acme` identifiers (AP-26). Every API targets the single coordinated **`0.1.0`** architecture uniting **oRPC v2 GA + Drizzle ORM v1 (`RFC 0019`) + Fresh 3 (`RFC 0017`)** with zero backward-compatibility shims.

### Recipe 1: Simple single-query SSR (`initialData` + `initialDataUpdatedAt`)

When a Fresh 3 page renders a single query whose payload does not require shared multi-island cache deduplication or custom domain class hydration, pass `initialData` and `initialDataUpdatedAt` once inside `definePage().withResource(...)` (never emit `dehydratedState` too!):

```tsx
// apps/web/routes/orders/[id].tsx (Fresh 3 + definePage().withResource — zero .withSsrQueryClient() sugar)
import { definePage } from '@netscript/fresh/builders';
import { bindRoutePattern, defineRouteContract } from '@netscript/fresh/route';
import { z } from 'zod';
import { ordersClient } from '../(_server)/orders-client.ts';
import OrderDetailIsland from './(_islands)/OrderDetailIsland.tsx';

const orderDetailRoute = bindRoutePattern(
  defineRouteContract({ pathSchema: z.object({ id: z.string() }) }),
  '/orders/:id',
);

export const orderDetailPage = definePage()
  .withRoute(orderDetailRoute)
  .withResource('order', async (ctx) => {
    const order = await ordersClient.getOrder(
      { id: ctx.path.id },
      { signal: ctx.signal },
    );
    return { orderId: ctx.path.id, initialOrder: order, loadedAt: Date.now() };
  })
  .withLayer('detail', OrderDetailIsland, {
    loader: (ctx) => ctx.resource('order'),
  })
  .withStreaming()
  .withLayout((slots) => <main>{slots.detail()}</main>)
  .build();
```

```tsx
// apps/web/routes/orders/(_islands)/OrderDetailIsland.tsx (island)
import { QueryIsland, useQuery } from '@netscript/fresh/query';
import { ordersQueryUtils } from '../../(_shared)/orders-query.ts';

function OrderDetailView({ orderId, initialOrder, loadedAt }: OrderDetailProps) {
  const { data } = useQuery({
    ...ordersQueryUtils.getOrder.queryOptions({ input: { id: orderId } }),
    initialData: initialOrder,
    initialDataUpdatedAt: loadedAt,
  });

  return <article>{data?.reference} — {data?.status}</article>;
}

export default function OrderDetailIsland(props: OrderDetailProps) {
  return (
    <QueryIsland>
      <OrderDetailView {...props} />
    </QueryIsland>
  );
}
```

### Recipe 2: Multi-query & rich-type SSR (`withSsrQueryClient` inside `.withResource()` + Fresh 3 `definePage()`)

When a route prefetches multiple queries, shares cache across sibling islands, or uses rich built-in/custom types (`Date`, `BigInt`, `Set`, `Map`, `URL`, `DecimalAmount`), compose `withSsrQueryClient` explicitly inside `definePage().withResource(...)` (`Q2=A` — zero `definePage().withSsrQueryClient()` sugar). Under `RFC 0017` (`@netscript/fresh-runtime`), Fresh 3's per-request `AsyncLocalStorage<ServerRenderContext>` isolates render hooks across Vite 8 + Nitro v3 (`deno-server` / `node-server` `.output/`) while `dehydrateQueryClient()` emits canonical `codec: 'orpc-rpc-json-v2'` payloads surviving both vendored `devalue` island props and `<QueryHydrationScript>` atomically:

```tsx
// apps/web/routes/dashboard.tsx (Fresh 3 route — composed in .withResource())
import { definePage } from '@netscript/fresh/builders';
import { dehydrateQueryClient } from '@netscript/fresh/query';
import { withSsrQueryClient } from '@netscript/fresh/query/ssr';
import { appRoutes } from '@app/router.ts';
import { acmeQuerySerializer } from '../(_shared)/query-serializer.ts';
import { createServerOrdersQueryUtils } from '../(_server)/orders-in-process.ts';
import DashboardIsland from './(_islands)/DashboardIsland.tsx';

export const dashboardPage = definePage()
  .withRoute(appRoutes.dashboard)
  .withResource('dashboard', async (ctx) => {
    const utils = createServerOrdersQueryUtils(ctx.state);

    // Request-scoped SsrQueryClient: gcTime: Infinity retains fast queries across Promise.all;
    // SSR queries never retry; linked to ctx.signal + deadlineMs; dispose() cancels & clears.
    const dehydratedState = await withSsrQueryClient(
      { signal: ctx.signal, deadlineMs: 4_000, serializer: acmeQuerySerializer },
      async (queryClient) => {
        await Promise.all([
          queryClient.prefetchQuery(utils.summary.queryOptions({ input: {} })),
          queryClient.prefetchQuery(utils.recentOrders.queryOptions({ input: { limit: 20 } })),
        ]);
        // Strips retained errors/meta, forbids mutations on SSR, stamps codec: 'orpc-rpc-json-v2'.
        return dehydrateQueryClient(queryClient, { serializer: acmeQuerySerializer });
      },
    );

    return { dehydratedState };
  })
  .withLayer('dashboard', DashboardIsland, {
    loader: (ctx) => ctx.resource('dashboard'),
  })
  .withStreaming()
  .withLayout((slots) => <main>{slots.dashboard()}</main>)
  .build();
```

```tsx
// apps/web/routes/(_islands)/DashboardIsland.tsx (island)
import { HydrationBoundary, QueryIsland, useQuery } from '@netscript/fresh/query';
import type { DehydratedState } from '@netscript/fresh/query';
import { acmeQuerySerializer } from '../(_shared)/query-serializer.ts';
import { ordersQueryUtils } from '../(_shared)/orders-query.ts';

function DashboardPanels() {
  // Synchronously hydrated during both Fresh 3 SSR renderToReadableStream & initial client hydrate()!
  const summary = useQuery(ordersQueryUtils.summary.queryOptions({ input: {} }));
  const recent = useQuery(ordersQueryUtils.recentOrders.queryOptions({ input: { limit: 20 } }));

  return (
    <section>
      <h2>Total: {summary.data?.totalOrders}</h2>
      <ul>
        {recent.data?.items.map((o) => (
          <li key={o.id}>{o.total.raw} — {o.createdAt.toISOString()}</li>
        ))}
      </ul>
    </section>
  );
}

export default function DashboardIsland(props: { dehydratedState: DehydratedState }) {
  return (
    <QueryIsland>
      <HydrationBoundary state={props.dehydratedState} serializer={acmeQuerySerializer}>
        <DashboardPanels />
      </HydrationBoundary>
    </QueryIsland>
  );
}
```

### Recipe 3: SSR-hydrated live/streamed queries & Drizzle v1 (`RFC 0019`) cache invalidation

1. **`liveOptions` vs `streamedOptions` (`Q3=A`, oRPC v2 `StreamQuerySSRUtilsPlugin`, `ssrStreaming: 'auto'`):**
   - **`liveOptions`** (recommended for immediate HTML telemetry/state): SSR `prefetchQuery` awaits chunk #1, closes the upstream iterator cleanly, and dehydrates chunk #1 (`codec: 'orpc-rpc-json-v2'`); on browser mount, `<HydrationBoundary>` paints chunk #1 immediately and `refetchOnMount: 'always'` reopens the live stream.
   - **`streamedOptions`** (append-log / token streams): `StreamQuerySSRUtilsPlugin` applies `settleOnFirstData: true` automatically in server mode (`isServer: true` / SSR), settling on connection as `[]` with 0 chunks pulled during SSR and opening the stream on browser mount (`refetchOnMount: 'always'`). Do **not** pass `settleOnFirstData: true` on a mounted browser query (upstream closes the client stream upon first settle); pass top-level `settleOnFirstData: false` only when blocking SSR for all chunks is intentional.

```tsx
// Server loader (inside withSsrQueryClient({ signal: ctx.signal, deadlineMs: 2_000 })):
await queryClient.prefetchQuery(
  serverMetricsUtils.watchStatus.liveOptions({ input: { region: 'eu-west' } }),
);
return dehydrateQueryClient(queryClient);

// Island component (browser client with default ssrStreaming: 'auto'):
const status = useQuery(
  browserMetricsUtils.watchStatus.liveOptions({ input: { region: 'eu-west' } }),
);
```

2. **Drizzle v1 (`RFC 0019` W4) Realtime, Views & Redis-Generation Invalidation (`Q3=A`):**
   Committed PostgreSQL writes in Drizzle v1 drive **server-tier `CacheQuery`** and **client-tier TanStack `QueryClient`** invalidation together through [RFC 0019 §4b](./0019-drizzle-v1-database-architecture.md#L470-L473):

```ts
// Write/read model & WAL invalidation bridge (RFC 0019 §4a–4b & W4 -> @netscript/sdk & RFC 0015):
export const ordersRealtime = defineRealtimeQueries(ordersSpace, {
  acceptedOrders: (db) =>
    db.select({ id: orders.id, tenantId: orders.tenantId, status: orders.status }).from(orders),
});

ordersRealtime.events.acceptedOrders(async (event, lsn) => {
  // Durable monotonic idempotency across reconnect replay (`${event.pk}:${lsn}`)
  const idempotencyKey = `${event.pk}:${lsn}`;
  // W4 advances Redis generations for affected query/view prefixes, calls `singleflight.forget(key)`,
  // schedules debounced REFRESH MATERIALIZED VIEW CONCURRENTLY for affected `pgMaterializedView`s,
  // and calls `CacheQuery.invalidateQueries(ordersQueryUtils.recentOrders.key())` on the server tier.
  await invalidateOrdersReadCache(idempotencyKey, event);
});
```

*(For Durable Streams / TanStack DB reactive collections with multi-client fan-out, offline sync, or local SQL-like joins over PostgreSQL WAL — e.g., `defineCdcStreamProjection` + `bindCdcStreamProxy` from RFC 0019 §4a — keep using `useLiveQuery` from `@netscript/fresh/query` alongside `queryClient.invalidateQueries` / `invalidateServerQueryCache` for TanStack Query read models; see §7 Decision Matrix.)*

### Recipe 4: Custom non-JSON value objects (`@netscript/sdk/query-client/hydration`)

Applications register one package-owned `QueryDataSerializerOptions` config via `defineQueryDataSerializerHandler` — zero `@orpc/*` imports, full contextual inference on `value` (zero `TS18046`, zero `any`) — and share it across `defineServices()`, `createServiceQueryUtils`, `createSsrQueryClient`, and `createNetScriptQueryClient`:

```ts
// (_shared)/query-serializer.ts (zero @orpc/* imports)
import {
  defineQueryDataSerializerHandler,
  type QueryDataSerializerOptions,
} from '@netscript/sdk/query-client/hydration';

export class DecimalAmount {
  constructor(readonly raw: string) {}
}

export const acmeQuerySerializer: QueryDataSerializerOptions = {
  handlers: {
    decimalAmount: defineQueryDataSerializerHandler({
      condition: (value): value is DecimalAmount => value instanceof DecimalAmount,
      serialize: (value) => value.raw,
      deserialize: (wire) => {
        if (typeof wire !== 'string') {
          throw new TypeError('Expected string for DecimalAmount');
        }
        return new DecimalAmount(wire);
      },
      isTerminal: true,
    }),
  },
};
```

## Reference-level explanation

### 1. Baseline inventory & empirical probe verification (**source-inspected** & **measured**)

#### 1.1 Source-inspected repository baseline (`origin/main` `0b400469f`)

Relevant foundations on `origin/main` (`0b400469f`): RFC 0013 S1–S3 (`#2704`, `#2707`, `#2709`), RFC 0012 Stage 1a/1b (`#2705`, `#2711`), RFC 0011 (`#2703`, `#2721` `@netscript/sdk/in-process`), SDK transport hardening (`#2723` `invokeTransportFetch`, `#2724` `partitioned-dedupe-plugin.ts`, `transport-policy.ts`, `dedupe-partition.ts`), [Accepted RFC 0017](./0017-fresh3-unified-web-runtime.md) (Fresh 3 `@netscript/fresh-runtime`, Vite 8, Nitro v3, Preact 11, vendored `devalue`, `AsyncLocalStorage<ServerRenderContext>`), and [Accepted RFC 0019](./0019-drizzle-v1-database-architecture.md) (Drizzle v1, extensions, views, Realtime/CDC, W4 Redis generation + `singleflight` invalidation):

| Surface | Path | Current state (`0b400469f`) |
| --- | --- | --- |
| `@netscript/fresh/query` barrel | `packages/fresh/src/application/query/mod.ts` | **50** exports; `packages/fresh/src/application/query/` has **12/12** immediate children (`cache-invalidation/` included, at F-16 cap). |
| `@netscript/fresh/server` & `/builders` | `packages/fresh/src/runtime/server/mod.ts`, `packages/fresh/src/application/builders/mod.ts` | `@netscript/fresh/server` **20/20** exports (`query-cache-invalidation.ts` exported via `FreshQueryCacheInvalidationOptions`). `definePage` lives on `@netscript/fresh/builders`. |
| Fresh 3 runtime target (`RFC 0017`) | `packages/fresh-runtime/` (`rfcs/0017-fresh3-unified-web-runtime.md`) | Spec accepted (`#2786`): replaces `jsr:@fresh/core@^2.3.3` with Vite 8 + Nitro v3 (`deno-server`/`node-server` `.output/`), Preact 11, vendored `devalue`, `AsyncLocalStorage<ServerRenderContext>`, `Fresh-Partial: true`/`fresh-partial=true`, and `createDefine` on `@netscript/fresh/server`. |
| Browser→server query invalidation | `packages/fresh/src/application/query/cache-invalidation/mod.ts`, `packages/fresh/src/runtime/server/query-cache-invalidation.ts` | `DEFAULT_QUERY_CACHE_INVALIDATION_PATH` (`'/_netscript/query-cache/invalidate'`), `invalidateServerQueryCache`, and `registerQueryCacheInvalidationRoute` delegating to `getCacheProvider().invalidateQueries(queryKey)`. |
| `@netscript/sdk/query-client` & `/cache` | `packages/sdk/src/query-client/mod.ts`, `packages/sdk/src/cache/cache-query.ts` | `/query-client` **39** exports (`7` children in `src/query-client/`, `12/12` in `src/ports/`, `5/12` in `src/internal/`). `CacheQuery.invalidate` (`cache-query.ts:332`) & `invalidateQueries` (`cache-query.ts:364`) execute server cache deletes/prefix deletes. |
| Drizzle v1 invalidation (`RFC 0019`) | `packages/kv/src/singleflight.ts`, `rfcs/0019-drizzle-v1-database-architecture.md:821-855` | Spec accepted (`#2788`): `SingleflightGroup` (`do`, `execute`, `forget`, zero soft TTL/SWR for commit-driven flights), Redis monotonic WAL watermarks + generations, `pgView` (`security_invoker = true`), `pgMaterializedView` (`100 ms` debounce + advisory lock + `REFRESH MATERIALIZED VIEW CONCURRENTLY`). |
| Hydration guards & script | `packages/fresh/src/application/query/hydration.ts`, `hydration-script.tsx` | Bare `dehydrate`/`hydrate` with no `codec` enforcement; `QueryHydrationScript` uses bare `JSON.stringify`; `HydrationBoundary` calls `getIslandQueryClient()` in `useEffect` only. |
| Island client, hooks & `clientKey` | `packages/fresh/src/application/query/{query-client.ts,query-island.tsx,query-types.ts,hooks.ts}`, `packages/sdk/src/query/query-factory.ts:233-237` | Module-global SSR singleton leak (`#1245`); `IslandQueryOptions.queryFn` zero-arg `() => ...`; `useInfiniteQuery` drops `TPageParam`; `clientKey(props)` checks truthiness (`#1245`). |
| SDK `createServiceQueryUtils` & `defineServices()` | `packages/sdk/src/query-client/{create-service-query-utils.ts,query-client-factory.ts}`, `packages/sdk/src/presets/define-services.ts` | `wrapContributionAwareUtils` hardcodes v1 `experimental_*` names; accepts `{ path?: string[] }` / `queryPath?: string[]`; no `hydration` config or `StreamQuerySSRUtilsPlugin`. |
| CLI templates & docs | `packages/cli/src/kernel/assets/resource-slice/(_shared)/resource-loaders.ts.template`, `(_islands)/ResourceIsland.tsx.template`, `docs/site/tutorials/live-dashboard/04-definePage-QueryIsland.md` | Loader emits both `initialData` and unused `dehydratedState`; `ServiceShowcaseLab.tsx:38` & tutorial use render-time `getIslandQueryClient()`. |

#### 1.2 Empirical probe matrix (**measured** on Deno `2.9.8`)

All 16 tests in `.llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/probes/v2-tanstack-query-ssr-probes.ts` map bare `@orpc/*` imports through `.llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/probes/orpc-v2-import-map.json` (`2.0.0-beta.54`) and run via `.llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/probes/run-ga-drift.ts --orpc-version 2.0.0-beta.54` with `--sanitize-ops --sanitize-resources` (`16 passed | 0 failed`, zero peer warnings, zero leaks, zero leftover temp maps).

| Probe | Question tested | Measured result (`2.0.0-beta.54`) |
| --- | --- | --- |
| **P1a–P1b** | Raw `JSON.stringify` (`QueryHydrationScript`) vs island `jsonify` & `createHydrationOptions` round-trip | Confirms raw `JSON.stringify` crashes on `BigInt` and degrades `Date`/`Set`/`Map`/`URL`, and raw `jsonify` strips custom prototypes; encoding via `RPCJsonSerializer` into `{ json, meta }` makes BOTH channels round-trip all built-ins + `DecimalAmount` losslessly. |
| **P1c** | Failing-then-passing canonical `codec: 'orpc-rpc-json-v2'` pre-flight validation vs raw `createHydrationOptions()` | Raw `createHydrationOptions()` corrupts `"hello"` → `undefined` and throws on `null`. Canonical `prepareDehydratedState` **rejects** untagged (`codec: undefined`), `'plain'`, unknown codec, raw untagged `dehydrate()`, corrupted Query 1 custom payload, missing `decimal` handler, AND disabled `date: undefined` built-in handler atomically (`TypeError`, **0** cache mutations), while decoding valid `codec: 'orpc-rpc-json-v2'` payloads across plain strings, `null`, and `{ json: 123 }` cleanly. |
| **P1d–P1f** | Pending `Promise` rejection, Fresh partial HTML/script context SSR (measured on `@fresh/core@2.3.3` baseline), bounded serializer fidelity & outbound SSR sanitization | Pending `Promise`s are refused; Preact `QueryClientContext` propagates through full SSR and `?fresh-partial=true`; `RPCJsonSerializer` preserves exact 8 built-in types (+ configurable `omitUndefinedProperties: false` & custom handlers for `RegExp`/`Uint8Array`/`-0`); `dehydrateQueryClient` scrubs retained failure fields, omits `meta`, forbids mutations on `SsrQueryClient` (`TypeError`), and composes RFC 0010 `#922` raw-input secret/`PrincipalPort` redaction across all 3 outbound channels. |
| **P2a–P2b** | `StreamQuerySSRUtilsPlugin` (`streamedOptions` vs `liveOptions`), `#2298` abort cancellation & Deno `isServer()` trap | `streamedOptions` settles `[]` on connect (`opened=0` on `createRouterClient`; clean HTTP cancel); `liveOptions` awaits chunk #1 and reopens live on mount (`refetchOnMount: 'always'`); `AbortSignal` cancels streams with 0 Deno leaks; explicit `ssrStreaming: 'client'` overrides Deno's hardcoded `environmentManager.isServer() === true`. |
| **P3, P4, P4b** | Input keys & structural sharing (`#2305`), v2 `wrapContributionAwareUtils`, `prefix` shape | Serialized `input` keys hash `BigInt` and distinguish `Date` vs ISO string; structural sharing preserves object/class identity across refetches; v2 partitioning covers all 4 reads (`query`, `streamed`, `live`, `infinite`) + explicit `queryKey` override + top-level `settleOnFirstData` + `prefix` keys. |
| **P5a–P5d** | SSR leak control, `SsrQueryClient` (`publish-fixture/` imported directly), retained-handle/cache/Policy-Proxy closures & `<HydrationBoundary>` script/component-effect mutation dedup | Reproduces singleton leak (`P5a`) vs isolated Preact context (`P5b`); verifies `gcTime: Infinity`, 9 execution methods, `QueryCache`/`MutationCache`/retained `Query`/`Mutation` handles, read-time Proxy (`retry: false`, `retryDelay: 0`, frozen options, `behavior.onFetch` `fetchFn`, `mutationFn` in `onMutate`), pre-cancel deferred `disposePromise`, offline paused-mutation drain, client-observable cleanup vs HTTP server drain (`P5c`); verifies split `useMemo`/`useEffect`, absent `<script>` no-op, 14 malformed `<script>` + non-plain `isPlainRecord` controls, and canonical type-tagged LRU (`cap=64`) mutation dedup including `#private`/`toJSON()`/handler equality (`P5d`). |
| **P6** | Unified `0.1.0` `IslandQueryOptions` + dual overloads | Zero zero-arg `queryFn()` shim; compiles unified `IslandQueryOptions` (4-field `context`), inline typed `queryKey` tuples, and DataTag-branded v2 options (`queryOptions`, `liveOptions`, `streamedOptions`) with **0, 1, 2, and 3 explicit type args**. |

---

### 2. Canonical wire envelope (`orpc-rpc-json-v2`), Fresh 3 interop & outbound SSR security (**derived**, `Q1=A`)

#### 2.1 Strict single-codec envelope & SDK→Fresh config seam

New exports live on dedicated ≤ 20-export subpaths (`@netscript/fresh/query/ssr` and `@netscript/sdk/query-client/hydration`) so `@netscript/fresh/query`, `@netscript/fresh/server`, and `@netscript/sdk/query-client` incur **+0 export growth** (F-5 compliant):

1. **Published SDK→Fresh configuration seam (`@netscript/sdk/query-client/hydration`):**
   Dedicated subpath `packages/sdk/src/query-client/hydration.ts` (**6** exports, **0** standalone `deno doc --lint` diagnostics) backed by package-internal `packages/sdk/src/internal/query-client-hydration-registry.ts` (`WeakMap<object, QueryClientHydrationConfig>` written by `createNetScriptQueryClient`):

   ```ts
   /** Hydration serialization configuration registered on a NetScript QueryClient. */
   export interface QueryClientHydrationConfig {
     /** Canonical oRPC v2 RPCJson serialization flag (always `true` on `0.1.0` NetScript clients). */
     readonly enabled: boolean;
     /** Optional custom named serializer handlers matching `createServiceQueryUtils`. */
     readonly serializer?: QueryDataSerializerOptions;
   }

   /** Read the hydration configuration registered by `createNetScriptQueryClient`, if any. */
   export function getQueryClientHydrationConfig(
     client: object,
   ): QueryClientHydrationConfig | undefined;
   ```

2. **Canonical `0.1.0` codec & options (`@netscript/fresh/query/ssr` + inline structural signatures on `@netscript/fresh/query`):**
   With legacy `'json-v1'` / `'plain'` removed (`Q1=A`), `DehydratedState` carries canonical `codec: 'orpc-rpc-json-v2'`. Every valid serialized query `state.data` wraps pure JSON `{ json, meta? }`, which transfers identically across **Fresh 3 (`RFC 0017`) vendored `devalue` island props** AND **`<QueryHydrationScript>` JSON**, guaranteeing parity across SSR full-document responses, Fresh 3 partial responses (`Fresh-Partial: true` / `fresh-partial=true`), and Nitro `.output/` portable server builds:

   ```ts
   /** Wire encoding discriminator for `DehydratedState` payloads (`@netscript/fresh/query/ssr`). */
   export type DehydratedStateCodec = 'orpc-rpc-json-v2';

   /** State produced by server-side query dehydration (`@netscript/fresh/query`). */
   export interface DehydratedState {
     /** Serialized mutation cache entries. */
     readonly mutations: readonly unknown[];
     /** Serialized query cache entries. */
     readonly queries: readonly unknown[];
     /** Canonical `0.1.0` oRPC v2 RPCJson wire codec (`'orpc-rpc-json-v2'`). */
     readonly codec: 'orpc-rpc-json-v2';
   }

   /** Options accepted by `dehydrateQueryClient` (`@netscript/fresh/query/ssr`). */
   export interface DehydrateQueryClientOptions {
     /** Custom JSON serializer handlers structurally identical to `QueryDataSerializerOptions`. */
     readonly serializer?: {
       /** Named handlers extending, overriding, or disabling built-in oRPC handlers. */
       readonly handlers?: Readonly<
         Record<
           string,
           {
             /** Runtime predicate identifying values handled by this serializer. */
             condition(value: unknown): boolean;
             /** Encode a matched value into JSON-compatible data. */
             serialize(value: never): unknown;
             /** Validate wire data and reconstruct the original value. */
             deserialize(serialized: unknown): unknown;
             /** Skip recursive traversal of serialized output when `true`. */
             readonly isTerminal?: boolean;
           } | undefined
         >
       >;
       /** Omit object properties whose value is `undefined`. Default: `true`. */
       readonly omitUndefinedProperties?: boolean;
     };
     /** Include `query.meta` entries in dehydrated output. Default: `false` (SSR-safe). */
     readonly includeMeta?: boolean;
     /**
      * Include paused mutations for non-SSR `QueryClient`s (`true` default for offline persistence).
      * Strictly forbidden on `SsrQueryClient` (`true` throws `TypeError`).
      */
     readonly includeMutations?: boolean;
   }

   /** Options accepted by `hydrateFromDehydrated` (`@netscript/fresh/query/ssr`). */
   export interface HydrateFromDehydratedOptions {
     /** Custom JSON serializer handlers matching the server `dehydrateQueryClient` call. */
     readonly serializer?: DehydrateQueryClientOptions['serializer'];
   }
   ```

#### 2.2 Pre-flight fail-closed `prepareDehydratedState` & bounded type fidelity

1. **`dehydrateQueryClient(queryClient, options?)`:**
   - Disposed `SsrQueryClient` → throws `DOMException(..., 'AbortError')`.
   - `SsrQueryClient` with `includeMutations: true` → throws `TypeError`.
   - Serializer resolution: `options?.serializer ?? getQueryClientHydrationConfig(unwrappedClient)?.serializer ?? defaultSerializer`. Always serializes via internal `RPCJsonSerializer` and stamps `codec: 'orpc-rpc-json-v2'`.
2. **Pre-flight fail-closed atomic decoding (`prepareDehydratedState`, Probe P1c):**
   - Rejects non-plain envelopes (`!isPlainRecord(state)`), missing `codec` (`undefined`, `'json-v1'`, `'plain'`), or unknown `codec` with **`TypeError`**, committing **0** mutations/queries.
   - Runs `normalizeDehydratedState(state)` over all entries up front.
   - Resolves `activeHandlerKeys` (8 oRPC built-ins adjusted by `handlers` overrides/removals), verifies every query's `{ json, meta? }` shape and checks EVERY `meta[k][0]` tag against `activeHandlerKeys` (throwing `TypeError('Missing or disabled query data serializer handler "..."')` immediately if missing or disabled — preventing raw wire-string leakage!).
   - Decodes all queries before calling `hydrate(qc, prepared, { defaultOptions: { deserializeData: (d) => d } })` (zero partial cache mutation if any query fails `deserialize()`).
   - **Unsupported raw mixing:** Raw TanStack `dehydrate(qc)` omits `codec: 'orpc-rpc-json-v2'` and is rejected fail-closed by `hydrateFromDehydrated()` / `<HydrationBoundary>`; NetScript callers pair `dehydrateQueryClient()` with `hydrateFromDehydrated()` / `<HydrationBoundary>` consistently.
3. **Bounded type fidelity & Fresh 3 boundary:**
   - Built-in lossless over both Fresh 3 `devalue` island props and `<QueryHydrationScript>` JSON: JSON primitives/arrays/objects plus oRPC v2's 8 built-ins (`Date`, `BigInt`, `Set`, `Map`, `URL`, `NaN`, `Infinity`/`-Infinity`, `undefined`); `{ k: undefined }` own properties preserved when `omitUndefinedProperties: false`; `RegExp`, `Uint8Array`, `-0`, and domain classes via custom named `handlers`. Pending `Promise`s are refused (`status === 'success'` only; live/streamed queries settle on SSR via `StreamQuerySSRUtilsPlugin`).

#### 2.3 Outbound SSR sanitization, RFC 0010 redaction & scoped CSP

1. **Sanitization in `dehydrateQueryClient`:** Filters `status === 'success'` only; scrubs retained `error`, `fetchFailureReason`, `fetchFailureCount`, `errorUpdateCount`, `errorUpdatedAt`; omits `query.meta` by default (`includeMeta: false`); strictly forbids mutations on `SsrQueryClient` (`TypeError` on `includeMutations: true`, always emitting `mutations: []`) while defaulting `includeMutations: true` on non-SSR `QueryClient`s.
2. **Procedure hygiene & RFC 0010 (`#922`) raw-input redaction:** Never place secrets in `queryKey`/`queryHash` or prefetch `direct-only` / `access.audience === 'internal'` procedures into HTML-bound SSR caches. Whenever loaders project sensitive/plugin config into an SSR `QueryClient`, run `@netscript/fresh/plugins` redaction and `assertNoUnredactedSecrets` (prerequisite RFC 0010 / `#931`) before storing; S4's `query-ssr-redaction_test.tsx` starts from raw unredacted secrets & `PrincipalPort` across full SSR HTML, Fresh 3 partial responses (`Fresh-Partial: true` / `fresh-partial=true`), and `<QueryHydrationScript>`.
3. **Scoped escaping & CSP:** `<QueryHydrationScript>` renders non-executable `<script type="application/json" data-netscript-query-state="true">` escaping `<`, `>`, `\u2028`, `\u2029` (no `unsafe-inline` required for the JSON data tag; executable island boot scripts remain governed by Fresh 3's CSP configuration).

---

### 3. Per-request SSR `QueryClient` lifecycle, Fresh 3 context propagation & `<HydrationBoundary>` (**derived**, `Q2=A`)

#### 3.1 `createSsrQueryClient` & `withSsrQueryClient` (`@netscript/fresh/query/ssr`)

Placed under `packages/fresh/src/application/query-ssr/` (pure re-export manifest `mod.ts` with **8** exports ≤ 20; implementation split across `ssr-query-client.ts`, `query-guards.ts`, `mutation-guards.ts`, `hydration-codec.ts`, `_internal.ts` — 6 children ≤ 12 F-16 cap; each file ≤ 500 LOC F-1 cap):

```ts
import type { QueryClient } from '@tanstack/query-core';

/** Package-owned alias for the underlying TanStack QueryClient passed to `queryFn` context. */
export type SsrQueryFnClient = QueryClient;

/** Options for creating a request-scoped SSR QueryClient (`@netscript/fresh/query/ssr`). */
export interface SsrQueryClientOptions {
  /** Request abort signal (`ctx.signal` from `definePage` or request handler). */
  readonly signal?: AbortSignal;
  /** Positive finite timeout in milliseconds (`<= 0`, `NaN`, or `Infinity` throw `RangeError`). */
  readonly deadlineMs?: number;
  /** Freshness window applied to prefetched entries (default: `DEFAULT_STALE_TIME`, 30 000 ms). */
  readonly staleTime?: number;
  /** Cache retention during request (default: `Number.POSITIVE_INFINITY`, cleared on `dispose()`). */
  readonly gcTime?: number;
  /** Optional custom JSON serializer handlers matching `createServiceQueryUtils`. */
  readonly serializer?: DehydrateQueryClientOptions['serializer'];
}

/**
 * Request-scoped SSR QueryClient handle with explicit abort and disposal lifecycle.
 * Uses `Pick<SsrQueryFnClient, ...>` so `.bind(qc)` and typed arrow-forwarding compile with
 * zero casts while rejecting incompatible `queryFn` callbacks at compile time.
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
    /** Idempotently abort in-flight work, await cooperative cleanup, clear caches, release timers. */
    dispose(): Promise<void>;
    /** Explicit Resource Management hook (`await using qc = createSsrQueryClient(...)`). */
    [Symbol.asyncDispose](): Promise<void>;
  };

/** Create a request-scoped SSR `QueryClient` bound to an optional abort `signal` and `deadlineMs`. */
export function createSsrQueryClient(options?: SsrQueryClientOptions): SsrQueryClient;
/** Run an SSR loader callback with an isolated `SsrQueryClient` that is automatically disposed on exit. */
export function withSsrQueryClient<TResult>(
  run: (queryClient: SsrQueryClient) => Promise<TResult>,
): Promise<TResult>;
/** Run an SSR loader callback with configured `SsrQueryClientOptions` and guaranteed disposal on exit. */
export function withSsrQueryClient<TResult>(
  options: SsrQueryClientOptions,
  run: (queryClient: SsrQueryClient) => Promise<TResult>,
): Promise<TResult>;
```

**Verified sound runtime guarantees (Probe P5c & `probes/publish-fixture/`):**
1. **Explicit delegation adapter (no `Object.assign` bypass):** Both `.bind(qc)` and typed arrow-forwarding compile with zero casts (`probes/ssr-query-client-contract-check.ts`); rejects all 6 negative callback controls including `QueryClient & { nonexistentCapability(): number }`.
2. **`gcTime: Number.POSITIVE_INFINITY` + zero retries:** Every query option source reads `retry: false` and `retryDelay: 0` through a mutable-copy read-time Proxy (`query.options`), guaranteeing no timer can outlive `dispose()` even when `behavior.onFetch` or cache subscribers mutate options, and accepting frozen option objects cleanly.
3. **Uniform closed-lifecycle boundary & exact closure rejection contract:** Guards all 9 execution methods, `defaultQueryOptions`, `defaultMutationOptions`, `invalidateQueries`/`resetQueries`/`setQueryData`/`setQueriesData`/`resumePausedMutations`/`mount`/`set*Defaults`, `QueryCache.{build,add,notify,onFocus,onOnline}` (`config` frozen), `MutationCache.{build,add,canRun,runNext,resumePausedMutations}` (`config` frozen), retained `Query.{fetch,setData,setState,setOptions,invalidate,reset,addObserver,removeObserver,cancel,onFocus,onOnline}` (single-use pre-`origSetState` `pendingCancelRevertQuery` cleared around subscriber `notify`, translating closure `CancelledError` → `ssr.signal.reason`), retained `Mutation.{execute,continue,setOptions,addObserver}` (strict `networkMode: 'always'`, `retry: false|0`, `retryDelay: 0` with `TypeError` on violation, read-time wrapped `mutationFn`, closure-suppressed option lifecycle callbacks, non-stalling `drainPausedMutations()`), and behavior-installed `fetchFn`. Sync and microtask abort checks prevent queued `fetchQuery()` + immediate `dispose()` from invoking `queryFn`. On closure: `withSsrQueryClient` and in-flight `fetchQuery` reject with `ssr.signal.reason` (deadline `TimeoutError` or parent signal reason); calls made after closure reject with `disposed ? DOMException(..., 'AbortError') : ssr.signal.reason`; a cancelled refetch of a query with prior cached data resolves with that prior data; observers follow TanStack's native closure semantics (a cancelled query reverts to `pending`/`idle` with `error: null` when no prior data exists, an already-running mutation settles with its own outcome without running option-level callbacks, and a queued unstarted mutation rejects with the closure reason).
4. **Reentrant `dispose()` & cleanup ownership:** Caches deferred `disposePromise` BEFORE `dispatchAbort()` / `cancelQueries()`; awaits client-observable cooperative cleanup (local `queryFn`s, client streams, in-process `createRouterClient` `async finally`) while explicitly scoping detached HTTP server-side `async finally` to the server lifecycle + `#2714` `SignalSyncHandlerPlugin`. Experimental TanStack `persister` is unsupported on `SsrQueryClient`.

#### 3.2 `definePage().withResource(...)` ergonomics & unconditional-hook Preact context (`Q2=A`)

- **`Q2=A` locked ergonomics:** Loaders compose `withSsrQueryClient({ signal: ctx.signal, deadlineMs })` explicitly inside `definePage().withResource(...)` — **no `.withSsrQueryClient()` sugar method** is added to `definePage()` (`@netscript/fresh/builders` keeps zero dependency on `@tanstack/query-core` or `@netscript/fresh/query/ssr`).
- **Fresh 3 isolation (`RFC 0017`):** Fresh 3 runs each render inside `AsyncLocalStorage<ServerRenderContext>` (`packages/fresh-runtime/src/server/render-hooks.ts`), so enclosing SSR trees pass Preact `QueryClientContext` reliably into islands during SSR without module-global state; `<QueryIsland>` and `<HydrationBoundary>` resolve `explicitClient ?? inheritedContext ?? createEphemeralSsrQueryClient()` (SSR) or `getIslandQueryClient()` (browser) using unconditional Preact hooks (`useContext`, `useRef`). Here `createEphemeralSsrQueryClient()` is an unexported internal helper inside existing `packages/fresh/src/application/query/query-client.ts` (zero new files added to `query/`, keeping folder cardinality at `12/12` F-16), creating an isolated single-render `QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })` when a bare SSR island renders outside `<QueryIsland>`/`QueryClientContext`.

#### 3.3 Split render/effect `<HydrationBoundary>` & canonical mutation dedup

- Hydrates `newQueries` synchronously in `useMemo` (`state` prop on SSR + browser; present `<QueryHydrationScript id>` text read and memoized on `rawScriptText` during browser render); defers `existingQueries` + `mutations` to `useEffect`.
- Fails closed atomically (`TypeError`, `[0, 0]` caches) on absent codec, unknown codec, invalid JSON (`SyntaxError` wrapped with `{ cause }`), non-plain envelopes (`!isPlainRecord(state)`), or malformed entries; treats absent `<script>` DOM elements (`null`) as a no-op.
- Deduplicates `mutations` (O(1) skip when `mutations.length === 0`) via module-scoped bounded LRU `WeakMap<IslandQueryClient, Set<string>>` (`cap = 64`) keyed by type-tagged canonical value serialization (`canonicalMutationsFingerprint`: distinct tags for primitives, `1n` vs `"1n"`, 11 built-ins, sorted plain objects omitting `undefined` own properties, registered `QueryDataSerializerHandler` → `toJSON()` → public enumerable properties → opaque `#private` per-instance `WeakMap` fallback + cycle guard).

#### 3.4 Fail-closed `getIslandQueryClient()` SSR guard (`#1245`)

`getIslandQueryClient()` (`packages/fresh/src/application/query/query-client.ts`) throws immediately whenever `isServerRuntime()` (`typeof document === 'undefined'`) is `true` (zero F-14 `console.*` debt, honoring its existing `@throws` JSDoc). All first-party callers & docs (`ServiceShowcaseLab.tsx`, `tutorial-examples_type.tsx`, `04-definePage-QueryIsland.md`, `query-bridge.md`, `query.md`) migrate off direct server `getIslandQueryClient()`.

---

### 4. `@netscript/sdk` v2 Query Utils, Serializer Subpath & Cache Invalidation (`Q1=A`, `Q3=A`)

#### 4.1 Zero `@orpc/*` public re-exports (`@netscript/sdk/query-client/hydration`)

All 6 hydration/serializer exports live cleanly on `packages/sdk/src/query-client/hydration.ts` (**0** standalone `deno doc --lint` diagnostics; `+0` growth on `39/39` `@netscript/sdk/query-client`; `12/12` on `src/ports/`):

```ts
/** Named serializer handler for custom non-JSON domain values (`@netscript/sdk/query-client/hydration`). */
export interface QueryDataSerializerHandler {
  /** Runtime predicate identifying values handled by this serializer. */
  condition(value: unknown): boolean;
  /** Encode a matched value into JSON-compatible wire data. */
  serialize(value: never): unknown;
  /** Reconstruct the domain value from serialized JSON wire data. */
  deserialize(serialized: unknown): unknown;
  /** Skip recursive traversal of serialized output when `true`. */
  readonly isTerminal?: boolean;
}

/**
 * Define a type-safe custom serializer handler without exposing upstream `@orpc/*` types.
 * Contextual parameter inference eliminates manual `as` casts or `unknown` narrowing in user code.
 */
export function defineQueryDataSerializerHandler<TValue, TSerialized = unknown>(handler: {
  /** Type-guard predicate narrowing values accepted by `serialize`. */
  condition(value: unknown): value is TValue;
  /** Encode a narrowed value into JSON-compatible data. */
  serialize(value: TValue): TSerialized;
  /** Validate and reconstruct the domain value on hydration. */
  deserialize(serialized: unknown): TValue;
  /** Skip recursive traversal of serialized output when `true`. */
  readonly isTerminal?: boolean;
}): QueryDataSerializerHandler;

/** Serializer options shared across server `createSsrQueryClient`/`createServiceQueryUtils` and browser `QueryClient`s. */
export interface QueryDataSerializerOptions {
  /** Named handlers extending, overriding, or disabling built-in oRPC handlers (`undefined` disables a built-in). */
  readonly handlers?: Readonly<Record<string, QueryDataSerializerHandler | undefined>>;
  /** Omit plain-object own properties whose value is `undefined`. Default: `true`. */
  readonly omitUndefinedProperties?: boolean;
}

/** StreamQuerySSRUtilsPlugin runtime mode (`@netscript/sdk/query-client/hydration`). */
export type SsrStreamingMode = 'auto' | 'server' | 'client' | false;

/** Hydration serialization configuration registered on a NetScript `QueryClient`. */
export interface QueryClientHydrationConfig {
  /** Canonical oRPC v2 RPCJson serialization flag (always `true` on `0.1.0` NetScript clients). */
  readonly enabled: boolean;
  /** Optional custom named serializer handlers matching `createServiceQueryUtils`. */
  readonly serializer?: QueryDataSerializerOptions;
}

/** Read the hydration configuration registered by `createNetScriptQueryClient`, if any. */
export function getQueryClientHydrationConfig(client: object): QueryClientHydrationConfig | undefined;
```

#### 4.2 Clean `0.1.0` `CreateServiceQueryUtilsOptions`, `DefineServiceConfig` & `ServiceOperationKey` (`Q1=A`)

With all v1 shims (`path`, `queryPath`, `experimental_*`, `queryFnOptions`, `refetchMode: 'replace'`) dropped cleanly:

```ts
/** Configuration accepted by `createServiceQueryUtils` (`@netscript/sdk/query-client`). */
export interface CreateServiceQueryUtilsOptions {
  /** Single string prefix prepended as element 0 of every generated query key. */
  prefix?: string;
  /** Automatic `StreamQuerySSRUtilsPlugin` mode (`'auto' | 'server' | 'client' | false`). Default `'auto'`. */
  ssrStreaming?: 'auto' | 'server' | 'client' | false;
  /** Named serializer handlers structurally identical to `QueryDataSerializerOptions` (`#2305`). */
  serializer?: {
    /** Named handlers extending, overriding, or disabling built-in oRPC handlers. */
    readonly handlers?: Readonly<
      Record<
        string,
        {
          /** Runtime predicate identifying values handled by this serializer. */
          condition(value: unknown): boolean;
          /** Encode a matched value into JSON-compatible wire data. */
          serialize(value: never): unknown;
          /** Reconstruct the domain value from serialized JSON wire data. */
          deserialize(serialized: unknown): unknown;
          /** Skip recursive traversal of serialized output when `true`. */
          readonly isTerminal?: boolean;
        } | undefined
      >
    >;
    /** Omit plain-object own properties whose value is `undefined`. Default: `true`. */
    readonly omitUndefinedProperties?: boolean;
  };
}
```

- **`ssrStreaming` → `@orpc/tanstack-query@2.0.0-beta.54` `StreamQuerySSRUtilsPlugin({ isServer })` mapping:** `@orpc/tanstack-query`'s `StreamQuerySSRUtilsPluginOptions` accepts `{ isServer?: boolean }`. `createServiceQueryUtils` maps `'auto'` → `new StreamQuerySSRUtilsPlugin()` (default `isServer` detection), `'server'` → `new StreamQuerySSRUtilsPlugin({ isServer: true })`, `'client'` → `new StreamQuerySSRUtilsPlugin({ isServer: false })`, and `false` → omits `StreamQuerySSRUtilsPlugin` completely.

- `DefineServiceConfig` (`packages/sdk/src/presets/define-services.ts`) replaces `queryPath` with `queryPrefix?: string` and forwards `querySerializer` + `ssrStreaming`. Inline structural declarations on existing barrels add **0 new declaration-level diagnostic identities** under standalone `deno doc --lint`.
- `createRouterUtils(client, { prefix, serializer, plugins })` powers v2 utilities; `settleOnFirstData?: boolean` sits at the **top level** of `ServiceProcedureStreamedOptions` and `ServiceProcedureLiveOptions`; `wrapContributionAwareUtils` partitions all 4 read methods (`query`, `streamed`, `live`, `infinite`) + explicit `queryKey` overrides + `TANSTACK_QUERY_OPERATION_CONTEXT_SYMBOL.key`.
- `createNetScriptQueryClient` widens `retry?: number | boolean` and accepts `hydration?: QueryDataSerializerOptions` (always registering canonical `'orpc-rpc-json-v2'` config in `packages/sdk/src/internal/query-client-hydration-registry.ts`).
- `clientKey(props)` (`packages/sdk/src/query/query-factory.ts:233-237`, `#1245`) changes `props ? ...` to `props !== undefined ? [resource, action, { input: props }] as const : [resource, action] as const`, while preserving explicit zero-arg prefix semantics (`toClientKeyPrefix`).

#### 4.3 Drizzle v1 (`RFC 0019` §4a–4b & W4) + Fresh 3 + SDK Cache Invalidation Lifecycle (`Q3=A`)

RFC 0019's W4 invalidation contract (`rfcs/0019-drizzle-v1-database-architecture.md:821-855`) integrates directly with `@netscript/sdk/cache`, `@netscript/sdk/query-client`, and `@netscript/fresh/query`:

1. **Composition-time prefix & view registration:** Spaces register source Drizzle tables, dependent typed views (`pgView` with PG 15+ `security_invoker = true` and `pgMaterializedView`), and typed SDK query-key prefixes (`queryUtils.<service>.<proc>.key()` / `toClientKeyPrefix(...)`) scoped by `(physicalTarget, space, queryOrView, tenant | public, normalizedArgs)`.
2. **Authoritative WAL commit invalidation (`defineRealtimeQueries` & `defineCdcStreamProjection`):**
   - Committed mutations advance affected Redis generations atomically using a durable monotonic WAL watermark (ignoring out-of-order older watermarks and leaving unrelated query prefixes intact).
   - Server listeners invoke `singleflight.forget(key)` (`packages/kv/src/singleflight.ts:161-163,261-268`, zero soft TTL / zero SWR for commit-driven flights) and delegate server cache purges through `CacheQuery.invalidate` / `CacheQuery.invalidateQueries` (`packages/sdk/src/cache/cache-query.ts:332,364`), which Fresh 3 routes can also trigger from browser mutations via `invalidateServerQueryCache` (`DEFAULT_QUERY_CACHE_INVALIDATION_PATH` `'/_netscript/query-cache/invalidate'` in `packages/fresh/src/application/query/cache-invalidation/mod.ts`).
   - Every server read resolves its authoritative Redis generation before lookup and rechecks before returning or caching (discarding superseded loads inside the caller's deadline; falling back to live authorized Drizzle queries when Redis is unavailable while queueing durable retries).
3. **`pgMaterializedView` debounced refresh barrier:** Dirty commits mark affected materialized views and advance pending watermarks, triggering a single debounced `REFRESH MATERIALIZED VIEW CONCURRENTLY` (`100 ms` from first dirty event) under a separate `SingleflightGroup.do` + target advisory lock before advancing the published generation (`dirty` views serve authorized live RLS queries or wait within deadline).
4. **Live push to `@netscript/fresh` islands:** Committed WAL deltas broadcast through RFC 0015 `liveOptions()` streams or RFC 0009 `bindCdcStreamProxy` trigger targeted client `queryClient.invalidateQueries({ queryKey })` / `setQueryData(...)` so browser islands converge alongside the server cache without stale SWR re-poisoning.

---

### 5. Unified `0.1.0` `IslandQueryOptions` & dual-overloaded hooks (`Q1=A`)

In `0.1.0` (`+0` exports on `@netscript/fresh/query`, `0` standalone `deno doc --lint` diagnostics), unify `IslandQueryOptions.queryFn` onto the inline 4-field context parameter (`client`, `queryKey: never`, `signal`, `meta`) — dropping the legacy zero-arg `() => ...` shim — while keeping the dual hook overloads on `useIslandQuery`, `useIslandSuspenseQuery`, `useQuery`, and `useSuspenseQuery` so BOTH inline tuple callbacks (`queryKey: ['orders', id] as const`) AND 0–3 explicit type-argument calls (`useQuery<Order>(v2Options)`) compile without casts (verified in Probe P6). Repair `useInfiniteQuery` and `useSuspenseInfiniteQuery` (`hooks.ts:228,239`) to return `IslandInfiniteQueryResult<TData, TError, TPageParam>`.

---

### 6. Integration with RFCs 0010, 0011, 0012, 0013, 0017, 0019 & `#2618` / `#2714`–`#2717`

- **RFC 0011 (`@netscript/sdk/in-process`, `#2721`) & RFC 0012 (`createRouterClientTransport`):** Server `.withResource()` loaders construct server clients using `createInProcessTransport` or `createRouterClientTransport(startedService)` matching browser `prefix`, `serializer`, and RFC 0001 partition tuples identically.
- **RFC 0013 S3 (`#2709`) & `#2723`/`#2724` SDK transport invariants:** S1 (`0.1.0`) MUST preserve `redirect: 'error'`, receiver-safe `invokeTransportFetch` (`#2723`), RFC 0001 partition-keyed GET deduplication with idle-bucket eviction & fail-closed isolation (`#2724`), `no-store`/signal bypass, and resolved `cache`/`signal` forwarding, passing existing SDK integration tests.
- **Fresh 3 (`RFC 0017`) & `#2618`:** Server-only loader modules (`(_server)/`) remain excluded from Vite 8 / Rolldown browser island bundles; direct browser-entry graph tests verify `@netscript/sdk/query-client`, `@netscript/sdk/query-client/hydration`, `@netscript/fresh/query`, and `@netscript/fresh/query/ssr` contain zero `node:*`, `@netscript/kv`, or `@netscript/logger` edges.
- **RFC 0010 (`#922` `@netscript/fresh/plugins`) & `#2714`/`#2715`/`#2717`:** S4 tests raw-input redaction via `@netscript/fresh/plugins`, request aborts compose with `#2714` `SignalSyncHandlerPlugin`, `#2715` `CookieJarLinkPlugin` stays request-scoped, and `#2717` `BatchLinkPlugin` batches `Promise.all` unary SSR prefetches cleanly.

---

### 7. Canonical decision matrix (**derived**)

| Scenario | Recommended pattern | Server cost / HTML | Client behavior |
| --- | --- | --- | --- |
| **Single query, one island** | `initialData` + `initialDataUpdatedAt` in `.withResource()` | Zero SSR `QueryClient` | Fresh for `staleTime`, then client refetch |
| **Multi-query, shared islands, infinite, custom value classes** | `withSsrQueryClient` + `dehydrateQueryClient` + `<QueryIsland><HydrationBoundary>` | Single `orpc-rpc-json-v2` payload | Sync first paint (SSR + hydrate), canonical dedup |
| **SSR live telemetry / latest state** | `liveOptions` + `StreamQuerySSRUtilsPlugin` (`ssrStreaming: 'auto'`) | Awaits chunk #1 on SSR | Instant paint + `refetchOnMount: 'always'` stream |
| **Append-only AI / log stream** | `streamedOptions` (`settleOnFirstData: true` applied by `StreamQuerySSRUtilsPlugin` when `isServer: true`; never set on browser calls) | `[]` on SSR (0 chunks) | Opens stream on mount |
| **WAL reactive collections, durable replay, views** | Drizzle v1 (`RFC 0019` `defineCdcStreamProjection`) + `useLiveQuery` / W4 invalidation | WAL snapshot / Redis generation | Live delta invalidation of SDK/Query caches |

> **Prohibited anti-pattern (double payload):** Never return both `initialData` and `dehydratedState` for the same query. S4 cleans `packages/cli/src/kernel/assets/resource-slice/(_shared)/resource-loaders.ts.template` (`initialData` + `cachedAt` only) together with `embedded.generated.ts` and the 4 CLI resource-slice golden tests.

---

### 8. Doctrine, JSR & Fitness Gate compliance

- **F-1 (≤ 500 LOC):** `query-ssr/{mod.ts,ssr-query-client.ts,query-guards.ts,mutation-guards.ts,hydration-codec.ts,_internal.ts}` all ≤ 450 LOC (complete 8-export S2 fixture verified on `probes/publish-fixture/` with `0` F-1 findings; max 446 LOC in `ssr-query-client.ts`); S1 `sdk/query-client/hydration.ts` + `sdk/internal/query-client-hydration-registry.ts` stay ≤ 450 LOC.
- **F-5 (≤ 20 exports):** Zero growth (`+0`) on `@netscript/fresh/server` (20), `@netscript/fresh/query` (50), and `@netscript/sdk/query-client` (39). New subpaths stay well under 20 (`@netscript/fresh/query/ssr` = `8` on pure re-export `mod.ts`; `@netscript/sdk/query-client/hydration` = `6`). Zero `any`; zero `@orpc/*` public re-exports (F-15).
- **F-6 / F-7 (`deno publish --dry-run` + `check-doc-lint-identities.ts`):** Every slice asserts `0` standalone `deno doc --lint` diagnostics on new subpaths and `0` newly introduced multiset `(entrypoint, code, file, enclosing, declaration, message)` identities across existing barrels respecting `fresh-doc-baseline-2036` and `db-doc-baseline-2039`.
- **F-14 & F-16:** Zero `console.*` in `packages/` (`getIslandQueryClient()` throws on SSR); all folder counts stay `≤ 12` (`application/` `7 → 8`, `query/` `12/12`, `sdk/query-client/` `7 → 8`, `sdk/internal/` `5 → 6`, `sdk/ports/` `12/12`).

---

### 9. Clean single-phase `0.1.0` slice decomposition (**derived**, `Q1=A`)

> **Coordinated `0.1.0` release gate:** All slices (`S1`–`S4`) land on `chore/orpc-v2-shadow` / preview integration branches alongside **oRPC v2 GA + Drizzle v1 (`RFC 0019`) + Fresh 3 (`RFC 0017`)** with zero backward-compatibility layer, verified by `probes/run-ga-drift.ts --orpc-version <target>` (16/16 strict-sanitizer probes + publish fixture + `check-doc-lint-identities.ts --self-test` + `ssr-query-client-contract-check.ts`). Note `#1245` (`getIslandQueryClient()` SSR throw + `clientKey` fix) is satisfied natively here in `S1`/`S3` and may also be cherry-picked standalone earlier if needed.

| Slice | Target / Scope | Prerequisites | Key files touched (existing + `(new)`) | Proving gates |
| --- | --- | --- | --- | --- |
| **S1** (`23` files) | `@netscript/sdk` v2 query-utils, `@netscript/sdk/query-client/hydration` subpath, Drizzle v1 W4 key parity & `#1245` `clientKey` fix | `RFC 0013` Phase 1 shadow + `RFC 0015` acceptance | **Modify:** `packages/sdk/deno.json`, `README.md`, `CHANGELOG.md`, `docs/site/reference/sdk/index.md`, `src/ports/service-query-utils.ts`, `src/query-client/{create-service-query-utils.ts,query-client-factory.ts}`, `src/presets/define-services.ts`, `src/query/query-factory.ts`, `tests/query/query-factory_test.ts`, `tests/client-contribution-cache-query_test.ts`, `tests/type-fixtures/{service-query-utils-contract_type.ts,service-query-utils-factory_type.ts}`, `packages/cli/src/kernel/domain/dependency-closures/netscript-web-runtime-closure.ts` + 4 committed carriers (`agent-docs.generated.ts`, `agent-docs-prose.generated.ts`, `export-surface-corpus.generated.ts`, `publish-assets.generated.ts`). **Create `(new)`:** `packages/sdk/src/internal/query-client-hydration-registry.ts`, `packages/sdk/src/query-client/hydration.ts`, `packages/sdk/tests/query-client/{service-query-utils-v2_test.ts,query-client-browser-import_test.ts}`, `packages/sdk/tests/type-fixtures/query-serializer-consumer_type.ts`. | `run-ga-drift.ts`, scoped SDK check/test/lint/fmt + root `deno task check` (covering updated type fixtures), `#2723`/`#2724` transport parity tests (`fetch-rpc-unbound-receiver_test.ts`, `get-dedupe-partition-parity_test.ts`, `transport-policy_test.ts`, `client-contribution-private-surface_test.ts`), `readme-doctest_test.ts`, `deno task docs:exports-drift`, `check-doc-lint-identities.ts --standalone-zero ./src/query-client/hydration.ts`, CLI closure + all 5 `.github/workflows/generated-carriers.yml` checks (`check:agent-docs-prose`, `check:mcp-export-corpus`, `check:assets-barrel`, `check:publish-assets`, `check:aspire-version-parity`) + `quality:cli`, `e2e:cli run scaffold.runtime --cleanup --format pretty`, `quality:scan`, `arch:check`, `publish:dry-run`. |
| **S2** (`18` files) | `@netscript/fresh/query/ssr` subpath (8 exports, `mod.ts` pure re-export manifest + `hydration-codec.ts` + full `SsrQueryClient` lifecycle guards) | **S1** + **RFC 0017 (`@netscript/fresh-runtime`)** | **Modify:** `packages/fresh/deno.json`, `README.md`, `docs/site/reference/fresh/index.md`, `netscript-web-runtime-closure.ts` + 4 committed carriers, `docs/site/web-layer/query.md`. **Create `(new)`:** `packages/fresh/CHANGELOG.md`, `packages/fresh/src/application/query-ssr/{mod.ts,ssr-query-client.ts,query-guards.ts,mutation-guards.ts,hydration-codec.ts,_internal.ts}`, `packages/fresh/tests/query-ssr-lifecycle_test.tsx`, `packages/fresh/tests/query-browser-import_test.ts`. | `run-ga-drift.ts`, scoped Fresh gates, `deno task docs:exports-drift`, `check-doctrine.ts` (0 F-1), `check-doc-lint-identities.ts --standalone-zero ./src/application/query-ssr/mod.ts`, CLI closure & all 5 `.github/workflows/generated-carriers.yml` gates, `e2e:cli run scaffold.runtime --cleanup --format pretty`, `quality:scan`, `arch:check`, `publish:dry-run`. |
| **S3** (`21` files) | `@netscript/fresh/query` canonical `'orpc-rpc-json-v2'` atomic codec hydration, fail-closed `getIslandQueryClient()` (`#1245`), split `<HydrationBoundary>`, unified `IslandQueryOptions` & docs | **S2** | **Modify:** `packages/fresh/deno.json`, `CHANGELOG.md`, `packages/fresh/src/application/query/{query-client.ts,query-island.tsx,hydration-script.tsx,hydration.ts,query-types.ts,hooks.ts,hydration-script.test.tsx}`, `tests/fixtures/route-binding-browser/routes/examples/(_islands)/ServiceShowcaseLab.tsx`, `tests/type-fixtures/tutorial-examples_type.tsx`, 4 committed carriers, `docs/site/tutorials/live-dashboard/04-definePage-QueryIsland.md`, `docs/site/web-layer/query-bridge.md`. **Create `(new)`:** `packages/fresh/tests/query-hydration-codec_test.tsx`, `query-hydration-boundary_browser.ts`, `type-fixtures/{query-hooks-compat_type.tsx,ssr-query-recipes_type.tsx}`. | `run-ga-drift.ts`, Fresh SSR + Fresh 3 (`renderToReadableStream` / `devalue` / partials) browser & codec tests (including missing/disabled handler, untagged `codec` fail-closed `TypeError`, 14 malformed script checks, canonical `#private`/`toJSON()`/handler dedup), `check-doc-lint-identities.ts`, carrier checks, `quality:scan`, `arch:check`, `publish:dry-run`. |
| **S4** (`13` files) | Integration: RFC 0011/0012 in-process SSR, RFC 0010 (`#922`) raw-input redaction, Drizzle v1 (`RFC 0019` W4) WAL/view cache invalidation, CLI double-payload removal & docs | **S3** + **RFC 0011** + **RFC 0012** + **RFC 0010 (`#922`)** + **RFC 0019 W4** | **Modify:** `packages/cli/src/kernel/assets/resource-slice/(_shared)/resource-loaders.ts.template`, `embedded.generated.ts`, `render-resource-slice_test.ts`, `generate-resource_test.ts`, `generate-resource-command_test.ts`, `resource-slice-gates_test.ts`, `docs/site/web-layer/{query.md,query-bridge.md}`, `docs/site/tutorials/live-dashboard/{04-definePage-QueryIsland.md,05-live-stream.md}`. **Create `(new)`:** `packages/fresh/tests/query-ssr-in-process_test.tsx`, `query-ssr-redaction_test.tsx`, `query-ssr-drizzle-invalidation_test.tsx`. | `run-ga-drift.ts`, Fresh + SDK + CLI scoped check/test/lint/fmt, Drizzle v1 W4 generation/singleflight/view invalidation integration test + Live/Cdc island convergence check, 4 CLI resource-slice golden tests, `check:assets-barrel`, `quality:cli`, `check-doc-lint-identities.ts`, `quality:scan`, `arch:check`, `e2e:cli run scaffold.runtime --cleanup --format pretty`. |

## Drawbacks

1. **Strict fail-closed cut-over (`codec: 'orpc-rpc-json-v2'`):** Rejecting untagged legacy `DehydratedState` and removing `'plain'` / `json-v1` fallbacks in `0.1.0` means custom hydrators cannot mix bare `JSON.stringify` snapshots with NetScript's `<HydrationBoundary>`. That is the deliberate `Q1=A` / RFC 0019 No-Compatibility Law trade-off preventing silent `undefined` / wire-string corruption (Probe P1c).
2. **Coordinated GA gating:** Merging `S1`–`S4` into `main` waits for all three `0.1.0` pillars (**oRPC v2 GA + Drizzle v1 + Fresh 3**), mitigated cleanly by running `probes/run-ga-drift.ts --orpc-version <target>` continuously on `chore/orpc-v2-shadow` and keeping the two small `#1245` hardening fixes independently cherry-pickable if needed earlier.

## Rationale and alternatives

- **Pre-flight atomic `codec: 'orpc-rpc-json-v2'` with `activeHandlerKeys` vs raw `createHydrationOptions()`:** Raw oRPC silently corrupts plain values and exposes raw strings on missing named handlers; duck-typing `{ json }` breaks user objects `{ json: 123 }`. Pre-flight validation guarantees 100% atomicity.
- **Keep `.withResource()` explicit (`Q2=A`) vs adding `.withSsrQueryClient()` builder sugar on `definePage()`:** Keeps `@netscript/fresh/builders` free of TanStack Query types, prevents tight builder coupling, and stays F-5/F-16 neutral.
- **Unify `S3` + `W4` Drizzle invalidation (`Q3=A`) vs keeping SSR hydration separate from database caching:** Ensures committed Drizzle WAL mutations invalidate `CacheQuery`, Redis generations, `singleflight` flights, `pgMaterializedView`s, and live island queries coherently through one documented contract.

## Breaking changes and migration (`0.1.0`, `breaking` label)

| Breaking change (`0.1.0`) | Affected callers | Migration |
| --- | --- | --- |
| Canonical `codec: 'orpc-rpc-json-v2'` required everywhere | Custom loaders passing untagged `{ queries, mutations }` or raw TanStack `dehydrate()` | Always dehydrate with `dehydrateQueryClient()` and match `QueryDataSerializerOptions` across server & browser. |
| Removal of `experimental_*`, `queryFnOptions`, `refetchMode: 'replace'`, `path`, `queryPath` | Legacy v1 SDK query-utils callers | Rename to `streamedKey`/`Options`, `liveKey`/`Options`, `fnOptions`, `prefix`, `queryPrefix`; use `queryUtils.<svc>.<proc>.key()`. |
| `IslandQueryOptions.queryFn` takes 4-field context; `getIslandQueryClient()` throws on SSR (`#1245`) | Direct zero-arg `opts.queryFn()` or server callers of `getIslandQueryClient()` | Pass `(ctx) => ...`; use `withSsrQueryClient` in `.withResource()` and `<QueryIsland><HydrationBoundary>` / `useQueryClient()` in islands. |
| `clientKey(undefined)` explicit prefix vs falsy exact keys (`#1245`) | Direct falsy inputs (`0`, `""`, `false`, `null`) | Exact keys emit `[resource, action, { input }]`; use zero args or `toClientKeyPrefix` for prefixes. |

## Unresolved questions

All owner design decisions (`Q1=A`, `Q2=A`, `Q3=A`) are **RESOLVED**. Only upstream GA parity monitoring remains:

1. **Upstream `@orpc/tanstack-query@2.0.0` GA confirmation:** Continuously verify `streamedOptions` `settleOnFirstData` behavior and `RPCJsonSerializer` handler contracts via `probes/run-ga-drift.ts --orpc-version 2.0.0` upon upstream GA release.

## Future possibilities

- **Contract-driven query defaults (`ContractOptionsUtilsPlugin` / `TanstackQueryMetaPlugin`)** alongside RFC 0013 `policyMeta` post-`0.1.0`.
- **Streamed pending-`Promise` island dehydration** if Fresh 3 / Vite 8 / Nitro v3 `devalue` adopts cross-boundary promise streaming cleanly post-`0.1.0`.
- **Aspire DevTools / OTel span timing correlation** binding SSR `withSsrQueryClient` deadlines and Drizzle W4 generation refreshes to RFC 0012 `requestId` traces.
