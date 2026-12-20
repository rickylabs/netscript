# Independent Neon IMPL-EVAL — RFC 0017 Integrated Fresh 3 S1b (`#2805`) & S1c (`#2806`)

- **Date:** 2026-12-16
- **Evaluator:** Independent review sub-agent (`openrouter/google/gemini-4-neon`, read-only via `git show` and temporary `git archive` extractions under `/tmp/opencode`; zero checkout edits, zero PR/push/publish actions)
- **Prior Review Evaluated Against:** `/home/agent/projects/netscript/artifacts/2026-12-16-fresh3-integration/review-s1bc.md`
- **Exact Evaluated Git Range (in `/home/agent/projects/netscript/worktrees/fix-fresh3-s1a-stream-catalogs`):**
  - **Reviewed S1a Base:** `824665ba9bde9310834df433e7564ba130a86f58`
  - **Integrated S1b (`#2805`):** `824665ba9..c2c3097b2a14ad77885b51cf70b03543f81e7ab1` (`5` commits; implementation SHA `8fbf0838028e5747ba0daf5b1f88c400326d747a`, `29` changed files, `4` lockfiles)
  - **Corrected Integrated S1c (`#2806`):** `c2c3097b2..382c51379c5b26dc3f90f92b653564bea87755b4` (`11` commits; implementation SHA `f3a834cb24127a059ed15b32e67e1ea64c80aa5b`, `41` changed files, `0` additional lock changes)
  - **S2 Server Fixes Cross-Checked for `F-S1b-2` Only:** `d7c4dca2d28d8f11443847b866461d87cbe38854` (specifically `0b309bbc740aa8b10abb3523d3f55ee951c1afd8` + `5738a2ab5c2fd7ccc9ccba6b28d0cbeba6b0ccdc`)
- **Explicit Out-of-Scope:** No S2 client verdict is rendered here. No Docker, heavy full repo gates, CLI E2E, remote network/registry publish, push, or git modifications were performed.

---

## Verdicts

| Slice | Issue | Exact Evaluated Commit(s) | Verdict | Summary |
| --- | --- | --- | --- | --- |
| **S1b** | `#2805` | `824665ba9..c2c3097b2` (impl `8fbf08380`) + S2 server `d7c4dca2d` (`0b309bbc7`, `5738a2ab5`) | **`PASS` (Train-Gated on S2 Server `d7c4dca2d`)** / **`DO NOT MERGE STANDALONE`** | All S1b rebase, 4-lockfile, `check:streams-types`, worklog, and canonical receipt objections (`F-S1b-1`) are resolved. `F-S1b-3` is resolved by the owner-approved 7-root + `/types` policy and S1c's `--public-siblings` runner (`f3a834cb2`). `F-S1b-2` (SSR `<Head>` context, `<Suspense>` error handling & late `<Head>`, `fresh-partial=true`) remains unfixed in isolated S1b `c2c3097b2` by design and is **verified fixed** in S2 server `d7c4dca2d` (with deliberate boundary-recovery + `netscript.fresh.render.error` diagnostics channel semantics in `5738a2ab5`). S1b passes as part of the integrated train carrying `d7c4dca2d`; do not merge `c2c3097b2` standalone ahead of S2 server. |
| **S1c** | `#2806` | `c2c3097b2..382c51379` (impl `f3a834cb2`) | **`PASS`** | All 5 blocking S1c findings (`F-S1c-1` through `F-S1c-5`) are resolved and independently verified on the exact `382c51379` archive: client browser conditional exports + versioned `npm:` server-only guard, `async` and hook-using sync `_app.tsx` with styles/`entry.client`, inherited `entry.server` `AppConfig` defaults, offline loopback JSR builds (`source` & `pack`) with zero `publish:dry-run` warnings and byte-exact embedded notices, owner-approved 7-root + 16 `/types` doc-lint contract with strict default preserved, vanishing-type failure, byte-exact embedded CLI runner, and 5/5 canonical gate receipts verified at `f3a834cb2`. |
| **S2 Client** | `#2807` | — | **Not Evaluated** | Excluded from this review by scope. |

---

## 1. Re-Evaluation of Every Original Finding & Objection (`review-s1bc.md`)

