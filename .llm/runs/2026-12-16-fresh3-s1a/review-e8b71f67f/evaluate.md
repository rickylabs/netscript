# Independent Implementation Evaluation — RFC 0017 S1a (`#2804`) · Corrective Commit `e8b71f67f`

- **Verdict:** `PASS` (bounded to implementation; full `scaffold.runtime` E2E on `e8b71f67f` runs separately)
- **PR / Issue:** https://github.com/rickylabs/netscript/pull/2990 (draft) · `#2804` · RFC 0017 `[web-runtime S1a]`
- **Corrective Commit:** `e8b71f67fcb285ed88917b36faf3d10e6741b6da` (`fix(cli): keep local Fresh scaffolds on their declared Vite and Preact peers`)
- **Verified Parent:** `86b6b59d089dfb8899c313d8839ed16da234242e` (prior `PASS` in `evaluation-86b6b59d.md`)
- **Full Evaluated Range:** `e39d5eb60b90d7bbd59422ff5204988584f60179..e8b71f67fcb285ed88917b36faf3d10e6741b6da` (`3aae6531d`, `de3f596fd`, `78791d87f`, `86b6b59d0`, `e8b71f67f` — `35` files total)
- **Builder (independent session/family):** Codex GPT-6.3 Astra (`openai`)
- **Evaluator (independent session/family):** Gemini 4 Neon (`openrouter/google/gemini-4-neon`, `google`)
- **Date:** 2026-12-16
- **Toolchain Observed:** Deno `2.9.8` (`v8 15.0.245.2-rusty`, `typescript 6.0.3`)

---

## Executive Summary

**Bounded Verdict: `PASS` for `e8b71f67fcb285ed88917b36faf3d10e6741b6da` across the full range `e39d5eb60..e8b71f67f`.**

Commit `e8b71f67f` is a surgical 3-file (`+22 / -2` lines) CLI scaffold fix that resolves the cold-install Vite/Preact peer-hijack failure exposed by full CLI E2E on `86b6b59d0`, while preserving the entire prior S1a verdict untouched:

- **Actual cause confirmed:** Local scaffolds link external official plugins (`../../../../plugins/*/mod.ts`), causing a cold `deno install` to discover the enclosing 49-member monorepo workspace (`workspace.links`) and pull `jsr:@netscript/fresh-runtime@0.0.11` (`vite@8.4.1`, `preact@^11.2.0`) into the generated project's npm resolution graph. Without lock anchors, Deno 2.9.8 bound **8** existing Fresh 2 / Preact 10 specifiers (`@tailwindcss/vite`, `@prefresh/vite@^2.4.8`, `@preact/signals`, `@tanstack/ai-preact`, `@tanstack/preact-query`, `preact-render-to-string`) to Vite 8 / Preact 11.3.0, breaking `apps/*/vite.config.ts:12` with `TS2769` (Rolldown `rolldownVersion` missing on Vite 7 Rollup `PluginContextMeta`).
- **Fix verified:** `generatePackageJson(importMode: PackageSourceMode = 'jsr')` emits root `package.json` `overrides` (`{ vite: SCAFFOLD_APP_CATALOG.VITE, preact: SCAFFOLD_APP_CATALOG.PREACT }`) **only** when `importMode === 'local'`. Published (`'jsr'`) scaffolds remain byte-identical; repository locks and `@netscript/fresh-runtime` are untouched.
- **Control & post-fix evidence verified:** All 10 entries in `vite-peer-86b6b59d/SHA256SUMS` pass; `diff -rq` confirms `package.json` is the sole source difference between the failing control (`install-first`) and passing fix probe (`generator-fix`); lockfile specifier diff against `base` (`e39d5eb60`) drops from `8` hijacked specifiers on `86b6b59d0` to **`0`** (`+7 -0 ~0`) with `e8b71f67f`.
- **Zero blocking objections.** Three minor non-blocking observations (workspace-wide override scope & `S4c-2` cleanup, existing-project / JSR-then-local hybrid boundary, and unrecorded `worklog.md` scope/drift note) are documented below.
- **Bound:** Full `scaffold.runtime` E2E on `e8b71f67f` (executing separately under the coordinator), full repository CI matrix, and post-publish live JSR doc-score (`F-7`) remain outside this evaluation's execution scope.

