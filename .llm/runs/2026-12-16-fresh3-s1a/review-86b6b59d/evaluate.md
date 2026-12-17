# Independent Implementation Evaluation — RFC 0017 S1a (`#2804`)

- **Verdict:** `PASS`
- **PR / Issue:** https://github.com/rickylabs/netscript/pull/2990 (draft) · `#2804` · RFC 0017 `[web-runtime S1a]`
- **Evaluated Commit Range:** `e39d5eb60b90d7bbd59422ff5204988584f60179..86b6b59d089dfb8899c313d8839ed16da234242e` (`3aae6531d`, `de3f596fd`, `78791d87f`, `86b6b59d0`)
- **Prior Evaluation:** `FAIL_FIX` on `78791d87fc99ffa98bfbf4e2556ac4ed44437ea0` (`implementation-eval.md`, blocker `F1`)
- **Builder (independent session/family):** Codex GPT-6.3 Astra (`xhigh`, `openai`)
- **Evaluator (independent session/family):** Gemini 4 Neon (`openrouter/google/gemini-4-neon`, `google`, `complex_reviewer` in `harness.config.json`)
- **Profile Reference:** `/home/agent/projects/harness` `e7bfdf874e7c58fe36b5b580551eb7a98243b126:profiles/implementation-evaluator.md`
- **Date:** 2026-12-16
- **Toolchain Observed:** Deno `2.9.8` (`v8 15.0.245.2-rusty`, `typescript 6.0.3`)

---

## Executive Summary

**Verdict: `PASS` for head `86b6b59d089dfb8899c313d8839ed16da234242e`.**

Commit `86b6b59d0` cleanly resolves the prior blocking regression (`F1`) by aligning the two missed isolated stream consumer configs (`streamdb-consumer-deno.json`, `producer-consumer-deno.json`) with the workspace runtime catalog and adding a fail-closed regression test in `packages/fresh-runtime/tests/doctrine-shape_test.ts`. Full substantive evaluation across the entire `e39d5eb60..86b6b59d0` commit range confirms:

- Both workspace lock graphs (`deno.lock` and `packages/fresh-ui/deno.lock`) and both reference locks (`expo-streams`, `desktop-native`) preserve every base resolution, integrity hash, and Fresh 2 peer binding (`preact@10.29.8`, `vite@7.3.8`) without leakage or unresolved edges.
- `@netscript/fresh-runtime` satisfies Archetype 3 doctrine shape (`FAIL=0 WARN=0`), strict `isolatedDeclarations: true`, zero `deno doc --lint` diagnostics, zero slow-type allowlist exemptions, and clean Preact 10/11 JSX interoperability.
- All three upstream MIT license notices in `THIRD_PARTY_NOTICES.md` and tarball hashes in `UPSTREAM.md` match cached upstream npm artifacts byte-for-byte inside the packed tarball.
- W3C import-map `scopes` in `.llm/tools/docs/` isolate `rou3` and temporary Vite 8 / Preact 11 pins without relaxing non-allowlisted conflict errors.
- All inventories, doctrine counts, generated CLI/MCP corpora, Fresh 2 root surface freeze, RFC 0017 original objections (`B1`, `B2`, `M5`, `F-5`, `F-6`, `F-7`), and RFC lines 1004–1025 acceptance gates are satisfied.

Zero blocking findings remain. Three minor non-blocking observations are recorded below. Full CI coverage on `next`, full CLI runtime E2E (`deno task e2e:cli`), and post-publish live JSR doc-score (`F-7`) remain later merge/release gates.

---

## Substantive Coverage

### 1. Both Lock Graphs & Reference Locks

Audited directly via exact Git blobs (`e39d5eb60`, `78791d87f`, `86b6b59d0`), independently executing `verification/verify-locks.ts` plus standalone closure/integrity/peer-binding checks:

