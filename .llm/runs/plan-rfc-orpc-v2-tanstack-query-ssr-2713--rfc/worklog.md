# Worklog: RFC — TanStack Query v2 SSR Hydration and Streamed Queries (#2713)

## Run Metadata

| Field | Value |
| --- | --- |
| Run ID | `plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc` |
| Branch | `docs/rfc-orpc-v2-tanstack-query-ssr` |
| Issue | `https://github.com/rickylabs/netscript/issues/2713` |
| PR | `https://github.com/rickylabs/netscript/pull/2720` (Draft, `Refs #2713`) |
| Baseline | `0b400469f` (`origin/main`, includes RFC 0013 S1–S3, RFC 0012 Stage 1a–1b, RFC 0011 S1–S2 `#2721`, SDK transport `#2723` & `#2724`, Accepted RFC 0017 Fresh 3, Accepted RFC 0019 Drizzle v1) |
| Primary Deliverable | `rfcs/0015-orpc-v2-tanstack-query-ssr.md` |
| Archetypes described | Archetype 2 (`@netscript/sdk`), Archetype 4 (`@netscript/fresh`), Archetype 6 (`@netscript/cli`) |
| Scope overlays | `SCOPE-docs.md`, `SCOPE-frontend.md` |

## Owner Model Authorization (Verbatim)

> Owner explicitly authorized running this RFC & follow-up lane on **Neon** (`providerInstanceId: "antigravity"`, `model: "gemini-4-neon"`, `options: { "thought_level": "xhigh" }`) via T3 `t3_thread_launch`. Record this verbatim in `.llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/worklog.md`. Keep evaluator independence mandatory (separate-session evaluation on Codex `gpt-6.2-sol` `xhigh` or Claude `claude-fable-5-2` `xhigh`).

## Historical Lane & Override Records (Pre-2026-12-04 Rounds 10–12)

- **Author Lane Change (2026-11-29):** During pre-rewrite Round 10 remediation, the Neon session stopped on quota and **Claude Opus 5.5** (`claude-opus-5-5`) completed Rounds 10–11 fixture remediation (subsequently reviewed and passed by Gemini 4 Hydrogen in Round 12 `790bf3ac0`).
- **Owner Evaluator-Route Override (2026-11-29, Round 11, Verbatim):** `Use neon over openrouter` (`openrouter/google/gemini-4-neon`, `xhigh`).
- **Owner Evaluator-Route Instruction (2026-11-29, Round 12, Verbatim):** `For the next oneb(if any) use Hydrogen` (`openrouter/google/gemini-4-hydrogen`, `xhigh`).

## Owner Roadmap Constraint & 2026-12-04 Ratified Decisions (`Q1=A`, `Q2=A`, `Q3=A`)

