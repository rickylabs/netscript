# Plan: RFC — TanStack Query v2 SSR Hydration and Streamed Queries (#2713)

## Run Metadata

| Field | Value |
| --- | --- |
| Run ID | `plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc` |
| Branch | `docs/rfc-orpc-v2-tanstack-query-ssr` |
| Phase | `plan` (RFC authoring + DESIGN-EVAL) |
| Target | `rfcs/0000-orpc-v2-tanstack-query-ssr.md` describing `@netscript/sdk` (Archetype 2), `@netscript/fresh` (Archetype 4), `@netscript/cli` (Archetype 6) |
| Archetype | Archetype 2 (`packages/sdk`), Archetype 4 (`packages/fresh`), Archetype 6 (`packages/cli`) |
| Scope overlays | `SCOPE-docs.md`, `SCOPE-frontend.md` |

## Archetype & Current Doctrine Verdict

- `@netscript/sdk` (`packages/sdk`) — **Archetype 2 (Integration)**, verdict **Keep** (`10-codebase-verdict-and-handoff.md:55`).
- `@netscript/fresh` (`packages/fresh`) — **Archetype 4 (Public DSL/Builder)**, verdict **Keep** (`10-codebase-verdict-and-handoff.md:39`).
- `@netscript/cli` (`packages/cli`) — **Archetype 6 (CLI/Tooling)**, verdict **Keep** (`10-codebase-verdict-and-handoff.md:33`).
- This RFC PR itself is docs/provenance-only (`SCOPE-docs.md`; zero edits to `packages/`, `plugins/`, `deno.json`, or `deno.lock`).

## Axioms in Play

| Axiom | Why it matters |
| --- | --- |
| A1 | Public types first — widen `IslandQueryOptions` with `TQueryKey` generic and define package-owned `QueryDataSerializerOptions` / `SsrQueryClient` contracts before code. |
| A2 | Simple over easy at published boundaries — explicit `codec: 'orpc-rpc-json-v2'` envelope prevents silent `deserializeJson` data corruption; `getIslandQueryClient()` fails closed on SSR at `0.1.0`. |
| A3 | 80% path stays one clean call (`initialData` for single values; `withSsrQueryClient` + `<HydrationBoundary>` for multi-query / rich-type / streamed SSR). |
| A7 | Web Platform first — `AbortSignal.any`, `AbortController`, `Symbol.asyncDispose`, and Preact context instead of `node:async_hooks` in browser-shared query modules. |
| A14 | Tests and gates preserve doctrine — zero F-16 cardinality growth, zero F-15 upstream re-exports, zero `any`, full Deno sanitizer cleanliness. |

## Goal

Deliver an empirically grounded, DESIGN-EVAL-approved RFC (`rfcs/0000-orpc-v2-tanstack-query-ssr.md`) for GitHub issue `#2713` settling all four RFC questions (Fresh 2.3.3 serializer interop & `normalizeDehydratedQuery`, per-request SSR `QueryClient` lifecycle & cancellation, `createServiceQueryUtils` plugin/key-partition composition, and `initialData` vs full dehydration guidance) plus RFC 0010/0011/0012/0013 and `#1245`/`#2618` alignment and a phased implementation slice table ready for child issue filing upon acceptance.

## Scope

- `.llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/{supervisor.md,research.md,plan.md,worklog.md,drift.md,context-pack.md,probes/v2-tanstack-query-ssr-probes.ts}`
- `rfcs/0000-orpc-v2-tanstack-query-ssr.md`
- Draft PR (`docs/rfc-orpc-v2-tanstack-query-ssr` -> `main`, `Refs #2713`, `ci:skip-e2e`, `ci:skip-scaffold`, `rfc`, `type:docs`, `area:fresh`, `area:sdk`, `status:plan-eval`) + independent separate-session DESIGN-EVAL (`gpt-6.2-sol` `xhigh` or `claude-fable-5-2` `xhigh`).

## Non-Scope

