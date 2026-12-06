# Worklog — `plan-rfc-fresh3-unified-web-runtime--rfc`

## 2026-12-03 — Spike Lane 5 & Provenance Baseline

- Completed **Spike Lane 5 (`fresh3-vite8-nitro`)** in
  `/home/agent/projects/laravel-framework-benchmarking-2026/extended/spikes/fresh3-vite8-nitro/`
  (`summary.json` / `REPORT.md`), isolated DinD (`--cpus=1.0 --cpuset-cpus=2`, Chromium 156 `5`
  cold + `5` warm runs, sampled container memory via `docker stats --no-stream {{.MemUsage}}`
  recorded as `appPeakMemMiB` in `summary.json:75`, not single-process RSS):
  - `21.45×` faster clean build (`1,005.01 ms` vs `21,556.97 ms`), **`-68.4%`** container memory vs
    Fresh 2 (`598.10 MiB` -> `188.90 MiB`), and **`-29.6%`** lower on raw Nitro+Preact without
    shell/double-render differences (`188.90 MiB` -> `132.90 MiB`, `-77.8%` vs Fresh 2
    `598.10 MiB`), `-60.3%` image size (`175.88 MB` vs `443.10 MB`), `2.03×` faster cold start
    (`343.11 ms` vs `695.96 ms`), and `9,244.09` RPS (`3.20×` over loopback) via raw Nitro
    `serverFetch()`.
  - Confirmed all `spike-fresh3-*` containers and networks were torn down cleanly.
- Transitioned to **RFC Mode** in `/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime`
  (`docs/rfc-fresh3-web-runtime`), initially at base `5593a7978` (Round-1 remote `4d63ba348`), later
  **rebased onto current `origin/main` = `dc8911386`** (incorporating RFC `0014` S3–S6: `#2756`,
  `#2757`, `#2759`, `#2761`, live `./a2ui` & `./mcp-apps`, and 8th Fresh browser suite
  `mcp-two-origin-sandbox_browser.ts`).
- **Provenance Identities:**
  - Plan / RFC generator session: `0018e261-d45e-4bfd-b0d8-d9dad0bba01a` (cross-family Antigravity
    subagent).
  - Round-1 independent evaluator session: `Astra xhigh RFC review: Fresh 3 & Unified Web Runtime`
    (`t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A3aeda8a1-7e5b-45b0-b6a8-38dc2490dd4e%3Adelegate-task%3Arfc-fresh3-astra-review-r1`,
    `codex` / `gpt-6.2-astra`, `reasoningEffort: xhigh`).
  - Round-2 independent evaluator session:
    `Astra xhigh RFC review R2: Fresh 3 & Unified Web Runtime`
    (`t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A3aeda8a1-7e5b-45b0-b6a8-38dc2490dd4e%3Adelegate-task%3Arfc-fresh3-astra-review-r2`,
    `codex` / `gpt-6.2-astra`, `reasoningEffort: xhigh`).

## 2026-12-03 — Round-1 & Round-2 Astra `xhigh` Reviews + Rebase onto `dc8911386`

- Received Round-1 `VERDICT: CHANGES_REQUESTED` against RFC SHA-256
  `a546fed3d337d5b40aef94183ab3e3c046f1822433630b2a32974b097f65e0ed`, ratified Owner Forks `F1`
  (`0.1.0` `@deprecated{removal: 0.2}` -> `0.2.0` removal) and `F2` (standalone `epic:web-runtime`
  umbrella), and produced Round-2 draft SHA-256
  `16bf295e8225fa93d5bcca53bf59005740d71874abf5af19ec97efdc47819d62`.
- Round-2 Astra `xhigh` returned **`VERDICT: CHANGES_REQUESTED`** citing three blockers (`S4`
  unscoped `--fail-on-violation` exiting 1 with 149 findings + 35 `packages/fresh` files exceeding
  `< 30` files, `S5` nonexistent `@netscript/sdk/http` `createHttpClientLink` & `handle.fetch`, `S3`
  re-baselining onto `dc8911386` `./a2ui`, `./mcp-apps`, and 8th browser suite) plus surgical
  refinements across `S1`–`S8` and `#2444`.
