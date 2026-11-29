# Worklog: RFC — TanStack Query v2 SSR Hydration and Streamed Queries (#2713)

## Run Metadata

| Field | Value |
| --- | --- |
| Run ID | `plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc` |
| Branch | `docs/rfc-orpc-v2-tanstack-query-ssr` |
| Issue | `https://github.com/rickylabs/netscript/issues/2713` |
| PR | `https://github.com/rickylabs/netscript/pull/2720` (Draft, `Refs #2713`) |
| Baseline | `f9617dd7ae5262bf877618db98cf107e13e90e4a` (`origin/main`, 2026-11-29; includes RFC 0013 S3 `#2709` & RFC 0011 S2 `#2721`) |
| Archetypes described | Archetype 2 (`@netscript/sdk`), Archetype 4 (`@netscript/fresh`), Archetype 6 (`@netscript/cli`) |
| Scope overlays | `SCOPE-docs.md`, `SCOPE-frontend.md` |

## Owner Model Authorization (Verbatim)

> Owner explicitly authorized running this RFC & follow-up lane on **Neon** (`providerInstanceId: "antigravity"`, `model: "gemini-4-neon"`, `options: { "thought_level": "xhigh" }`) via T3 `t3_thread_launch`. Record this verbatim in `.llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/worklog.md`. Keep evaluator independence mandatory (separate-session evaluation on Codex `gpt-6.2-sol` `xhigh` or Claude `claude-fable-5-2` `xhigh`).

## Owner Roadmap Constraint

- `0.1.0` does NOT land until **BOTH** oRPC v2 GA **AND** Prisma ORM 8 stable + DB overhaul (`#313`) land.
- Phase A (`0.0.11`, S1–S2) ships on `@orpc/*@^1.16.6`; Phase B (S3–S5) prototypes on `chore/orpc-v2-shadow` once **S1 + S2** and the shadow branch exist, and merges to `main` for `0.1.0` only after both GA gates clear.

## Design

### Public Surface (Strict F-5 PASS — +0 Growth on All Existing Barrels; This RFC PR Adds Docs/Provenance Only)

- `@netscript/fresh/server`: **20 → 20 (+0)**.
- `@netscript/fresh/query`: **50 → 50 (+0)**:
  - S2 (`0.0.11`, +0 top-level exports): inline 4-field context dual-overloaded `useIslandQuery`/`useIslandSuspenseQuery`/`useQuery`/`useSuspenseQuery` (0-break on `options.queryFn()` and 0–3 explicit type args; 0 `private-type-ref`), `TPageParam` fix on `useInfiniteQuery`/`useSuspenseInfiniteQuery`, unconditional-hook `<QueryIsland>` & split render/effect `<HydrationBoundary>` with per-`(client, source)` mutation dedup, S2 outbound SSR sanitization in `dehydrateQueryClient` (scrubbing retained failure fields, omitting `meta`, rejecting `{ includeMutations: true }` on `SsrQueryClient` with `TypeError`), `<QueryHydrationScript>` `<`/`>`/`\u2028`/`\u2029` escaping, fail-closed SSR `throw` on `getIslandQueryClient()` (zero F-14 `console.*`).
  - S4 (`0.1.0`, +0 top-level exports): `DehydratedState.codec`, pre-flight atomic `prepareDehydratedState` with `activeHandlerKeys` validation rejecting missing/disabled named handlers, unify `IslandQueryOptions.queryFn` onto inline 4-field context.
- **New subpath `@netscript/fresh/query/ssr`** (`packages/fresh/src/application/query-ssr/mod.ts`, **5 exports in S2 → 7 exports in S4 ≤ 20**, standalone `deno doc --lint` = **0 diagnostics**):
  - S2 (`0.0.11`, 5 exports): `createSsrQueryClient`, `withSsrQueryClient`, `SsrQueryClient`, `SsrQueryClientOptions`, `DehydrateQueryClientOptions`.
  - S4 (`0.1.0`, +2 exports → 7): `DehydratedStateCodec`, `HydrateFromDehydratedOptions` (plus `serializer` option on `SsrQueryClientOptions` & `DehydrateQueryClientOptions`).
