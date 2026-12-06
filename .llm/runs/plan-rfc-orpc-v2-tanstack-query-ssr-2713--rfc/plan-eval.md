# PLAN-EVAL Log — plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc

## Round 1 — 2026-11-29 (`CHANGES_REQUESTED` / `FAIL_PLAN`)

- **Reviewed commit:** `d4f4384208f7271532783ec0621444473a13c5d1` (PR #2720)
- **Evaluator:** OpenAI Codex `gpt-6.2-sol`, `reasoningEffort: xhigh` (independent separate session & different vendor family from Gemini 4 Neon author)
- **Evaluator thread:** `[use harness ## SKILL Read and follow: - .llm/harness/evaluator/plan-...](t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A810caaef-943c-4ce0-8c0b-7e46343e201b%3Adelegate-task%3Adesign-eval-2713-round-1)`

### Verbatim Report

### [PHASE: PLAN-EVAL] Round 1 — Verdict: CHANGES_REQUESTED

**Verdict** — `CHANGES_REQUESTED` (`FAIL_PLAN` in the harness). The upstream probes support the two-phase direction. The proposed SSR defaults can drop successful prefetches before dehydration, and the proposed codec validation can leave the cache partially hydrated. Resolve those contracts, the browser handoff, and the public API gaps before implementation.

**Evaluator identity** — OpenAI Codex `gpt-6.2-sol`, reasoning effort `xhigh`, in a separate session and vendor family from the Google Gemini 4 Neon author. Reviewed PR #2720 at `d4f4384208f7271532783ec0621444473a13c5d1` against the requested local baseline `80c45587c8431a54af0e792d9d9c8857f1883754`. The evaluation left the working tree clean.

#### Probe & repo verification receipts

| Raw command | Exit | Measured result |
|---|---:|---|
| `deno test --no-lock --no-config -A .llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/probes/v2-tanstack-query-ssr-probes.ts` | `0` | **13 passed, 0 failed**, 257 ms |
| Same command with `--sanitize-ops --sanitize-resources` before the file path | `0` | **13 passed, 0 failed**, 155 ms, zero sanitizer-reported leaks |
| `git status --short` | `0` | Empty before and after evaluation |
| `git diff origin/main..HEAD --stat` | `0` | 8 files, 2,624 insertions, all under `rfcs/` and the scoped run directory |
| `git diff --exit-code origin/main..HEAD -- packages/ plugins/ deno.json deno.lock` | `0` | Empty |
| `git diff origin/main..HEAD --check` | `0` | Empty |
| `git ls-remote origin refs/heads/main` | `0` | Remote `main` was `05c97a7ae639c435c2ec998cd4e223127aa32b34` |

**Measured and source-inspected.** The first command ran on Deno 2.9.8 with both sanitizer environment switches unset. Deno defaults both checks to off, so the second run supplies the leak receipt. Remote `main` is one commit ahead of the recorded baseline. It landed RFC 0013 S3 (#2709), including RPC protocol readiness and the SDK redirect guard. The reviewed query files are unchanged across that commit, but the HTTP transport inventory needs refreshing.

#### Blockers

1. **S2 loses prefetched data and leaves abort cases undefined.** **Measured:** With the proposed `gcTime: 0`, a fast query was evicted while a slower sibling was still running. The RFC's `Promise.all` pattern dehydrated only the slow result. A one-shot abort listener also allowed a query to start after request cancellation, and `await cancelQueries()` returned before asynchronous query cleanup completed. **Required:** Retain successful entries through snapshot creation and clear them at disposal. Define pre-aborted requests, queries started after abort or disposal, deadline validation and timer/listener cleanup, and what the callback receives when `prefetchQuery` swallows cancellation. Scope the cleanup guarantee to work that honors cancellation and prove it with both query methods, repeated disposal, and stalled router-client and fetch-link streams. P2b tests one directly cancelled `fetchQuery`. P5b uses `clear()` and never exercises `dispose()` or `Symbol.asyncDispose`.
2. **S4 codec validation is neither atomic nor unambiguous at the raw TanStack boundary.** **Measured:** A valid first query reached the cache before a later custom decoder threw, even though both envelopes had an own `json` property and array `meta`. Raw `dehydrate()` on the configured SDK client produced encoded data with no `codec` field. The proposed wrapper would interpret that state as plain and retain the encoded object. **Required:** Validate and decode the whole tagged snapshot before applying either hydration phase, then pass decoded data to TanStack with an identity transform. Define the supported raw and wrapper pairings, force an identity serializer for `'plain'`, and specify explicit codec precedence and unsupported payloads. Name how Fresh reads configuration owned by SDK through a published package boundary. P1c verifies the plain/tagged happy-path dispatch, but never submits an unknown codec. The codec also needs a bounded fidelity claim. A pinned JSON round-trip lost `RegExp`, an own `undefined` property, and `-0`.
3. **The outbound SSR security policy is incomplete.** **Source-inspected:** The success predicate filters queries by status. TanStack still copies query keys, hashes, metadata and state fields, and dehydrates paused mutations by default. `defineServices()` skipping direct-only contributions does not constrain arbitrary entries passed to dehydration. **Required:** Specify where browser-safe projection, procedure eligibility, and RFC 0010's presence-only redaction are enforced before serialization. Cover keys and hashes, metadata, retained failure fields, and mutation variables/context. Define how legacy mutation hydration remains supported. Verify redaction for full HTML, Fresh partials, and script payloads. The existing `<` escape addresses script termination in the JSON data block. Scope the CSP claim to that block and validate Fresh's executable boot separately.
4. **The boundary's first-render and migration guarantees exceed the design.** **Source-inspected:** Script-only state is unavailable to the boundary on SSR. An existing browser cache entry can also render old or pending data before deferred hydration. P1e proves provider inheritance and serialization from a real Fresh handler. P5b proves synchronous SSR with a prototype boundary in one nesting order. Neither exercises a browser hydration commit, a standalone boundary, the reverse nesting order, or a named partial swap. **Required:** Define first-render guarantees per input channel and cache state. Keep resolver hooks unconditional, specify explicit-client precedence in both orders, and test absent state, provider overrides, repeated effects with mutations, malformed state, and full → partial → back in the browser. Split the real-state boundary fixture from the escaping fixture. Lock the S2 warn → S4 throw decision, document the residual singleton exposure for direct SSR callers during S2, and schedule the first-party caller and tutorial migrations in S2. The current migration prose assigns those docs to S2 while the slice table puts them in S5.
5. **The SDK option and key contracts would ship silent mismatches.** **Source-inspected:** Beta.53 uses named `handlers`, string metadata tags, and optional terminal behavior. Recipe 4 specifies the v1-style numeric `customJsonSerializers` shape without a defined adapter. Beta.53 reads `settleOnFirstData` at the top level of streamed and live options. Nesting it in `fnOptions` would silently fail to control settlement. The proposed `ServiceOperationKey` changes the tuple shape but types its payload as caller input even though v2 emits serialized input and can emit `inputMeta` or `skipToken`. **Required:** Lock the package-owned serializer mapping and validation, option placement, and distinct key input/output contracts. Specify how browser callers of `defineServices()` supply matching serializer and streaming settings. Prove S1 alias precedence and key parity through real v1 SDK clients with and without contributions. For S3, cover all four reads, explicit key overrides and operation-context keys. P4's v1 control checks a local set, and its v2 assertions omit `infiniteOptions`. Keep `clientKey()`'s no-argument prefix semantics explicit and test exact access via `queryOptions(input).queryKey`, including no-input, falsy and partitioned cases.
6. **The hook change fails the stated compatibility bar.** **Measured:** A standalone type check using pinned oRPC options accepted inference, but `useQuery<string>(v2Options)` failed with `TS2345`. With an explicit earlier type argument, the fourth argument defaults to `QueryKey`, losing the branded context. Calling `options.queryFn()` on the widened public type failed with `TS2554`, although the current type promises a zero-argument call. P6 checks a local acceptor and a hand-shaped SDK result. **Required:** Lock the compatibility design or phase the breaking surface explicitly. Compile fixtures through the actual public hooks with real `ActionMethod` and SDK results, existing zero-argument invocations, and 0–3 explicit type arguments. The `TPageParam` return-type repair is sound by source inspection and needs an inference fixture through both public infinite-hook aliases.
7. **The slice and gate plan cannot substantiate the doctrine and JSR claims.** **Measured:** The stated baseline counts are correct. Both F-16 directories have 12 immediate children, and the Fresh query, Fresh server and SDK query-client barrels have 50, 20 and 39 named exports. **Source-inspected:** Archetypes 2/4/6 fit, and the package-owned API direction aligns with F-15/AP-14. The proposed new exports need an explicit F-5 disposition. F-3 governs layering, F-1 governs file size, and the proposed application-layer `console.warn` needs an F-14 disposition. The cited browser import test checks SDK root and presets, with no Fresh query entry check. Recipes 1 and 2 also import `definePage` from `/server`, which does not export it, and omit the required resource name. **Required:** Name the files and proving gates for each bounded slice, including consumer imports, F-6 declaration and doc checks, direct browser entry checks, and the CLI template registry and generated-project gates. Type-check the recipes through the public entrypoints. Identify whether S5 retains `initialData` or dehydration in the generated island and update the loader, consumers, embedded asset and golden tests together. Keep the full scaffold runtime gate. Split the shadow-prototype prerequisites from the `0.1.0` merge gate, which correctly requires **both oRPC v2 GA and Prisma ORM 8 stable with #313**.

#### Non-blocking findings / polish

- P2b checks Deno's server detection without installing a `window` shim; P3 checks `inputMeta` on two different procedure paths and calls structural sharing directly. Use one procedure path for the collision control and label upstream source claims separately from executed assertions.
- Preserve CLI browser observation `['users', 'list', ...]` while the generated island uses the query factory. Label "half the HTML weight" as derived and remove the unmeasured percentage. Limit RFC 0012's speedup to its benchmark workloads, and qualify `#2298` and `#2305` as upstream oRPC references.

---

## Round 2 — 2026-11-29 (`CHANGES_REQUESTED` / `FAIL_PLAN`)

- **Reviewed commit:** `83e1875ecc4460a24ba1e56996d3292e23c8c7ba` (PR #2720)
- **Evaluator:** OpenAI Codex `gpt-6.2-sol`, `reasoningEffort: xhigh` (independent separate session & different vendor family from Gemini 4 Neon author)
- **Evaluator thread:** `[use harness ## SKILL Read and follow: - .llm/harness/evaluator/plan-...](t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A810caaef-943c-4ce0-8c0b-7e46343e201b%3Adelegate-task%3Adesign-eval-2713-round-2)`

### Verbatim Summary of Round 2 Findings

- **Verdict:** `CHANGES_REQUESTED` (`FAIL_PLAN`). Pinned probe suite passed **17/17** (`314ms`) with `--sanitize-ops --sanitize-resources` and zero leaks; repo clean (`05c97a7ae`). Blocker 6 (Hook compatibility) **RESOLVED**; Research and Deferred Scope **PASS**.
- **Remaining 6 blockers:**
  1. **S2 `SsrQueryClient` execution surface & reentrant disposal:** Wrap TanStack 5.108.4's `query()` and `infiniteQuery()` (plus full execution surface); cache `disposePromise` BEFORE abort dispatch so synchronous abort listeners calling `dispose()` receive the same promise; test HTTP `fetchQuery` and assert HTTP cleanup immediately at `dispose()` completion (no post-dispose `setTimeout`).
  2. **S4 missing/disabled named serializer handler rejection:** Upstream `RPCJsonSerializer.deserializeJson()` silently leaves unknown `meta` handler tags as raw wire strings (`"10.00"`). Fail closed in `prepareDehydratedState` on missing, disabled, or incompatible handlers before mutating the cache, with negative control confirming 0 cache mutations.
  3. **Outbound SSR security enforceable in S2 + no contradiction + RFC 0010 prerequisite:** Move SSR field scrubbing (`error`/`fetchFailureReason`, `meta`, SSR mutation exclusion) into S2 (when Recipe 2 ships); forbid `includeMutations: true` on `SsrQueryClient`; cite exact RFC 0010 prerequisite delivering `@netscript/fresh/plugins` redaction; verify raw-input redaction & rejection across full HTML, `?fresh-partial=true`, and `<QueryHydrationScript>`.
  4. **Per-`(client, source)` mutation deduplication in `<HydrationBoundary>`:** Key deduplication by `(client, source)` (`WeakMap<IslandQueryClient, WeakSet<object>>` + per-client script-text map) so switching a mounted boundary from `clientA` → `clientB` with the same `state` still hydrates `clientB` once.
  5. **Compilable Recipe 4 custom serializer registration:** Fix `TS18046` on `value.raw` via `QueryDataSerializerHandler` (`serialize(value: never): unknown`) + `defineQueryDataSerializerHandler`, verified via `deno check`.
  6. **F-5 compliant export placement, F-7 Fresh/SDK baseline, S3 prerequisite alignment & version-selectable GA drift probe:** Split new exports onto dedicated ≤ 20-export subpaths (`@netscript/fresh/query/ssr` and `@netscript/sdk/query-client/hydration`) with **+0 growth** on over-cap barrels (`@netscript/fresh/query` 50, `@netscript/sdk/query-client` 39, `@netscript/fresh/server` 20); cite recorded `arch-debt.md` F-7 baselines (`fresh-doc-baseline-2036`, `db-doc-baseline-2039`); align S3 row to `Shadow: S1 + S2 + chore/orpc-v2-shadow`; name exact new test/fixture files; parameterize GA drift probe via import map / runner script (`--orpc-version`) while keeping P4c noted as prototype evidence (v1-only dep graph for S1 acceptance).

---

## Round 3 — 2026-11-29 (`CHANGES_REQUESTED` / `FAIL_PLAN`)

- **Reviewed commit:** `3c5c3df4e602f26229d69d65a461305b9c7f3920` (PR #2720)
- **Evaluator:** OpenAI Codex `gpt-6.2-sol`, `reasoningEffort: xhigh` (independent separate session & different vendor family from Gemini 4 Neon author)
- **Evaluator thread:** `[use harness ## SKILL Read and follow: - .llm/harness/evaluator/plan-...](t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A810caaef-943c-4ce0-8c0b-7e46343e201b%3Adelegate-task%3Adesign-eval-2713-round-3)`

### Verbatim Summary of Round 3 Findings

- **Verdict:** `CHANGES_REQUESTED` (`FAIL_PLAN`). `run-ga-drift.ts --orpc-version 2.0.0-beta.53` exited `0` (**17 passed, 0 failed**, `300ms`, both sanitizers enabled, 0 leaks); repo clean (`05c97a7ae`).
- **Confirmed PASS:** P1c missing (`decimal`) & disabled (`date`) handler rejection with 0 cache mutations; Recipe 4 `deno check --no-lock` (zero `TS18046`); inline hook overloads standalone `deno doc --lint`; S2/S5 outbound security contracts & RFC 0010 `#922` prerequisite; F-5 zero-growth subpaths (`5 → 7`, `6`, `+0` on `20/50/39`) & F-16 counts; GA drift runner version mapping & P4c prototype disposition.
- **Remaining 4 surgical items + runner cleanup fix:**
  1. **Queued-query microtask race & HTTP async cleanup ownership (RFC §3.1, P5c):** Re-check `disposed || controller.signal.aborted` inside the microtask before invoking `origFn` (preventing immediate `fetchQuery()` + `dispose()` race); narrow/prove HTTP cleanup ownership honestly (client-observable cooperative cleanup & in-process `createRouterClient` async `finally` awaited by `dispose()`, whereas detached server-side async `finally` behind an HTTP `RPCLink`→`RPCHandler` boundary is owned by the server/transport lifecycle, with both controls added to P5c and the risk register).
  2. **Script-source deduplication across revisit `A → B → A` (RFC §3.3, P5d):** Replace single `lastScriptText` with bounded per-client `Set<string>` (`WeakMap<IslandQueryClient, Set<string>>`, FIFO/LRU cap `64`, lifetime bound to `IslandQueryClient` / `resetIslandQueryClient()`) so revisiting `A → B → A` (and switching `clientA → clientB`) hydrates each source once per client without duplication.
  3. **Standalone `deno doc --lint` 0-diagnostic declarations + per-entrypoint diagnostic-identity diff (RFC §2.1, §3.1, §4.1, §8):** Replace `SsrQueryClient extends QueryClient` (`npm:` `private-type-ref`) with a package-owned structural `SsrQueryClient` (contravariant `client: never`, `queryKey: never`, `direction: 'forward' | 'backward'`, verified 0 standalone `deno doc --lint` diagnostics & exit 0 against real `@orpc/tanstack-query@2.0.0-beta.53`), use inline structural option/client shapes on existing `/query`, `/query-client`, `/presets` entrypoints so every new subpath has `0` standalone diagnostics and every touched existing entrypoint introduces `0` new diagnostic identities compared per-entrypoint against baseline.
  4. **Recipe 2 release boundary, named recipe fixtures, S3 removal of S1 v1 alias fixtures & `run-ga-drift.ts` exit-after-finally cleanup (Recipe 2, §9, `run-ga-drift.ts:63`):** Clarify S2 JSON/Fresh-native vs S4 custom-class support in Recipe 2; name `packages/fresh/tests/type-fixtures/ssr-query-recipes_type.tsx` in S2 & S4; explicitly delete S1 v1 alias fixtures (`service-query-utils-v1-aliases_test.ts`, `service-query-utils-v1_type.ts`) in S3; move `Deno.exit()` after `try/finally` cleanup in `probes/run-ga-drift.ts`.

---

## Round 4 — 2026-11-29 (`CHANGES_REQUESTED` / `FAIL_PLAN`)

- **Reviewed commit:** `7da433ddb1ad8dbad7fe5ade60fb72abb489e8ba` (PR #2720; merge base `f9617dd7a`)
- **Evaluator:** OpenAI Codex `gpt-6.2-sol`, `reasoningEffort: xhigh` (independent separate session & different vendor family from Gemini 4 Neon author)
- **Evaluator thread:** `[use harness ## SKILL Read and follow: - .llm/harness/evaluator/plan-...](t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A810caaef-943c-4ce0-8c0b-7e46343e201b%3Adelegate-task%3Adesign-eval-2713-round-4)`

### Verbatim Summary of Round 4 Findings

- **Verdict:** `CHANGES_REQUESTED` (`FAIL_PLAN`). Confirmed **PASS** on: Research present and current, Deferred scope explicit, **JSR surface scan**, GA drift runner (`17 passed, 0 failed`, 0 leaks, 0 leftover temp maps even on failing child run), P5c lifecycle (queued-query microtask guard + loopback HTTP server `async finally` control), Recipe 2 S2/S4 split & named recipe/S1→S3 fixtures, SDK hydration getter & serializer standalone doc-lint.
- **Remaining 4 surgical items (remediating now for Round 5):**
  1. **Type-safe `SsrQueryClient` callback contract & runtime delegation adapter (RFC §3.1):** Replace `queryKey: never` / `client: never` with generic `TQueryKey extends readonly unknown[]` + structurally bounded `TClient` (rejects bogus `queryKey: string`, `client: number`, `signal: string`, tuple mismatches, and `pageParam: string` while still accepting real `@orpc/tanstack-query@2.0.0-beta.53` options and passing standalone `deno doc --lint` with 0 diagnostics); lock the explicit delegation adapter object in `createSsrQueryClient()` (replacing `Object.assign`, zero `TS2322`) and add negative callback-context fixtures alongside the positive beta.53 fixture.
  2. **Unified canonical mutation-fingerprint deduplication across newly deserialized direct-state snapshots & bounded retention lifetime (RFC §3.3, P5d):** Key BOTH direct-state props AND script-tag payloads by canonical normalized mutations fingerprint in a module-scoped per-client bounded LRU/FIFO `Set<string>` (`cap = 64`, lifetime tied to destination `IslandQueryClient` / `resetIslandQueryClient()`) so newly deserialized direct-state clones (`A1 → B → A2`) AND script-tag revisits (`A → B → A`) produce 2 mutations (never 3) while `A` remains among the 64 retained entries, and exercise newly-deserialized clones in P5d + `query-hydration-boundary_browser.ts`.
  3. **Executable F-7 diagnostic-identity comparison + align §4.2 code example with prose (RFC §4.2, §8, §9):** Replace `SsrStreamingMode` / `QueryDataSerializerOptions` cross-entrypoint aliases in §4.2's `CreateServiceQueryUtilsOptions` code block with the inline structural shapes described in its prose (verified 0 standalone diagnostics); specify an executable raw `deno doc --lint` per-entrypoint + combined diagnostic-identity `(entrypoint, code, message, file)` diff command (since `run-deno-doc-lint.ts` only outputs summary counts).
  4. **Complete S2/S3 slice boundaries (internal SDK hydration registry file + CLI closure/carrier/scaffold verification):** Name `packages/sdk/src/internal/query-client-hydration-registry.ts` (or `packages/sdk/src/query-client/_hydration-registry.ts`) as the package-internal `WeakMap` registration module shared between `query-client-factory.ts` (write) and `hydration.ts` (public read-only getter), and add CLI dependency-closure, generated-carrier/embedded-asset parity, and `deno task e2e:cli run scaffold.runtime --cleanup --format pretty` verification to S2 and S3 proving gates (since both update `NETSCRIPT_WEB_RUNTIME_EXPORTS` embedded in `packages/cli/src/kernel/templates/workspace/dependency-closure-verifier.ts`).

---

## Round 5 — 2026-11-29 (`CHANGES_REQUESTED` / `FAIL_PLAN`)

- **Reviewed commit:** `ca0b9497f493caf1facacd48b1049671c0cad8fd` (PR #2720; merge base `f9617dd7ae5262bf877618db98cf107e13e90e4a`)
- **Evaluator:** OpenAI Codex `gpt-6.2-sol`, `reasoningEffort: xhigh` (independent separate session & different vendor family from Gemini 4 Neon author)
- **Evaluator thread:** `[use harness ## SKILL Read and follow: - .llm/harness/evaluator/plan-...](t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A810caaef-943c-4ce0-8c0b-7e46343e201b%3Adelegate-task%3Adesign-eval-2713-round-5)`

### Verbatim Summary of Round 5 Findings

- **Verdict:** `CHANGES_REQUESTED` (`FAIL_PLAN`). Confirmed **PASS** on: GA drift (`17 passed, 0 failed`, 0 leaks, 0 leftover temp maps), executable F-7 `check-doc-lint-identities.ts` (cross-checkout portable, positive self-diff, shrunk-baseline negative, standalone-zero positive & negative), literal §3.1/§4.1/§4.2 standalone doc-lint & bidirectional assignability, git hygiene, Research, Deferred scope, and JSR surface scan.
- **Remaining 3 surgical items (remediating now for Round 6):**
  1. **Make the `SsrQueryClient` callback contract implementable & sound (RFC §3.1):** Unconstrained upper-bounded `TClient extends { ... }` accepted callbacks requiring `client: QueryClient & { nonexistentCapability(): number }` and failed direct `.bind(qc)` (`TS2322`) / arrow-forwarding (`TS2345`) in the adapter without `as never`. Replace with `export type SsrQueryFnClient = QueryClient` (package-owned alias matching `IslandQueryClient = QueryClient` in `@netscript/fresh/query`; verified **0 standalone `deno doc --lint` diagnostics** and **0 slow-type errors**) + `SsrQueryClient = Pick<SsrQueryFnClient, ...> & { readonly signal: AbortSignal; dispose(): Promise<void>; [Symbol.asyncDispose](): Promise<void> }`, and check in a compile fixture (`probes/ssr-query-client-contract-check.ts`, executed by `probes/run-ga-drift.ts`) exercising the adapter body (`.bind(qc)` & arrow forwarding with zero `as never`), all 4 beta.53 builders, and all 6 `@ts-expect-error` negative controls including `QueryClient & { nonexistentCapability(): number }`.
  2. **Type-tagged canonical mutation-snapshot identity exercised directly through `PrototypeBoundary`'s component effect (RFC §3.3, P5d):** Plain `JSON.stringify` with `${v}n` duplicated reordered keys (`{ a: 1, b: 2 }` vs `{ b: 2, a: 1 }` → 2 mutations) and collapsed Fresh `jsonify`-distinct `1n` vs `"1n"` into 1 mutation; `PrototypeBoundary` still used `WeakSet<object>` instead of the unified fingerprint. Replace with type-tagged canonical value serialization (sorted plain-object keys, distinct tags for `null`/`undef`/`bool`/`str`/`num` (`NaN`/`Infinity`/`-0`)/`bigint`/`date`/`url`/`regexp`/`bin`/`set`/`map`/`err`/`arr`/`obj`/`inst` + active-ancestor cycle guard), wire it directly into `PrototypeBoundary`'s `useEffect`, and exercise all controls through Preact's real component render/effect lifecycle in P5d.
  3. **Complete slice & gate inventory (RFC §9, `worklog.md`, `research.md`, `05-folder-structure.md`):** Add `deno task check:publish-assets`, `deno task check:agent-docs-prose`, and `deno task quality:cli` to S2/S3 carrier gates (matching `.github/workflows/generated-carriers.yml:34`); reconcile `worklog.md` and `research.md` to reference `probes/check-doc-lint-identities.ts` instead of count-only `run-deno-doc-lint.ts`; name `packages/fresh/src/application/query-ssr/ssr-query-client.ts` (S2) and `hydration-codec.ts` (S4) so `query-ssr/mod.ts` remains a pure re-export manifest (`05-folder-structure.md:14`); classify existing `docs/site/tutorials/live-dashboard/05-live-stream.md` as **Modify** in S5 and name all exact CLI resource-slice golden test files (`render-resource-slice_test.ts`, `generate-resource_test.ts`, `generate-resource-command_test.ts`, `resource-slice-gates_test.ts`).

---

## Round 6 — 2026-11-29 (`CHANGES_REQUESTED` / `FAIL_PLAN`)

- **Reviewed commit:** `a3d37def2795fb490d989fcdbf71c45a6aa6963d` (PR #2720; merge base `f9617dd7ae5262bf877618db98cf107e13e90e4a`)
- **Evaluator:** OpenAI Codex `gpt-6.2-sol`, `reasoningEffort: xhigh` (independent separate session & different vendor family from Gemini 4 Neon author)
- **Evaluator thread:** `[use harness ## SKILL Read and follow: - .llm/harness/evaluator/plan-...](t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A810caaef-943c-4ce0-8c0b-7e46343e201b%3Adelegate-task%3Adesign-eval-2713-round-6)`

### Verbatim Summary of Round 6 Findings

- **Verdict:** `CHANGES_REQUESTED` (`FAIL_PLAN`). Confirmed **PASS** on: `run-ga-drift.ts --orpc-version 2.0.0-beta.53` (compile fixture + **17/17 probes passing** under both sanitizers, zero leaks, zero leftover drift maps; removing all 6 `@ts-expect-error` directives produced all 6 exact type errors including the extra-client-capability rejection), provenance alignment on `check-doc-lint-identities.ts`, S1–S5 ordering/sizes (`9, 26, 17, 11, 12`), all cited existing paths, all 4 carrier tasks + `quality:cli`, `query-ssr/` pure manifest (`3→4` children, `6→8` exports), S5 `05-live-stream.md` Modify & all 4 golden tests, Research, Deferred scope, and git hygiene.
- **Remaining 5 surgical items (remediating now for Round 7):**
  1. **Reproducible §3.1 publish fixture (RFC §3.1, provenance):** Literal §3.1 snippet has signature-only `export function` declarations (`TS2391` on `deno check` / `deno publish --dry-run` under `strict` + `isolatedDeclarations`). Check in a complete publish fixture (`probes/publish-fixture/{deno.json,mod.ts,ssr-query-client.ts,_internal.ts}`) carrying the exact §3.1 types + cast-free adapter + typed `withSsrQueryClient` body, run `deno doc --lint`, `deno check --no-lock`, and `deno publish --dry-run --allow-dirty` on it inside `probes/run-ga-drift.ts`, and explicitly distinguish the signature-only §3.1 snippet (doc-lint only) from the complete checked-in publish fixture (doc-lint + strict/isolatedDeclarations check + publish dry-run) in RFC & provenance.
  2. **Callback `context.client` lifecycle boundary (RFC §3.1, P5c):** A `QueryClient` captured from `queryFn({ client })` could still call `client.getQueryCache().build(client, ...).fetch(...)` after `ssrClient.dispose()`. Guard `queryCache.build`, every built `Query`'s `.fetch(...)`, and `mutationCache.build` on the private `qc` (in addition to `defaultQueryOptions` + all 9 execution methods), document the exact callback-client lifecycle guarantee in RFC §3.1, and prove both post-dispose `capturedClient.getQueryCache().build(...)` AND post-dispose `prebuiltQuery.fetch(...)` (including raw `queryFn` override) execute 0 callbacks and add 0 cache entries in Probe P5c.
  3. **Real script-only P5d proof, script refresh/remount semantics & custom-class mutation equality (RFC §3.3, P5d):**
     - Read `<script id>` text during render when `props.state === undefined` and memoize JSON parse on `rawScriptText` (zero synthetic `scriptRevision` prop!), explicitly specifying that script-only boundaries pick up updates on mount/remount OR re-render (Fresh `<Partial>` swaps). Test **dedicated fresh-client script-only controls** in P5d — BOTH mounted boundary with stable `scriptId` (`1 → 2 → 2` on A → B → A) AND remount (`1 → 2 → 2`) — so disabling script reads immediately fails P5d!
     - Settle custom-class equality: support registered Phase B `QueryDataSerializerHandler` (`["handler", key, encode(handler.serialize(obj))]`), `toJSON()` (`["inst-json", ctorName, encode(obj.toJSON())]`), and public enumerable-property DTO classes (`["inst", ctorName, sortedOwnEntries]`), while falling back to per-instance opaque identity (`WeakMap<object, number>` → `["opaque-inst", ctorName, id]`) for zero-enumerable-key `#private`-only classes without `toJSON()` or a registered handler so two distinct private-field instances NEVER collapse to 1 mutation (while repeated effects on the same instance still deduplicate to 1), and document this exact boundary in RFC §3.3 + test all 3 cases in P5d.
  4. **Declaration-level F-7 diagnostic identities (`probes/check-doc-lint-identities.ts`):** Include the source declaration snippet printed by `deno doc --lint` (stripping volatile line numbers) in `DiagnosticIdentity` & `identityKey` so moving `missing-jsdoc` from `export function a()` to `export function b()` in the same file exits `1` while line-number shifts exit `0`; add an executable `--self-test` control (run in `run-ga-drift.ts` / pre-commit verification) proving both same-file declaration swap failure and line-shift stability.
  5. **New-subpath package README & CHANGELOG inventory (RFC §9, `05-folder-structure.md:116`):** Add `packages/fresh/README.md` (Modify) & `packages/fresh/CHANGELOG.md` (Create `(new)`, since `packages/fresh/CHANGELOG.md` does not yet exist on `origin/main`) to S2 (28 files < 30), and `packages/sdk/README.md` + `packages/sdk/CHANGELOG.md` (Modify) + `packages/sdk/tests/readme-doctest_test.ts` gate to S3 (19 files < 30).

---

## Round 7 — Independent DESIGN-EVAL (`FAIL_PLAN` / `CHANGES_REQUESTED`)

- **Evaluator:** OpenAI Codex (`gpt-6.2-sol`, `reasoningEffort: xhigh`), separate session & vendor family from Gemini 4 Neon author
- **Evaluator Thread:** `[You are the independent DESIGN-EVAL / PLAN-EVAL evaluator (Round 7) f...](t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A810caaef-943c-4ce0-8c0b-7e46343e201b%3Adelegate-task%3Adesign-eval-2713-round-7)`
- **Evaluated Head:** `1fdfafeb1ce7c7f33e0e0ff853a5b01cf57cd31c` (merge base `f9617dd7ae5262bf877618db98cf107e13e90e4a`)
- **Verdict:** `CHANGES_REQUESTED` (`FAIL_PLAN` in harness)
- **What Passed:**
  - `run-ga-drift.ts --orpc-version 2.0.0-beta.53`: exit `0` across all 6 stages, **17 passed, 0 failed**, zero sanitizer leaks.
  - Standalone 4-file copy of `probes/publish-fixture/`: `deno doc --no-lock --lint ./mod.ts`, `deno check --no-lock ./mod.ts ./ssr-query-client.ts`, `deno publish --no-lock --dry-run --allow-dirty` all exit `0` (0 doc diagnostics, 0 slow-type errors).
  - P5d mounted & remounted `1 → 2 → 2` sequences, both cross-channel directions, all three `#private` controls, and handler-over-`toJSON()` precedence control all passed.
  - §9 inventory matched `git ls-tree -r --name-only origin/main` and ordered slice dependencies; S2 (28 files incl. existing Fresh README + new CHANGELOG), S3 (19 files incl. both existing SDK docs + README doctest gate); 3-dot git hygiene & AP-26 clean.
- **3 Surgical Blocking Findings Remediated for Round 8:**
  1. **§3.1 retained cache & mutation handles after disposal (`probes/publish-fixture/ssr-query-client.ts`, P5c, RFC §3.1):** `QueryCache.add()`, `MutationCache.add()`, and retained `Mutation.execute()` were still usable after `dispose()` and after parent abort. Guarded `QueryClient.{invalidateQueries,resetQueries,setQueryData,setQueriesData,resumePausedMutations,mount,setDefaultOptions,setQueryDefaults,setMutationDefaults,defaultMutationOptions}`, `QueryCache.{build,add,onFocus,onOnline}`, `MutationCache.{build,add,runNext,resumePausedMutations}`, retained `Query.{fetch,setData,setState,setOptions,addObserver,onFocus,onOnline}` (with internal cancel bracketing on `cancel`/`cancelQueries`), and retained `Mutation.{execute,continue,setOptions,addObserver}` (wrapping `mutationFn` with sync+microtask abort check + `inFlight` tracking); imported `probes/publish-fixture/{mod.ts,_internal.ts}` directly into P5c (zero prototype duplication) and proved all retained-handle & cache-add controls fail closed after BOTH `dispose()` and parent abort, plus `withSsrQueryClient` error propagation & cache clearing.
  2. **§3.3 malformed-script contract in P5d (RFC §3.3, P5d):** Fresh clients given script text `{` threw `SyntaxError` and `null`/`false` completed silently instead of `TypeError`. Distinguished absent `<script>` (no-op) from present `<script>`, wrapped `JSON.parse` failures into `TypeError` with `{ cause }`, validated non-null plain object in `prepareDehydratedState`, replaced falsy `if (!resolvedState)` with discriminated `{ present: true; value } | { present: false }`, and added 14 fresh-client script-only + 6 falsy direct-prop negative controls + absent-script no-op in P5d confirming `TypeError` and `[0, 0]` caches on every malformed case.
  3. **Enclosing declaration in F-7 identity checker (`probes/check-doc-lint-identities.ts`):** Moving `missing-jsdoc` from `A.dup` to `B.dup` (both `readonly dup: string;`) exited `0`. Upgraded `DiagnosticIdentity` & `identityKey` to `(entrypoint, code, file, enclosing, declaration, message)` via TypeScript lexical enclosing-scope resolution at `(file, line, col)` (handling single-line & multi-line headers, generic `extends Base<{...}>`, nested namespaces/classes/interfaces/members, comments/strings/templates/regexes), added the `A.dup -> B.dup` swap + line-shift + same-scope multiset overload controls to `--self-test`, and verified real `packages/sdk` snapshot populates `enclosing` (`interface DurableStreamProducerOptions`, `<module>`, `interface CacheProvider`).

---

## Round 8 — Independent DESIGN-EVAL (`FAIL_PLAN` / `CHANGES_REQUESTED`)

- **Evaluator:** OpenAI Codex (`gpt-6.2-sol`, `reasoningEffort: xhigh`), separate session & vendor family from Gemini 4 Neon author
- **Evaluator Thread:** `[You are the independent DESIGN-EVAL / PLAN-EVAL evaluator (Round 8) f...](t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A810caaef-943c-4ce0-8c0b-7e46343e201b%3Adelegate-task%3Adesign-eval-2713-round-8)`
- **Evaluated Head:** `6cbe61ab766831dfe5a6f3173fd16f1c81da7495` (merge base `f9617dd7ae5262bf877618db98cf107e13e90e4a`)
- **Verdict:** `CHANGES_REQUESTED` (`FAIL_PLAN` in harness)
- **What Passed:**
  - `run-ga-drift.ts --orpc-version 2.0.0-beta.53`: exit `0` across all 6 stages (`17 passed, 0 failed`, 0 sanitizer leaks).
  - Standalone 4-file copy of `probes/publish-fixture/`: `deno doc --lint`, `deno check`, `deno publish --dry-run` all exit `0` (0 diagnostics, 0 slow types).
  - Retained-handle reinsertion & post-closure execution controls passed (`[0, 0]` caches, 0 callbacks); `withSsrQueryClient` preserved thrown error identity and cleared caches.
  - P5d absent/malformed/falsy script controls and mixed valid/invalid atomic payloads passed (`TypeError`, `[0, 0]`).
  - F-7 line-shift (`0`), ASCII `A.dup -> B.dup` (`1`), same-scope duplicate (`1`), real `packages/sdk` positive (`0`) & negative (`1`), and 3-dot git hygiene + AP-26 all passed.
- **4 Surgical Blocking Findings Remediated for Round 9:**
  1. **§3.1 same-turn `Query.setState()` + `Query.invalidate()` / `Query.reset()` (`probes/publish-fixture/ssr-query-client.ts`, P5c, RFC §3.1):** Replaced async `internalCancelDepth` (which stayed positive across `await`) with strictly synchronous per-query `internalCancelingQuery` inside `query.cancel()` + synchronous `inAbortDispatch` around `controller.abort()`, guarded `query.invalidate()` (suppressing mutation without throwing out of Web `EventTarget` dispatch during `@orpc/tanstack-query`'s `liveQuery`/`streamedQuery` `listenAbort` callback, and throwing `abortReason()` on all direct post-closure calls) and `query.reset()`, and added same-turn post-`parent.abort()` / post-`dispose()` `setState()`/`invalidate()`/`reset()` controls in P5c Control 2d-iii(d).
  2. **§3.1 paused same-scope mutation disposal stall (`probes/publish-fixture/ssr-query-client.ts`, P5c, RFC §3.1):** Added `networkMode: 'always'` + closure-disabled `retry`, unblocked `mutationCache.canRun()` when closed, and added internal `drainPausedMutations()` calling each paused mutation's private `origContinue` on `onParentAbort`, `deadlineTimer`, `dispose()`, and `mutationCache.runNext` so queued paused mutations reject immediately with `abortReason()` and **0** `mutationFn` calls while `dispose()` clears both caches to `[0, 0]` and resolves cleanly; added same-scope paused-mutation disposal control in P5c Control 2d-iii(e).
  3. **§3.3 non-plain direct-state envelope (`probes/v2-tanstack-query-ssr-probes.ts` P5d, RFC §3.3):** Applied existing `isPlainRecord(state)` (`Object.prototype` or `null`) at the top of `prepareDehydratedState` and added direct-prop class-instance / `Date` / `Map` envelope negative controls in P5d proving `TypeError` and `[0, 0]` caches.
  4. **Unicode TypeScript identifiers in F-7 scope resolver (`probes/check-doc-lint-identities.ts`):** Upgraded all scope regexes & lexer word recognition from ASCII `[A-Za-z_$][\w$]*` / `\b` to Unicode `[\p{ID_Start}_$][\p{ID_Continue}$\u200C\u200D]*` with Unicode lookarounds (`(?<![\p{ID_Continue}$])` / `(?![\p{ID_Continue}$])`, `/u` flag) and added Control 3c (`Équipe.dup -> École.dup` & `Café.dup -> Thé.dup`) to `--self-test`.

---

## Round 9 — Independent DESIGN-EVAL (`FAIL_PLAN` / `CHANGES_REQUESTED`)

- **Evaluator:** OpenAI Codex (`gpt-6.2-sol`, `reasoningEffort: xhigh`), separate session & vendor family from Gemini 4 Neon author
- **Evaluator Thread:** `[You are the independent DESIGN-EVAL / PLAN-EVAL evaluator (Round 9) f...](t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A810caaef-943c-4ce0-8c0b-7e46343e201b%3Adelegate-task%3Adesign-eval-2713-round-9)`
- **Evaluated Head:** `be783ace3dc6f6a1ab7f11de7ba15cc262277627` (merge base `f9617dd7ae5262bf877618db98cf107e13e90e4a`)
- **Verdict:** `CHANGES_REQUESTED` (`FAIL_PLAN` in harness)
- **What Passed:**
  - `run-ga-drift.ts --orpc-version 2.0.0-beta.53`: exit `0` across all 6 stages (`17 passed, 0 failed`, 0 sanitizer leaks).
  - Standalone 4-file copy of `probes/publish-fixture/`: `deno doc --lint`, `deno check`, `deno publish --dry-run` all exit `0`.
  - Same-turn post-`parent.abort()` & post-`dispose()` `setState()`, `invalidate()`, `reset()` controls passed; default same-scope paused mutation drained cleanly to `[0, 0]`.
  - P5d non-plain class-instance, `Date`, and `Map` envelopes threw `TypeError` with `[0, 0]`; plain & null-prototype envelopes hydrated cleanly.
  - F-7 line-shift (`0`), ASCII & literal Unicode swaps (`1`), same-scope duplicate (`1`), full real `packages/sdk` positive (`0`) & injected `missing-jsdoc` (`1`), 3-dot git hygiene & AP-26 all passed.
- **3 Surgical Blocking Findings Remediated for Round 10:**
  1. **§3.1 cancellation-subscriber write & reentrant `dispose()` (`probes/publish-fixture/ssr-query-client.ts`, P5c, RFC §3.1):** Replaced async IIFE `disposePromise = pending` (which ran `qc.cancelQueries()` before assigning `disposePromise`) with deferred-promise allocation assigning `disposePromise` BEFORE `dispatchAbort()` and `qc.cancelQueries()`, and replaced `internalCancelingQuery` with single-use `pendingCancelRevertQuery` armed only for `revert === true` and consumed to `null` BEFORE invoking `origSetState(...)` so synchronous `QueryCache`/`QueryObserver` subscribers notified during cancellation fail closed on `setState()` and receive the exact same `Promise` (`===`) on reentrant `dispose()`; added both subscriber controls in P5c Control 2d-iii(e)(i)–(ii) and S2.
  2. **§3.1 offline/unfocused paused mutation contract (`probes/publish-fixture/ssr-query-client.ts`, P5c, RFC §3.1):** Explicitly defined and enforced supported SSR mutation options (`networkMode: 'always'` or omitted; `retry: false | 0` or omitted) via `assertSupportedSsrMutationOptions` across `mutationCache.{build,add}`, `mutation.{setOptions,execute,continue}`, and `qc.{setDefaultOptions,setMutationDefaults,defaultMutationOptions}` — rejecting browser pause options (`'online'`/`'offlineFirst'`) and mutation retries with `TypeError` before building/adding/executing (0 cached mutations), while verifying same-scope paused mutations & offline/unfocused paused queries settle cleanly on `dispose()` even when `onlineManager.setOnline(false)` and `focusManager.setFocused(false)` in P5c Control 2d-iii(e)(iii).
  3. **TypeScript Unicode escape sequences in F-7 scope resolver (`probes/check-doc-lint-identities.ts`):** Added lexer handling consuming `\uXXXX` and `\u{X...}` as single decoded Unicode code points BEFORE `{`/`}` brace tracking (plus astral surrogate-pair support & `decodeTsIdentifierEscapes` in `extractScopeLabel`), and added Control 3d (`\u00c9quipe.dup -> \u00c9cole.dup` & `\u{c9}quipe.dup -> \u{c9}cole.dup`) to `--self-test`.

---

## Round 10 — Independent DESIGN-EVAL (`FAIL_PLAN` / `CHANGES_REQUESTED`)

- **Evaluator:** OpenAI Codex (`gpt-6.2-sol`, `reasoningEffort: xhigh`), separate session & vendor family from the Gemini 4 Neon author
- **Evaluator Thread:** `[You are the independent DESIGN-EVAL / PLAN-EVAL evaluator (Round 10) f...](t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A810caaef-943c-4ce0-8c0b-7e46343e201b%3Adelegate-task%3Adesign-eval-2713-round-10)`
- **Evaluated Head:** `36db7dabf357437c77499da55da6cf6bc3dfd7ee` (merge base `f9617dd7ae5262bf877618db98cf107e13e90e4a`)
- **Verdict:** `CHANGES_REQUESTED` (`FAIL_PLAN` in harness)
- **What Passed:** All 3 Round 9 remediations across 24 stress runs & 8 mutation option entry points (`QueryCache` cancellation-subscriber write rejection, `QueryObserver` reentrant `dispose()` `===` promise identity, offline/unfocused paused-mutation drain & option rejection, ASCII + literal Unicode + `\uXXXX` + `\u{X}` + astral Unicode F-7 swaps, real SDK 17 entrypoints + injected `missing-jsdoc`), 6-stage `run-ga-drift.ts` 17/17 PASS, standalone 4-file `publish-fixture`, 3-dot git hygiene & AP-26.
- **3 Surgical Blocking Findings Remediated for Round 11:**
  1. **§3.1 `Query.removeObserver()` teardown inside abort listener:** Bracket `query.removeObserver` (and audit every `#retryer.cancel` call in `query.ts`) with the single-use `pendingCancelRevertQuery` + `inAbortDispatch` guard so unsubscribing the last `QueryObserver` inside `ssr.signal`'s abort listener succeeds during both `dispose()` and `parent.abort()` while subscriber writes stay rejected; add both controls to P5c & S2. → `drift.md` #41.
  2. **§3.1 `retryDelay` on SSR mutations & closed queries:** Reject `retryDelay !== undefined` on SSR mutations (default `retryDelay: 0` internally) across all mutation option entry points and wrap query `retryDelay` functions to return `0` when closed, so TanStack's pre-`shouldRetry` `retryDelay` evaluation can never throw or stall disposal; add regression controls to P5c & S2. → `drift.md` #42.
  3. **Sync baseline to `origin/main` (`13b390609`, incl. `#2723` & `#2724`):** Merge `origin/main`, inspect the SDK transport changes, and update `research.md`, the RFC, and S3 invariants (transport invocation, GET partitioning, `no-store` deduplication). → `drift.md` #43 (synced to `a5eb5e661`).

---

## Round 11 — Run 1 interrupted (no verdict)

- **Evaluator:** OpenAI Codex (`gpt-6.2-sol`, `reasoningEffort: xhigh`), separate session.
- **Evaluator Thread:** `[DESIGN-EVAL #2713 Round 11](t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A4af2e676-2351-496b-891d-a21120507d2a%3Adelegate-task%3Adesign-eval-2713-round-11)`
- **Evaluated Head:** `6b15ae2f7250def4b957c97ac534bb69e4442d50` (merge base `a5eb5e661373af2d78d26b7458dd9981f6575aff`)
- **Outcome:** No verdict. The provider terminated the session (`This content was flagged for possible cybersecurity risk ...`) right after the evaluator printed P1f's synthetic credential-shaped redaction literals.
- **Reported before termination:** all 6 `run-ga-drift.ts` stages passed (17/17 under both sanitizers); the standalone 4-file `publish-fixture` passed `doc --lint`, `check`, and `publish --dry-run`; `git diff --exit-code origin/main...HEAD -- packages/ plugins/ deno.json deno.lock` exited `0`.
- **Evaluator's additional controls (not a verdict; reproduced by the author):** 5 of 9 failed on `6b15ae2f7`:
  1. Last-observer unsubscribe inside the abort listener threw after a non-manual `setData()` marked the in-flight query `idle` (both `dispose()` and `parent.abort()`). → `drift.md` #44.
  2. A drained paused scoped mutation ran `onError`/`onSettled` after closure. → `drift.md` #45.
  3. A retry `sleep()` timer (60 s `retryDelay`) stayed pending after `dispose()`, both with and without the user `retry` callback aborting the parent. → `drift.md` #46.
- **Next:** a fresh Round 11 DESIGN-EVAL session against the remediated head; the author's fixes are claims for that session to verify, not a verdict.

---

## Round 11 — Run 2 interrupted (no verdict)

- **Evaluator:** OpenAI Codex (`gpt-6.2-sol`, `reasoningEffort: xhigh`), separate session.
- **Evaluator Thread:** `[DESIGN-EVAL #2713 Round 11b](t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A246386f8-2b77-4b54-84d7-cf214a1b41b6%3Adelegate-task%3Adesign-eval-2713-round-11b)`
- **Evaluated Head:** `9d14a3591bf9836d32dc7b5297597b8669519f35` (merge base `a5eb5e661373af2d78d26b7458dd9981f6575aff`)
- **Outcome:** No verdict; the provider's content filter terminated the session again (this time while it was writing guard-bypass style controls and searching tooling for private/downstream references).
- **Reported before termination:** all 6 `run-ga-drift.ts` stages passed (17/17); the standalone fixture and the literal §3.1 signatures passed their checks; `#2723`/`#2724` commits are ancestors of `origin/main`; `git diff --check` flagged a trailing blank line at EOF in `drift.md` and `plan-eval.md` (fixed).
- **Evaluator's additional controls (not a verdict; reproduced by the author):** 16 of 20 passed. Failures:
  1. Observers did not receive the abort reason as RFC §3.1 claimed (query reverted to `pending`/`idle`; running mutation settled `success`). The claim was wrong; corrected. → `drift.md` #50.
  2. A `mutationFn` replaced inside `onMutate` ran after disposal. → `drift.md` #49.
  3. `behavior.onFetch` and a `fetch`-notification subscriber could reintroduce a retry. → `drift.md` #48.
- **Author follow-up found while fixing:** in-flight `fetchQuery` rejected with TanStack's `CancelledError` rather than the closure reason. → `drift.md` #51.

---

## Round 11 — Run 3 (`FAIL_PLAN` / `CHANGES_REQUESTED`)

- **Evaluator:** Gemini 4 Neon via OpenCode `openrouter/google/gemini-4-neon` (`xhigh`), separate session; owner-chosen route (`worklog.md`, Owner Evaluator-Route Override). Changes under review generated by Claude Opus 5.5.
- **Evaluator Thread:** `[DESIGN-EVAL #2713 Round 11c](t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3Aa3631b94-5e5d-46f8-b76c-2342d0dd93eb%3Adelegate-task%3Adesign-eval-2713-round-11c)`
- **Evaluated Head:** `6b0011d85779c85be92561acf8a8bbe6cdb6db00` (merge base `a5eb5e661373af2d78d26b7458dd9981f6575aff`)
- **Verdict:** `CHANGES_REQUESTED` (`FAIL_PLAN` in harness)
- **What Passed:** 6-stage `run-ga-drift.ts` (17/17, both sanitizers, 0 leftover maps); standalone 4-file `publish-fixture` (`doc --lint` 0, `check` 0, `publish --dry-run` 0 slow types); literal §3.1 snippet `doc --lint` 0; zero workspace diff; `git diff --check` clean; AP-26 clean. Claim 1 (teardown + `#retryer` audit) PASS; claim 3 rationale PASS (judged superior to closure-aware `retryDelay`); claim 5 (`#2723`/`#2724`) PASS.
- **4 Blocking Findings Remediated for Round 12:**
  1. **Frozen option objects** broke the read-time Proxies (invariant `TypeError`, unhandled rejection from a paused mutation on `dispose()`, frozen external `Mutation` rejected). → `drift.md` #53.
  2. **Behavior-installed `fetchFn`** was not tracked or deferred, did not see the combined signal, and the fixture used an `as unknown as` cast that fails `quality:scan`. → `drift.md` #54.
  3. **F-1:** `ssr-query-client.ts` was 1,017 LOC against RFC §8's ~180 LOC claim; splitting it would push S2 to 30 files. → `drift.md` #55.
  4. **Closure rejections incomplete:** an in-flight refetch with prior data resolves with that data (undocumented); retained `query.fetch` and `refetchQueries(..., { throwOnError: true })` rejected with raw `CancelledError`; queued work under same-turn `parent.abort()` + `dispose()` got `dispose()`'s reason. → `drift.md` #56.
- **Non-blocking polish applied:** stale resume metadata in `plan.md`/`context-pack.md`; early deadline-timer/parent-listener cleanup; `persister` unsupported note. → `drift.md` #57.

---

## Round 12 — Independent DESIGN-EVAL (`PASS_PLAN` / `PASS`)

- **Evaluator:** Gemini 4 Hydrogen via OpenCode `openrouter/google/gemini-4-hydrogen` (`xhigh`), separate session; owner-instructed route (`worklog.md`, Owner Evaluator-Route Instruction). Changes under review generated by Claude Opus 5.5.
- **Evaluator Thread:** `[DESIGN-EVAL #2713 Round 12](t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A04d1f9f8-a6ca-4486-b7a4-2bb2ef2c6a54%3Adelegate-task%3Adesign-eval-2713-round-12)`
- **Evaluated Head:** `790bf3ac06234a359a001957fb597eec7b8ca3a0` (merge base `a5eb5e661373af2d78d26b7458dd9981f6575aff`)
- **Verdict:** `PASS` (`PASS_PLAN` in harness). **Blocking findings: none.**
- **What Passed:** 6-stage `run-ga-drift.ts` (17/17 under both sanitizers, 0 leftover maps); standalone 6-file `publish-fixture` (`doc --lint` 0, strict+isolatedDeclarations `check` 0, `publish --dry-run` 0 slow types); literal §3.1, §4.1, §4.2 Phase A/B excerpts `doc --lint` 0; `scan-code-quality.ts` 0 findings; all fixture files ≤ 500 LOC and `check-doctrine.ts` 0 F-1/F-16 findings; F-16 baselines confirmed; slice sizes S1 9, S2a 16, S2b 20, S3 19, S4 11, S5 12 (all < 30, ordered, 41 cited paths present); independent adversarial reproductions of all 4 Round 11 claims; 5/5 single-fix reversions fail P5c; zero workspace diff; `git diff --check` clean; AP-26 clean.
- **Non-blocking polish:**
  1. Stale pre-split `query-ssr/` child counts (`3 → 4`) and `28 files` prose in the RFC §3 file list, the S4 row, and run notes. → Applied post-PASS (text only).
  2. Frozen options passed directly to `fetchInfiniteQuery`/`infiniteQuery`/`prefetchInfiniteQuery`/`ensureInfiniteQueryData` throw because TanStack itself sets `options._type = 'infinite'` on the argument (same as a bare `QueryClient`). → Matches upstream; left to S2a (cloning in the four adapter wrappers if wanted).