| Finding | Slice | Prior State | Current State | Verification Summary |
| --- | --- | --- | --- | --- |
| `[F-S1b-1]` Stale S1b worklog / missing receipts / un-rebased `check:streams-types` | S1b | Blocking | **Resolved** (`c2c3097b2`, impl `8fbf08380`) | Rebased onto S1a `824665ba9`; all 4 lockfiles verified byte-identical to `332995ebb`; S1b worklog separates historical 25-file checkpoint from 29-file / 4-lockfile rebased tip; 5/5 canonical receipts in `.llm/tmp/fresh3-s1b-integration/` verified (`gitHead === actualGitHead === 8fbf08380`, `PASS`, recomputed SHA-256 `requestHash` matches worklog); `check:streams-types` + isolated `producer-consumer_type.ts` independently verified **PASS**. |
| `[F-S1b-2]` `<Head>` context loss, `<Suspense>` error swallow + late `<Head>`, `fresh-partial=true` rejected | S1b | Blocking (closed in S2) | **Open in isolated `c2c3097b2`; Resolved in S2 server `d7c4dca2d`** (`0b309bbc7`, `5738a2ab5`) | S1b worklog explicitly states isolated S1b renderer is superseded by S2. Independent probes on `d7c4dca2d` archive verified all 4 counterexamples fixed (see §2). |
| `[F-S1b-3]` `deno task doc:lint` exits 1 (8 `privateTypeRef` on `./mod.ts`) | S1b | Blocking | **Resolved** (per owner approval; enforced in S1c `cffd7b03b` + `f3a834cb2`) | Owner approved 7 root symbols + public `/types` + zero combined diagnostics + retained isolated results + vanishing-type test. Implemented and independently verified in S1c (see §3). |
| `[F-S1b-4]` Side-effect `import 'preact-render-to-string'` loads Preact 10 + inline catalog warning | S1b | Medium / Non-blocking | **Open (Non-blocking, deferred to S4c-2/S4c-3)** | Unchanged by design until S4 catalog cutover; `Fresh 2 peers stay isolated` and `deps:check` pass. |
| `[F-S1c-1]` Client resolves Node conditional export + versioned `npm:` server-only alias bypass | S1c | Blocking | **Resolved** (`205b75439`) | Ported `c3fd5ebeb` runtime fix into S1c. Verified `@fixture/codec/label` bundles `browser-codec` on client & `node-codec-` on server; `pkce-challenge` bundles `globalThis.crypto` (no `node:crypto`); versioned `npm:preact@11.2.0/compat/server` alias `'renderer'`, direct `'npm:preact@11.2.0/compat/server'`, and `'node:crypto'` are rejected on client; `import.meta.resolve('preact')` resolves to ESM `preact/11.2.0/dist/preact.mjs`. |
| `[F-S1c-2]` `fileApp` silently drops HTML document for `async _app.tsx` with styles/`entry.client` | S1c | Blocking | **Resolved** (`729f18cfc`) | `fileApp` (`src/entrypoints/internal-server.ts`) uses `async (props)` + `await component(render, props)`. Independently probed on `382c51379` archive for both `async _app.tsx` AND hook/context-using synchronous `_app.tsx` with styles + `entry.client`: both render complete `<!DOCTYPE html>...` with injected `<link>`/`<script>` and intact Preact `useState`/`useContext`. |
| `[F-S1c-3]` `entry.server.ts` `AppConfig` (`stream`, custom `app` shell) ignored for file routes | S1c | Blocking | **Resolved** (`729f18cfc`, `e91e8ca83`, `50c9c82d8`) | `codegen.ts` passes `app` to `fileApp(..., app)`; `fileApp` reads `root.renderingDefaults()`, inheriting `stream`, fallback `app` shell (`shell ?? app`), and `assets` (`{ ...configured, ...assets }` with generated precedence). Independently probed on `382c51379` archive and verified in `rou3-graph_test.ts` (`deno-server` file `_app` override + `node-server` `entry.server` custom shell + `<Suspense>` streaming). |
| `[F-S1c-4]` `codegen.ts:11` / `nitro-preset.ts:51` crash on JSR `https://` URLs + `publish:dry-run` warning | S1c | Blocking | **Resolved** (`43b08a875`, `f4de087f4`) | `notices.generated.ts` matches `THIRD_PARTY_NOTICES.md` byte-for-byte (verified). `framework-sources.ts` + `codegen.ts` validate `http:`/`https:` graphs offline via `deno install --cached-only --entrypoint --frozen` then `deno info --json --frozen`, reading exact `size` source bytes into memory. `publish:dry-run` verified **0 warnings** (`unanalyzable-import-meta-resolve` eliminated). Real offline loopback JSR `source` & `pack` tests + 0-hit uncached negative control all **PASS** on `382c51379` archive. |
| `[F-S1c-5]` `deno task doc:lint` exits 1 (23 `privateTypeRef` across 6 entrypoints) | S1c | Blocking | **Resolved** (`cffd7b03b`, `f3a834cb2`) | `--public-siblings` passes with exit `0`, retains identical isolated `packages` results (23 `privateTypeRef` across 6 entrypoints), rejects `--entrypoints` subsets, preserves strict default exit `1` & report schema, fails when a referenced type vanishes, and matches embedded CLI runner byte-for-byte (see §3). |
| `[F-S1c-6]` `islands.ts` uses `render()` instead of `hydrate()` | S1c | Scoped to S2 | **Unchanged in S1c (by design; S2 client out of scope)** | Preserves pre-S2 alpha negative control per RFC 0017. |
| `[F-S1c-7]` Unguarded `manifest[id].file` in `normalizeManifest` (`src/build/nitro-preset.ts:18`) | S1c | Minor / Non-blocking | **Open (Minor / Non-blocking)** | Still assumes external `imports`/`dynamicImports` entries exist in `manifest`; non-blocking. |