- `@netscript/sdk/query-client`: **39 → 39 (+0)**:
  - S1 (`0.0.11`, +0 top-level exports): v2 `streamedKey`/`streamedOptions`/`liveKey`/`liveOptions`/`fnOptions` aliases on `ServiceProcedureQueryUtils`, `refetchOnMount`/`structuralSharing` on `ServiceProcedureQueryResult`, `retry?: number | boolean` on `NetScriptQueryClientOptions`, `#1245` `clientKey` `props !== undefined`.
  - S3 (`0.1.0`, +0 top-level exports): `CreateServiceQueryUtilsOptions.{prefix, ssrStreaming, serializer}`, `DefineServiceConfig.{queryPrefix, querySerializer, ssrStreaming}`, top-level `settleOnFirstData`, `NetScriptQueryClientOptions.hydration`, inline serialized `ServiceOperationKey` payload.
- **New subpath `@netscript/sdk/query-client/hydration`** (`packages/sdk/src/query-client/hydration.ts`, **6 exports in S3 ≤ 20**, standalone `deno doc --lint` = **0 diagnostics**):
  - S3 (`0.1.0`, 6 exports): `defineQueryDataSerializerHandler`, `getQueryClientHydrationConfig`, `QueryClientHydrationConfig`, `QueryDataSerializerHandler` (`serialize(value: never): unknown`, zero `any`), `QueryDataSerializerOptions`, `SsrStreamingMode`.

### Domain Vocabulary & Ports

- `DehydratedStateCodec` (`'orpc-rpc-json-v2'`, `@netscript/fresh/query/ssr`) — explicit envelope discriminator for pre-flight atomic active-handler decoding.
- `SsrQueryClient` (`@netscript/fresh/query/ssr`) — request-scoped `QueryClient` (`gcTime: Infinity`, full TanStack `5.108.4` execution-surface guards, `readonly signal`, reentrant `dispose()`, `[Symbol.asyncDispose]()`).
- `SsrStreamingMode` (`'auto' | 'server' | 'client' | false`, `@netscript/sdk/query-client/hydration`) — overrides Deno's hardcoded `environmentManager.isServer() === true`.
- `QueryDataSerializerHandler` / `defineQueryDataSerializerHandler` / `QueryDataSerializerOptions` (`@netscript/sdk/query-client/hydration`) — compilable package-owned 1:1 mirror of beta.53 named `RPCJsonSerializerOptions.handlers` & `omitUndefinedProperties`.
- `getQueryClientHydrationConfig` (`@netscript/sdk/query-client/hydration`) — published read-only boundary allowing `@netscript/fresh` to read SDK hydration config cleanly.

### Commit Slices