- Re-inspected every cited file directly at rebased `dc8911386` (`deno.lock:3099-3104` `better-call`
  `rou3@0.9.2`, `why.ts:82`, `check-doctrine.ts:373`, `surface-diff.ts:252`,
  `docs/architecture/doctrine/09:262`, `coordinator.ts:148`, `fresh-ui/deno.json` `85` `JSX.*`
  files, `fresh/deno.json:27` `8` browser suites, `scan-npm-catalog-compliance.ts:54`,
  `sdk/deno.json:6`, `service/types.ts:98`, `service-url.ts:135`, `_layout.tsx.template:1`,
  `deploy-group.ts:41`, `compile-runner.ts:119`, `with-bench-lock.sh:3`, `nitro/_presets.mjs:1081`,
  `rfcs/0010:213`, `page-compat.ts:8-42` `33` form re-exports, `fixtures/builders/**`,
  `docs/site/web-layer/**`, and issue `#2444`), and updated
  `rfcs/0000-fresh3-unified-web-runtime.md`, all 5 provenance files, and `astra-review-triage.md`
  cleanly for Round-3 verification.
- **Round-3 independent evaluator session:**
  `Hydrogen xhigh RFC verify R3: Fresh 3 & Unified Web Runtime`
  (`t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A3aeda8a1-7e5b-45b0-b6a8-38dc2490dd4e%3Adelegate-task%3Arfc-fresh3-hydrogen-verify-r3`,
  `antigravity` / `gemini-4-hydrogen`, `thought_level: xhigh`, `VERDICT: CHANGES_REQUESTED` against
  SHA-256 `03565fd9f3aca7cde6b903c5a531d11dedb112165326f1c260b66788b7d554eb` at `dc8911386`).

## 2026-12-03 — Round-3 Hydrogen `xhigh` Revision + Rebase onto `65652e201`

- Rebased `docs/rfc-fresh3-web-runtime` cleanly onto `origin/main` = `65652e201` (RFC `0014` S7
  `#2777`, increasing `packages/fresh-ui` `JSX.*` count from `85` to **`87`** via `flow-diagram.tsx`
  and `tool-approval-card.tsx`).
- Addressed all 4 Hydrogen R3 blockers and minor `S5`/`S7`/`S8` notes across
  `rfcs/0000-fresh3-unified-web-runtime.md` and the 6 active run files:
  1. Split `S1` into `S1a` (`19` files) + `S1b` (`26` files), unified strictly on
     `packages/fresh-runtime/src/entrypoints/vite.ts`, and enumerated `S2` (`16` files).
  2. Re-inventoried `87` `JSX.*` files (`S3a` `27`, `S3b` `26`, `S3c` `26`, `S3d` `22`), isolated
     `S3d`'s Preact 11 harness under `packages/fresh-ui/compat/preact11/` excluded from `--frozen`
     member checks until `S4c`, and distinguished member vs root tasks (`deno.json:128,131,161`).
  3. Audited all `43` `packages/fresh` files into `S4a` (`20`), `S4b` (`25`, `9` fixture dirs + all
     `5` Vite 7/`_fresh` test runners), `S4c` (`22`, atomic catalog + lock +
     `package-manifest_test.ts` `"catalog:"`/`deno pack`/clean-`DENO_DIR` + `vite.ts` without
     `unifiedRuntime` + temporary `SCAFFOLD_APP_IMPORTS.fresh` alias + local HTTP JSR proxy serving
     `deno pack` tarballs), `S4d` (`7`).
  4. Split `S6a` into `S6a-1` (`26`) + `S6a-2` (`23`, including
     `deploy-config-resolvers.ts:252,278`, `deno-deploy-preflight.ts:10`,
     `build-windows-prebuild.ts`, `generated-client-cache_test.ts`, `generated-quality-probes.ts`,
     and all omitted `@netscript/fresh-runtime` registries/copiers).
  5. Added `S5` `v1.<routerName>`/`rpcPath` note, standalone
     `tools/bench/fresh3-s1-regression.ts --preset deno-server --port 18080` contract (`S7` `8`
     files), `partials.md:92,130` (`PageErrorPrimitives`/`PagePartialLinkProps`), promoted
     `./navigation/mod.ts:24-39`, `catalog.ts:193` `DefinePageMethodHandler`, `route/types.ts:283`
     `PairedRouteTarget`, and `packages/fresh/deno.json:29` type-fixture wiring (`S8`).