---

## 1. Exact Git Object Audit

Inspected directly via Git object store (`git rev-parse`, `git show`, `git diff --name-status`) independent of the session's unrelated working branch:

- `e8b71f67fcb285ed88917b36faf3d10e6741b6da^` resolves to `86b6b59d089dfb8899c313d8839ed16da234242e` (exact parent).
- Delta `86b6b59d0..e8b71f67f` modifies exactly `3` files (`+22 / -2`):
  1. `packages/cli/src/kernel/templates/workspace/package-json.ts` (`+9 / -1`) — adds optional `importMode: PackageSourceMode = 'jsr'` parameter and emits `overrides` from `SCAFFOLD_APP_CATALOG` only for `'local'`.
  2. `packages/cli/src/kernel/application/scaffold/plan-init.ts` (`+1 / -1`) — passes `options.importMode` into `generatePackageJson(options.importMode)`.
  3. `packages/cli/src/kernel/application/scaffold/plan-init_test.ts` (`+12 / -0`) — adds local-mode regression test asserting `manifest.overrides` matches `SCAFFOLD_APP_CATALOG.VITE` and `SCAFFOLD_APP_CATALOG.PREACT`.
- Full range `e39d5eb60..e8b71f67f` spans `35` files (`32` verified in `evaluation-86b6b59d.md` + `3` in `e8b71f67f`).
- **Untouched invariants between `86b6b59d0` and `e8b71f67f`:** Zero edits to `deno.json`, `deno.lock`, `packages/fresh-ui/deno.lock`, `resources/examples/expo-streams/deno.lock`, `packages/cli/e2e/fixtures/desktop-native/deno.lock`, `packages/fresh-runtime/`, `packages/fresh/`, `.llm/tools/docs/`, doctrine docs, or generated CLI/MCP corpora.

---

## 2. Root-Cause Analysis & Archived Evidence Verification

### A. E2E Failure on Parent `86b6b59d0` (`runtime-86b6b59d-retry2/`)

- `report.json` & `results.tsv`: `43/44` gates passed; only `generated.quality-negative` failed (cleanup gate `cleanup.aspire-stop` passed; `leak-check.txt` shows zero run-owned leaks).
- `clean-check.json`: Selected `243` files across `2` batches; batch 2 exited `0`; batch 1 exited `1` with a single error — `TS2769` at `apps/plugin-smoke-20261216-172430-web/vite.config.ts:12:29`, where `@tailwindcss/vite` returned `vite@8.4.1` `Plugin<any>[]` (requiring Rolldown `MinimalPluginContext.meta.rolldownVersion`) to `vite@7.3.8` `defineConfig` (Rollup `PluginContextMeta`).

### B. Cold-Install Causal Mechanism (`vite-peer-86b6b59d/`)

Verified `sha256sum -c SHA256SUMS` (`10/10 OK`), compared `install-first/` vs `generator-fix/` via `diff -rq --exclude=deno.lock --exclude=node_modules --exclude=.deno --exclude=_fresh` (only `package.json` differs), and diffed all specifiers across the three archived lockfiles:

1. **Workspace link discovery:** In local mode, generated `deno.json` maps official plugins to relative paths inside the monorepo checkout (`../../../../plugins/*/mod.ts`). During a cold `deno install --lockfile-only`, Deno resolves those external imports against the enclosing monorepo workspace and records all `49` monorepo members in `workspace.links` (vs `48` on `base` `e39d5eb60`), including:
   - `jsr:@netscript/fresh-runtime@0.0.11` -> `dependencies: ["npm:preact@^11.2.0", "npm:rou3@1", "npm:vite@8.4.1"]`.
