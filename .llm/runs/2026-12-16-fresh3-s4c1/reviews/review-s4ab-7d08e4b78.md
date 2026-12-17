# RFC 0017 S4a + S4b Independent IMPL-EVAL (Neon)

- **Date:** 2026-12-16
- **Evaluator:** Neon (independent read-only review of exact Git objects and integrated receipts)
- **Repository / Worktree:** `/home/agent/projects/netscript/worktrees/fix-fresh3-s1a-stream-catalogs`
- **Inspected Git Objects:**
  - **Base:** `56e236048` (corrected S2 + S3 stack)
  - **S4a range:** `56e236048..d76581589` (`419a85dca`, `5735dbfaa`, `ae777866b`, `d76581589`; 40 paths: 38 code/corpus + 2 run records)
  - **S4b range:** `d76581589..7d08e4b782307033b365d8713b10bc4a933cec36` (`b9504db6c`, `48f110090`, `7d08e4b78`; 30 paths: 28 test/fixture + 2 run records)
  - **Evidence addendum:** `606f300274d08d1f8d82260efc50d41141b745b8` (`.llm/runs/2026-12-16-fresh3-s4b/worklog.md`)
- **Authoritative Spec:** `rfcs/0017-fresh3-unified-web-runtime.md` (at `606f30027`)

---

## Verdicts

| Slice | Range | Verdict | Basis |
| --- | --- | --- | --- |
| **S4a** | `56e236048..d76581589` | **PASS** *(conditional on S4b browser fix + S4c-1/S4c-2 before consumer rollout)* | All RFC 0017 S4a source, type, cancellation, watcher, compat-facade, and corpus deliverables verified by code inspection; standalone S4a browser gate was pre-blocked by the shared workspace Preact 10/11 peer split and is verified green jointly at `7d08e4b78`. |
| **S4b** | `d76581589..7d08e4b78` | **PASS** | All 9 fixtures, 2 harness helpers, and 6 runners consolidated without weakening browser assertions; no-op telemetry stub deleted; root-cause Preact peer split fixed and regression-tested; shared-workspace browser gate moved from **2/11** to **11/11** at `7d08e4b78`. |