- **Round-4 Candidate Verification Output:** Formatted & checked all 8 files (`deno fmt --check`),
  verified repo doc links (`deno task docs:links`: `docs=105`, `0` broken links/anchors/orphans),
  and recorded Round-4 target RFC SHA-256:
  `0306c4758cac636681d8aa94c0c772e9a1dab0eb6c735d5a49e046222c9d7441`.
- **Round-4 independent evaluator session:**
  `Hydrogen xhigh verify R4: Fresh 3 Unified Web Runtime RFC`
  (`t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A45e06c65-a613-4088-addd-3a5d5b58f6ac%3Adelegate-task%3Arfc-fresh3-hydrogen-verify-r4`,
  `antigravity` / `gemini-4-hydrogen`, `thought_level: xhigh`, `VERDICT: CHANGES_REQUESTED` against
  SHA-256 `0306c4758cac636681d8aa94c0c772e9a1dab0eb6c735d5a49e046222c9d7441` at `65652e201`).

## 2026-12-03 — Round-4 Hydrogen `xhigh` Fixes & Zero-Alias Refinements (`65652e201`)

- Recorded Round-4 `CHANGES_REQUESTED` verbatim in `plan-eval.md` (and removed standalone `---`
  separators outside blockquotes between Round headings so `deno fmt` avoids the dprint `> ---`
  oscillation while preserving every reviewer quote verbatim).
- Resolved all 4 Hydrogen Round-4 blockers and tightened all slice boundaries to `< 30` files with
  zero bare-specifier import-map aliases:
  1. Exported `createDefine` from `packages/fresh-runtime/mod.ts` in `S1a` (`19` files), re-exported
     it from `packages/fresh/src/runtime/server/mod.ts` in `S4a` (`21` files, also adding
     `'.output'` ignore to `packages/fresh/src/application/route/manifest.ts:20`), and eliminated
     illegal bare-specifier `'fresh'` aliases across `S4c-1` (`26` files, pre-cutover CLI
     registry/closures/copiers/`.output` ignores + showcase/E2E gates switched directly to
     `@netscript/fresh-runtime`), `S4c-2` (`26` files, atomic catalog/lock/`fresh`/`fresh-ui` +
     `markdown-renderer.test.ts:256` `.output/server/index.mjs` + `generators-config_test.ts` +
     `production-theme_test.ts:23-41` + `generated-browser-fixture.ts:101-108`), and `S4c-3` (`5`
     files, retiring `FRESH_PLUGIN_VITE` and `fresh-adapter{,_test}.ts` + `write-init.ts`).
  2. Moved `S3d`'s `5` Preact `11.2.0` + Vite `8.4.1` harness files outside `--root packages` to
     `tools/compat/fresh-ui-preact11/` so root `deno.json:39,170,181` checks remain green until
     `S4d` (`15` files, explicitly including `coordinator_test.ts`, `form-navigation_browser.ts`,
     registered resolver suites, and harness deletion).
  3. Corrected `packages/cli/src/kernel/adapters/deno-deploy/deno-deploy-cli.ts` in consolidated
     `S6a` (`26` files) and reconciled `S4` (`42` audited importers/fixtures/runners +
     `route/manifest.ts:20`).
  4. Split `S8` into `S8a` (`28` files, enumerating all `7` `page-compat/*.ts` modules and noting
     `page-types.ts` deprecations propagate via `form/mod.ts:92-94`) + `S8b` (`<= 14` files), and
     refreshed every `astra-review-triage.md` line pointer to exact post-fmt lines.
- **Round-5 Candidate SHA-256:** `2fd4ff42fb30389bf5fca523e08c429253f084098b58af076936adcf498b9816`.

## 2026-12-03 — Round-5 Hydrogen `xhigh` Fixes & Carrier Sync (`65652e201`)

- Appended Hydrogen Round-5 verdict (`CHANGES_REQUESTED` against
  `2fd4ff42fb30389bf5fca523e08c429253f084098b58af076936adcf498b9816`) verbatim to `plan-eval.md`
  (`L688-861`).
