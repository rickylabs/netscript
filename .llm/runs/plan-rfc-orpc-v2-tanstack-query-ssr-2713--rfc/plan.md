# Plan: RFC — TanStack Query v2 SSR Hydration and Streamed Queries (#2713)

## Run Metadata

| Field | Value |
| --- | --- |
| Run ID | `plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc` |
| Branch | `docs/rfc-orpc-v2-tanstack-query-ssr` |
| Baseline | `05c97a7ae639c435c2ec998cd4e223127aa32b34` (`origin/main`, includes RFC 0013 S3 `#2709`) |
| Phase | `plan` (RFC authoring + DESIGN-EVAL Round 2 after Round 1 remediation) |
| Target | `rfcs/0000-orpc-v2-tanstack-query-ssr.md` describing `@netscript/sdk` (Archetype 2), `@netscript/fresh` (Archetype 4), `@netscript/cli` (Archetype 6) |
| Archetype | Archetype 2 (`packages/sdk`), Archetype 4 (`packages/fresh`), Archetype 6 (`packages/cli`) |
| Scope overlays | `SCOPE-docs.md`, `SCOPE-frontend.md` |

## Archetype & Current Doctrine Verdict

- `@netscript/sdk` (`packages/sdk`) — **Archetype 2 (Integration)**, verdict **Keep** (`10-codebase-verdict-and-handoff.md:55`).
- `@netscript/fresh` (`packages/fresh`) — **Archetype 4 (Public DSL/Builder)**, verdict **Keep** (`10-codebase-verdict-and-handoff.md:39`).
- `@netscript/cli` (`packages/cli`) — **Archetype 6 (CLI/Tooling)**, verdict **Keep** (`10-codebase-verdict-and-handoff.md:33`).
- This RFC PR itself is strictly docs/provenance-only (`SCOPE-docs.md`; zero edits to `packages/`, `plugins/`, `deno.json`, or `deno.lock`).

## Axioms in Play

| Axiom | Why it matters |
| --- | --- |
| A1 | Public types first — zero-break `IslandQueryOptions` + `IslandQueryHookOptions` overloads in S2 (`0.0.11`), package-owned beta.53 named `QueryDataSerializerOptions`, distinct `ServiceOperationKeyPayload`, and `SsrQueryClient` contracts locked before code. |
| A2 | Simple over easy at published boundaries — pre-flight atomic `codec: 'orpc-rpc-json-v2'` decoding prevents partial cache mutation and silent mismatch corruption; `getIslandQueryClient()` fails closed (`throw`) on SSR in S2 (`0.0.11`, zero F-14 `console.*` debt). |
| A3 | 80% path stays one clean call (`initialData` + `initialDataUpdatedAt` for single-query pages including CLI resource slices; `withSsrQueryClient` + `<HydrationBoundary>` for multi-query / rich-type / streamed SSR). |
| A7 | Web Platform first — `AbortSignal.any`, `AbortController`, `setTimeout`/`clearTimeout`, `Symbol.asyncDispose`, and unconditional-hook Preact context instead of `node:async_hooks`. |
| A14 | Tests and gates preserve doctrine — F-1 file sizes, F-3 layering, explicit F-5 export disposition, F-6/F-7 JSR docs + `--isolatedDeclarations`, F-14 zero `console.*`, F-15 zero upstream re-exports, F-16 12/12 cardinality, direct browser-entry graph tests, and `--sanitize-ops --sanitize-resources` cleanliness. |

## Goal

Deliver an empirically grounded, DESIGN-EVAL-approved RFC (`rfcs/0000-orpc-v2-tanstack-query-ssr.md`) for GitHub issue `#2713` settling Fresh 2.3.3 serializer interop & atomic codec-tagged hydration, complete outbound SSR security sanitization, per-request SSR `QueryClient` lifecycle (`gcTime: Infinity`, abort/dispose & cooperative cleanup), unconditional-hook `<QueryIsland>`/`<HydrationBoundary>` context & mutation dedup, fail-closed `getIslandQueryClient()` SSR guard (`#1245`), beta.53 SDK option/serializer/key contracts, zero-break overloaded island hooks, RFC 0010/0011/0012/0013 + `#2618` alignment, and a bounded 5-slice implementation & gate plan.

