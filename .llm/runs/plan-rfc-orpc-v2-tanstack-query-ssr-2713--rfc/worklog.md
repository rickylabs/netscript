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
- **New subpath `@netscript/fresh/query/ssr`** (`packages/fresh/src/application/query-ssr/mod.ts` pure re-export manifest per `05-folder-structure.md:14`, backed by `ssr-query-client.ts`, `_internal.ts`, and S4 `hydration-codec.ts`; **6 exports in S2 → 8 exports in S4 ≤ 20**, standalone `deno doc --lint` = **0 diagnostics**, `publish --dry-run` = **0 slow-type errors**):
  - S2 (`0.0.11`, 6 exports): `SsrQueryFnClient`, `SsrQueryClient`, `SsrQueryClientOptions`, `DehydrateQueryClientOptions`, `createSsrQueryClient`, `withSsrQueryClient`.
  - S4 (`0.1.0`, +2 exports → 8): `DehydratedStateCodec`, `HydrateFromDehydratedOptions` (plus `serializer` option on `SsrQueryClientOptions` & `DehydrateQueryClientOptions`).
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
| 5 | Round 4 remediation (`ca0b9497f`) | `run-ga-drift.ts` 17/17 PASS + `check-doc-lint-identities.ts` positive/negative controls + Round 5 DESIGN-EVAL (`CHANGES_REQUESTED`, 3 surgical items) | `rfcs/0000-orpc-v2-tanstack-query-ssr.md`, `.llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/**` |
| 6 | Round 5 remediation (`Pick<SsrQueryFnClient, ...>` cast-free adapter + `probes/ssr-query-client-contract-check.ts`, type-tagged canonical mutation fingerprint wired into `PrototypeBoundary` component `useEffect`, complete S2/S3 committed-carrier gates + `ssr-query-client.ts`/`hydration-codec.ts` pure-manifest `mod.ts` + S5 existing `05-live-stream.md` & exact golden tests + reconciled `worklog.md`/`research.md`) | `run-ga-drift.ts` (`ssr-query-client-contract-check.ts` + 17/17 PASS) + `check-doc-lint-identities.ts` + literal §3.1/§4.1/§4.2 standalone doc-lint & `publish --dry-run` + Round 6 DESIGN-EVAL | `rfcs/0000-orpc-v2-tanstack-query-ssr.md`, `.llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/**` |

**Planned Post-Acceptance Implementation Slices (filed as `Part of #2713` upon RFC acceptance):**

| Slice | Phase / Target | Prerequisites | Proving Gate |
| --- | --- | --- | --- |
| **S1** | Phase A (`0.0.11`, v1 `^1.16.6`) | RFC acceptance | Scoped SDK check/test/lint/fmt, `service-query-utils-v1-aliases_test.ts` (pure v1; deleted in S3), `query-client-browser-import_test.ts`, `define-services-browser-import_test.ts`, `service-query-utils-v1_type.ts` (deleted in S3), `probes/check-doc-lint-identities.ts --root packages/sdk --baseline <base>` (`0` new diagnostic identities), `quality:scan`, `arch:check`, `publish:dry-run` |
| **S2** | Phase A (`0.0.11`, v1 `^1.16.6`) | S1 | Scoped Fresh check/test/lint/fmt, `query-ssr-lifecycle_test.tsx`, `query-hydration-boundary_browser.ts` (component-effect reordered keys, Fresh `jsonify` `1n` vs `"1n"`, non-plain types, `A1→B→A2` clones, script revisits, cross-channel & `clientA→clientB` switches, 64-entry LRU boundary), `query-hydration-age_browser.ts`, `query-browser-import_test.ts`, `query-hooks-compat_type.tsx`, `ssr-query-recipes_type.tsx` (Recipes 1–2 + adapter + all 6 negative callback controls), `probes/check-doc-lint-identities.ts --root packages/fresh --baseline <base> --standalone-zero ./src/application/query-ssr/mod.ts`, CLI closure & all 4 committed-carrier checks (`netscript-web-runtime-closure_test.ts`, `dependency-closure-verifier_test.ts`, `deno-agent-docs-generator_test.ts`, `embedded-export-surface-corpus_test.ts`, `check:agent-docs-prose`, `check:mcp-export-corpus`, `check:assets-barrel`, `check:publish-assets`, `quality:cli`), `e2e:cli run scaffold.runtime --cleanup --format pretty`, `quality:scan`, `arch:check`, `publish:dry-run` |
| **S3** | Phase B (`chore/orpc-v2-shadow` → `0.1.0`) | Shadow: **S1 + S2** + `chore/orpc-v2-shadow`; `main`: oRPC v2 GA + Prisma 8 (`#313`) | `probes/run-ga-drift.ts --orpc-version <target>`, deletes S1 v1 alias fixtures, scoped SDK gates, `service-query-utils-v2_test.ts`, `query-serializer-consumer_type.ts` (Recipe 4), `query-client-browser-import_test.ts` (`/hydration`), `probes/check-doc-lint-identities.ts --root packages/sdk --baseline <base> --standalone-zero ./src/query-client/hydration.ts`, CLI closure & all 4 committed-carrier checks (`netscript-web-runtime-closure_test.ts`, `dependency-closure-verifier_test.ts`, `deno-agent-docs-generator_test.ts`, `embedded-export-surface-corpus_test.ts`, `check:agent-docs-prose`, `check:mcp-export-corpus`, `check:assets-barrel`, `check:publish-assets`, `quality:cli`), `e2e:cli run scaffold.runtime --cleanup --format pretty`, `quality:scan`, `arch:check`, `publish:dry-run` |
| **S4** | Phase B (`chore/orpc-v2-shadow` → `0.1.0`) | Shadow: S2 + S3; `main`: oRPC v2 GA + Prisma 8 (`#313`) | `probes/run-ga-drift.ts --orpc-version <target>`, scoped Fresh gates, `query-hydration-codec_test.tsx`, `query-hydration-boundary_browser.ts`, `query-browser-import_test.ts`, extended `ssr-query-recipes_type.tsx` (Recipes 2–4 + adapter + all 4 beta.53 builders & 6 negative controls), `probes/check-doc-lint-identities.ts --root packages/fresh --baseline <base> --standalone-zero ./src/application/query-ssr/mod.ts`, `quality:scan`, `arch:check`, `publish:dry-run` |
| **S5** | Phase B (`chore/orpc-v2-shadow` → `0.1.0`) | Shadow: S4 + RFC 0011 (`#451`) + RFC 0012 (`#2671`) + RFC 0010 (`#922` `@netscript/fresh/plugins`); `main`: oRPC v2 GA + Prisma 8 (`#313`) | `probes/run-ga-drift.ts --orpc-version <target>`, `query-ssr-in-process_test.tsx`, `query-ssr-redaction_test.tsx` (raw inputs + `PrincipalPort` across all 3 channels), CLI `initialData`-only resource slice (`embedded.generated.ts`, `render-resource-slice_test.ts`, `generate-resource_test.ts`, `generate-resource-command_test.ts`, `resource-slice-gates_test.ts`, `check:assets-barrel`, `quality:cli`), `probes/check-doc-lint-identities.ts --root packages/{fresh,sdk,cli} --baseline <base>`, `deno task e2e:cli run scaffold.runtime --cleanup --format pretty` |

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