- **Byte-identity across F1 fix:** All four modified lockfiles (`deno.lock`, `packages/fresh-ui/deno.lock`, `resources/examples/expo-streams/deno.lock`, `packages/cli/e2e/fixtures/desktop-native/deno.lock`) are byte-identical between `78791d87f` and `86b6b59d0`.
- **Root `deno.lock`:** Preserves all `736` base npm entries, `219` base specifiers, and `64` base JSR integrities. Adds `49` npm entries, `7` specifiers (`@prefresh/vite@^4.0.1`, `magic-string@^1.4.2`, `nitro@3.0.261103-rc`, `preact@^11.2.0` -> `11.2.0_preact-render-to-string@6.8.3`, `rolldown@^1.2.12`, `srvx@^1.0.8`, `vite@8.4.1`), and `workspace.members["packages/fresh-runtime"]`. The `12` bare-name dependency rewrites on existing npm entries and `@fresh/plugin-vite@1.1.2`'s `npm:@prefresh/vite` -> `npm:@prefresh/vite@^2.4.8` disambiguation preserve exact base targets.
- **Private `packages/fresh-ui/deno.lock`:** Preserves all `671` base npm entries, `171` base specifiers, and `55` base JSR entries verbatim. Adds `54` npm entries, `7` specifiers, and `workspace.members["packages/fresh-runtime"]`. The `5` npm records added to `fresh-ui` that were not newly added to root (`@jridgewell/sourcemap-codec@1.6.0`, `@prefresh/utils@1.2.1`, `@rollup/pluginutils@4.2.1`, `estree-walker@2.0.2`, `picomatch@2.3.2`) already existed in root `deno.lock` at base; `@prefresh/vite@4.0.2` omits optional peer `@babel/core` absent from `fresh-ui`'s lock. The `12` bare-name rewrites preserve exact base targets.
- **Peer & `rou3` isolation:** Zero base packages shifted onto Preact 11 or Vite 8. Only `preact@11.2.0` (held at `11.2.0`, not drifted to `11.3`), `preact-render-to-string@6.8.3_preact@11.2.0`, `@prefresh/core` (v11 peer), `@prefresh/rolldown`, `@prefresh/vite@4.0.2`, and `vite@8.4.1_esbuild@0.25.7` reference Preact 11 / Vite 8. `nitro@3.0.261103-rc` and `h3@2.1.1` resolve `rou3@1.0.0`; `rou3@0.7.12` and `rou3@0.9.2` remain intact; zero `rou3@0.11.0` exists. Every npm entry in both locks carries a `sha512-` integrity hash and resolves cleanly with zero unresolved or ambiguous edges.
- **Reference locks (`expo-streams`, `desktop-native`):** Each adds only the 7-line `jsr:@netscript/fresh-runtime@0.0.11` workspace link entry (`0` npm changes; all specifiers and JSR integrities preserved).

### 2. Public API & Doctrine Shape (`packages/fresh-runtime`)

- **Manifest (`packages/fresh-runtime/deno.json`):** `@netscript/fresh-runtime@0.0.11` (lockstep with root `deno.json:2` post-`#2884`), `Apache-2.0`, `isolatedDeclarations: true`, `jsx: "precompile"`, `jsxImportSource: "preact"`, exact three exports (`.`, `./types`, `./errors`), strict `publish.include` covering `THIRD_PARTY_NOTICES.md` and `UPSTREAM.md`. Not added to `ORPC_SLOW_TYPES_ALLOWLIST` (`.llm/tools/fitness/audit-jsr-package.ts:57`).
- **Root & subpaths:**
  - `mod.ts` (`23` LOC): `@experimental` + `@module`, `13` exported symbols (`createDefine` + 12 types, `< 15` limit).
  - `src/domain/types.ts` (`116` LOC `<= 300`): pure contracts (`PageContent`, `RouteConfig`, `HandlerContext`, `HandlerResult`, `HandlerReturn`, `HttpMethod`, `RequestHandler`, `Handler`, `Middleware`, `PageProps`, `PageComponent`, `PageData`, `Define`, `createDefine`).
  - `src/entrypoints/types.ts` (`20` LOC): `@module`, re-exports all `13` type contracts including `RouteConfig`.
  - `src/entrypoints/errors.ts` (`49` LOC): `@module`, `HttpError`, `NotFoundError`, `MethodNotAllowedError` matching upstream `dist/server/errors.js` status messages (`400/401/403/404/405/500` + `HTTP <status>` fallback) and `allowed` property.
  - `README.md` (`69` LOC): two compiling TypeScript fences, explicit stateless/zero-permission S1a boundary, upstream/notice links.