2. **Cold peer-resolution shift (`base/before-vite-install.lock` -> `corrected/before-vite-install.lock`):** With no prior lock anchors, Deno 2.9.8 picked the highest matching version in the workspace graph for peer dependencies, shifting **8** existing specifiers (`+7 -0 ~8`):
   - `npm:@tailwindcss/vite@^4.3.5`: `4.3.5_vite@7.3.8_@types+node@26.6.12` -> `4.3.5_vite@8.4.1_esbuild@0.25.12` (**causes `TS2769`**)
   - `npm:@prefresh/vite@^2.4.8`: `2.4.12_preact@10.29.8_vite@7.3.8` -> `2.4.12_preact@11.3.0_vite@8.4.1_...`
   - `npm:@preact/signals@2.11.4` & `^2.5.1`: `preact@10.29.8` -> `preact@11.3.0`
   - `npm:@tanstack/ai-preact@0.20.3`: `preact@10.29.8` -> `preact@11.3.0`
   - `npm:@tanstack/preact-query@^5.108.4`: `preact@10.29.8` -> `preact@11.3.0`
   - `npm:preact-render-to-string@^6.6.3` & `^6.8.3`: `preact@10.29.8` -> `preact@11.3.0`
   (Running `deno check` before `deno install` passes on both commits — `base/cli-first-vite.log`, `corrected/cli-first-vite.log` — because reachable-module type checking never traverses `fresh-runtime`.)
3. **Post-fix resolution (`base/before-vite-install.lock` -> `corrected/before-vite-fix.lock`):** With root `package.json` `"overrides": { "vite": "7.3.8", "preact": "^10.29.8" }` recorded in `workspace.packageJson.overrides`, the specifier diff against `base` is **`+7 -0 ~0`**:
   - All `8` previously hijacked specifiers return to exact `base` peer bindings (`vite@7.3.8`, `preact@10.29.8`).
   - `corrected/generator-fix-vite.log` passes `deno check --frozen --unstable-kv apps/*/vite.config.ts` cleanly.
   - `before-fix-test.log` confirms the regression test failed (`undefined` vs expected `{ preact: "^10.29.8", vite: "7.3.8" }`) prior to the fix, and `after-fix-tests.log` records `34 passed | 0 failed`.

---

## 3. Technical Evaluation of `e8b71f67f`

### Local-Only npm Overrides
- **Scoping:** `importMode === 'local'` strictly gates emission of `overrides`. Default calls (`generatePackageJson()`) and `'jsr'` calls set `overrides = undefined`, which `JSON.stringify` omits completely, preserving byte-identical `package.json` output (`{ "private": true, "engines": { "deno": "2.9.8" } }`) for published scaffolds.
- **Single source of truth:** Uses `SCAFFOLD_APP_CATALOG.VITE` (`"7.3.8"`) and `SCAFFOLD_APP_CATALOG.PREACT` (`"^10.29.8"`), already cross-checked against root `deno.json`, `packages/fresh/deno.json`, and `packages/sdk` by `scaffold-app-catalog_test.ts`.
- **No competing root `package.json` writers:** `git grep` for `generatePackageJson` and `SCAFFOLD_FILES.PACKAGE_JSON` confirms `plan-init.ts:116` is the sole root `package.json` write site. `release-eject.ts` discards its temporary maintainer seed workspace and writes clean producer root files separately, so producer ejects are unaffected.

### API Isolation
- `generatePackageJson` resides solely in internal kernel module `packages/cli/src/kernel/templates/workspace/package-json.ts` (imported only by `plan-init.ts` and `generators_test.ts`).
- Not exported by any public `@netscript/cli` subpath (`mod.ts`, `scaffolding.ts`, `testing.ts`) or `maintainer.ts`.
- `deno task check:mcp-export-corpus` matches the exact prior SHA-256 (`52e513288f96332dac4786a63950fe08fc919360f213594296dc4d12ec0867b2`, `47` packages, `388` subpaths, `11,731` symbols).
- Optional parameter default (`= 'jsr'`) keeps all 0-arg internal callers backwards-compatible.