## Scope

- `.llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/{supervisor.md,research.md,plan.md,worklog.md,drift.md,context-pack.md,plan-eval.md,probes/v2-tanstack-query-ssr-probes.ts}`
- `rfcs/0000-orpc-v2-tanstack-query-ssr.md`
- Draft PR #2720 (`docs/rfc-orpc-v2-tanstack-query-ssr` → `main`, `Refs #2713`, `ci:skip-e2e`, `ci:skip-scaffold`, `rfc`, `type:docs`, `area:fresh`, `area:sdk`, `status:plan-eval`) + independent separate-session DESIGN-EVAL (`gpt-6.2-sol` `xhigh`).

## Non-Scope

- Editing `packages/`, `plugins/`, `deno.json`, or `deno.lock` in this RFC PR.
- Migrating `main` onto `@orpc/*@2.0.0` ahead of BOTH oRPC v2 GA AND Prisma ORM 8 stable + DB overhaul (`#313`).
- Replacing TanStack DB / Durable Streams (`useLiveQuery` over `StreamDB`) with oRPC `liveOptions`.
- Supporting pending-`Promise` SSR streaming hydration through Fresh 2.3.3 island props (empirically disproved in Probe P1d).

## Hidden Scope

- **Active SSR singleton leak today (P5a):** Fresh 2.3.3 server-renders islands (`preact_hooks.ts:303`), leaking `useInitialQueryData` and manual `getIslandQueryClient()` calls across concurrent SSR requests. Fixed in S2 (`0.0.11`) with fail-closed `getIslandQueryClient()` SSR `throw` (zero F-14 `console.*` debt).
- **Observer-less `gcTime: 0` eviction bug (P5c):** Measured in Round 1 and reproduced in P5c — `gcTime: 0` evicts fast queries in `Promise.all` before `dehydrateQueryClient()` runs. Locked default `gcTime: Number.POSITIVE_INFINITY` cleared on `dispose()`.
- **Non-atomic lazy decoding & raw TanStack boundary (P1c):** Lazy `deserializeData` inside `hydrate()` leaks Query 0 before Query 1's custom handler throws, and raw `dehydrate(sdkQc)` produces untagged `{ json, meta }`. Locked pre-flight atomic `prepareDehydratedState` + explicit raw/wrapper pairing table + published `getQueryClientHydrationConfig`.
- **Outbound SSR data leakage beyond query status (P1f):** TanStack copies retained `error`/`fetchFailureReason` on `success` queries, `query.meta`, and paused mutations. Locked field-level scrubbing, default `includeMeta: false`, default `includeMutations: false` on `SsrQueryClient`, and RFC 0010 presence-only redaction verification across HTML, partials, and `<QueryHydrationScript>`.
- **Upstream beta.53 exact API details (P1f, P4, P4c):** `RPCJsonSerializer` uses named `handlers` + `omitUndefinedProperties` (8 built-ins, NOT `RegExp`/`Uint8Array`/`-0`); `settleOnFirstData` is TOP-LEVEL on `streamedOptions`/`liveOptions` (NOT in `fnOptions`); `ServiceOperationKey` runtime output carries serialized `input` + `inputMeta`/`skipToken`.
- **TypeScript compatibility trap on hooks (P6):** Naive `IslandQueryOptions` widening breaks `options.queryFn()` (`TS2554`) and `useQuery<Order>(v2Options)` (`TS2345`). Locked zero-break `IslandQueryOptions` + `IslandQueryHookOptions` + overloaded hooks in S2 (`0.0.11`), unifying `IslandQueryOptions` at `0.1.0` (S4).
- **CLI dead double payload:** `ResourceIsland.tsx.template` ignores `dehydratedState` completely; S5 retains `initialData` + `cachedAt` in `resource-loaders.ts.template` and removes unused `createNetScriptQueryClient`/`dehydratedState`.