- **Independent API & JSX probes:** Verified `createDefine` with async single-function handlers, union-returning method tables (`Response | HandlerResult`), default unparameterized `define.page`, middleware chains, pure Preact 11 JSX (`jsx: "precompile"`), and synthetic workspace Preact 10 caller + Preact 11 scoped JSX (`jsx: "react-jsx"`). All type-checked with exit `0`.
- **Doctrine & JSR checks:** `check-doctrine.ts --root packages/fresh-runtime` -> `FAIL=0 WARN=0 INFO=1`; `run-deno-doc-lint.ts --root packages/fresh-runtime` -> `0` diagnostics per entrypoint and combined; `deno publish --dry-run --allow-dirty` -> `Success Dry run complete` (`8` files, zero slow-type diagnostics).

### 3. Third-Party Attribution (`THIRD_PARTY_NOTICES.md` & `UPSTREAM.md`)

- Independently hashed all three upstream MIT license files from the local Deno npm cache and matched every digest against `packages/fresh-runtime/tests/doctrine-shape_test.ts:138-142` and the packed `deno pack` tarball:
  1. `@frsh/fresh@3.0.0-alpha.202610031718/LICENSE` -> `6cf82da87633234016265dfe73a0fc6281b6c9425a72a4f59f53f8bdb85fde58`
  2. `@frsh/fresh@3.0.0-alpha.202610031718/dist/vendor/devalue/LICENSE` -> `e399db7e952e45cae84f1b53d72ba8dbad2daaa7ab8cd1f0ab72fea5ab73b225`
  3. `preact@11.2.0/LICENSE` -> `1fe6958409c8c257a70c587a18b6f7f412b179b456630790d30b2ec9a8e4b7d4`
- Independently verified `UPSTREAM.md` tarball URL, SHA-1 (`a4be7d67f3d2cb7c0bce41d193372c543e361642`), and SHA-512 integrity (`sha512-0rPflVXbtmTYGBmGdZKf5ob8Oi4ZjCyS3pVnCBPmmiDI/ZLGZmwiZ3/fUjebrIVZ1gkRVEwb42zCMUBT8u9t2w==`) against cached `@frsh/fresh/registry.json`.

### 4. Resolver Scopes (`.llm/tools/docs/`)

- `snippet-workspace.ts` implements `SCOPED_MEMBER_IMPORTS` matching RFC 0017 lines 418–421 and 994–997 (`packages/service/deno.json` -> `['rou3']`; `packages/fresh-runtime/deno.json` -> `['rou3', 'vite', 'preact', 'preact/hooks', 'preact/jsx-runtime', 'preact/jsx-dev-runtime']`), emits valid trailing-slash `file://` W3C `scopes` wired into `snippet-compiler.ts:143` and `jsdoc-example-compiler.ts:437`, and preserves strict conflict rejection (`addImport`) for all non-allowlisted imports.
- Accounts cleanly for `#2768` base drift (`packages/service/deno.json:30` already uses `npm:rou3@^1.0.0`) with a synthetic temp-dir Deno eval test (`snippet-compiler_test.ts:56-93`) proving `rou3@^0.7.12` vs `rou3@^1.0.0` isolation and rejecting conflicting non-allowlisted `preact`.
- `jsdoc-example-compiler_test.ts:172-177` tightens test permissions to `{ env: false, read: 'inherit', write: 'inherit', run: 'inherit' }`, matching the documented task without relaxing assertions.