---

## 2. Detailed Independent Verification Results

### 2.1 All Four Lockfile Corrections (`824665ba9..c2c3097b2..382c51379`)
- Inspected exact `git diff 824665ba9..382c51379` across all 4 lockfiles:
  - `deno.lock` (+1 line: `"npm:preact-render-to-string@^6.8.3"` under `jsr:@netscript/fresh-runtime@0.0.11`)
  - `packages/fresh-ui/deno.lock` (+1 line: identical)
  - `packages/cli/e2e/fixtures/desktop-native/deno.lock` (+1 line: identical)
  - `resources/examples/expo-streams/deno.lock` (+1 line: identical)
- `git diff 332995ebb c2c3097b2` across all 4 lockfiles is **0 bytes** (byte-identical to the prior reviewed lock corrections).
- `git diff c2c3097b2..382c51379` introduces **0 lockfile changes** and **0 catalog changes**.
- Independently executed on `382c51379` archive:
  - `check-private-lock-workspace.ts`: `private-lock-workspace PASS locks=1`
  - `scan-jsr-centralization.ts --fail-on-violation`: **PASS**
  - `audit-file-link.ts --fail-on-violation`: **PASS**
  - `check-zod-alignment.ts`: `zod-alignment PASS instances=zod@3.25.76,zod@4.6.7 residual-v3=@olli/kvdex@3.6.7`
  - `deno task check:streams-types` + isolated `packages/plugin-streams-core/tests/type-fixtures/producer-consumer_type.ts` (`--no-lock`): **PASS**
- Canonical `deps-check` receipts in `.llm/tmp/fresh3-s1b-integration/deps-check.json` (`8fbf08380`) and `.llm/tmp/fresh3-s1c-integration/checked/deps-check.json` (`f3a834cb2`) both record `outcome: PASS`, `exitCode: 0`, including `deps:check:reference-locks` across all 3 reference locks.

