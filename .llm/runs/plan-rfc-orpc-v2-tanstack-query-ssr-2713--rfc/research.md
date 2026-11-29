# Research: TanStack Query v2 SSR Hydration and Streamed Queries (#2713)

- **Baseline:** `origin/main` `05c97a7ae639c435c2ec998cd4e223127aa32b34` (2026-11-29; Deno `2.9.8`, `@orpc/*@^1.16.6`, `@tanstack/query-core@^5.108.4`, `@tanstack/preact-query@^5.108.4`, `@fresh/core@^2.3.3`).
- **Companion commits already on `origin/main`:** RFC 0013 S1 (`#2704`), S2 (`#2707`), and S3 (`#2709` — RPC-scoped `X-NetScript-RPC-Protocol` readiness in `packages/service/src/primitives/rpc-protocol-guard.ts` and SDK `redirect: 'error'` guard in `packages/sdk/src/internal/fetch-rpc-link.ts`); RFC 0012 Stage 1a (`#2705`) & Stage 1b (`#2711`); RFC 0011 S1 (`#2703`).
- **Empirical probe suite (version-selectable GA drift runner):** `.llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/probes/run-ga-drift.ts --orpc-version 2.0.0-beta.53` running `probes/v2-tanstack-query-ssr-probes.ts` with `--sanitize-ops --sanitize-resources` → **`17 passed | 0 failed`** (zero resource/async-op leaks; zero edits to `packages/`, `plugins/`, `deno.json`, or `deno.lock`). Bare `@orpc/*` specifiers map via `probes/orpc-v2-import-map.json`, enabling zero-edit GA drift verification via `--orpc-version 2.0.0`.
- **Recipe & serializer public-entrypoint checks:** Recipes 1 & 2 verified against real workspace `@netscript/fresh/{builders,route,query}` & `@netscript/sdk/query-client` (`deno check --no-lock --unstable-kv --config deno.json`, exit 0); Recipe 4 `defineQueryDataSerializerHandler` verified standalone (`deno check --no-lock`, exit 0, zero `TS18046`, zero `any`).
- **Measured `deno doc --lint` baselines (`05c97a7ae`):**
  - `packages/fresh`: **45** combined diagnostics (`28` `private-type-ref`, `17` `missing-jsdoc`; `./src/application/query/mod.ts` alone has `7` pre-existing `private-type-ref`), tracked under `fresh-doc-baseline-2036` (`.llm/harness/debt/arch-debt.md:2674`).
  - `packages/sdk`: **3** combined diagnostics (`3` `private-type-ref`, `0` `missing-jsdoc`), tracked under `db-doc-baseline-2039` (`.llm/harness/debt/arch-debt.md:2689`).
  - Verified on Deno `2.9.8` that inline structural object types referencing exported types produce **0** `private-type-ref` and **0** `missing-jsdoc` diagnostics even in single-entrypoint `deno doc --lint`, and sibling-entrypoint exported types produce **0** diagnostics in combined `deno doc --lint`.

## 1. Source-Inspected Baseline Inventory (`05c97a7ae`)