## Locked Decisions

| ID | Decision | Rationale |
| --- | --- | --- |
| D1 | **Pre-flight atomic codec-tagged `DehydratedState` (`codec?: 'orpc-rpc-json-v2'`) + published `getQueryClientHydrationConfig`** | Validates structure, rejects unknown codecs, and decodes ALL queries up front before touching the cache (0 partial mutations on custom handler throws, Probe P1c), passes decoded data with identity transform to TanStack `hydrate()`, forces identity serializer for `'plain'`, rejects `{ codec: 'plain', serializer }`, documents exact raw/wrapper pairing table, and reads SDK serializer config through published `@netscript/sdk/query-client`. |
| D2 | **Settled-only dehydration + outbound SSR sanitization + scoped CSP** | Fresh 2.3.3 `jsonify` breaks Promises (Probe P1d). `dehydrateQueryClient` filters `status === 'success'`, scrubs retained `error`/`fetchFailureReason`/`failureCount`/`errorUpdate*`, omits `meta` (`includeMeta: false`), omits mutations on `SsrQueryClient` (`includeMutations: false` on SSR, `true` on non-SSR for legacy compatibility), verifies RFC 0010 presence-only redaction across HTML/partials/script, and scopes non-executable CSP claims strictly to `<QueryHydrationScript>` separately from Fresh's executable boot script. |
| D3 | **Pure Web-Platform `createSsrQueryClient` / `withSsrQueryClient` (`gcTime: Infinity`) + unconditional-hook Preact context** | `gcTime: Infinity` retains fast queries across `Promise.all`; validates `deadlineMs` (`RangeError`); guards pre-aborted, post-abort, and post-dispose calls (0 `queryFn` calls); distinguishes `fetchQuery` (rejects) vs `prefetchQuery` (swallows, resolves `undefined`); idempotent `dispose()`/`[Symbol.asyncDispose]()` clears timers/listeners, cancels queries, awaits tracked cooperative `inFlight` promises (`p.then(detach, detach)`), and calls `clear()`. `<QueryIsland>` and `<HydrationBoundary>` use unconditional `useContext`/`useRef` hooks with zero `node:async_hooks`. |
| D4 | **Fail-closed `getIslandQueryClient()` SSR `throw` in S2 (`0.0.11`) + S2 first-party caller/doc migration** | Closes the active SSR singleton leak and `#1245` immediately in `0.0.11` with zero F-14 `console.*` debt and zero residual exposure window; migrates `ServiceShowcaseLab.tsx`, `tutorial-examples_type.tsx`, `04-definePage-QueryIsland.md`, `query-bridge.md`, and `query.md` in S2. |
| D5 | **Split render/effect `<HydrationBoundary>` with per-channel truth table & mutation dedup** | Hydrates `newQueries` synchronously in `useMemo` (`state` prop on SSR+browser; `<QueryHydrationScript>` on browser only), defers `existingQueries` + `mutations` to `useEffect` with per-source `WeakSet`/script-text deduplication so repeated effects never duplicate mutations, supports both nesting orders and explicit-client overrides, and splits real-state vs escaping fixtures in `hydration-script.test.tsx`. |
| D6 | **Beta.53-aligned package-owned SDK options (zero `@orpc/*` re-exports)** | `QueryDataSerializerHandler`/`Options` map 1:1 to beta.53 named `handlers` + `omitUndefinedProperties` with construction-time validation; `CreateServiceQueryUtilsOptions.{prefix, ssrStreaming, serializer}` & `DefineServiceConfig.{queryPrefix, querySerializer, ssrStreaming}` match browser and server callers cleanly; top-level `settleOnFirstData` on `ServiceProcedureStreamedOptions`/`ServiceProcedureLiveOptions`; distinct `ServiceOperationKeyPayload` for v2 serialized output keys. |
| D7 | **v1 S1 alias precedence + v2 S3 full-4-read partitioning + explicit `clientKey` semantics** | S1 (`0.0.11`) aliases `streamed*`/`live*`/`fnOptions` (`fnOptions` wins over `queryFnOptions`) with partition parity verified on `1.16.6` (P4c) and fixes `clientKey` `props !== undefined` keeping zero-arg `[resource, action]` prefix semantics; S3 (`0.1.0`) partitions all 4 reads + explicit `queryKey` override + `TANSTACK_QUERY_OPERATION_CONTEXT_SYMBOL.key` and migrates `path` → `prefix`. |
| D8 | **Zero-break overloaded island hooks in S2 (`0.0.11`) → unified `IslandQueryOptions` in S4 (`0.1.0`)** | Preserves `options.queryFn()` zero-arg callers (`TS2554`) AND supports DataTag-branded v2 options & SDK results with 0–3 explicit type args (`TS2345`) via `IslandQueryHookOptions` + dual overloads in S2 (Probe P6); repairs `TPageParam` return inference on `useInfiniteQuery`/`useSuspenseInfiniteQuery`; unifies `IslandQueryOptions` cleanly at breaking `0.1.0`. |
| D9 | **Bounded 5-slice plan with split shadow-prototype vs `0.1.0` merge gate + S5 CLI `initialData` choice** | Phase A (`0.0.11`): S1 SDK, S2 Fresh+docs. Phase B shadow (`chore/orpc-v2-shadow`): S3 SDK v2, S4 Fresh v2, S5 integration+CLI (`initialData`-only single-query resource slice preserving `island-hydration-observation.ts`)+v2 docs. `main` merge for `0.1.0` strictly gated on BOTH oRPC v2 GA AND Prisma ORM 8 `#313`. |

