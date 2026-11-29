---
rfc: 0000
title: TanStack Query v2 SSR hydration and streamed queries for @netscript/sdk and @netscript/fresh
status: Draft
authors: ["@rickylabs"]
created: 2026-11-29
tracking-issue: https://github.com/rickylabs/netscript/issues/2713
target-milestone: 0.0.11
---

# TanStack Query v2 SSR hydration and streamed queries for @netscript/sdk and @netscript/fresh

> **Status: Draft (`rfc: 0000`).** Tracking issue: [#2713](https://github.com/rickylabs/netscript/issues/2713). Every statement about current NetScript, Fresh, TanStack Query, or oRPC behavior below is tagged as **source-inspected** (baseline `origin/main` `80c45587c8431a54af0e792d9d9c8857f1883754`, Deno `2.9.8`, `@orpc/*@^1.16.6`, `@tanstack/query-core@^5.108.4`, `@tanstack/preact-query@^5.108.4`, `@fresh/core@^2.3.3`) or **measured** (verified against real `@orpc/tanstack-query@2.0.0-beta.53`, `@orpc/client@2.0.0-beta.53`, `@orpc/server@2.0.0-beta.53`, `@tanstack/query-core@5.108.4`, `@tanstack/preact-query@5.108.4`, and `@fresh/core@2.3.3` in standalone probe suite `.llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/probes/v2-tanstack-query-ssr-probes.ts`, `13 passed | 0 failed`, strict Deno sanitizers enabled, zero edits to `packages/`, `plugins/`, or `deno.lock`); target APIs, contracts, and phased slices are tagged as **derived**.
>
> **Roadmap & release gate:** Phase A (`0.0.11`, slices S1–S2) ships strictly additive, non-breaking SSR lifecycle, leak-fix, and typing improvements on current `@orpc/*@^1.16.6`. Phase B (slices S3–S5) prototypes on `chore/orpc-v2-shadow` and lands in `0.1.0`. Per owner roadmap policy, **`0.1.0` does NOT land until BOTH oRPC v2 GA AND Prisma ORM 8 stable + DB overhaul ([#313](https://github.com/rickylabs/netscript/issues/313)) land**.
>
> **Companion RFCs and issues:** [RFC 0010](0010-frontend-contribution.md) (`#922`, frontend contribution & `<Partial>`/`<FrontendZone>`), [RFC 0011](0011-in-process-service-link.md) (`#451`, in-process fetch-link transport), [RFC 0012](0012-orpc-router-client-pipeline.md) (`#2671`, oRPC-native procedure pipeline & router client), [RFC 0013](0013-orpc-v2-readiness.md) (`#2672`, oRPC v2 readiness & migration strategy); coordinated with `#1245`, `#2618`, `#2712`, `#2714`, `#2715`, and `#2717`.

## Summary

`@netscript/sdk` and `@netscript/fresh` currently bridge oRPC v1 (`^1.16.6`) into TanStack Query v5 (`^5.108.4`) with bare JSON dehydration, a `useEffect`-only `<HydrationBoundary>`, no request-scoped SSR `QueryClient` lifecycle, and an **active SSR cross-request singleton leak** because Fresh 2.3.3 server-renders island internals while `<QueryIsland>` and `<HydrationBoundary>` fall back to module-scoped `getIslandQueryClient()` (**source-inspected** & **measured**). Upstream `@orpc/tanstack-query@2.0.0-beta.53` introduces `createHydrationOptions({ serializer })`, `StreamQuerySSRUtilsPlugin`, SSR stream cancellation (`#2298`), serialized input keys, and type-aware structural sharing (`#2305`), but empirical probes against real Fresh 2.3.3 reveal four traps that naive adoption would ship into production: (1) raw `createHydrationOptions()` silently turns legacy plain strings/objects into `undefined` and throws `TypeError` on `null` when server and client codecs disagree; (2) Fresh 2.3.3 `jsonify` strips custom class prototypes and converts pending `Promise`s into `{}` (which `normalizeDehydratedQuery` rejects); (3) `StreamQuerySSRUtilsPlugin` settles `streamedOptions` on connection with `[]` (zero chunks pulled) whereas `liveOptions` awaits chunk #1 (and rejects empty streams); and (4) TanStack Query's `environmentManager.isServer()` is hardcoded `true` whenever `"Deno" in globalThis`, breaking single-process tests and hybrid Deno WebView clients. This RFC specifies a two-phase, doctrine-clean design (**derived**) with zero `@orpc/*` public re-exports and zero new `arch-debt.md` entries: **Phase A (`0.0.11`)** lands pure Web-Platform `createSsrQueryClient`/`withSsrQueryClient` with `AbortSignal` + `dispose()`/`[Symbol.asyncDispose]()`, Preact `QueryClientContext` propagation inside `<QueryIsland>` and `<HydrationBoundary>` (closing the active SSR singleton leak without `node:async_hooks`), split render/effect `<HydrationBoundary>` hydration, widened generic `IslandQueryOptions` (`#1245`), v2 `streamed*`/`live*`/`fnOptions` aliases with updated contribution partitioning, and the `#1245` `clientKey` fix; **Phase B (`chore/orpc-v2-shadow` → `0.1.0`)** wires codec-tagged `DehydratedState` (`codec: 'orpc-rpc-json-v2'`) with atomic validation, package-owned `QueryDataSerializerOptions` + `ssrStreaming: 'auto' | 'server' | 'client' | false`, `path` → `prefix` key migration, fail-closed SSR `getIslandQueryClient()`, RFC 0011/0012 in-process SSR loader integration, and a crisp decision matrix eliminating the double-payload (`initialData` + `dehydratedState`) anti-pattern in CLI scaffolds and tutorials.

## Motivation

### 1. Active SSR cross-request cache leak today (**source-inspected** & **measured**)

`packages/fresh/src/application/query/query-client.ts:9-12` states that *"Fresh islands hydrate on the client — they do not server-render through this code path."* That assumption is false in Fresh 2.3.3:

- `@fresh/core@2.3.3/src/runtime/server/preact_hooks.ts:303` renders island component trees synchronously on the server to produce initial HTML.
- `getIslandQueryClient()` (`packages/fresh/src/application/query/query-client.ts:34-50`) creates a process-global module singleton with **no SSR check** despite its `@throws` JSDoc (`query-client.ts:26-27`, tracked in `#1245`).
- Both `<QueryIsland>` (`packages/fresh/src/application/query/query-island.tsx:45`) and `<HydrationBoundary>` (`packages/fresh/src/application/query/hydration-script.tsx:61`) unconditionally execute `queryClient ?? getIslandQueryClient()` without reading Preact `QueryClientContext`.
- Consequently, any island using `useInitialQueryData` (`packages/fresh/src/application/query/hooks.ts:135`) or manual render-time `hydrateFromDehydrated(getIslandQueryClient(), ...)` (shipped in `packages/fresh/tests/fixtures/route-binding-browser/routes/examples/(_islands)/ServiceShowcaseLab.tsx:38` and taught in `docs/site/tutorials/live-dashboard/04-definePage-QueryIsland.md:286`) writes Request A's tenant/user data directly into the server process's shared singleton, where Request B reads it during concurrent SSR (**measured** in Probe P5a).

Fixing this leak does **not** require waiting for oRPC v2 GA — it belongs in `0.0.11`.

### 2. Serializer fractures and silent data corruption (**source-inspected** & **measured**)

NetScript currently has two SSR dehydration transport channels with incompatible type fidelity:

- **Fresh 2.3.3 island props (`@fresh/core@2.3.3/src/jsonify/{stringify,parse}.ts`):** natively preserves `Date`, `BigInt`, `Set`, `Map`, `URL`, `RegExp`, `Uint8Array`, `Temporal.*`, `NaN`, `Infinity`, `-Infinity`, `-0`, `undefined`, sparse arrays, and cyclic references (**measured**, Probe P1a), **but** strips custom class prototypes (a `DecimalAmount` value object becomes a plain `{ cents, currency }` object), turns `Error` into `{}`, and turns `Promise` into `{}` (which `normalizeDehydratedQuery` at `packages/fresh/src/application/query/hydration.ts:110` rejects with `TypeError`, Probe P1d).
- **`<QueryHydrationScript>` (`packages/fresh/src/application/query/hydration-script.tsx:73-75`):** uses raw `JSON.stringify(state).replaceAll('<', '\\u003c')`, which **throws `TypeError` on `BigInt`** and degrades `Date` → ISO string, `Set`/`Map` → `{}`, `URL` → string, `NaN`/`Infinity` → `null`, and drops `undefined` (**measured**, Probe P1a).

Upstream `@orpc/tanstack-query@2.0.0-beta.53` ships `createHydrationOptions({ serializer: new RPCJsonSerializer(...) })` so TanStack `dehydrate`/`hydrate` encodes `state.data` into pure-JSON `{ json, meta }`. However, Probe P1c measured a **silent corruption trap** if `createHydrationOptions()` is installed naively:

- Hydrating an un-encoded legacy `DehydratedState` (e.g., `data: "hello"`, `data: { id: 1 }`, or `data: null`) into a `QueryClient` with raw `createHydrationOptions()` **silently turns `"hello"` and `{ id: 1 }` into `undefined`** and **throws `TypeError` on `null`** (because `RPCJsonSerializer.deserializeJson` unconditionally reads `serialized.json`).
- Hydrating an oRPC-encoded state into a plain `QueryClient` leaks the raw `{ json, meta }` wrapper object into component props.
- Naive duck-typing (`'json' in data`) breaks legitimate user data shaped `{ json: 123 }`.

### 3. `HydrationBoundary` first-paint flash & missing SSR stream lifecycle (**source-inspected** & **measured**)

- `HydrationBoundary` (`packages/fresh/src/application/query/hydration-script.tsx:63-68`) currently hydrates inside `useEffect`. Because `useEffect` does not run during SSR or the initial browser render pass, children render once against an empty cache (forcing docs at `docs/site/web-layer/query-bridge.md:262-265` to recommend the unsafe `hydrateFromDehydrated(getIslandQueryClient(), state)` render workaround!).
- No `createSsrQueryClient` / `withSsrQueryClient` lifecycle helper exists in `@netscript/fresh/query`, so route loaders construct bare `createNetScriptQueryClient()` instances (`packages/cli/src/kernel/assets/resource-slice/(_shared)/resource-loaders.ts.template:9`) without request `AbortSignal`, deadline control, or `cancelQueries()` + `clear()` teardown. On oRPC v2 streamed/live queries, an uncancelled stalled SSR prefetch leaks server iterators and stalls page responses (`#2298`, Probe P2b).
- `StreamQuerySSRUtilsPlugin` in `@orpc/tanstack-query@2.0.0-beta.53` behaves **asymmetrically** across `streamedOptions` vs `liveOptions` (Probe P2a) and defaults to `environmentManager.isServer()`, which TanStack hardcodes to `true` in every Deno process (`@tanstack/query-core@5.108.4/build/modern/environmentManager.js:12`) regardless of `window`.

### 4. Broken assignability, contribution partitioning drift, and double payloads (**source-inspected** & **measured**)

- `IslandQueryOptions.queryFn` (`packages/fresh/src/application/query/query-types.ts:132`) is typed as `() => Promise<TData> | TData`, rejecting both `ServiceProcedureQueryResult.queryFn(context)` and contravariant DataTag-branded `@orpc/tanstack-query` options (Probe P6), while omitting `refetchOnMount` and `structuralSharing`. Additionally, `useInfiniteQuery` and `useSuspenseInfiniteQuery` (`packages/fresh/src/application/query/hooks.ts:228,239`) drop `TPageParam` from their return types, and `createQueryFactory`'s `clientKey(props)` (`packages/sdk/src/query/query-factory.ts:236`) treats falsy inputs (`0`, `""`, `false`) as omitted (`#1245`).
- `wrapContributionAwareUtils` (`packages/sdk/src/query-client/create-service-query-utils.ts:17-28`) hardcodes v1 `experimental_streamedKey`/`Options` and `experimental_liveKey`/`Options`; without updating for v2 `streamedKey`/`Options` and `liveKey`/`Options`, RFC 0001 tenant/bearer cache partitioning would silently vanish on v2 streaming procedures.
- Both `packages/cli/src/kernel/assets/resource-slice/(_shared)/resource-loaders.ts.template:15-22` and `docs/site/tutorials/live-dashboard/04-definePage-QueryIsland.md:127-134` return **both** `initialData` AND `dehydratedState` for the **same query**, doubling serialized HTML payload size with no benefit.

## Guide-level explanation

> **Derived design.** Examples below use framework-generic `acme` identifiers (AP-26). Phase A (`0.0.11`) ships Recipes 1 and 2 (plain/Fresh-native types, `withSsrQueryClient`, sync `<HydrationBoundary>`, and widened `useQuery`); Phase B (`0.1.0`) enables codec-tagged oRPC v2 serialization, `StreamQuerySSRUtilsPlugin` (`liveOptions`/`streamedOptions`), type-aware structural sharing, and `QueryDataSerializerOptions` across Recipes 2–4.

### Recipe 1: Simple single-query SSR (`initialData` + `initialDataUpdatedAt`)

When a page renders one or two queries whose return values are JSON/Fresh-native and do not require shared multi-island cache deduplication or streamed updates, skip server `QueryClient` dehydration altogether — pass `initialData` and `initialDataUpdatedAt` once:

```tsx
// routes/orders/[id].tsx (server route — never also send dehydratedState for the same query!)
import { definePage } from '@netscript/fresh/server';
import { ordersClient } from '../(_server)/orders-client.ts';
import OrderDetailIsland from './(_islands)/OrderDetailIsland.tsx';

export const page = definePage('/orders/:id')
  .withResource(async (ctx) => {
    const order = await ordersClient.getOrder(
      { id: ctx.params.id },
      { signal: ctx.req.signal },
    );
    return { order, loadedAt: Date.now() };
  })
  .render(({ data }) => (
    <OrderDetailIsland initialOrder={data.order} loadedAt={data.loadedAt} />
  ));
```

```tsx
// routes/orders/(_islands)/OrderDetailIsland.tsx (island)
import { QueryIsland, useQuery } from '@netscript/fresh/query';
import { ordersQueryUtils } from '../../(_shared)/orders-query.ts';

function OrderDetailView({ orderId, initialOrder, loadedAt }: OrderDetailProps) {
  // Widened IslandQueryOptions accepts ServiceProcedureQueryResult directly with zero casts!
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

### Recipe 2: Multi-query or rich-type SSR (`withSsrQueryClient` + RFC 0011/0012 + `<HydrationBoundary>`)

When a route prefetches multiple queries, shares cached data across sibling islands, or returns rich/custom oRPC types (`Date`, `BigInt`, `Set`, `Map`, `URL`, custom value objects), run all prefetches inside a request-scoped `withSsrQueryClient` block backed by an in-process server client (RFC 0011 fetch-link or RFC 0012 router client), then pass `dehydratedState` (NOT `initialData` too!) to `<HydrationBoundary>`:

```tsx
// routes/dashboard.tsx (server route)
import { definePage } from '@netscript/fresh/server';
import { dehydrateQueryClient, withSsrQueryClient } from '@netscript/fresh/query';
import { createServerOrdersQueryUtils } from '../(_server)/orders-in-process.ts';
import DashboardIsland from './(_islands)/DashboardIsland.tsx';

export const page = definePage('/dashboard')
  .withResource(async (ctx) => {
    const utils = createServerOrdersQueryUtils(ctx.state.principal);

    // Request-scoped QueryClient: linked to ctx.req.signal + optional deadlineMs;
    // dispose() aborts, cancels in-flight queries, and clears cache in finally.
    const dehydratedState = await withSsrQueryClient(
      { signal: ctx.req.signal, deadlineMs: 4_000 },
      async (queryClient) => {
        await Promise.all([
          queryClient.prefetchQuery(utils.summary.queryOptions({ input: {} })),
          queryClient.prefetchQuery(utils.recentOrders.queryOptions({ input: { limit: 20 } })),
        ]);
        // Stamps `codec: 'orpc-rpc-json-v2'` in 0.1.0; safe over both island props & QueryHydrationScript.
        return dehydrateQueryClient(queryClient);
      },
    );

    return { dehydratedState };
  })
  .render(({ data }) => <DashboardIsland dehydratedState={data.dehydratedState} />);
```

```tsx
// routes/(_islands)/DashboardIsland.tsx (island)
import { HydrationBoundary, QueryIsland, useQuery } from '@netscript/fresh/query';
import type { DehydratedState } from '@netscript/fresh/query';
import { ordersQueryUtils } from '../(_shared)/orders-query.ts';

function DashboardPanels() {
  // Hydrated synchronously during render (both SSR and first browser paint — zero spinner flash!).
  const summary = useQuery(ordersQueryUtils.summary.queryOptions({ input: {} }));
  const recent = useQuery(ordersQueryUtils.recentOrders.queryOptions({ input: { limit: 20 } }));

  return (
    <section>
      <h2>Total: {summary.data?.totalOrders}</h2>
      <ul>
        {recent.data?.items.map((o) => <li key={o.id}>{o.createdAt.toISOString()}</li>)}
      </ul>
    </section>
  );
}

export default function DashboardIsland(props: { dehydratedState: DehydratedState }) {
  return (
    <QueryIsland>
      <HydrationBoundary state={props.dehydratedState}>
        <DashboardPanels />
      </HydrationBoundary>
    </QueryIsland>
  );
}
```

### Recipe 3: SSR-hydrated live and streamed queries (`0.1.0`, oRPC v2 GA)

With `createServiceQueryUtils(client)` on oRPC v2 (`ssrStreaming: 'auto'` by default), `StreamQuerySSRUtilsPlugin` is composed automatically:

- **`liveOptions`** (recommended when the initial HTML should display the latest snapshot — e.g., current telemetry gauge or order status): on SSR, `prefetchQuery` awaits chunk #1, closes the upstream iterator cleanly, and dehydrates chunk #1 into HTML; on browser mount, `HydrationBoundary` paints chunk #1 immediately with zero spinner flash and `refetchOnMount: 'always'` immediately reopens the live stream.
- **`streamedOptions`** (append-log / token streams): on SSR, `settleOnFirstData: true` settles immediately on connection with `[]` (zero chunks pulled) and closes the stream; on browser mount, `refetchOnMount: 'always'` opens the stream and appends incoming chunks. For immediate first-chunk HTML on a list stream, either prefetch an initial snapshot via `queryOptions` or use `liveOptions` for latest-snapshot state.

```tsx
// Server loader (inside withSsrQueryClient({ signal: ctx.req.signal, deadlineMs: 2_000 })):
await queryClient.prefetchQuery(
  serverMetricsUtils.watchStatus.liveOptions({ input: { region: 'eu-west' } }),
);
return dehydrateQueryClient(queryClient);

// Island component (browser client created with default ssrStreaming: 'auto' -> client mode):
const status = useQuery(
  browserMetricsUtils.watchStatus.liveOptions({ input: { region: 'eu-west' } }),
);
// First paint renders SSR chunk #1 immediately (even with staleTime: 30_000),
// and StreamQuerySSRUtilsPlugin reopens the live subscription on mount.
```

*(Note: For Durable Streams / TanStack DB reactive collections with multi-client fan-out, offline sync, or local relational queries, keep using `useLiveQuery` from `@netscript/fresh/query` — see §7 Decision Matrix.)*

### Recipe 4: Custom non-JSON value objects (`0.1.0`, package-owned serializer contract)

Applications with custom domain classes (e.g., `DecimalAmount`) register one package-owned `QueryDataSerializerOptions` config — zero imports from `@orpc/*` — and share it across `createServiceQueryUtils`, `createSsrQueryClient`, and `createNetScriptQueryClient`:

```ts
// (_shared)/query-serializer.ts (zero @orpc/* imports)
import type { QueryDataSerializerOptions } from '@netscript/sdk/query-client';

export class DecimalAmount {
  constructor(readonly cents: bigint, readonly currency: string) {}
}

export const acmeQuerySerializer: QueryDataSerializerOptions = {
  customJsonSerializers: [
    {
      type: 200,
      condition: (value): value is DecimalAmount => value instanceof DecimalAmount,
      serialize: (value) => ({ cents: value.cents.toString(), currency: value.currency }),
      deserialize: (raw) => {
        const { cents, currency } = raw as { cents: string; currency: string };
        return new DecimalAmount(BigInt(cents), currency);
      },
    },
  ],
};
```

Pass `serializer: acmeQuerySerializer` to `createServiceQueryUtils(client, { prefix: 'orders', serializer: acmeQuerySerializer })` and `createSsrQueryClient({ signal: ctx.req.signal, serializer: acmeQuerySerializer })` (and on the browser, pass `serializer` to `<HydrationBoundary serializer={acmeQuerySerializer}>` or configure a custom `QueryClient` via `createNetScriptQueryClient({ hydration: acmeQuerySerializer })`). Both Fresh island props and `<QueryHydrationScript>` restore real `DecimalAmount` instances, and v2 structural sharing preserves referential identity across refetches.

## Reference-level explanation

### 1. Baseline inventory & empirical probe verification (**source-inspected** & **measured**)

#### 1.1 Source-inspected repository baseline (`origin/main` `80c45587c`)

Companion PRs already merged on `origin/main`: RFC 0013 S1 (`#2704`) & S2 (`#2707`), RFC 0012 Stage 1a (`#2705`) & Stage 1b (`#2711`), RFC 0011 S1 (`#2703`). Current query/hydration surfaces:

| Surface | Path | Current state (`80c45587c`) |
| --- | --- | --- |
| `@netscript/fresh/query` barrel | `packages/fresh/src/application/query/mod.ts` | **50** exported symbols; folder contains **12/12** immediate children (at F-16 cap). |
| `@netscript/fresh/server` barrel | `packages/fresh/src/runtime/server/mod.ts` | **20/20** exported symbols (at F-5 cap). |
| `@netscript/sdk/query-client` barrel | `packages/sdk/src/query-client/mod.ts` | **39** exported symbols; `packages/sdk/src/ports/` has **12/12** immediate children (at F-16 cap). |
| Hydration guards | `packages/fresh/src/application/query/hydration.ts:34-273` | `dehydrateQueryClient` calls bare `dehydrate(qc)`; `hydrateFromDehydrated` atomically validates all mutations/queries via `normalizeDehydratedMutation`/`normalizeDehydratedQuery` (requires numeric `dehydratedAt`, rejects non-`Promise` `promise`, revives errors) then calls bare `hydrate(...)`. Zero codec/serializer handling. |
| Hydration script & boundary | `packages/fresh/src/application/query/hydration-script.tsx:40-87` | `QueryHydrationScript` uses `JSON.stringify(state).replaceAll('<', '\\u003c')`. `HydrationBoundary` resolves `queryClient ?? getIslandQueryClient()` (ignoring `QueryClientContext`) and hydrates only inside `useEffect`. |
| Island `QueryClient` & `<QueryIsland>` | `packages/fresh/src/application/query/query-client.ts`, `packages/fresh/src/application/query/query-island.tsx` | Module-scoped singleton with no SSR guard despite `@throws` JSDoc (`query-client.ts:26-27`). `<QueryIsland>` calls `queryClient ?? getIslandQueryClient()` during Fresh 2.3.3 SSR (`preact_hooks.ts:303`), leaking `useInitialQueryData` (`hooks.ts:135`) across concurrent SSR requests. |
| Island query types & hooks | `packages/fresh/src/application/query/query-types.ts`, `packages/fresh/src/application/query/hooks.ts` | `IslandQueryOptions.queryFn` is `() => Promise<TData> \| TData`; misses `refetchOnMount` & `structuralSharing`. `useInfiniteQuery`/`useSuspenseInfiniteQuery` (`hooks.ts:228,239`) drop `TPageParam` from return types. |
| SDK `createServiceQueryUtils` | `packages/sdk/src/query-client/create-service-query-utils.ts:17-149` | `wrapContributionAwareUtils` partitions `queryKey`/`queryOptions`/`experimental_streamed*`/`experimental_live*`/`infinite*`. Accepts only `{ path?: string[] }`. |
| SDK `createNetScriptQueryClient` | `packages/sdk/src/query-client/query-client-factory.ts:19-65` | Sets `staleTime: 30_000`, `gcTime: 300_000`, `refetchOnWindowFocus: false`, `retry: 1`. No `dehydrate`/`hydrate` serializer options; `retry` typed as `number` only. |
| SDK `defineServices()` & `createQueryFactory` | `packages/sdk/src/presets/define-services.ts:64,207-209`, `packages/sdk/src/query/query-factory.ts:233-237` | Passes `{ path: config.queryPath ?? [key] }`; omits `queries`/`queryUtils` on `direct-only` contributions. `clientKey(props)` checks `props ? ...` (falsy bug `#1245`). |
| CLI templates, fixtures & docs | `packages/cli/src/kernel/assets/resource-slice/(_shared)/resource-loaders.ts.template`, `packages/cli/e2e/src/application/gates/scaffold/runtime/island-hydration-observation.ts`, `ServiceShowcaseLab.tsx`, `docs/site/tutorials/live-dashboard/04-definePage-QueryIsland.md` | Resource-slice template & tutorial return **both** `initialData` and `dehydratedState` for the same query. `ServiceShowcaseLab.tsx:38` & tutorial call `hydrateFromDehydrated(getIslandQueryClient(), ...)` during render. `hydration-script.test.tsx:6-25` passes synthetic invalid `{ state: '<unsafe>' }` to `<HydrationBoundary>` during SSR. |

#### 1.2 Empirical probe matrix (**measured** on Deno `2.9.8`)

All 13 tests in `.llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/probes/v2-tanstack-query-ssr-probes.ts` pass (`13 passed | 0 failed`, `284ms`, strict Deno resource & async-op sanitizers enabled):

| Probe | Question tested | Measured result |
| --- | --- | --- |
| **P1a** | Fresh 2.3.3 `jsonify` vs raw `JSON.stringify` (`QueryHydrationScript`) | `jsonify` preserves `Date`, `BigInt`, `Set`, `Map`, `URL`, `RegExp`, `Uint8Array`, `NaN`, `Infinity`, `-Infinity`, `-0`, `undefined`, **but** strips custom class prototype (`DecimalAmount` → plain object). `JSON.stringify` throws `TypeError` on `BigInt` and degrades `Date`/`Set`/`Map`/`URL`/`NaN`/`Infinity`/`undefined`. |
| **P1b** | `createHydrationOptions({ serializer: new RPCJsonSerializer(...) })` through both `<QueryHydrationScript>` and Fresh `jsonify` + `normalizeDehydratedQuery` | `state.data` encodes to `{ json, meta }` (`json` uses `NullProtoObj` where `Object.getPrototypeOf(Object.getPrototypeOf(x)) === null`). Both channels round-trip `{ json, meta }` without double-encoding, pass `normalizeDehydratedQuery`, and restore built-ins + `DecimalAmount` instances identically. |
| **P1c** | Mismatched plain vs oRPC hydration + `{ json: 123 }` edge case | Raw `createHydrationOptions()` silently turns plain `"hello"` / `{ id: 1 }` into `undefined` and throws `TypeError` on `null`. Explicit `codec: 'orpc-rpc-json-v2'` preserves `"hello"`, `null`, and `{ json: 123 }` on untagged states while restoring oRPC types on tagged states and throwing `TypeError` on unknown codecs. |
| **P1d** | Pending `Promise` dehydration across Fresh `jsonify` | Fresh `jsonify` converts `Promise` to `{}` (`jsonified.queries[0].promise` is plain `{}`), which `normalizeDehydratedQuery` (`hydration.ts:110`) rejects with `TypeError`. Pending `Promise` dehydration is **unsupported** on Fresh 2.3.3. |
| **P1e** | Real Fresh 2.3.3 `App.handler()` full-document `boot(...)` AND `?fresh-partial=true` (`__FRSH_STATE_*`) + Preact context SSR | Both full HTML and `?fresh-partial=true` round-trip codec-tagged `{ json, meta }` losslessly, restoring `Date`, `BigInt`, `Set`, `Map`, `URL`, and `DecimalAmount`. Enclosing `<QueryClientProvider client={ssrClient}>` propagates straight into registered Fresh 2.3.3 islands during real SSR (`data-inherited-ssr-client="true"`, zero `node:async_hooks`). |
| **P2a** | `StreamQuerySSRUtilsPlugin` on `streamedOptions` vs `liveOptions` (`createRouterClient` AND HTTP `RPCLink`→`RPCHandler`) + browser mount | `streamedOptions` (`settleOnFirstData: true`) settles immediately on connect with `[]` (0 chunks pulled; `createRouterClient` never starts generator body: `opened=0, yielded=0, closed=0`; HTTP handler starts `httpHandlerCalls=1` and cancels cleanly `httpFinallyRan=true`). `liveOptions` awaits chunk #1, caches it, closes iterator (`liveClosed=1`), and throws `TypeError` on empty streams. Without `StreamQuerySSRUtilsPlugin({ isServer: false })` in browser, `staleTime: 30_000` freezes hydrated `liveOptions` on SSR chunk #1; with it, `refetchOnMount: 'always'` paints chunk #1 and immediately reopens stream (`liveOpened=2`, `liveClosed=2`). |
| **P2b** | SSR stream cancellation (`#2298`) + Deno `environmentManager.isServer()` | Aborting a stalled SSR `liveOptions` prefetch via `AbortController` + `queryClient.cancelQueries()` propagates `signal` abort, runs server `finally`, and passes Deno sanitizers with zero leaks. `environmentManager.isServer()` stays `true` in Deno even with shimmed `window`. |
| **P3** | Serialized input keys & type-aware structural sharing (`#2305`) | Raw TanStack `hashKey` crashes on `BigInt`; v2 `generateOperationKey` uses `RPCJsonSerializer` + `inputMeta` (no `BigInt` crash, distinguishes `Date` vs ISO string, keeps `.key()` partial matching). `createStructuralSharing({ serializer })` preserves referential identity for `Date`, `URL`, `Set`, `Map`, and `DecimalAmount` across refetches (attached on `queryOptions`/`liveOptions`/`infiniteOptions`; omitted on `streamedOptions`). |
| **P4 / P4b** | `wrapContributionAwareUtils` + `StreamQuerySSRUtilsPlugin` + `TANSTACK_QUERY_OPERATION_CONTEXT_SYMBOL` + `prefix` vs `path` | Extending `PARTITIONED_*` maps to v2 `streamed*`/`live*` preserves `$netscript.sdk-context` partitioning on all 4 read methods, keeps `.key()`/`.mutation*` unpartitioned, preserves `StreamQuerySSRUtilsPlugin` defaults, and delivers partitioned keys in `TANSTACK_QUERY_OPERATION_CONTEXT_SYMBOL.key`. Public `prefix: 'orders'` emits `['orders', ['list'], { type: 'query' }]` (vs `@internal path: ['orders']` → `[['orders', 'list'], { type: 'query' }]`); `toClientKeyPrefix('orders')` matches `prefix: 'orders'`, whereas `toClientKeyPrefix('orders', 'list')` does not. |
| **P5a / P5b** | SSR singleton leak reproduction + `createSsrQueryClient` / `withSsrQueryClient` + sync `HydrationBoundary` | P5a reproduces Tenant A → Tenant B cross-request leak on shared singleton; P5b proves per-request isolation, `Symbol.asyncDispose` + `cancelQueries()` cleanup, and sync render-phase `HydrationBoundary` eliminating first-paint flash. |
| **P6** | `IslandQueryOptions` assignability across plain, `ActionMethod`, `ServiceQueryUtils`, and DataTag-branded v2 options | Adding 4th generic `TQueryKey extends QueryKey = QueryKey` with `IslandQueryFunctionContext<TQueryKey>` + `refetchOnMount` + `structuralSharing` compiles all 4 callers with zero casts. |

#### 1.3 Empirical corrections to initial `#2713` assumptions

1. **Active SSR leak exists today:** `#2713` focused on v2 adoption, but source inspection + Probe P5a proved Fresh 2.3.3 already SSR-renders islands through the module singleton — motivating immediate Phase A (`0.0.11`) remediation.
2. **Fresh `jsonify` vs `<QueryHydrationScript>`:** Fresh 2.3.3 already handles JS built-ins (`Date`, `BigInt`, `Map`, `Set`, `URL`, `Temporal`) in island props, unlike `<QueryHydrationScript>`'s raw `JSON.stringify` — **however**, custom class prototypes still fail across `jsonify`, and `<QueryHydrationScript>` still crashes on `BigInt`. Using `codec: 'orpc-rpc-json-v2'` unifies both channels on one exact lossless representation.
3. **`streamedOptions` SSR semantics:** `StreamQuerySSRUtilsPlugin` does **not** pull chunk #1 on `streamedOptions` (it settles with `[]` on stream connect); only `liveOptions` pulls chunk #1 during SSR.
4. **No `node:async_hooks` needed:** Real Fresh 2.3.3 `App.handler()` preserves Preact `QueryClientContext` across island boundaries during SSR (Probe P1e), keeping `@netscript/fresh/query` 100% Web-Platform / browser-safe.

---

### 2. Fresh 2.3.3 serializer interop, `DehydratedState` codec contract & security (**derived**)

#### 2.1 Explicit `codec` envelope on `DehydratedState` (Decision D1)

Extend `DehydratedState` in `packages/fresh/src/application/query/query-types.ts` (Phase B, S4):

```ts
/** Wire encoding discriminator for `DehydratedState` query payloads. */
export type DehydratedStateCodec = 'orpc-rpc-json-v2';

/** State produced by server-side query dehydration. */
export interface DehydratedState {
  /** Serialized mutation cache entries. */
  readonly mutations: readonly unknown[];
  /** Serialized query cache entries. */
  readonly queries: readonly unknown[];
  /**
   * Payload codec applied to `queries[i].state.data`.
   * - `'orpc-rpc-json-v2'`: encoded with oRPC v2 `RPCJsonSerializer` (`{ json, meta }`).
   * - `undefined`: legacy plain-JSON state (identity deserialization).
   */
  readonly codec?: DehydratedStateCodec;
}

/** Options accepted by `dehydrateQueryClient` (Phase B, S4). */
export interface DehydrateQueryClientOptions {
  /** Override the payload codec (`'orpc-rpc-json-v2'` default in 0.1.0; `'plain'` opts out). */
  readonly codec?: DehydratedStateCodec | 'plain';
  /** Custom JSON serializer handlers matching the oRPC link / service query utils. */
  readonly serializer?: QueryDataSerializerOptions;
}

/** Options accepted by `hydrateFromDehydrated` (Phase B, S4). */
export interface HydrateFromDehydratedOptions {
  /** Custom JSON serializer handlers matching the server `dehydrateQueryClient` call. */
  readonly serializer?: QueryDataSerializerOptions;
}
```

*(Note: `DehydrateQueryClientOptions`, `HydrateFromDehydratedOptions`, and `DehydratedStateCodec` land in Phase B S4 only — never as silent no-ops on `0.0.11` v1.)*

#### 2.2 Exact dehydration, validation, and deserialization semantics (zero double-deserialization)

`@tanstack/query-core@5.108.4/build/modern/hydration.js:65,112,136-146` (**source-inspected**) guarantees:
- `dehydrate(client, opts)` invokes `opts.serializeData ?? client.defaultOptions.dehydrate?.serializeData` ONLY on `query.state.data` when `data !== undefined` (never on `mutation.state` or `query.state.error`/`fetchFailureReason`).
- `hydrate(client, state, opts)` invokes `opts?.defaultOptions?.deserializeData ?? client.defaultOptions.hydrate?.deserializeData` ONLY on `query.state.data` when `data !== undefined`.

To avoid repeating `serializer` at every call site while guaranteeing single-pass deserialization and atomic validation:

1. **Internal client metadata (`WeakMap<QueryClient, InternalHydrationConfig>`):** `createNetScriptQueryClient` (S3) and `createSsrQueryClient` (S4) record their configured `{ codec, serializer }` in a module-private `WeakMap` (no public property or symbol on `QueryClient`).
2. **`dehydrateQueryClient(queryClient, options?)`:**
   - Resolves codec & serializer in priority order: explicit `options?.codec === 'plain'` → plain; explicit `options?.serializer` → `'orpc-rpc-json-v2'` with `options.serializer`; else `WeakMap` entry on `queryClient`; else default `'orpc-rpc-json-v2'` with default `RPCJsonSerializer`.
   - Enforces settled-success-only `shouldDehydrateQuery: (q) => q.state.status === 'success'` (Decision D2 — no pending `Promise`s, no raw server errors serialized into HTML).
   - Calls TanStack `dehydrate(queryClient, { serializeData, shouldDehydrateQuery })` and stamps `codec: 'orpc-rpc-json-v2'` when oRPC serialization ran (omits `codec` when `'plain'`).
3. **Atomic validation in `normalizeDehydratedState` (`packages/fresh/src/application/query/hydration.ts`):**
   - Runs over **all** `mutations` and `queries` **before** calling `hydrate(...)`, preserving the existing no-partial-mutation invariant (`packages/fresh/tests/query-hydration_test.ts:29`).
   - Checks `state.codec`: must be `undefined` or `'orpc-rpc-json-v2'`; any other value throws `TypeError(\`Unsupported dehydrated state codec: ${String(state.codec)}\`)`.
   - Keeps every existing `normalizeDehydratedQuery` guard intact: requires string `queryHash`, array `queryKey`, numeric `dehydratedAt`, rejects any non-`Promise` `promise` (so Fresh-mangled `{}` promises fail closed, Probe P1d), revives errors via `reviveSerializedError`.
   - When `state.codec === 'orpc-rpc-json-v2'` and `query.state.data !== undefined`, validates up front that `query.state.data` is a record carrying own property `'json'` and `meta === undefined || Array.isArray(meta)`, failing closed with `TypeError` before mutating the client if tampered.
4. **`hydrateFromDehydrated(queryClient, dehydratedState, options?)`:**
   - Calls `normalizeDehydratedState(dehydratedState)` first.
   - Dispatches `deserializeData` strictly on `dehydratedState.codec`:
     - `'orpc-rpc-json-v2'` → explicit `deserializeData` from `options?.serializer ?? internalConfig(queryClient)?.serializer ?? defaultSerializer`. Overrides `queryClient.defaultOptions.hydrate.deserializeData`, guaranteeing **exactly one** deserialization pass.
     - `undefined` (legacy plain JSON, including direct `dehydrate(qc)` in existing `query-hydration-roundtrip_test.tsx:272`) → explicit `deserializeData: (data) => data` (identity). Overrides any oRPC default on `queryClient`, guaranteeing `"hello"`, `null`, and `{ json: 123 }` are **never** corrupted (Probe P1c).

#### 2.3 Pending `Promise` dehydration refusal (Decision D2)

Probe P1d proved `@fresh/core@2.3.3` `jsonify` serializes `Promise` instances as `{}` (and `<QueryHydrationScript>` `JSON.stringify` also emits `{}`). Therefore, Fresh 2.3.3 cannot stream pending TanStack Query promises across island props. `dehydrateQueryClient` MUST keep `shouldDehydrateQuery` restricted to `status === 'success'`; live/streamed queries settle on the server via `StreamQuerySSRUtilsPlugin` rather than dehydrating pending promises.

#### 2.4 XSS/CSP escaping & RFC 0010 secret-redaction boundary

- `<QueryHydrationScript>` (`hydration-script.tsx:45-50,73-75`) renders `<script type="application/json" data-netscript-query-state="true">` (non-executable data block — compatible with strict CSP `script-src` without `'unsafe-inline'`) and escapes `<` as `\u003c` (plus S4 extends escaping to `\u2028` / `\u2029` and `>` as `\u003e` for defense-in-depth against `-->` / legacy parsers while remaining valid RFC 8259 JSON).
- **Secret-redaction & privilege boundary (RFC 0010 alignment):**
  1. Never dehydrate queries backed by `direct-only` RFC 0001 contributions (for example, `createInternalCredentialSdkClientContribution` — `defineServices()` already omits `queries`/`queryUtils` for `direct-only` services at `define-services.ts:205`) or `access: 'internal'` service procedures.
  2. Server error objects (`status === 'error'`) are excluded by `shouldDehydrateQuery` so stack traces, SQL errors, or upstream headers never leak into HTML.
  3. Any per-user / per-tenant data prefetched into an SSR `QueryClient` MUST be prefetched inside a request-scoped `createSsrQueryClient` / `withSsrQueryClient` (never shared across requests) and MUST use the exact same RFC 0001 contribution partition tuple that the browser island uses (otherwise client hydration misses the cache key and triggers a redundant refetch).

---

### 3. Per-request SSR `QueryClient` lifecycle, context propagation & `<HydrationBoundary>` (**derived**)

#### 3.1 `createSsrQueryClient` and `withSsrQueryClient` (Decision D3, Phase A S2)

Placed in existing `packages/fresh/src/application/query/query-client.ts` (currently 63 LOC; keeps `packages/fresh/src/application/query/` at **12/12** immediate children — zero F-16 growth) and re-exported from `@netscript/fresh/query` (`+5` exports in S2 including `IslandQueryFunctionContext`: 2 functions, 3 types; `@netscript/fresh/server` stays at **20/20**).

```ts
/** Options for creating a request-scoped SSR QueryClient. */
export interface SsrQueryClientOptions {
  /** Request abort signal (e.g. `ctx.req.signal`). */
  readonly signal?: AbortSignal;
  /** Optional total SSR prefetch deadline in milliseconds (aborts the composite signal via a clearable timer released on `dispose()`). */
  readonly deadlineMs?: number;
  /** Freshness window applied to prefetched entries (default: `DEFAULT_STALE_TIME`, 30 000 ms). */
  readonly staleTime?: number;
  /** Cache retention window (default: `0` on SSR so disposed/dropped clients release promptly). */
  readonly gcTime?: number;
  /** Retry count for SSR prefetches (default: `0` — fail fast on SSR instead of stalling render). */
  readonly retry?: number | boolean;
  /**
   * Custom JSON serializer handlers for codec-tagged dehydration.
   * Added in Phase B (S4 / 0.1.0); omitted in Phase A (0.0.11) to avoid dead options.
   */
  // readonly serializer?: QueryDataSerializerOptions; // S4 only
}

/** Request-scoped QueryClient with explicit abort and disposal lifecycle. */
export interface SsrQueryClient extends IslandQueryClient {
  /** Composite signal aborted on request cancellation, `deadlineMs` expiry, or `dispose()`. */
  readonly signal: AbortSignal;
  /** Abort in-flight work, cancel all queries on this client, clear cache, and release timers/listeners. */
  dispose(): Promise<void>;
  /** Explicit Resource Management hook (`await using qc = createSsrQueryClient(...)`). */
  [Symbol.asyncDispose](): Promise<void>;
}

export function createSsrQueryClient(options?: SsrQueryClientOptions): SsrQueryClient;

export function withSsrQueryClient<TResult>(
  run: (queryClient: SsrQueryClient) => Promise<TResult>,
): Promise<TResult>;
export function withSsrQueryClient<TResult>(
  options: SsrQueryClientOptions,
  run: (queryClient: SsrQueryClient) => Promise<TResult>,
): Promise<TResult>;
```

**Lifecycle & cancellation contract (verified in Probes P2b & P5b):**

1. **Zero `node:async_hooks`:** Implemented exclusively with Web Platform `AbortController`, `AbortSignal.any(...)` (supported in Deno 2.9+ and modern browsers), `setTimeout`/`clearTimeout` (cleared in `dispose()` so Deno's timer sanitizer never fires — avoiding un-clearable `AbortSignal.timeout` handles in short-lived tests!), and `Symbol.asyncDispose`.
2. **Idempotent `dispose()`:**
   - Clears the optional `deadlineMs` timer and removes the parent `signal` abort listener immediately.
   - Calls `controller.abort(new DOMException('SSR QueryClient disposed', 'AbortError'))` if not already aborted.
   - Awaits `queryClient.cancelQueries()` (cancelling any in-flight `queryFn` / `liveOptions` / `streamedOptions` iterators and letting server `finally` blocks run cleanly — `#2298`).
   - Calls `queryClient.clear()` to drop all cached query entries and prevent retaining references after the request finishes.
   - Repeated `dispose()` calls return the same settled promise.
3. **`withSsrQueryClient`:** Creates `ssrClient`, executes `await run(ssrClient)` inside `try { ... } finally { await ssrClient.dispose(); }`. If `run` throws or `signal`/`deadlineMs` aborts, `dispose()` still guarantees zero leaked queries, timers, or open iterators.
4. **Abort propagation note:** `queryClient.prefetchQuery` / `fetchQuery` passes TanStack's internal `signal` to `queryFn`. `createSsrQueryClient` registers a listener on its composite `signal` that immediately triggers `void queryClient.cancelQueries()` on abort, so **every** active `prefetchQuery` on that client receives an aborted TanStack `context.signal` automatically without requiring callers to thread `ssrClient.signal` manually into every `queryOptions()` call!

#### 3.2 Preact `QueryClientContext` propagation in `<QueryIsland>` and `<HydrationBoundary>` (Decision D3)

Let `isServerRuntime()` be `typeof globalThis.document === 'undefined'` (matches existing Fresh browser/server checks and avoids Deno's `window`-shimmed ambiguity when JSDOM/HappyDOM isn't installed; verified in Probe P1e & `hydration-script.tsx:78`).

Both `<QueryIsland>` (`query-island.tsx`) and `<HydrationBoundary>` (`hydration-script.tsx`) resolve their `QueryClient` through one shared internal helper `resolveIslandQueryClient(explicitClient)`:

1. If `explicitClient` prop is provided → use `explicitClient`.
2. Else read `useContext(QueryClientContext)` from `@tanstack/preact-query` → if defined, inherit it!
   - When a Fresh route wraps page JSX in `<QueryIsland queryClient={ssrClient}>` during SSR, Probe P1e confirmed Fresh 2.3.3 propagates Preact `QueryClientContext` straight into every registered island on that page with zero `node:async_hooks`.
3. Else if `isServerRuntime()` → lazily allocate a **per-component-instance SSR `QueryClient`** via `useRef` (with `retry: 0`, `gcTime: 0`, never touching module-scoped `islandQueryClient`). This guarantees that even an island rendered on the server **without** a route-level `<QueryIsland queryClient={ssrClient}>` NEVER leaks `useInitialQueryData` or `<HydrationBoundary>` state into another concurrent SSR request!
4. Else (browser) → use `getIslandQueryClient()` (shared browser-tab singleton enabling cross-island deduplication and invalidation).

**Provider emission rules:**
- `<QueryIsland>` always renders `<QueryClientProvider client={resolvedClient}>{children}</QueryClientProvider>`.
- `<HydrationBoundary>` renders `<>{children}</>` when `inheritedClient` was present and no `queryClient` prop overrode it (zero redundant provider); when `inheritedClient` is absent OR `queryClient` prop overrode it, `<HydrationBoundary>` wraps `{children}` in `<QueryClientProvider client={resolvedClient}>` so **both** nesting orders (`<QueryIsland><HydrationBoundary>` and `<HydrationBoundary><QueryIsland>`) and standalone `<HydrationBoundary>` work identically on SSR and browser without touching the global singleton!

#### 3.3 Split render/effect `<HydrationBoundary>` (Decision D5, Phase A S2 + Phase B S4)

Upgrade `HydrationBoundary` (`packages/fresh/src/application/query/hydration-script.tsx`) from `useEffect`-only to TanStack Preact Query's split render/effect model (`@tanstack/preact-query@5.108.4/build/modern/HydrationBoundary.js`, **source-inspected**) while preserving NetScript's atomic validation and mutation hydration:

1. **Resolve raw state synchronously in `useMemo`:** `const rawState = state ?? (isServerRuntime() ? undefined : readDehydratedState(id));` (so BOTH direct island props AND browser `<QueryHydrationScript>` hydrate before first paint!).
2. **Validate atomically up front:** Run `normalizeDehydratedState(rawState)` once (throwing `TypeError` immediately on malformed entries or unsupported `codec` before mutating the client).
3. **Partition queries against `client.getQueryCache()`:**
   - `newQueries`: queries whose `queryHash` is not yet in `client.getQueryCache()`. Hydrated **synchronously inside `useMemo`** via `hydrate(client, { queries: newQueries, mutations: [] }, resolvedHydrateOptions)`. Result: SSR HTML and initial browser hydration render the prefetched data immediately with zero loading-spinner flash and zero hydration mismatch.
   - `existingQueries`: queries already present in `client.getQueryCache()` where `dehydratedQuery.state.dataUpdatedAt > existingQuery.state.dataUpdatedAt`. Deferred along with `normalized.mutations` to **`useEffect`** so sibling islands and RFC 0010 `<Partial name="main">` swaps never trigger illegal cross-component state updates during another island's render pass.
4. **Test fixture update (S2):** `packages/fresh/src/application/query/hydration-script.test.tsx:6-25` currently passes a deliberately malformed fixture (`{ queries: [{ state: '<unsafe>' }] }`) to `<HydrationBoundary>` during SSR, which only passed previously because `useEffect` never ran on the server. S2 updates that test to use a real `dehydrateQueryClient(...)` state and adds explicit tests proving (a) synchronous SSR + client rendering of hydrated `useQuery` data, (b) `TypeError` rejection on malformed `state`, and (c) `<QueryHydrationScript>` `<` escaping.

#### 3.4 Two-stage `getIslandQueryClient()` SSR hardening (Decision D4, closes `#1245`)

- **Phase A (`0.0.11`, S2):**
  1. Migrate all first-party SSR callers off direct `getIslandQueryClient()` (`ServiceShowcaseLab.tsx:38`, `docs/site/tutorials/live-dashboard/04-definePage-QueryIsland.md:286`, `docs/site/web-layer/query-bridge.md:264`, `packages/fresh/tests/type-fixtures/tutorial-examples_type.tsx:66,102`) to `<QueryIsland><HydrationBoundary>` / `useQueryClient()`. Note that `packages/cli/e2e/src/application/gates/scaffold/runtime/island-hydration-observation.ts:6` runs inside the real browser (`document` defined) and continues working unmodified.
  2. Emit a **one-time `console.warn`** if `getIslandQueryClient()` is called directly while `isServerRuntime()` is `true`, pointing to `createSsrQueryClient()` / `withSsrQueryClient()` / `useQueryClient()`.
- **Phase B (`0.1.0`, S4):**
  - Replace the one-time warning with a **fail-closed `throw new Error(...)`** when `isServerRuntime()` is `true`, making the runtime match its `@throws` JSDoc (`query-client.ts:26-27`) and resolving the `#1245` JSDoc/runtime mismatch permanently.

---

### 4. `@netscript/sdk` `createServiceQueryUtils` & `createNetScriptQueryClient` composition (**derived**)

#### 4.1 Zero `@orpc/*` public re-exports (F-15, AP-14, RFC 0001)

`RPCJsonSerializer`, `StreamQuerySSRUtilsPlugin`, `createHydrationOptions`, and `createStructuralSharing` MUST remain internal implementation details inside `@netscript/sdk` and `@netscript/fresh`. Public JSR surfaces expose only package-owned types placed in existing `packages/sdk/src/ports/service-query-utils.ts` (zero new files in `packages/sdk/src/ports/`, keeping it at **12/12** — zero F-16 growth):

```ts
// Added to packages/sdk/src/ports/service-query-utils.ts in Phase B (S3 / 0.1.0):

/** Structural custom JSON serializer handler (mirrors oRPC v2 customJsonSerializers without leaking @orpc/client). */
export interface QueryDataSerializerHandler<TValue = unknown, TSerialized = unknown> {
  /** Unique numeric type tag (use >= 20 to avoid reserving built-in oRPC tags). */
  readonly type: number;
  /** Type guard identifying values handled by this serializer. */
  condition(data: unknown): data is TValue;
  /** Encode a value into JSON-compatible data. */
  serialize(data: TValue): TSerialized;
  /** Reconstruct the value from its JSON-compatible representation. */
  deserialize(data: TSerialized): TValue;
}

/** Package-owned serializer options forwarded to oRPC v2 RPCJsonSerializer internally. */
export interface QueryDataSerializerOptions {
  /** Custom value-object serializers shared across RPC links, query keys, structural sharing, and SSR hydration. */
  readonly customJsonSerializers?: readonly QueryDataSerializerHandler[];
}
```

*(Note: `+3` type exports on `@netscript/sdk/query-client` in S3 — `QueryDataSerializerHandler`, `QueryDataSerializerOptions`, and `SsrStreamingMode` — `+0` runtime exports; all explicit annotations satisfy `--isolatedDeclarations` / F-6.)*

#### 4.2 `CreateServiceQueryUtilsOptions` & `StreamQuerySSRUtilsPlugin` composition (Decision D6)

```ts
/** Controls automatic StreamQuerySSRUtilsPlugin composition in `createServiceQueryUtils`. */
export type SsrStreamingMode = 'auto' | 'server' | 'client' | false;

// Phase A (S1 / 0.0.11 — v1 ^1.16.6):
export interface CreateServiceQueryUtilsOptions {
  /**
   * Key path prefix used by `@orpc/tanstack-query` v1.
   * @deprecated Migrates to string `prefix` in 0.1.0 (oRPC v2 GA).
   */
  path?: string[];
}

// Phase B (S3 / 0.1.0 — v2 ^2.0.0):
export interface CreateServiceQueryUtilsOptions {
  /**
   * Single string prefix prepended as element 0 of every generated query key
   * (e.g. `'orders'` -> `['orders', ['list'], { type: 'query', ... }]`).
   */
  prefix?: string;
  /**
   * Automatic `StreamQuerySSRUtilsPlugin` mode for `streamedOptions` and `liveOptions`.
   * - `'auto'` (default): delegates to TanStack `environmentManager.isServer()`.
   * - `'server'`: forces `settleOnFirstData: true` (useful in explicit server factories).
   * - `'client'`: forces `refetchOnMount: 'always'` (essential in Deno tests & hybrid Deno WebViews where `environmentManager.isServer()` is always `true`).
   * - `false`: disables `StreamQuerySSRUtilsPlugin` completely.
   */
  ssrStreaming?: SsrStreamingMode;
  /**
   * Custom JSON serializer handlers for serialized input keys, `inputMeta`, and type-aware structural sharing (#2305).
   */
  serializer?: QueryDataSerializerOptions;
}
```

**Why `ssrStreaming` is essential (Probe P2b):** `@tanstack/query-core@5.108.4` defines `isServer = typeof window === "undefined" || "Deno" in globalThis`. In Deno tests simulating a browser island (or Deno-hosted desktop WebView shells), `'auto'` resolves to `isServer: true`! Providing explicit `'server' | 'client' | false` solves both tests and hybrid runtimes cleanly without ever mutating global `environmentManager.setIsServer(...)`.

#### 4.3 `wrapContributionAwareUtils` & `prefix` vs `path` key migration (Decision D7)

1. **Method coverage (Phase A S1 & Phase B S3):**
   - **S1 (`0.0.11`, v1 `^1.16.6`):** `createServiceQueryUtils` exposes v2 aliases (`streamedKey`, `streamedOptions`, `liveKey`, `liveOptions`, plus `fnOptions` translated to v1 `queryFnOptions`) alongside deprecated `experimental_*` methods, and `wrapContributionAwareUtils` partitions **both** v1 and v2 method names (`queryKey`/`queryOptions`, `streamedKey`/`streamedOptions`, `liveKey`/`liveOptions`, `infiniteKey`/`infiniteOptions`, and deprecated `experimental_*`).
   - **S3 (`0.1.0`, v2 `^2.0.0`):** `createServiceQueryUtils` switches to `@orpc/tanstack-query` `createRouterUtils(client, { prefix, serializer, plugins })`, removes deprecated `experimental_*` and `queryFnOptions`, removes `'replace'` from `ServiceStreamedKeyOptions['refetchMode']` (aligned with RFC 0013 §2.2), adds `settleOnFirstData?: boolean` to streamed/live `fnOptions`, and retains the v2 `PARTITIONED_KEY_METHODS` / `PARTITIONED_OPTION_KEY_METHODS` sets.
   - **Verified invariants (Probe P4):**
     - All 4 read methods append `$netscript.sdk-context` partition suffixes;
     - `.key()` (partial invalidation) and `.mutationKey()` / `.mutationOptions()` remain unpartitioned;
     - `StreamQuerySSRUtilsPlugin` defaults (`settleOnFirstData: true` on server, `refetchOnMount: 'always'` on client) are preserved intact through the proxy;
     - `TANSTACK_QUERY_OPERATION_CONTEXT_SYMBOL.key` receives the full partitioned key (`wrapContributionAwareUtils` passes the partitioned `queryKey` into `value(options)` before v2's `queryFn` attaches the operation context symbol!).
2. **`path` (`string[]`, `@internal` in v2) → `prefix` (`string`, public in v2) migration (Probe P4b):**
   - In `0.0.11`, `defineServices()` (`packages/sdk/src/presets/define-services.ts:207-209`) keeps `path: config.queryPath ?? [key]` unchanged so zero v1 cache keys shift.
   - In `0.1.0`, `defineServices()` switches to `prefix: config.queryPrefix ?? key` (removing `queryPath`), and `ServiceOperationKey` (`packages/sdk/src/ports/service-query-utils.ts:54-60`) widens to match upstream `OperationKey`:
     ```ts
     export type ServiceOperationKey<
       TInput,
       TType extends ServiceOperationType = ServiceOperationType,
     > =
       | readonly [path: readonly string[], options: ServiceOperationKeyOptions<TInput, TType>]
       | readonly [prefix: string, path: readonly string[], options: ServiceOperationKeyOptions<TInput, TType>];
     ```
   - **Invalidation contract:** With `prefix: 'orders'`, a procedure key is `['orders', ['list'], { type: 'query', ... }]`.
     - Service-wide invalidation via `toClientKeyPrefix('orders')` (`['orders']`) **continues to prefix-match**;
     - Action-level invalidation via `toClientKeyPrefix('orders', 'list')` (`['orders', 'list']`) matches **`createQueryFactory` (`queries.orders.list`) ONLY** — callers invalidating `createServiceQueryUtils` (`queryUtils.orders.list`) MUST use `queryUtils.orders.list.key()` (or `queryUtils.orders.key()` for the whole service).
3. **`createNetScriptQueryClient` (`packages/sdk/src/query-client/query-client-factory.ts`):**
   - **S1 (`0.0.11`):** Widens `retry?: number | boolean` (valid TanStack Query v5 option).
   - **S3 (`0.1.0`):** Adds `hydration?: boolean | QueryDataSerializerOptions` (default `true` — installs internal `createHydrationOptions({ serializer })` into `defaultOptions.dehydrate` and `defaultOptions.hydrate`, and records `{ codec: 'orpc-rpc-json-v2', serializer }` in the internal `WeakMap`; `hydration: false` opts out to plain JSON).
4. **`#1245` `clientKey` falsy-input fix (S1):**
   - `packages/sdk/src/query/query-factory.ts:236`: change `return props ? [resource, action, { input: props }] as const : [resource, action] as const;` to `return props !== undefined ? [resource, action, { input: props }] as const : [resource, action] as const;`, fixing cache-key collapse for valid falsy inputs (`0`, `""`, `false`, `null`).

---

### 5. `IslandQueryOptions` generic `TQueryKey` widening & `hooks.ts` fixes (Decision D8, Phase A S2)

Probe P6 confirmed why `ServiceProcedureQueryResult` and DataTag-branded `@orpc/tanstack-query` options fail type-checking against current `IslandQueryOptions` (`packages/fresh/src/application/query/query-types.ts:128-157`): `queryFn` is contravariant in `context.queryKey`, so a query function expecting `DataTag<readonly ['orders', ...], TData>` is **not** assignable to `(context: { queryKey: QueryKey }) => ...` unless `TQueryKey` is parameterized!

In S2 (`packages/fresh/src/application/query/query-types.ts` & `hooks.ts`):

```ts
/** Context passed to an island query loader. */
export interface IslandQueryFunctionContext<TQueryKey extends QueryKey = QueryKey> {
  /** Query client executing the load. */
  readonly client: IslandQueryClient;
  /** Stable key for the query. */
  readonly queryKey: TQueryKey;
  /** Signal aborted when the query is canceled. */
  readonly signal: AbortSignal;
  /** Optional query metadata. */
  readonly meta: Record<string, unknown> | undefined;
}

/** Options accepted by `useIslandQuery` and `useQuery`. */
export interface IslandQueryOptions<
  TData = unknown,
  TError = unknown,
  TSelected = TData,
  TQueryKey extends QueryKey = QueryKey,
> {
  /** Stable cache key for the query. */
  queryKey: TQueryKey;
  /** Function that loads query data (accepts zero-arg, ServiceQueryUtils, and DataTag-branded v2 queryFns). */
  queryFn: (context: IslandQueryFunctionContext<TQueryKey>) => Promise<TData> | TData;
  initialData?: TData;
  initialDataUpdatedAt?: number;
  enabled?: boolean;
  staleTime?: number;
  gcTime?: number;
  select?: (data: TData) => TSelected;
  onError?: (error: TError) => void;
  refetchInterval?: number | false;
  refetchIntervalInBackground?: boolean;
  /** Controls refetch behavior on component mount (used by StreamQuerySSRUtilsPlugin: `'always'`). */
  refetchOnMount?: boolean | 'always';
  /** Structural sharing toggle or comparator (used by oRPC v2 `createStructuralSharing`). */
  structuralSharing?: boolean | ((oldData: unknown, newData: unknown) => unknown);
}
```

- Widen `useIslandQuery`, `useIslandSuspenseQuery`, `useQuery`, and `useSuspenseQuery` to accept `<TData = unknown, TError = unknown, TSelected = TData, TQueryKey extends QueryKey = QueryKey>` (defaulted 4th parameter = 100% backward-compatible for callers providing 0–3 explicit type arguments).
- Fix `useInfiniteQuery` and `useSuspenseInfiniteQuery` (`packages/fresh/src/application/query/hooks.ts:228,239`) to return `IslandInfiniteQueryResult<TData, TError, TPageParam>` (restoring the dropped `TPageParam` generic).
- Update `ServiceProcedureQueryResult<TOutput>` (`packages/sdk/src/ports/service-query-utils.ts:93-113`) in S1 to expose optional `readonly refetchOnMount?: boolean | 'always'` and `readonly structuralSharing?: boolean | ((oldData: unknown, newData: unknown) => unknown)`.

---

### 6. Integration with RFCs 0010, 0011, 0012 & companion issues (`#2618`, `#2712`, `#2714`, `#2715`, `#2717`) (**derived**)

1. **RFC 0011 (`@netscript/sdk/in-process`) & RFC 0012 (`createRouterClientTransport`) SSR loaders:**
   - Server route loaders construct a server service client using RFC 0011's `createInProcessServiceLink({ app })` (when HTTP-edge behavior, `Set-Cookie`, or raw routes matter) or RFC 0012's `createRouterClientTransport(startedService)` (high-fan-out loaders or streaming `eventIterator` procedures, avoiding HTTP framing overhead — 5.6×–7.2× faster per RFC 0012), then pass it to `createServiceQueryUtils(serverClient, { prefix: 'orders', ssrStreaming: 'server', serializer })`.
   - **Key-parity invariant:** The server `createServiceQueryUtils` and browser `createServiceQueryUtils` MUST share the **same `prefix`**, the **same `serializer`**, and the **same RFC 0001 contribution partition tuple** (transport differs — in-process on server vs HTTP `RPCLink` on browser — while cache keys remain byte-for-byte identical!).
   - **Measured transport note (Probe P2a):** For `streamedOptions` with `settleOnFirstData: true`, `createRouterClient` (RFC 0012) avoids invoking the generator body altogether (`opened=0`), whereas HTTP `RPCLink`→`RPCHandler` (RFC 0011 / HTTP) opens the handler (`httpHandlerCalls=1`) and immediately cancels it cleanly (`httpFinallyRan=true`). Both settle to `[]` with zero leaks.
2. **`#2618` (Vite SSR server-only discovery):**
   - Server-only client factories (binding Aspire service discovery env vars, `createInProcessServiceLink`, or `createRouterClientTransport`) MUST stay in `(_server)/` or server-only modules imported by route loaders, while browser islands import **only** the public browser client + shared `QueryDataSerializerOptions` from `(_shared)/`.
   - `@netscript/fresh/query` and `@netscript/sdk/query-client` remain 100% browser-safe (zero `node:*`, `@netscript/kv`, or `@netscript/logger` edges — verified by `packages/sdk/tests/query/define-services-browser-import_test.ts`).
3. **RFC 0010 (`<Partial name="main">`, `<FrontendZone>`, hydration budgets):**
   - Probe P1e verified Fresh 2.3.3 `?fresh-partial=true` (`<script id="__FRSH_STATE_...">`) round-trips codec-tagged `DehydratedState` identically to full-document SSR.
   - Because `<HydrationBoundary>` defers updates for already-cached queries to `useEffect` (while hydrating brand-new queries synchronously in `useMemo`), swapping a `<Partial name="main">` updates shared browser-tab queries safely without breaking sibling islands outside the partial.
   - Hydration payload budget: eliminating the double-payload (`initialData` + `dehydratedState`) anti-pattern cuts serialized SSR HTML weight in half for resource-slice routes.
4. **Companion oRPC v2 RFCs:**
   - **`#2714` (`SignalSyncHandlerPlugin` / `Timeout*`):** Composes directly with `createSsrQueryClient({ signal: ctx.req.signal, deadlineMs })` — aborting the SSR client cancels the HTTP/in-process fetch and notifies the server handler via `SignalSyncHandlerPlugin` without leaving orphan server work.
   - **`#2715` (`CookieJarLinkPlugin`):** When SSR calls a downstream service over HTTP with cookie forwarding, the `CookieJarLinkPlugin` instance MUST be scoped per-request alongside `createSsrQueryClient` (never module-global) to prevent cross-request cookie leakage.
   - **`#2717` (`BatchLinkPlugin`):** `Promise.all([qc.prefetchQuery(...), qc.prefetchQuery(...)])` inside `withSsrQueryClient` naturally batches unary SSR prefetches into a single HTTP batch request while keeping streamed/live procedures excluded from batching.
   - **`#2712` (Auto-MCP RFC):** Shares the same contract/procedure metadata layer; read-only procedures annotated for query caching stay cleanly orthogonal to MCP tool projection.

---

### 7. Canonical decision matrix (`initialData` vs full dehydration vs live/streamed vs Durable Streams) (**derived**)

| Scenario | Recommended pattern | Server cost / HTML payload | Live updates / client behavior |
| --- | --- | --- | --- |
| **Single query, JSON/Fresh-native data, one island** | `initialData` + `initialDataUpdatedAt` via island props | Lowest — zero server `QueryClient`, zero dehydrated metadata envelope | Fresh for `staleTime` (`30s`), then normal client refetch |
| **Multiple queries, sibling islands sharing cache, infinite queries, or custom `QueryDataSerializerOptions` value objects** | `withSsrQueryClient` + `dehydrateQueryClient` + `<QueryIsland><HydrationBoundary state={...}>` (or `<QueryHydrationScript>`) | One serialized `DehydratedState` (`codec: 'orpc-rpc-json-v2'`) shared across all islands | Sync first paint (SSR + client), shared cache dedup & mutation invalidation across islands |
| **SSR-rendered latest snapshot + server-pushed updates (single-client RPC stream)** | `liveOptions` inside `withSsrQueryClient({ deadlineMs })` + `StreamQuerySSRUtilsPlugin` (`ssrStreaming: 'auto'`) | Awaits chunk #1 on SSR, closes stream cleanly, hydrates chunk #1 into HTML | Instant chunk #1 paint + automatic `refetchOnMount: 'always'` stream reopen on client |
| **Append-only chunk/token stream (AI output, log tail)** | `streamedOptions` + `StreamQuerySSRUtilsPlugin` (or client-only `enabled` after mount) | Settles on connect as `[]` (0 chunks pulled on SSR) | Opens stream on client mount (`refetchMode: 'reset' \| 'append'`, `maxChunks`) |
| **Multi-client fan-out, durable replay/resume, local SQL-like relational queries, or offline sync** | Durable Streams + TanStack DB `useLiveQuery` (`@netscript/fresh/query`) | Optional initial snapshot; stream offset managed by `StreamDB` | Persistent resumable stream with reactive collection joins (`liveOptions` does **not** replace `useLiveQuery`) |

> **Prohibited anti-pattern (double payload):** Never return **both** `initialData` and `dehydratedState` for the **same query** from a route loader. Pick **either** `initialData` + `initialDataUpdatedAt` **or** `dehydratedState` + `<HydrationBoundary>`. Slice S5 removes this anti-pattern from `packages/cli/src/kernel/assets/resource-slice/(_shared)/resource-loaders.ts.template` (and `embedded.generated.ts`) and `docs/site/tutorials/live-dashboard/04-definePage-QueryIsland.md` (preserving `packages/cli/e2e/.../island-hydration-observation.ts` key observation for the scaffolded route).

---

### 8. Doctrine, JSR, and Fitness Gate compliance (**source-inspected** & **derived**)

| Check | Rule / Target | Planned impact | Arch-debt impact |
| --- | --- | --- | --- |
| **Archetypes** | `@netscript/sdk` (Archetype 2 — Keep), `@netscript/fresh` (Archetype 4 — Keep), `@netscript/cli` (Archetype 6 — Keep) | Strict adherence; zero layer inversions (F-1). | None |
| **F-5 export surface** | `@netscript/fresh/server` ≤ 20; lean subpaths | `@netscript/fresh/server`: **+0** (stays `20/20`). `@netscript/sdk/query-client`: **+3 types** in S3 (`QueryDataSerializerHandler`, `QueryDataSerializerOptions`, `SsrStreamingMode`), `+0` runtime exports. `@netscript/fresh/query`: **+5** in S2 (`createSsrQueryClient`, `withSsrQueryClient`, `SsrQueryClient`, `SsrQueryClientOptions`, `IslandQueryFunctionContext`), **+3 types** in S4 (`DehydratedStateCodec`, `DehydrateQueryClientOptions`, `HydrateFromDehydratedOptions`). | None |
| **F-6 JSR slow types** | `--isolatedDeclarations` clean (`deno publish --dry-run`) | All new exports use explicit parameter/return annotations and package-owned interfaces; zero `any`. | None |
| **F-15 / AP-14 / RFC 0001** | Zero `@orpc/*` public re-exports | `RPCJsonSerializer`, `StreamQuerySSRUtilsPlugin`, `createHydrationOptions`, `createStructuralSharing` stay strictly private behind package-owned SDK/Fresh options. | None |
| **F-16 folder cardinality** | ≤ 12 immediate children per folder | `packages/fresh/src/application/query/` stays **12/12** (`createSsrQueryClient`/`withSsrQueryClient` go in `query-client.ts`); `packages/sdk/src/ports/` stays **12/12** (`QueryDataSerializer*` go in `service-query-utils.ts`); new tests go under `tests/`. | None |
| **AP-11 hidden globals** | Eliminate process-global mutable server state | Fixes active SSR singleton leak in `<QueryIsland>`/`<HydrationBoundary>`, adds `createSsrQueryClient`/`withSsrQueryClient`, hardens `getIslandQueryClient()` fail-closed on SSR in `0.1.0`. | Reduces existing risk |
| **Browser import hygiene** | Zero `node:*`, `@netscript/kv`, `@netscript/logger` in browser-shared modules | Pure Web Platform `AbortController`/`AbortSignal.any` + Preact `QueryClientContext` (zero `node:async_hooks`); verified by `define-services-browser-import_test.ts`. | None |

---

### 9. Phased implementation slice decomposition (**derived**)

> **Release gate reminder:** Phase A (`S1`–`S2`) targets `0.0.11` on current `@orpc/*@^1.16.6` and is unblocked immediately upon RFC acceptance. Phase B (`S3`–`S5`) is prototyped on `chore/orpc-v2-shadow` (RFC 0013 Phase 1) and cuts over in `0.1.0` **only after BOTH `@orpc/*@2.0.0` GA AND Prisma ORM 8 stable + DB overhaul (`#313`) land**. Child issues will be filed with `Part of #2713` and dependency links upon RFC acceptance.

| Slice | Phase / Target | Blocked by | Scope & primary files | Proving gates |
| --- | --- | --- | --- | --- |
| **S1** | Phase A (`0.0.11`, v1 `^1.16.6`) | RFC acceptance | **SDK v2 query aliases, contribution partition parity & `#1245` `clientKey` fix:** Add `streamedKey`/`streamedOptions`/`liveKey`/`liveOptions`/`fnOptions` aliases + `refetchOnMount`/`structuralSharing` fields in `packages/sdk/src/ports/service-query-utils.ts` and `packages/sdk/src/query-client/create-service-query-utils.ts`; update `wrapContributionAwareUtils` for v2 + v1 names; widen `NetScriptQueryClientOptions.retry` (`number \| boolean`) in `query-client-factory.ts`; deprecate `path`/`queryPath` in JSDoc; fix `props !== undefined` in `packages/sdk/src/query/query-factory.ts:236` (`#1245`). | Scoped `run-deno-{check,test,lint,fmt}.ts` on `packages/sdk`, `define-services-browser-import_test.ts`, `client-contribution-cache-query_test.ts`, new S1 partition + `clientKey` tests, `quality:scan`, `arch:check`, `publish:dry-run`. |
| **S2** | Phase A (`0.0.11`, v1 `^1.16.6`) | S1 | **Fresh per-request SSR `QueryClient`, leak fix, sync `<HydrationBoundary>` & widened `IslandQueryOptions`:** Add `createSsrQueryClient`/`withSsrQueryClient` in `packages/fresh/src/application/query/query-client.ts`; fix SSR singleton leak via Preact `QueryClientContext` + per-render fallback in `query-island.tsx` and `hydration-script.tsx`; upgrade `<HydrationBoundary>` to split render/effect hydration; add one-time SSR deprecation warning in `getIslandQueryClient()` and migrate `ServiceShowcaseLab.tsx` + `tutorial-examples_type.tsx`; widen `IslandQueryOptions` with `TQueryKey` generic + fix `hooks.ts:228,239` `TPageParam` (`#1245`); update `hydration-script.test.tsx`. | Scoped `run-deno-{check,test,lint,fmt}.ts` on `packages/fresh`, new SSR concurrency leak regression test, sync `<HydrationBoundary>` SSR + malformed-state tests, `IslandQueryOptions` type-fixture tests, `query-hydration-age_browser.ts`, `quality:scan`, `arch:check`, `publish:dry-run`. |
| **S3** | Phase B (`chore/orpc-v2-shadow` → `0.1.0`) | S1, RFC 0013 Phase 2 (`#2672`), Prisma 8 (`#313`) | **SDK oRPC v2 native hydration, `StreamQuerySSRUtilsPlugin`, structural sharing & `prefix` migration:** Add `QueryDataSerializerHandler`/`Options` to `packages/sdk/src/ports/service-query-utils.ts`; switch `createServiceQueryUtils` to `createRouterUtils` with `prefix`, `ssrStreaming: 'auto' \| 'server' \| 'client' \| false`, and `serializer`; remove deprecated `experimental_*`/`queryFnOptions`/`refetchMode: 'replace'`/`path`/`queryPath`; migrate `defineServices()` to `queryPrefix ?? key`; add `hydration?: boolean \| QueryDataSerializerOptions` + internal `WeakMap` metadata to `createNetScriptQueryClient`. | Shadow CI + `0.1.0` scoped SDK gates, v2 `StreamQuerySSRUtilsPlugin` + `createStructuralSharing` + `BigInt`/`Date` serialized key + `prefix` + contribution-partition tests, `define-services-browser-import_test.ts`, `publish:dry-run`. |
| **S4** | Phase B (`chore/orpc-v2-shadow` → `0.1.0`) | S2, S3 | **Fresh codec-tagged oRPC v2 hydration & fail-closed SSR `getIslandQueryClient()`:** Add `codec?: 'orpc-rpc-json-v2'` to `DehydratedState` and `serializer` options to `dehydrateQueryClient`, `hydrateFromDehydrated`, `HydrationBoundaryProps`, `SsrQueryClientOptions`; enforce atomic codec validation & single-pass deserialization (preserving legacy untagged plain states including `null` and `{ json: 123 }`); harden `<QueryHydrationScript>` escaping (`<`, `>`, `\u2028`, `\u2029`); flip `getIslandQueryClient()` SSR guard from warn to fail-closed `throw` (fully resolving `#1245`). | Shadow CI + `0.1.0` scoped Fresh gates, real Fresh 2.3.3 full-document `boot()` + `?fresh-partial=true` round-trip tests, codec mismatch & attack tests, Deno sanitizer-clean SSR stream cancellation tests (`#2298`), fail-closed `getIslandQueryClient()` SSR test, `publish:dry-run`. |
| **S5** | Phase B (`chore/orpc-v2-shadow` → `0.1.0`) | S4, RFC 0011 (`#451`), RFC 0012 (`#2671`), RFC 0010 (`#922`) | **In-process SSR integration, CLI scaffold cleanup & documentation:** Add end-to-end RFC 0011/0012 in-process SSR loader + `#2618` server-only discovery + RFC 0010 `<Partial name="main">` hydration tests; remove double-payload (`initialData` + `dehydratedState`) from `packages/cli/src/kernel/assets/resource-slice/(_shared)/resource-loaders.ts.template` (and regenerate `embedded.generated.ts`, updating `render-resource-slice_test.ts` and `island-hydration-observation.ts` if needed); update `docs/site/web-layer/query.md`, `docs/site/web-layer/query-bridge.md`, `docs/site/tutorials/live-dashboard/04-definePage-QueryIsland.md`, and `docs/site/tutorials/live-dashboard/05-live-stream.md`. | Scoped Fresh + CLI check/test/lint/fmt, `deno task doc:lint`, `deno task e2e:cli run scaffold.runtime --cleanup --format pretty`. |

## Drawbacks

1. **Two-phase coordination:** Splitting Phase A (`0.0.11`) from Phase B (`0.1.0`) introduces a temporary deprecation window for `experimental_*`, `path`/`queryPath`, and SSR `getIslandQueryClient()` warnings. This is strictly preferable to leaving an active SSR cross-request data leak open until both oRPC v2 GA and Prisma ORM 8 (`#313`) land.
2. **Explicit `codec` metadata field on `DehydratedState`:** Adds one small string property (`"codec":"orpc-rpc-json-v2"`) to dehydrated envelopes. The alternative (raw `createHydrationOptions()` without a discriminator) silently corrupts plain values to `undefined` and throws on `null` (Probe P1c).
3. **Slight `HydrationBoundary` strictness increase in S2:** Because `<HydrationBoundary>` validates `state` synchronously during render (instead of deferring to client-only `useEffect`), synthetic invalid fixtures passed during SSR (such as `hydration-script.test.tsx:8`) fail immediately rather than being silently ignored during `renderToString`. That fail-fast behavior is desirable in production.
4. **Upstream beta churn risk before GA:** `@orpc/tanstack-query@2.0.0-beta.53` is still pre-GA; `StreamQuerySSRUtilsPlugin` or `settleOnFirstData` behavior (especially `streamedOptions` connect-only `[]`) could evolve before `2.0.0` GA. Keeping Phase B on `chore/orpc-v2-shadow` with our P1–P4 probes running in shadow CI isolates `main` from beta churn.

## Rationale and alternatives

1. **Why codec-tagged `DehydratedState` over raw `createHydrationOptions()` or duck-typing `{ json, meta }`?**
   - Raw `createHydrationOptions()` failed Probe P1c (silent `undefined` corruption of `"hello"`/`{ id: 1 }`, `TypeError` on `null`).
   - Duck-typing `'json' in value` breaks valid user data like `{ json: 123 }` and risks double-deserialization if `QueryClient` also configures `defaultOptions.hydrate`.
   - An explicit `codec: 'orpc-rpc-json-v2'` envelope is unambiguous, versionable, fails closed on unknown future codecs, and keeps `{ json: 123 }` intact on legacy untagged states.
2. **Why Preact `QueryClientContext` + per-render SSR fallback over `node:async_hooks` (`AsyncLocalStorage`)?**
   - `@netscript/fresh/query` is imported directly by browser islands; adding `node:async_hooks` would either break browser bundles or force splitting `@netscript/fresh/query` into separate server/client subpaths (violating F-5 and user ergonomics).
   - Probe P1e empirically proved Fresh 2.3.3 preserves Preact `QueryClientContext` into server-rendered islands natively, giving zero-leak isolation with 100% Web-Platform primitives.
3. **Why NOT enable pending-`Promise` SSR streaming in Fresh 2.3.3?**
   - Probe P1d proved Fresh 2.3.3 `jsonify` serializes `Promise` as `{}`, which `normalizeDehydratedQuery` rejects. Attempting to fake it would silently drop queries or require invasive custom Fresh bundler forks. Settled-query dehydration + `StreamQuerySSRUtilsPlugin` works natively on unmodified Fresh 2.3.3.
4. **Why NOT expose a v1-emulated `prefix` or no-op `serializer` option in `0.0.11`?**
   - Emulating `prefix: 'orders'` via v1 `path: ['orders']` would silently change runtime cache keys from `[['orders', 'list'], ...]` in `0.0.11` to `['orders', ['list'], ...]` in `0.1.0`. Accepting a `serializer` option that does nothing on v1 violates NetScript Axiom A2 (simple, honest boundaries). Both options land cleanly in S3 (`0.1.0`) when backed by real oRPC v2 behavior.
5. **What is the impact of not doing this?**
   - Concurrent Fresh 2.3.3 SSR traffic continues risking cross-request cache pollution through `getIslandQueryClient()`; `<QueryHydrationScript>` crashes on `BigInt` and loses `Date`/`Map`/`Set`/`URL`; `IslandQueryOptions` continues rejecting typed `ServiceQueryUtils` options; and `0.1.0` oRPC v2 cut-over breaks contribution partitioning on streamed/live procedures while leaving SSR streams uncancelled.

## Breaking changes and migration

**Phase A (`0.0.11`, slices S1–S2): Non-breaking** (purely additive, except that malformed `DehydratedState` passed to `<HydrationBoundary>` now throws `TypeError` during SSR instead of silently failing only in browser `useEffect`).

**Phase B (`0.1.0`, slices S3–S5): Breaking** (aligned with oRPC v2 GA + Prisma ORM 8 `#313`; tracking PRs for S3–S5 carry the `breaking` label):

| Breaking change (`0.1.0`) | Affected callers | Automated / manual migration |
| --- | --- | --- |
| `getIslandQueryClient()` throws on SSR (`isServerRuntime()`) | Server code calling `getIslandQueryClient()` directly | Warned throughout `0.0.11`. Replace with `createSsrQueryClient()`/`withSsrQueryClient()` in route loaders and `<QueryIsland><HydrationBoundary>` or `useQueryClient()` in islands. |
| Removal of `experimental_streamedKey`/`Options`, `experimental_liveKey`/`Options`, `queryFnOptions`, and `refetchMode: 'replace'` | Callers still using v1 streamed/live names | Aliases shipped in `0.0.11` (S1). Rename to `streamedKey`/`Options`, `liveKey`/`Options`, `fnOptions`; replace `refetchMode: 'replace'` with a custom buffering `queryFn` (RFC 0013 §2.2). |
| `CreateServiceQueryUtilsOptions.path` & `DefineServiceConfig.queryPath` replaced by `prefix` / `queryPrefix` (`string`) | Callers passing `path`/`queryPath` or manually indexing `queryKey[0]` / using `toClientKeyPrefix(resource, action)` against `createServiceQueryUtils` | Migrate `path: ['orders']` → `prefix: 'orders'`, `queryPath: ['orders']` → `queryPrefix: 'orders'`. Use `queryUtils.orders.list.key()` for procedure invalidation (`toClientKeyPrefix('orders')` still works for whole-service invalidation). |
| `dehydrateQueryClient` defaults to `codec: 'orpc-rpc-json-v2'` | Custom hand-rolled hydrators calling raw TanStack `hydrate()` on `dehydrateQueryClient()` output without `createNetScriptQueryClient()` | Use `hydrateFromDehydrated()` / `<HydrationBoundary>` (or `createNetScriptQueryClient({ hydration: true })`), or pass `{ codec: 'plain' }` explicitly if interoperating with a plain non-oRPC client. |

## Prior art

- **TanStack Query v5 SSR (`@tanstack/preact-query` `HydrationBoundary` & `@tanstack/query-core` `hydration.ts`):** Split render/effect hydration (sync `useMemo` for new queries, `useEffect` for newer updates on existing queries) prevents both first-paint flash and cross-component render-phase update bugs.
- **oRPC v2 TanStack Query integration (`@orpc/tanstack-query@2.0.0-beta.53`):** `createHydrationOptions`, `StreamQuerySSRUtilsPlugin`, `createStructuralSharing`, serialized input keys + `inputMeta`, and `createRouterUtils` with `prefix` and `plugins`.
- **NetScript companion RFCs:** [RFC 0001](0001-sdk-client-contributions.md) (contribution cache partitioning & zero upstream re-exports), [RFC 0010](0010-frontend-contribution.md) (`<Partial>` & secret redaction), [RFC 0011](0011-in-process-service-link.md) & [RFC 0012](0012-orpc-router-client-pipeline.md) (in-process server transports), [RFC 0013](0013-orpc-v2-readiness.md) (phased v1→v2 cut-over strategy).

## Unresolved questions

1. **`getIslandQueryClient()` in `0.0.11` (warn vs immediate throw):** Default proposal (D4) logs a one-time warning in `0.0.11` and throws in `0.1.0` so downstream apps migrating from `0.0.10` (which followed the old `04-definePage-QueryIsland.md` tutorial!) get one release cycle to migrate without sudden SSR crashes. Confirm during RFC review whether the owner prefers immediate fail-closed `throw` in `0.0.11` instead (a 3-line toggle with no API signature change).
2. **Upstream GA confirmation of `streamedOptions` `settleOnFirstData` behavior:** Verify on `chore/orpc-v2-shadow` whether `@orpc/tanstack-query@2.0.0` GA keeps `streamedOptions` connect-only (`[]`) or adds an option to pull chunk #1; Probe P2a runs automatically in shadow CI to detect any drift.
3. **`definePage().withSsrQueryClient()` ergonomics:** Decide post-S5 whether a convenience builder method on `definePage()` is warranted or whether composing `withSsrQueryClient` inside `.withResource()` keeps `@netscript/fresh/server` (currently at 20/20 exports, F-5 cap) cleaner.

## Future possibilities

- **Contract-driven query defaults (`ContractOptionsUtilsPlugin` / `TanstackQueryMetaPlugin`):** `@orpc/tanstack-query@2.0.0-beta.53` ships contract metadata plugins (`tanstackQuery` meta) that could let NetScript contracts declare default `staleTime` or `refetchOnMount` alongside RFC 0013 `policyMeta` in a post-`0.1.0` RFC.
- **Pending-`Promise` streaming SSR:** If Fresh 3.x / Nitro 3 introduces native streaming `Promise` serialization across island boundaries, `DehydratedStateCodec` can introduce a backward-compatible successor codec (`'orpc-rpc-json-v2-stream'`) without breaking `0.1.0` clients.
- **DevTools / Aspire observability integration:** Recording SSR `withSsrQueryClient` prefetch timings, query counts, and `deadlineMs` aborts as OpenTelemetry spans tied to RFC 0012's unified `requestId`.