**This RFC PR (`docs/rfc-orpc-v2-tanstack-query-ssr`, PR #2720):**

| # | Slice | Gate | Files |
| --- | --- | --- | --- |
| 1 | RFC 0000 draft + empirical probes + harness provenance (`d4f438420`) | 13/13 probes + Round 1 DESIGN-EVAL (`CHANGES_REQUESTED`) | `rfcs/0000-orpc-v2-tanstack-query-ssr.md`, `.llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/**` |
| 2 | Round 1 remediation (`83e1875ec`, `origin/main` `05c97a7ae` merge + 17/17 probes) | 17/17 probes + Round 2 DESIGN-EVAL (`CHANGES_REQUESTED`, 6 remaining blockers; Blocker 6 resolved) | `rfcs/0000-orpc-v2-tanstack-query-ssr.md`, `.llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/**` |
| 3 | Round 2 remediation (`3c5c3df4e`, F-5 subpaths + activeHandlerKeys + Recipe 4 + GA drift runner) | `run-ga-drift.ts --orpc-version 2.0.0-beta.53` 17/17 PASS + Round 3 DESIGN-EVAL (`CHANGES_REQUESTED`, 4 surgical items + runner cleanup) | `rfcs/0000-orpc-v2-tanstack-query-ssr.md`, `.llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/**` |
| 4 | Round 3 remediation + `f9617dd7a` merge (`7da433ddb`) | `run-ga-drift.ts` 17/17 PASS + Round 4 DESIGN-EVAL (`CHANGES_REQUESTED`, 4 surgical items; JSR surface scan PASS) | `rfcs/0000-orpc-v2-tanstack-query-ssr.md`, `.llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/**` |
| 5 | Round 4 remediation (type-safe `TQueryKey`+`TClient` `SsrQueryClient` + explicit delegation adapter, unified canonical mutation-fingerprint dedup across newly deserialized direct-state clones, aligned §4.2 inline options + executable `probes/check-doc-lint-identities.ts`, internal SDK hydration registry + S2/S3 CLI closure/carrier/scaffold gates) | `run-ga-drift.ts` 17/17 PASS + `check-doc-lint-identities.ts` positive/negative controls + literal §3.1/§4.2 standalone doc-lint & negative `@ts-expect-error` controls + Round 5 DESIGN-EVAL | `rfcs/0000-orpc-v2-tanstack-query-ssr.md`, `.llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/**` |

**Planned Post-Acceptance Implementation Slices (filed as `Part of #2713` upon RFC acceptance):**

| Slice | Phase / Target | Prerequisites | Proving Gate |
| --- | --- | --- | --- |
| **S1** | Phase A (`0.0.11`, v1 `^1.16.6`) | RFC acceptance | Scoped SDK check/test/lint/fmt, `service-query-utils-v1-aliases_test.ts` (pure v1; deleted in S3), `query-client-browser-import_test.ts`, `define-services-browser-import_test.ts`, `service-query-utils-v1_type.ts` (deleted in S3), per-entrypoint & combined `run-deno-doc-lint.ts --root packages/sdk` (`0` new diagnostic identities), `quality:scan`, `arch:check`, `publish:dry-run` |
| **S2** | Phase A (`0.0.11`, v1 `^1.16.6`) | S1 | Scoped Fresh check/test/lint/fmt, `query-ssr-lifecycle_test.tsx`, `query-hydration-boundary_browser.ts` (`A→B→A` revisit + `clientA→clientB` switch), `query-hydration-age_browser.ts`, `query-browser-import_test.ts`, `query-hooks-compat_type.tsx`, `ssr-query-recipes_type.tsx` (Recipes 1–2), standalone `deno doc --lint ./src/application/query-ssr/mod.ts` (`0`), per-entrypoint & combined `run-deno-doc-lint.ts --root packages/fresh` (`0` new diagnostic identities), `quality:scan`, `arch:check`, `publish:dry-run` |
| **S3** | Phase B (`chore/orpc-v2-shadow` → `0.1.0`) | Shadow: **S1 + S2** + `chore/orpc-v2-shadow`; `main`: oRPC v2 GA + Prisma 8 (`#313`) | `probes/run-ga-drift.ts --orpc-version <target>`, deletes S1 v1 alias fixtures, scoped SDK gates, `service-query-utils-v2_test.ts`, `query-serializer-consumer_type.ts` (Recipe 4), `query-client-browser-import_test.ts` (`/hydration`), standalone `deno doc --lint ./src/query-client/hydration.ts` (`0`), per-entrypoint & combined `run-deno-doc-lint.ts --root packages/sdk` (`0` new diagnostic identities), `publish:dry-run` |
| **S4** | Phase B (`chore/orpc-v2-shadow` → `0.1.0`) | Shadow: S2 + S3; `main`: oRPC v2 GA + Prisma 8 (`#313`) | `probes/run-ga-drift.ts --orpc-version <target>`, scoped Fresh gates, `query-hydration-codec_test.tsx`, `query-hydration-boundary_browser.ts`, `query-browser-import_test.ts`, extended `ssr-query-recipes_type.tsx` (Recipes 2–4), standalone `deno doc --lint ./src/application/query-ssr/mod.ts` (`0`), per-entrypoint & combined `run-deno-doc-lint.ts --root packages/fresh` (`0` new diagnostic identities), `publish:dry-run` |
| **S5** | Phase B (`chore/orpc-v2-shadow` → `0.1.0`) | Shadow: S4 + RFC 0011 (`#451`) + RFC 0012 (`#2671`) + RFC 0010 (`#922` `@netscript/fresh/plugins`); `main`: oRPC v2 GA + Prisma 8 (`#313`) | `probes/run-ga-drift.ts --orpc-version <target>`, `query-ssr-in-process_test.tsx`, `query-ssr-redaction_test.tsx` (raw inputs + `PrincipalPort` across all 3 channels), CLI `initialData`-only resource slice (`embedded.generated.ts` + `render-resource-slice_test.ts` + golden tests), per-entrypoint & combined `run-deno-doc-lint.ts` (`0` new diagnostic identities), `deno task e2e:cli run scaffold.runtime --cleanup --format pretty` |

## Progress Log

| Time (UTC) | Slice | Step | Notes |
| --- | --- | --- | --- |
| 2026-11-29 | Bootstrap | Fast-forward & baseline audit | Fast-forwarded branch to `origin/main` `80c45587c`; audited `@netscript/fresh`, `@netscript/sdk`, `@orpc/*@2.0.0-beta.53`, `@tanstack/*@5.108.4`, `@fresh/core@2.3.3`. |
| 2026-11-29 | Research & Draft | Initial probes + RFC draft + PR #2720 | 13/13 probes passed; committed `d4f438420`; opened Draft PR #2720 (`Refs #2713`) with labels & `[PHASE: PLAN]`. |
| 2026-11-29 | Eval Round 1 | Independent Codex `gpt-6.2-sol` (`xhigh`) DESIGN-EVAL | Returned `CHANGES_REQUESTED` (7 blockers). Recorded verbatim in `plan-eval.md` and posted on PR #2720. |
| 2026-11-29 | Round 1 Remediation | Baseline merge + 17/17 probes + RFC & provenance rewrite (`83e1875ec`) | Merged `origin/main` `05c97a7ae` (RFC 0013 S3 `#2709`); expanded probes to 17/17 PASS under explicit `--sanitize-ops --sanitize-resources`; remediated Round 1 blockers. |
| 2026-11-29 | Eval Round 2 | Independent Codex `gpt-6.2-sol` (`xhigh`) DESIGN-EVAL | Returned `CHANGES_REQUESTED` (Blocker 6 resolved; 6 remaining blockers). Recorded in `plan-eval.md` and posted on PR #2720. |
| 2026-11-29 | Round 2 Remediation | All 6 blockers + polish fixed (`3c5c3df4e`) | Added `probes/orpc-v2-import-map.json` + `probes/run-ga-drift.ts`, `activeHandlerKeys` preflight, Recipe 4 `defineQueryDataSerializerHandler`, dedicated F-5 subpaths (`@netscript/fresh/query/ssr`, `@netscript/sdk/query-client/hydration`), S2 outbound SSR sanitization. |
| 2026-11-29 | Eval Round 3 | Independent Codex `gpt-6.2-sol` (`xhigh`) DESIGN-EVAL | Returned `CHANGES_REQUESTED` (4 surgical items + `run-ga-drift.ts` exit-before-finally cleanup; confirmed PASS on P1c, Recipe 4, inline hook overloads, S2/S5 security, F-5/F-16 counts, GA drift version mapping). Recorded in `plan-eval.md` and posted on PR #2720. |
| 2026-11-29 | Round 3 Remediation | All 4 items + runner fix empirically verified | Added microtask-invocation abort re-check + queued-query race control & honest client-observable vs detached HTTP `asyncFinally: true` control in P5c; added bounded LRU/FIFO `WeakMap<QueryClient, Set<string>>` (`cap 64`) surviving `A → B → A` revisit + `clientA → clientB` switch in P5d; replaced `SsrQueryClient extends QueryClient` with package-owned structural `SsrQueryClient` & inline structural option/client shapes verified at **0 standalone `deno doc --lint` diagnostics** and exit 0 against real `@orpc/tanstack-query@2.0.0-beta.53`; added per-entrypoint diagnostic-identity F-7 diff gate; aligned Recipe 2 S2 vs S4 payload boundaries, named `ssr-query-recipes_type.tsx`, and scheduled S3 deletion of S1 v1 alias fixtures; fixed `run-ga-drift.ts` to call `Deno.exit()` after `finally` cleanup. |

| 2026-11-29 | Eval Round 4 | Independent Codex `gpt-6.2-sol` (`xhigh`) DESIGN-EVAL | Returned `CHANGES_REQUESTED` (4 surgical items; Research, Deferred Scope, **JSR surface scan**, drift runner cleanup, P5c lifecycle, Recipe 2 & fixtures all PASS). Recorded in `plan-eval.md` and posted on PR #2720. |
| 2026-11-29 | Round 4 Remediation | All 4 items empirically fixed & verified | Replaced `queryKey: never`/`client: never` on `SsrQueryClient` with generic `TQueryKey extends readonly unknown[]` + structurally bounded `TClient` (rejects 5 bogus callback types, compiles real beta.53 & explicit delegation adapter, 0 standalone doc-lint diagnostics); unified canonical mutation-fingerprint dedup across newly deserialized direct-state clones (`A1→B→A2`) & script-tag revisits within bounded 64-entry LRU/FIFO window; aligned §4.2 inline options snippet & added executable `probes/check-doc-lint-identities.ts` (positive & negative controls verified on `packages/sdk`); named `packages/sdk/src/internal/query-client-hydration-registry.ts` + `packages/fresh/src/application/query-ssr/_internal.ts` and added CLI closure/carrier/MCP/scaffold gates to S2 & S3. |

## Gate Results

| Gate | Command | Result | Notes |
| --- | --- | --- | --- |
| Version-selectable GA drift probe suite (strict sanitizers) | `deno run --allow-read --allow-write --allow-run .llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/probes/run-ga-drift.ts --orpc-version 2.0.0-beta.53` | **PASS** | **17 passed, 0 failed (`318ms`)**, zero op/resource leaks, zero leftover temp maps |
| Executable F-7 doc-lint identity checker (positive + negative controls) | `deno run --allow-read --allow-write --allow-run .llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/probes/check-doc-lint-identities.ts --root packages/sdk ...` | **PASS** | Positive self-diff + `--standalone-zero ./src/client/mod.ts` exited `0`; shrunk-baseline negative control exited `1` identifying exact `[private-type-ref]` regression |
| Literal §3.1, §4.1, §4.2 standalone `deno doc --lint` + type-soundness controls | Standalone `deno doc --lint` + `deno check --no-lock` on literal excerpts + explicit delegation adapter + 5 `@ts-expect-error` negative callbacks | **PASS** | **0 diagnostics** across all standalone doc-lint runs; exit `0` across all 6 positive & 5 negative callback checks |
| Workspace hygiene check | `git diff --exit-code origin/main...HEAD -- packages/ plugins/ deno.json deno.lock` | **PASS** | Exit 0 (zero workspace edits) |

## Handoff Notes

- Launching independent separate-session Round 5 DESIGN-EVAL (brand-new `delegate_task` on Codex `gpt-6.2-sol` `xhigh`) against updated commit on PR #2720.
