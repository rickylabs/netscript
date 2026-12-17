# Independent Implementation Evaluation — RFC 0017 S1a (`#2804`) · Corrective Commit `fca2efd94`

- **Verdict:** `PASS` (bounded to implementation; **no merge clearance** — full live CLI E2E on `fca2efd94` runs separately)
- **PR / Issue:** https://github.com/rickylabs/netscript/pull/2990 (draft) · `#2804` · RFC 0017 `[web-runtime S1a]`
- **Evaluated Commit:** `fca2efd9483f04d9b1cdae983c8d5a4655191240` (`fix(cli-e2e): use the local workspace config for worker pre-warm and launch`)
- **Independently Accepted Parent:** `e8b71f67fcb285ed88917b36faf3d10e6741b6da` (prior `PASS` in `evaluation-e8b71f67f.md`)
- **Full Evaluated Range:** `e39d5eb60b90d7bbd59422ff5204988584f60179..fca2efd9483f04d9b1cdae983c8d5a4655191240` (`3aae6531d`, `de3f596fd`, `78791d87f`, `86b6b59d0`, `e8b71f67f`, `fca2efd94` — `38` files total)
- **Builder (independent session/family):** Codex GPT-6.3 Astra (`openai`)
- **Evaluator (independent session/family):** Gemini 4 Neon (`openrouter/google/gemini-4-neon`, `google`)
- **Date:** 2026-12-16
- **Toolchain Observed:** Deno `2.9.8` (`v8 15.0.245.2-rusty`, `typescript 6.0.3`)

---

## Executive Summary

**Implementation Verdict: `PASS` for `fca2efd9483f04d9b1cdae983c8d5a4655191240` across `e39d5eb60..fca2efd94` (no merge clearance).**

Commit `fca2efd94` is a minimal, test-only 3-file CLI E2E delta (`+29 / -9` lines under `packages/cli/e2e/`) that resolves the frozen worker pre-warm failure exposed on `e8b71f67f` without touching any shipped package code, scaffold template, lockfile, or prior S1a invariant:

- **Root cause verified:** On `e8b71f67f`, `scaffold.runtime` passed `generated.quality-negative`, `generated.deno-check`, and all `50` executed gates (including cleanup), then failed solely on `runtime.flow-b-fixture` (`73` subsequent gates unexecuted). Both archived probes (`flow-.netscript-flow-b-deno.json.log`, `flow-deno.json.log`, `flow-default.log`) and an independent Deno `2.9.8` probe confirm that `--config .netscript-flow-b-deno.json` causes Deno to ignore sibling `package.json` `overrides` (`{ vite: "7.3.8", preact: "^10.29.8" }`) and fail `deno cache --frozen` even when `.netscript-flow-b-deno.json` and `deno.json` are byte-identical (`5124e1c30e9e59ff818eee8ffdcca8235f7db6434029465b9b9d651fc57d2958`).
- **Fix verified:** In `local` mode, `prepare-flow-b-fixture.ts` stops emitting the duplicate `.netscript-flow-b-deno.json` and uses root `deno.json` across `installGeneratedProbe`, `deno cache --frozen`, and Aspire's `workers-api` launch; `configureLocalWorkersBlock` enforces root `deno.json` (rejecting missing or renamed configs) while preserving local-alias and source-path validation. Published (`'jsr'`) mode remains unchanged and is empirically verified safe under Deno `2.9.8` because published `package.json` has no `overrides` / `workspace.packageJson` lock section.
- **No false green found:** `--frozen` remains enforced, lockfile bytes remain immutable during pre-warm, local overrides remain active in `deno.lock` and at worker launch, and zero shipped code or lockfiles changed.
- **Findings:** Zero `CRITICAL`, `HIGH`, or `MEDIUM` findings; `3` `LOW` non-blocking observations recorded below.
- **Bound:** Full live CLI E2E (`scaffold.runtime`) on `fca2efd94` is executing separately; merge clearance is explicitly withheld here.

---

## 1. Exact Git Object Audit

Inspected via `git rev-parse`, `git show`, and `git diff --name-status` on `/home/agent/projects/netscript/repo` (unrelated current working tree ignored):

