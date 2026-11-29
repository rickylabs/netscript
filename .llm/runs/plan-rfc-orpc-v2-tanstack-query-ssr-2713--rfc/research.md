# Research: TanStack Query v2 SSR Hydration and Streamed Queries (#2713)

- **Baseline:** `origin/main` `05c97a7ae639c435c2ec998cd4e223127aa32b34` (2026-11-29; Deno `2.9.8`, `@orpc/*@^1.16.6`, `@tanstack/query-core@^5.108.4`, `@tanstack/preact-query@^5.108.4`, `@fresh/core@^2.3.3`).
- **Companion commits already on `origin/main`:** RFC 0013 S1 (`#2704`), S2 (`#2707`), and S3 (`#2709` — RPC-scoped `X-NetScript-RPC-Protocol` readiness in `packages/service/src/primitives/rpc-protocol-guard.ts` and SDK `redirect: 'error'` guard in `packages/sdk/src/internal/fetch-rpc-link.ts`); RFC 0012 Stage 1a (`#2705`) & Stage 1b (`#2711`); RFC 0011 S1 (`#2703`).
- **Empirical probe suite:** `.llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/probes/v2-tanstack-query-ssr-probes.ts` — **`17 passed | 0 failed (303ms)`** under `deno test --no-lock --no-config --sanitize-ops --sanitize-resources -A` (zero resource/async-op leaks; zero edits to `packages/`, `plugins/`, `deno.json`, or `deno.lock`).
- **Recipe public-entrypoint check:** Verified Recipes 1 & 2 against real workspace `@netscript/fresh/builders`, `@netscript/fresh/route`, `@netscript/fresh/query`, and `@netscript/sdk/query-client` (`deno check --unstable-kv --config deno.json`, exit 0).

## 1. Source-Inspected Baseline Inventory (`05c97a7ae`)