## Open-Decision Sweep

All decisions capable of forcing rework (codec ownership & atomicity, raw vs wrapper pairings, SSR `gcTime` & post-abort/dispose semantics, outbound SSR sanitization & redaction, `getIslandQueryClient()` fail-closed S2 timing, beta.53 named handlers & top-level `settleOnFirstData`, zero-break hook overloads, F-5/F-14 dispositions, and S5 CLI `initialData` choice) are **LOCKED** in Decisions D1–D9 above. Remaining non-blocking deferrals:

| Decision | Status | Notes |
| --- | --- | --- |
| Upstream GA confirmation of `streamedOptions` `settleOnFirstData` behavior | Tracked on `chore/orpc-v2-shadow` | Probe P2a runs automatically in shadow CI to detect upstream GA drift. |
| `definePage().withSsrQueryClient()` builder sugar | Safely deferred post-S5 | Additive ergonomics on `@netscript/fresh/builders`; core `withSsrQueryClient` primitive is independent. |

## Risk Register

| Risk | Mitigation |
| --- | --- |
| Fast queries evicted during `Promise.all` under observer-less SSR `QueryClient` | Default `gcTime: Number.POSITIVE_INFINITY` on `SsrQueryClient`, cleared atomically in `dispose()` (Probe P5c). |
| Partial cache mutation when a later query fails custom decoding, or silent corruption on plain/oRPC mismatch | Pre-flight atomic `prepareDehydratedState` + explicit `codec: 'orpc-rpc-json-v2'` + identity transform on `hydrate()` + documented pairing matrix (Probe P1c). |
| Stalled SSR stream hangs page render, accepts post-abort fetches, or leaks async cleanup | `deadlineMs` validation (`RangeError`), pre/post-abort & post-dispose wrappers (0 `queryFn` calls), `p.then(detach, detach)` tracking of cooperative `inFlight` promises awaited in `dispose()`/`await using` (Probe P5c), composed with `#2714` `SignalSyncHandlerPlugin`. |
| Outbound SSR leakage via retained `error`/`fetchFailureReason`, `query.meta`, paused mutations, or unredacted secrets | Field-level scrubbing on `success` queries, default `includeMeta: false`, default `includeMutations: false` on `SsrQueryClient`, RFC 0001 non-secret `responseCache` keys, and RFC 0010 presence-only redaction checks across HTML, `?fresh-partial=true`, and `<QueryHydrationScript>` (Probe P1f). |
| Repeated `<HydrationBoundary>` effects duplicating mutations or browser hydration mismatch | Per-source `WeakSet` / script-text dedup in `useEffect`; sync `useMemo` for `newQueries`; unconditional hooks across both nesting orders (Probe P5d) + real browser full→partial→back tests in S2/S4. |
| Deno `environmentManager.isServer() === true` (even with `window`) breaks tests/WebViews | Explicit `ssrStreaming: 'auto' \| 'server' \| 'client' \| false` on `CreateServiceQueryUtilsOptions` & `DefineServiceConfig` (Probe P2b). |
| Source-breaking `TS2554`/`TS2345` regressions in `0.0.11` | Zero-break `IslandQueryOptions` + `IslandQueryHookOptions` dual overloads verified across 0–3 explicit type args & `options.queryFn()` (Probe P6). |
| F-1/F-3/F-5/F-6/F-14/F-15/F-16 or browser-import regressions | Fail-closed S2 throw (zero `console.*` / F-14), reuse existing files (12/12 F-16), explicit F-5 dispositions, `run-deno-doc-lint.ts` + `publish:dry-run`, direct browser-entry tests for `@netscript/sdk/query-client` & `@netscript/fresh/query`. |