- `fca2efd9483f04d9b1cdae983c8d5a4655191240^` resolves to `e8b71f67fcb285ed88917b36faf3d10e6741b6da` (exact accepted parent).
- Delta `e8b71f67f..fca2efd94` modifies exactly `3` files (`+29 / -9`), all inside `packages/cli/e2e/`:
  1. `packages/cli/e2e/src/application/gates/scaffold/configure-published-workers-block.ts` (`+8 / -1`) — replaces `configureWorkersDenoConfig(workersBlock)` in `configureLocalWorkersBlock` with explicit root `deno.json` validation (`.withDenoConfig('deno.json')` or `'--config', 'deno.json'`), retaining JSR-to-alias rewrite and service-entrypoint verification.
  2. `packages/cli/e2e/src/application/gates/scaffold/prepare-flow-b-fixture.ts` (`+6 / -5`) — sets `flowBConfigPath = mode === 'local' ? denoConfigPath : `${projectRoot}/.netscript-flow-b-deno.json`` and restricts local `prepareLocalSourceFixture` targets to `[{ path: 'deno.json', includeConfig: true }]`.
  3. `packages/cli/e2e/tests/application/gates/configure-published-workers-block_test.ts` (`+15 / -3`) — updates `3` local-worker expectations from `.netscript-flow-b-deno.json` to `deno.json` and adds a negative test rejecting renamed `.netscript-flow-b-deno.json` in local mode.
- Full range `e39d5eb60..fca2efd94` spans `38` files (`35` verified in `evaluation-e8b71f67f.md` + `3` E2E files in `fca2efd94`).
- **Preserved prior acceptance invariants:** Zero edits between `e8b71f67f` and `fca2efd94` to `packages/cli/src/`, `packages/fresh-runtime/`, `packages/fresh/`, `deno.json`, `deno.lock`, `packages/fresh-ui/deno.lock`, `resources/examples/expo-streams/deno.lock`, `packages/cli/e2e/fixtures/desktop-native/deno.lock`, `.llm/tools/`, generated assets/export corpora, or doctrine docs.
- `git grep` across `fca2efd94` confirms no other local-mode consumer references `.netscript-flow-b-deno.json` (`configureWorkersDenoConfig` is now called exclusively by `configurePublishedWorkersBlock`).

---

## 2. Technical Evaluation & False-Green Analysis

### A. Root-Cause Confirmation & Archived Evidence Integrity
- `sha256sum -c SHA256SUMS.worker`: **`14/14 OK`**.
- `sha256sum -c flow-inputs.sha256`: **`3/3 OK`** against the preserved fixture at `plugin-smoke-20261216-174607/{deno.lock,deno.json,.netscript-flow-b-deno.json}`.
- Preserved fixture confirms:
  - `deno.json` and `.netscript-flow-b-deno.json` had identical SHA-256 (`5124e1c30e9e59ff818eee8ffdcca8235f7db6434029465b9b9d651fc57d2958`).
  - `package.json` holds `{ "private": true, "engines": { "deno": "2.9.8" }, "overrides": { "vite": "7.3.8", "preact": "^10.29.8" } }`.
  - `deno.lock` (`3c3fd1c8493fc34ee665880aa8aaf4d41f8f4582c3fdc5991133c52da2dce104`) records `workspace.packageJson.overrides` and anchors all Vite/Preact peers to `vite@7.3.8` and `preact@10.29.8`.
  - `runtime-e8b71f67f/report.json` & `results.tsv` confirm `generated.quality-negative` (`85.5s`) and `generated.deno-check` (`1.5s`) passed before `runtime.flow-b-fixture` failed on `deno cache --frozen --config .netscript-flow-b-deno.json` trying to delete `workspace.packageJson.overrides`.
  - Independent Deno `2.9.8` Probe 1A reproduces the exact failure (`renamed_exit=1`, identical `workspace.packageJson.overrides` diff) and fix (`root_exit=0`, `lock_unchanged=true`).