| Surface | Location | Verified current state (`05c97a7ae`) |
| --- | --- | --- |
| `@netscript/fresh/query` barrel | `packages/fresh/src/application/query/mod.ts` | **50** named exports; folder has **12/12** immediate children (at F-16 cap); parent `packages/fresh/src/application/` has **7/12** immediate children. |
| `@netscript/fresh/server` barrel | `packages/fresh/src/runtime/server/mod.ts` | **20/20** named exports (at F-5 cap). `definePage` lives on `@netscript/fresh/builders` (`packages/fresh/src/application/builders/mod.ts`). |
| `@netscript/fresh` exports map | `packages/fresh/deno.json:6-24` | Exports 17 subpaths; **`./plugins` (`@netscript/fresh/plugins`) does NOT exist yet** — delivered by RFC 0010 (`#922`). |
| `@netscript/sdk/query-client` barrel | `packages/sdk/src/query-client/mod.ts` | **39** named exports; `packages/sdk/src/query-client/` has **7/12** immediate children; `packages/sdk/src/ports/` has **12/12** immediate children (at F-16 cap). |
| TanStack `QueryClient@5.108.4` execution surface | `QueryClient.prototype` (runtime-inspected) | Exposes `fetchQuery`, `ensureQueryData`, `query`, `fetchInfiniteQuery`, `ensureInfiniteQueryData`, `infiniteQuery`, `prefetchQuery`, `prefetchInfiniteQuery`, `refetchQueries` (which `invalidateQueries` and `resetQueries` delegate to), all resolving options via `defaultQueryOptions`. |
| Hydration guards | `packages/fresh/src/application/query/hydration.ts` | `dehydrateQueryClient` calls bare `dehydrate(qc)`; `hydrateFromDehydrated` atomically validates structure then calls bare `hydrate(...)`. Does not scrub retained `error`/`fetchFailureReason` on `success` queries, `meta`, or SSR paused mutations. |
| Hydration script & boundary | `packages/fresh/src/application/query/hydration-script.tsx` | `QueryHydrationScript` uses raw `JSON.stringify(state).replaceAll('<', '\\u003c')`. `HydrationBoundary` calls `queryClient ?? getIslandQueryClient()` (ignoring `QueryClientContext`) and hydrates only in `useEffect`. |
| Island `QueryClient` singleton & SSR leak | `packages/fresh/src/application/query/query-client.ts`, `query-island.tsx`, `hooks.ts` | Module-scoped singleton with no SSR guard despite `@throws` JSDoc (`#1245`). Fresh 2.3.3 server-renders islands (`preact_hooks.ts:303`), leaking `useInitialQueryData` (`hooks.ts:135`) and direct `getIslandQueryClient()` calls across concurrent SSR requests. |
| Island query hook types | `packages/fresh/src/application/query/query-types.ts`, `hooks.ts` | `IslandQueryOptions.queryFn` is `() => Promise<TData> \| TData` (direct zero-arg contract); omits `refetchOnMount`/`structuralSharing`. `useInfiniteQuery`/`useSuspenseInfiniteQuery` (`hooks.ts:228,239`) drop `TPageParam`. |
| SDK `createServiceQueryUtils` & `defineServices()` | `packages/sdk/src/query-client/create-service-query-utils.ts`, `packages/sdk/src/ports/service-query-utils.ts`, `packages/sdk/src/presets/define-services.ts` | `wrapContributionAwareUtils` partitions v1 `experimental_*` names only; `defineServices()` passes `{ path: config.queryPath ?? [key] }`. `fetch-rpc-link.ts` enforces `redirect: 'error'` (`#2709`). |
| SDK `createQueryFactory` `clientKey` | `packages/sdk/src/query/query-factory.ts:233-237` | `props ? [resource, action, { input: props }] : [resource, action]` collapses falsy inputs (`0`, `""`, `false`, `null`) onto the 2-element prefix (`#1245`). |
| CLI templates & browser probe | `packages/cli/src/kernel/assets/resource-slice/(_shared)/resource-loaders.ts.template`, `(_islands)/ResourceIsland.tsx.template`, `embedded.generated.ts`, `island-hydration-observation.ts` | `resource-loaders.ts.template` emits BOTH `initialData` and unused `dehydratedState` (`ResourceIsland.tsx.template` consumes ONLY `input`/`initialData`/`cachedAt` + `clientKey`, matching `island-hydration-observation.ts`'s `['users', 'list']` check). |

## 2. Empirical Probe Findings (`v2-tanstack-query-ssr-probes.ts`, 17/17 PASS via `run-ga-drift.ts --orpc-version 2.0.0-beta.53`)

1. **Fresh 2.3.3 `jsonify` vs `<QueryHydrationScript>` + bounded `RPCJsonSerializer@2.0.0-beta.53` fidelity (P1a, P1b, P1e, P1f):**
   - `RPCJsonSerializer@2.0.0-beta.53` uses named `handlers` (`Record<string, RPCJsonSerializerHandler | undefined>`, with `isTerminal?: boolean`) and `omitUndefinedProperties?: boolean` (default `true`), shipping 8 built-in handlers: `undefined`, `bigint`, `date`, `nan`, `infinity`, `url`, `set`, `map`.
   - Over JSON, those 8 built-ins (including standalone & array `undefined`) survive identically across `<QueryHydrationScript>`, real Fresh 2.3.3 `boot(...)`, and `?fresh-partial=true` (`__FRSH_STATE_*`). `RegExp`, `Uint8Array`, `-0`, and default-omitted own `{ k: undefined }` properties are **not** preserved by default built-ins over JSON and ARE preserved via `omitUndefinedProperties: false` / custom named `handlers`.
2. **Pre-flight atomic codec validation, `activeHandlerKeys` mismatch rejection & raw/wrapper boundary (P1c):**
   - Raw `createHydrationOptions()` corrupts plain strings/objects to `undefined`, throws `TypeError` on `null`, and silently leaves missing/disabled named handler tags as raw wire strings (`"10.00"`); lazy decoding inside `hydrate()` leaks Query 0 before Query 1's custom handler throws; raw `dehydrate(sdkQc)` omits `codec`.
   - `prepareDehydratedState` validates structure, rejects unknown `codec` (`TypeError`), verifies every `meta` tag against resolved `activeHandlerKeys` (rejecting BOTH missing custom handlers like `decimal` AND disabled built-ins like `handlers: { date: undefined }` with **0 cache mutations**), and decodes ALL queries up front before calling `hydrate(qc, prepared, { defaultOptions: { deserializeData: (d) => d } })`. Explicit `{ codec: 'plain' }` forces identity `serializeData: (d) => d` and rejects `{ codec: 'plain', serializer }`.
3. **S2-enforceable outbound SSR sanitization & raw-input redaction prototype (P1f):**
   - Scrubbing retained `error`/`fetchFailureReason`/`fetchFailureCount`/`errorUpdate*` on `success` queries, omitting `meta` (`includeMeta: false`), and rejecting `{ includeMutations: true }` on `SsrQueryClient` with `TypeError` (while defaulting `includeMutations: true` on non-SSR `QueryClient`s for legacy offline snapshots) ships in **S2 (`0.0.11`)** alongside Recipe 2.
   - Prototype raw-input redaction starts from unredacted `apiKey`/`dbUrl`, `PrincipalPort`, and smuggled handle fields, verifies fail-closed rejection and presence-only `__NS_REDACTED_SECRET__` projection across both Fresh `jsonify` and `<QueryHydrationScript>` wire payloads; **S5** verifies the real RFC 0010 `#922` `@netscript/fresh/plugins` redaction API across live full HTML, `?fresh-partial=true`, and `<QueryHydrationScript>`.
4. **Pending `Promise` refusal (P1d):** Fresh 2.3.3 `jsonify` converts `Promise` to `{}`, rejected by `normalizeDehydratedQuery`.
5. **`StreamQuerySSRUtilsPlugin` asymmetry, top-level `settleOnFirstData`, & Deno `isServer()` with shimmed `window` (P2a, P2b, P4):**
   - `streamedOptions` settles on connect as `[]` (0 chunks pulled); `liveOptions` awaits chunk #1 and rejects empty streams.
   - `settleOnFirstData` is a **top-level** option on `StreamedOptionsIn` / `LiveOptionsIn` (NOT nested in `fnOptions`).
   - Even with `globalThis.window` installed, TanStack `environmentManager.isServer()` stays `true` in Deno → explicit `ssrStreaming: 'auto' | 'server' | 'client' | false`.
6. **Serialized input keys & end-to-end structural sharing (P3):**
   - Same-procedure (`orders.byFilter`) `Date` vs ISO string keys have distinct `hashKey` via `inputMeta`; `QueryClient` cache (`qc.getQueryData()`) preserves exact references for equal `Date`, `Set`, `Map`, `URL`, and custom `DecimalAmount` across refetches.
7. **S1 v1 alias prototype (P4c) & S3 v2 full-4-read contribution partitioning (P4, P4b):**
   - **P4c (prototype evidence):** Verifies S1 `streamed*`/`live*` aliases match `experimental_*` with/without partitioning and `fnOptions` wins over `queryFnOptions` against `npm:@orpc/tanstack-query@1.16.6` (note: mixed-version probe resolves `@orpc/client` peer to beta.53; S1 acceptance runs `service-query-utils-v1-aliases_test.ts` on the workspace's pure v1 `^1.16.6` graph).
   - **P4 / P4b:** v2 partitioning covers all 4 reads (`query`, `streamed`, `live`, `infinite`) + explicit `queryKey` override, leaves `.key()`/`.mutationKey()` unpartitioned, preserves `StreamQuerySSRUtilsPlugin` defaults, and passes partitioned keys into `TANSTACK_QUERY_OPERATION_CONTEXT_SYMBOL.key`.
8. **`SsrQueryClient` full TanStack `5.108.4` execution surface, reentrant disposal & immediate cleanup (P5a, P5b, P5c):**
   - Failing control proved `gcTime: 0` evicts fast queries in `Promise.all`; `gcTime: Number.POSITIVE_INFINITY` retains all queries until `dispose()` calls `clear()`.
   - Wraps `defaultQueryOptions` (idempotent `WeakSet`) + ALL 9 execution methods (`fetchQuery`, `ensureQueryData`, `query`, `fetchInfiniteQuery`, `ensureInfiniteQueryData`, `infiniteQuery`, `prefetchQuery`, `prefetchInfiniteQuery`, `refetchQueries` honoring `throwOnError`, covering `invalidateQueries`/`resetQueries`).
   - Allocates and caches `disposePromise` BEFORE calling `controller.abort(...)` so synchronous abort listeners calling `dispose()` reentrantly receive the exact same `Promise` (`===`).
   - Proves immediate cooperative cleanup on BOTH `fetchQuery` & `prefetchQuery` across BOTH `createRouterClient` (async `finally`) and HTTP `RPCLink`→`RPCHandler` asserted immediately at `dispose()` / `await using` completion with zero post-dispose `setTimeout`.
9. **`<HydrationBoundary>` unconditional hooks, nesting orders, & per-`(client, source)` mutation dedup (P5d):**
   - Unconditional `useContext` + `useRef` resolver supports `<QueryIsland><HydrationBoundary>`, `<HydrationBoundary><QueryIsland>`, standalone `<HydrationBoundary>`, explicit-client overrides, absent/malformed state, and per-`(client, source)` `WeakMap<QueryClient, WeakSet<object>>` mutation dedup across repeated effects AND a `clientA` → `clientB` destination switch with identical `state`.
10. **Zero-break inline overloaded island hooks & compilable `defineQueryDataSerializerHandler` (P6 + standalone `deno check`):**
    - Keeping `IslandQueryOptions.queryFn: () => ...` in S2 (`0.0.11`) with inline 4-field context dual overloads (+0 exports on `@netscript/fresh/query`) preserves direct `options.queryFn()` callers (`TS2554`) AND accepts DataTag-branded v2 options & real `packages/sdk` types with **0, 1, 2, AND 3 explicit type arguments** (`TS2345` eliminated).
    - `QueryDataSerializerHandler` (`serialize(value: never): unknown`) + `defineQueryDataSerializerHandler` compiles Recipe 4 cleanly (`deno check --no-lock`, exit 0, zero `TS18046`, zero `any`).

## 3. Doctrine & JSR Surface Audit Scan

- **Archetypes:** `@netscript/sdk` (Archetype 2 — Keep), `@netscript/fresh` (Archetype 4 — Keep), `@netscript/cli` (Archetype 6 — Keep).
- **F-1 (File size):** All edited and new source files stay well below 500 LOC.
- **F-3 (Layering):** Fresh reads SDK hydration metadata strictly through published `@netscript/sdk/query-client/hydration` `getQueryClientHydrationConfig`.
- **F-5 (Strict numeric PASS — +0 growth on EVERY existing barrel):**
  - `@netscript/fresh/server`: `20 → 20` (**+0**).
  - `@netscript/fresh/query`: `50 → 50` (**+0**).
  - New `@netscript/fresh/query/ssr` (`packages/fresh/src/application/query-ssr/mod.ts`): **5 exports** in S2 → **7 exports** in S4 (**≤ 20**).
  - `@netscript/sdk/query-client`: `39 → 39` (**+0**).
  - New `@netscript/sdk/query-client/hydration` (`packages/sdk/src/query-client/hydration.ts`): **6 exports** in S3 (**≤ 20**).
- **F-6 / F-7 (JSR publishability & honest doc-lint gates):** Standalone `deno doc --lint` on both new subpaths = **0 diagnostics**; combined `run-deno-doc-lint.ts` = **0 new diagnostics** against measured baselines (`fresh-doc-baseline-2036`: `combinedTotal ≤ 45`, `combinedMissingJSDoc ≤ 17`; `db-doc-baseline-2039`: `combinedTotal ≤ 3`, `combinedMissingJSDoc = 0`); `deno task publish:dry-run` clean.
- **F-14 (`console.*` lint):** Zero `console.*` added — `getIslandQueryClient()` fails closed with `throw` in S2 (`0.0.11`).
- **F-15 / AP-14 / RFC 0001:** Zero `@orpc/*` public re-exports.
- **F-16 (Folder cardinality):** `packages/fresh/src/application/` goes `7 → 8 ≤ 12` (`query-ssr/`); `packages/fresh/src/application/query/` stays `12/12`; `packages/sdk/src/query-client/` goes `7 → 8 ≤ 12` (`hydration.ts`); `packages/sdk/src/ports/` stays `12/12`.
- **Browser safety:** Direct `deno info --json` browser-entry tests cover `@netscript/sdk/query-client` + `/hydration` (S1/S3) and `@netscript/fresh/query` + `/query/ssr` (S2/S4) alongside `define-services-browser-import_test.ts`.