## Fitness Gates (RFC PR & Per-Slice Implementation Matrix)

| Gate | Applies to | Command / Evidence |
| --- | --- | --- |
| Standalone empirical probe suite | RFC PR | `deno test --no-lock --no-config --sanitize-ops --sanitize-resources -A .llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/probes/v2-tanstack-query-ssr-probes.ts` (17/17 PASS, 0 leaks) |
| Recipe public-entrypoint type check | RFC PR | `deno check --unstable-kv --config deno.json` against `@netscript/fresh/{builders,route,query}` & `@netscript/sdk/query-client` (exit 0) |
| Repo cleanliness & cited-path audit | RFC PR | Zero edits to `packages/`, `plugins/`, `deno.json`, `deno.lock`; all cited paths verified |
| Independent DESIGN-EVAL | RFC PR | Separate-session Codex `gpt-6.2-sol` (`xhigh`) `PASS` in `plan-eval.md` + PR #2720 comment |
| Scoped check/test/lint/fmt + `quality:scan` + `arch:check` + `publish:dry-run` + `run-deno-doc-lint.ts` | S1–S5 | Run on owned root (`packages/sdk`, `packages/fresh`, `packages/cli`) per slice |
| Direct browser-entry import graph tests | S1, S2, S3, S4 | `define-services-browser-import_test.ts` + direct `@netscript/sdk/query-client` (S1/S3) & `@netscript/fresh/query` (S2/S4) `deno info --json` tests |
| Real browser hydration + partial navigation tests | S2, S4 | `query-hydration-age_browser.ts` + browser commit / full→`<Partial name="main">`→back tests |
| CLI template registry, embedded-asset parity & full scaffold runtime E2E | S5 | `render-resource-slice_test.ts`, golden tests, `deno task e2e:cli run scaffold.runtime --cleanup --format pretty` |

## Arch-Debt Implications

Zero new `arch-debt.md` entries across this RFC PR and all 5 planned slices (F-1, F-3, F-5, F-6, F-7, F-14, F-15, F-16 all satisfied cleanly).

## Dependencies

- Phase A (`S1`–`S2`, `0.0.11`): unblocked immediately upon RFC acceptance.
- Phase B shadow prototyping (`S3`–`S5` on `chore/orpc-v2-shadow`): S1–S2 + RFC 0013 Phase 1 shadow branch.
- Phase B `0.1.0` merge to `main`: **BOTH `@orpc/*@2.0.0` GA (RFC 0013 `#2672`) AND Prisma ORM 8 stable + DB overhaul (`#313`)**.
- Coordinated with `#451` (RFC 0011), `#2671` (RFC 0012), `#922` (RFC 0010), `#1245`, `#2618`, `#2714`, `#2715`, `#2717`.