- Resolved all 4 Hydrogen Round-5 blockers + doctrine/corpus carrier sync + 3 minor fixes:
  1. **`S1a` (`24`) & `S1b` (`28`, `29` w/ optional `arch-debt.md`):** Added `06-archetypes.md`,
     `10-codebase-verdict-and-handoff.md`, `check-doctrine-docs_test.ts` (`38 -> 39`),
     `agent-docs.generated.ts`, and `export-surface-corpus.generated.ts` to `S1a`, and
     `agent-docs.generated.ts` + `export-surface-corpus.generated.ts` to `S1b` with
     `check:assets-barrel` & `check:export-surface-corpus` gates.
  2. **`S4c-1` (`26`):** Replaced unneeded `publish-assets.generated.ts` pair with
     `plugins/streams/src/adapter/resources/{consumer/consumer.stub.ts,resources.test.ts}` (`:113` /
     `:121` / `:192` -> `@netscript/fresh-runtime`) and gated `deno task check:emitted-samples`.
  3. **`S4c-2` (`27`):** Removed unneeded `publish-assets.generated.ts` pair; expanded
     `generated-browser-fixture.ts` (`3,101-108`) & `generators-config_test.ts`
     (`112,165-188,427-432`); preserved verbatim `DESIGN_ROUTE_GROUP_PATTERN` `ignore` rule +
     `islandSpecifiers` on `createNetScriptVitePlugin`; added
     `probe-generated-guarded-service.ts:147`, `generated-quality-probes.ts:148,182`, and
     `generated-client-cache_test.ts:190,216`.
  4. **`S4c-3` (`7`), `S4d` (`19`) & `S6a` (`18`):** Moved `plugins/ai` Preact 11 update into
     `S4c-3`, added `4` doc/provenance carriers (`agent-docs-prose.generated.ts`,
     `.llm/assets/agent-docs/provenance.json`, `mcp/publish-assets.generated.ts`,
     `agent-docs.generated.ts`) to `S4d`, removed unneeded carriers/moved files from `S6a` (`18`),
     fixed `S4a` (`21 -> 20` unique files), fixed `compile-targets.ts:154 -> 155`, and corrected
     every `astra-review-triage.md` line bound against post-fmt files.
- **Round-6 Candidate SHA-256:** `9f9f3d1a3bae2a7e3dc9d19aa4715c0fdcce5d038a342479ef4877244c6c9483`.
- **Round-6 independent evaluator session:**
  `Hydrogen xhigh verify R6: Fresh 3 Unified Web Runtime RFC`
  (`t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A45e06c65-a613-4088-addd-3a5d5b58f6ac%3Adelegate-task%3Arfc-fresh3-hydrogen-verify-r6`,
  `antigravity` / `gemini-4-hydrogen`, `thought_level: xhigh`, `VERDICT: CHANGES_REQUESTED` against
  SHA-256 `9f9f3d1a3bae2a7e3dc9d19aa4715c0fdcce5d038a342479ef4877244c6c9483` at `65652e201`).

## 2026-12-03 — Round-6 Hydrogen `xhigh` Fixes & Pre-Execution Hardening (`65652e201`)