### 2.2 S2 Server Verification for `[F-S1b-2]` (`d7c4dca2d28d8f11443847b866461d87cbe38854`)
Executed focused live probes directly against the archived `d7c4dca2d` `packages/fresh-runtime/mod.ts`:
1. **`<Head>` inside `Context.Provider`:** `<ThemeCtx.Provider value="dark"><Head><MetaFromContext /></Head><p>body</p></ThemeCtx.Provider>` rendered `<!DOCTYPE html><html><head><title>theme:dark</title></head><body><p>body</p></body></html>` (**PASS**; single-pass extraction via `HeadEntries`).
2. **`<Suspense>` boundary error vs fatal shell error (`5738a2ab5` refinement):**
   - When `<Broken />` inside `<Suspense fallback={<span>wait</span>}>` suspends then throws `new Error('boom-in-suspense')`, `d7c4dca2d` intentionally **recovers the failed boundary** (HTTP `200`, keeps `<span>wait</span>` and healthy sibling `<p>healthy-sibling</p>`, rolls back abandoned boundary bindings via `StreamBoundaries`) and publishes `Error('boom-in-suspense')` to `node:diagnostics_channel` channel `'netscript.fresh.render.error'` (verified `['boom-in-suspense']` received by subscriber).
   - A fatal shell error outside `<Suspense>` (`throw new Error('fatal-shell-boom')`) still rejects the stream (`fatal-shell-boom` caught).
   - This contract is explicitly documented in `packages/fresh-runtime/docs/architecture.md` and covered by `tests/streaming-concurrency_test.ts`.
3. **Late `<Head>` inside `<Suspense>`:** Using a gated promise resolved after the opening chunk flushes, verified first chunk contains `<title>early-title</title>` + `<span>loading</span>`, and deferred chunk contains `<template data-fresh-head><title>late-title</title></template>` + `<span>loaded</span>` (**PASS**).
4. **`fresh-partial=true` & `Fresh-Partial` header precedence (`src/server/context.ts`):**
   - `?fresh-partial=true` + `Sec-Fetch-Dest: empty`, `Sec-Fetch-Site: same-origin`, `Sec-Fetch-Mode: cors` -> `ctx.isPartial === true` (**PASS**).
   - `?fresh-partial=true` without `Sec-Fetch-*` -> `ctx.isPartial === false` (**PASS**).
   - `?fresh-partial=true` + positive `Sec-Fetch-*` + `Fresh-Partial: false` -> `ctx.isPartial === false` (**PASS**, explicit header takes precedence).
   - `Fresh-Partial: true` -> `ctx.isPartial === true` (**PASS**).

### 2.3 Owner-Approved `doc:lint` Contract, `--public-siblings` Strict Defaults, Vanishing-Type Failure & CLI Runner (`382c51379`)
Independently executed on the `382c51379` archive:
1. **Strict default unchanged:**
   - `deno run --allow-read --allow-run .llm/tools/run-deno-doc-lint.ts --root packages/fresh-runtime` -> **process exit `1`** (`STRICT_EXIT=1`), `source.exitCode === 0`, `'publicSiblings' in source === false`, `combinedTotal === 0`, `combinedExitCode === 0`, isolated `privateTypeRef` sum === `23` across 6 entrypoints (`./mod.ts`: 8, `./src/entrypoints/events.ts`: 4, `./src/entrypoints/internal-client.ts`: 3, `./src/entrypoints/internal-server.ts`: 4, `./src/entrypoints/runtime.ts`: 3, `./src/entrypoints/vite.ts`: 1).
2. **`--public-siblings` mode:**
   - `deno run --allow-read --allow-run .llm/tools/run-deno-doc-lint.ts --root packages/fresh-runtime --public-siblings` -> **process exit `0`** (`SIBLINGS_EXIT=0`), `source.publicSiblings === true`, `packages` array **deep-equal** to strict report (all isolated counts and `entrypointExitCodes` preserved).
   - `--public-siblings --entrypoints ./mod.ts` -> **process exit `1`** (`SUBSET_EXIT=1`: `Error: --public-siblings requires the full manifest export map`).
3. **7 root symbols + 16 `/types` contracts + combined `deno doc --lint`:**
   - Verified in `packages/fresh-runtime/tests/doctrine-shape_test.ts`: asserts exact 7 root symbols (`App`, `Head`, `IS_BROWSER`, `Partial`, `createDefine`, `defineConfig`, `navigating`), exact 16 `/types` symbols, and combined `deno doc --lint --frozen` exit `0` across all 11 manifest entrypoints.