- **Owner Decisions (`2026-12-04`):** `Q1 = Option A`, `Q2 = Option A`, `Q3 = Option A`:
  - `Q1=A`: Collapse the prior Phase A (`0.0.11`) / Phase B (`0.1.0`) split into one clean zero-compatibility **`0.1.0`** overhaul built simultaneously on **oRPC v2 GA + Drizzle v1 (`RFC 0019`) + Fresh 3 (`RFC 0017`)**. Zero legacy `json-v1` / `'plain'` fallback, zero `path`/`queryPath`/`experimental_*`/`queryFnOptions`/`refetchMode: 'replace'` aliases, zero zero-arg `IslandQueryOptions.queryFn` compat shim (`#1245`'s two small SSR throw / `clientKey` guards remain cherry-pickable standalone if ever needed earlier on `0.0.11`).
  - `Q2=A`: Keep `withSsrQueryClient` composed explicitly inside `definePage().withResource(...)` with zero `.withSsrQueryClient()` builder sugar on `@netscript/fresh/builders`, synchronized cleanly with Fresh 3 (`@netscript/fresh-runtime`, Vite 8 + Nitro v3 + Preact 11 + vendored `devalue` + `AsyncLocalStorage<ServerRenderContext>`).
  - `Q3=A`: Map `ssrStreaming` onto real `@orpc/tanstack-query@2.0.0-beta.54` `StreamQuerySSRUtilsPlugin({ isServer })` (where server mode sets `settleOnFirstData: true` for `streamedOptions` connect-only `[]` while keeping `liveOptions` waiting for chunk #1; callers never pass `settleOnFirstData: true` on browser queries), and fold Drizzle v1 (`RFC 0019` §4a–4b & W4) Redis-generation + `singleflight.forget` + `pgView`/`pgMaterializedView` + `CacheQuery.invalidate` / `invalidateServerQueryCache` invalidation directly into RFC 0015.
- All 4 single-phase `0.1.0` slices (**S1** 23f, **S2** 18f, **S3** 21f, **S4** 13f) land on `chore/orpc-v2-shadow` / preview integration branches gated together on **oRPC v2 GA + Drizzle v1 (`RFC 0019`) + Fresh 3 (`RFC 0017`)**.

## Reviewer Route Fallback & Independence Record (2026-12-04)

- **Planned reviewer quota block:** First-pass architectural review for RFC 0015 (`517d21719`) was dispatched to `codex` / `gpt-6.2-astra` (`reasoningEffort: xhigh`), which failed immediately with `You've hit your usage limit. Visit https://chatgpt.com/settings/usage ... try again at Dec 10th, 2026 8:27 AM.`
- **Fallback per owner subscription hierarchy:** Replaced with `claudeAgent` / `claude-fable-5-2` (`effort: xhigh`), which audited `517d21719` (`FAIL_PLAN`: 5 text/fixture coherence items, zero architectural defects).
- **Independence reading:** Prior pre-rewrite Rounds 10–11 fixture edits authored by Claude Opus 5.5 were already independently reviewed and passed by Gemini 4 Hydrogen in Round 12 (`790bf3ac0`); the 2026-12-04 `0.1.0` RFC rewrite & probe update were authored by Antigravity Gemini 4 Neon (`gemini-4-neon`), so Anthropic `claude-fable-5-2` is opposite-family with respect to the 2026-12-04 rewrite, and follow-up confirmation of the Fable 5.2 text/fixture fixes runs on `antigravity` / `gemini-4-hydrogen` (`thought_level: xhigh`, max 3 rounds) per owner review iteration rules.

---

## Design (Single-Phase `0.1.0`, `Q1=A`, `Q2=A`, `Q3=A` on Baseline `0b400469f`)

### Public Surface (`+0` Growth on ALL Existing Barrels; RFC PR Adds Docs/Provenance Only)

- `@netscript/sdk/query-client`: **39 → 39 (+0)** (`S1`, `0.1.0`): removes v1 aliases (`path`, `queryPath`, `experimental_*`, `queryFnOptions`, `refetchMode: 'replace'`); adds `CreateServiceQueryUtilsOptions.{prefix, ssrStreaming, serializer}`, `DefineServiceConfig.{queryPrefix, querySerializer, ssrStreaming}`, top-level `settleOnFirstData`, `NetScriptQueryClientOptions.{hydration, retry}`, `#1245` `clientKey` `props !== undefined`, and inline serialized `ServiceOperationKey` shape. Maps `ssrStreaming` onto `StreamQuerySSRUtilsPlugin({ isServer })` (`'auto'` → default `isServer`, `'server'` → `{ isServer: true }`, `'client'` → `{ isServer: false }`, `false` → omitted).
- **New subpath `@netscript/sdk/query-client/hydration`** (`packages/sdk/src/query-client/hydration.ts`, **`6 ≤ 20`** in `S1` `0.1.0`, `0` standalone `deno doc --lint` diagnostics):
  - `defineQueryDataSerializerHandler`, `getQueryClientHydrationConfig`, `QueryClientHydrationConfig`, `QueryDataSerializerHandler` (`serialize(value: never): unknown`, zero `any`), `QueryDataSerializerOptions`, `SsrStreamingMode`.
  - Backed by package-internal `packages/sdk/src/internal/query-client-hydration-registry.ts` (`sdk/internal/ 5 → 6 ≤ 12`).
- **New subpath `@netscript/fresh/query/ssr`** (`packages/fresh/src/application/query-ssr/mod.ts` pure re-export manifest per `05-folder-structure.md:14`, backed by `ssr-query-client.ts`, `query-guards.ts`, `mutation-guards.ts`, `hydration-codec.ts`, `_internal.ts`; **`8 ≤ 20`** exported together in `S2` `0.1.0`, complete 8-export fixture proved in `probes/publish-fixture/` with `0` `deno doc --lint` diagnostics and `0` slow-type errors):
  - `SsrQueryFnClient`, `SsrQueryClient`, `SsrQueryClientOptions`, `DehydrateQueryClientOptions`, `DehydratedStateCodec`, `HydrateFromDehydratedOptions`, `createSsrQueryClient`, `withSsrQueryClient`.
- `@netscript/fresh/server`: **20 → 20 (+0)**. `@netscript/fresh/builders`: **+0** (zero `.withSsrQueryClient()` sugar per `Q2=A`).
- `@netscript/fresh/query`: **50 → 50 (+0)** (`S3`, `0.1.0`): unified 4-field context `IslandQueryOptions.queryFn(ctx)` + dual-overloaded hooks (`+0` barrel exports), `TPageParam` fix on `useInfiniteQuery`/`useSuspenseInfiniteQuery`, unconditional-hook `<QueryIsland>` & split render/effect `<HydrationBoundary>` with type-tagged canonical mutation dedup (bounded `cap=64` LRU), pre-flight atomic `codec: 'orpc-rpc-json-v2'` `prepareDehydratedState` with `activeHandlerKeys` validation (zero fallback `'plain'`/`json-v1`), outbound SSR sanitization & `<QueryHydrationScript>` escaping, fail-closed `getIslandQueryClient()` SSR throw (`#1245`, using unexported `createEphemeralSsrQueryClient()` inside `query-client.ts` so `query/` stays `12/12`).

### Domain Vocabulary & Ports (`@orpc/tanstack-query@2.0.0-beta.54`)

- `DehydratedStateCodec` (`'orpc-rpc-json-v2'`, `@netscript/fresh/query/ssr`) — strict single-codec envelope discriminator.
- `SsrQueryClient` (`@netscript/fresh/query/ssr`) — request-scoped `QueryClient` (`gcTime: Infinity`, read-time Proxy `retry: false` / `retryDelay: 0`, full TanStack `5.108.4` execution/cache/handle guards, `readonly signal`, reentrant `dispose()`, `[Symbol.asyncDispose]()`).
- `SsrStreamingMode` (`'auto' | 'server' | 'client' | false`, `@netscript/sdk/query-client/hydration`) — drives `StreamQuerySSRUtilsPlugin({ isServer })`.
- `QueryDataSerializerHandler` / `defineQueryDataSerializerHandler` / `QueryDataSerializerOptions` (`@netscript/sdk/query-client/hydration`) — zero-`@orpc/*` mirror of `beta.54` `RPCJsonSerializerOptions`.
- `getQueryClientHydrationConfig` (`@netscript/sdk/query-client/hydration`) — read-only port for `@netscript/fresh/query/ssr`.

### Planned Post-Acceptance Implementation Slices (`Q1=A`, Single-Phase `0.1.0`)

| Slice | Target / Scope | Files | Prerequisites | Proving Gate Highlights |
| --- | --- | --- | --- | --- |
| **S1** | `@netscript/sdk` v2 query-utils, `/query-client/hydration`, Drizzle v1 W4 keys, `#1245` `clientKey` | **23** | `RFC 0013` Phase 1 shadow + `RFC 0015` acceptance | `run-ga-drift.ts`, scoped SDK + root `deno task check` (updates `client-contribution-cache-query_test.ts`, `service-query-utils-{contract,factory}_type.ts`), `#2723`/`#2724` tests, `packages/sdk/{README.md,CHANGELOG.md}` + `docs/site/reference/sdk/index.md`, `readme-doctest_test.ts`, `deno task docs:exports-drift`, `check-doc-lint-identities.ts --standalone-zero ./src/query-client/hydration.ts`, CLI closure + all 5 `.github/workflows/generated-carriers.yml` checks + `quality:cli`, `e2e:cli run scaffold.runtime --cleanup --format pretty`, `quality:scan`, `arch:check`, `publish:dry-run`. |
| **S2** | `@netscript/fresh/query/ssr` (8 exports, `mod.ts` pure re-export + `hydration-codec.ts` + full guards) | **18** | **S1** + **RFC 0017** | `run-ga-drift.ts`, scoped Fresh gates, `packages/fresh/CHANGELOG.md` **Create `(new)`** + `packages/fresh/README.md` + `docs/site/reference/fresh/index.md`, `deno task docs:exports-drift`, `check-doctrine.ts`, `check-doc-lint-identities.ts --standalone-zero ./src/application/query-ssr/mod.ts`, CLI closure + all 5 carrier checks + `quality:cli`, `e2e:cli run scaffold.runtime --cleanup --format pretty`, `quality:scan`, `arch:check`, `publish:dry-run`. |
| **S3** | `@netscript/fresh/query` canonical `orpc-rpc-json-v2` codec, `#1245` SSR throw, `<HydrationBoundary>`, unified `IslandQueryOptions`, docs | **21** | **S2** | `run-ga-drift.ts`, Fresh SSR + Fresh 3 browser & codec tests, `check-doc-lint-identities.ts`, carrier checks, `quality:scan`, `arch:check`, `publish:dry-run`. |
| **S4** | RFC 0011/0012 in-process SSR, RFC 0010 `#922` redaction, Drizzle v1 W4 invalidation, CLI double-payload removal, tutorials | **13** | **S3** + **RFC 0011/0012/0010/0019** | `run-ga-drift.ts`, `query-ssr-{in-process,redaction,drizzle-invalidation}_test.tsx`, 4 CLI resource-slice golden tests, `check:assets-barrel`, `quality:cli`, `check-doc-lint-identities.ts`, `quality:scan`, `arch:check`, `e2e:cli run scaffold.runtime --cleanup --format pretty`. |

---

## Superseded Pre-2026-12-04 History (Rounds 1–12 Under Two-Phase Draft `rfcs/0000-...`)

<details>
<summary>Archived Round 1–12 commit & eval history prior to `RFC 0015` numbering and the 2026-12-04 `Q1`/`Q2`/`Q3` single-phase `0.1.0` rewrite</summary>

| Round | Artifact / Eval | Summary |
| --- | --- | --- |
| R1–R10 (`d4f438420` → `36db7dabf`, `556f5080f`) | Codex `gpt-6.2-sol` (`xhigh`) | Iteratively proved `activeHandlerKeys` pre-flight validation, P5d canonical mutation dedup (`cap 64`), F-5 dedicated subpaths, 4-file `publish-fixture/`, full retained-handle/cache guards, pre-cancel `disposePromise`, Unicode/escape F-7 `check-doc-lint-identities.ts`, and SDK `#2723`/`#2724` parity. |
| R11 (runs 1–3, Opus 5.5 + OpenRouter Neon) | Codex content-filter interrupts → Gemini 4 Neon `xhigh` `CHANGES_REQUESTED` | Added last-observer revert arming (#44), closure-aware mutation callbacks + frozen cache `config` (#45), SSR query no-retry Policy Proxy (#46, #48), read-time `mutationFn` wrap (#49), observer semantics (#50), `CancelledError` translation (#51, #56), frozen options (#53), behavior `fetchFn` (#54), F-1 split (#55). |
| R12 (`790bf3ac0` + polish) | Gemini 4 Hydrogen via OpenRouter (`xhigh`) | **`PASS_PLAN`**, 0 blocking findings on pre-rewrite two-phase design. |

</details>

---

## Post-Rewrite & Fable 5.2 Remediation Log (2026-12-04)

| Time (UTC) | Step | Outcome | Notes |
| --- | --- | --- | --- |
| 2026-12-04 | Single-phase `0.1.0` rewrite (`517d21719`) | Rebased onto `origin/main` `0b400469f` | Assigned `rfc: 0015`; collapsed Phase A/B into `Q1=A`, `Q2=A`, `Q3=A` (`beta.54`, Drizzle v1 `RFC 0019`, Fresh 3 `RFC 0017`, NO `.withSsrQueryClient()`); updated probes (`16 passed \| 0 failed`). |
| 2026-12-04 | First-pass review (`claude-fable-5-2` `xhigh` fallback after `gpt-6.2-astra` quota limit) | **`FAIL_PLAN`** (5 text/fixture items, zero design flaws) | Flagged stale two-phase text in `worklog.md`/`research.md`, nonexistent `StreamQuerySSRUtilsPlugin` options in `plan.md`, stripped JSDoc on literal excerpts, 6-vs-8 export gap in `probes/publish-fixture/`, and missing S1/S2 files (`client-contribution-cache-query_test.ts`, `service-query-utils-{contract,factory}_type.ts`, `docs/site/reference/{sdk,fresh}/index.md`, `CHANGELOG.md` as new, `docs:exports-drift`, 5 carrier checks). |
| 2026-12-04 | Fable 5.2 Remediation | Fixed all 5 blocking + 7 non-blocking + route records | Added 8-export `publish-fixture/hydration-codec.ts` (`ssr-query-client.ts` 446 LOC ≤ 450); mapped real `StreamQuerySSRUtilsPlugin({ isServer })`; restored JSDoc on §2.1/§3.1/§4.1/§4.2 excerpts (0 doc-lint diagnostics each); expanded `S1` (23f) & `S2` (18f) + `docs:exports-drift` + 5 carriers; restored §3.1 closure contract & internal `createEphemeralSsrQueryClient()` note; fixed `jsr:@fresh/core` typo & `settleOnFirstData` browser warning; synced `plan.md`/`worklog.md`/`research.md`/`context-pack.md`/`drift.md`/`supervisor.md`. |

## Gate Results (Post-Remediation Run)

| Gate | Command | Result | Notes |
| --- | --- | --- | --- |
| Complete 6-stage GA drift runner (`beta.54`) | `deno run --allow-read --allow-write --allow-run .llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/probes/run-ga-drift.ts --orpc-version 2.0.0-beta.54` | **PASS** | Full 8-export `probes/publish-fixture/` (`doc --lint` 0, strict+isolatedDeclarations `check` 0, `publish --dry-run` 0 slow types) + `check-doc-lint-identities.ts --self-test` PASS + `ssr-query-client-contract-check.ts` exit `0` + **16 passed, 0 failed** (`--sanitize-ops --sanitize-resources`), zero peer warnings, zero leaks, zero leftover temp maps |
| Fixture symbol count & F-1 LOC check | `deno doc --json .../probes/publish-fixture/mod.ts` & `wc -l .../probes/publish-fixture/*.ts` | **PASS** | `8` exported symbols matching `@netscript/fresh/query/ssr`; max file `ssr-query-client.ts` = 446 LOC (≤ 450) |
| Standalone literal excerpt `deno doc --lint` | Extracted §2.1, §3.1, §4.1, §4.2 TS blocks → `deno doc --lint` | **PASS** | `0` diagnostics on each of §2.1, §3.1, §4.1, and §4.2 |
| Probe & fixture lint check | `deno lint --no-config .../probes/v2-tanstack-query-ssr-probes.ts .../probes/run-ga-drift.ts .../probes/publish-fixture/*.ts` | **PASS** | Exit `0` |
| Internal doc link check | `deno task docs:links` | **PASS** | Exit `0` (`docs=105 broken-links=0 broken-anchors=0 orphans=0`) |
| Workspace hygiene check | `git -c gc.auto=0 diff --exit-code origin/main...HEAD -- packages/ plugins/ deno.json deno.lock` | **PASS** | Exit `0` (zero workspace edits) |

## Handoff Notes

- Next: launch follow-up confirmation review Round 1 of max 3 on `antigravity` / `gemini-4-hydrogen` (`thought_level: xhigh`).
- Upon acceptance: file 4 single-phase `0.1.0` child slices `S1`–`S4` (`Part of #2713`: `23`, `18`, `21`, `13` files) gated on **oRPC v2 GA + Drizzle v1 (`RFC 0019`) + Fresh 3 (`RFC 0017`)**.