### 5. Inventories, Denominators & Generated Corpora

- Base drift from RFC 0017 (`65652e201`) to actual base (`e39d5eb60`) is consistently reconciled and documented in `.llm/runs/2026-12-16-fresh3-s1a/worklog.md`:
  - Doctrine roots: `47 -> 48` (`06-archetypes.md`, `10-codebase-verdict-and-handoff.md`, `check-doctrine_test.ts`, `check-doctrine-docs_test.ts`)
  - Workspace members / inside boundary: `48 -> 49` (`check-root-coverage_test.ts`, `snippet-compiler_test.ts`)
  - Publishable members: `46 -> 47` (`check-root-coverage_test.ts`, `jsdoc-example-compiler_test.ts`, CLI/MCP corpora)
  - Root npm catalog: `42 -> 47` (`deno.json`, `snippet-compiler_test.ts`)
  - Lockstep version: `0.0.11` (`#2884`)
- Generated artifacts match live exports: `agent-docs.generated.ts` adds `"@netscript/fresh-runtime": [".","./errors","./types"]` (`47` packages); `export-surface-corpus.generated.ts` adds the 3 subpaths (`47` packages, `388` subpaths, `11,731` symbols, SHA-256 `52e513288f96332dac4786a63950fe08fc919360f213594296dc4d12ec0867b2`).
- Fresh 2 root surface freeze (`packages/fresh/tests/root-surface-freeze_test.ts`) enforces exact 5-symbol equality (`3` functions + `2` interfaces, `delta === 0`).

### 6. Original Objections & Prior Finding `F1`

- **Prior Blocker `F1` (Resolved):** Both missed isolated stream consumer configs (`packages/fresh/tests/type-fixtures/streamdb-consumer-deno.json`, `packages/plugin-streams-core/tests/type-fixtures/producer-consumer-deno.json`) now include the five runtime catalog entries, guarded by `doctrine-shape_test.ts:41-60` across all three isolated configs (`streamdb`, `producer`, `expo-streams`). Repository-wide `git grep` for `"catalog"` and `"workspace"` on `86b6b59d0` confirms no other live standalone config importing workspace source remains uncovered. Independently re-verified all four F1 gates pass on `86b6b59d0`; inspected SHA-256-verified negative controls (`negative-catalog-test.log`, `negative-fresh.log`, `negative-producer.log`) confirming single-key omission still fails closed.
- **RFC 0017 Objections:**
  - `B1` (Catalog & lockfile discipline): Only the 5 S1a entries added to root `deno.json`; `vite@7.3.8`, `preact@^10.29.8`, `packages/fresh/deno.json`, `packages/fresh-ui/deno.json`, and `SCAFFOLD_APP_CATALOG` untouched; no duplicate root `workspace` entry; catalog compliance scanner passes on all 5 prefixes.
  - `B2` (`rou3` boundary): `fresh-runtime` / `nitro` / `h3` resolve `rou3@1.0.0`, `0.7.12` / `0.9.2` preserved, zero `0.11.0`, `contract-procedure-index-conformance_test.ts` passes, `scopes` keeps router resolution local per owner.
  - `M5` (Verbatim notices): Text-level SHA-256 verification inside packed tarball matches cached upstream artifacts.
  - `F-5` / `F-6` / `F-7`: `+0` Fresh 2 root export delta, `isolatedDeclarations: true`, zero slow-type exemption, `0` `deno doc --lint` diagnostics, clean `deno publish --dry-run --allow-dirty`.

### 7. Scope Drift

The full diff `e39d5eb60..86b6b59d0` touches `32` files (`30` code/config/lock files + `2` tracked harness run files), compared to the RFC's `25`-file S1a list and `< 30`-file guideline:

- `25` exact RFC 0017 S1a files (`rfcs/0017-fresh3-unified-web-runtime.md:975-1002`).
- `3` maintained reference-lock files (`resources/examples/expo-streams/deno.{json,lock}`, `packages/cli/e2e/fixtures/desktop-native/deno.lock`) required by `deno task deps:check`.
- `2` isolated stream consumer fixtures (`packages/fresh/tests/type-fixtures/streamdb-consumer-deno.json`, `packages/plugin-streams-core/tests/type-fixtures/producer-consumer-deno.json`) required to resolve F1 under Deno 2.9.8.
- `2` tracked harness run artifacts (`.llm/runs/2026-12-16-fresh3-s1a/{worklog,evaluate}.md`; `evaluate.md` is byte-identical to `implementation-eval.md`, SHA-256 `c64b417f...`) per `AGENTS.md` Operating Rule 7.

Zero unrelated edits (no presentation, website, Drizzle, release bump, or S1b+ runtime code). All 7 additions are mechanically required and explicitly documented in `worklog.md`.

---

## RFC 0017 S1a Gate Verification Matrix (Lines 1004–1025)

Verification archive `/tmp/tmp.UtLUW7tO5s/verify` was independently verified to contain 100% of tracked files outside historical `.llm/runs/*` / `.llm/202*`, with all 32 changed files byte-identical to `86b6b59d089dfb8899c313d8839ed16da234242e` (`extra=0`, `changed_mismatches=[]`). All 66 entries in `verification/SHA256SUMS` verified `OK`.

### A. Independently Re-Executed by Evaluator (on `86b6b59d0` / `/tmp/tmp.UtLUW7tO5s/verify`)

| Gate / Check | Result |
| --- | --- |
| `deno task check:streams-types` (F1) | **PASS** (exit `0`) |
| `deno task --cwd packages/fresh check` (F1) | **PASS** (exit `0`) |
| `deno check --no-lock --config packages/plugin-streams-core/tests/type-fixtures/producer-consumer-deno.json --unstable-kv packages/plugin-streams-core/tests/type-fixtures/producer-consumer_type.ts` (F1) | **PASS** (exit `0`) |
| `deno task --cwd packages/fresh-runtime check`, `lint`, `fmt:check`, `doc-lint`, `publish:dry-run` (RFC 1004, 1016–1018) | **PASS** (exit `0`; `5` files checked; `0` doc-lint errors; `8` packed files, zero slow-type diagnostics) |
| `.llm/tools/run-deno-doc-lint.ts --root packages/fresh-runtime` (RFC 1016) | **PASS** (`totalErrors: 0` across `.`, `./types`, `./errors` and combined) |
| `deno task --cwd packages/fresh-ui check` (RFC 1005) | **PASS** (`487` files, `5` batches, `0` occurrences) |
| `deno test --allow-all --frozen` across `doctrine-shape_test.ts` (8), `root-surface-freeze_test.ts` (1), `streamdb-headers-contract_test.ts` (6), `package-manifest_test.ts` (1), `scaffold-app-catalog_test.ts` (2), `check-doctrine-docs_test.ts` (6), `check-doctrine_test.ts` (3), `check-root-coverage_test.ts` (9) (RFC 1006–1008, 1012, 1022, F1) | **PASS** (`36 passed \| 0 failed`) |
| `deno test --allow-all --frozen` across `contract-procedure-index-conformance_test.ts` (1), `query-hydration-version-compat_test.ts` (3) | **PASS** (`4 passed \| 0 failed`) |
| `deno task docs:jsdoc-examples:test` & `deno task docs:snippets:test` (RFC 1008–1009) | **PASS** (`27 passed`, `33 passed`) |
| `deno task docs:snippets` & `deno task docs:readme-fences` (RFC 1013–1015) | **PASS** (`36` site fences, `0` malformed; `48` READMEs, `145` checked, `5` pre-existing errors in `4` unrelated READMEs, `0` in `fresh-runtime`) |
| `deno task check:mcp-export-corpus`, `deno task deps:check`, `deno task check:scaffold-versions` (RFC 1021, 1023) | **PASS** (`47` pkgs / `388` subpaths / `11,731` symbols; `reference-lock PASS locks=3`, `private-lock-workspace PASS locks=1`, `zod`/`db` PASS; `9` stable scaffold pins) |
| `scan-npm-catalog-compliance.ts --fail-on-package-prefix={nitro,rolldown,@prefresh/vite,magic-string,srvx}` (RFC 1024–1025) | **PASS** (exit `0`) |
| `.llm/tools/fitness/check-doctrine.ts --root packages/fresh-runtime` & `audit-jsr-package.ts --root packages/fresh-runtime` | **PASS** (`FAIL=0 WARN=0 INFO=1`; `dry-run: OK`, only pre-existing progress-banner regex note) |
| `verification/verify-locks.ts` + independent lock closure/integrity/peer/rou3 scripts on exact Git objects | **PASS** (zero unresolved/ambiguous edges, zero missing integrities, zero peer leakage) |
| Upstream cached npm license SHA-256 & `UPSTREAM.md` tarball hash verification | **PASS** (3/3 license digests + SHA-1/SHA-512 exact match) |
| `EMBEDDED_AGENT_DOCS_PACKAGE_EXPORTS["@netscript/fresh-runtime"]` & Preact 10/11 JSX probes | **PASS** (`[".","./errors","./types"]`, `47` packages; both JSX checks exit `0`) |