4. **Vanishing referenced type failure (both unit test AND live negative probe):**
   - `.llm/tools/run-deno-doc-lint_test.ts`: **2/2 PASS** (covers strict default exit `1`, `--public-siblings` exit `0` with identical `packages`, `--entrypoints` rejection, missing JSDoc rejection, and vanishing exported type `Context` failing with exit `1` and `totalPrivateTypeRef: 1`).
   - **Independent live negative probe** on a disposable copy of `packages/fresh-runtime` removing `AppConfig` from `src/entrypoints/types.ts`:
     - `run-deno-doc-lint.ts --root packages/fresh-runtime --public-siblings` exited **`1`** (`totalPrivateTypeRef: 1`, attributed to `src/server/app.ts`).
     - `doctrine-shape_test.ts` (`the full public graph...`) exited **`1`** (`error[private-type-ref]: public type 'defineConfig' references private type 'AppConfig'`).
5. **Embedded CLI runner (`packages/cli/src/kernel/assets/agent-tools.generated.ts`):**
   - Verified `EMBEDDED_AGENT_TOOL_FILES["run-deno-doc-lint.ts"]` is **byte-for-byte identical** (`12,329` bytes, `exactMatch: true`) to `.llm/tools/run-deno-doc-lint.ts`.
   - Executed `packages/cli/src/public/features/agent/init/init-agent_test.ts` on `382c51379` archive: **36/36 PASS** (38/38 combined with `run-deno-doc-lint_test.ts`).

### 2.4 Asynchronous `_app`, Inherited File-Route Defaults, Offline Loopback JSR & Member Gates (`382c51379`)
Independently executed on the `382c51379` archive:
- **Direct `fileApp` probes:**
  - `async _app.tsx` + CSS + `entry.client` -> full `<!DOCTYPE html><html><head><title>async-shell</title><link rel="stylesheet" href="/style.css"/><script type="module" src="/client.js"></script></head><body><p>hello-async</p></body></html>`.
  - Synchronous `_app.tsx` using `useState` + `Context.Provider` + CSS + `entry.client` -> `<body data-shell="hooked"><p>ctx:hooked</p></body>` with stylesheet & client entry injected and provider context intact.
  - Inherited `entry.server` `AppConfig` (`stream: true`, `app: CustomShell`, `assets: { 'entry.client': '/configured-client.js', extra: '/extra.js' }`): file route inherits `CustomShell`, generated `entry.client` (`/generated-client.js`) overrides configured key, explicit file `_app` overrides `CustomShell`, and `config: { skipAppWrapper: true }` omits the shell wrapper.
  - `notices.generated.ts` === `THIRD_PARTY_NOTICES.md`: **`true`** (byte-exact).
- **Member validation on `382c51379` archive:**
  - `deno task --cwd packages/fresh-runtime check`: **PASS** (42 files)
  - `deno task --cwd packages/fresh-runtime lint`: **PASS** (42 files)
  - `deno task --cwd packages/fresh-runtime fmt:check`: **PASS** (42 files)
  - `deno task --cwd packages/fresh-runtime doc-lint`: **PASS** (`Checked 11 files`, 0 lint errors; same 88 upstream `@types/node`/`vite` external resolution warnings)
  - `deno task --cwd packages/fresh-runtime publish:dry-run`: **PASS** (0 slow-type errors, **0 warnings** — `unanalyzable-import-meta-resolve` is gone)
  - `check-doctrine.ts --root packages/fresh-runtime`: **`FAIL=0 WARN=0 INFO=0`**
  - `deno task --cwd packages/fresh-runtime test`: **47/47 PASS** (`doctrine-shape_test.ts`: 11, `rendering_test.ts`: 15, `rou3-graph_test.ts`: 10 — including `deno-server`, `node-server`, 0-hit uncached origin, offline loopback JSR `source`, and offline loopback JSR `pack` — `router-specificity_test.ts`: 11).

---

## 3. Canonical Gate Receipts & Tracked Worklogs Audit

Every canonical gate receipt was inspected and its `requestHash` was independently recomputed using `canonicalRequest` + `sha256` from `.llm/tools/gates/contract.ts`:

### S1b Canonical Receipts (`.llm/tmp/fresh3-s1b-integration/`, impl `8fbf0838028e5747ba0daf5b1f88c400326d747a`)
| Receipt | `gitHead === actualGitHead` | Outcome / Exit | Recomputed `requestHash` | Matches JSON & S1b Worklog? |
| --- | --- | --- | --- | --- |
| `deps-check.json` | `8fbf08380` (match) | `PASS` / `0` | `3a086199f85f524121eafaf046e6ba2fd05d13e345424e131779520f4915443c` | **Yes** |
| `assets-barrel.json` | `8fbf08380` (match) | `PASS` / `0` | `5ffa1b31e5409e6fb3439e1305be9ca93e9a9ae06f2ae312670fa548e60d6ba8` | **Yes** |
| `quality-gate.json` | `8fbf08380` (match) | `PASS` / `0` | `c6db6c769ecde6fe832e8f68787c05aa93fb6c9b080338e63d15aa38e8ca46a4` | **Yes** |
| `jsdoc-example-compile.json` | `8fbf08380` (match) | `PASS` / `0` | `7694f229eacf59614f45449feba145d91ba6c78b7690af32565ae7516c128f70` | **Yes** |
| `readme-fences.json` | `8fbf08380` (match) | `PASS` / `0` | `f4107507aba35359551b19cbcc004b282d700eaba6d6dd6690c0ccc998429c73` | **Yes** |

### S1c Canonical Receipts (`.llm/tmp/fresh3-s1c-integration/checked/`, impl `f3a834cb24127a059ed15b32e67e1ea64c80aa5b`)
| Receipt | `gitHead === actualGitHead` | Outcome / Exit | Recomputed `requestHash` | Matches JSON & S1c Worklog? |
| --- | --- | --- | --- | --- |
| `quality-gate.json` | `f3a834cb2` (match) | `PASS` / `0` | `df1f83267e934e4ceb2ef27ba6ca2c1c4a8d81278f95f432f8012e5e3c12beb7` | **Yes** |
| `assets-barrel.json` | `f3a834cb2` (match) | `PASS` / `0` | `cdfb5a0390b980c9eb2e5f326f5e5ee5151c04fb2e75ad410d312242130e43ed` | **Yes** |
| `deps-check.json` | `f3a834cb2` (match) | `PASS` / `0` | `a2a89ac6aab99be9a8c370dd2e2dec5e60237eb94eccfa1ab0be806a5c9e4d40` | **Yes** |
| `mcp-export-corpus.json` | `f3a834cb2` (match) | `PASS` / `0` | `c87ab459deb59b3e2517b72e2ecff8ec4954f4bbec3bc9630c57a478c391aecd` | **Yes** |
| `doc-lint.json` (`--public-siblings`) | `f3a834cb2` (match) | `PASS` / `0` | `e5afbaa9179545a6e8a0401aba09f381cbdf0d03453f13b92acfd5507b119d1f` | **Yes** |

- **Evidence Provenance Note:** `.llm/runs/2026-12-16-fresh3-jsr-consumer/{test,publish-dry-run,quality}.json` are historical standalone receipts bound to pre-cherry-pick commit `53dbd7bbb09c240c5520b2fd2857c2c1a43cbb86` (taken on an S2-shaped branch with 53 tests and client partial files). They are informational provenance for the cherry-picked commit `43b08a875`; the authoritative integrated S1c gate evidence is `.llm/tmp/fresh3-s1c-integration/checked/` (bound to `f3a834cb2`) plus the independent archive execution above.

---

## 4. New Risks & Non-Blocking Observations

None of the following block S1c or train-gated S1b integration, but they should be tracked into S4 / follow-ups:

1. **`[N-S1c-1]` Public `@internal` method `App.prototype.renderingDefaults()` (`packages/fresh-runtime/src/server/app.ts:49`):**
   - Root top-level exports remain strictly the 7 approved symbols, and `renderingDefaults()` is marked `@internal` (chosen because `export let` failed doctrine A10 and symbol methods failed `isolatedDeclarations`). However, because it is a public class method, it appears in `deno doc --filter App mod.ts`, emitted `.d.ts` files, and the MCP export corpus (`50c9c82d8`). If stricter API encapsulation is desired later, a module-scoped `WeakMap<object, AppConfig<unknown>>` helper in `app.ts` would hide it from `App`'s public prototype without violating A10 or `isolatedDeclarations`.