| 2026-11-29 | Eval Round 5 | Independent Codex `gpt-6.2-sol` (`xhigh`) DESIGN-EVAL | Returned `CHANGES_REQUESTED` (3 surgical items; GA drift, executable F-7 cross-checkout identity checker, literal §3.1/§4.1/§4.2 standalone doc-lint & assignability, Research, Deferred Scope, JSR surface scan, and git hygiene all PASS). Recorded verbatim in `plan-eval.md` and posted on PR #2720. |
| 2026-11-29 | Round 5 Remediation | All 3 items empirically fixed & verified | Replaced generic `TClient` on `SsrQueryClient` with `export type SsrQueryFnClient = QueryClient` + `Pick<SsrQueryFnClient, ...>` (0 standalone `deno doc --lint` diagnostics, 0 `publish --dry-run` slow-type errors, cast-free `.bind(qc)` & arrow forwarding) and checked in `probes/ssr-query-client-contract-check.ts` (run inside `probes/run-ga-drift.ts`, verifying adapter + all 4 beta.53 builders + all 6 `@ts-expect-error` negative controls including `QueryClient & { nonexistentCapability(): number }`); upgraded P5d to type-tagged canonical mutation-snapshot serialization wired directly into `PrototypeBoundary`'s real Preact `useEffect` (verifying reordered keys, Fresh `jsonify` `1n` vs `"1n"`, 11 non-plain types, `A1→B→A2`, script revisit, cross-channel & client switches, 64-entry LRU refresh/eviction, cycle/DAG guard); added `check:publish-assets`, `check:agent-docs-prose`, and `quality:cli` to S2/S3, named `query-ssr/{mod.ts,ssr-query-client.ts,_internal.ts}` + S4 `hydration-codec.ts` keeping `mod.ts` a pure re-export manifest, reclassified existing `05-live-stream.md` as Modify in S5 with exact CLI golden test paths, and reconciled `worklog.md`/`research.md` onto `probes/check-doc-lint-identities.ts`. |

## Gate Results

| Gate | Command | Result | Notes |
| --- | --- | --- | --- |
| Version-selectable GA drift runner (compile fixture + strict-sanitizer probes) | `deno run --allow-read --allow-write --allow-run .llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/probes/run-ga-drift.ts --orpc-version 2.0.0-beta.53` | **PASS** | `probes/ssr-query-client-contract-check.ts` (`deno check` exit `0`) + **17 passed, 0 failed (`331ms`)**, zero op/resource leaks, zero leftover temp maps |
| Executable F-7 doc-lint identity checker (positive + negative controls) | `deno run --allow-read --allow-write --allow-run .llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/probes/check-doc-lint-identities.ts --root packages/sdk ...` | **PASS** | Portable repo-relative paths; positive self-diff + `--standalone-zero ./src/client/mod.ts` exited `0`; shrunk-baseline negative control exited `1` identifying exact `[private-type-ref]` regression |
| Literal §3.1, §4.1, §4.2 Phase A/B standalone `deno doc --lint` + `publish --dry-run` | Standalone `deno doc --lint` + `deno publish --dry-run` (`isolatedDeclarations: true`) | **PASS** | **0 diagnostics** across all standalone doc-lint runs; `publish --dry-run` exit `0` (**0 slow-type errors**) |
| Workspace hygiene check | `git diff --exit-code origin/main...HEAD -- packages/ plugins/ deno.json deno.lock` | **PASS** | Exit 0 (zero workspace edits) |

## Handoff Notes

- Launching independent separate-session Round 6 DESIGN-EVAL (brand-new `delegate_task` on Codex `gpt-6.2-sol` `xhigh`) against updated commit on PR #2720.