- Appended Hydrogen Round-6 verdict verbatim to `plan-eval.md`.
- Resolved all 5 Hydrogen Round-6 blockers + proactive workspace-count/Preact-11 sweeps + 2 minor
  `astra-review-triage.md` line fixes:
  1. **`link.tsx:1,48` + `stream.ts` + `export-surface-corpus` in `S4a` (`23`):** Migrated
     `JSX.HTMLAttributes` -> `HTMLAttributes` from `'preact'` (`link.tsx:1,48`) for Preact `11.2.0`
     compat, moved locked-stream `.cancel()` fix (`stream.ts`) from `S4c-2` into `S4a`, and added
     `export-surface-corpus.generated.ts` (`deno task check:mcp-export-corpus`).
  2. **`server/mod.ts` + corpus in `S5` (`11`):** Explicitly included
     `packages/fresh/src/runtime/server/mod.ts` (`createNitroServiceHandler` export) and
     `export-surface-corpus.generated.ts` in `S5`.
  3. **Lockfile & Workspace-Count Sync (`S1a` `28`, `S1b` `25` base / `<= 28`, `S2` `18`):** Removed
     redundant `packages/fresh-runtime/LICENSE`, added `packages/fresh-ui/deno.lock` + all `5`
     workspace-count test files (`check-doctrine-docs_test.ts`, `check-doctrine_test.ts`,
     `check-root-coverage_test.ts`, `jsdoc-example-compiler_test.ts`, `snippet-compiler_test.ts`) to
     `S1a` (`28`), moved `client/{head,markers}.ts` from `S1b` (`25` base, `<= 28` w/ locks +
     optional `arch-debt.md`) to `S2` (`18`), and wired `deno task deps:check` and
     `deno task --cwd packages/fresh-ui check` on `S1a`/`S1b`.
  4. **`S4c-1` (`27`), `S4c-2` (`28`), `S4c-3` (`19`), `S4d` (`22`):** Moved
     `probe-generated-guarded-service.ts:147` forwarder to `S4c-1` (`27`); expanded
     `generated-client-cache_test.ts` to `:15,103,147-164,190-217`, updated
     `packages/fresh-ui/registry.json` + `src/registry/assets/registry.generated.ts`,
     `markdown-renderer.test.ts:74,256`, `plugins/streams/.../resources.test.ts:193-194`, and
     `export-surface-corpus.generated.ts` in `S4c-2` (`28`); moved
     `packages/fresh-runtime/deno.json` catalog switch + all remaining Preact 10 refs
     (`registry-deno-json{,_test}.ts`, `utility-prose.ts`, `gaps-install.test.ts`,
     `secret-kv-chips-lock.test.ts`, `render-resource-slice_test.ts`,
     `tools/docs-site/fresh-ui/generate.ts`, `tools/fresh-ui-browser/*`, legacy fallback cleanup)
     into `S4c-3` (`19`); added `docs/site/reference/fresh-runtime/index.md` + `xref.ts` +
     `check-exports-drift.ts` (`docs:exports-drift`, `publish:readiness`) to `S4d` (`22`).
  5. **`check:mcp-export-corpus` (`deno.json:127`) & `S3a` (`28`) / `S8a` (`29`):** Replaced stale
     `check:export-surface-corpus` everywhere outside historical `plan-eval.md` quotes, and added
     `export-surface-corpus.generated.ts` + `check:mcp-export-corpus` gate to `S3a` (`28`) and `S8a`
     (`29`).
- **Round-7 Candidate SHA-256:** `770cc2b08f686ffd533a36eccb5782e5f85a24f2bd765b1c6e957a49dc771ef4`.
- **Round-7 independent evaluator session:**
  `Hydrogen xhigh verify R7: Fresh 3 Unified Web Runtime RFC`
  (`t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A45e06c65-a613-4088-addd-3a5d5b58f6ac%3Adelegate-task%3Arfc-fresh3-hydrogen-verify-r7`,
  `antigravity` / `gemini-4-hydrogen`, `thought_level: xhigh`, `VERDICT: CHANGES_REQUESTED` against
  SHA-256 `770cc2b08f686ffd533a36eccb5782e5f85a24f2bd765b1c6e957a49dc771ef4` at `65652e201`).

## 2026-12-03 — Round-7 Hydrogen `xhigh` Fixes & Empirical Preact 11 / `scopes` Hardening (`65652e201`)

- Appended Hydrogen Round-7 verdict verbatim to `plan-eval.md:1075-1262`.
- Empirically verified under `deno check` on both `preact@^10.29.8` and `preact@^11.2.0`
  (`isolatedDeclarations: true`): `link.tsx:1,48` (`FreshLinkAriaRole` +
  `Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'role'>`), Preact element attribute spreads
  (`ButtonHTMLAttributes` / `LabelHTMLAttributes` / `FormHTMLAttributes` / `DetailsHTMLAttributes` /
  `FieldsetHTMLAttributes` / `DialogHTMLAttributes`), and side-by-side W3C Deno `scopes`
  (`rou3@^0.7.12` + `rou3@^1.0.0`).