2. **`[N-S1c-2]` JSR consumer npm-alias resolution & transitive entrypoint graph assumptions (`packages/fresh-runtime/src/build/vite-plugin.ts:1-10,153`):**
   - Passing `import.meta.resolve` as a callback parameter (`resolveNpm`) eliminates Deno's `unanalyzable-import-meta-resolve` publish warning and works offline in Deno 2.9.8 when consumer `npm:` specifiers are already installed in the consumer lock/cache (`deno install` project-wide, or imported in `build.ts` as in `scripts/jsr-fixture.ts`). Note that if a consumer only runs `deno install --entrypoint build.ts` without importing a `deno.json` `npm:` alias used exclusively by `routes/` or `entry.client.ts`, Deno's frozen resolver would require full project `deno install` first — worth keeping in mind for S4c-1/S4d consumer scaffolding.
   - `vite-plugin.ts` statically imports 8 entrypoints directly and relies on transitive reachability for `src/entrypoints/errors.ts` (via `mod.ts -> app.ts`) and `src/entrypoints/serializable.ts` (via `events.ts -> client/events.ts`). All 11 entrypoints are currently captured in `frameworkSources`, though adding those 2 explicit static imports would harden against future refactors.
3. **`[N-S1c-3]` Minor retained items:**
   - `[F-S1b-4]` (side-effect `import 'preact-render-to-string'` loads Preact 10 into workspace runtime graph + inline catalog warning) remains open until S4c-2/S4c-3.
   - `[F-S1c-7]` (`manifest[id].file` unguarded in `src/build/nitro-preset.ts:18`) remains a minor defensive edge.

---

## 5. Evidence vs Inspected-Only Results & Verification Limits

### Independently Executed & Verified (on Exact Archived Commits)
- `382c51379` archive: `packages/fresh-runtime` `check`, `lint`, `fmt:check`, `doc-lint`, `publish:dry-run` (0 warnings), `test` (**47/47 PASS**, including offline loopback JSR `source` & `pack`, 0-hit uncached origin, `deno-server` & `node-server` Nitro builds), `check-doctrine.ts --root packages/fresh-runtime` (`FAIL=0 WARN=0 INFO=0`), `check:streams-types` + isolated `producer-consumer_type.ts`, `check-private-lock-workspace.ts`, `scan-jsr-centralization.ts`, `audit-file-link.ts`, `check-zod-alignment.ts`, `run-deno-doc-lint.ts` (strict default exit `1`, `--public-siblings` exit `0`, `--entrypoints` subset exit `1`, vanishing `AppConfig` negative probe exit `1` on both runner and `doctrine-shape_test.ts`), `run-deno-doc-lint_test.ts` (**2/2 PASS**), `packages/cli/.../init-agent_test.ts` (**36/36 PASS**), byte-exact check of embedded `run-deno-doc-lint.ts` & `notices.generated.ts`, and direct `fileApp` probes (`async _app`, sync hook/context `_app`, inherited `entry.server` `AppConfig`, `skipAppWrapper`).
- `d7c4dca2d` archive: direct `F-S1b-2` probes (`<Head>` inside `Context.Provider`, `<Suspense>` boundary recovery + `netscript.fresh.render.error` diagnostics channel + fatal shell rejection, gated deferred late `<Head>` template emission, `fresh-partial=true` + `Sec-Fetch-*` + `Fresh-Partial: false` precedence).
- Receipt integrity: recomputed SHA-256 `requestHash` for all 5 S1b receipts (`8fbf08380`) and all 5 S1c receipts (`f3a834cb2`).

### Inspected from Receipts / Artifacts Only (Not Re-Run Locally)
- Repo-wide `quality:gate` (`quality:scan` + `arch:check` across all packages/plugins), full `check:assets-barrel` regeneration, full `check:mcp-export-corpus` regeneration, `deps:check:reference-locks` + `deps:check:db`, `docs:jsdoc-examples`, and `docs:readme-fences`: verified via canonical signed receipts in `.llm/tmp/fresh3-s1b-integration/` (`8fbf08380`) and `.llm/tmp/fresh3-s1c-integration/checked/` (`f3a834cb2`) rather than re-running heavy workspace gates.

### Verification Limits
- Not executed per review instructions: live CLI E2E (`deno task e2e:cli`), Docker/DinD containers, Chromium Playwright suites, standalone `.output/` live process HTTP smoke, public JSR registry publication or cold uncached network installs, full repo-wide `deno task check`/`deno task test`, or S2 client evaluation.