### B. Inspected Coordinator Evidence (SHA256SUMS Verified; Not Re-Run Locally)

- **Git-backed retries (`verification/git-steps.tsv`):**
  - `check-assets-barrel-git.log` (`deno task check:assets-barrel`, exit `0` on clean Git checkout; non-git archive run `check-assets-barrel.log` exited `129` at `git diff --exit-code` as expected).
  - `reference-tests-git.log` (`9 passed | 0 failed` on clean Git checkout; non-git archive run `reference-tests.log` failed test 9 at `git archive HEAD` exit `128` as expected).
- **Archive runs (`verification/steps.tsv`):**
  - `docs-jsdoc-examples.log` (`deno task docs:jsdoc-examples`, exit `0`, `members=47`, `checked=789`, `failures=0`).
  - `quality-gate.log` (`deno task quality:gate`, exit `0`, `fresh-runtime` `FAIL=0 WARN=0 INFO=1`).
  - `structured-{check,lint,fmt}.log` (`5` files, `0` findings).
  - `negative-{catalog-test,fresh,producer}.log` (intentional F1 negative controls during fix verification).
  - `stack-complete.log` / `integrated-graph-test.json` (supplemental local merge-compatibility checks with S2 / Drizzle W0; informational only).

### C. Later Merge / Release Gates (Not Executed Here)

- Full repository CI matrix (and branch-filter wiring for `next`), full CLI runtime E2E (`deno task e2e:cli`), and post-canary/publish live JSR doc-score (`F-7`).

---

## Non-Blocking Observations

1. **Subpath `@experimental` tags:** `packages/fresh-runtime/mod.ts:6` carries `@experimental`, whereas `src/entrypoints/types.ts` and `src/entrypoints/errors.ts` carry `@module` without `@experimental`. Acceptable for S1a; consider aligning before pre-1.0 JSR publication if subpath docs should display the same badge.
2. **Duplicated catalog maintenance across isolated fixtures:** Duplicating the five runtime catalog keys in `streamdb-consumer-deno.json`, `producer-consumer-deno.json`, and `expo-streams/deno.json` adds minor sync surface on future bumps (and at `S4c-3` when `vite`/`preact` move to `"catalog:"`), but `doctrine-shape_test.ts:41-60` now fails closed on any drift.
3. **Pre-existing `audit-jsr-package.ts` banner regex:** `audit-jsr-package.ts` emits one false-positive `WARN F-JSR-7 slow-types: Checking for slow types in the public API...` on Deno's informational banner while raw `deno publish --dry-run` reports zero slow-type diagnostics (accurately noted in `worklog.md`).