- Resolved all 4 Round-7 blockers (`R7-B1`–`R7-B4`), both minors (`RFC:765-836` `S3a` `28` +
  `snippet-compiler_test.ts:23,40` `catalogCount: 42 -> 47`), plus proactive root `deno.json`
  `"workspace"` (`"packages/*"` auto-discovery — no duplicate `./packages/fresh-runtime`) and
  `"license": "Apache-2.0"` fixes: split `S1` -> `S1a` (`25`), `S1b` (`15`), `S1c` (`22` base /
  `<= 25` conditional with concrete `./internal/client` & `./internal/server` exports, zero
  wildcards), updated `S4c-2` (`29`, incl. `check-scaffold-provider-boundary.ts:4`) and `S4c-3`
  (`20`, cleaning temporary `SCOPED_MEMBER_IMPORTS`).
- **Round-8 Candidate SHA-256:** `77f25acf6fa0eefa02e8f2607aba8986bff4f07c94fb2a8ef24912f43dd1a9e5`.
- **Round-8 independent evaluator session:**
  `Hydrogen xhigh verify R8: Fresh 3 Unified Web Runtime RFC`
  (`t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A45e06c65-a613-4088-addd-3a5d5b58f6ac%3Adelegate-task%3Arfc-fresh3-hydrogen-verify-r8`,
  `antigravity` / `gemini-4-hydrogen`, `thought_level: xhigh`, `VERDICT: CHANGES_REQUESTED` against
  SHA-256 `77f25acf6fa0eefa02e8f2607aba8986bff4f07c94fb2a8ef24912f43dd1a9e5` at `65652e201`).

## 2026-12-03 — Round-8 Hydrogen `xhigh` Preact 11 / Empirical Type-Check Hardening (`65652e201`)

- Appended Hydrogen Round-8 verdict verbatim to `plan-eval.md:1264-1504`.
- Empirically verified `preact@11.2.0/src/dom.d.ts` `AnchorAriaRoles` exact 15-member union and
  `ControlProps.role` incompatibility on `<input>`, `<select>`, `<textarea>`.
- Applied all 3 R8 blockers + both minors across RFC and all run files:
  - **`R8-B1` (`S3` `87 -> 90` migrated files):** Added `desktop-update-prompt.tsx:46,89` (`S3b`
    `27`), `hover-card.tsx:48,53` (`S3c` `27`), and `Toast.tsx:39-41,110` (`S3d` `23`), keeping
    `S3a` at `28`; documented dual `preact@^10.29.8` / `^11.2.0` fixes (`TS2312` aliases,
    `<div role='status'>`, `useRef<... | undefined>(undefined)`, conditional `href` in
    `pagination.tsx:92-96`, role-omitted element spreads).
  - **`R8-B2` (`S4a` `23 -> 25`):** Added `form/_internal/prop-types.ts:165-299` (remove
    overly-broad `ControlProps.role`) + `form/control-props-element-assignability_test.tsx:12-14`
    and spelled the 15-member `FreshLinkAriaRole` union in `navigation/link.tsx:48`.
  - **`R8-B3` (`S4c-1` `27 -> 28`, `S4c-3` `20`):** Added
    `showcase/ai/app/NorthwindChat.tsx.template:52,55` to `S4c-1` (`28`) and expanded `S4c-3` item
    `(15)` `render-resource-slice_test.ts` to `:384-385,441-475` (migrating inline `components.tsx`
    to Preact 11 element attribute types).
  - **Minors:** Added explicit `"version": "0.0.10"` on `packages/fresh-runtime/deno.json` (`S1a`)
    and fixed all 6 minor line/count prose notes (`plan.md` `S5` `11`, `research.md` `S8a` `29`,
    full paths for `bind-desktop-rpc-window_test.ts:182` and `jsr-specifiers.ts:8`, plus refreshed
    `astra-review-triage.md` & `worklog.md` pointers).

## 2026-12-03 — Round-9 Hydrogen `xhigh` Empirical Preact 11 Remediation (`65652e201`)

