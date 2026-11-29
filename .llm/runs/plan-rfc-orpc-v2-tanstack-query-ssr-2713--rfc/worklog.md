# Worklog: RFC — TanStack Query v2 SSR Hydration and Streamed Queries (#2713)

## Run Metadata

| Field | Value |
| --- | --- |
| Run ID | `plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc` |
| Branch | `docs/rfc-orpc-v2-tanstack-query-ssr` |
| Issue | `https://github.com/rickylabs/netscript/issues/2713` |
| PR | `https://github.com/rickylabs/netscript/pull/2720` (Draft, `Refs #2713`) |
| Baseline | `05c97a7ae639c435c2ec998cd4e223127aa32b34` (`origin/main`, 2026-11-29; includes RFC 0013 S3 `#2709`) |
| Archetypes described | Archetype 2 (`@netscript/sdk`), Archetype 4 (`@netscript/fresh`), Archetype 6 (`@netscript/cli`) |
| Scope overlays | `SCOPE-docs.md`, `SCOPE-frontend.md` |

## Owner Model Authorization (Verbatim)

> Owner explicitly authorized running this RFC & follow-up lane on **Neon** (`providerInstanceId: "antigravity"`, `model: "gemini-4-neon"`, `options: { "thought_level": "xhigh" }`) via T3 `t3_thread_launch`. Record this verbatim in `.llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/worklog.md`. Keep evaluator independence mandatory (separate-session evaluation on Codex `gpt-6.2-sol` `xhigh` or Claude `claude-fable-5-2` `xhigh`).

## Owner Roadmap Constraint

- `0.1.0` does NOT land until **BOTH** oRPC v2 GA **AND** Prisma ORM 8 stable + DB overhaul (`#313`) land.
- Phase A (`0.0.11`, S1–S2) ships on `@orpc/*@^1.16.6`; Phase B (S3–S5) prototypes on `chore/orpc-v2-shadow` once S1–S2 and the shadow branch exist, and merges to `main` for `0.1.0` only after both GA gates clear.

## Design

### Public Surface (Planned Target Across S1–S5; This RFC PR Adds Docs/Provenance Only)

- `@netscript/fresh/server` (+0 exports — remains strictly at F-5 cap of **20/20**).
- `@netscript/sdk/query-client` (currently 39 exports → 39 in S1, **45** in S3):
  - S1 (`0.0.11`, +0 top-level exports): v2 `streamedKey`/`streamedOptions`/`liveKey`/`liveOptions`/`fnOptions` aliases on `ServiceProcedureQueryUtils`, `refetchOnMount`/`structuralSharing` on `ServiceProcedureQueryResult`, `retry?: number | boolean` on `NetScriptQueryClientOptions`, `#1245` `clientKey` `props !== undefined`.
  - S3 (`0.1.0`, +6 exports: 1 read-only function + 5 types): `getQueryClientHydrationConfig`, `QueryClientHydrationConfig`, `QueryDataSerializerHandler`, `QueryDataSerializerOptions`, `SsrStreamingMode`, `ServiceOperationKeyPayload`; `CreateServiceQueryUtilsOptions.{prefix, ssrStreaming, serializer}`, `DefineServiceConfig.{queryPrefix, querySerializer, ssrStreaming}`, top-level `settleOnFirstData`, `NetScriptQueryClientOptions.hydration`.
- `@netscript/fresh/query` (currently 50 exports → **56** in S2, **58** in S4):
  - S2 (`0.0.11`, +6 exports: 2 functions + 4 types): `createSsrQueryClient`, `withSsrQueryClient`, `SsrQueryClient`, `SsrQueryClientOptions`, `IslandQueryFunctionContext`, `IslandQueryHookOptions`; dual-overloaded `useIslandQuery`/`useIslandSuspenseQuery`/`useQuery`/`useSuspenseQuery` (0-break on `options.queryFn()` and 0–3 explicit type args), `TPageParam` fix on `useInfiniteQuery`/`useSuspenseInfiniteQuery`, unconditional-hook `<QueryIsland>` & split render/effect `<HydrationBoundary>` with mutation dedup, fail-closed SSR `throw` on `getIslandQueryClient()` (zero F-14 `console.*`).
  - S4 (`0.1.0`, +3 types / -1 type): `DehydratedStateCodec`, `DehydrateQueryClientOptions`, `HydrateFromDehydratedOptions`; `DehydratedState.codec`, pre-flight atomic `prepareDehydratedState`, SSR outbound sanitization, `<QueryHydrationScript>` `<`/`>`/`\u2028`/`\u2029` escaping, unify `IslandQueryOptions` removing `IslandQueryHookOptions`.