### Tests
- `plan-init_test.ts` covers both `'jsr'` (lines 290–294, full-object equality proving `overrides` is absent for both `noAspire: false` and `true`) and `'local'` (lines 300–309, asserting exact `manifest.overrides` against `SCAFFOLD_APP_CATALOG`).
- `generators_test.ts:129` verifies 0-arg default `generatePackageJson()`.
- Archived red-before-green control (`before-fix-test.log`) and cold-install lock/typecheck probes (`vite-peer-86b6b59d/`) substantiate the unit test's real-world behavior.

### Preservation of Prior S1a Verdict (`e39d5eb60..e8b71f67f`)
- All S1a invariants verified in `evaluation-86b6b59d.md` remain intact: both repo locks (`deno.lock`, `packages/fresh-ui/deno.lock`), reference locks (`expo-streams`, `desktop-native`), `@netscript/fresh-runtime` Archetype 3 doctrine shape (`FAIL=0 WARN=0`), `isolatedDeclarations`, zero slow types, third-party license hashes, `.llm/tools/docs/` W3C `scopes`, Fresh 2 root surface freeze (`delta === 0`), F1 isolated stream consumer catalogs, and RFC 0017 objections (`B1`, `B2`, `M5`, `F-5`, `F-6`, `F-7`).

---

## 4. Verification Matrix — Re-Executed vs. Inspected vs. Deferred

### A. Independently Re-Executed by Evaluator (on clean `git archive e8b71f67f` in ephemeral `/tmp/opencode`)

| Check | Outcome |
| --- | --- |
| `git rev-parse e8b71f67f^` & `git diff --name-status` (`86b6b59d0..e8b71f67f`, `e39d5eb60..e8b71f67f`) | **PASS** (exact parent `86b6b59d0`, `3` files in commit, `35` in range, `0` lock/runtime diffs) |
| `deno check --frozen --unstable-kv`, `deno lint --no-config`, `deno fmt --no-config --single-quote --line-width 100 --check` on the 3 modified CLI files | **PASS** (`3` files, `0` errors) |
| `deno task --cwd packages/cli check` | **PASS** (all 6 CLI entrypoints clean) |
| `.llm/tools/quality/cli-quality.ts` (`quality:cli`) | **PASS** (`1,410` lint files / `0` findings; `1,313` fmt files / `0` findings; `0` new baseline drift) |
| `deno test --allow-all --frozen` across `plan-init_test.ts` (9), `orchestrate-init_test.ts` (9), `generators_test.ts` (23), `scaffold-app-catalog_test.ts` (2), `init-command_test.ts` (11), `showcase-preset_test.ts` (2), `doctrine-shape_test.ts` (8), `root-surface-freeze_test.ts` (1) | **PASS** (`65 passed \| 0 failed`) |
| Direct `generatePackageJson()` / `('jsr')` / `('local')` runtime probe | **PASS** (`jsr` === default `["private","engines"]`; `local` emits `{ vite: "7.3.8", preact: "^10.29.8" }`) |
| `deno task check:mcp-export-corpus` | **PASS** (SHA-256 `52e513288f96332dac4786a63950fe08fc919360f213594296dc4d12ec0867b2`, `47` pkgs / `388` subpaths / `11,731` symbols) |
| `deno task check:scaffold-versions` | **PASS** (`E-12 OK — 9 scaffold pin(s) are stable`) |
| `deno task deps:check` | **PASS** (`reference-lock PASS locks=3`, `private-lock-workspace PASS`, `zod`/`db` PASS) |
| `deno task --cwd packages/cli publish:dry-run` & `packages/fresh-runtime publish:dry-run` | **PASS** (both dry-runs succeeded; `fresh-runtime` `8` files, zero slow-type diagnostics) |
| `.llm/tools/fitness/check-doctrine.ts --root packages/fresh-runtime` | **PASS** (`FAIL=0 WARN=0 INFO=1`) |
| `sha256sum -c` on `vite-peer-86b6b59d/SHA256SUMS` + independent lockfile specifier & workspace-link diffing + `diff -rq` on `install-first` vs `generator-fix` | **PASS** (`10/10 OK`; `base -> 86b6b59d0` `+7 -0 ~8`; `base -> e8b71f67f` `+7 -0 ~0`; only `package.json` differs) |