### B. Local Alias, Path & Config Validation
- **Local alias:** `prepare-flow-b-fixture.ts` writes `@netscript/plugin-workers/services -> ${sourceRoot}/plugins/workers/services/src/main.ts` into root `deno.json`, warms via `.netscript/e2e/flow-b-warmup.ts` (`import "@netscript/plugin-workers/services";`), and `configureLocalWorkersBlock` rewrites legacy `jsr:@netscript/plugin-workers@.../services` to `'@netscript/plugin-workers/services'`. In Aspire 17 local output (`register-plugins.mts`), `workers-api` launches the identical absolute `${sourceRoot}/plugins/workers/services/src/main.ts` with `withDenoConfig('deno.json')`.
- **Config validation:** `configureLocalWorkersBlock` matches `/\.withDenoConfig\(\s*(['"])deno\.json\1\s*\)/` or `/(['"])--config\1\s*,\s*(['"])deno\.json\2/`. Missing configs and renamed configs (such as `.netscript-flow-b-deno.json`) throw `'workers-api resource did not contain the expected Deno config argument'`.
- **Path validation:** `entrypoints` checks exact quoted forms (`'@netscript/plugin-workers/services'`, `"@netscript/plugin-workers/services"`, `JSON.stringify(serviceEntrypoint)`, and single-quoted escaped `serviceEntrypoint`) derived via `resolveServicePath(sourceRoot, 'plugins/workers/services/src/main.ts')`. Independent probe confirms prefix-spoofed and wrong-root paths (`/workspace-evil/...`, `/evil/workspace/...`) fail closed with `'expected service entrypoint'`.

### C. Lock Discipline & Published Mode
- **Lock discipline:** `prepare-flow-b-fixture.ts` keeps `--lock ${projectRoot}/deno.lock --frozen` on `deno cache` (verified by `locked-probes_test.ts`; no `--no-lock`). `installGeneratedProbe` (pre-existing, unchanged) requires an existing `deno.lock` (`Deno.stat(lock)`) and runs `--config deno.json`, which now matches both `deno cache --frozen` and Aspire's `workers-api` launch.
- **Published mode:** `mode === 'published'` keeps `.netscript-flow-b-deno.json`, `configurePublishedWorkersBlock`, and `--minimum-dependency-age=0`. Independent Deno `2.9.8` Probe 1B confirms that a published `package.json` (`{ "private": true, "engines": { "deno": "2.9.8" } }`) produces **no** `workspace.packageJson` entry in `deno.lock`, so `deno cache --frozen --config .netscript-flow-b-deno.json` exits `0` with byte-identical lockfile.

### D. False-Green Assessment
No false-green mechanism was introduced:
1. `--frozen` is preserved rather than relaxed; the failure was a genuine mismatch between `installGeneratedProbe` (`--config deno.json`) and pre-warm/launch (`--config .netscript-flow-b-deno.json`) over a byte-identical local file.
2. Root `deno.json` was *already* written by `prepareLocalSourceFixture` before `fca2efd94` (`targets: ['deno.json', '.netscript-flow-b-deno.json']`), and all generated-project quality/typecheck gates run before `runtime.flow-b-fixture`.
3. Keeping `workers-api` on `withDenoConfig('deno.json')` aligns it with every sibling local plugin (`auth`, `sagas-api`, `streams`, `triggers-api`) and ensures runtime workers resolve with the same `package.json` overrides validated at pre-warm.
4. Red-before-green test evidence (`flow-red.log`: `12 passed | 4 failed` -> `flow-green.log`: `16 passed | 0 failed`) confirms the assertions fail on `e8b71f67f` and pass on `fca2efd94`.

---

## 3. Findings (Severity-Ordered)

No **`CRITICAL`**, **`HIGH`**, or **`MEDIUM`** findings. Three **`LOW` (non-blocking)** observations:

1. **`[LOW · Non-blocking]` Aspire 17 negative test symmetry in `configure-published-workers-block_test.ts:144-154`:**
   - **Evidence:** The new regression test `local workers reject a renamed root config that bypasses package overrides` exercises only the legacy `['run', '--config', '.netscript-flow-b-deno.json', ...]` form, not the Aspire 17 `.withDenoConfig('.netscript-flow-b-deno.json')` form that actually failed in `register-plugins.mts:336`. Additionally, `configureLocalWorkersBlock` checks for the presence of `deno.json` rather than rejecting a synthetic block containing *both* `deno.json` and `.netscript-flow-b-deno.json` (`mixedThrew=false` in Probe 2; unreachable in real single-resource generator output).
   - **Impact:** Functional behavior is verified correct by reviewer Probe 2 (`.withDenoConfig('.netscript-flow-b-deno.json')` throws `'expected Deno config argument'`), so this is non-blocking.
2. **`[LOW · Non-blocking]` Published-mode latent coupling to empty `package.json`:**
   - **Evidence:** Probe 1B confirms published mode works with `--config .netscript-flow-b-deno.json` today strictly because `generatePackageJson('jsr')` emits no `overrides` or `dependencies` (producing no `workspace.packageJson` section in `deno.lock`).
   - **Impact:** Safe for S1a (`'jsr'` scaffolds are byte-identical); if a future release adds `overrides` or `dependencies` to published root `package.json`, published Flow-B will hit the same Deno custom-config omission unless unified onto `deno.json`.