### Domain Vocabulary & Ports

- `DehydratedStateCodec` (`'orpc-rpc-json-v2'`) — explicit envelope discriminator for pre-flight atomic decoding.
- `SsrQueryClient` — request-scoped `IslandQueryClient` (`gcTime: Infinity`, `readonly signal`, `dispose()`, `[Symbol.asyncDispose]()`).
- `SsrStreamingMode` (`'auto' | 'server' | 'client' | false`) — overrides Deno's hardcoded `environmentManager.isServer() === true`.
- `QueryDataSerializerHandler` / `QueryDataSerializerOptions` (`packages/sdk/src/ports/service-query-utils.ts`) — package-owned 1:1 structural mirror of beta.53 named `RPCJsonSerializerOptions.handlers` & `omitUndefinedProperties`.
- `getQueryClientHydrationConfig` (`packages/sdk/src/query-client/query-client-factory.ts`) — published read-only boundary allowing `@netscript/fresh/query` to read SDK hydration config cleanly.

### Commit Slices

**This RFC PR (`docs/rfc-orpc-v2-tanstack-query-ssr`, PR #2720):**

| # | Slice | Gate | Files |
| --- | --- | --- | --- |
| 1 | RFC 0000 draft + empirical probes + harness provenance (`d4f438420`) | 13/13 probes + Round 1 DESIGN-EVAL (`CHANGES_REQUESTED`) | `rfcs/0000-orpc-v2-tanstack-query-ssr.md`, `.llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/**` |
| 2 | Round 1 remediation (all 7 blockers + polish + `origin/main` `05c97a7ae` merge) | 17/17 probes under `--sanitize-ops --sanitize-resources` + recipe `deno check` + Round 2 DESIGN-EVAL | `rfcs/0000-orpc-v2-tanstack-query-ssr.md`, `.llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/**` |

**Planned Post-Acceptance Implementation Slices (filed as `Part of #2713` upon RFC acceptance):**

| Slice | Phase / Target | Package(s) | Proving Gate |
| --- | --- | --- | --- |
| **S1** | Phase A (`0.0.11`, v1 `^1.16.6`) | `packages/sdk` | Scoped SDK check/test/lint/fmt, `define-services-browser-import_test.ts`, direct `@netscript/sdk/query-client` browser-entry test, `run-deno-doc-lint.ts`, `quality:scan`, `arch:check`, `publish:dry-run` |
| **S2** | Phase A (`0.0.11`, v1 `^1.16.6`) | `packages/fresh`, `docs/site` (current caller/tutorial migration) | Scoped Fresh check/test/lint/fmt, SSR leak + `SsrQueryClient` + `<HydrationBoundary>` + overloaded hook 0–3 type-arg + `options.queryFn()` + `TPageParam` + fail-closed `getIslandQueryClient()` + direct `@netscript/fresh/query` browser-entry test, `query-hydration-age_browser.ts`, `run-deno-doc-lint.ts`, `quality:scan`, `arch:check`, `publish:dry-run` |
| **S3** | Phase B (`chore/orpc-v2-shadow` → `0.1.0`) | `packages/sdk` | Shadow CI + `0.1.0` scoped SDK gates, named handlers / `StreamQuerySSRUtilsPlugin` / top-level `settleOnFirstData` / `createStructuralSharing` / all-4-reads partitioning + `queryKey` override / `@netscript/sdk/query-client` browser-entry test, `run-deno-doc-lint.ts`, `publish:dry-run` |
| **S4** | Phase B (`chore/orpc-v2-shadow` → `0.1.0`) | `packages/fresh` | Shadow CI + `0.1.0` scoped Fresh gates, real Fresh 2.3.3 full + named `<Partial>` + browser commit/full→partial→back tests, pre-flight atomic codec & outbound SSR sanitization tests, `--sanitize-ops --sanitize-resources` stream cancellation tests, `@netscript/fresh/query` browser-entry test, `run-deno-doc-lint.ts`, `publish:dry-run` |
| **S5** | Phase B (`chore/orpc-v2-shadow` → `0.1.0`) | `packages/fresh`, `packages/cli`, `docs/site` | RFC 0011/0012 in-process SSR + `#2618` + RFC 0010 presence-only redaction tests (HTML/partials/script), CLI `initialData`-only single-query resource slice (`embedded.generated.ts` + `render-resource-slice_test.ts` + golden tests), `run-deno-doc-lint.ts`, `deno task e2e:cli run scaffold.runtime --cleanup --format pretty` |

## Progress Log

| Time (UTC) | Slice | Step | Notes |
| --- | --- | --- | --- |
| 2026-11-29 | Bootstrap | Fast-forward & baseline audit | Fast-forwarded branch to `origin/main` `80c45587c`; audited `@netscript/fresh`, `@netscript/sdk`, `@orpc/*@2.0.0-beta.53`, `@tanstack/*@5.108.4`, `@fresh/core@2.3.3`. |
| 2026-11-29 | Research & Draft | Initial probes + RFC draft + PR #2720 | 13/13 probes passed; committed `d4f438420`; opened Draft PR #2720 (`Refs #2713`) with labels & `[PHASE: PLAN]`. |
| 2026-11-29 | Eval Round 1 | Independent Codex `gpt-6.2-sol` (`xhigh`) DESIGN-EVAL | Returned `CHANGES_REQUESTED` with 7 substantive blockers (measured `gcTime: 0` eviction bug, non-atomic custom-decoder mutation, outbound SSR sanitization gaps, `<HydrationBoundary>` first-render/hooks/dedup, beta.53 named `handlers` & top-level `settleOnFirstData`, `TS2345`/`TS2554` hook compat, F-14 `console.warn` & `definePage` import). Recorded verbatim in `plan-eval.md` and posted on PR #2720. |
| 2026-11-29 | Remediation | Baseline merge + 17/17 probes + RFC & provenance rewrite | Merged `origin/main` `05c97a7ae` (RFC 0013 S3 `#2709`); expanded probes to 17/17 PASS under explicit `--sanitize-ops --sanitize-resources` (`303ms`); type-checked Recipes 1 & 2 against real workspace public entrypoints (`deno check`, exit 0); remediated all 7 blockers + polish items across RFC and provenance artifacts. |

## Gate Results

| Gate | Command | Result | Notes |
| --- | --- | --- | --- |
| Standalone probe suite (strict sanitizers) | `deno test --no-lock --no-config --sanitize-ops --sanitize-resources -A .llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/probes/v2-tanstack-query-ssr-probes.ts` | **PASS** | **17 passed, 0 failed (303ms)**, zero op/resource leaks |
| Recipe public-entrypoint type check | `deno check --unstable-kv --config deno.json /tmp/check-rfc-recipes.tsx` | **PASS** | Exit 0 against real `@netscript/fresh/{builders,route,query}` & `@netscript/sdk/query-client` |
| Overloaded hook 10-case type check | `deno check --no-lock /tmp/test-hook-compat.ts` | **PASS** | Exit 0 across 0–3 explicit type args, DataTag v2, real SDK types, inline tuple `queryKey`, & zero-arg `options.queryFn()` |
| Workspace hygiene check | `git diff --exit-code origin/main..HEAD -- packages/ plugins/ deno.json deno.lock` | **PASS** | Exit 0 (zero workspace edits) |

## Handoff Notes

- Launching independent separate-session Round 2 DESIGN-EVAL (new `delegate_task` on Codex `gpt-6.2-sol` `xhigh`) against updated commit on PR #2720.