- Editing `packages/`, `plugins/`, `deno.json`, or `deno.lock` in this RFC PR.
- Migrating NetScript onto `@orpc/*@2.0.0` ahead of oRPC v2 GA + Prisma ORM 8 (#313) (`0.1.0` owner roadmap gate).
- Replacing TanStack DB / Durable Streams (`useLiveQuery` over `StreamDB`) with oRPC `liveOptions` (both coexist cleanly with distinct scopes).
- Adding pending-Promise SSR streaming hydration to Fresh 2.3.3 island props (empirically disproved in Probe P1d; Fresh 2.3.3 `jsonify` does not serialize Promises).

## Hidden Scope

- **Active SSR singleton leak today:** Fresh 2.3.3 server-renders islands (`preact_hooks.ts:303`), so `<QueryIsland>` currently shares module-scoped `islandQueryClient` across concurrent SSR requests. Fixing `<QueryIsland>` + adding `createSsrQueryClient`/`withSsrQueryClient` + upgrading `<HydrationBoundary>` can land safely in `0.0.11` without waiting for oRPC v2!
- **Upstream `streamedOptions` vs `liveOptions` `settleOnFirstData` asymmetry:** `streamedOptions` settles on connect as `[]` (0 chunks pulled), whereas `liveOptions` pulls chunk #1 (and rejects empty streams). Both RFC guidance and tests must reflect this measured reality.
- **Mismatched-serializer silent corruption:** Raw `createHydrationOptions()` silently corrupts plain strings/objects to `undefined` and throws on `null`. Explicit `codec: 'orpc-rpc-json-v2'` prevents silent corruption while preserving legacy plain states including `{ json: 123 }`.
- **CLI double-payload anti-pattern:** `resource-loaders.ts.template` and `04-definePage-QueryIsland.md` currently emit BOTH `initialData` and `dehydratedState` for the same query.
- **Folder cardinality guard (F-16):** Both `packages/fresh/src/application/query/` and `packages/sdk/src/ports/` are at 12/12 immediate children; planned implementation files reuse `query-client.ts` and `service-query-utils.ts` plus `tests/` directories to stay at ≤ 12.

## Locked Decisions

| ID | Decision | Rationale |
| --- | --- | --- |
| D1 | **Codec-tagged `DehydratedState` (`codec?: 'orpc-rpc-json-v2'`)** | Eliminates silent `undefined` corruption / `null` throws on mixed plain vs oRPC states (Probe P1c), survives both Fresh 2.3.3 `jsonify` (`boot()` + `?fresh-partial=true` `__FRSH_STATE_*`) and `<QueryHydrationScript>` JSON (Probes P1b, P1e), avoids double-deserialization, and preserves legacy plain states including `{ json: 123 }`. |
| D2 | **Settled-only dehydration on Fresh 2.3.3** | Fresh 2.3.3 `jsonify` converts `Promise` to `{}`, which `normalizeDehydratedQuery` rejects (Probe P1d). `shouldDehydrateQuery` remains settled-success-only by default; live/streamed queries settle via `StreamQuerySSRUtilsPlugin`. |
| D3 | **Pure Web-Platform `createSsrQueryClient` + `withSsrQueryClient` + Preact context propagation** | Enclosing `<QueryIsland queryClient={ssrClient}>` propagates `ssrClient` through Preact `QueryClientContext` into registered Fresh 2.3.3 islands during SSR (Probe P1e) with zero `node:async_hooks`, keeping `@netscript/fresh/query` 100% browser-safe and avoiding a new provider export. `dispose()` / `[Symbol.asyncDispose]` aborts in-flight queries, runs `cancelQueries()`, clears timers/listeners, and clears cache. |
| D4 | **Two-stage `getIslandQueryClient()` SSR hardening** | `0.0.11` fixes `<QueryIsland>` + `<HydrationBoundary>` + first-party callers (`ServiceShowcaseLab.tsx`, tutorials) and logs a one-time SSR deprecation warning on direct `getIslandQueryClient()` server calls; `0.1.0` throws fail-closed on SSR, fulfilling its `@throws` JSDoc (#1245). |
| D5 | **Split render/effect `<HydrationBoundary>`** | Hydrate new queries synchronously in `useMemo` (eliminating SSR/client spinner flash and hydration mismatch) while deferring newer updates for existing cached queries + mutations to `useEffect` (safe across sibling islands and RFC 0010 `<Partial name="main">` swaps), always preceded by `normalizeDehydratedState`. |
| D6 | **Package-owned `CreateServiceQueryUtilsOptions` & `NetScriptQueryClientOptions` (zero `@orpc/*` re-exports)** | Expose `prefix`, `ssrStreaming: 'auto' \| 'server' \| 'client' \| false`, and `serializer?: QueryDataSerializerOptions` without leaking `RPCJsonSerializer`, `StreamQuerySSRUtilsPlugin`, or `createHydrationOptions` onto the public JSR surface (F-15, AP-14, RFC 0001). |
| D7 | **Update `wrapContributionAwareUtils` for v2 method names + explicit `prefix` migration** | Partition `queryKey`/`queryOptions`/`streamedKey`/`streamedOptions`/`liveKey`/`liveOptions`/`infiniteKey`/`infiniteOptions`; keep `.key()` and `.mutationKey`/`.mutationOptions` unpartitioned; confirm `TANSTACK_QUERY_OPERATION_CONTEXT_SYMBOL.key` sees partitioned keys (Probe P4). Move `defineServices()` from `@internal path` to v2 `prefix` at `0.1.0` with explicit invalidation guidance (`queryUtils.<svc>.<proc>.key()`). |
| D8 | **Generic `TQueryKey` widening on `IslandQueryOptions`** | Add 4th defaulted generic `TQueryKey extends QueryKey = QueryKey` + `IslandQueryFunctionContext<TQueryKey>` + `refetchOnMount` + `structuralSharing` so plain `() => T`, `ActionMethod.queryOptions`, `ServiceQueryUtils`, and DataTag-branded oRPC v2 options all type-check with zero casts (Probe P6). |
| D9 | **Two-phase delivery aligned with owner `0.1.0` gate** | Phase A (`0.0.11`, additive on v1 `^1.16.6`): S1 SDK v2 renames + partition update + `#1245` `clientKey` fix; S2 Fresh SSR `QueryClient` lifecycle + leak fix + sync `HydrationBoundary` + widened `IslandQueryOptions`. Phase B (`chore/orpc-v2-shadow` -> `0.1.0` after oRPC v2 GA + Prisma 8 #313): S3 SDK v2 hydration/streaming/structural-sharing; S4 Fresh codec-tagged oRPC hydration + fail-closed `getIslandQueryClient()`; S5 RFC 0011/0012/0010/#2618 integration, CLI templates & docs. |

## Open-Decision Sweep

| Decision | Status | Notes |
| --- | --- | --- |
| `0.0.11` `getIslandQueryClient()` direct server call: warn vs throw immediately | Safe to defer to RFC discussion / owner sign-off (default D4: warn in `0.0.11`, throw in `0.1.0`) | Does not alter any public type signature; flipping warn→throw is a 3-line toggle once `ServiceShowcaseLab` migrates. |
| Whether `definePage().withSsrQueryClient()` builder sugar is added or callers compose `withResource` + `withSsrQueryClient` | Safe to defer (post-S5 convenience) | Core primitive `createSsrQueryClient` / `withSsrQueryClient` is independent; builder sugar is purely additive. |
| Upstream `@orpc/tanstack-query` GA stability of `settleOnFirstData` on `streamedOptions` (whether GA pulls chunk 1 or stays connect-only `[]`) | Tracked for Phase B shadow verification on `chore/orpc-v2-shadow` | Our `P2a` probe runs in shadow CI and detects any upstream behavior change automatically before `0.1.0`. |

## Risk Register

| Risk | Mitigation |
| --- | --- |
| Mismatched server/client serializer silently corrupts hydrated values to `undefined` or throws on `null` | Explicit `codec: 'orpc-rpc-json-v2'` envelope on `DehydratedState` + failing-then-passing regression suite (Probe P1c). |
| Stalled SSR `liveOptions` stream hangs page render or leaks server iterators | `createSsrQueryClient({ signal, deadlineMs })` + `withSsrQueryClient` `try/finally` `dispose()` (`abort` -> `cancelQueries()` -> `clear()`), verified under Deno sanitizers (Probe P2b) and composed with #2714 `SignalSyncHandlerPlugin` at `0.1.0`. |
| Server SSR `QueryClient` uses different RFC 0001 contribution tuple than browser island (cache miss on hydrate) or leaks secrets into HTML | Document strict contribution/partition parity rule; forbid dehydrating `direct-only` / `access: 'internal'` procedures; keep `shouldDehydrateQuery` settled-success-only (no server error stack traces in HTML); enforce RFC 0010 secret redaction before dehydration. |
| Deno's global `environmentManager.isServer() === true` breaks single-process SSR+client tests and desktop WebViews | Explicit `ssrStreaming: 'auto' \| 'server' \| 'client' \| false` option on `CreateServiceQueryUtilsOptions` (Probe P2b). |
| F-16 folder cardinality regression in `packages/fresh/src/application/query/` (12/12) or `packages/sdk/src/ports/` (12/12) | Place new SSR factory in existing `query-client.ts` and new serializer port types in existing `service-query-utils.ts`; place new tests under `tests/`. |
| Double-payload HTML bloat (`initialData` + `dehydratedState` for same query) | Explicit decision matrix in RFC + remove dual return from CLI `resource-loaders.ts.template` and `04-definePage-QueryIsland.md` in S5. |

## Anti-Patterns to Resolve or Avoid

| AP | Status | Plan |
| --- | --- | --- |
| AP-11 (Hidden globals) | Existing in `query-client.ts` (server singleton leak) | Resolve via `createSsrQueryClient`/`withSsrQueryClient`, Preact context inheritance in `<QueryIsland>`, and fail-closed SSR guard on `getIslandQueryClient()`. |
| AP-14 / F-15 (Re-exporting upstream) | Risk | Avoid via package-owned `QueryDataSerializerOptions`, `ssrStreaming`, and `hydration` options. |
| AP-21 / F-16 (Folder cardinality) | At cap (12/12) | Avoid adding files to `application/query/` or `sdk/ports/`. |
| AP-26 (Downstream consumer refs) | Avoid | Strictly framework-generic (`acme` placeholders only). |

## Fitness Gates (for this RFC PR & Planned Implementation Slices)

| Gate | Required | Expected evidence |
| --- | --- | --- |
| Empirical probe suite | Yes (RFC PR) | `deno test --no-lock --no-config -A .llm/runs/.../probes/v2-tanstack-query-ssr-probes.ts` — 13/13 pass, 0 leaks |
| Repo cleanliness & link integrity (`SCOPE-docs.md`) | Yes (RFC PR) | Zero edits to `packages/`, `plugins/`, `deno.json`, `deno.lock`; all cited local paths verified |
| Independent DESIGN-EVAL (`plan-gate.md`) | Yes (RFC PR) | Separate-session `gpt-6.2-sol` `xhigh` (or `claude-fable-5-2` `xhigh`) verdict `PASS` in `plan-eval.md` + PR comment |
| Implementation gates (S1–S5) | Planned for child issues | Scoped check/test/lint/fmt wrappers, `deno task quality:scan`, `deno task arch:check`, `deno task publish:dry-run`, `deno task doc:lint`, `define-services-browser-import_test.ts`, Fresh browser hydration tests, and `e2e:cli` for S5 CLI templates |

## Arch-Debt Implications

None created by this RFC PR. Planned implementation slices stay at `0` new `arch-debt.md` entries (respecting F-1, F-5, F-6, F-15, F-16).

## Dependencies

- Blocked by `#2672` (`rfcs/0013-orpc-v2-readiness.md`) for Phase B (`0.1.0` oRPC v2 GA cut-over); Phase A (`0.0.11`) is unblocked today on `^1.16.6`.
- `0.1.0` release gate requires BOTH oRPC v2 GA AND Prisma ORM 8 stable + DB overhaul (`#313`).
- Coordinated with `#451` (RFC 0011), `#2671` (RFC 0012), `#922` (RFC 0010), `#1245`, `#2618`, `#2714`, `#2715`, `#2717`.

## Drift Watch

- Upstream `@orpc/tanstack-query` beta → GA changes to `StreamQuerySSRUtilsPlugin`, `createHydrationOptions`, `createStructuralSharing`, `settleOnFirstData`, or `prefix`.
- Upstream `@fresh/core` 2.3.x → 3.x changes to island prop serialization (`jsonify`) or partial navigation (`__FRSH_STATE_*`).
