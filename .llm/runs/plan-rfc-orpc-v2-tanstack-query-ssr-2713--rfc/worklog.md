# Worklog: RFC — TanStack Query v2 SSR Hydration and Streamed Queries (#2713)

## Run Metadata

| Field | Value |
| --- | --- |
| Run ID | `plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc` |
| Branch | `docs/rfc-orpc-v2-tanstack-query-ssr` |
| Issue | `https://github.com/rickylabs/netscript/issues/2713` |
| Baseline | `80c45587c8431a54af0e792d9d9c8857f1883754` (`origin/main`, 2026-11-29) |
| Archetypes described | Archetype 2 (`@netscript/sdk`), Archetype 4 (`@netscript/fresh`), Archetype 6 (`@netscript/cli` templates) |
| Scope overlays | `SCOPE-docs.md`, `SCOPE-frontend.md` |

## Owner Model Authorization (Verbatim)

> Owner explicitly authorized running this RFC & follow-up lane on **Neon** (`providerInstanceId: "antigravity"`, `model: "gemini-4-neon"`, `options: { "thought_level": "xhigh" }`) via T3 `t3_thread_launch`. Record this verbatim in `.llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/worklog.md`. Keep evaluator independence mandatory (separate-session evaluation on Codex `gpt-6.2-sol` `xhigh` or Claude `claude-fable-5-2` `xhigh`).

## Owner Roadmap Constraint