### B. Inspected Archived Evidence (Not Re-Run Locally)

- `evaluation-86b6b59d.md` (full prior S1a evaluation on `e39d5eb60..86b6b59d0`).
- `runtime-86b6b59d-retry2/` (`report.json`, `results.tsv`, `clean-check.json`, `leak-check.txt`) — full `scaffold.runtime` E2E failure on `86b6b59d0` (`43/44` passed, only `generated.quality-negative` failed on `TS2769`).
- `vite-peer-86b6b59d/` (`README.md`, `before-fix-test.log`, `after-fix-tests.log`, `focused-check.log`, `base/*`, `corrected/*`) — cold-install reproduction, negative control, and post-fix probe logs/locks.

### C. Deferred / Separate Gates (Not Executed Here)

- Full CLI runtime E2E (`deno task e2e:cli` / `scaffold.runtime`) on `e8b71f67f` (running separately by the coordinator).
- Full repository CI matrix on `next` and post-publish live JSR doc-score (`F-7`).

---

## 5. Objections, Limitations & Non-Blocking Observations

No blocking (`CRITICAL` / `HIGH`) or `MEDIUM` objections were found. Three minor (`LOW`) non-blocking limitations/observations are recorded:

1. **[LOW · Non-blocking] Workspace-wide `overrides` scope and `S4c-2` removal obligation:**
   Root `package.json` `overrides` forces `npm:vite@8.4.1 -> 7.3.8` and `npm:preact@^11.2.0 -> 10.29.8` across the entire generated local workspace (visible in `corrected/before-vite-fix.lock`, where unused `rolldown@^1.2.12` also floats from `1.3.4` to `1.5.0` once decoupled from `vite@8.4.1`). This is safe for Fresh 2 scaffolds in S1a, which never import `@netscript/fresh-runtime`, and `package-json.ts` tracks `SCAFFOLD_APP_CATALOG` dynamically. However, a local scaffold cannot opt into `@netscript/fresh-runtime` before `S4c-2` without removing these overrides, and the temporary `overrides` block should be removed during the atomic `S4c-2` catalog cutover rather than left behind indefinitely.
2. **[LOW · Non-blocking] Fresh local scaffolds only (existing projects & JSR-then-local hybrid):**
   Because `package.json` is emitted during `scaffoldRoot` (`init`), this fix does not retroactively patch existing local workspaces on disk, nor does it add `overrides` if a workspace is initialized in `'jsr'` mode and later installs a local plugin via `netscript-dev plugin install --local` pointing into the monorepo. Acceptable for S1a (matches `vite-peer-86b6b59d/README.md` scope statement); consider documenting or guarding if that hybrid path becomes supported.
3. **[LOW · Non-blocking] Harness run `worklog.md` not updated for `e8b71f67f` + direct unit-test coverage:**
   `.llm/runs/2026-12-16-fresh3-s1a/worklog.md` still stops at `86b6b59d0` (`32` files) and does not yet record the `e8b71f67f` E2E regression, the `3`-file scope increment (`35` files total vs RFC's `25`-file S1a list), or the `S4c-2` follow-up to retire the local overrides (`AGENTS.md` Operating Rule 5). Separately, `generators_test.ts` directly exercises only default 0-arg `generatePackageJson()`, leaving `'local'` coverage in `plan-init_test.ts` (functionally covered, minor symmetry gap).