**Actionable blockers for S4a/S4b:** None inside S4a or S4b scope.
**Hard integration / release blockers before consumer or CLI rollout:** See [Remaining Integration Conditions](#remaining-integration-conditions).

---

## Provenance Separation: Code Inspection vs. Run Evidence

### 1. Direct Read-Only Code & Git Inspection (Performed by Neon)
- Inspected exact diffs for `56e236048..d76581589`, `d76581589..7d08e4b78`, and `606f30027`, plus full source at `7d08e4b78` for `fresh-compat.ts` (both), `runtime/server/{mod,define-fresh-app,stream,stream_test}.ts`, `builders/define-page/navigation/{link.tsx,mod.ts}`, `form/{_internal/prop-types,field-descriptors/{aria-data,descriptor}}.ts`, `route/{manifest,types}.ts`, `vite/vite.ts`, `tests/_fixtures/{vite-runtime,browser-runtime}.ts`, `tests/query-ssr-isolation_test.tsx`, `tests/defer-island-client-bundle_test.ts`, `packages/fresh/{mod.ts,deno.json,package.json}`, root `deno.json`, `deno.lock` peer entries, and CLI closure/scaffold registries (`scaffold-workspace-packages.ts`, `netscript-web-runtime-closure.ts`, `jsr-specifiers.ts`, `scaffold-packages.ts`).
- Ran zero builds, test suites, browser runs, Docker containers, or working-tree edits.

### 2. Run Provenance (Recorded Logs & Receipts Inspected, Not Re-Executed)
- **Integrated S4a (`d76581589`):** `.llm/tmp/fresh3-s4a-integrated/` holds only `join.log` (cherry-pick replay onto `56e236048`). No standalone integrated gate receipts were recorded at `d76581589`; pre-integration S4a receipts cited in `s4a/worklog.md` belong to earlier local branch commits (`e231e2b51`, `0eff8e571`, `dbaac9744` on base `01e626641`), including the Preact `10.29.8`/`11.2.0` focused matrix and the pre-existing `2/11` browser failure.
- **Integrated S4a+S4b (`7d08e4b782307033b365d8713b10bc4a933cec36`):** `.llm/tmp/fresh3-s4b-integrated/` contains:
  - **5 `run-gate.ts` JSON receipts** (verified `actualGitHead === 7d08e4b782307033b365d8713b10bc4a933cec36`, `exitCode === 0`, `outcome === "PASS"`, JSON matches `.log`, and `requestHash` matches `606f30027`):
    - `fresh-browser` (`315f696e8879dcc0...`) — 11/11 passed across 8 browser files in 3m02s (stdout 10,174 B, SHA-256 `6e694d82f15a5cd9...`).
    - `quality-gate` (`beb75197fda5bd0b...`) — PASS.
    - `deps-check` (`e6c77297e8ce43de...`) — PASS.
    - `assets-barrel` (`23f1c3f645fdc169...`) — PASS.
    - `mcp-export-corpus` (`0d46cb8a0b8c9fcd...`) — PASS.
  - **5 raw member task logs** (paired with `fresh.sha` = `7d08e4b78...`, not wrapped in `run-gate.ts` JSON):
    - `fresh-check.log` (all 17 subpaths + 2 type fixtures + `check:streams-types`), `fresh-lint.log` (216 files), `fresh-fmt:check.log` (220 files), `fresh-test.log` (382 passed, 6 steps, 0 failed), `fresh-publish:dry-run.log` (`Success Dry run complete`).
- **Pre-integration S4b probes** (`288/288` Vite resolve parity across all 9 configs, 803 B Query SSR body vs 15 B base, single Preact `10.29.8` core across all 4 production fixture bundles, and negative control `vite-runtime_test.ts` failing red on S4a base) are documented in `s4b/worklog.md` on the pre-integration S4b commits (`b37037493` -> `da6313f3d` -> `235a0492d`), whose Fresh tree matches the integrated commit per `606f30027`.

---

## Focused Assessment

### 1. Preserved Bindings (S4a)
- **Complete isolation verified:** `git grep` at `7d08e4b78` confirms zero `'fresh'`, `'fresh/runtime'`, or `'@fresh/'` imports remain anywhere in `packages/fresh/` outside `deno.json`, `src/internal/fresh-compat.ts`, `src/runtime/server/fresh-compat.ts`, and `tests/_fixtures/vite-runtime.ts`. All 20 `src/` importers (15 prod + 5 test; 3 more than the RFC's 17 count, explicitly recorded in `s4a/drift.md`) and all 9 fixture entrypoints route through the facades.
- **Browser/server split justified:** Keeping `Head`, `IS_BROWSER`, and `Partial` in `src/internal/fresh-compat.ts` (`'fresh/runtime'`) and `App`, `FreshConfig`, `HttpError`, `Middleware`, `RouteConfig`, and `staticFiles` in `src/runtime/server/fresh-compat.ts` (`'fresh'`) avoids dragging `@fresh/core/src/app.ts` (131 modules vs 13) into browser-safe `@netscript/fresh/query` and `@netscript/fresh/defer/island`. `query-ssr-isolation_test.tsx` enforces zero `node:`, `/fresh-runtime/`, and `/@fresh/core/.../src/app.ts` edges.
- **Root export freeze (`F-5`):** `packages/fresh/mod.ts` retains exact `+0` delta (5 symbols), enforced by `root-surface-freeze_test.ts` (PASS in `fresh-test.log`).
- **Constructor & runtime identity:** `defineFreshApp` continues to construct and return Fresh 2 `App` (`app instanceof App`), `HttpError` keeps Fresh 2 class identity, and `createDefine` on `@netscript/fresh/server` re-exports `@netscript/fresh-runtime`'s exact `createDefine` (identity + Fresh 3 runtime handler test + Fresh 2 app test + `/admin` `fsRoutes` test in `define-fresh-app.test.ts`).

### 2. Native Props (S4a)
- **Anchor attributes (`navigation/link.tsx` + `link_test.tsx`):** Migrated `FreshLinkAttributes` from `JSX.HTMLAttributes<HTMLAnchorElement>` to `Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'role'>` with the exact 15-member `FreshLinkAriaRole` union specified in RFC 0017. `link_test.tsx` checks exact set equivalence in both directions (`satisfies` + `Exclude<..., ...> extends never`) and verifies JSX forwarding of `href`, `role`, `target`, `rel`, `download`, explicit `'f-client-nav': false`, and default `'f-client-nav': true`.
- **Form control props (`form/_internal/{prop-types,descriptor-types}.ts`, `field-descriptors/{descriptor,aria-data}.ts`, `control-props-element-assignability_test.tsx`):** Removed `type`, `list`, and the 135-line `role` union from `ControlProps`; added `const TOverrides extends Record<string, unknown> = Record<never, never>` on the interface, factory, and `mergeControlProps`. Tests confirm 0-arg `<input>`, `<select>`, `<textarea>`, literal retention (`'email'`, `'addresses'`, `'listbox'`), negative rejection of `{ type: 42 }` against `InputHTMLAttributes<HTMLInputElement>`, and runtime preservation of composed `aria-describedby`, `data-field-path`, `required`, and `defaultValue`.
- **No residual `JSX.*` conflict in `route/types.ts`:** Verified `route/types.ts:85` `FreshLinkAttributes` is a plain structural interface independent of Preact `JSX.*`.

### 3. Cancellation & Peer-Resolution Changes (S4a + S4b)
- **Locked-stream cancellation (`runtime/server/stream.ts` + `stream_test.ts`):**
  - Replaces direct `renderStream.cancel()` (which threw `TypeError: Cannot cancel a locked ReadableStream` once `Response` / a consumer locked the stream) with `forwardStream(..., { highWaterMark: 0 })` owning a single lazy reader (`source.getReader()` on first `pull`).
  - Request `abort()` closes `destination` (settling pending reads as `{ done: true }`), detaches the listener, aborts the internal `producer` `AbortController` passed to `renderToReadableStream`, cancels via `reader.cancel(reason)` (or `source.cancel(reason)` pre-pull), and releases the lock in `finally`.
  - Consumer `reader.cancel()` follows the same cleanup path and detaches the abort listener so later aborts are no-ops.
  - All 7 tests (including real Preact `<Suspense>` under both request abort and consumer cancel, async cancel failure forwarded to `onError`, and EOF/error lock release) are concrete and non-trivial.
  - *Minor non-blocking notes:* (a) with a custom `options.renderer` and un-aborted `options.signal`, consumer `reader.cancel()` does not suppress `onAllReady` because `producer` is `undefined`; (b) in `abort()`, a rejected cleanup when `options.onError` is omitted is silently dropped rather than falling back to `console.error` (unlike line 166). Neither affects normal `renderToReadableStream` or `onError` callers.
- **Route discovery & Vite watcher ignores (`route/manifest.ts`, `vite/vite.ts`):**
  - `IGNORED_DIRECTORIES` adds `'.output'`; `isRouteSourcePath` checks every directory segment so nested `.output` and `_fresh` are excluded from discovery, watch relevance, and disk binding while authored siblings like `.output-preview` remain included.
  - `createNetScriptVitePlugin` adds `watch: { ignored: ['**/.output/**'] }` while respecting `_config.server?.watch === null`.
- **Vite fixture peer resolution (`tests/_fixtures/vite-runtime.ts` + `vite-runtime_test.ts`):**
  - Root cause of the `2/11` base failure: root `deno.lock` holds both `preact@10.29.8` (`packages/fresh`) and `preact@11.2.0` (`packages/fresh-runtime`); under Vite 7, npm peers (`preact-render-to-string`, `@preact/signals`, `@tanstack/preact-query`) resolved `preact` relative to Deno's npm cache to `11.2.0` while fixture apps resolved `10.29.8`, producing empty 15-byte `<!DOCTYPE html>` SSR responses.
  - `memberPeers(anchor)` (`enforce: 'pre'`, `resolveId.order: 'pre'`) re-anchors bare `preact` and `@preact/signals` (and subpaths) to the fixture's `vite.config.ts` under `packages/fresh/`, preserving `{ ...options, skipSelf: true }` so SSR (`preact.mjs`) and client (`preact.module.js`) export conditions stay intact.
  - `catalogImports(anchor)` (`enforce: 'post'`) resolves bare catalog packages via root `deno.json` + `deno.lock`, eliminating 5 copy-pasted ad-hoc plugins and the unsafe `load(id === 'catalog:') => export * from zod` catch-all.

### 4. Browser Assertions & False-Green Audit (S4a + S4b)
- **Zero assertion weakening:** Full diff inspection of `db-collection_browser.ts`, `route-purity_browser.ts`, `fresh-ui-modal_browser.ts`, `query-hydration-age_browser.ts`, `form-navigation_browser.ts`, and `defer-island-client-bundle_test.ts` confirms embedded Playwright scripts and all behavioral assertions are unchanged; the three per-runner build-exit assertions moved cleanly into `buildFixture` (which throws with exit code, `stderr`, and `stdout`). `withBuiltFixture` builds into an isolated temp dir, binds `127.0.0.1`, and closes Playwright + stops `deno serve` in nested `finally` blocks. `query-hydration-age_browser.ts` switched from unlocked `deno run --no-lock -A npm:vite@7.3.8` to locked `startLockedVite`.
- **No false greens detected:**
  - `vite-runtime_test.ts` uses an un-intercepted oracle (`'npm:preact@' + catalog.preact + suffix`, bypassing `memberPeers` and `catalogImports`) against 4 importers × 4 subpaths × 2 environments (`ssr`, `client`) and was verified to fail red on S4a base.
  - `query-ssr-isolation_test.tsx` adds an explicit `render(h('p', null, 'probe')) === '<p>probe</p>'` sentinel before testing QueryClient singleton/cache sharing under `--frozen`, preventing an empty-render pass.
  - `fresh-browser.log` stdout proves real end-to-end execution across all 8 files / 11 cases (partial race barrier telemetry, old vs fresh Query hydration evidence, production `deno serve` listeners for worker DB collection / route purity / modal overlays, EventSource termination, and two-origin MCP sandbox).

### 5. No-Op Telemetry Removal (S4b)
- Deleted the 53-line fake `packages/fresh/tests/fixtures/defer-island-client/otel-api.ts` stub and removed its Vite alias.
- `defer-island-client` now resolves real locked `npm:@opentelemetry/api@1.9.1` through `catalogImports` (confirmed present in `deno.lock` as `"npm:@opentelemetry/api@^1.9.1": "1.9.1"`), and `defer-island-client-bundle_test.ts` passes in `fresh-test.log`.

### 6. Risk to Current and Later Consumer Resolution
1. **Current CLI / standalone consumer break until S4c-1 (Critical Integration Condition):**
   - `packages/fresh/src/runtime/server/mod.ts:10` now executes `export { createDefine } from '@netscript/fresh-runtime';`.
   - `packages/fresh/deno.json` does **not** declare `@netscript/fresh-runtime` in `imports` (working in-repo solely via workspace resolution), and `packages/cli` (`scaffold-workspace-packages.ts`, `jsr-specifiers.ts`, `scaffold-packages.ts`, `netscript-web-runtime-closure.ts`) does **not** yet copy or map `@netscript/fresh-runtime`.
   - Because scaffolded `apps/web/main.ts` imports `defineFreshApp` from `@netscript/fresh/server`, **local-source CLI scaffolds (`e2e:cli` / `netscript init --source local`) and any standalone publish of `@netscript/fresh` without `@netscript/fresh-runtime` will fail to resolve `@netscript/fresh-runtime` until S4c-1 lands.** (Consistent with RFC 0017's slice ordering and noted in `s4a/drift.md`.)
2. **Transitional Fresh 2 / Fresh 3 type split on `@netscript/fresh/server` until S4c-2:**
   - `createDefine` comes from `@netscript/fresh-runtime` (Fresh 3 `RequestContext` with `waitUntil`), while `defineFreshApp` returns Fresh 2 `App` (missing `waitUntil`, causing `TS2345` if mixed). S4c-2 resolves this atomically.
3. **Production `createNetScriptVitePlugin` does not re-anchor npm Preact peers:**
   - `memberPeers(anchor)` lives only in `tests/_fixtures/vite-runtime.ts`; production `packages/fresh/src/application/vite/vite.ts:393` still calls `this.resolve(..., importer, ...)`. Generated apps currently have a single Preact version, so they are unaffected, but any in-monorepo Fresh 2 app (or consumer with both Preact 10 and 11 in one lock) using `createNetScriptVitePlugin` would hit the same peer split until S4c-2 unifies the workspace on Preact 11 + `@netscript/fresh-runtime/vite`.
4. **S4c-2 fixture-helper cutover risk (`catalogImports` & `memberPeers`):**
   - `tests/_fixtures/vite-runtime.ts` (`freshFixture`, `catalogImports`, `buildFixture`, `islandEntries`, `readClientAsset`) and `browser-runtime.ts` (`withBuiltFixture` serving `_fresh/server.js`) remain Fresh 2 / Vite 7 specific. In S4c-2, switching to `@netscript/fresh-runtime/vite` + Nitro `.output/server/index.mjs` should **remove or narrow `catalogImports`** so fixture tests cannot silently mask real `@netscript/fresh-runtime/vite` Deno/catalog resolution regressions; also consider adding `@preact/signals` (and `@preact/signals-core` if relevant) to `vite-runtime_test.ts`.
5. **Member `doc-lint` delta (+1 pre-existing non-gate diagnostic):**
   - Member-only `deno doc --lint` rises from 45 to 46 because `createDefine` returns `Define` (public on `@netscript/fresh-runtime/types`, not re-exported by `@netscript/fresh/server`). Joint Fresh + fresh-runtime doc-lint remains at 45.

---

## Remaining Integration Conditions

1. **Keep S4a and S4b paired:** Do not land or gate S4a without S4b on the shared workspace (S4a alone inherits the `2/11` browser failure).
2. **Gate CLI / JSR consumer rollout behind S4c-1 + S4c-2:** Do not publish `@netscript/fresh` or run release/CLI local-source scaffold E2E (`e2e:cli`) expecting green `@netscript/fresh/server` consumers until S4c-1 registers/copies `@netscript/fresh-runtime` in CLI closures and S4c-2 switches `fresh-compat.ts`, `vite.ts`, catalog (`vite@8.4.1`, `preact@^11.2.0`), and fixture runners together.
3. **Re-verify fixture resolution without `catalogImports` masking in S4c-2:** When cutting `tests/_fixtures/{vite,browser}-runtime.ts` over to `@netscript/fresh-runtime/vite` + Nitro `.output/`, re-run `vite-runtime_test.ts` and all 8 browser suites against the real Vite 8 / Preact 11 runtime graph.
4. **Root `deno task check` / CLI E2E:** Run full workspace `deno task check`, `check:netscript-jsr-specifiers`, and `e2e:cli` once S4c-1/S4c-2 land on top of `7d08e4b78`.