- Appended Hydrogen Round-9 verdict verbatim to `plan-eval.md:1506-1720`.
- Applied all 4 Round-9 blockers (`R9-B1`–`R9-B4`) and both minor notes across the RFC & synced run
  files:
  - **`R9-B1` (`S4a` `25 -> 28` & `S4d` `22`):** Added `form/_internal/descriptor-types.ts:46-48`,
    `form/field-descriptors/descriptor.ts:69-71`, and `form/field-descriptors/aria-data.ts:14-17`
    (`const TOverrides`), removed `ControlProps.type` (`:134`) & `list` (`:164`) alongside `role`
    (`:165-299`) in `form/_internal/prop-types.ts`, added 0-arg `<input>` test coverage in
    `control-props-element-assignability_test.tsx`, and aligned
    `docs/site/web-layer/form.md:215,226-232,270` in `S4d`.
  - **`R9-B2` (`S3` `90 -> 91`, `S3d` `23 -> 24`):** Added
    `packages/fresh-ui/tests/_fixtures/minimal-dom.ts:20-69` (`MinimalNode.remove(): void`) to
    `S3d`, unblocking all 6 DOM-removal tests in `a2ui_surface_renderer_test.tsx` &
    `mcp_apps_frame_and_policy_test.tsx` under `preact@^11.2.0`.
  - **`R9-B3` + Minor 1 (`S3a`/`S3b`/`S3c`/`S3d`):** Preserved `role?: 'dialog' | 'alertdialog'` on
    `DialogContentElementProps` & `SheetContentElementProps`, typed `input.tsx:11-27` spreads via
    `InputHTMLAttributes<HTMLInputElement>` with `{ ...props, type }`, passed explicit
    `type='password'` in `key-value-editor.tsx:180-181` & `secret-field.tsx:277-278`, and moved
    `select.tsx:54` from `S3c` to `S3d`.
  - **`R9-B4` (`S4c-3` item `(15)`, `20` files):** Specified `InlineNotice` at
    `render-resource-slice_test.ts:468-470` as `Omit<HTMLAttributes<HTMLDivElement>, 'role'>` +
    `role?: 'status' | 'alert'` rendering `<div {...props}>`.
  - **Minor 2:** Synced `astra-review-triage.md` with Round-9 triage and exact post-`deno fmt` line
    pointers across `RFC` and `plan.md`.

## 2026-12-03 — Round-10 Hydrogen `xhigh` Verification (`VERDICT: PASS`)

- **Round-10 Candidate SHA-256:** `ab4494b8a624430fee983a42962d55b1c2dc9ec3d3f3b364551c47b790764725`
  (`HEAD` `65652e201`, unchanged).
- **Round-10 independent evaluator session:**
  `Hydrogen xhigh verify R10: Fresh 3 Unified Web Runtime RFC`
  (`t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A45e06c65-a613-4088-addd-3a5d5b58f6ac%3Adelegate-task%3Arfc-fresh3-hydrogen-verify-r10`,
  `antigravity` / `gemini-4-hydrogen`, `thought_level: xhigh`, **`VERDICT: PASS`** against SHA-256
  `ab4494b8a624430fee983a42962d55b1c2dc9ec3d3f3b364551c47b790764725` at `65652e201`).
- Appended Hydrogen Round-10 verdict verbatim to `plan-eval.md`.
- **Verified Baseline & Empirical Preact 11 (`^11.2.0`) + Dual `^10.29.8` Checks (`0` blockers):**
  `packages/fresh-ui` (`382` files `0` errors; `a2ui` + `mcp_apps` `16 passed`; UI sweep
  `169 passed`), `packages/fresh` (`276` files `0` errors + `form_docs_probe.tsx`; `320 passed`
  src + `39 passed` tests + `5 passed` form tests), `packages/cli` (`998` files `0` errors;
  `render-resource-slice_test.ts` `6 passed`; `NorthwindChat.tsx` `0`), `plugins/{ai,streams}`
  (`24 passed`), and docs generator (`80` pages, `24` presets).
- **Carry-forward non-blocking implementation notes for `S3a` execution:**
  1. In `dialog.types.ts` / `use-dialog.ts:75,121` and `sheet.types.ts` / `use-sheet.ts:82,129`,
     narrow `getContentProps`'s `props` parameter `role?: 'dialog' | 'alertdialog'` and omit
     `'role'` on `DialogTitleElementProps` / `SheetTitleElementProps` + `getTitleProps`.
  2. In `combobox.types.ts` / `use-combobox.ts:117`, preserve
     `InputHTMLAttributes<HTMLInputElement> &
     MachineDataAttributes` and cast the merged object
     to `ComboboxInputElementProps` to avoid `Omit` union collapse at `Combobox.tsx:37`.
