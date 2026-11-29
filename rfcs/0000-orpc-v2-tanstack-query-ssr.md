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

> **Status: Draft (`rfc: 0000`).** Tracking issue: [#2713](https://github.com/rickylabs/netscript/issues/2713). Every statement about current NetScript, Fresh, TanStack Query, or oRPC behavior below is tagged as **source-inspected** (baseline `origin/main` `a5eb5e661373af2d78d26b7458dd9981f6575aff`, Deno `2.9.8`, `@orpc/*@^1.16.6`, `@tanstack/query-core@^5.108.4`, `@tanstack/preact-query@^5.108.4`, `@fresh/core@^2.3.3`) or **measured** (verified against real `@orpc/tanstack-query@2.0.0-beta.53`, `@orpc/client@2.0.0-beta.53`, `@orpc/server@2.0.0-beta.53`, `@tanstack/query-core@5.108.4`, `@tanstack/preact-query@5.108.4`, and `@fresh/core@2.3.3` via version-selectable drift runner `.llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/probes/run-ga-drift.ts --orpc-version 2.0.0-beta.53` executing `.llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/probes/v2-tanstack-query-ssr-probes.ts` with `--sanitize-ops --sanitize-resources`: `17 passed | 0 failed`, zero leaks, zero leftover temp maps, zero edits to `packages/`, `plugins/`, `deno.json`, or `deno.lock`); target APIs, contracts, and phased slices are tagged as **derived**.
>
> **Roadmap & release gate:** Phase A (`0.0.11`, slices S1–S2) ships on current `@orpc/*@^1.16.6`. Phase B (slices S3–S5) prototypes on `chore/orpc-v2-shadow` once S1–S2 and the shadow branch are ready, and merges into `main` for `0.1.0` **only after BOTH oRPC v2 GA AND Prisma ORM 8 stable + DB overhaul ([#313](https://github.com/rickylabs/netscript/issues/313)) land**.
>
> **Companion RFCs and issues:** [RFC 0010](0010-frontend-contribution.md) (`#922`, frontend contribution & `<Partial>`/`<FrontendZone>` + `@netscript/fresh/plugins` redaction), [RFC 0011](0011-in-process-service-link.md) (`#451`, in-process fetch-link transport), [RFC 0012](0012-orpc-router-client-pipeline.md) (`#2671`, oRPC-native procedure pipeline & router client), [RFC 0013](0013-orpc-v2-readiness.md) (`#2672`, oRPC v2 readiness & migration strategy); coordinated with `#1245`, `#2618`, `#2712`, `#2714`, `#2715`, and `#2717`. Upstream oRPC references `#2298` (SSR stream cancellation) and `#2305` (type-aware structural sharing) refer to upstream `middleapi/orpc` issues/PRs.

## Summary

`@netscript/sdk` and `@netscript/fresh` currently bridge oRPC v1 (`^1.16.6`) into TanStack Query v5 (`^5.108.4`) with bare JSON dehydration, a `useEffect`-only `<HydrationBoundary>`, no request-scoped SSR `QueryClient` lifecycle, and an **active SSR cross-request singleton leak** because Fresh 2.3.3 server-renders island internals while `<QueryIsland>` and `<HydrationBoundary>` fall back to module-scoped `getIslandQueryClient()` (**source-inspected** & **measured**). Upstream `@orpc/tanstack-query@2.0.0-beta.53` introduces `createHydrationOptions({ serializer })`, `StreamQuerySSRUtilsPlugin`, SSR stream cancellation (upstream oRPC `#2298`), serialized input keys, and type-aware structural sharing (upstream oRPC `#2305`), while empirical probes against real Fresh 2.3.3 reveal five traps that naive adoption would ship into production: (1) raw `createHydrationOptions()` silently turns legacy plain strings/objects into `undefined`, throws `TypeError` on `null`, and silently leaves missing/disabled named serializer handler tags as raw wire strings; (2) Fresh 2.3.3 `jsonify` strips custom class prototypes and converts pending `Promise`s into `{}` (rejected by `normalizeDehydratedQuery`), while `RPCJsonSerializer` built-ins cover 8 named types (not `RegExp`, `Uint8Array`, `-0`, or default-omitted `undefined` object properties); (3) `StreamQuerySSRUtilsPlugin` settles `streamedOptions` on connection with `[]` (zero chunks pulled) whereas `liveOptions` awaits chunk #1 (and rejects empty streams), and reads `settleOnFirstData` at the top level of options (not inside `fnOptions`); (4) TanStack Query's `environmentManager.isServer()` is hardcoded `true` whenever `"Deno" in globalThis`, even with `window` shimmed; and (5) `gcTime: 0` on an observer-less SSR `QueryClient` evicts fast queries while slower siblings run in `Promise.all`. This RFC specifies a two-phase, F-5/F-7/F-14/F-15/F-16 doctrine-clean design (**derived**) placing new SSR and hydration exports on dedicated ≤ 20-export subpaths (`@netscript/fresh/query/ssr` and `@netscript/sdk/query-client/hydration`) with **0 standalone `deno doc --lint` diagnostics**, **+0 growth** and **0 new per-entrypoint doc-lint diagnostic identities** on all existing barrels, and zero new `arch-debt.md` entries: **Phase A (`0.0.11`)** ships package-owned structural `SsrQueryClient` / `createSsrQueryClient` / `withSsrQueryClient` (`gcTime: Infinity`, validated `deadlineMs`, full TanStack 5.108.4 execution-surface + microtask-invocation abort guards, reentrant `dispose()`/`[Symbol.asyncDispose]()` caching its promise before abort dispatch and awaiting client-observable cooperative cleanup), S2 outbound SSR sanitization (scrubbing retained failure fields, omitting `meta`, and strictly rejecting `{ includeMutations: true }` on `SsrQueryClient`), unconditional-hook Preact `QueryClientContext` propagation inside `<QueryIsland>` and `<HydrationBoundary>`, fail-closed SSR `throw` on `getIslandQueryClient()` (closing `#1245` with zero F-14 `console.*` debt and migrating first-party callers & current docs in S2), split render/effect `<HydrationBoundary>` with per-`(client, source)` bounded LRU/FIFO mutation deduplication surviving both `A → B → A` revisits and `clientA → clientB` client switches, zero-break inline overloaded island query hooks, v2 `streamed*`/`live*`/`fnOptions` aliases with updated contribution partitioning, and the `#1245` `clientKey` falsy-input fix; **Phase B (`chore/orpc-v2-shadow` → `0.1.0`)** wires pre-flight atomic codec-tagged `DehydratedState` (`codec: 'orpc-rpc-json-v2'`) failing closed on missing/disabled/incompatible named handlers, `@netscript/sdk/query-client/hydration` (`defineQueryDataSerializerHandler`, `getQueryClientHydrationConfig`, `ssrStreaming: 'auto' | 'server' | 'client' | false`), `path` → `prefix` migration, RFC 0010/0011/0012 in-process SSR & raw-input redaction integration, and CLI single-query scaffold cleanup removing dead double payloads.

## Motivation

### 1. Active SSR cross-request cache leak today (**source-inspected** & **measured**)

`packages/fresh/src/application/query/query-client.ts:9-12` states that *"Fresh islands hydrate on the client — they do not server-render through this code path."* That assumption is false in Fresh 2.3.3:

- `@fresh/core@2.3.3/src/runtime/server/preact_hooks.ts:303` renders island component trees synchronously on the server to produce initial HTML.
- `getIslandQueryClient()` (`packages/fresh/src/application/query/query-client.ts:34-50`) creates a process-global module singleton with **no SSR guard** despite its `@throws` JSDoc (`query-client.ts:26-27`, tracked in `#1245`).
- Both `<QueryIsland>` (`packages/fresh/src/application/query/query-island.tsx:45`) and `<HydrationBoundary>` (`packages/fresh/src/application/query/hydration-script.tsx:61`) unconditionally execute `queryClient ?? getIslandQueryClient()` without reading Preact `QueryClientContext`.
- Consequently, any island using `useInitialQueryData` (`packages/fresh/src/application/query/hooks.ts:135`) or manual render-time `hydrateFromDehydrated(getIslandQueryClient(), ...)` (shipped in `packages/fresh/tests/fixtures/route-binding-browser/routes/examples/(_islands)/ServiceShowcaseLab.tsx:38` and taught in `docs/site/tutorials/live-dashboard/04-definePage-QueryIsland.md:286`) writes Request A's tenant/user data into the process-global server singleton, where Request B reads it during concurrent SSR (**measured**, Probe P5a).

Fixing this leak does **not** require waiting for oRPC v2 GA — it lands in Phase A (`0.0.11`, S2).

### 2. Serializer fractures, silent data corruption & bounded fidelity (**source-inspected** & **measured**)

NetScript currently has two SSR dehydration transport channels with incompatible type fidelity:

- **Fresh 2.3.3 island props (`@fresh/core@2.3.3/src/jsonify/stringify.ts` & `parse.ts`):** natively preserves JS built-ins tested in Probe P1a (`Date`, `BigInt`, `Set`, `Map`, `URL`, `RegExp`, `Uint8Array`, `NaN`, `Infinity`, `-Infinity`, `-0`, `undefined`), **but** strips custom class prototypes (`DecimalAmount` → plain object), turns `Error` into `{}`, and turns `Promise` into `{}` (which `normalizeDehydratedQuery` at `packages/fresh/src/application/query/hydration.ts:110` rejects with `TypeError`, Probe P1d).
- **`<QueryHydrationScript>` (`packages/fresh/src/application/query/hydration-script.tsx:73-75`):** uses raw `JSON.stringify(state).replaceAll('<', '\\u003c')`, which **throws `TypeError` on `BigInt`** and degrades `Date` → ISO string, `Set`/`Map` → `{}`, `URL` → string, `NaN`/`Infinity` → `null`, and drops `undefined` (**measured**, Probe P1a).

Upstream `@orpc/tanstack-query@2.0.0-beta.53` ships `createHydrationOptions({ serializer: new RPCJsonSerializer(...) })` so TanStack `dehydrate`/`hydrate` encodes `state.data` into pure-JSON `{ json, meta }`. However, Probes P1c and P1f measured three traps if `createHydrationOptions()` is adopted naively:

- **Silent mismatch corruption & missing-handler wire leaks (P1c):** Hydrating an un-encoded legacy `DehydratedState` (e.g., `data: "hello"`, `data: { id: 1 }`, or `data: null`) into a `QueryClient` with raw `createHydrationOptions()` **silently turns `"hello"` and `{ id: 1 }` into `undefined`** and **throws `TypeError` on `null`** because `RPCJsonSerializer.deserializeJson` reads `serialized.json` unconditionally. Conversely, hydrating oRPC-encoded state into a plain `QueryClient` leaks `{ json, meta }`, and omitting or disabling a custom/built-in named handler silently returns the raw wire value (e.g. `"10.00"`) without error. Duck-typing `'json' in data` breaks legitimate user data shaped `{ json: 123 }`.
- **Non-atomic partial mutation on custom decode failures (P1c):** Running `deserializeData` lazily inside TanStack's `hydrate()` loop allows Query 0 to enter the cache before a custom handler's `deserialize()` throws on Query 1 — violating NetScript's atomic validation guarantee (`packages/fresh/tests/query-hydration_test.ts:29`).
- **Bounded built-in fidelity (P1f):** `@orpc/client@2.0.0-beta.53` `RPCJsonSerializer` ships 8 built-in named handlers (`undefined`, `bigint`, `date`, `nan`, `infinity`, `url`, `set`, `map`) and defaults `omitUndefinedProperties: true`; `RegExp`, `Uint8Array`, `-0`, and own `{ k: undefined }` properties are **not** preserved by default over JSON unless configured via `omitUndefinedProperties: false` or custom named `handlers`.

### 3. `HydrationBoundary` first-paint flash, missing SSR lifecycle & eviction hazard (**source-inspected** & **measured**)

- `HydrationBoundary` (`packages/fresh/src/application/query/hydration-script.tsx:63-68`) currently hydrates exclusively inside `useEffect`, which never runs during SSR or the initial browser render pass — forcing docs (`docs/site/web-layer/query-bridge.md:262-265`) to recommend the unsafe `hydrateFromDehydrated(getIslandQueryClient(), state)` render workaround.
- No `createSsrQueryClient` / `withSsrQueryClient` lifecycle helper exists in `@netscript/fresh/query`, so route loaders construct bare `createNetScriptQueryClient()` instances (`packages/cli/src/kernel/assets/resource-slice/(_shared)/resource-loaders.ts.template:9`) without request `AbortSignal`, deadline validation, or disposal cleanup. Moreover, setting `gcTime: 0` on an observer-less SSR `QueryClient` **evicts fast queries while slower siblings are still running in `Promise.all`** (**measured**, Probe P5c).
- `StreamQuerySSRUtilsPlugin` in `@orpc/tanstack-query@2.0.0-beta.53` behaves **asymmetrically** across `streamedOptions` (connect-only `[]`) vs `liveOptions` (awaits chunk #1, Probe P2a), reads `settleOnFirstData` at the top level of options (`types.d.ts`), and defaults to `environmentManager.isServer()`, which TanStack hardcodes to `true` in every Deno process even with `window` shimmed (Probe P2b).

### 4. Broken assignability, contribution partitioning drift & double payloads (**source-inspected** & **measured**)

- `IslandQueryOptions.queryFn` (`packages/fresh/src/application/query/query-types.ts:132`) is typed as `() => Promise<TData> | TData`, rejecting both `ServiceProcedureQueryResult.queryFn(context)` and contravariant DataTag-branded `@orpc/tanstack-query` options, while naively changing `IslandQueryOptions.queryFn` in `0.0.11` would break direct `options.queryFn()` callers (`TS2554`) and naively defaulting a 4th generic to `QueryKey` breaks explicit 1–3 type argument calls like `useQuery<Order>(v2Options)` (`TS2345`, Probe P6). Additionally, `useInfiniteQuery` and `useSuspenseInfiniteQuery` (`packages/fresh/src/application/query/hooks.ts:228,239`) drop `TPageParam` from their return types, and `createQueryFactory`'s `clientKey(props)` (`packages/sdk/src/query/query-factory.ts:236`) treats falsy inputs (`0`, `""`, `false`, `null`) as omitted (`#1245`).
- `wrapContributionAwareUtils` (`packages/sdk/src/query-client/create-service-query-utils.ts:17-28`) hardcodes v1 `experimental_streamedKey`/`Options` and `experimental_liveKey`/`Options`; without updating for v2 names, RFC 0001 tenant/bearer cache partitioning silently disappears on v2 streaming procedures.
- Both `packages/cli/src/kernel/assets/resource-slice/(_shared)/resource-loaders.ts.template:15-22` (whose companion `ResourceIsland.tsx.template` ignores `dehydratedState` completely!) and `docs/site/tutorials/live-dashboard/04-definePage-QueryIsland.md:127-134` emit **both** `initialData` and `dehydratedState` for the **same query**, shipping dead duplicate SSR payloads.

## Guide-level explanation

> **Derived design.** All recipes use framework-generic `acme` identifiers (AP-26). Recipes 1 and 2 have been type-checked against the real workspace `@netscript/fresh/builders`, `@netscript/fresh/route`, `@netscript/fresh/query`, and `@netscript/sdk/query-client` entrypoints (`deno check --no-lock --unstable-kv --config deno.json`, exit 0), and Recipe 4 has been type-checked standalone against the exact proposed `defineQueryDataSerializerHandler` / `QueryDataSerializerHandler` declarations (`deno check --no-lock`, exit 0, zero `TS18046`). Phase A (`0.0.11`) ships Recipes 1 and 2 (`withSsrQueryClient` from `@netscript/fresh/query/ssr`, S2 outbound SSR sanitization, sync `<HydrationBoundary>`, overloaded `useQuery`); Phase B (`0.1.0`) activates codec-tagged oRPC v2 serialization, `StreamQuerySSRUtilsPlugin` (`liveOptions`/`streamedOptions`), type-aware structural sharing, and named `QueryDataSerializerOptions.handlers` (`@netscript/sdk/query-client/hydration`) across Recipes 2–4.

### Recipe 1: Simple single-query SSR (`initialData` + `initialDataUpdatedAt`)

When a page renders one or two queries whose return values are JSON/Fresh-native and do not require shared multi-island cache deduplication or streamed updates, skip server `QueryClient` dehydration altogether — pass `initialData` and `initialDataUpdatedAt` once:

```tsx
// routes/orders/[id].tsx (server route — never also send dehydratedState for the same query!)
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
  .withLayout((slots) => <main>{slots.detail()}</main>)
  .build();
```

```tsx
// routes/orders/(_islands)/OrderDetailIsland.tsx (island)
import { QueryIsland, useQuery } from '@netscript/fresh/query';
import { ordersQueryUtils } from '../../(_shared)/orders-query.ts';

function OrderDetailView({ orderId, initialOrder, loadedAt }: OrderDetailProps) {
  // Overloaded useQuery accepts ServiceProcedureQueryResult & DataTag v2 options with zero casts!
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

When a route prefetches multiple queries, shares cached data across sibling islands, or returns rich/custom data, run all prefetches inside a request-scoped `withSsrQueryClient` block backed by an in-process server client (RFC 0011 fetch-link or RFC 0012 router client), then pass `dehydratedState` (NOT `initialData` too!) to `<HydrationBoundary>`:

- **Phase A (`0.0.11`, S2) payload boundary:** Supports JSON primitives/objects/arrays plus Fresh 2.3.3 `jsonify`-native built-ins (`Date`, `BigInt`, `Set`, `Map`, `URL`) across Fresh island props, and JSON primitives/objects/arrays across `<QueryHydrationScript>`, with full S2 request-scoped isolation, abort/dispose lifecycle, and S2 outbound SSR sanitization (scrubbed errors, omitted `meta`, strict SSR mutation exclusion). **Custom class prototypes (such as `DecimalAmount`) are NOT preserved across Fresh `jsonify` in S2** (Probe P1a proved Fresh `jsonify` strips custom prototypes to plain objects).
- **Phase B (`0.1.0`, S4) custom-type upgrade:** Activating `codec: 'orpc-rpc-json-v2'` + `QueryDataSerializerOptions` (`@netscript/sdk/query-client/hydration`, Recipe 4) upgrades this exact pattern so BOTH Fresh island props AND `<QueryHydrationScript>` preserve oRPC v2's 8 built-ins AND custom domain class instances (`DecimalAmount`) losslessly.
- **Public-entrypoint acceptance fixtures:** Recipes 1 and 2 compile in S2 via `packages/fresh/tests/type-fixtures/ssr-query-recipes_type.tsx` (extended in S4 for custom-type Recipe 2, Recipe 3, and Recipe 4 Fresh wiring); Recipe 4 SDK configuration compiles in S3 via `packages/sdk/tests/type-fixtures/query-serializer-consumer_type.ts`.

```tsx
// routes/dashboard.tsx (server route)
import { definePage } from '@netscript/fresh/builders';
import { bindRoutePattern, defineRouteContract } from '@netscript/fresh/route';
import { dehydrateQueryClient } from '@netscript/fresh/query';
import { withSsrQueryClient } from '@netscript/fresh/query/ssr';
import { createServerOrdersQueryUtils } from '../(_server)/orders-in-process.ts';
import DashboardIsland from './(_islands)/DashboardIsland.tsx';

const dashboardRoute = bindRoutePattern(defineRouteContract({}), '/dashboard');

export const dashboardPage = definePage()
  .withRoute(dashboardRoute)
  .withResource('dashboard', async (ctx) => {
    const utils = createServerOrdersQueryUtils(ctx.state);

    // Request-scoped QueryClient (S2): gcTime: Infinity retains fast queries across Promise.all;
    // linked to ctx.signal + optional deadlineMs; dispose() cancels, awaits cooperative cleanup, & clears.
    const dehydratedState = await withSsrQueryClient(
      { signal: ctx.signal, deadlineMs: 4_000 },
      async (queryClient) => {
        await Promise.all([
          queryClient.prefetchQuery(utils.summary.queryOptions({ input: {} })),
          queryClient.prefetchQuery(utils.recentOrders.queryOptions({ input: { limit: 20 } })),
        ]);
        // S2 strips retained errors, meta, & SSR mutations; S4 (0.1.0) also stamps `codec: 'orpc-rpc-json-v2'`.
        return dehydrateQueryClient(queryClient);
      },
    );

    return { dehydratedState };
  })
  .withLayer('dashboard', DashboardIsland, {
    loader: (ctx) => ctx.resource('dashboard'),
  })
  .withLayout((slots) => <main>{slots.dashboard()}</main>)
  .build();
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

- **`liveOptions`** (recommended when initial HTML should display the latest snapshot — e.g., telemetry gauge or live order status): on SSR, `prefetchQuery` awaits chunk #1, closes the upstream iterator cleanly, and dehydrates chunk #1 into HTML; on browser mount, `<HydrationBoundary>` paints chunk #1 immediately with zero spinner flash and `refetchOnMount: 'always'` reopens the live stream.
- **`streamedOptions`** (append-log / token streams): on SSR, top-level `settleOnFirstData: true` settles immediately on connection with `[]` (zero chunks pulled) and closes the stream; on browser mount, `refetchOnMount: 'always'` opens the stream and appends incoming chunks. For immediate first-chunk HTML on a list stream, either prefetch an initial snapshot via `queryOptions` or use `liveOptions` for latest-snapshot state.

```tsx
// Server loader (inside withSsrQueryClient({ signal: ctx.signal, deadlineMs: 2_000 })):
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
// To override settlement explicitly for one procedure, pass top-level `settleOnFirstData`:
// serverMetricsUtils.watchStatus.liveOptions({ input: { region: 'eu-west' }, settleOnFirstData: false })
```

*(Note: For Durable Streams / TanStack DB reactive collections with multi-client fan-out, offline sync, or local relational queries, keep using `useLiveQuery` from `@netscript/fresh/query` — see §7 Decision Matrix.)*

### Recipe 4: Custom non-JSON value objects (`0.1.0`, package-owned named handlers)

Applications with custom domain classes (e.g., `DecimalAmount`) register one package-owned `QueryDataSerializerOptions` config via `defineQueryDataSerializerHandler` — zero imports from `@orpc/*`, full contextual type inference on `value` (verified with `deno check`, zero `TS18046` and zero `any`) — and share it across `defineServices()` / `createServiceQueryUtils`, `createSsrQueryClient`, and `createNetScriptQueryClient`:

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
      serialize: (value) => value.raw, // `value` inferred as DecimalAmount!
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

Pass `querySerializer: acmeQuerySerializer` in `defineServices()` (or `serializer: acmeQuerySerializer` in `createServiceQueryUtils` and `createSsrQueryClient`, and `hydration: acmeQuerySerializer` in `createNetScriptQueryClient` / `serializer={acmeQuerySerializer}` on `<HydrationBoundary>`). Both Fresh island props and `<QueryHydrationScript>` restore real `DecimalAmount` instances, and v2 structural sharing preserves referential identity across refetches.

## Reference-level explanation

### 1. Baseline inventory & empirical probe verification (**source-inspected** & **measured**)

#### 1.1 Source-inspected repository baseline (`origin/main` `a5eb5e661`)

Companion PRs already merged on `origin/main` (`a5eb5e661373af2d78d26b7458dd9981f6575aff`): RFC 0013 S1 (`#2704`), S2 (`#2707`), and S3 (`#2709`, RPC-scoped `X-NetScript-RPC-Protocol` readiness in `packages/service/src/primitives/rpc-protocol-guard.ts` and SDK `redirect: 'error'` guard in `packages/sdk/src/internal/fetch-rpc-link.ts`); RFC 0012 Stage 1a (`#2705`) & Stage 1b (`#2711`); RFC 0011 S1 (`#2703`) and S2 (`#2721`, `@netscript/sdk/in-process` with `createInProcessTransport` & `createInProcessServiceClient` in `packages/sdk/src/in-process/mod.ts`); SDK transport hardening `#2723` (`393166564`, receiver-safe `invokeTransportFetch` binding ambient `globalThis.fetch` to `globalThis` while invoking custom transports unbound in `packages/sdk/src/internal/fetch-rpc-link.ts`) and `#2724` (`3e7bdc5d0`, RFC 0001 partition-keyed GET deduplication via `packages/sdk/src/internal/partitioned-dedupe-plugin.ts` & `packages/sdk/src/internal/client-contributions/dedupe-partition.ts`, `dedupePredicate` excluding `cache: 'no-store'` in `packages/sdk/src/internal/transport-policy.ts`, fail-closed bypass on `direct-only`/unresolvable partitions/non-dedupe explicit `RequestCache`/signalled calls, and per-call `cache`/`signal` forwarding in `packages/sdk/src/internal/fetch-rpc-link.ts`); and RFC 0008 S2 (`#2726`, `a5eb5e661`, `packages/service` Redis EXEC gate — orthogonal to query/hydration). Current query/hydration and SDK transport surfaces:

| Surface | Path | Current state (`a5eb5e661`) |
| --- | --- | --- |
| `@netscript/fresh/query` barrel | `packages/fresh/src/application/query/mod.ts` | **50** named exports; folder contains **12/12** immediate children (at F-16 cap). |
| `@netscript/fresh/server` barrel | `packages/fresh/src/runtime/server/mod.ts` | **20/20** named exports (at F-5 cap). `definePage` lives on `@netscript/fresh/builders` (`packages/fresh/src/application/builders/mod.ts`), NOT `/server`. |
| `@netscript/sdk/query-client` barrel | `packages/sdk/src/query-client/mod.ts` | **39** named exports; `packages/sdk/src/ports/` has **12/12** immediate children (at F-16 cap); `packages/sdk/src/internal/` has **5/12** immediate children (`client-contributions/`, `client-transport-symbol.ts`, `fetch-rpc-link.ts`, `partitioned-dedupe-plugin.ts`, `transport-policy.ts`). |
| Hydration guards | `packages/fresh/src/application/query/hydration.ts:34-273` | `dehydrateQueryClient` calls bare `dehydrate(qc)`; `hydrateFromDehydrated` atomically validates all mutations/queries via `normalizeDehydratedMutation`/`normalizeDehydratedQuery` (requires numeric `dehydratedAt`, rejects non-`Promise` `promise`, revives errors) then calls bare `hydrate(...)`. Zero codec/serializer handling; copies retained failure fields on `success` queries, `meta`, and paused mutations unchanged. |
| Hydration script & boundary | `packages/fresh/src/application/query/hydration-script.tsx:40-87` | `QueryHydrationScript` uses `JSON.stringify(state).replaceAll('<', '\\u003c')`. `HydrationBoundary` resolves `queryClient ?? getIslandQueryClient()` (ignoring `QueryClientContext`) and hydrates only inside `useEffect`. |
| Island `QueryClient` & `<QueryIsland>` | `packages/fresh/src/application/query/query-client.ts`, `packages/fresh/src/application/query/query-island.tsx` | Module-scoped singleton with no SSR guard despite `@throws` JSDoc (`query-client.ts:26-27`, `#1245`). `<QueryIsland>` calls `queryClient ?? getIslandQueryClient()` during Fresh 2.3.3 SSR (`preact_hooks.ts:303`), leaking `useInitialQueryData` (`hooks.ts:135`) across concurrent SSR requests. |
| Island query types & hooks | `packages/fresh/src/application/query/query-types.ts`, `packages/fresh/src/application/query/hooks.ts` | `IslandQueryOptions.queryFn` is `() => Promise<TData> \| TData`; misses `refetchOnMount` & `structuralSharing`. `useInfiniteQuery`/`useSuspenseInfiniteQuery` (`hooks.ts:228,239`) drop `TPageParam` from return types. |
| SDK `createServiceQueryUtils` | `packages/sdk/src/query-client/create-service-query-utils.ts:17-149`, `packages/sdk/src/ports/service-query-utils.ts` | `wrapContributionAwareUtils` partitions `queryKey`/`queryOptions`/`experimental_streamed*`/`experimental_live*`/`infinite*`. Accepts only `{ path?: string[] }`. |
| SDK `createNetScriptQueryClient` | `packages/sdk/src/query-client/query-client-factory.ts:19-65` | Sets `staleTime: 30_000`, `gcTime: 300_000`, `refetchOnWindowFocus: false`, `retry: 1`. No `dehydrate`/`hydrate` serializer options; `retry` typed as `number` only. |
| SDK HTTP transport & `defineServices()` | `packages/sdk/src/internal/fetch-rpc-link.ts`, `packages/sdk/src/internal/partitioned-dedupe-plugin.ts`, `packages/sdk/src/internal/client-contributions/dedupe-partition.ts`, `packages/sdk/src/internal/transport-policy.ts`, `packages/sdk/src/presets/define-services.ts:64,207-209`, `packages/sdk/src/query/query-factory.ts:233-237` | `fetch-rpc-link.ts` enforces `redirect: 'error'` (`#2709`), receiver-safe `invokeTransportFetch` (`#2723`, binding ambient `globalThis.fetch` to `globalThis` and invoking custom transports unbound), and resolved `cache`/`signal` forwarding (`#2724`). `partitioned-dedupe-plugin.ts` (`order: 4_000_000`) + `dedupe-partition.ts` + `transport-policy.ts` scope `DedupeRequestsPlugin` per active RFC 0001 response-cache partition with idle-bucket eviction and bypass coalescing for `direct-only`/unresolvable partitions, `cache: 'no-store'`, non-dedupe explicit `RequestCache` directives, and signalled calls (`#2724`). `defineServices()` passes `{ path: config.queryPath ?? [key] }` and omits `queries`/`queryUtils` on `direct-only` contributions. `clientKey(props)` checks `props ? ...` (falsy bug `#1245`). |
| CLI templates, fixtures & docs | `packages/cli/src/kernel/assets/resource-slice/(_shared)/resource-loaders.ts.template`, `packages/cli/src/kernel/assets/resource-slice/(_islands)/ResourceIsland.tsx.template`, `packages/cli/src/kernel/assets/embedded.generated.ts`, `packages/cli/e2e/src/application/gates/scaffold/runtime/island-hydration-observation.ts`, `ServiceShowcaseLab.tsx`, `docs/site/tutorials/live-dashboard/04-definePage-QueryIsland.md` | `resource-loaders.ts.template` emits BOTH `initialData` and unused `dehydratedState` (`ResourceIsland.tsx.template` reads ONLY `input`/`initialData`/`cachedAt` with `clientKey`, matching `island-hydration-observation.ts`'s `['users', 'list']` check). `ServiceShowcaseLab.tsx:38` & tutorial call `hydrateFromDehydrated(getIslandQueryClient(), ...)` during render. `hydration-script.test.tsx:6-25` passes synthetic invalid `{ state: '<unsafe>' }` to `<HydrationBoundary>` during SSR. |

#### 1.2 Empirical probe matrix (**measured** on Deno `2.9.8`)

All 17 tests in `.llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/probes/v2-tanstack-query-ssr-probes.ts` use bare `@orpc/*` specifiers mapped through `.llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/probes/orpc-v2-import-map.json` and executed by the version-selectable GA drift runner `.llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/probes/run-ga-drift.ts --orpc-version 2.0.0-beta.53` with explicit strict sanitizers (`--sanitize-ops --sanitize-resources` → `17 passed | 0 failed`, zero resource/async-op leaks, zero leftover temp maps). Re-running `run-ga-drift.ts --orpc-version <target-semver>` (e.g., `2.0.0` at GA) rewrites a temporary import map outside the worktree, removes it in `finally` before exiting, and verifies GA compatibility without editing probe source.

| Probe | Question tested | Measured result |
| --- | --- | --- |
| **P1a** | Fresh 2.3.3 `jsonify` vs raw `JSON.stringify` (`QueryHydrationScript`) | Tested subset: `jsonify` preserves `Date`, `BigInt`, `Set`, `Map`, `URL`, `RegExp`, `Uint8Array`, `NaN`, `Infinity`, `-Infinity`, `-0`, `undefined`, **but** strips custom class prototype (`DecimalAmount` → plain object). `JSON.stringify` throws `TypeError` on `BigInt` and degrades `Date`/`Set`/`Map`/`URL`/`NaN`/`Infinity`/`undefined`. |
| **P1b** | `createHydrationOptions({ serializer: new RPCJsonSerializer({ handlers: { decimal } }) })` through `<QueryHydrationScript>` and Fresh `jsonify` + `normalizeDehydratedQuery` | `state.data` encodes to `{ json, meta }` (`json` uses `NullProtoObj` where `Object.getPrototypeOf(Object.getPrototypeOf(x)) === null`). Both channels round-trip `{ json, meta }` without double-encoding, pass `normalizeDehydratedQuery`, and restore tested built-ins + `DecimalAmount` instances identically. |
| **P1c** | Mismatched plain vs oRPC hydration, `{ json: 123 }`, unknown codec, `'plain'` override, pre-flight decode atomicity, AND missing/disabled named handler rejection | Raw `createHydrationOptions()` silently wipes plain `"hello"` to `undefined`, throws `TypeError` on `null`, and silently leaves missing named handler tags as raw wire strings (`"10.00"`). Codec-tagged `hydrateWithCodec`: preserves `"hello"`, `null`, and `{ json: 123 }` on untagged states; restores oRPC types on tagged states; forces identity serialization on `{ codec: 'plain' }` and rejects `{ codec: 'plain', serializer }`; rejects unknown `codec: 'orpc-rpc-json-v99'` with `TypeError` and 0 mutations; throws on Query 1 custom handler decode failure with **0 queries committed**; AND fails closed in preflight (`activeHandlerKeys` check) on BOTH a missing custom named handler (`decimal`) AND a disabled built-in handler (`handlers: { date: undefined }`) with **0 cache mutations** (Query 0 never committed). |
| **P1d** | Pending `Promise` dehydration across Fresh `jsonify` | Fresh `jsonify` converts `Promise` to `{}` (`jsonified.queries[0].promise` is plain `{}`), which `normalizeDehydratedQuery` (`hydration.ts:110`) rejects with `TypeError`. Pending `Promise` dehydration is **unsupported** on Fresh 2.3.3. |
| **P1e** | Real Fresh 2.3.3 `App.handler()` full-document `boot(...)` AND `?fresh-partial=true` (`__FRSH_STATE_*`) + Preact context SSR | Both full HTML and `?fresh-partial=true` round-trip codec-tagged `{ json, meta }` losslessly, restoring `Date`, `BigInt`, `Set`, `Map`, `URL`, and `DecimalAmount`. Enclosing `<QueryClientProvider client={ssrClient}>` propagates into registered Fresh 2.3.3 islands during real SSR (`data-inherited-ssr-client="true"`, zero `node:async_hooks`). |
| **P1f** | Bounded `RPCJsonSerializer@2.0.0-beta.53` fidelity + outbound SSR sanitization & raw-input redaction prototype | Confirms the exact 8 built-in types preserved over JSON (`Date`, `BigInt`, `Set`, `Map`, `URL`, `NaN`, `Infinity`/`-Infinity`, standalone & array `undefined`), confirms own `{ ownUndef: undefined }` (omitted unless `omitUndefinedProperties: false`), `RegExp`, `Uint8Array`, and `-0` are NOT preserved by default built-ins and ARE preserved via `omitUndefinedProperties: false` / named `handlers`. Confirms SSR sanitization scrubs retained `error`/`fetchFailureReason` on `success` queries, omits `meta`, rejects `{ includeMutations: true }` on `SsrQueryClient` with `TypeError` while preserving legacy non-SSR paused mutations, and verifies prototype raw-input secret/`PrincipalPort`/smuggled-handle rejection + presence-only `__NS_REDACTED_SECRET__` projection across both Fresh `jsonify` and `<QueryHydrationScript>` wire payloads (S5 exercises the real RFC 0010 `@netscript/fresh/plugins` API). |
| **P2a** | `StreamQuerySSRUtilsPlugin` on `streamedOptions` vs `liveOptions` (`createRouterClient` AND HTTP `RPCLink`→`RPCHandler`) + browser mount | `streamedOptions` (`settleOnFirstData: true`) settles immediately on connect with `[]` (0 chunks pulled; `createRouterClient` never starts generator body: `opened=0, yielded=0, closed=0`; HTTP handler starts `httpHandlerCalls=1` and cancels cleanly `httpFinallyRan=true`). `liveOptions` awaits chunk #1, caches it, closes iterator (`liveClosed=1`), and throws `TypeError` on empty streams. Without `StreamQuerySSRUtilsPlugin({ isServer: false })` in browser, `staleTime: 30_000` freezes hydrated `liveOptions` on SSR chunk #1; with it, `refetchOnMount: 'always'` paints chunk #1 and immediately reopens stream (`liveOpened=2`, `liveClosed=2`). |
| **P2b** | SSR stream cancellation (upstream oRPC `#2298`) + Deno `environmentManager.isServer()` with shimmed `window` | Aborting a stalled SSR `liveOptions` prefetch propagates `signal` abort, runs server `finally`, and passes `--sanitize-ops --sanitize-resources` with 0 leaks. Even with `globalThis.window` installed, `environmentManager.isServer()` returns `true` in Deno. |
| **P3** | Serialized input keys & end-to-end type-aware structural sharing (upstream oRPC `#2305`) | Raw TanStack `hashKey` crashes on `BigInt`; v2 `generateOperationKey` hashes `BigInt` cleanly and distinguishes `Date` vs identical ISO string on the **same** procedure path (`orders.byFilter`) via `inputMeta`. End-to-end `QueryClient` refetches via `utils.orders.byFilter.queryOptions()` preserve exact referential identity in `qc.getQueryData()` for equal `Date`, `Set`, `Map`, `URL`, and `DecimalAmount` while updating changed branches. *(Source-inspected in `@orpc/tanstack-query@2.0.0-beta.53/dist/procedure-utils.js:124,246,302`: attached by default on `queryOptions`/`liveOptions`/`infiniteOptions`; omitted on `streamedOptions`.)* |
| **P4 / P4b / P4c** | v2 `wrapContributionAwareUtils` (all 4 reads + `queryKey` override + top-level `settleOnFirstData`), `prefix` vs `@internal path`, AND `@orpc/tanstack-query@1.16.6` S1 alias prototype | **P4:** v2 partitioning covers all 4 read methods (`query`, `streamed`, `live`, `infinite`) + explicit `queryKey` override, leaves `.key()`/`.mutationKey()` unpartitioned, preserves `StreamQuerySSRUtilsPlugin` defaults and top-level `settleOnFirstData`, and delivers partitioned keys in `TANSTACK_QUERY_OPERATION_CONTEXT_SYMBOL.key`. **P4b:** `prefix: 'orders'` emits `['orders', ['list'], { type: 'query' }]` vs `@internal path: ['orders']` → `[['orders', 'list'], { type: 'query' }]`. **P4c (prototype evidence):** Verifies S1 `streamed*`/`live*` aliases match `experimental_*` with/without partitioning and `fnOptions` wins over `queryFnOptions` against `npm:@orpc/tanstack-query@1.16.6` *(note: Deno resolves the mixed-version probe's `@orpc/client` peer to beta.53; S1 acceptance therefore runs `packages/sdk/tests/query-client/service-query-utils-v1-aliases_test.ts` on the workspace's pure v1 `^1.16.6` dependency graph)*. |
| **P5a / P5b / P5c / P5d** | SSR leak control, `SsrQueryClient` full execution + callback-client cache boundary / queued-query race / reentrant disposal / cleanup ownership, and `<HydrationBoundary>` component-effect script-only + type-tagged canonical mutation dedup | **P5a:** reproduces Tenant A → Tenant B leak on shared singleton. **P5b:** per-request isolation + sync SSR hydration. **P5c:** reproduces fast-query eviction under `gcTime: 0` vs full retention under `gcTime: Infinity`; validates `deadlineMs` (`RangeError`); proves pre-aborted/post-abort/post-dispose calls run 0 `queryFn`s across all 9 TanStack `5.108.4` execution methods (honoring `refetchQueries` `throwOnError`); proves queued-query microtask race control (`fetchQuery()`/`prefetchQuery()` + immediate `dispose()`) executes 0 `queryFn` callbacks; proves **captured `context.client` lifecycle boundary** (`client.getQueryCache().build(...)`, previously built `query.fetch({ queryFn })`, `new QueryObserver(client, ...)`, `client.fetchQuery(...)`, and `client.getMutationCache().build(...)` all fail closed after `dispose()` with 0 callbacks and 0 cache entries); proves idempotent AND reentrant `dispose()` returns the exact same `Promise` (`===`); proves `dispose()`/`await using` awaits in-process `createRouterClient` cooperative async `finally` cleanup immediately upon exit (zero post-dispose sleep), AND runs a separate HTTP `RPCLink`→`RPCHandler` `asyncFinally: true` control waiting until both handlers enter before `dispose()` (proving client-observable abort & zero leaks while server-owned detached async `finally` drains cleanly under the server lifecycle). **P5d:** proves unconditional hooks, both nesting orders, standalone `<HydrationBoundary>`, explicit-client precedence, absent/malformed state, AND — driven **directly through Preact's real `PrototypeBoundary` component `useMemo`/`useEffect` lifecycle with public props only** — unified type-tagged canonical mutation-fingerprint deduplication (`WeakMap<QueryClient, Set<string>>`, LRU cap `64`) proving: direct-state key-order invariance (`{ a: 1, b: 2 }` == `{ b: 2, a: 1 }` → 1) & freshly `jsonify`-deserialized `A1 → B → A2` revisit (`1 → 2 → 2`), **dedicated fresh-client script-only controls** on BOTH a stable mounted boundary (`1 → 2 → 2`) AND unmount/remount (`1 → 2 → 2`), bidirectional cross-channel equivalence (`direct ↔ script`), `clientA → clientB` switch (`1` on `clientB`), Fresh `jsonify` preservation of distinct `1n` vs `"1n"` (`2`), all 11 built-in non-plain distinctions, **custom-class equality controls** (opaque `#private`-only instances never collapse while same-instance repeats deduplicate; `#private` + `toJSON()` and `#private` + registered `QueryDataSerializerHandler` achieve full cross-clone value equality), 64-entry LRU refresh & eviction boundary, and active-ancestor cycle/DAG guards. Paired inside `probes/run-ga-drift.ts` with `probes/publish-fixture/` (`deno doc --lint` + strict/isolatedDeclarations `deno check` + `deno publish --dry-run`), `probes/check-doc-lint-identities.ts --self-test`, and `probes/ssr-query-client-contract-check.ts`. |
| **P6** | Zero-break `IslandQueryOptions` + overloaded `useQuery` compatibility | Compiles legacy `IslandQueryOptions` with direct zero-arg `options.queryFn()`, inline context-taking `queryFn` with typed tuple `queryKey`, AND DataTag-branded v2 options with **0, 1, 2, and 3 explicit type arguments** (plus standalone `deno check` verifying real `packages/sdk` `ServiceProcedureQueryResult` & `QueryOptionsWithInitialData`, and Recipe 4 `defineQueryDataSerializerHandler` with zero `TS18046`). |

---

### 2. Fresh 2.3.3 serializer interop, atomic codec contract & outbound SSR security (**derived**)

#### 2.1 Explicit `codec` envelope & published SDK→Fresh config boundary (Decision D1)

New SSR dehydration and hydration-config types live on dedicated ≤ 20-export subpaths (`@netscript/fresh/query/ssr` and `@netscript/sdk/query-client/hydration`) so existing barrels (`@netscript/fresh/query`, `@netscript/sdk/query-client`, `@netscript/fresh/server`) incur **+0 export growth** (F-5 compliant):

1. **S2 (`0.0.11`) `DehydrateQueryClientOptions` (`@netscript/fresh/query/ssr`):**
   Introduced in Phase A (S2) with zero dead/no-op codec options so the outbound SSR sanitization contract ships immediately alongside Recipe 2:

   ```ts
   // Phase A (S2 / 0.0.11 — packages/fresh/src/application/query-ssr/ssr-query-client.ts, re-exported by mod.ts):
   /** Options accepted by `dehydrateQueryClient`. */
   export interface DehydrateQueryClientOptions {
     /** Include `query.meta` entries in dehydrated output. Default: `false` (SSR-safe). */
     readonly includeMeta?: boolean;
     /**
      * Include paused mutations in dehydrated output for non-SSR `QueryClient`s.
      * Default: `false` for `SsrQueryClient` (strictly enforced — passing `true` with an
      * `SsrQueryClient` throws `TypeError`); `true` for non-SSR `QueryClient`s (preserving
      * legacy offline paused-mutation snapshots).
      */
     readonly includeMutations?: boolean;
   }
   ```

2. **Published SDK→Fresh configuration seam (`@netscript/sdk/query-client/hydration`, Phase B S3):**
   Add one dedicated ≤ 20-export subpath (`packages/sdk/src/query-client/hydration.ts`, 6 exports total; standalone `deno doc --lint` verified at **0 diagnostics** — zero `npm:` or cross-file type references) backed by a package-internal `WeakMap<object, QueryClientHydrationConfig>` module **`packages/sdk/src/internal/query-client-hydration-registry.ts`** (not exported in `packages/sdk/deno.json`; `packages/sdk/src/internal/` goes `5 → 6 ≤ 12`, F-16 PASS):

   ```ts
   /** Hydration serialization configuration registered on a NetScript QueryClient. */
   export interface QueryClientHydrationConfig {
     /** Whether oRPC v2 RPCJson hydration serialization is enabled on this client. */
     readonly enabled: boolean;
     /** Optional custom named serializer handlers matching `createServiceQueryUtils`. */
     readonly serializer?: QueryDataSerializerOptions;
   }

   /** Read the hydration configuration registered by `createNetScriptQueryClient`, if any. */
   export function getQueryClientHydrationConfig(
     client: object,
   ): QueryClientHydrationConfig | undefined;
   ```

   - **Internal write path (`packages/sdk/src/internal/query-client-hydration-registry.ts`):** Exposes package-internal `registerQueryClientHydrationConfig(client: object, config: QueryClientHydrationConfig): void` and `readQueryClientHydrationConfig(client: object): QueryClientHydrationConfig | undefined`. `packages/sdk/src/query-client/query-client-factory.ts` (`createNetScriptQueryClient({ hydration })`) calls `registerQueryClientHydrationConfig(client, { enabled: hydration !== false, serializer: typeof hydration === 'object' ? hydration : undefined })`; `packages/sdk/src/query-client/hydration.ts` exports ONLY the read-only public `getQueryClientHydrationConfig(client)` delegating to `readQueryClientHydrationConfig(client)`.
   - `createSsrQueryClient` in `@netscript/fresh/query/ssr` delegates underlying `QueryClient` construction to `createNetScriptQueryClient({ ..., hydration: options?.serializer ?? true })`, and `dehydrateQueryClient` unwraps the underlying `QueryClient` via package-internal `packages/fresh/src/application/query-ssr/_internal.ts` before calling `getQueryClientHydrationConfig(rawClient)`, so `@netscript/fresh` reads SDK-owned serializer config exclusively through the published `@netscript/sdk/query-client/hydration` boundary.

3. **Phase B (`0.1.0`, S4) standalone-doc-lint-clean codec envelope & extended helper options (`@netscript/fresh/query/ssr` + inline structural signatures on `@netscript/fresh/query`):**
   - To pass **standalone** `deno doc --lint` with **0 diagnostics** on `@netscript/fresh/query/ssr` AND **0 new diagnostic identities** on `@netscript/fresh/query` (without adding exports to the 50-export `/query` barrel), `DehydrateQueryClientOptions`, `HydrateFromDehydratedOptions`, and `SsrQueryClientOptions` inline the structural serializer handler shape (structurally identical to `QueryDataSerializerOptions` from `@netscript/sdk/query-client/hydration`), while `dehydrateQueryClient`, `hydrateFromDehydrated`, `DehydratedState.codec`, `QueryIslandProps.queryClient`, and `HydrationBoundaryProps.{queryClient, serializer}` on `@netscript/fresh/query` use the matching inline structural signatures (`queryClient: IslandQueryClient | (Pick<IslandQueryClient, 'getQueryData' | 'setQueryData' | 'cancelQueries' | 'clear'> & { readonly signal: AbortSignal; dispose(): Promise<void> })`, literal `'orpc-rpc-json-v2'`, inline option object — empirically verified on Deno `2.9.8` at **0 standalone `deno doc --lint` diagnostics** and 100% bidirectional TypeScript assignability with `SsrQueryClient`, `DehydrateQueryClientOptions`, `HydrateFromDehydratedOptions`, and `QueryDataSerializerOptions`!):

   ```ts
   /** Wire encoding discriminator for `DehydratedState` query payloads (`@netscript/fresh/query/ssr`). */
   export type DehydratedStateCodec = 'orpc-rpc-json-v2';

   /** State produced by server-side query dehydration (existing `@netscript/fresh/query` type). */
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
     readonly codec?: 'orpc-rpc-json-v2';
   }

   // Phase B (S4 / 0.1.0) extends `DehydrateQueryClientOptions` (`@netscript/fresh/query/ssr`):
   export interface DehydrateQueryClientOptions {
     /** Override the payload codec (`'orpc-rpc-json-v2'` default in 0.1.0; `'plain'` forces identity). */
     readonly codec?: DehydratedStateCodec | 'plain';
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
      * Include paused mutations in dehydrated output for non-SSR `QueryClient`s.
      * Default: `false` on `SsrQueryClient` (passing `true` on `SsrQueryClient` throws `TypeError`);
      * `true` on non-SSR `QueryClient`s (preserves legacy offline mutation hydration).
      */
     readonly includeMutations?: boolean;
   }

   /** Options accepted by `hydrateFromDehydrated` (`@netscript/fresh/query/ssr`, Phase B S4). */
   export interface HydrateFromDehydratedOptions {
     /** Custom JSON serializer handlers matching the server `dehydrateQueryClient` call. */
     readonly serializer?: DehydrateQueryClientOptions['serializer'];
   }
   ```

#### 2.2 Precedence, atomic pre-flight active-handler decoding, pairing matrix & bounded fidelity

1. **`dehydrateQueryClient(queryClient, options?)` precedence (S2 sanitization + S4 codec):**
   - If `queryClient` is a disposed `SsrQueryClient` → throw `DOMException('Cannot dehydrate a disposed SSR QueryClient', 'AbortError')` (**S2**).
   - If `queryClient` is an `SsrQueryClient` AND `options?.includeMutations === true` → throw `TypeError('Cannot include mutations when dehydrating an SsrQueryClient')` (**S2**).
   - In Phase B (**S4**):
     - If `options?.codec === 'plain'` AND `options?.serializer !== undefined` → throw `TypeError("Cannot specify both codec: 'plain' and serializer")`.
     - Resolution order:
       1. `options?.codec === 'plain'` → **plain mode**: pass explicit `serializeData: (d) => d` (overriding any `queryClient.defaultOptions.dehydrate.serializeData`!) and omit `codec`.
       2. `options?.serializer !== undefined` → **`'orpc-rpc-json-v2'` mode** using `options.serializer`.
       3. `getQueryClientHydrationConfig(queryClient)`: if `{ enabled: false }` and `options?.codec === undefined` → **plain mode** (`serializeData: (d) => d`, omit `codec`); if `{ enabled: true, serializer }` → **`'orpc-rpc-json-v2'` mode** using `serializer`.
       4. Otherwise (bare `new QueryClient()` or explicit `options?.codec === 'orpc-rpc-json-v2'`) → **`'orpc-rpc-json-v2'` mode** using default `new RPCJsonSerializer()`.
2. **100% atomic validate-and-decode pre-flight with active named-handler verification (`prepareDehydratedState`, Probe P1c):**
   - Upstream `@orpc/client@2.0.0-beta.53` `RPCJsonSerializer.deserializeJson()` silently returns raw wire strings (e.g. `"10.00"`) when a `meta` tag references a missing or disabled named handler. NetScript closes that gap before any cache mutation occurs.
   - Both `hydrateFromDehydrated(qc, state, opts?)` and `<HydrationBoundary>` run `prepareDehydratedState` **before** calling TanStack `hydrate()`:
     1. Reject any `state.codec` other than `undefined` or `'orpc-rpc-json-v2'` with `TypeError`.
     2. Run `normalizeDehydratedState(state)` over ALL mutations and queries (enforcing array shapes, string `queryHash`, array `queryKey`, numeric `dehydratedAt`, rejecting non-`Promise` `promise`, reviving errors).
     3. When `state.codec === 'orpc-rpc-json-v2'`, resolve the active serializer configuration (`options?.serializer ?? getQueryClientHydrationConfig(qc)?.serializer ?? defaultSerializer`) and compute its exact **`activeHandlerKeys`** set (oRPC v2's 8 built-in keys `['undefined', 'bigint', 'date', 'nan', 'infinity', 'url', 'set', 'map']` adjusted by `serializerOptions?.handlers`: adding configured named handlers and removing any built-in key explicitly set to `undefined`). For every query where `state.data !== undefined`:
        - Verify `{ json, meta? }` envelope shape (`meta`, when present, must be an array of tuples whose first element is a non-empty string handler name).
        - Verify **every** `meta` entry's `handlerName` is present in `activeHandlerKeys` — if ANY handler is missing or disabled (e.g., server encoded `decimal` and browser omitted `decimal`, or browser disabled `handlers: { date: undefined }`), throw `TypeError(\`Missing or disabled query data serializer handler "${handlerName}"\`)` **before** decoding or touching `queryClient`.
        - Execute `deserializeData` into a decoded copy of the state. If ANY built-in or custom handler's `deserialize()` throws on query index `N` (incompatible wire payload), the error aborts **before** Query `0..N-1` or any mutation touches `queryClient` (0 cache mutations, proven by Probe P1c negative controls).
   - Pass the decoded snapshot to TanStack `hydrate(qc, prepared, { defaultOptions: { deserializeData: (d) => d } })` (explicit identity transform). This guarantees **zero partial cache mutations**, **zero silent wire-string leaks on missing/disabled handlers**, and **zero double-deserialization** across both `hydrateFromDehydrated` and both split phases (`useMemo` + `useEffect`) of `<HydrationBoundary>`.
3. **Supported vs unsupported raw/wrapper pairings:**

   | Producer | Consumer | Status & behavior |
   | --- | --- | --- |
   | `dehydrateQueryClient(qc, opts?)` | `hydrateFromDehydrated(qc, state, opts?)` / `<HydrationBoundary>` | **Supported (canonical).** Handles `'orpc-rpc-json-v2'` and `'plain'` atomically with active-handler verification and single-pass decode. |
   | Raw TanStack `dehydrate(sdkQc)` | Raw TanStack `hydrate(sdkQc, state)` (both via `createNetScriptQueryClient({ hydration })`) | **Supported.** Both clients carry matching TanStack `defaultOptions.dehydrate`/`hydrate`. |
   | Raw TanStack `dehydrate(plainQc)` (`new QueryClient()` or `{ hydration: false }`) | `hydrateFromDehydrated(qc, state)` / `<HydrationBoundary>` | **Supported (legacy).** Untagged plain JSON hydrated via identity transform even into oRPC-configured clients. |
   | Raw TanStack `dehydrate(sdkQc)` (`{ hydration: true }`, untagged) | `hydrateFromDehydrated(qc, state)` / `<HydrationBoundary>` | **Explicitly unsupported.** Raw `dehydrate()` omits `codec`; `hydrateFromDehydrated` never duck-types `{ json }` (which collides with user data `{ json: 123 }`). Always use `dehydrateQueryClient()` with NetScript hydration wrappers. |

4. **Bounded type-fidelity guarantee (`codec: 'orpc-rpc-json-v2'`, measured in Probe P1f):**
   - **Built-in lossless over both Fresh `jsonify` and `<QueryHydrationScript>` JSON:** JSON primitives/arrays/plain objects plus oRPC v2's 8 built-in named handlers: `Date`, `BigInt`, `Set`, `Map`, `URL`, `NaN`, `Infinity`/`-Infinity`, and `undefined` (standalone values and array elements).
   - **Configurable via `QueryDataSerializerOptions`:** Own object properties with value `undefined` (`{ k: undefined }`) are omitted by default (`omitUndefinedProperties: true`, matching upstream oRPC v2) and preserved when `omitUndefinedProperties: false`.
   - **Not built-in over JSON (require custom named handler in `handlers` if needed):** `RegExp`, `Uint8Array`, `-0`, and custom domain classes (e.g., `DecimalAmount`).
   - **Pending `Promise` refusal (Decision D2, Probe P1d):** Fresh 2.3.3 `jsonify` converts `Promise` to `{}` (rejected by `normalizeDehydratedQuery`). `dehydrateQueryClient` enforces settled `status === 'success'` only; live/streamed queries settle on SSR via `StreamQuerySSRUtilsPlugin`.

#### 2.3 Outbound SSR security, S2-enforceable sanitization & CSP scope (**derived**, Probe P1f)

1. **HTML-bound SSR sanitization — enforced in Phase A S2 (`0.0.11`, when Recipe 2 ships) and preserved in Phase B S4 (`0.1.0`):**
   - **Query status filter:** Only `query.state.status === 'success'` entries are dehydrated (no `pending` promises, no failed `error` queries).
   - **Retained failure-field scrubbing:** Even a `status === 'success'` query can retain `error`, `fetchFailureReason`, `fetchFailureCount`, `errorUpdateCount`, and `errorUpdatedAt` from an earlier or background failed refetch (`@tanstack/query-core/hydration.js:63`). Starting in **S2 (`0.0.11`)**, `dehydrateQueryClient` ALWAYS scrubs these to `error: null, fetchFailureReason: null, fetchFailureCount: 0, errorUpdateCount: 0, errorUpdatedAt: 0` before serialization so server exception details cannot piggyback on a `success` query.
   - **`query.meta` omission:** `query.meta` is omitted by default (`includeMeta: false`) starting in **S2 (`0.0.11`)** because server loaders may attach trace or internal diagnostics metadata to query options.
   - **Strict SSR mutation exclusion vs legacy offline mutation opt-in (zero contradiction):**
     - `SsrQueryClient` instances (`createSsrQueryClient` / `withSsrQueryClient`) ALWAYS emit `mutations: []` and **throw `TypeError`** if `{ includeMutations: true }` is passed — paused mutation `variables`, `context`, `error`, and `failureReason` **can never leave an SSR `SsrQueryClient`**.
     - Non-SSR `QueryClient`s (`new QueryClient()`, `createNetScriptQueryClient()`, `getIslandQueryClient()`) used for browser offline persistence default `includeMutations: true` (preserving existing `packages/fresh/tests/query-hydration-roundtrip_test.tsx:51-315` with zero breaking change) and accept explicit `{ includeMutations: false }` to drop mutations.
2. **Procedure eligibility, key/hash hygiene & RFC 0010 presence-only redaction:**
   - **No secrets in `queryKey` / `queryHash`:** Callers MUST never embed raw bearer tokens, cookies, passwords, or secrets in procedure inputs or cache partition keys. RFC 0001's `createBearerSdkClientContribution` (`packages/plugin-auth-core/src/sdk/bearer-contribution.ts:53`) intentionally delegates cache partitioning to the caller's non-secret `responseCache` key (e.g., opaque tenant/session identifier, never the raw credential).
   - **Browser-eligible procedures only:** Never prefetch `direct-only` RFC 0001 contributions (`defineServices()` omits `queries`/`queryUtils` at `define-services.ts:205`, and standalone `createServiceQueryUtils` callers must not dehydrate internal-credential clients) or `access.audience === 'internal'` procedures into an SSR `QueryClient` destined for HTML dehydration.
   - **RFC 0010 presence-only redaction prerequisite (`rfcs/0010-frontend-contribution.md:552-586`, `#922`):** On `origin/main` (`a5eb5e661`), `packages/fresh/deno.json:6-24` does **not** yet export `./plugins` (`@netscript/fresh/plugins`). That subpath — providing recursive schema/transport redaction and `assertNoUnredactedSecrets` (emitting strictly `{ __nsSecretHandle: true, sentinel: '__NS_REDACTED_SECRET__', isSet: boolean }` with zero digests/fingerprints and rejecting `PrincipalPort`) — is delivered by **RFC 0010 (`#922`)**, which is an explicit prerequisite for **S5**. Whenever a route loader projects plugin or sensitive config data into an SSR `QueryClient`, projection MUST run `@netscript/fresh/plugins` redaction and `assertNoUnredactedSecrets` **before** storing into the `QueryClient`. **S5** (`packages/fresh/tests/query-ssr-redaction_test.tsx`) MUST start from **raw unredacted secret inputs and `PrincipalPort` values** (not pre-redacted handles), verify both fail-closed rejection of raw secrets/`PrincipalPort`/smuggled handle fields and presence-only redaction, and assert zero raw secret leakage across **all three outbound channels**: full SSR HTML (`boot(...)`), `?fresh-partial=true` (`__FRSH_STATE_*`), and `<QueryHydrationScript>`. *(Prototype Probe P1f verifies the QueryClient/codec sanitization and prototype raw-input redaction flow until RFC 0010 `#922` lands `@netscript/fresh/plugins`.)*
3. **Scoped CSP & escaping claim (enforced in S2 `0.0.11`):**
   - Starting in **S2 (`0.0.11`)**, `<QueryHydrationScript>` renders a non-executable `<script type="application/json" data-netscript-query-state="true">` data block escaping `<` → `\u003c`, `>` → `\u003e`, `\u2028` → `\u2028`, and `\u2029` → `\u2029` (valid RFC 8259 JSON; prevents `</script>`, `<!--`, and `-->` breakouts). Because `type="application/json"` is non-executable, `<QueryHydrationScript>` itself requires no `'unsafe-inline'` or script nonce under CSP `script-src`.
   - Fresh 2.3.3's own island hydration boot tag (`<script type="module">boot(...)</script>`) IS an executable script governed independently by Fresh's CSP/nonce configuration; this RFC's non-executable CSP property applies strictly to `<QueryHydrationScript>` and does not cover Fresh's boot script.

---

### 3. Per-request SSR `QueryClient` lifecycle, context propagation & `<HydrationBoundary>` (**derived**)

#### 3.1 `createSsrQueryClient` and `withSsrQueryClient` (Decision D3, Phase A S2, `@netscript/fresh/query/ssr`)

Placed in a dedicated ≤ 20-export subpath under `packages/fresh/src/application/query-ssr/` exported as `"./query/ssr"` (`@netscript/fresh/query/ssr`) in `packages/fresh/deno.json`, following `docs/architecture/doctrine/05-folder-structure.md:14` (`mod.ts` is a pure re-export manifest with zero logic):
- `packages/fresh/src/application/query-ssr/mod.ts` — pure re-export manifest (**6 exports** in S2 → **8 exports** in S4 ≤ 20, F-5 PASS);
- `packages/fresh/src/application/query-ssr/ssr-query-client.ts` — implementation of `SsrQueryFnClient`, `SsrQueryClient`, `SsrQueryClientOptions`, `DehydrateQueryClientOptions`, `createSsrQueryClient`, `withSsrQueryClient`, and the explicit delegation adapter;
- `packages/fresh/src/application/query-ssr/query-guards.ts` — `installQueryGuards`: wrapped `queryFn`s, the read-time no-retry policy, closure-aware behaviors, cancellation revert bracketing, and closed-state rejection of query and `QueryCache` writes;
- `packages/fresh/src/application/query-ssr/mutation-guards.ts` — `installMutationGuards`: the supported mutation-option boundary, read-time wrapped `mutationFn`, closure-aware lifecycle callbacks, and non-stalling paused-mutation shutdown;
- `packages/fresh/src/application/query-ssr/_internal.ts` — package-internal `WeakMap<object, SsrClientInternal>` unwrapping the private guarded `QueryClient` and disposal state (5 children in S2a → 6 children in S4 with `hydration-codec.ts`, well under F-16's 12-child cap; `packages/fresh/src/application/query/` stays **12/12**, `@netscript/fresh/query` stays **50/50 (+0)**, `packages/fresh/src/application/` goes **7 → 8 ≤ 12**).

**Sound, cast-free `SsrQueryClient` contract & explicit delegation adapter (verified by `probes/ssr-query-client-contract-check.ts` inside `probes/run-ga-drift.ts`):**
- Rather than widening `queryFn`'s `context.client` with an unconstrained generic `TClient extends { ... }` (which accepts unimplementable callbacks requiring `QueryClient & { nonexistentCapability(): number }` and forces `as never` casts in the adapter), `@netscript/fresh/query/ssr` exports **`export type SsrQueryFnClient = QueryClient`** (a package-owned type alias matching `export type IslandQueryClient = QueryClient` already shipped in `@netscript/fresh/query`, with zero `@orpc/*` re-exports) and defines **`SsrQueryClient = Pick<SsrQueryFnClient, ...> & { readonly signal: AbortSignal; dispose(): Promise<void>; [Symbol.asyncDispose](): Promise<void> }`**.
- Because the runtime value TanStack passes as `context.client` is the private guarded `QueryClient` instance, constraining `context.client` to `SsrQueryFnClient` matches runtime reality 1:1.
- Inside `createSsrQueryClient()` (`packages/fresh/src/application/query-ssr/ssr-query-client.ts`), `createSsrQueryClient()` does **not** return `Object.assign(qc, ...)` (which would leak unguarded `QueryClient` internals on the public handle). Instead, it installs lifecycle guards across the private `qc` (`defaultQueryOptions`, `defaultMutationOptions`, all 9 query execution methods, `invalidateQueries`, `resetQueries`, `setQueryData`, `setQueriesData`, `resumePausedMutations`, `mount`, `setDefaultOptions`/`setQueryDefaults`/`setMutationDefaults`, with `networkMode: 'always'`, query `retry: false` / `retryDelay: 0` normalization (SSR queries never retry), closure-aware mutation lifecycle callbacks, frozen cache `config`, and fail-closed `networkMode: 'always'` / `retry: false | 0` / `retryDelay: 0` enforcement on mutations), **`qc.getQueryCache().{build,add,notify,onFocus,onOnline}`**, **`qc.getMutationCache().{build,add,canRun,runNext,resumePausedMutations}`**, every built or added `Query` handle (`fetch`, `setData`, `setState`, `setOptions`, `invalidate`, `reset`, `addObserver`, `removeObserver`, `cancel`, `onFocus`, `onOnline`, enforcing `ensureQueryOptionsGuarded()` on prebuilt queries, bracketing both `query.cancel({ revert: true })` and last-observer `query.removeObserver()` with single-use `pendingCancelRevertQuery`, and clearing `pendingCancelRevertQuery` & `inAbortDispatch` around subscriber dispatch so `QueryObserver`/`QueryCache` subscribers and direct post-closure calls fail closed), AND every built or added `Mutation` handle (`execute`, `continue`, `setOptions`, `addObserver`, wrapping `mutationFn` with abort/dispose + microtask re-check + `inFlight` tracking and draining paused scoped mutations cleanly on shutdown without invoking their callbacks), registers `{ queryClient: qc, isDisposed: () => disposed }` in `_internal.ts`, and returns an **explicit delegation adapter object** where **both direct `.bind(qc)` AND typed arrow-function forwarding (`(options) => qc.fetchQuery(options)`) compile with ZERO `as never`, ZERO `TS2322`, and ZERO `TS2345`**. `dehydrateQueryClient`, `<QueryIsland>`, and `<HydrationBoundary>` unwrap the private guarded `QueryClient` and disposal state through `_internal.ts`.
- Empirically verified on Deno `2.9.8` (distinguishing the signature-only RFC snippet from the checked-in complete publish fixture):
  - **Signature-only §3.1 snippet below** (`export function ...;` declarations without bodies): standalone `deno doc --lint` → **exit 0 (0 diagnostics)** (note: ambient signature-only declarations naturally require implementations before `deno check`/`deno publish --dry-run` under `isolatedDeclarations`).
  - **Complete checked-in publish fixture (`.llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/probes/publish-fixture/{deno.json,mod.ts,ssr-query-client.ts,query-guards.ts,mutation-guards.ts,_internal.ts}`)** carrying the exact §3.1 public types, cast-free delegation adapter, full callback-client + retained-handle lifecycle guards, and typed `withSsrQueryClient` implementation (executed automatically inside `probes/run-ga-drift.ts` AND imported directly by Probe P5c):
    - `deno doc --lint ./mod.ts` → **exit 0 (0 diagnostics)**;
    - `deno check --no-lock ./mod.ts ./ssr-query-client.ts` (`strict: true`, `isolatedDeclarations: true`) → **exit 0**;
    - `deno publish --dry-run --allow-dirty` → **exit 0 (`Success Dry run complete`, 0 slow-type errors)**;
    - Direct runtime execution in Probe P5c verifying retained `Query`/`Mutation` handles and `QueryCache.add`/`MutationCache.add`/`Mutation.execute` fail closed after BOTH `dispose()` and parent abort, plus `withSsrQueryClient` error propagation & cache clearing.
  - **Checked-in compile soundness fixture (`probes/ssr-query-client-contract-check.ts`, executed inside `probes/run-ga-drift.ts --orpc-version 2.0.0-beta.53`)**: compiles (`deno check --no-lock`, exit 0) the explicit delegation adapter body (both `.bind(qc)` and typed arrow-forwarding, zero `as never`), all 4 real `@orpc/tanstack-query@2.0.0-beta.53` builders (`queryOptions`, `liveOptions`, `streamedOptions`, `infiniteOptions`), typed inline tuple callbacks, `@netscript/fresh/query` `IslandQueryClient | Pick<IslandQueryClient, ...>` assignability, AND **rejects all 6 incompatible callbacks via `@ts-expect-error`** (`queryKey: string`, `client: number`, **`client: QueryClient & { nonexistentCapability(): number }`**, `signal: string`, mismatched `queryKey` tuples, and `pageParam: string` on numeric `initialPageParam` — mirrored in S2/S4 `packages/fresh/tests/type-fixtures/ssr-query-recipes_type.tsx`).

```ts
import type { QueryClient } from '@tanstack/query-core';

/**
 * Package-owned alias for the underlying TanStack QueryClient supplied to `queryFn` context
 * (`@netscript/fresh/query/ssr`), matching `IslandQueryClient` in `@netscript/fresh/query`.
 */
export type SsrQueryFnClient = QueryClient;

/** Options for creating a request-scoped SSR QueryClient (`@netscript/fresh/query/ssr`). */
export interface SsrQueryClientOptions {
  /** Request abort signal (e.g. `ctx.signal` from `definePage` or `ctx.req.signal`). */
  readonly signal?: AbortSignal;
  /**
   * Optional total SSR prefetch deadline in milliseconds.
   * Must be a finite positive number (> 0); invalid values throw `RangeError` synchronously.
   */
  readonly deadlineMs?: number;
  /** Freshness window applied to prefetched entries (default: `DEFAULT_STALE_TIME`, 30 000 ms). */
  readonly staleTime?: number;
  /**
   * Cache retention window during the SSR request.
   * Default: `Number.POSITIVE_INFINITY` so fast queries are NEVER evicted while slower siblings
   * are still running in `Promise.all`; `dispose()` releases all entries via `clear()`.
   * Overriding to a small finite number risks losing fast prefetches before dehydration.
   */
  readonly gcTime?: number;
  // Added in Phase B (S4 / 0.1.0) only — omitted in Phase A (0.0.11):
  // readonly serializer?: DehydrateQueryClientOptions['serializer'];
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

/**
 * Create a request-scoped SSR QueryClient (`@netscript/fresh/query/ssr`).
 *
 * SSR queries never retry: every query option source is normalized to `retry: false` and
 * `retryDelay: 0`, so no retry timer can outlive the request and user `retry`/`retryDelay`
 * callbacks are never invoked on the server. A failed prefetch is not dehydrated, so the browser
 * island refetches it under its own retry policy.
 */
export function createSsrQueryClient(options?: SsrQueryClientOptions): SsrQueryClient;
/** Run an SSR loader callback with an auto-disposed `SsrQueryClient`. */
export function withSsrQueryClient<TResult>(
  run: (queryClient: SsrQueryClient) => Promise<TResult>,
): Promise<TResult>;
/** Run an SSR loader callback with options and an auto-disposed `SsrQueryClient`. */
export function withSsrQueryClient<TResult>(
  options: SsrQueryClientOptions,
  run: (queryClient: SsrQueryClient) => Promise<TResult>,
): Promise<TResult>;
```

**Exact lifecycle, full execution-surface + microtask-invocation guards, reentrant disposal & cleanup ownership contract (empirically verified in Probe P5c & `QueryClient.prototype` inspection of `@tanstack/query-core@5.108.4`):**

1. **Retention until disposal (`gcTime: Number.POSITIVE_INFINITY`):** Solves the measured `gcTime: 0` eviction bug where fast queries vanished before `dehydrateQueryClient(qc)` while slower siblings ran in `Promise.all`, and schedules zero idle GC timers.
2. **Synchronous validation & pre-aborted `signal`:**
   - Non-finite or `<= 0` `deadlineMs` (`0`, `-10`, `NaN`, `Infinity`) throws `RangeError` synchronously at construction.
   - If `options?.signal?.aborted === true`, the internal `AbortController` aborts immediately with `options.signal.reason`; no parent abort listener is attached and no `deadlineMs` timer is started.
3. **Complete TanStack `5.108.4` execution-surface, callback-client cache boundary & queued-query microtask guards (closing the one-shot abort hole, every `QueryClient` execution path, captured `context.client` cache escapes, AND the immediate `fetchQuery()` + `dispose()` race):**
   - `SsrQueryClient` installs guards on the private `qc` across `defaultQueryOptions` (with an idempotent `WeakSet` so repeated `defaultQueryOptions` calls such as `ensureQueryData(..., { revalidateIfStale: true })` never double-wrap), ALL 9 query execution entrypoints on `@tanstack/query-core@5.108.4`, **AND the underlying cache builders exposed on `context.client` inside `queryFn`**:
     - **Rejecting execution methods** (`fetchQuery`, `ensureQueryData`, `query`, `fetchInfiniteQuery`, `ensureInfiniteQueryData`, `infiniteQuery`): if `disposed || signal.aborted`, immediately reject with `disposed ? AbortError : signal.reason` (0 calls to `queryFn`). A call already in flight when the client closes is cancelled by `cancelQueries()` and follows TanStack's revert semantics. If the query had no data, TanStack rejects with its internal `CancelledError`. The guarded `query.fetch`, which every query execution path goes through (these methods, `refetchQueries`/`invalidateQueries`/`resetQueries` with `throwOnError: true`, and retained handles), translates that to `ssr.signal.reason`: the parent's reason, the deadline's `TimeoutError`, or `dispose()`'s AbortError, whichever closed the client first. A loader awaiting `fetchQuery` therefore learns why the request stopped. If the query already had data, the cancelled refetch resolves with that data. Work already queued or running at closure (a wrapped `queryFn`, `mutationFn`, or behavior-installed `fetchFn` that had not started) also rejects with `ssr.signal.reason`, even when `dispose()` runs in the same turn as a parent abort. Calls made *after* closure keep `disposed ? AbortError : signal.reason`.
     - **Swallowing prefetch methods** (`prefetchQuery`, `prefetchInfiniteQuery`): if `disposed || signal.aborted`, immediately resolve `undefined` (0 calls to `queryFn`), preserving TanStack's swallow-on-error prefetch contract.
     - **Refetch methods** (`refetchQueries`, which TanStack `5.108.4`'s `invalidateQueries` and `resetQueries` delegate to): if `disposed || signal.aborted`, reject with `abortReason()` when `options?.throwOnError === true` and resolve `undefined` otherwise (0 calls to `queryFn`).
     - **Callback-client (`context.client`) & retained-handle lifecycle boundary:** Because TanStack passes the private `qc` as `context.client` to `queryFn`, `createSsrQueryClient()` enforces one uniform closed-lifecycle boundary (`disposed || controller.signal.aborted`) across `qc`, both caches, and every built or added handle:
       - **Client & cache entry points:** `qc.{setQueryData,setQueriesData,mount,setDefaultOptions,setQueryDefaults,setMutationDefaults}`, `qc.getQueryCache().{build,add}`, and `qc.getMutationCache().{build,add}` **throw `abortReason()` synchronously** once closed (preventing reinsertion of prebuilt `Query` or `Mutation` handles after abort or `dispose()`; cache counts remain `[0, 0]` after `dispose()`). `qc.resumePausedMutations()` and `mutationCache.resumePausedMutations()` reject with `abortReason()`; `qc.{invalidateQueries,resetQueries}` short-circuit cleanly (rejecting when `throwOnError: true`, otherwise resolving); `queryCache.{onFocus,onOnline}` no-op.
       - **Retained `Query` handles, last-observer unsubscribe & single-use cancellation revert allowance:** Every `Query` created by `queryCache.build` or added via `queryCache.add` is guarded idempotently (`WeakSet`). Its `options` property becomes an accessor over a Proxy that applies the SSR query policy whenever TanStack reads it: `queryFn` is returned wrapped, `behavior` is returned wrapped, `retry` reads as `false` and `retryDelay` as `0`. Prebuilt queries obey the same bounds, and later writes to the live options cannot undo them. `.fetch(...)` rejects with `abortReason()` when closed (and applies the same guard to override options while active); `.setData(...)`, `.setOptions(...)`, `.reset()`, and `.addObserver(...)` throw `abortReason()` synchronously whenever closed; `.setState(...)` throws `abortReason()` synchronously whenever closed outside a single-use per-query `pendingCancelRevertQuery` allowance armed ONLY during `query.cancel({ revert: true })` OR while `query.removeObserver(...)` removes the query's **last** observer. TanStack's `Query.removeObserver()` calls `this.#retryer.cancel({ revert: true })` directly, deciding from `#abortSignalConsumed` and the retryer rather than `fetchStatus` (a non-manual `setData()` during a fetch marks the query `idle` while its retryer is still pending), so the allowance is armed for every last-observer removal; `cancel()` is a no-op once the retryer has settled. This lets a `QueryObserver` unsubscribe inside `ssr.signal`'s abort listener during `dispose()` or `parent.abort()`. Every `#retryer` call site in `query.ts@5.108.4` is accounted for: `cancel()` (guarded `query.cancel`), `onFocus`/`onOnline` `continue()` (guarded no-ops), `removeObserver` `cancel({ revert: true })` (armed as above), `removeObserver` `cancelRetry()` (flag only, no state write), and `fetch` `continueRetry()` (unreachable once closed). Both `query.setState` (immediately before calling `origSetState`) and `queryCache.notify` (wrapping subscriber dispatch) save and zero `pendingCancelRevertQuery = null` AND `inAbortDispatch = 0` so NO synchronous `QueryObserver` or `QueryCache` subscriber (`updated`, `observerRemoved`, etc.) can inherit either allowance — every subscriber write (`setState`, `invalidate`, `reset`) and every direct post-closure call fails closed with `abortReason()`. `.invalidate()` suppresses mutation without throwing out of Web `EventTarget` dispatch ONLY when invoked synchronously inside `controller.abort()`/`query.cancel()`/`query.removeObserver()` abort dispatch (`@orpc/tanstack-query`'s `liveQuery`/`streamedQuery` `listenAbort` listener), and throws `abortReason()` synchronously on every direct post-closure or cache-subscriber call (leaving `isInvalidated` unchanged in all cases); `.onFocus`/`.onOnline` no-op.
       - **SSR queries never retry:** TanStack's retryer evaluates `retryDelay(failureCount, error)` before `retry` on every failure, then waits on a `sleep()` timer that `cancel()` never clears. Any retry with a non-zero delay therefore leaves a timer (and the closure it holds) alive after `dispose()`. A user `retry` callback can also close the client and still schedule that sleep. So `createSsrQueryClient()` normalizes every query option source to **`retry: false`** and **`retryDelay: 0`**: client defaults, `qc.setDefaultOptions`, `qc.setQueryDefaults`, `qc.defaultQueryOptions`, `queryCache.build`/`add`, and `query.fetch`/`setOptions` overrides. The normalization is silent rather than a `TypeError` because query options are routinely shared between the browser and the server (for example `serviceQueryUtils.x.queryOptions({ retry: 3 })`). This matches TanStack's own server default (`retry: 0`). A failed prefetch is not dehydrated (TanStack's `defaultShouldDehydrateQuery` keeps only `status === 'success'`), so the browser island refetches it under its normal retry policy. User `retry`/`retryDelay` callbacks are never invoked on the SSR client, and no query-core timer is pending after `dispose()` (P5c Control 2d-iii(i)). `SsrQueryClientOptions` has no `retry` field. The policy is applied when TanStack *reads* the options, not only when they are passed in. TanStack builds the retryer after `behavior.onFetch` runs and after the `fetch` cache notification, so a write to `retry`/`retryDelay` from either place is still read as `false`/`0`. If a behavior replaces `context.options`, the wrapped behavior re-applies the policy (P5c Control 2d-iii(k)). The behavior sees the combined signal (TanStack's fetch signal and the client's). A `context.fetchFn` it installs is guarded like a `queryFn`: it is not started once the client is closed, it is deferred a microtask so a same-turn `dispose()` wins, and it is tracked so `dispose()` awaits its cooperative cleanup (P5c Control 2d-iii(m)). A `queryFn` or behavior `fetchFn` that loops inside its own body is user code: it receives the combined abort signal and owns that loop. The guards proxy a shallow mutable copy of every options object, so frozen option objects are accepted without breaking Proxy invariants (P5c Control 2d-iii(l)). TanStack's experimental `persister` option is not supported on the SSR client.
       - **Supported SSR mutation options, retained `Mutation` handles & non-stalling paused-mutation shutdown:** Because TanStack `Mutation` does not expose `retryer.cancel()`, TanStack `retryer.ts` evaluates `retryDelay(failureCount, error)` BEFORE checking `shouldRetry`, and server-side SSR cannot block shutdown on browser `onlineManager` / `focusManager` pause gates, `SsrQueryClient` explicitly supports ONLY **`networkMode: 'always'` (or omitted, defaulted to `'always'`)**, **`retry: false | 0` (or omitted, defaulted to `false`)**, and **`retryDelay: 0` (or omitted, normalized to `0`)** on mutations — passing `'online'`/`'offlineFirst'`, truthy/non-zero `retry`, or any function/non-zero `retryDelay` across `mutationCache.{build,add}`, `mutation.{setOptions,execute,continue}`, or `qc.{setDefaultOptions,setMutationDefaults,defaultMutationOptions}` fails closed with **`TypeError`** before building, adding, or executing (0 cached mutations; direct tampering with `mutation.options.{networkMode,retry,retryDelay}` is re-validated before `execute()`/`continue()`). Every built/added `Mutation` is guarded idempotently (`WeakSet`): `.execute(...)` and `.continue()` reject with `abortReason()` once closed (executing **0** `onMutate`/`mutationFn`/lifecycle callbacks after EITHER parent abort OR `dispose()`) and wrap `mutationFn` with synchronous + microtask abort checks and `inFlight` tracking while active; `.setOptions(...)` and `.addObserver(...)` throw `abortReason()` when closed. **Option-level lifecycle callbacks** (`onMutate`, `onSuccess`, `onError`, `onSettled`) are awaited by `Mutation.execute()`, so they never run once the client is closed. Each guarded mutation's `options` becomes an accessor over a Proxy that reads these four keys at call time, so the rule also covers a mutation that settles after closure (an in-flight `mutationFn` that resolves later, or a drained paused mutation) and callbacks assigned directly to `mutation.options`, per key or by reassigning the object. Before closure, the callbacks run normally. The same Proxy returns `mutationFn` wrapped whenever TanStack reads it, so a `mutationFn` replaced mid-execution (for example inside `onMutate`) is never invoked after closure. **Cache-level callbacks** cannot be installed: `queryCache.config` and `mutationCache.config` are frozen, non-writable properties on the SSR client. **What observers see on closure** follows TanStack's own semantics; the SSR client does not rewrite results (P5c Control 2d-iii(j)). Observer listeners and `MutationObserver.mutate(vars, { onSuccess, onError, onSettled })` per-call callbacks are notifications. TanStack calls them synchronously and does not await them, so they cannot stall disposal; any cache write they attempt fails closed.
         - A query cancelled by closure **reverts** to its pre-fetch state: a `QueryObserver` sees `fetchStatus: 'idle'` and its previous status/data (`status: 'pending'`, `error: null` when it had no data). It is not dehydrated, and the browser fetches it. An awaited `fetchQuery` for it rejects with `ssr.signal.reason` when it had no data, and resolves with the previous data when it had some (P5c Control 2d-iii(n)).
         - A `mutationFn` **already running** at closure settles with its own outcome, because TanStack mutations cannot be cancelled. Observers and per-call callbacks see that outcome (for example `success`). Option-level callbacks still do not run.
         - A mutation that had **not started** (queued behind its scope, or paused) rejects with the closure reason, and observers see `error` with that reason.
         - **Non-stalling paused-mutation shutdown:** On closure (parent abort, deadline expiry, `dispose()`, and `mutationCache.runNext`), `mutationCache.canRun()` unblocks closed settlement and internal `drainPausedMutations()` invokes each paused mutation's private `origContinue` (never exposed externally), so queued same-scope paused mutations reject immediately with `abortReason()` and **0** user `mutationFn` calls — even while TanStack `onlineManager` is offline and `focusManager` is unfocused — while `dispose()` drains `inFlight`, unmounts, clears both caches to `[0, 0]`, and resolves without stalling.

         *(Verified directly against `probes/publish-fixture/mod.ts` in Probe P5c Controls 2d-iii (a)–(n) & required in S2 `query-ssr-lifecycle_test.tsx`. The guards close the documented instance surface of the client, its caches, and their handles; they are not a sandbox. Calls through TanStack prototypes (for example `QueryCache.prototype.build.call(...)`) and direct mutation of private or unregistered external objects are out of scope.)*
       - **Read-only / teardown operations:** `getQueryData`, `cancelQueries`, `clear`, and pre-dispose `dehydrateQueryClient` (allowing best-effort partial SSR dehydration after soft `deadlineMs` or parent abort prior to `dispose()`) remain callable without touching `build()` or `add()`. `dispose()` also calls `qc.unmount()` before `qc.clear()`.
   - **While queued or running:** Every callable `queryFn` resolved through `defaultQueryOptions` or `query.fetch` checks `if (disposed || controller.signal.aborted)` **BOTH** synchronously when wrapped **AND** immediately inside the microtask callback before invoking `origFn({ ...ctx, signal: AbortSignal.any([ctx.signal, ssrClient.signal]) })`. Consequently, calling `const p = qc.fetchQuery(...); qc.dispose();` synchronously before the microtask executes invokes **0** `queryFn` callbacks (verified by the queued-query race control in Probe P5c). Every tracked promise registers in `inFlight: Set<Promise<unknown>>` using `p.then(detach, detach)` (never `.finally(...)` whose derived promise creates unhandled rejections on timeout!). When `ssrClient.signal` aborts, `void qc.cancelQueries()` fires immediately.
   - **`withSsrQueryClient` callback behavior when `prefetchQuery` swallows cancellation:** `prefetchQuery` resolves `undefined` while any sibling queries that succeeded prior to abort remain cached (`gcTime: Infinity`) and `qc.signal.aborted === true`. Callers wanting **best-effort partial SSR** dehydrate `qc` directly (shipping completed queries and letting the browser fetch timed-out ones); callers wanting **strict fail-fast SSR** call `qc.signal.throwIfAborted()` or use `fetchQuery`.
   - Calling `dehydrateQueryClient(ssrClient)` after `dispose()` throws `DOMException(..., 'AbortError')`; calling `dehydrateQueryClient(ssrClient, { includeMutations: true })` throws `TypeError` (tracked via package-internal `packages/fresh/src/application/query-ssr/_internal.ts` shared between `query-ssr/ssr-query-client.ts` and `query/hydration.ts`).
4. **Idempotent AND reentrant `dispose()` / `[Symbol.asyncDispose]()` & honest client-observable vs server-owned cleanup boundary:**
   - Synchronously checks `if (disposePromise) return disposePromise`, sets `disposed = true`, marks the client disposed, clears `deadlineMs` timer (`clearTimeout`), removes parent `signal` abort listener (`removeEventListener`), and **allocates and caches `disposePromise` BEFORE calling `controller.abort(...)` OR `qc.cancelQueries()`**. Any synchronous listener (`ssrClient.signal` abort listener, `QueryCache.subscribe`, `QueryObserver.subscribe`, or `MutationCache.subscribe`) that invokes `ssrClient.dispose()` reentrantly therefore receives the **exact same `Promise<void>` (`===`)** and never initiates a second disposal (verified in Probe P5c Controls 2d & 2d-iii(e)(ii)).
   - Awaits `qc.cancelQueries()` **AND** `Promise.allSettled([...inFlight])` before calling `qc.clear()` and resolving `disposePromise`.
   - **Explicit cleanup ownership boundary (empirically verified in Probe P5c):**
     - **Client-observable cooperative cleanup (guaranteed awaited before `dispose()` resolves):** Every cooperative `queryFn`, client-side stream/reader close, and in-process `createRouterClient` (RFC 0012) generator whose `async finally` runs on the caller's promise chain finishes completely BEFORE `dispose()` / `await using` resolves (verified in Probe P5c with `asyncFinally: true` on `createRouterClient` for both `fetchQuery` and `prefetchQuery`, asserted immediately upon exit with zero post-dispose sleep).
     - **Detached server-side async `finally` behind an HTTP `RPCLink`→`RPCHandler` boundary (owned by the server/transport lifecycle):** Over HTTP `fetch()`, aborting the client signal rejects the client-side `fetch()`/stream immediately, closes client resources cleanly (zero Deno resource/op leaks), and propagates abort to the HTTP handler; any **asynchronous** server-side `finally` runs detached from the aborted client `fetch()` promise and is owned by the **server/transport lifecycle** (e.g., HTTP server request drain / RFC 0011 in-process adapter + `#2714` `SignalSyncHandlerPlugin`), NOT observable or awaited by `SsrQueryClient.dispose()` (verified by the dedicated HTTP `asyncFinally: true` control in Probe P5c waiting until both handlers enter before `dispose()`).
     - **Non-cooperative callbacks:** User callbacks that ignore `AbortSignal` and never settle cannot be forcibly killed in JavaScript; route handlers requiring hard response deadlines against non-cooperative third-party I/O must enforce an outer request timeout.
5. **Pure Web Platform:** Uses `AbortController`, `AbortSignal.any`, `setTimeout`/`clearTimeout`, and `Symbol.asyncDispose` — zero `node:async_hooks`, 100% browser-safe.

#### 3.2 Unconditional-hook Preact context resolution in `<QueryIsland>` & `<HydrationBoundary>` (Decision D3)

Let `isServerRuntime()` be `typeof globalThis.document === 'undefined'`. Both `<QueryIsland>` (`query-island.tsx`) and `<HydrationBoundary>` (`hydration-script.tsx`) share one internal hook that calls every Preact hook **unconditionally** (strictly honoring Rules of Hooks):

```ts
function useResolvedIslandQueryClient(explicitClient?: IslandQueryClient): {
  readonly client: IslandQueryClient;
  readonly inherited: boolean;
} {
  const inheritedClient = useContext(QueryClientContext);
  const ssrFallbackRef = useRef<IslandQueryClient | null>(null);

  if (explicitClient) return { client: explicitClient, inherited: false };
  if (inheritedClient) return { client: inheritedClient, inherited: true };
  if (isServerRuntime()) {
    ssrFallbackRef.current ??= createEphemeralSsrQueryClient(); // retry: false, gcTime: Infinity
    return { client: ssrFallbackRef.current, inherited: false };
  }
  return { client: getIslandQueryClient(), inherited: false };
}
```

**Explicit-client precedence across all nesting orders (verified in Probe P5d):**
- `<QueryIsland queryClient={ssrClient}><MyIsland /></QueryIsland>`: Probe P1e proved Fresh 2.3.3 propagates Preact `QueryClientContext` straight into registered islands during SSR with zero `node:async_hooks`.
- `<QueryIsland><HydrationBoundary state={s}>`: `<QueryIsland>` provides `client`; `<HydrationBoundary>` inherits `client` (`inherited: true`), hydrates it, and renders `<>{children}</>` (zero redundant provider).
- `<HydrationBoundary state={s}><QueryIsland>` or standalone `<HydrationBoundary state={s}>`: `<HydrationBoundary>` resolves `client` (`inherited: false`), hydrates it, and wraps `{children}` in `<QueryClientProvider client={client}>`; inner `<QueryIsland>` inherits `client` seamlessly.
- `<HydrationBoundary state={s} queryClient={A}><QueryIsland queryClient={B}>`: Explicit prop always wins for its subtree — `<HydrationBoundary>` hydrates and provides `A`, while `<QueryIsland queryClient={B}>` overrides context to `B` for its descendants.

#### 3.3 Split render/effect `<HydrationBoundary>` truth table & mutation deduplication (Decision D5)

Upgrade `HydrationBoundary` (`packages/fresh/src/application/query/hydration-script.tsx`) to split render/effect hydration backed by atomic `prepareDehydratedState` (validated in Probe P5d):

| Input channel | Render phase | Existing cache state | Guaranteed first-render behavior |
| --- | --- | --- | --- |
| `state` prop (valid) | SSR (`renderToString`) | Empty (request/ephemeral client) | `newQueries` hydrated synchronously in `useMemo` → **hydrated HTML on first SSR pass** (zero spinner). |
| `state` prop (valid) | Browser initial mount | Empty (`newQueries`) | `newQueries` hydrated synchronously in `useMemo` → **hydrated first paint** (matches SSR HTML). |
| `state` prop (valid) | Browser mount / `<Partial>` swap | Already cached (`existingQueries`) | Renders existing cached value on that pass (safe for sibling islands); defers newer updates (`dehydrated.dataUpdatedAt > existing.dataUpdatedAt`) + `mutations` to `useEffect`. |
| `<QueryHydrationScript id>` only (`state` omitted) | SSR (`renderToString`) | Empty | Script tag is **unavailable on SSR** (`document === undefined`); renders unhydrated unless page passes `state` prop or encloses SSR in `<QueryIsland queryClient={ssrClient}>`. |
| `<QueryHydrationScript id>` only (`state` omitted) | Browser mount / re-render / `<Partial>` swap | Empty or updated `<script>` text | Distinguishes an absent `<script id>` (`null` → no-op) from a present element, reads raw `el.textContent ?? ''` during render, and memoizes `JSON.parse` on raw text (zero extra revision prop): hydrates `newQueries` synchronously before first paint and defers `existingQueries` + `mutations` to `useEffect` on mount, remount, OR re-render when `<script>` text changes; skips re-parsing when text is unchanged. *(Out-of-band DOM mutations to `<script>` that do not trigger a Preact render or remount are not observed via `MutationObserver`.)* |
| Neither `state` (`state === undefined`) nor `<script id>` element present | SSR or browser | Any | No-op hydration; renders children with resolved `QueryClient` and leaves both caches untouched. |
| Malformed `state`, malformed/empty present `<script>` text, or unsupported `codec` | SSR (`state` prop) or browser (either channel) | Any | Fails closed atomically with **`TypeError`** **before** any cache mutation (wrapping JSON syntax errors such as `{` or empty/whitespace present `<script>` text in `TypeError` with `{ cause }`, requiring a plain-object envelope whose prototype is `Object.prototype` or `null` so class instances / `Date` / `Map` / arrays / primitives / `null` / `false` are rejected on BOTH direct `state !== undefined` and present `<script>` channels, and rejecting missing/non-array `queries`/`mutations` or malformed entries; verified by dedicated script-only & direct-prop negative controls in Probe P5d). |

**Unified type-tagged canonical per-`(client, snapshot)` mutation deduplication & value-equality contract (Probe P5d):** TanStack's `hydrate()` appends mutations via `mutationCache.build(...)` without deduplication (`hydration.js:132`). Because Fresh 2.3.3 `<Partial>` back-navigation creates freshly deserialized `props.dehydratedState` objects (not `===` references) and preserves JS types such as `bigint` alongside strings, `HydrationBoundary` applies **one unified type-tagged canonical fingerprint inside its component `useEffect` across BOTH direct `state` props AND `<QueryHydrationScript>` mode**:
- **Zero-cost fast path for SSR:** When `prepared.mutations.length === 0` (always true for `SsrQueryClient`), deduplication short-circuits immediately in `O(1)`.
- **Supported value domain & type-tagged canonical equality (`canonicalMutationsFingerprint`):** Each value in `prepared.mutations` is encoded into a deterministic JSON-serialized type-tagged AST before hashing/storing:
  - **Primitives (strictly distinct across types):** `null` → `["null"]`, `undefined` → `["undef"]`, `boolean` → `["bool", v]`, `string` → `["str", v]`, `number` → `["num", "NaN" | "-0" | "Infinity" | "-Infinity" | v]`, `bigint` → `["bigint", v.toString()]` (so Fresh `jsonify`-distinct `1n` and `"1n"` NEVER collide!).
  - **Built-in non-plain objects:** `Date` → `["date", isoOrInvalid]`, `URL` → `["url", href]`, `RegExp` → `["regexp", source, flags]`, `ArrayBuffer` / typed arrays → `["bin", ctorName, bytes]`, `Set` → `["set", elementsInInsertionOrder]`, `Map` → `["map", entriesInInsertionOrder]`, `Error` → `["err", name, message, cause]`.
  - **Arrays & plain objects:** Arrays preserve element order (`["arr", items]`). Plain objects (`Object.prototype` or `null` prototype) sort own enumerable keys lexicographically (`["obj", sortedEntries]`) and omit `undefined`-valued own properties (matching JSON and `RPCJsonSerializer`'s default `omitUndefinedProperties: true`), so `{ a: 1, b: 2 }` and `{ b: 2, a: 1 }` deduplicate to **1** mutation and switching between direct `state` props and `<QueryHydrationScript>` for equivalent payloads deduplicates to **1** mutation, while `undefined` inside arrays, `Map` entries, `Set` values, and top-level values remains distinct from `null`.
  - **Custom class instances (exact precedence & `#private`-field safety):**
    1. **Registered Phase B `QueryDataSerializerHandler` (`serializer.handlers`):** Checked first (`handler.condition(obj)`) and encoded as `["handler", handlerKey, encode(handler.serialize(obj))]` — gives full cross-clone value equality even for custom classes storing state in `#private` fields.
    2. **Classes implementing `toJSON()`:** Encoded as `["inst-json", ctorName, encode(obj.toJSON())]` — gives full cross-clone value equality even for `#private`-field classes implementing `toJSON()`.
    3. **Public enumerable-property classes:** Encoded as `["inst", ctorName, sortedOwnEntries]` (`new Decimal('10.00')` stays distinct from `{ raw: '10.00' }`). *(Note: custom classes combining non-empty public enumerable properties WITH hidden `#private` state that affects equality must register a `QueryDataSerializerHandler` or implement `toJSON()`, since JavaScript cannot reflect `#private` fields.)*
    4. **Opaque `#private`-only instances (zero own enumerable keys, no `toJSON()`, no registered handler):** Fail safe by assigning a monotonic per-instance ID via a module-scoped `WeakMap<object, number>` (`["opaque-inst", ctorName, id]`) — two distinct private-field instances NEVER collapse into 1 mutation, while repeated effects on the same instance still deduplicate to 1.
  - **Cycle/DAG & non-serializable safety:** An active-ancestor stack guards circular references as `["cycle", depth]` (zero `RangeError`) while preserving value equality between DAG shared sub-objects and freshly deserialized clones. Non-serializable runtime-only values (`symbol`, `function`) are outside the SSR-serializable domain and tagged defensively (`["sym", String(v)]`, `["fn", v.name]`).
- **Module-scoped bounded LRU registry:** `WeakMap<IslandQueryClient, Set<string>>` keyed by destination `IslandQueryClient` (auto-GC'd when the client is collected; reset cleanly when `resetIslandQueryClient()` replaces the browser singleton), storing up to **`MAX_SEEN_MUTATION_SNAPSHOTS = 64`** distinct non-empty fingerprints per client (hits refresh the entry to most-recent; inserts past 64 evict the oldest entry).
- **Exact scoped guarantee (exercised directly through Preact's real `PrototypeBoundary` component `useEffect` with public props only in Probe P5d and scheduled in S2/S4 `packages/fresh/tests/query-hydration-boundary_browser.ts`):**
  1. Equivalent snapshots with reordered plain-object keys (`{ a: 1, b: 2 }` vs `{ b: 2, a: 1 }`) or arriving across input channels (both `direct → script` and `script → direct`) deduplicate to **1** mutation on the same client.
  2. Dedicated script-only boundaries (no `state` prop) advance `1 → 2 → 2` on `A → B → A` under **both** a stable mounted boundary re-rendering with updated `<script>` text AND unmount/remount navigation.
  3. Distinct values preserved across JSON / Fresh `jsonify` / `RPCJsonSerializer` (`1n` vs `"1n"`, `Date`/ISO, `Set`/`Array`, `Map`/plain object, `NaN`/`null`/`undefined`, public-field custom class vs plain object, AND distinct opaque `#private`-only class instances) NEVER collapse, while `#private` classes with `toJSON()` or a registered `QueryDataSerializerHandler` deduplicate equal values across distinct instances.
  4. Revisiting `A1 → B → A2` produces **2** mutations, never 3, while `A` remains among the 64 most-recently-seen non-empty snapshots on that client (touching `A` refreshes its LRU slot; once evicted past 64 distinct newer snapshots, re-seeing `A` hydrates again).
  5. Switching a mounted boundary from `clientA` to `clientB` with identical or newly deserialized `stateA` hydrates `clientB`'s mutations once.

**Fixture split in S2:** Split `packages/fresh/src/application/query/hydration-script.test.tsx` into (a) a `<QueryHydrationScript>` escaping test using a real dehydrated query whose data contains `<unsafe>` / `</script>` and (b) dedicated `<HydrationBoundary>` SSR synchronous hydration, absent-state, and malformed-state `TypeError` tests. Browser integration tests in S2/S4 additionally verify real browser hydration commits, reverse nesting, provider overrides, repeated effects with mutations, and full → named `<Partial name="main">` → back navigation.

#### 3.4 Fail-closed `getIslandQueryClient()` SSR guard in S2 (`0.0.11`, Decision D4, closes `#1245`)

**Locked decision (zero F-14 `console.*` debt & zero residual SSR leak window):**

In **S2 (`0.0.11`)**, `getIslandQueryClient()` throws `new Error('getIslandQueryClient() is client-only and cannot be called during SSR; use createSsrQueryClient()/withSsrQueryClient() in route loaders and <QueryIsland><HydrationBoundary> or useQueryClient() in islands.')` whenever `isServerRuntime()` is `true`.

- **Why fail closed in S2 (`0.0.11`) instead of logging `console.warn`:**
  1. **F-14 compliance:** NetScript Doctrine F-14 (`09-anti-patterns-and-fitness-functions.md:301-303`) forbids `console.*` outside `presentation/` and `examples/`; `query-client.ts` lives in `packages/fresh/src/application/query/`.
  2. **Zero residual SSR leak exposure:** Any direct SSR call to `getIslandQueryClient()` is an active cross-tenant data leak (Probe P5a).
  3. **Matches existing published contract:** `query-client.ts:26-27` ALREADY declares `@throws {Error} If called during server-side rendering...` (`#1245`), and `git grep getIslandQueryClient packages/` verified ZERO workspace tests call it on the server once S2 migrates `ServiceShowcaseLab.tsx` and `tutorial-examples_type.tsx` (`island-hydration-observation.ts` executes in the browser where `document` exists).
- **All first-party callers & current docs migrate in S2:** `packages/fresh/tests/fixtures/route-binding-browser/routes/examples/(_islands)/ServiceShowcaseLab.tsx`, `packages/fresh/tests/type-fixtures/tutorial-examples_type.tsx`, `docs/site/tutorials/live-dashboard/04-definePage-QueryIsland.md`, `docs/site/web-layer/query-bridge.md`, and `docs/site/web-layer/query.md` all move off direct `getIslandQueryClient()` in **S2** (eliminating any S2 vs S5 scheduling contradiction).

---

### 4. `@netscript/sdk` `createServiceQueryUtils`, `defineServices()` & `createNetScriptQueryClient` (**derived**)

#### 4.1 Zero `@orpc/*` public re-exports & compilable named serializer contract (F-5, F-15, AP-14, RFC 0001)

`RPCJsonSerializer`, `StreamQuerySSRUtilsPlugin`, `createHydrationOptions`, and `createStructuralSharing` stay strictly private inside `@netscript/sdk` and `@netscript/fresh`. All 6 new Phase B hydration/serializer exports live on a dedicated ≤ 20-export subpath **`@netscript/sdk/query-client/hydration`** (`packages/sdk/src/query-client/hydration.ts`, exported as `"./query-client/hydration"` in `packages/sdk/deno.json` — `packages/sdk/src/query-client/` goes `7 → 8 ≤ 12` F-16 PASS, `packages/sdk/src/ports/` stays `12/12` F-16 PASS, `@netscript/sdk/query-client` stays `39 → 39` **+0 exports** F-5 PASS, standalone `deno doc --lint ./src/query-client/hydration.ts` reports **0 diagnostics**):

```ts
/** Stored custom JSON serializer handler (contravariance-safe; maps 1:1 to oRPC v2 `RPCJsonSerializerHandler`). */
export interface QueryDataSerializerHandler {
  /** Runtime predicate identifying values handled by this serializer. */
  condition(value: unknown): boolean;
  /** Encode a matched value into JSON-compatible data (`never` parameter allows concrete typed handlers without `any`). */
  serialize(value: never): unknown;
  /** Validate wire data and reconstruct the value; throw TypeError on mismatch. */
  deserialize(serialized: unknown): unknown;
  /**
   * When `true`, skip recursive traversal of the value returned by `serialize()`.
   * @default false
   */
  readonly isTerminal?: boolean;
}

/**
 * Define a type-safe custom `QueryDataSerializerHandler` with full contextual type inference
 * on `serialize(value)` (zero `TS18046`, zero `any`; verified with `deno check`).
 */
export function defineQueryDataSerializerHandler<TValue, TSerialized = unknown>(handler: {
  /** Type guard identifying values handled by this serializer. */
  condition(value: unknown): value is TValue;
  /** Encode a matched `TValue` into JSON-compatible data. */
  serialize(value: TValue): TSerialized;
  /** Validate wire data and reconstruct `TValue`; throw TypeError on mismatch. */
  deserialize(serialized: unknown): TValue;
  /**
   * When `true`, skip recursive traversal of the value returned by `serialize()`.
   * @default false
   */
  readonly isTerminal?: boolean;
}): QueryDataSerializerHandler {
  return handler as QueryDataSerializerHandler;
}

/** Package-owned serializer options mapped internally to oRPC v2 `RPCJsonSerializerOptions`. */
export interface QueryDataSerializerOptions {
  /**
   * Named type handlers extending, overriding, or disabling (`undefined`) built-in oRPC handlers
   * (`undefined`, `bigint`, `date`, `nan`, `infinity`, `url`, `set`, `map`).
   * Register custom handlers via `defineQueryDataSerializerHandler(...)` for full `value` inference.
   * Keys must be non-empty strings; invalid entries throw `TypeError` synchronously at construction.
   */
  readonly handlers?: Readonly<Record<string, QueryDataSerializerHandler | undefined>>;
  /**
   * Omit object properties whose value is `undefined`.
   * @default true
   */
  readonly omitUndefinedProperties?: boolean;
}
```

**Construction-time validation (S3):** Internal `toRpcJsonSerializer(options)` validates every entry in `options.handlers`: rejects empty keys (`key.trim().length === 0`) and rejects non-`undefined` values missing `condition`, `serialize`, or `deserialize` functions with `TypeError`.

#### 4.2 `CreateServiceQueryUtilsOptions`, `DefineServiceConfig` & `StreamQuerySSRUtilsPlugin` (Decision D6)

**Phase A (`S1` / `0.0.11`, v1 `^1.16.6` — `packages/sdk/src/query-client/create-service-query-utils.ts`; zero dead/no-op options):**

```ts
/** Options for `createServiceQueryUtils` during Phase A (oRPC v1 `^1.16.6`). */
export interface CreateServiceQueryUtilsOptions {
  /**
   * Key path prefix used by `@orpc/tanstack-query` v1.
   * @deprecated Migrates to string `prefix` in 0.1.0 (oRPC v2 GA).
   */
  path?: string[];
}
```

**Phase B (`S3` / `0.1.0`, v2 `^2.0.0`):** `SsrStreamingMode` is exported from `@netscript/sdk/query-client/hydration` (`packages/sdk/src/query-client/hydration.ts`). On existing barrels (`packages/sdk/src/query-client/create-service-query-utils.ts`), `CreateServiceQueryUtilsOptions` uses matching inline structural shapes so standalone `deno doc --lint ./src/query-client/mod.ts` emits **0 new diagnostic identities** while staying 100% bidirectionally assignable with `SsrStreamingMode` and `QueryDataSerializerOptions`:

```ts
/** Controls automatic `StreamQuerySSRUtilsPlugin` composition (`@netscript/sdk/query-client/hydration`). */
export type SsrStreamingMode = 'auto' | 'server' | 'client' | false;

/** Options for `createServiceQueryUtils` during Phase B (oRPC v2 `^2.0.0`). */
export interface CreateServiceQueryUtilsOptions {
  /** Single string prefix prepended as element 0 of every generated query key. */
  prefix?: string;
  /**
   * Automatic `StreamQuerySSRUtilsPlugin` mode for `streamedOptions` and `liveOptions`.
   * - `'auto'` (default): delegates to TanStack `environmentManager.isServer()`.
   * - `'server'`: forces `isServer: true` (`settleOnFirstData: true`).
   * - `'client'`: forces `isServer: false` (`refetchOnMount: 'always'`; essential in Deno tests & hybrid Deno WebViews where `environmentManager.isServer()` is hardcoded `true` even with shimmed `window`, Probe P2b).
   * - `false`: omits `StreamQuerySSRUtilsPlugin`.
   */
  ssrStreaming?: 'auto' | 'server' | 'client' | false;
  /** Named serializer handlers structurally identical to `QueryDataSerializerOptions` (upstream oRPC `#2305`). */
  serializer?: {
    readonly handlers?: Readonly<
      Record<
        string,
        {
          condition(value: unknown): boolean;
          serialize(value: never): unknown;
          deserialize(serialized: unknown): unknown;
          readonly isTerminal?: boolean;
        } | undefined
      >
    >;
    readonly omitUndefinedProperties?: boolean;
  };
}
```

**`defineServices()` parity & standalone doc-lint hygiene for browser & server callers (S3):** `DefineServiceConfig` (`packages/sdk/src/presets/define-services.ts`) replaces deprecated `queryPath?: string[]` with `queryPrefix?: string` (defaulting to service map key `key`), and adds optional `querySerializer` and `ssrStreaming` forwarded directly into `createServiceQueryUtils(client, { prefix: config.queryPrefix ?? key, serializer: config.querySerializer, ssrStreaming: config.ssrStreaming })`. On existing barrels (`CreateServiceQueryUtilsOptions`, `NetScriptQueryClientOptions`, `DefineServiceConfig`), `serializer` / `querySerializer` / `hydration` / `ssrStreaming` declare the matching inline structural shape (`'auto' | 'server' | 'client' | false` and inline `{ handlers?, omitUndefinedProperties? }`) structurally identical to `@netscript/sdk/query-client/hydration`'s `QueryDataSerializerOptions` and `SsrStreamingMode`, so standalone `deno doc --lint` on `./src/query-client/mod.ts` and `./src/presets/mod.ts` introduces **0 new diagnostic identities** while browser and server callers share `acmeQuerySerializer: QueryDataSerializerOptions` with zero casts (verified by `packages/sdk/tests/type-fixtures/query-serializer-consumer_type.ts` and `packages/sdk/tests/query-client/service-query-utils-v2_test.ts`).

#### 4.3 `wrapContributionAwareUtils`, top-level `settleOnFirstData`, distinct key types & `clientKey` (Decision D7)

1. **S1 (`0.0.11`, v1 `^1.16.6`) alias precedence & partition parity:**
   - `createServiceQueryUtils` exposes v2 aliases (`streamedKey`, `streamedOptions`, `liveKey`, `liveOptions`, plus `fnOptions` on streamed calls) delegating to v1 `experimental_*` and `queryFnOptions`.
   - **Precedence rule:** When a caller supplies both `fnOptions` and deprecated `queryFnOptions`, `fnOptions` takes precedence (`queryFnOptions: fnOptions ?? queryFnOptions`).
   - `wrapContributionAwareUtils` partitions BOTH v1 (`experimental_*`) and v2 (`streamed*`, `live*`) names identically alongside `query*` and `infinite*`, leaving `.key()` and `.mutation*` unpartitioned.
   - *(Note on verification: Probe P4c provides prototype evidence against `npm:@orpc/tanstack-query@1.16.6` in the mixed-version probe runner where Deno resolves `@orpc/client` to beta.53; S1 acceptance therefore runs `packages/sdk/tests/query-client/service-query-utils-v1-aliases_test.ts` on the workspace's pure v1 `^1.16.6` dependency graph.)*
2. **S3 (`0.1.0`, v2 `^2.0.0`) option placement & distinct key input/output contracts (verified in Probe P4 & `@orpc/tanstack-query@2.0.0-beta.53/dist/{types,key}.d.ts`):**
   - Switches to `createRouterUtils(client, { prefix, serializer, plugins })`; removes deprecated `experimental_*`, `queryFnOptions`, `refetchMode: 'replace'`, `path`, and `queryPath`.
   - **`settleOnFirstData?: boolean` is TOP-LEVEL** on `ServiceProcedureStreamedOptions` and `ServiceProcedureLiveOptions` (matching beta.53 `StreamedOptionsIn` and `LiveOptionsIn` — NEVER nested inside `fnOptions`!).
   - **Distinct key input vs serialized output types (zero extra barrel exports):** Caller input stays typed (`ServiceOperationKeyOptions<TInput, TType>` with `ServicePartialInput<TInput>`), while the returned key tuple `ServiceOperationKey` inlines v2's serialized runtime payload object (`input?: unknown`, `inputMeta?: Readonly<Record<string, readonly string[]>>`, `skipToken?: TType extends 'mutation' ? never : true`) using already-exported `ServiceOperationType` and `ServiceStreamedKeyOptions` — keeping `@netscript/sdk/query-client` strictly at **39/39 (+0)** exports:
     ```ts
     export type ServiceOperationKey<
       _TInput = unknown,
       TType extends ServiceOperationType = ServiceOperationType,
     > =
       | readonly [
           path: readonly string[],
           options: {
             readonly type?: TType;
             readonly input?: unknown;
             readonly skipToken?: TType extends 'mutation' ? never : true;
             readonly inputMeta?: Readonly<Record<string, readonly string[]>>;
             readonly fnOptions?: TType extends 'streamed' ? ServiceStreamedKeyOptions : never;
           },
         ]
       | readonly [
           prefix: string,
           path: readonly string[],
           options: {
             readonly type?: TType;
             readonly input?: unknown;
             readonly skipToken?: TType extends 'mutation' ? never : true;
             readonly inputMeta?: Readonly<Record<string, readonly string[]>>;
             readonly fnOptions?: TType extends 'streamed' ? ServiceStreamedKeyOptions : never;
           },
         ];
     ```
   - **Verified v2 partitioning invariants (Probe P4):** Covers all 4 read methods (`query`, `streamed`, `live`, `infinite`) + explicit `queryKey` overrides, keeps `.key()`/`.mutationKey()` unpartitioned, preserves `StreamQuerySSRUtilsPlugin` defaults and top-level `settleOnFirstData`, and passes the full partitioned key into `TANSTACK_QUERY_OPERATION_CONTEXT_SYMBOL.key`.
   - **Invalidation contract for `prefix` (Probe P4b):** `prefix: 'orders'` emits `['orders', ['list'], { type: 'query', ... }]`. `toClientKeyPrefix('orders')` still prefix-matches service-wide; `toClientKeyPrefix('orders', 'list')` matches `createQueryFactory` (`queries.orders.list`) ONLY — callers invalidating `createServiceQueryUtils` MUST use `queryUtils.orders.list.key()` (or `queryUtils.orders.key()`).
3. **`createNetScriptQueryClient` (`packages/sdk/src/query-client/query-client-factory.ts`):**
   - **S1 (`0.0.11`):** Widens `retry?: number | boolean`.
   - **S3 (`0.1.0`):** Adds `hydration?: boolean | QueryDataSerializerOptions` (default `true` — installs internal `createHydrationOptions({ serializer })` and registers `{ enabled, serializer }` readable via `getQueryClientHydrationConfig(client)`).
4. **`#1245` `clientKey()` semantics (S1, `packages/sdk/src/query/query-factory.ts:233-237`):**
   - Keep `clientKey()` zero-argument prefix semantics (`[resource, action] as const`) explicit for resource/action prefix invalidation.
   - Change `props ? ... : ...` to `props !== undefined ? [resource, action, { input: props }] as const : [resource, action] as const`, so falsy procedure inputs (`0`, `""`, `false`, `null`) produce exact 3-element keys instead of collapsing onto the 2-element prefix.
   - Document & test that for **partitioned** contribution-aware queries, exact cache lookup/seeding MUST use `queries.<svc>.<action>.queryOptions(input, { context }).queryKey` (which appends `$netscript.sdk-context`), while `clientKey()` remains the unpartitioned invalidation prefix.

---

### 5. Zero-break `IslandQueryOptions` & overloaded island hooks (Decision D8, Phase A S2 → Phase B S4)

Round 1 evaluation empirically proved two type-compatibility pitfalls with a naive 4-generic widening of `IslandQueryOptions`:
1. Changing `IslandQueryOptions.queryFn` from `() => ...` to `(ctx: ...) => ...` breaks existing consumers that call `options.queryFn()` directly (`TS2554`).
2. Defaulting a 4th generic `TQueryKey = QueryKey` breaks explicit 1–3 type argument hook calls against DataTag-branded v2 options (`useQuery<Order>(v2Options)` → `TS2345`).

**Locked phased solution (zero new `@netscript/fresh/query` barrel exports; empirically verified via `deno check` across all 10 cases & Probe P6, plus Deno `2.9.8` `deno doc --lint` verification):**

- **Phase A (`0.0.11`, S2 — 100% source-compatible, +0 barrel exports, zero `TS2554`, zero `TS2345`, zero `private-type-ref`):**
  1. `IslandQueryOptions<TData = unknown, TError = unknown, TSelected = TData>` retains `queryKey: QueryKey` and `queryFn: () => Promise<TData> | TData` (preserving direct `options.queryFn()` calls!) while adding optional `refetchOnMount?: boolean | 'always'` and `structuralSharing?: boolean | ((oldData: unknown, newData: unknown) => unknown)`.
  2. Overload `useIslandQuery`, `useIslandSuspenseQuery`, `useQuery`, and `useSuspenseQuery` in `packages/fresh/src/application/query/hooks.ts` with two `--isolatedDeclarations`-clean signatures using inline structural object types referencing ONLY already-exported `IslandQueryClient`, `QueryKey`, and `IslandQueryOptions` (avoiding ANY new named export on the 50-export `@netscript/fresh/query` barrel and producing zero `private-type-ref` `deno doc --lint` diagnostics):
     - **Overload 1 (inferred tuple `queryKey` for inline context-using `queryFn`):**
       ```ts
       export function useIslandQuery<
         TData = unknown,
         TError = unknown,
         TSelected = TData,
         TQueryKey extends QueryKey = QueryKey,
       >(
         options: Omit<IslandQueryOptions<TData, TError, TSelected>, 'queryKey' | 'queryFn'> & {
           readonly queryKey: TQueryKey;
           readonly queryFn: (context: {
             readonly client: IslandQueryClient;
             readonly queryKey: TQueryKey;
             readonly signal: AbortSignal;
             readonly meta: Record<string, unknown> | undefined;
           }) => Promise<TData> | TData;
         },
       ): IslandQueryResult<TSelected, TError>;
       ```
     - **Overload 2 (0–3 explicit type args + DataTag-branded v2 + `ServiceProcedureQueryResult` + `ActionMethod` + legacy `IslandQueryOptions`):**
       ```ts
       export function useIslandQuery<
         TData = unknown,
         TError = unknown,
         TSelected = TData,
       >(
         options: Omit<IslandQueryOptions<TData, TError, TSelected>, 'queryKey' | 'queryFn'> & {
           readonly queryKey: QueryKey;
           readonly queryFn: (context: {
             readonly client: IslandQueryClient;
             readonly queryKey: never;
             readonly signal: AbortSignal;
             readonly meta: Record<string, unknown> | undefined;
           }) => Promise<TData> | TData;
         },
       ): IslandQueryResult<TSelected, TError>;
       ```
  3. Fix `useInfiniteQuery` and `useSuspenseInfiniteQuery` (`packages/fresh/src/application/query/hooks.ts:228,239`) to return `IslandInfiniteQueryResult<TData, TError, TPageParam>` (verified with explicit inference fixtures through both public infinite-hook aliases in `packages/fresh/tests/type-fixtures/query-hooks-compat_type.tsx` in S2).
  4. Update `ServiceProcedureQueryResult<TOutput>` (`packages/sdk/src/ports/service-query-utils.ts:93-113`) in S1 to expose optional `refetchOnMount?: boolean | 'always'` and `structuralSharing?: boolean | ((oldData: unknown, newData: unknown) => unknown)`.
- **Phase B (`0.1.0`, S4 — breaking unification):** Unify `IslandQueryOptions.queryFn` onto the inline 4-field context parameter shape (keeping both hook overloads so 0–3 explicit type arguments against DataTag v2 options continue compiling cleanly with +0 barrel growth!).

---

### 6. Integration with RFCs 0010, 0011, 0012, 0013 & companion issues (`#2618`, `#2712`, `#2714`, `#2715`, `#2717`) (**derived**)

1. **RFC 0011 (`@netscript/sdk/in-process`, shipped in `#2721`) & RFC 0012 (`createRouterClientTransport`) SSR loaders:**
   - Server loaders construct a server service client via RFC 0011's `createInProcessTransport({ app })` / `createInProcessServiceClient({ ... })` (when HTTP-edge middleware, `Set-Cookie`, or raw routes matter) or RFC 0012's `createRouterClientTransport(startedService)` (avoiding HTTP framing — 5.6×–7.2× faster on RFC 0012's benchmark small-unary and 12.8 KiB list workloads; ratios narrow under network/crypto authenticators), then pass it to `createServiceQueryUtils(serverClient, { prefix: 'orders', ssrStreaming: 'server', serializer })`.
   - **Key-parity invariant:** Server and browser `createServiceQueryUtils` MUST share the same `prefix`, the same `serializer`, and the same RFC 0001 contribution partition tuple so SSR-dehydrated keys match browser observer keys identically.
   - **Transport note (measured, Probe P2a):** For `streamedOptions` with `settleOnFirstData: true`, `createRouterClient` (RFC 0012) avoids starting the generator body (`opened=0`), whereas HTTP `RPCLink`→`RPCHandler` (RFC 0011/HTTP) starts the handler (`httpHandlerCalls=1`) and cancels it cleanly (`httpFinallyRan=true`). Both settle as `[]` with zero leaks.
2. **RFC 0013 S3 (`#2709`) & SDK transport hardening (`#2723`, `#2724`, merged on `origin/main` `a5eb5e661`) — mandatory S3 preservation invariants:**
   - `packages/sdk/src/internal/fetch-rpc-link.ts` enforces `redirect: 'error'` (`#2709`) and `packages/service/src/primitives/rpc-protocol-guard.ts` provides RPC-scoped `X-NetScript-RPC-Protocol` readiness. Browser islands hydrating from SSR automatically inherit the redirect guard and `0.1.0` protocol negotiation without extra query-layer configuration.
   - **Transport invocation receiver safety (`#2723`, `393166564`):** `createTracedRpcFetch` captures `bindGlobalThis = transportFetch === globalThis.fetch` at link creation and delegates through `invokeTransportFetch` (`Reflect.apply(transportFetch, globalThis, [request, init])` for ambient WHATWG fetch so browser `Window.prototype.fetch` WebIDL brand checks pass even if `globalThis.fetch` is later reassigned; unbound invocation for custom transports so `options` is never `this`). **S3 MUST preserve** this exact receiver-binding behavior across oRPC v2 `RPCLink` and pass `packages/sdk/tests/integration/fetch-rpc-unbound-receiver_test.ts`.
   - **RFC 0001 partition-keyed GET deduplication (`#2724`, `3e7bdc5d0`):** `packages/sdk/src/internal/partitioned-dedupe-plugin.ts` (`createPartitionedDedupePlugin`, `order: 4_000_000`) and `packages/sdk/src/internal/client-contributions/dedupe-partition.ts` (`resolveSdkClientDedupePartition`) scope oRPC `DedupeRequestsPlugin` queues per active `(cacheGroup, partitionKey)` with automatic idle-bucket eviction, guaranteeing concurrent unsignalled `GET` calls from distinct RFC 0001 response-cache partitions never coalesce while failing closed (bypassing coalescing) for `direct-only` or unresolvable partitions and signalled calls (`call.signal !== undefined` or `request.signal !== undefined`). **S3 MUST preserve** per-partition GET coalescing, idle-bucket eviction, and fail-closed isolation on oRPC v2 `RPCLink`/`DedupeRequestsPlugin` and pass `packages/sdk/tests/integration/get-dedupe-partition-parity_test.ts` and `packages/sdk/tests/client-contribution-private-surface_test.ts`.
   - **`no-store` deduplication exclusion & per-call `cache`/`signal` forwarding (`#2724`, `3e7bdc5d0`):** `packages/sdk/src/internal/transport-policy.ts` sets `dedupePredicate: (call) => call.method === 'GET' && call.cache !== 'no-store'`; `createPartitionedDedupePlugin` bypasses `cache: 'no-store'` (explicit or procedure metadata), non-dedupe explicit `RequestCache` directives (such as `'reload'`), and signalled calls; and `createTracedRpcFetch` forwards resolved `cache` (excluding default `'default'`) and resolved `signal` (`context?.signal ?? preparedCall?.call.signal`) into `nextInit`. **S3 MUST preserve** this `no-store` exclusion, non-dedupe cache/signal bypass, and `cache`/`signal` forwarding across oRPC v2 transport cut-over and pass `packages/sdk/tests/transport-policy_test.ts` and `packages/sdk/tests/integration/get-dedupe-partition-parity_test.ts`.
3. **`#2618` (Vite SSR server-only discovery):**
   - Server-only client factories (Aspire discovery env vars, `createInProcessTransport` / `createInProcessServiceClient`, `createRouterClientTransport`) remain under `(_server)/` or server-only modules imported by route loaders; browser islands import only public browser clients + `(_shared)/` `QueryDataSerializerOptions`.
   - Direct browser-import graph tests (`packages/sdk/tests/query-client/query-client-browser-import_test.ts` in S1/S3 and `packages/fresh/tests/query-browser-import_test.ts` in S2/S4) verify zero `node:*`, `@netscript/kv`, or `@netscript/logger` edges from `@netscript/sdk/query-client`, `@netscript/sdk/query-client/hydration`, `@netscript/fresh/query`, AND `@netscript/fresh/query/ssr` directly (supplementing existing `define-services-browser-import_test.ts`, which checks SDK root and presets).
4. **RFC 0010 (`#922` — `<Partial name="main">`, `<FrontendZone>`, `@netscript/fresh/plugins` redaction & hydration weight):**
   - Probe P1e verified Fresh 2.3.3 `?fresh-partial=true` (`<script id="__FRSH_STATE_...">`) round-trips codec-tagged `DehydratedState` identically to full-document SSR.
   - Deferring updates for existing cached queries to `useEffect` ensures `<Partial name="main">` swaps update shared tab cache without breaking sibling islands.
   - Eliminating the double-payload (`initialData` + `dehydratedState`) pattern removes the duplicate serialized copy from SSR HTML (**derived** payload-size reduction; exact byte savings vary by query payload and will be measured in S5).
   - Once RFC 0010 (`#922`) delivers `@netscript/fresh/plugins` (absent from `packages/fresh/deno.json:6-24` on `origin/main` `a5eb5e661`), S5 exercises its redaction & `assertNoUnredactedSecrets` API starting from raw unredacted secrets and `PrincipalPort` across full HTML, `?fresh-partial=true`, and `<QueryHydrationScript>`.
5. **Companion oRPC v2 RFCs:**
   - **`#2714` (`SignalSyncHandlerPlugin` / `Timeout*`):** Composes with `createSsrQueryClient({ signal: ctx.signal, deadlineMs })` to propagate SSR aborts cleanly to HTTP/in-process handlers.
   - **`#2715` (`CookieJarLinkPlugin`):** Any SSR cookie jar MUST be scoped per-request alongside `createSsrQueryClient` (never module-global).
   - **`#2717` (`BatchLinkPlugin`):** `Promise.all([qc.prefetchQuery(...), qc.prefetchQuery(...)])` inside `withSsrQueryClient` batches unary SSR prefetches cleanly while excluding streaming procedures.
   - **`#2712` (Auto-MCP RFC):** Orthogonal read-only contract metadata layer.

---

### 7. Canonical decision matrix (`initialData` vs full dehydration vs live/streamed vs Durable Streams) (**derived**)

| Scenario | Recommended pattern | Server cost / HTML payload | Live updates / client behavior |
| --- | --- | --- | --- |
| **Single query, JSON/Fresh-native data, one island** | `initialData` + `initialDataUpdatedAt` via island props | Lowest — zero server `QueryClient`, zero dehydrated metadata envelope | Fresh for `staleTime` (`30s`), then normal client refetch |
| **Multiple queries, sibling islands sharing cache, infinite queries, or custom `QueryDataSerializerOptions` value objects** | `withSsrQueryClient` + `dehydrateQueryClient` + `<QueryIsland><HydrationBoundary state={...}>` (or `<QueryHydrationScript>`) | One codec-tagged `DehydratedState` (`codec: 'orpc-rpc-json-v2'`) shared across all islands | Sync first paint (SSR + client for `newQueries`), shared cache dedup & mutation invalidation |
| **SSR-rendered latest snapshot + server-pushed updates (single-client RPC stream)** | `liveOptions` inside `withSsrQueryClient({ deadlineMs })` + `StreamQuerySSRUtilsPlugin` (`ssrStreaming: 'auto'`) | Awaits chunk #1 on SSR, closes stream cleanly, hydrates chunk #1 into HTML | Instant chunk #1 paint + automatic `refetchOnMount: 'always'` stream reopen on client |
| **Append-only chunk/token stream (AI output, log tail)** | `streamedOptions` + `StreamQuerySSRUtilsPlugin` (or client-only `enabled` after mount) | Settles on connect as `[]` (0 chunks pulled on SSR) | Opens stream on client mount (`refetchMode: 'reset' \| 'append'`, `maxChunks`) |
| **Multi-client fan-out, durable replay/resume, local SQL-like relational queries, or offline sync** | Durable Streams + TanStack DB `useLiveQuery` (`@netscript/fresh/query`) | Optional initial snapshot; stream offset managed by `StreamDB` | Persistent resumable stream with reactive collection joins (`liveOptions` does **not** replace `useLiveQuery`) |

> **Prohibited anti-pattern (double payload) & locked S5 CLI disposition:** Never return **both** `initialData` and `dehydratedState` for the **same query** from a route loader. Because `packages/cli/src/kernel/assets/resource-slice/(_islands)/ResourceIsland.tsx.template` renders a single query via `useIslandQuery` with `initialData` + `initialDataUpdatedAt` (`cachedAt`) + `clientKey` (and never reads `dehydratedState`!), **S5 retains `initialData` + `initialDataUpdatedAt` in the generated single-query resource slice** and removes the unused `createNetScriptQueryClient()` and `dehydratedState: dehydrateQueryClient(queryClient)` from `resource-loaders.ts.template` — updating the loader template, `packages/cli/src/kernel/assets/embedded.generated.ts`, and the exact resource-slice golden tests (`packages/cli/src/kernel/application/resource-slice/render-resource-slice_test.ts`, `packages/cli/src/public/features/generate/resource/generate-resource_test.ts`, `packages/cli/src/public/features/generate/resource/generate-resource-command_test.ts`, `packages/cli/e2e/src/application/gates/scaffold/resource-slice-gates_test.ts`) together while preserving `packages/cli/e2e/src/application/gates/scaffold/runtime/island-hydration-observation.ts`'s `['users', 'list']` assertion intact.

---

### 8. Doctrine, JSR, and Fitness Gate compliance (**source-inspected**, **measured** & **derived**)

| Rule | Doctrine requirement | Planned compliance & explicit disposition | Arch-debt impact |
| --- | --- | --- | --- |
| **Archetypes** | `@netscript/sdk` (Archetype 2 — Keep), `@netscript/fresh` (Archetype 4 — Keep), `@netscript/cli` (Archetype 6 — Keep) | Strict alignment across all slices. | None |
| **F-1 (File size)** | ≤ 500 LOC warn, ≤ 800 LOC fail (`packages/**/*.ts`) | `query-ssr/mod.ts` (~25 LOC pure re-export manifest per `05-folder-structure.md:14`), `query-ssr/ssr-query-client.ts` (~440 LOC), `query-ssr/query-guards.ts` (~350 LOC), `query-ssr/mutation-guards.ts` (~300 LOC), `query-ssr/_internal.ts` (~40 LOC) — sizes measured on the checked-in reference fixture, where `.llm/tools/fitness/check-doctrine.ts` reports 0 F-1 findings — `query-ssr/hydration-codec.ts` (~60 LOC, S4), `query-client.ts` (63 → ~85 LOC), `hydration.ts` (273 → ~370 LOC), `hydration-script.tsx` (87 → ~210 LOC), `sdk/query-client/hydration.ts` (~130 LOC), `sdk/internal/query-client-hydration-registry.ts` (~25 LOC), `create-service-query-utils.ts` (149 → ~230 LOC), `service-query-utils.ts` (296 → ~340 LOC) — all well under 500 LOC. | None |
| **F-3 (Layering)** | `domain/` → `@std`/own; `ports/` → `domain/`; `application/` → `domain/`+`ports/`; `presentation/` → `application/`+`domain/` | New SDK hydration & serializer exports live in `packages/sdk/src/query-client/hydration.ts` (`@netscript/sdk/query-client/hydration`); Fresh consumes SDK exclusively via published `@netscript/sdk/query-client` & `@netscript/sdk/query-client/hydration`. Zero layer inversions. | None |
| **F-5 (Public surface)** | ≤ 20 exports per `mod.ts` (split subpaths for new domains), full JSDoc, zero `any` / default exports | **Strict numeric F-5 PASS — +0 growth on EVERY existing barrel:** `@netscript/fresh/server` stays **20/20 (+0)**; `@netscript/fresh/query` stays **50/50 (+0)** (inline structural hook overloads & `Pick<IslandQueryClient, ...>`); `@netscript/sdk/query-client` stays **39/39 (+0)** (inline serialized payload in `ServiceOperationKey`). All new symbols land on two dedicated ≤ 20-export subpaths: **`@netscript/fresh/query/ssr`** (`packages/fresh/src/application/query-ssr/mod.ts`: **6 exports** in S2 → **8 exports** in S4 ≤ 20) and **`@netscript/sdk/query-client/hydration`** (`packages/sdk/src/query-client/hydration.ts`: **6 exports** in S3 ≤ 20). Zero `any` (`QueryDataSerializerHandler.serialize` uses `never` + `defineQueryDataSerializerHandler`). | **None** (strict F-5 pass; zero new `arch-debt.md` entry required) |
| **F-6 / F-7 (JSR publishability & enclosing-declaration per-entrypoint doc-lint identity gate)** | `deno publish --dry-run` + standalone and combined `deno doc --lint` (100% JSDoc on new symbols, `--isolatedDeclarations` clean) | **Measured `origin/main` (`a5eb5e661`) baselines (tracked in `.llm/harness/debt/arch-debt.md`):** `packages/fresh` has **45** combined diagnostics (`./src/application/query/mod.ts` standalone: `7`) under `fresh-doc-baseline-2036` (`arch-debt.md:2674`); `packages/sdk` has **3** combined diagnostics (`./src/query-client/mod.ts` standalone: `15`, `./src/presets/mod.ts` standalone: `3`) under `db-doc-baseline-2039` (`arch-debt.md:2689`). **Executable enclosing-declaration F-7 identity gate (NOT totals-only, file-level-only, or line-only):** Because `.llm/tools/run-deno-doc-lint.ts` outputs counts only, every slice runs the checked-in executable identity checker **`.llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/probes/check-doc-lint-identities.ts`** against raw `deno doc --lint`: (1) `--snapshot <baseline.json>` on the base commit; (2) `--root packages/<pkg> --baseline <baseline.json> --standalone-zero <new-subpath>` after edits — asserting **0 total diagnostics** on new subpaths (`./src/application/query-ssr/mod.ts` & `./src/query-client/hydration.ts`) AND **0 newly introduced multiset `(entrypoint, code, file, enclosing, declaration, message)` identities** across EVERY affected entrypoint (`./query`, `./query-client`, `./presets`) and combined output (`--self-test` verifies same-file symbol swaps, identically spelled member swaps across ASCII, literal Unicode, AND TypeScript Unicode-escaped enclosing declarations such as `A.dup` → `B.dup`, `Équipe.dup` → `École.dup`, `Café.dup` → `Thé.dup`, `\u00c9quipe.dup` → `\u00c9cole.dup`, and `\u{c9}quipe.dup` → `\u{c9}cole.dup`, and same-scope multiset duplicates all exit `1` while pure line-number shifts exit `0`, plus real `packages/sdk` positive/negative & cross-checkout controls); (3) `deno task publish:dry-run` passes cleanly (reproducibly verified on `probes/publish-fixture/` with `strict: true` + `isolatedDeclarations: true`: 0 slow-type errors). | Respects existing `fresh-doc-baseline-2036` & `db-doc-baseline-2039`; zero new debt |
| **F-14 (`console.*` lint)** | Forbids `console.*` outside `presentation/` and `examples/` | **Zero `console.*` calls added.** `getIslandQueryClient()` fails closed with `throw` in S2 (`0.0.11`) instead of calling `console.warn` inside `application/query/`. | None |
| **F-15 / AP-14 / RFC 0001** | Zero upstream `@orpc/*` public re-exports | `RPCJsonSerializer`, `StreamQuerySSRUtilsPlugin`, `createHydrationOptions`, and `createStructuralSharing` remain strictly internal. | None |
| **F-16 (Folder cardinality)** | ≤ 12 immediate children per `src/` folder; depth ≤ 4; `mod.ts` re-exports only | `packages/fresh/src/application/` goes **7 → 8 ≤ 12** (`query-ssr/{mod.ts,ssr-query-client.ts,query-guards.ts,mutation-guards.ts,_internal.ts}` = 5 children in S2a → `+ hydration-codec.ts` = 6 children in S4 ≤ 12, depth 3; `mod.ts` pure re-export manifest per `05-folder-structure.md:14`); `packages/fresh/src/application/query/` stays **12/12 (+0)**; `packages/sdk/src/query-client/` goes **7 → 8 ≤ 12** (`hydration.ts`, depth 3); `packages/sdk/src/internal/` goes **5 → 6 ≤ 12** (`query-client-hydration-registry.ts`); `packages/sdk/src/ports/` stays **12/12 (+0)**. All new tests live under `packages/{fresh,sdk}/tests/`. | None |
| **AP-11 (Hidden globals)** | No mutable server globals | Closes active SSR singleton leak in `<QueryIsland>`/`<HydrationBoundary>`, adds request-scoped `SsrQueryClient`, and throws fail-closed on SSR `getIslandQueryClient()` in S2. | Reduces existing risk |
| **Browser import hygiene** | Zero `node:*`, `@netscript/kv`, `@netscript/logger` in browser-shared entrypoints | Verified by **new direct browser-entry graph tests** `packages/sdk/tests/query-client/query-client-browser-import_test.ts` (`@netscript/sdk/query-client` & `/hydration`, S1/S3) and `packages/fresh/tests/query-browser-import_test.ts` (`@netscript/fresh/query` & `/ssr`, S2/S4) alongside `define-services-browser-import_test.ts`. | None |

---

### 9. Phased implementation slice decomposition (**derived**)

> **Shadow prototype vs `0.1.0` merge gate separation:**
> - **Phase A (`S1`–`S2`)** targets `0.0.11` on current `@orpc/*@^1.16.6` and is unblocked immediately upon RFC acceptance.
> - **Phase B shadow prototyping (`S3`–`S5` on `chore/orpc-v2-shadow`)** is unblocked once **BOTH S1 AND S2** land and RFC 0013 Phase 1 (`chore/orpc-v2-shadow`) is active.
> - **Phase B `0.1.0` merge to `main`** is gated on **BOTH `@orpc/*@2.0.0` GA AND Prisma ORM 8 stable + DB overhaul (`#313`)**.
> - **Version-selectable GA drift gate (S3–S5):** Every shadow/GA promotion runs `deno run --allow-read --allow-write --allow-run .llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/probes/run-ga-drift.ts --orpc-version <target-semver>` (e.g., `2.0.0-beta.53`, subsequent betas, or `2.0.0` GA), executing `probes/publish-fixture/` (`deno doc --lint`, strict+isolatedDeclarations `deno check`, `deno publish --dry-run`), `probes/check-doc-lint-identities.ts --self-test`, `probes/ssr-query-client-contract-check.ts` (`deno check`), AND all 17 probes under `--sanitize-ops --sanitize-resources`, proving upstream compatibility without modifying probe source.
>
> Child issues (`Part of #2713`) with dependency links will be filed upon RFC acceptance. Paths tagged **`(new)`** are created by that slice; untagged paths exist on `origin/main` (`a5eb5e661`). **S2 ships as two PRs, S2a then S2b,** so each stays under the 30-file slice cap: S2a adds the `@netscript/fresh/query/ssr` subpath and its request-scoped client, and S2b consumes it in the hydration boundary, island hooks, and SSR dehydration. Elsewhere in this RFC, "S2" means both. Slices adding a new public subpath (`./query/ssr` in S2a, `./query-client/hydration` in S3) update that package's `README.md` & `CHANGELOG.md` per `docs/architecture/doctrine/05-folder-structure.md:116`, update `packages/cli/src/kernel/domain/dependency-closures/netscript-web-runtime-closure.ts`, and regenerate all four committed CLI/MCP generated carriers (`packages/cli/src/kernel/assets/agent-docs.generated.ts`, `packages/mcp/src/infrastructure/docs/agent-docs-prose.generated.ts`, `packages/mcp/src/infrastructure/export-surfaces/export-surface-corpus.generated.ts`, `packages/mcp/src/publish-assets.generated.ts`), verified by all four `.github/workflows/generated-carriers.yml` tasks (`check:agent-docs-prose`, `check:mcp-export-corpus`, `check:assets-barrel`, `check:publish-assets`) plus `deno task quality:cli`, matching RFC 0011 S2 (`#2721`).

| Slice | Phase / Target | Prerequisites | Exact files touched (existing + `(new)`) | Proving gates |
| --- | --- | --- | --- | --- |
| **S1** | Phase A (`0.0.11`, v1 `^1.16.6`) | RFC acceptance | **Modify:** `packages/sdk/src/ports/service-query-utils.ts` (v2 aliases + `fnOptions` + `refetchOnMount`/`structuralSharing` on `ServiceProcedureQueryResult`), `packages/sdk/src/query-client/create-service-query-utils.ts` (v1→v2 alias delegation, `fnOptions ?? queryFnOptions` precedence, contribution partitioning on both v1 & v2 names), `packages/sdk/src/query-client/query-client-factory.ts` (`retry?: number \| boolean`), `packages/sdk/src/presets/define-services.ts` (deprecate `queryPath` JSDoc), `packages/sdk/src/query/query-factory.ts` (`clientKey` `props !== undefined`), `packages/sdk/tests/query/query-factory_test.ts` (no-input, falsy `0`/`""`/`false`/`null`, and partitioned `queryOptions().queryKey` cases). **Create `(new)`:** `packages/sdk/tests/query-client/service-query-utils-v1-aliases_test.ts` (pure v1 `^1.16.6` dependency graph alias precedence + contribution partition test; deleted and replaced in S3 when v1 aliases are removed), `packages/sdk/tests/query-client/query-client-browser-import_test.ts` (direct `@netscript/sdk/query-client` browser-entry graph test), `packages/sdk/tests/type-fixtures/service-query-utils-v1_type.ts` (deleted and replaced in S3). | Scoped `run-deno-{check,test,lint,fmt}.ts` on `packages/sdk`, `service-query-utils-v1-aliases_test.ts`, `query-client-browser-import_test.ts`, `define-services-browser-import_test.ts`, `client-contribution-cache-query_test.ts`, `probes/check-doc-lint-identities.ts --root packages/sdk --baseline <base>` (`0` new declaration-level diagnostic identities across `./query-client`, `./presets`, `./query`, and combined), `deno task quality:scan`, `deno task arch:check`, `deno task publish:dry-run`. |
| **S2a** | Phase A (`0.0.11`, v1 `^1.16.6`) | S1 | **Modify:** `packages/fresh/deno.json` (export `"./query/ssr"` + register `./src/application/query-ssr/mod.ts` in `check` / `doc-lint` tasks), `packages/fresh/README.md` (document `@netscript/fresh/query/ssr` subpath & quick-start per `05-folder-structure.md:116`), `packages/cli/src/kernel/domain/dependency-closures/netscript-web-runtime-closure.ts` (add `./query/ssr`), `packages/cli/src/kernel/assets/agent-docs.generated.ts`, `packages/mcp/src/infrastructure/docs/agent-docs-prose.generated.ts`, `packages/mcp/src/infrastructure/export-surfaces/export-surface-corpus.generated.ts`, `packages/mcp/src/publish-assets.generated.ts`, `docs/site/web-layer/query.md` (request-scoped `@netscript/fresh/query/ssr` client lifecycle). **Create `(new)`:** `packages/fresh/CHANGELOG.md` (initial semver changelog recording new `./query/ssr` subpath export per `05-folder-structure.md:125`; does not yet exist on `origin/main`), `packages/fresh/src/application/query-ssr/mod.ts` (pure re-export manifest ONLY per `05-folder-structure.md:14`; 6 exports: `SsrQueryFnClient`, `SsrQueryClient`, `SsrQueryClientOptions`, `DehydrateQueryClientOptions`, `createSsrQueryClient`, `withSsrQueryClient`), `packages/fresh/src/application/query-ssr/ssr-query-client.ts` (public types, `createSsrQueryClient` lifecycle — parent abort, `deadlineMs`, reentrant `dispose()`, `abortReason`/`closureReason` — the cast-free `Pick<SsrQueryFnClient, ...>` delegation adapter, and `withSsrQueryClient`; ≤ 500 LOC), `packages/fresh/src/application/query-ssr/query-guards.ts` (`installQueryGuards`: wrapped `queryFn`s, the read-time no-retry policy on accessor-backed `query.options`, closure-aware behaviors and installed `fetchFn`s, cancellation revert bracketing, `CancelledError` → `ssr.signal.reason` on the guarded `query.fetch`, and closed-state rejection of every query and `QueryCache` write; ≤ 500 LOC), `packages/fresh/src/application/query-ssr/mutation-guards.ts` (`installMutationGuards`: the supported mutation-option boundary, read-time wrapped `mutationFn`, closure-aware option-level lifecycle callbacks, and non-stalling paused-mutation shutdown; ≤ 500 LOC), `packages/fresh/src/application/query-ssr/_internal.ts` (package-internal `WeakMap` unwrapping guarded `QueryClient` + disposal state, the `SsrLifecycle` state shared by the client and both guard modules, and `freezeCacheConfig`), `packages/fresh/tests/query-ssr-lifecycle_test.tsx` (includes captured `context.client` and retained `Query`/`Mutation`/cache handle negative controls after BOTH `dispose()` and parent abort — `QueryCache.add`, `MutationCache.add`, `prebuiltMutation.execute`/`continue`, `QueryCache` cancellation-subscriber `setState()`/`invalidate()` rejection, `QueryObserver` cancellation-subscriber reentrant `dispose()` `===` promise identity, unsubscribing the last `QueryObserver` inside `ssr.signal`'s abort listener cleanly during BOTH `dispose()` & `parent.abort()` while `observerRemoved` subscribers still fail closed on `setState()`/`invalidate()`, unsupported SSR mutation `networkMode: 'online'|'offlineFirst'`, `retry`, & `retryDelay` `TypeError` rejection across all entry points and direct `mutation.options` tampering, SSR query no-retry normalization across per-call options, `setQueryDefaults`, `setDefaultOptions`, `QueryObserver` & prebuilt handles (0 user `retry`/`retryDelay` calls, 1 attempt, 0 pending timers after `dispose()`, failed prefetch not dehydrated), last-observer teardown after a non-manual `setData()` marked an in-flight query idle, option-level mutation lifecycle callbacks suppressed after closure (in-flight, drained paused, and directly assigned `mutation.options` callbacks) with frozen cache `config`, observer semantics on closure (query revert to `pending`/`idle`, in-flight `fetchQuery` rejecting with `ssr.signal.reason`, running mutation settling with its own outcome, queued mutation rejecting with the closure reason), read-time policy enforcement (`mutationFn` replaced in `onMutate`, `behavior.onFetch` and `fetch`-notification writes to `retry`/`retryDelay`, replaced `context.options`), same-scope paused-mutation & offline/unfocused paused-query non-stalling disposal, same-turn `prebuiltQuery.setState`/`invalidate`/`reset`, `prebuiltQuery.fetch`/`setData`, observers, `setQueryData`/`setQueriesData`, `mount`, `resumePausedMutations`, plus `withSsrQueryClient` error preservation & cleanup, frozen option objects accepted without Proxy invariant errors, a behavior-installed `fetchFn` guarded like a `queryFn` (same-turn `dispose()` race, combined signal, awaited cleanup), in-flight refetch with prior data resolving with that data, retained `query.fetch`/`refetchQueries(..., { throwOnError: true })` and same-turn `parent.abort()` + `dispose()` queued work rejecting with `ssr.signal.reason`), `packages/fresh/tests/query-browser-import_test.ts` (direct `@netscript/fresh/query` + `@netscript/fresh/query/ssr` browser-entry graph test). | Scoped `run-deno-{check,test,lint,fmt}.ts` on `packages/fresh`, `query-ssr-lifecycle_test.tsx`, `query-browser-import_test.ts`, `probes/check-doc-lint-identities.ts --root packages/fresh --baseline <base> --standalone-zero ./src/application/query-ssr/mod.ts`, `.llm/tools/fitness/check-doctrine.ts` (0 F-1 findings under `query-ssr/`), CLI closure & all 4 committed-carrier gates (`netscript-web-runtime-closure_test.ts`, `dependency-closure-verifier_test.ts`, `deno-agent-docs-generator_test.ts`, `embedded-export-surface-corpus_test.ts`, `deno task check:agent-docs-prose`, `deno task check:mcp-export-corpus`, `deno task check:assets-barrel`, `deno task check:publish-assets`, `deno task quality:cli`), `deno task e2e:cli run scaffold.runtime --cleanup --format pretty`, `deno task quality:scan`, `deno task arch:check`, `deno task publish:dry-run`. |
| **S2b** | Phase A (`0.0.11`, v1 `^1.16.6`) | S2a | **Modify:** `packages/fresh/deno.json` (register `ssr-query-recipes_type.tsx` in the `check` task), `packages/fresh/CHANGELOG.md` (hydration boundary, island hook, and SSR dehydration changes), `packages/fresh/src/application/query/{query-client.ts,query-island.tsx,hydration-script.tsx,hydration.ts,query-types.ts,hooks.ts,hydration-script.test.tsx}` (fail-closed SSR `getIslandQueryClient()`, unconditional-hook `QueryClientContext` resolution, split render/effect `<HydrationBoundary>` reading `rawScriptText` during render & running type-tagged canonical mutation-fingerprint `Set<string>` dedup inside component `useEffect` preserving distinct `1n` vs `"1n"`, non-plain types, & opaque `#private`-only instances while deduplicating reordered keys, `toJSON()`/handler classes, cross-channel switches, newly-deserialized `A1 → B → A2` direct-state & mounted/remounted script-only revisits + `clientA → clientB` switches + 64-entry LRU bound, S2 outbound SSR sanitization scrubbing retained failure fields/meta/strict `SsrQueryClient` mutation rejection, `<QueryHydrationScript>` escaping `<`/`>`/`\u2028`/`\u2029`, inline `IslandQueryClient \| Pick<IslandQueryClient, ...>` signatures on `dehydrateQueryClient`/`QueryIsland`/`HydrationBoundary`, inline overloaded zero-break hooks + `TPageParam` fix, split real-state vs escaping fixtures), `packages/fresh/tests/fixtures/route-binding-browser/routes/examples/(_islands)/ServiceShowcaseLab.tsx`, `packages/fresh/tests/type-fixtures/tutorial-examples_type.tsx`, `packages/cli/src/kernel/assets/agent-docs.generated.ts`, `packages/mcp/src/infrastructure/docs/agent-docs-prose.generated.ts`, `packages/mcp/src/infrastructure/export-surfaces/export-surface-corpus.generated.ts`, `packages/mcp/src/publish-assets.generated.ts`, `docs/site/tutorials/live-dashboard/04-definePage-QueryIsland.md`, `docs/site/web-layer/query-bridge.md`. **Create `(new)`:** `packages/fresh/tests/query-hydration-boundary_browser.ts` (browser commit, standalone + both nesting orders, explicit-client override, component-effect mutation dedup covering reordered keys, Fresh `jsonify` `1n` vs `"1n"`, non-plain & custom `#private`/`toJSON()` classes, newly-deserialized `A1 → B → A2` direct-state, dedicated script-only mounted & remount `1 → 2 → 2` controls using public `scriptId` only, bidirectional cross-channel switches, `clientA` → `clientB` switch, 64-entry LRU boundary, absent `<script>` no-op, malformed script syntax/empty/non-object/shape & non-plain class-envelope `TypeError` controls leaving caches `[0, 0]`, full → `<Partial name="main">` → back), `packages/fresh/tests/type-fixtures/query-hooks-compat_type.tsx`, `packages/fresh/tests/type-fixtures/ssr-query-recipes_type.tsx` (public-entrypoint compile fixture for Recipes 1 & 2 on S2 payloads + explicit delegation adapter body + all 6 negative `@ts-expect-error` callback checks including `QueryClient & { nonexistentCapability(): number }`). | Scoped `run-deno-{check,test,lint,fmt}.ts` on `packages/fresh`, `hydration-script.test.tsx`, `query-hydration-age_browser.ts`, `query-hydration-boundary_browser.ts`, `query-hooks-compat_type.tsx`, `ssr-query-recipes_type.tsx`, `probes/check-doc-lint-identities.ts --root packages/fresh --baseline <base>` (0 new identities on `./src/application/query/mod.ts`), all 4 committed-carrier gates (`deno-agent-docs-generator_test.ts`, `embedded-export-surface-corpus_test.ts`, `deno task check:agent-docs-prose`, `deno task check:mcp-export-corpus`, `deno task check:assets-barrel`, `deno task check:publish-assets`, `deno task quality:cli`), `deno task e2e:cli run scaffold.runtime --cleanup --format pretty`, `deno task quality:scan`, `deno task arch:check`, `deno task publish:dry-run`. |
| **S3** | Phase B (`chore/orpc-v2-shadow` → `0.1.0`) | Shadow: **S1 + S2 (S2a + S2b)** + `chore/orpc-v2-shadow`; `main` merge: RFC 0013 Phase 2 (`#2672` / oRPC v2 GA) + Prisma 8 (`#313`) | **Modify:** `packages/sdk/deno.json` (export `"./query-client/hydration"` + register `./src/query-client/hydration.ts` & `query-serializer-consumer_type.ts` in `check` task), `packages/sdk/README.md` (document `@netscript/sdk/query-client/hydration` subpath & custom serializer registration per `05-folder-structure.md:116`), `packages/sdk/CHANGELOG.md` (semver entry for new `./query-client/hydration` export & v2 query-utils breaking cut-over per `05-folder-structure.md:125`), `packages/sdk/src/ports/service-query-utils.ts` (top-level `settleOnFirstData`, inline serialized `ServiceOperationKey` payload, remove deprecated v1 aliases & `refetchMode: 'replace'`), `packages/sdk/src/query-client/{create-service-query-utils.ts,query-client-factory.ts}` (`createRouterUtils`, `prefix`, inline structural `ssrStreaming`/`serializer`/`hydration`, internal write via `registerQueryClientHydrationConfig`), `packages/sdk/src/presets/define-services.ts` (`queryPrefix`, inline structural `querySerializer`/`ssrStreaming`), `packages/sdk/tests/query-client/query-client-browser-import_test.ts` (extend to `@netscript/sdk/query-client/hydration`), `packages/cli/src/kernel/domain/dependency-closures/netscript-web-runtime-closure.ts` (add `./query-client/hydration`), `packages/cli/src/kernel/assets/agent-docs.generated.ts`, `packages/mcp/src/infrastructure/docs/agent-docs-prose.generated.ts`, `packages/mcp/src/infrastructure/export-surfaces/export-surface-corpus.generated.ts`, `packages/mcp/src/publish-assets.generated.ts`. *(Preserve `#2709`/`#2723`/`#2724` SDK transport invariants in `packages/sdk/src/internal/{fetch-rpc-link.ts,partitioned-dedupe-plugin.ts,transport-policy.ts,client-contributions/dedupe-partition.ts}`: `redirect: 'error'`, receiver-safe `invokeTransportFetch`, RFC 0001 GET partition deduplication with idle-bucket eviction & fail-closed isolation, `no-store`/non-dedupe-cache/signal bypass, and resolved `cache`/`signal` forwarding.)* **Remove (delete):** `packages/sdk/tests/query-client/service-query-utils-v1-aliases_test.ts` and `packages/sdk/tests/type-fixtures/service-query-utils-v1_type.ts` (superseded upon v1 alias removal). **Create `(new)`:** `packages/sdk/src/internal/query-client-hydration-registry.ts` (package-internal `WeakMap` shared by `query-client-factory.ts` write and `hydration.ts` public getter; `packages/sdk/src/internal/` goes `5 → 6 ≤ 12`), `packages/sdk/src/query-client/hydration.ts` (6 exports: `defineQueryDataSerializerHandler`, `getQueryClientHydrationConfig`, `QueryClientHydrationConfig`, `QueryDataSerializerHandler`, `QueryDataSerializerOptions`, `SsrStreamingMode`), `packages/sdk/tests/query-client/service-query-utils-v2_test.ts` (all 4 reads + explicit `queryKey` override + `TANSTACK_QUERY_OPERATION_CONTEXT_SYMBOL.key` + `StreamQuerySSRUtilsPlugin` + `createStructuralSharing` + `BigInt`/`Date` keys + `defineServices()` browser/server parity + negative checks confirming removed v1 alias names are absent), `packages/sdk/tests/type-fixtures/query-serializer-consumer_type.ts` (public-entrypoint compile fixture for Recipe 4 across server & browser configs). | `probes/run-ga-drift.ts --orpc-version <target>` (publish fixture + F-7 self-test + compile fixture + 17/17 pass under `--sanitize-ops --sanitize-resources`, 0 leftover temp maps), shadow CI + `0.1.0` scoped `packages/sdk` check/test/lint/fmt, `#2723`/`#2724` transport preservation gates (`packages/sdk/tests/integration/fetch-rpc-unbound-receiver_test.ts`, `packages/sdk/tests/integration/get-dedupe-partition-parity_test.ts`, `packages/sdk/tests/transport-policy_test.ts`, `packages/sdk/tests/client-contribution-private-surface_test.ts`), `packages/sdk/tests/readme-doctest_test.ts`, `probes/check-doc-lint-identities.ts --root packages/sdk --baseline <base> --standalone-zero ./src/query-client/hydration.ts`, `define-services-browser-import_test.ts`, `query-client-browser-import_test.ts`, CLI closure & all 4 committed-carrier gates (`netscript-web-runtime-closure_test.ts`, `dependency-closure-verifier_test.ts`, `deno-agent-docs-generator_test.ts`, `embedded-export-surface-corpus_test.ts`, `deno task check:agent-docs-prose`, `deno task check:mcp-export-corpus`, `deno task check:assets-barrel`, `deno task check:publish-assets`, `deno task quality:cli`), `deno task e2e:cli run scaffold.runtime --cleanup --format pretty`, `quality:scan`, `arch:check`, `publish:dry-run`. |
| **S4** | Phase B (`chore/orpc-v2-shadow` → `0.1.0`) | Shadow: S2 (S2a + S2b) + S3; `main` merge: oRPC v2 GA + Prisma 8 (`#313`) | **Modify:** `packages/fresh/src/application/query-ssr/mod.ts` (re-export `+ DehydratedStateCodec`, `HydrateFromDehydratedOptions` → 8 exports ≤ 20), `packages/fresh/src/application/query-ssr/ssr-query-client.ts` (inline structural `serializer` on `SsrQueryClientOptions` & `DehydrateQueryClientOptions` delegating to `@netscript/sdk/query-client/hydration`), `packages/fresh/src/application/query/{query-types.ts,hydration.ts,hydration-script.tsx,hooks.ts}` (`codec: 'orpc-rpc-json-v2'`, pre-flight atomic `prepareDehydratedState` with `activeHandlerKeys` rejection of missing/disabled named handlers, inline structural option shapes preserving 0 new standalone diagnostics, unify `IslandQueryOptions.queryFn` onto 4-field context), `packages/fresh/tests/query-hydration-boundary_browser.ts` (add v2 rich-type & custom-serializer browser round-trip + `#private` registered-handler equality + newly-deserialized `A1 → B → A2` revisit + script-only mounted/remount `1 → 2 → 2` + `1n` vs `"1n"` & reordered-key controls + `clientA` → `clientB` transition), `packages/fresh/tests/type-fixtures/query-hooks-compat_type.tsx` (DataTag v2 options + unified `IslandQueryOptions`), `packages/fresh/tests/type-fixtures/ssr-query-recipes_type.tsx` (extend public-entrypoint compile fixture to cover custom-type Recipe 2, Recipe 3 `liveOptions`/`streamedOptions`, Recipe 4 Fresh `serializer` wiring, explicit delegation adapter, all 4 beta.53 builders, and all 6 negative callback-context `SsrQueryClient` checks including `QueryClient & { nonexistentCapability(): number }`). **Create `(new)`:** `packages/fresh/src/application/query-ssr/hydration-codec.ts` (`DehydratedStateCodec`, `HydrateFromDehydratedOptions`, codec helpers — keeps `mod.ts` re-exports only and `query-ssr/` at 6 children ≤ 12), `packages/fresh/tests/query-hydration-codec_test.tsx` (atomic pre-flight decode, missing custom & disabled built-in handler negative controls with 0 cache mutations, unknown codec, forced `'plain'` identity, raw/wrapper pairing matrix, real Fresh 2.3.3 full HTML + `?fresh-partial=true` round-trip, `--sanitize-ops --sanitize-resources` SSR stream cancellation across `createRouterClient` async `finally` & HTTP `RPCLink`→`RPCHandler` client abort + server drain). | `probes/run-ga-drift.ts --orpc-version <target>`, shadow CI + `0.1.0` scoped `packages/fresh` check/test/lint/fmt, `probes/check-doc-lint-identities.ts --root packages/fresh --baseline <base> --standalone-zero ./src/application/query-ssr/mod.ts`, `query-browser-import_test.ts`, `query-hydration-boundary_browser.ts`, `query-hydration-codec_test.tsx`, `ssr-query-recipes_type.tsx`, `quality:scan`, `arch:check`, `publish:dry-run`. |
| **S5** | Phase B (`chore/orpc-v2-shadow` → `0.1.0`) | Shadow: S4 + RFC 0011 (`#451`) + RFC 0012 (`#2671`) + **RFC 0010 (`#922` delivering `@netscript/fresh/plugins` redaction)**; `main` merge: oRPC v2 GA + Prisma 8 (`#313`) | **Modify:** `packages/cli/src/kernel/assets/resource-slice/(_shared)/resource-loaders.ts.template` (retain `initialData` + `cachedAt`, remove unused `createNetScriptQueryClient`/`dehydratedState`), `packages/cli/src/kernel/assets/embedded.generated.ts`, `packages/cli/src/kernel/application/resource-slice/render-resource-slice_test.ts`, `packages/cli/src/public/features/generate/resource/generate-resource_test.ts`, `packages/cli/src/public/features/generate/resource/generate-resource-command_test.ts`, `packages/cli/e2e/src/application/gates/scaffold/resource-slice-gates_test.ts`, `docs/site/web-layer/{query.md,query-bridge.md}`, `docs/site/tutorials/live-dashboard/04-definePage-QueryIsland.md`, `docs/site/tutorials/live-dashboard/05-live-stream.md` (existing tutorial updated with `0.1.0` v2 `liveOptions`/`streamedOptions`/custom serializer docs). **Create `(new)`:** `packages/fresh/tests/query-ssr-in-process_test.tsx` (RFC 0011/0012 in-process SSR loader + `#2618` server-only discovery), `packages/fresh/tests/query-ssr-redaction_test.tsx` (starts from raw unredacted secret inputs & `PrincipalPort`, exercises `@netscript/fresh/plugins` projection & rejection across full SSR HTML `boot(...)`, `?fresh-partial=true` `__FRSH_STATE_*`, and `<QueryHydrationScript>`). | `probes/run-ga-drift.ts --orpc-version <target>`, scoped Fresh + CLI check/test/lint/fmt, `render-resource-slice_test.ts`, `generate-resource_test.ts`, `generate-resource-command_test.ts`, `resource-slice-gates_test.ts`, `deno task check:assets-barrel`, `deno task quality:cli`, `probes/check-doc-lint-identities.ts --root packages/{fresh,sdk,cli} --baseline <base>`, `deno task quality:scan`, `deno task arch:check`, `deno task e2e:cli run scaffold.runtime --cleanup --format pretty`. |

## Drawbacks

1. **Two-phase coordination & two new focused subpaths:** Splitting Phase A (`0.0.11`) from Phase B (`0.1.0`) introduces a deprecation period for `experimental_*` and `path`/`queryPath` and places new SSR/hydration exports on two focused subpaths (`@netscript/fresh/query/ssr` and `@netscript/sdk/query-client/hydration`) rather than growing already-large query barrels. This keeps F-5/F-7 clean and is strictly preferable to leaving an active SSR cross-request data leak open until both oRPC v2 GA and Prisma ORM 8 (`#313`) land.
2. **Explicit `codec` metadata field & active-handler requirement on `DehydratedState`:** Adds one string field (`"codec":"orpc-rpc-json-v2"`), disallows mixing raw TanStack `dehydrate(sdkQc)` with NetScript's `hydrateFromDehydrated()`, and requires browser clients hydrating custom-serialized queries to register matching named `handlers` (failing closed rather than leaking raw wire strings). The alternative (raw `createHydrationOptions()`) silently corrupts plain values to `undefined`, throws on `null`, and silently leaves unregistered custom handler tags as raw wire strings (Probe P1c).
3. **Fail-closed strictness in S2 (`0.0.11`):** `getIslandQueryClient()` (now throwing on SSR as its JSDoc always specified), `dehydrateQueryClient(ssrClient, { includeMutations: true })` (now throwing `TypeError`), and `<HydrationBoundary>` (now validating `state` synchronously during SSR) fail fast instead of silently leaking or ignoring invalid state during `renderToString`.
4. **Upstream beta churn risk before GA:** `@orpc/tanstack-query@2.0.0-beta.53` is pre-GA; `StreamQuerySSRUtilsPlugin` or `RPCJsonSerializer` details could evolve before `2.0.0` GA. Keeping Phase B on `chore/orpc-v2-shadow` with the version-selectable `probes/run-ga-drift.ts --orpc-version <target>` runner in shadow CI isolates `main` from beta churn and detects GA drift automatically.

## Rationale and alternatives

1. **Why pre-flight atomic codec-tagged `DehydratedState` with `activeHandlerKeys` validation over raw `createHydrationOptions()` or duck-typing `{ json, meta }`?**
   - Raw `createHydrationOptions()` failed Probe P1c (silent `undefined` corruption of `"hello"`, `TypeError` on `null`, and silent raw wire-string leaks `"10.00"` on missing/disabled named handlers), and lazy decoding inside `hydrate()` leaked Query 0 into cache when Query 1's custom handler threw.
   - Duck-typing `'json' in value` breaks valid user data `{ json: 123 }`.
   - Pre-flight validate-and-decode on explicit `codec: 'orpc-rpc-json-v2'` checking `activeHandlerKeys` guarantees 100% atomicity, zero wire-string leaks on missing/disabled handlers, single-pass decoding, and clean legacy plain-state preservation.
2. **Why dedicated subpaths (`@netscript/fresh/query/ssr` and `@netscript/sdk/query-client/hydration`) + inline structural hook overloads?**
   - Both `@netscript/fresh/query` (50 exports) and `@netscript/sdk/query-client` (39 exports) are already over Doctrine F-5's 20-export ceiling. Dedicated focused subpaths keep every new entrypoint ≤ 8 exports (≤ 20), keep all existing barrels at **+0 growth**, keep `packages/fresh/src/application/query/` and `packages/sdk/src/ports/` at 12/12 (F-16 PASS), keep `query-ssr/mod.ts` a pure re-export manifest (`05-folder-structure.md:14`), and pass standalone `deno doc --lint` with 0 diagnostics.
3. **Why `gcTime: Number.POSITIVE_INFINITY` on `SsrQueryClient`, full TanStack 5.108.4 execution-surface guards, and pre-abort promise caching in `dispose()`?**
   - Probe P5c empirically proved `gcTime: 0` evicts fast prefetched queries while slower siblings run in `Promise.all`, omitting `query()`/`infiniteQuery()` leaves execution holes after disposal, and caching `disposePromise` after `controller.abort()` breaks reentrant `dispose()` calls from synchronous abort listeners.
4. **Why fail closed on `getIslandQueryClient()` SSR calls and ship SSR sanitization in S2 (`0.0.11`)?**
   - Doctrine F-14 forbids `console.*` in `packages/fresh/src/application/`; `getIslandQueryClient()`'s `@throws` JSDoc already promises throwing on SSR (`#1245`); and shipping Recipe 2 in S2 requires S2 `dehydrateQueryClient` to enforce retained-error scrubbing, `meta` omission, and strict `SsrQueryClient` mutation exclusion immediately rather than deferring safety to S4.
5. **Why Preact `QueryClientContext` + unconditional-hook per-render fallback over `node:async_hooks`?**
   - Keeps `@netscript/fresh/query` and `@netscript/fresh/query/ssr` 100% browser-safe with zero `node:*` edges; Probe P1e proved real Fresh 2.3.3 `App.handler()` propagates Preact context into server-rendered islands natively.
6. **Why retain `initialData` + `initialDataUpdatedAt` (and drop unused `dehydratedState`) in CLI's single-query resource slice?**
   - `ResourceIsland.tsx.template` already consumes `initialData` + `cachedAt` + `clientKey` and completely ignores `dehydratedState`; keeping `initialData` aligns the single-query template with §7's Decision Matrix and preserves `island-hydration-observation.ts`'s `['users', 'list']` check.

## Breaking changes and migration

**Phase A (`0.0.11`, slices S1–S2):**
- **`getIslandQueryClient()` on SSR (security fail-closed fix fulfilling documented `@throws` contract, `#1245`):** Direct server-side calls to `getIslandQueryClient()` now throw instead of silently mutating a shared server singleton. Migrate loaders to `withSsrQueryClient` (`@netscript/fresh/query/ssr`) and islands to `<QueryIsland><HydrationBoundary>` / `useQueryClient()`.
- **Malformed `DehydratedState` in `<HydrationBoundary>`:** Now throws `TypeError` synchronously during SSR render instead of silently failing only in browser `useEffect`.
- **HTML-bound SSR sanitization in `dehydrateQueryClient` (S2):** `SsrQueryClient` always strips retained failure fields, omits `query.meta` by default, and rejects `{ includeMutations: true }` with `TypeError`. Non-SSR `QueryClient`s retain `includeMutations: true` by default for offline paused-mutation persistence.
- All hook and SDK query additions in S1–S2 are **100% source-compatible** (zero `TS2554` on `options.queryFn()`, zero `TS2345` on 0–3 explicit type args).

**Phase B (`0.1.0`, slices S3–S5 — breaking; PRs carry `breaking` label and merge only after BOTH oRPC v2 GA AND Prisma ORM 8 `#313`):**

| Breaking change (`0.1.0`) | Affected callers | Automated / manual migration |
| --- | --- | --- |
| Removal of `experimental_streamedKey`/`Options`, `experimental_liveKey`/`Options`, `queryFnOptions`, and `refetchMode: 'replace'` | Callers still using v1 streamed/live names | Aliases shipped in `0.0.11` (S1). Rename to `streamedKey`/`Options`, `liveKey`/`Options`, `fnOptions`; replace `refetchMode: 'replace'` with a buffering `queryFn` (RFC 0013 §2.2). |
| `CreateServiceQueryUtilsOptions.path` & `DefineServiceConfig.queryPath` replaced by `prefix` / `queryPrefix` (`string`) | Callers passing `path`/`queryPath` or using `toClientKeyPrefix(resource, action)` against `createServiceQueryUtils` | Migrate `path: ['orders']` → `prefix: 'orders'`, `queryPath: ['orders']` → `queryPrefix: 'orders'`. Use `queryUtils.orders.list.key()` for procedure invalidation (`toClientKeyPrefix('orders')` still matches service-wide). |
| `IslandQueryOptions.queryFn` unified onto 4-field query context parameter | Direct callers invoking `opts.queryFn()` with 0 args on an `IslandQueryOptions`-typed variable | Pass the query context object or invoke the underlying service client directly; all `useQuery` / `useIslandQuery` call sites remain unchanged. |
| `dehydrateQueryClient` defaults to `codec: 'orpc-rpc-json-v2'` and rejects missing/disabled named serializer handlers | Custom hand-rolled hydrators calling raw TanStack `hydrate()` on `dehydrateQueryClient()` output without `createNetScriptQueryClient()`, callers passing raw `dehydrate(sdkQc)` into `hydrateFromDehydrated()`, or browser clients missing a server-registered custom handler | Pair `dehydrateQueryClient()` with `hydrateFromDehydrated()` / `<HydrationBoundary>` sharing matching `QueryDataSerializerOptions` (via `defineQueryDataSerializerHandler` from `@netscript/sdk/query-client/hydration`), or pass `{ codec: 'plain' }` explicitly. |

## Prior art

- **TanStack Query v5 SSR (`@tanstack/preact-query` `HydrationBoundary` & `@tanstack/query-core` `hydration.ts`):** Split render/effect hydration (sync `useMemo` for new queries, `useEffect` for newer updates on existing queries) prevents first-paint flash and cross-component render-phase update bugs.
- **oRPC v2 TanStack Query integration (`@orpc/tanstack-query@2.0.0-beta.53`):** `createHydrationOptions`, `StreamQuerySSRUtilsPlugin`, `createStructuralSharing`, serialized input keys + `inputMeta`, named `RPCJsonSerializer` `handlers`, and `createRouterUtils` with `prefix` and `plugins`.
- **NetScript companion RFCs:** [RFC 0001](0001-sdk-client-contributions.md) (contribution cache partitioning & zero upstream re-exports), [RFC 0010](0010-frontend-contribution.md) (`<Partial>` & `@netscript/fresh/plugins` presence-only secret redaction), [RFC 0011](0011-in-process-service-link.md) & [RFC 0012](0012-orpc-router-client-pipeline.md) (in-process server transports), [RFC 0013](0013-orpc-v2-readiness.md) (phased v1→v2 cut-over strategy).

## Unresolved questions

1. **Upstream GA confirmation of `streamedOptions` `settleOnFirstData` behavior:** Verify on `chore/orpc-v2-shadow` whether `@orpc/tanstack-query@2.0.0` GA keeps `streamedOptions` connect-only (`[]`) or adds an option to pull chunk #1; `probes/run-ga-drift.ts --orpc-version 2.0.0` runs automatically in shadow CI to detect any drift.
2. **`definePage().withSsrQueryClient()` builder sugar:** Decide post-S5 whether a convenience method on `definePage()` (`@netscript/fresh/builders`) is warranted or whether composing `withSsrQueryClient` inside `.withResource()` remains cleaner.

## Future possibilities

- **Contract-driven query defaults (`ContractOptionsUtilsPlugin` / `TanstackQueryMetaPlugin`):** `@orpc/tanstack-query@2.0.0-beta.53` ships contract metadata plugins (`tanstackQuery` meta) that could let NetScript contracts declare default `staleTime` or `refetchOnMount` alongside RFC 0013 `policyMeta` in a post-`0.1.0` RFC.
- **Pending-`Promise` streaming SSR:** If Fresh 3.x / Nitro 3 introduces native streaming `Promise` serialization across island boundaries, `DehydratedStateCodec` can introduce a backward-compatible successor codec (`'orpc-rpc-json-v2-stream'`) without breaking `0.1.0` clients.
- **DevTools / Aspire observability integration:** Recording SSR `withSsrQueryClient` prefetch timings, query counts, and `deadlineMs` aborts as OpenTelemetry spans tied to RFC 0012's unified `requestId`.
