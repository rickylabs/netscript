# Context Pack — plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc

- **Issue:** `#2713` (`rfc: TanStack Query v2 SSR hydration and streamed queries for @netscript/sdk and @netscript/fresh`)
- **PR:** `https://github.com/rickylabs/netscript/pull/2720` (Draft, `Refs #2713`)
- **Branch:** `docs/rfc-orpc-v2-tanstack-query-ssr` (synced with `origin/main` `05c97a7ae639c435c2ec998cd4e223127aa32b34`)
- **Primary Deliverable:** `rfcs/0000-orpc-v2-tanstack-query-ssr.md`
- **Current Phase:** Round 1 DESIGN-EVAL (`CHANGES_REQUESTED`, 7 blockers) fully remediated with empirical verification; launching independent Round 2 DESIGN-EVAL (`gpt-6.2-sol` `xhigh`).

## Key Verified Evidence

- Empirical probes (`probes/v2-tanstack-query-ssr-probes.ts`): **17/17 PASS (`303ms`)** under explicit `deno test --no-lock --no-config --sanitize-ops --sanitize-resources -A` (zero leaks, zero workspace edits).
- Recipes 1 & 2 type-checked against real workspace `@netscript/fresh/{builders,route,query}` & `@netscript/sdk/query-client` (`deno check --unstable-kv --config deno.json`, exit 0).
- Overloaded island hooks type-checked across all 10 cases (0–3 explicit type args, DataTag v2, real `packages/sdk` types, inline tuple `queryKey`, & direct zero-arg `options.queryFn()`, exit 0).
- Provenance files: `supervisor.md`, `research.md`, `plan.md`, `worklog.md`, `drift.md`, `context-pack.md`, `plan-eval.md`, `probes/v2-tanstack-query-ssr-probes.ts`.

## Locked Architectural Summary (Post-Round-1 Remediation)

1. **Pre-flight atomic codec-tagged `DehydratedState` (`codec?: 'orpc-rpc-json-v2'`)** + published `@netscript/sdk/query-client` `getQueryClientHydrationConfig` + explicit raw/wrapper pairing table + bounded 8-built-in `RPCJsonSerializer` fidelity + complete outbound SSR sanitization (scrubbing retained errors on `success` queries, omitting `meta`/SSR mutations, enforcing RFC 0010 presence-only redaction across HTML/partials/script, scoping CSP strictly to `<QueryHydrationScript>`).
2. **Pure Web-Platform `createSsrQueryClient` / `withSsrQueryClient`** (`gcTime: Infinity`, validated `deadlineMs`, pre/post-abort & post-dispose guards, cooperative async cleanup awaited in idempotent `dispose()`/`[Symbol.asyncDispose]()`) + unconditional-hook Preact `QueryClientContext` resolution in `<QueryIsland>` & split render/effect `<HydrationBoundary>` (with mutation dedup & both nesting orders) + fail-closed SSR `throw` on `getIslandQueryClient()` in S2 (`0.0.11`, zero F-14 `console.*` debt, closing `#1245` with S2 first-party caller & doc migration).
3. **Beta.53-aligned package-owned SDK contracts** (named `QueryDataSerializerOptions.handlers` + `omitUndefinedProperties`, top-level `settleOnFirstData`, distinct `ServiceOperationKeyPayload`, `CreateServiceQueryUtilsOptions.{prefix, ssrStreaming, serializer}`, `DefineServiceConfig.{queryPrefix, querySerializer, ssrStreaming}`, S1 v1 alias precedence + S3 full-4-read partitioning, `#1245` `clientKey` fix, zero `@orpc/*` re-exports).
4. **Zero-break overloaded island hooks in S2 (`0.0.11`)** (`IslandQueryOptions` + `IslandQueryHookOptions` preserving `options.queryFn()` and 0–3 explicit type args against DataTag v2 + `TPageParam` return fix) → unified `IslandQueryOptions` in S4 (`0.1.0`).
5. **Bounded 5-slice plan with split shadow-prototype vs `0.1.0` merge gate:** Phase A (`0.0.11`: S1 SDK, S2 Fresh+docs) → Phase B shadow (`chore/orpc-v2-shadow`: S3 SDK v2, S4 Fresh v2, S5 integration + `initialData`-only CLI single-query resource slice + v2 docs), merging to `main` for `0.1.0` **only after BOTH oRPC v2 GA AND Prisma ORM 8 stable + `#313`**.