3. **`[LOW · Non-blocking]` Harness run `worklog.md` currency (carried over from `evaluation-e8b71f67f.md`):**
   - **Evidence:** `.llm/runs/2026-12-16-fresh3-s1a/worklog.md` still stops at `86b6b59d0` (`32` files) and does not yet record `e8b71f67f` or `fca2efd94` (`38` files total across `e39d5eb60..fca2efd94`, `AGENTS.md` Operating Rule 5).

---

## 4. Verification Matrix — Reviewer Reruns vs. Inspected Checks vs. Deferred

### A. Independently Re-Executed by Reviewer (ephemeral `git archive fca2efd94` in `/tmp/opencode`)

| Check | Outcome |
| --- | --- |
| `git rev-parse fca2efd94^`, `git show --stat`, `git diff --name-status` (`e8b71f67f..fca2efd94`, `e39d5eb60..fca2efd94`) | **PASS** (exact parent `e8b71f67f`; `3` E2E files in commit; `38` files in full range; `0` lock/src/runtime diffs) |
| `sha256sum -c SHA256SUMS.worker` & `sha256sum -c flow-inputs.sha256` | **PASS** (`14/14 OK` and `3/3 OK`) |
| `deno check --frozen --unstable-kv`, `deno lint`, `deno fmt --check` on all 3 changed files | **PASS** (`3` files, `0` errors) |
| Focused 16 tests (`locked-probes_test.ts` (2), `configure-published-workers-block_test.ts` (11), `local-source-fixture_test.ts` (3)) + 50 adjacent CLI/S1a tests (`locate-workers-resource-block_test.ts` (9), `plan-init_test.ts` (9), `workspace-mutator_test.ts` (23), `doctrine-shape_test.ts` (8), `root-surface-freeze_test.ts` (1)) with `--frozen` | **PASS** (`66 passed \| 0 failed`) |
| Independent Deno `2.9.8` custom-config probes (Probe 1A local with `overrides`; Probe 1B published without `overrides`) | **PASS** (local: renamed exit `1` dropping `packageJson.overrides`, root `deno.json` exit `0`, lock unchanged; published: no `workspace.packageJson`, renamed exit `0`, lock unchanged) |
| Direct edge-case probe on `configureLocalWorkersBlock` & `configurePublishedWorkersBlock` (Probe 2: Aspire 17 renamed config rejection, multiline formatting, prefix/path spoofing, published idempotency) | **PASS** (all assertions passed) |
| `deno task --cwd packages/cli check` & `deno task check:scaffold-versions` | **PASS** (all 6 CLI entrypoints clean; `E-12 OK — 9 scaffold pin(s) are stable`) |

### B. Inspected Archived Evidence (Not Re-Run by Reviewer)

- `evaluation-e8b71f67f.md` (prior independent `PASS` across `e39d5eb60..e8b71f67f`).
- `runtime-fca2efd94-chrome/worker.md` & `gate-tests-chrome.log` (`ok | 381 passed (13 steps) | 0 failed (5m10s)` across `packages/cli/e2e/tests/application/gates` with explicit Chrome for Testing, including browser tests).
- `runtime-fca2efd94-chrome/{assets-barrel,mcp-export-corpus,quality-gate,scaffold-versions}.json` — all `outcome: "PASS"` at `actualGitHead: fca2efd9483f04d9b1cdae983c8d5a4655191240` (corpus SHA-256 unchanged at `52e513288f96332dac4786a63950fe08fc919360f213594296dc4d12ec0867b2`).
- `runtime-e8b71f67f/{report.json,results.tsv,leak-check.txt,flow-*.log}` — confirms `50` passes + `runtime.flow-b-fixture` failure on `e8b71f67f`, red-before-green (`12 passed | 4 failed` -> `16 passed | 0 failed`), and zero run-owned leaks.

### C. Deferred / Separate Gates (Not Executed Here)

- Full live CLI E2E (`scaffold.runtime`) on `fca2efd94` (running separately; required before any merge decision).
- Browser-backed E2E tests (inspected in `gate-tests-chrome.log`, not re-executed here per review constraints).
- Full CI matrix on `next` and post-publish live JSR doc-score (`F-7`).