| Surface | Location | Verified current state (`05c97a7ae`) |
| --- | --- | --- |
| `@netscript/fresh/query` barrel | `packages/fresh/src/application/query/mod.ts` | **50** named exports; folder has **12/12** immediate children (at F-16 cap). |
| `@netscript/fresh/server` barrel | `packages/fresh/src/runtime/server/mod.ts` | **20/20** named exports (at F-5 cap). `definePage` lives on `@netscript/fresh/builders` (`packages/fresh/src/application/builders/mod.ts`). |
| `@netscript/sdk/query-client` barrel | `packages/sdk/src/query-client/mod.ts` | **39** named exports; `packages/sdk/src/ports/` has **12/12** immediate children (at F-16 cap). |
| Hydration guards | `packages/fresh/src/application/query/hydration.ts` | `dehydrateQueryClient` calls bare `dehydrate(qc)`; `hydrateFromDehydrated` atomically validates structure then calls bare `hydrate(...)`. Does not scrub retained `error`/`fetchFailureReason` on `success` queries, `meta`, or SSR paused mutations. |
| Hydration script & boundary | `packages/fresh/src/application/query/hydration-script.tsx` | `QueryHydrationScript` uses raw `JSON.stringify(state).replaceAll('<', '\\u003c')`. `HydrationBoundary` calls `queryClient ?? getIslandQueryClient()` (ignoring `QueryClientContext`) and hydrates only in `useEffect`. |
| Island `QueryClient` singleton & SSR leak | `packages/fresh/src/application/query/query-client.ts`, `query-island.tsx`, `hooks.ts` | Module-scoped singleton with no SSR guard despite `@throws` JSDoc (`#1245`). Fresh 2.3.3 server-renders islands (`preact_hooks.ts:303`), leaking `useInitialQueryData` (`hooks.ts:135`) and direct `getIslandQueryClient()` calls across concurrent SSR requests. |
| Island query hook types | `packages/fresh/src/application/query/query-types.ts`, `hooks.ts` | `IslandQueryOptions.queryFn` is `() => Promise<TData> \| TData` (direct zero-arg contract); omits `refetchOnMount`/`structuralSharing`. `useInfiniteQuery`/`useSuspenseInfiniteQuery` (`hooks.ts:228,239`) drop `TPageParam`. |
| SDK `createServiceQueryUtils` & `defineServices()` | `packages/sdk/src/query-client/create-service-query-utils.ts`, `packages/sdk/src/ports/service-query-utils.ts`, `packages/sdk/src/presets/define-services.ts` | `wrapContributionAwareUtils` partitions v1 `experimental_*` names only; `defineServices()` passes `{ path: config.queryPath ?? [key] }`. `fetch-rpc-link.ts` enforces `redirect: 'error'` (`#2709`). |
| SDK `createQueryFactory` `clientKey` | `packages/sdk/src/query/query-factory.ts:233-237` | `props ? [resource, action, { input: props }] : [resource, action]` collapses falsy inputs (`0`, `""`, `false`, `null`) onto the 2-element prefix (`#1245`). |
| CLI templates & browser probe | `packages/cli/src/kernel/assets/resource-slice/(_shared)/resource-loaders.ts.template`, `(_islands)/ResourceIsland.tsx.template`, `embedded.generated.ts`, `island-hydration-observation.ts` | `resource-loaders.ts.template` emits BOTH `initialData` and unused `dehydratedState` (`ResourceIsland.tsx.template` consumes ONLY `input`/`initialData`/`cachedAt` + `clientKey`, matching `island-hydration-observation.ts`'s `['users', 'list']` check). |

## 2. Empirical Probe Findings (`v2-tanstack-query-ssr-probes.ts`, 17/17 PASS under `--sanitize-ops --sanitize-resources`)

1. **Fresh 2.3.3 `jsonify` vs `<QueryHydrationScript>` + bounded `RPCJsonSerializer@2.0.0-beta.53` fidelity (P1a, P1b, P1e, P1f):**
   - `RPCJsonSerializer@2.0.0-beta.53` uses named `handlers` (`Record<string, RPCJsonSerializerHandler | undefined>`, with `isTerminal?: boolean`) and `omitUndefinedProperties?: boolean` (default `true`), shipping 8 built-in handlers: `undefined`, `bigint`, `date`, `nan`, `infinity`, `url`, `set`, `map`.
   - Over JSON, those 8 built-ins (including standalone & array `undefined`) survive identically across `<QueryHydrationScript>`, real Fresh 2.3.3 `boot(...)`, and `?fresh-partial=true` (`__FRSH_STATE_*`). `RegExp`, `Uint8Array`, `-0`, and default-omitted own `{ k: undefined }` properties are **not** preserved by default built-ins over JSON and ARE preserved via `omitUndefinedProperties: false` / custom named `handlers`.
2. **Pre-flight atomic codec validation & raw/wrapper pairing boundary (P1c):**
   - Raw `createHydrationOptions()` corrupts plain strings/objects to `undefined` and throws `TypeError` on `null`; lazy decoding inside `hydrate()` leaks Query 0 before Query 1's custom handler throws; raw `dehydrate(sdkQc)` omits `codec`.
   - `prepareDehydratedState` validates structure, rejects unknown `codec` (`TypeError`), and decodes ALL queries up front before calling `hydrate(qc, prepared, { defaultOptions: { deserializeData: (d) => d } })` (0 partial mutations!). Explicit `{ codec: 'plain' }` forces identity `serializeData: (d) => d` and rejects `{ codec: 'plain', serializer }`.
3. **Outbound SSR security sanitization (P1f):**
   - Scrubbing retained `error`/`fetchFailureReason`/`fetchFailureCount`/`errorUpdate*` on `success` queries, omitting `meta` (`includeMeta: false`), and omitting SSR mutations on `SsrQueryClient` (`includeMutations: false` on SSR, `true` on non-SSR) prevents server diagnostics and offline mutation variables from leaking into HTML while preserving RFC 0010 presence-only `__NS_REDACTED_SECRET__` handles and legacy non-SSR mutation tests.
4. **Pending `Promise` refusal (P1d):** Fresh 2.3.3 `jsonify` converts `Promise` to `{}`, rejected by `normalizeDehydratedQuery`.
5. **`StreamQuerySSRUtilsPlugin` asymmetry, top-level `settleOnFirstData`, & Deno `isServer()` with shimmed `window` (P2a, P2b, P4):**
   - `streamedOptions` settles on connect as `[]` (0 chunks pulled); `liveOptions` awaits chunk #1 and rejects empty streams.
   - `settleOnFirstData` is a **top-level** option on `StreamedOptionsIn` / `LiveOptionsIn` (NOT nested in `fnOptions`).
   - Even with `globalThis.window` installed, TanStack `environmentManager.isServer()` stays `true` in Deno → explicit `ssrStreaming: 'auto' | 'server' | 'client' | false`.
6. **Serialized input keys & end-to-end structural sharing (P3):**
   - Same-procedure (`orders.byFilter`) `Date` vs ISO string keys have distinct `hashKey` via `inputMeta`; `QueryClient` cache (`qc.getQueryData()`) preserves exact references for equal `Date`, `Set`, `Map`, `URL`, and custom `DecimalAmount` across refetches.
7. **S1 v1 alias precedence & S3 v2 full-4-read contribution partitioning (P4, P4b, P4c):**
   - On real `@orpc/tanstack-query@1.16.6`, S1 `streamed*`/`live*` aliases match `experimental_*` with and without partitioning, and `fnOptions` takes precedence over deprecated `queryFnOptions`.
   - On v2, partitioning covers all 4 reads (`query`, `streamed`, `live`, `infinite`) + explicit `queryKey` override, leaves `.key()`/`.mutationKey()` unpartitioned, preserves `StreamQuerySSRUtilsPlugin` defaults, and passes partitioned keys into `TANSTACK_QUERY_OPERATION_CONTEXT_SYMBOL.key`.
8. **`SsrQueryClient` `gcTime: Infinity`, abort/dispose guards, & cooperative async cleanup (P5a, P5b, P5c):**
   - Failing control proved `gcTime: 0` evicts fast queries in `Promise.all` before dehydration; `gcTime: Number.POSITIVE_INFINITY` retains all queries until `dispose()` calls `clear()`.
   - Validated `deadlineMs` (`RangeError`), pre-aborted/post-abort/post-dispose guards (0 `queryFn` calls), `p.then(detach, detach)` tracking (no unhandled rejections on timeout), and idempotent `dispose()`/`await using` awaiting cooperative async `finally` cleanup on BOTH `fetchQuery` & `prefetchQuery` across BOTH `createRouterClient` and HTTP `RPCLink`→`RPCHandler`.
9. **`<HydrationBoundary>` unconditional hooks, nesting orders, & mutation dedup (P5d):**
   - Unconditional `useContext` + `useRef` resolver supports `<QueryIsland><HydrationBoundary>`, `<HydrationBoundary><QueryIsland>`, standalone `<HydrationBoundary>`, explicit-client overrides, absent/malformed state, and repeated-effect mutation dedup (1 mutation, never duplicated).
10. **Zero-break overloaded island hooks (P6 + standalone `deno check`):**
    - Keeping `IslandQueryOptions.queryFn: () => ...` in S2 (`0.0.11`) preserves direct `options.queryFn()` callers (`TS2554`), while dual overloads with `IslandQueryHookOptions<..., never>` accept DataTag-branded v2 options & real `packages/sdk` `ServiceProcedureQueryResult` / `QueryOptionsWithInitialData` with **0, 1, 2, AND 3 explicit type arguments** (`TS2345` eliminated!).

## 3. Doctrine & JSR Surface Audit Scan

- **Archetypes:** `@netscript/sdk` (Archetype 2 — Keep), `@netscript/fresh` (Archetype 4 — Keep), `@netscript/cli` (Archetype 6 — Keep).
- **F-1 (File size):** All edited source files stay well below 500 LOC.
- **F-3 (Layering):** Fresh reads SDK hydration metadata strictly through published `@netscript/sdk/query-client` `getQueryClientHydrationConfig`.
- **F-5 (Export surface):** `@netscript/fresh/server` stays `20/20 (+0)`. `@netscript/sdk/query-client` (39) adds `+0` in S1 and `+6` in S3 (`getQueryClientHydrationConfig`, `QueryClientHydrationConfig`, `QueryDataSerializerHandler`, `QueryDataSerializerOptions`, `SsrStreamingMode`, `ServiceOperationKeyPayload` → 45). `@netscript/fresh/query` (50) adds `+6` in S2 (`createSsrQueryClient`, `withSsrQueryClient`, `SsrQueryClient`, `SsrQueryClientOptions`, `IslandQueryFunctionContext`, `IslandQueryHookOptions` → 56) and `+3 / -1` in S4 (`DehydratedStateCodec`, `DehydrateQueryClientOptions`, `HydrateFromDehydratedOptions`, unifying `IslandQueryHookOptions` → 58).
- **F-6 / F-7 (JSR publishability & docs):** Explicit annotations (`--isolatedDeclarations` clean), full JSDoc (`@param`/`@returns`/`@example`), verified via `publish:dry-run` + `run-deno-doc-lint.ts`.
- **F-14 (`console.*` lint):** Zero `console.*` added — `getIslandQueryClient()` fails closed with `throw` in S2 (`0.0.11`).
- **F-15 / AP-14 / RFC 0001:** Zero `@orpc/*` public re-exports.
- **F-16 (Folder cardinality):** `packages/fresh/src/application/query/` stays `12/12`; `packages/sdk/src/ports/` stays `12/12`; new tests live under `tests/`.
- **Browser safety:** Direct `deno info --json` browser-entry tests added for `@netscript/sdk/query-client` (S1/S3) and `@netscript/fresh/query` (S2/S4) alongside `define-services-browser-import_test.ts`.