- `0.1.0` does NOT land until **BOTH** oRPC v2 GA **AND** Prisma ORM 8 stable + DB overhaul (#313) land.
- Phase A (`0.0.11`) lands strictly additive/non-breaking improvements on `@orpc/*@^1.16.6`; Phase B prototypes on `chore/orpc-v2-shadow` and cuts over in `0.1.0`.

## Design

### Public Surface (Planned Target Across S1–S5; This RFC PR Adds Docs/Provenance Only)

- `@netscript/sdk/query-client` (+3 types in S3, +0 runtime exports):
  - `QueryDataSerializerHandler` (type), `QueryDataSerializerOptions` (type), `SsrStreamingMode` (type)
  - Extended `CreateServiceQueryUtilsOptions` (`prefix`, `ssrStreaming`, `serializer` in S3; `path` deprecated in S1 / removed in S3)
  - Extended `NetScriptQueryClientOptions` (`retry?: number | boolean` in S1; `hydration?: boolean | QueryDataSerializerOptions` in S3)
  - Extended `ServiceProcedureQueryUtils` (`streamedKey`, `streamedOptions`, `liveKey`, `liveOptions`, `fnOptions`, `refetchOnMount`, `structuralSharing` in S1; `settleOnFirstData` & `prefix` `ServiceOperationKey` in S3)
- `@netscript/fresh/query` (+5 symbols in S2: 2 functions, 3 types; +3 types in S4):
  - S2: `createSsrQueryClient`, `withSsrQueryClient`, `SsrQueryClient`, `SsrQueryClientOptions`, `IslandQueryFunctionContext`
  - S4: `DehydratedStateCodec`, `DehydrateQueryClientOptions`, `HydrateFromDehydratedOptions`
  - Extended `DehydratedState` (`readonly codec?: 'orpc-rpc-json-v2'` in S4)
  - Extended `dehydrateQueryClient` / `hydrateFromDehydrated` / `HydrationBoundaryProps` (optional `serializer?: QueryDataSerializerOptions` in S4)
  - Widened `IslandQueryOptions<TData, TError, TSelected, TQueryKey extends QueryKey = QueryKey>` (`queryFn(context)`, `refetchOnMount`, `structuralSharing` in S2)
  - Server-safe `<QueryIsland>` & `<HydrationBoundary>` (Preact `QueryClientContext` inheritance → per-render SSR fallback → browser `getIslandQueryClient()`)
  - Split render/effect `<HydrationBoundary>` (sync `useMemo` for new queries; `useEffect` for existing queries & mutations)
  - Fail-closed `getIslandQueryClient()` on SSR (one-time warning in `0.0.11`; `throw` in `0.1.0`)
- `@netscript/fresh/server` (+0 exports — remains at F-5 cap of 20)

### Domain Vocabulary

- `DehydratedStateCodec` (`'orpc-rpc-json-v2'`) — explicit envelope discriminator distinguishing oRPC-serialized `state.data` (`{ json, meta }`) from legacy plain-JSON `DehydratedState`.
- `SsrQueryClient` — request-scoped `IslandQueryClient` carrying `readonly signal: AbortSignal`, `dispose(): Promise<void>`, and `[Symbol.asyncDispose](): Promise<void>`.
- `SsrStreamingMode` (`'auto' | 'server' | 'client' | false`) — explicit SSR streaming mode selection for `createServiceQueryUtils` overriding Deno's global `environmentManager.isServer()`.

### Ports

- `QueryDataSerializerHandler` & `QueryDataSerializerOptions` (`packages/sdk/src/ports/service-query-utils.ts`) — package-owned structural seam mirroring oRPC v2 `RPCJsonSerializerOptions` without re-exporting `@orpc/client` types (RFC 0001 / AP-14 / F-15).

### Constants

- `ORPC_DEHYDRATED_STATE_CODEC = 'orpc-rpc-json-v2'`
- `DEFAULT_SSR_PREFETCH_DEADLINE_MS` (explicitly optional — no silent unexpected timeouts unless configured, or caller passes `signal` / `deadlineMs`)

### Commit Slices (RFC PR vs Post-Acceptance Child Issues)

**This RFC PR (`docs/rfc-orpc-v2-tanstack-query-ssr`):**

| # | Slice | Gate | Files |
| --- | --- | --- | --- |
| 1 | RFC 0000 draft + empirical probes + harness provenance | `deno test --no-lock --no-config -A .../probes/v2-tanstack-query-ssr-probes.ts` (13/13) + independent DESIGN-EVAL PASS | `rfcs/0000-orpc-v2-tanstack-query-ssr.md`, `.llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/**` |

**Planned Post-Acceptance Implementation Slices (filed as `Part of #2713` child issues once RFC is accepted):**

| Slice | Phase / Target | Package(s) | Proving Gate |
| --- | --- | --- | --- |
| **S1** | Phase A (`0.0.11`, v1 `^1.16.6`) | `packages/sdk` | Scoped SDK check/test/lint/fmt, `quality:scan`, `arch:check`, `publish:dry-run`, `define-services-browser-import_test.ts`, `#1245` `clientKey` regression |
| **S2** | Phase A (`0.0.11`, v1 `^1.16.6`) | `packages/fresh` | Scoped Fresh check/test/lint/fmt, `quality:scan`, `arch:check`, `publish:dry-run`, SSR leak regression + sync `HydrationBoundary` + `IslandQueryOptions` type fixtures + browser hydration test |
| **S3** | Phase B (`chore/orpc-v2-shadow` → `0.1.0`) | `packages/sdk` | Shadow CI + `0.1.0` SDK check/test/lint/fmt, `createHydrationOptions` / `StreamQuerySSRUtilsPlugin` / `createStructuralSharing` / partition tests + `publish:dry-run` |
| **S4** | Phase B (`chore/orpc-v2-shadow` → `0.1.0`) | `packages/fresh` | Shadow CI + `0.1.0` Fresh check/test/lint/fmt, real Fresh 2.3.3 full + partial hydration round-trip, codec mismatch guard, SSR abort sanitizer tests, `getIslandQueryClient()` fail-closed SSR test |
| **S5** | Phase B (`chore/orpc-v2-shadow` → `0.1.0`) | `packages/fresh`, `packages/cli`, `docs/site` | RFC 0011/0012 in-process SSR loader integration tests, `#2618` SSR discovery parity, CLI template tests, `e2e:cli` scaffold smoke, `doc:lint` |

### Deferred Scope

- Pending-Promise SSR streaming via Fresh island props (Fresh 2.3.3 `jsonify` cannot serialize Promises; revisit on Fresh 3.x / Nitro 3 if native promise streaming lands).
- `definePage().withSsrQueryClient()` builder sugar (post-S5 additive ergonomics once S2/S4 settle).
- Replacing Durable Streams / TanStack DB (`useLiveQuery`) with oRPC `liveOptions` (distinct capabilities; coexist).

### Contributor Path

1. To add a custom non-JSON domain value object across oRPC RPC + SSR hydration + structural sharing: define one `QueryDataSerializerHandler` entry in the shared app serializer config module and pass it to both `createServiceQueryUtils({ serializer })` and `createNetScriptQueryClient({ hydration: serializer })` / `createSsrQueryClient({ serializer })`.
2. To SSR-prefetch a multi-query or live-streaming Fresh page: wrap the loader in `withSsrQueryClient({ signal: ctx.req.signal }, async (qc) => { ...; return dehydrateQueryClient(qc); })` and wrap the island's inner content in `<QueryIsland><HydrationBoundary state={props.dehydratedState}>...</HydrationBoundary></QueryIsland>`.

## Progress Log

| Time (UTC) | Slice | Step | Notes |
| --- | --- | --- | --- |
| 2026-11-29 | Bootstrap | Fast-forward & baseline audit | Fast-forwarded `docs/rfc-orpc-v2-tanstack-query-ssr` to `origin/main` `80c45587c`; audited `@netscript/fresh`, `@netscript/sdk`, `@orpc/tanstack-query@2.0.0-beta.53`, `@orpc/client@2.0.0-beta.53`, `@tanstack/query-core@5.108.4`, `@tanstack/preact-query@5.108.4`, and `@fresh/core@2.3.3`. |
| 2026-11-29 | Research | Empirical probes (P1a–P1e, P2a–P2b, P3, P4, P4b, P5a–P5b, P6) | Ran `deno test --no-lock --no-config -A .llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/probes/v2-tanstack-query-ssr-probes.ts` → **13 passed, 0 failed (284ms)**, zero sanitizer leaks, zero workspace edits. |
| 2026-11-29 | Plan & Design | Artifacts & RFC draft | Wrote `supervisor.md`, `research.md`, `plan.md`, `drift.md`, `context-pack.md`, `worklog.md`, and `rfcs/0000-orpc-v2-tanstack-query-ssr.md`; verified 39/39 cited paths exist, formatted `probes/v2-tanstack-query-ssr-probes.ts`, and re-ran 13/13 probes (157ms). |

## Gate Results

### Empirical Probe Gate (RFC PR)

| Gate | Command | Result | Notes |
| --- | --- | --- | --- |
| Standalone oRPC v2 + Fresh 2.3.3 probes | `deno test --no-lock --no-config -A .llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/probes/v2-tanstack-query-ssr-probes.ts` | **PASS** | 13 passed, 0 failed (284ms), strict Deno resource & async-op sanitizers enabled |
| Workspace hygiene check | `git status --short` | **PASS** | Zero edits to `packages/`, `plugins/`, `deno.json`, or `deno.lock` |

## Handoff Notes

- Evaluator should inspect `rfcs/0000-orpc-v2-tanstack-query-ssr.md`, `research.md`, `plan.md`, `drift.md`, and run `deno test --no-lock --no-config -A .llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/probes/v2-tanstack-query-ssr-probes.ts` directly.
