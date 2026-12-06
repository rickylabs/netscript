# Worklog — Transactional Frontend & DevTools Registry Emission (#930, #1475)

## 2026-12-06 — Bootstrap & Research

- Branch `feat/cli-transactional-frontend-devtools-emission` created from `origin/main` @ `b01c8efba`.
- Issues `#930` and `#1475` read in full and linked.
- Reviewed skills (`netscript-doctrine`, `netscript-harness`, `netscript-cli`, `netscript-tools`, `netscript-pr`), RFC 0005 (§6, §10, §13, §14), Accepted RFC 0010, and `.llm/runs/plan-frontend-contrib--seed/design/canonical/{01,03,04,05,06}-*.md`.
- Inspected merged W1 foundations:
  - `#2833` (`35f5858f0`): `@netscript/devtools-core` and `@netscript/plugin-frontend-core` `contracts/v1` via `deno doc` and source.
  - `#2834` (`538fb6f83`): `.withFrontend` pointer axis, `netscriptInstall.installation`, `frontend-module-resolver.ts`, `frontend-handshake-probe.ts`, `frontend-handshake-sync.ts`.
  - `#2841` (`b01c8efba`): `createPathContainment`, `PathContainmentError`, pre-flight resolution in `installed-runtime-registry-generator.ts`.
- Baseline doctrine check on `packages/cli` at `b01c8efba`: `FAIL=0 WARN=74 INFO=1` (`deno run --allow-read --allow-run .llm/tools/fitness/check-doctrine.ts --root packages/cli`).
- Noted directory child-count limits (`F-16` cap 12): `kernel/application/plugin/` (12), `kernel/adapters/config/plugin-manifest/` (12), `public/features/generate/plugins/` (14). Organized new code under `packages/cli/src/public/features/generate/{replace-set,frontend,devtools}/`.
- Checked `plugin-check-command_test.ts`: verified projects with zero frontend pointers and no pre-existing `.netscript/generated/{app,devtools}` directories must not gain spurious generated files during `generate plugins`.
- Wrote `plan.md` and `drift.md`.

## 2026-12-06 — Implementation & CLI Lifecycle Wiring

- Built shared L12 transactional replace-set helper once (gate F-2) under `packages/cli/src/public/features/generate/replace-set/`:
  - `contracts.ts`, `replace-set-fs.ts`, `replace-set-transaction.ts`, `check-runner.ts`, `subpath-resolver.ts`, `envelope-loader.ts`, `emit-all-registries.ts`, `mod.ts`.
  - Every target, staging, backup, existing entry, project config, and local package export target goes through `#2841`'s `createPathContainment` / `resolveLexicalContainedPath` before the first mutation.
- Built `app` frontend emitter (`#930`) under `packages/cli/src/public/features/generate/frontend/`:
  - `contracts.ts`, `route-collisions.ts`, `resolve-frontend-items.ts`, `resolve-frontend.ts`, `render-frontend.ts`, `emit-frontend-registry.ts`, `mod.ts`.
  - Emits full 6+1 set under `.netscript/generated/app/` (`frontend.registry.ts`, `frontend.islands.ts`, `frontend.routes.ts`, `frontend.css` with `@layer ns-plugins, ns-app;`, `frontend.gateway.ts`, `frontend.check.ts`, `frontend.diagnosis.json`).
  - Full collision checks: duplicate route patterns (`:id` vs `:jobId`, `[id]` vs `:id`, cross-plugin dynamic/static, optional, catchall), reserved paths (`/_fresh`, `/api`, `/api/plugins`, `/_ns`, raw and under host `basePath`), `basePath` conflicts (exact and nested prefix), `_layout` rejection, and `K-11` filename/param parity.
- Built DevTools emitter (`#1475`) under `packages/cli/src/public/features/generate/devtools/`:
  - `contracts.ts`, `parse-devtools.ts`, `resolve-devtools.ts`, `render-devtools.ts`, `emit-devtools-registry.ts`, `mod.ts`.
  - Emits all 6 files under `.netscript/generated/devtools/` (`devtools.registry.ts`, `devtools.islands.ts`, `devtools.routes.ts`, `devtools.css`, `devtools.check.ts`, `devtools.diagnosis.json`).
  - Enforces L6 generate-time rejection of out-of-range `order` (`101`, `-101`, `1.5`, `NaN`) via `DevToolsEmissionError('order-out-of-range')` wrapping `ContributionContractError('order-out-of-range')`; forces `<devtoolsBase>/p/<mountId>/...` routes and warns on ignored envelope `base`.
- Wired CLI lifecycle commands:
  - `generate-plugin-registries-command.ts`, `install-plugin.ts`, `install-local-plugin.ts`, `local/features/plugins/plugins-group.ts`, `update-plugin-command.ts`, `remove-plugin.ts`, `plugin-removal-plan.ts`, `public-command-dependencies.ts`.
  - Added `@netscript/devtools-core` (`0.0.10`) to `packages/cli/deno.json` and refreshed the 4 workspace/reference locks (`deno.lock`, `packages/fresh-ui/deno.lock`, `packages/cli/e2e/fixtures/desktop-native/deno.lock`, `resources/examples/expo-streams/deno.lock`, +1 line each).
- Kept every new source file <= 428 lines (`F-1`) and every new directory <= 10 children (`F-16`); `check-doctrine.ts --root packages/cli` remains at exact baseline `FAIL=0 WARN=74 INFO=1`.

## 2026-12-06 — Failing-First Negative-Control Evidence (All 9 Required Test Classes)

Every required test was run against a targeted stub/revert of its guarding implementation on clean checkpoint `f34c17547`, observed failing (exit 1), and immediately restored via `git checkout -- <file>`:

1. **NC-1 (Mid-generation `SIGKILL` leaves no partial registry, both emitters):** Stubbed `replace-set-transaction.ts` to write `partial.ts` into live `targetDir` before `afterStageWrite` -> `emit-frontend-registry_test.ts` + `emit-devtools-registry_test.ts` (`--filter SIGKILL`) FAILED (`0 passed | 2 failed`, exit 1: target dir existed after `SIGKILL`).
2. **NC-2 (Unchanged inputs byte-identical + skip write):** Stubbed `isReplaceSetByteIdentical` in `replace-set-fs.ts` to return `false` -> `replace-set-transaction_test.ts`, `emit-frontend-registry_test.ts`, `emit-devtools-registry_test.ts` (`--filter byte-identical`) FAILED (`0 passed | 3 failed`, exit 1: expected `unchanged`, got `written`).
3. **NC-3b (Removing last contribution -> empty emission with zero dangling imports, both emitters):** Removed `generateFrontendRegistries` call in `remove-plugin.ts` and dropped `hasExistingDevtools` in `emit-all-registries.ts` -> `frontend-lifecycle_test.ts` + `emit-devtools-registry_test.ts` (`--filter "zero dangling imports"`) FAILED (`0 passed | 2 failed`, exit 1: dangling `pkg-alpha` remained in `frontend.check.ts`; DevTools skipped empty regeneration).
4. **NC-4 (Type-broken contribution fails `plugin install` with real diagnostic):** Removed `generateFrontendRegistries` call in `install-plugin.ts` -> `frontend-lifecycle_test.ts` (`type-broken contribution fails install`) FAILED (exit 1).
5. **NC-5 (Staged failure leaves previous set untouched, both emitters):** Bypassed staged `checkRunner` gate in `replace-set-transaction.ts` -> `emit-frontend-registry_test.ts` + `emit-devtools-registry_test.ts` (`staged failure`) FAILED (`0 passed | 2 failed`, exit 1: expected `ReplaceSetTypeCheckError` rejection, broken modules swapped in).
6. **NC-6 (Out-of-range DevTools `order` rejected at generate-time, L6):** Bypassed `assertDevToolsOrder` in `resolve-devtools.ts` -> `emit-devtools-registry_test.ts` (`out-of-range order`) FAILED (exit 1: `DevToolsEmissionError` not raised).
7. **NC-7 (Frontend collision rules: duplicate route patterns, reserved paths, `basePath` conflicts):** Bypassed `assertNoBasePathCollisions` & `assertNoRouteCollisions` in `resolve-frontend.ts` -> `emit-frontend-registry_test.ts` (`rejects basePath`) FAILED (exit 1: expected rejection, collision allowed).
8. **NC-8 (Regeneration on `plugin update`):** Removed post-commit `generateFrontendRegistries` call in `update-plugin-command.ts` -> `frontend-lifecycle_test.ts` (`install, generate plugins, update, and remove`) FAILED (exit 1: `updateRegenCalls` was `0`, expected `1`).
9. **NC-9 (Symlink and `../` escapes raise `PathContainmentError` before any write):** Bypassed `packageContainment.resolve` in `subpath-resolver.ts` -> `emit-frontend-registry_test.ts` + `emit-devtools-registry_test.ts` (`containment: symlink`) FAILED (`0 passed | 2 failed`, exit 1: expected `PathContainmentError`).

## 2026-12-06 — Passing Verification & Gate Runs

- New test suites (`replace-set/`, `frontend/`, `devtools/`): **24 passed, 0 failed** (exit 0).
- Existing plugin generate/update/remove/frontend-handshake suites: **88 passed (40 steps), 0 failed** (exit 0).
- Full `packages/cli` test suite (`deno run --allow-read --allow-write --allow-run .llm/tools/run-deno-test.ts -- --allow-all packages/cli`): **3,473 passed, 3 ignored, 4 failed** (exit 1; all 4 failures are the host-missing-Chrome browser e2e tests in `packages/cli/e2e/tests/application/gates/scaffold/generated-browser-conformance_test.ts` [3] and `packages/cli/e2e/tests/application/gates/scaffold/generated-client-cache_test.ts` [1] — zero non-Chrome failures).
- `deno task check` (root workspace, 4,839 files / 41 batches): **exit 0**.
- `deno task lint` (root workspace, 3,440 files / 44 batches): **exit 0**.
- `deno task fmt:check` (root workspace, 3,440 files / 44 batches): **exit 0**.
- `deno task --cwd packages/cli check`: **exit 0**.
- `deno task --cwd packages/cli publish:dry-run`: **exit 0** (`Success Dry run complete`).
- `deno task quality:cli`: **exit 0** (0 lint findings, 0 fmt findings, unchanged baseline).
- `deno task quality:scan`: **exit 0** (`findings: []`, `allowCount: 7`).
- `deno task arch:check`: **exit 0** (`reference-lock PASS locks=3`, `private-lock-workspace PASS locks=1`, `zod-alignment PASS`, `db-alignment PASS`, doctrine `--all-roots` exit 0).
- `deno run --allow-read --allow-run .llm/tools/fitness/check-doctrine.ts --root packages/cli`: **exit 0** (`FAIL=0 WARN=74 INFO=1`, exact baseline — zero new F-2/F-3/F-4/F-1/F-16 warnings).
- `deno task doc:lint --root packages/cli`: **exit 0** (`totalErrors: 0`).
- Carrier checks (all 6): `check:design-skill` (0), `check:assets-barrel` (0), `check:agent-docs-prose` (0), `check:mcp-export-corpus` (0), `check:publish-assets` (0), `check:aspire-version-parity` (0).
- Additional repo checks: `check:netscript-jsr-specifiers` (0), `check:aspire-host-ports` (0), `docs:links` (0).

## 2026-12-06 — Round 2 Review Fixes (`faf8c11c6`)

Addressed all 7 Round 2 findings:

1. **P1-1 (Public JSDoc codenames CI failure):** Removed all `#930`, `#1475`, `#2834`, `#2841` issue references from JSDoc across every added and touched production source file so `.llm/tools/fitness/check-public-jsdoc-codenames_test.ts` passes cleanly.
2. **P1-2 (Failed `plugin install` rollback):** Extracted `withPluginInstallRollback` and `compileInstalledPluginRegistries` into `packages/cli/src/public/features/plugins/host/plugin-install-transaction.ts` (shrinking `install-plugin.ts` from 860 to 847 lines; `host/` has 7 children <= 12) using `captureProjectPaths`/`restoreProjectPaths`. Wrapped both `install-plugin.ts` and `install-local-plugin.ts` mutations in rollback so failed contribution emission restores `plugins/<name>`, `netscript.config.ts`, `appsettings.json`, `deno.json`, `aspire/`, and `services/` byte-identically and leaves subsequent healthy installs and `generate plugins` succeeding cleanly.
3. **P2-1 (Two-rename swap crash recovery):** Added `recoverReplaceSetFromCrash` in `replace-set-fs.ts` invoked at the start of `executeTransactionalReplaceSet` under pre-flight `createPathContainment` + recursive symlink inspection, zero-padded `txid` ordering, and `afterBackupRename` test hook. Added deterministic `SIGKILL`-between-renames proving test (`replace-set: SIGKILL between swap renames recovers backup and cleans leftovers on next run`) verifying live target absence after crash, v1 backup restoration and `.staging` cleanup even when the next run fails `deno check`, clean v2 recovery on healthy run, and `PathContainmentError` on symlinked backups.
4. **P2-2 + P3 (`plugin update` production wiring + post-commit failure guidance):** Updated `update-plugin-command.ts` to override `generateFrontendRegistries: undefined` on the inner staged `installPlugin` call, run post-commit `generateFrontendRegistries({ projectRoot, dryRun: false, mode: 'lifecycle' })`, wrap post-commit failures in a clear `IoError` explaining that the update was already applied and instructing `netscript generate plugins` (preserving `cause`), and print contribution warnings. Updated `frontend-lifecycle_test.ts` to exercise production wiring (`installPluginDependencies.generateFrontendRegistries` populated) proving `innerStageEmitCalls === 0`, `updateRegenCalls === 1`, `app.outcome === 'written'`, and the post-commit `IoError`.
5. **P2-3 + P3 (RFC 0005 `DEVTOOLS_FAILURE_POLICY = 'exclude-and-diagnose'` + surfaced warnings):** Updated `emit-all-registries.ts` to import `DEVTOOLS_FAILURE_POLICY`, `DEVTOOLS_FAMILY`, and `failsInstall` from `@netscript/devtools-core`, accept `mode?: 'generate' | 'lifecycle'`, collect and return `warnings` from both `app` and `devtools`, and under `'lifecycle'` mode catch `DevToolsEmissionError` and devtools `ReplaceSetTypeCheckError` while preserving the prior DevTools set and emitting a diagnostic warning (keeping `PathContainmentError` and `ReplaceSetSwapError` fatal per RFC 0005:1399, and propagating DevTools errors under explicit `generate plugins` `mode: 'generate'`). Surfaced `contributionWarnings` through `InstallPluginResult`, `RemovePluginResult`, and CLI `print` output in `install-plugin-command.ts`, `install-local-plugin-command.ts`, `remove-plugin-command.ts`, `update-plugin-command.ts`, and `generate-plugin-registries-command.ts`.
6. **P2-4 (F-2 duplicate probe unification + single probe per plugin):** Extracted a single shared `runBoundedFrontendProbe` + `renderHardenedProbeEntry` + `readFramedPayload` in `frontend-handshake-probe.ts` (485 lines <= 500 cap; `plugin-manifest/` stays at 12 children), added `deriveFrontendModuleProbe` in `frontend-handshake-derivation.ts` and `probeFrontendModule` in `frontend-handshake-probe.ts`, exposed `probedModules` on `PreparedFrontendHandshakes` in `frontend-handshake-sync.ts`, shrunk `envelope-loader.ts` (351 -> 132 lines) to reuse `preloadedModules` and delegate to `probeFrontendModule`, and wired `generate-plugin-registries-command.ts` + `public-command-dependencies.ts` so `generate plugins` probes each installed module once (`probeRunCalls === 1`).
7. **P3 (Drift D-1 accuracy):** Updated `drift.md` entry `D-1` to state RFC 0010 §1 M1 specifies per-app `.netscript/generated/app/<appName>/` projections while this PR emits a single shared `.netscript/generated/app/frontend.*` projection and defers per-app fan-out.

## 2026-12-06 — Round 2 Failing-First Negative-Control Evidence

Each Round 2 finding was proved failing-first on clean commit `faf8c11c6`, restored immediately via `git checkout -- <file>`, and re-verified green (`replace-set-transaction_test.ts` + `frontend-lifecycle_test.ts`: **11 passed, 0 failed**, exit 0):

1. **R2-NC-1 (P1-2 failed install rollback):** Short-circuited `withPluginInstallRollback` in `plugin-install-transaction.ts` -> `frontend-lifecycle_test.ts` (`--filter "rolls back byte-identically"`) FAILED (exit 1: `plugins/broken` persisted on disk at line 274).
2. **R2-NC-2 (P2-1 swap crash recovery):** Disabled `recoverReplaceSetFromCrash` call in `replace-set-transaction.ts` -> `replace-set-transaction_test.ts` (`--filter "SIGKILL between swap renames"`) FAILED (exit 1: `targetDir` remained empty `{}` instead of recovering v1 snapshot at line 351).
3. **R2-NC-3 (P2-2 `plugin update` production wiring):** Removed `generateFrontendRegistries: undefined` override on inner `installPlugin` call in `update-plugin-command.ts` -> `frontend-lifecycle_test.ts` (`--filter "install, generate plugins, update, and remove"`) FAILED (exit 1: `innerStageEmitCalls` was `1`, expected `0` at line 465).
4. **R2-NC-4 (P2-3 `DEVTOOLS_FAILURE_POLICY` + emitter warnings):**
   - **R2-NC-4a:** Dropped `emittedDevtools.warnings` forwarding in `emit-all-registries.ts` -> `frontend-lifecycle_test.ts` (`--filter "devtools RFC 0005 policy"`) FAILED (exit 1: ignored `base` warning was `undefined`, expected `true` at line 577).
   - **R2-NC-4b:** Forced `advisoryLifecycle = false` in `emit-all-registries.ts` -> `frontend-lifecycle_test.ts` (`--filter "devtools RFC 0005 policy"`) FAILED (exit 1: `plugin install` rejected with `ReplaceSetTypeCheckError` on broken DevTools `panel.ts`).
5. **R2-NC-5 (P2-4 single-probe reuse):** Passed `undefined` instead of `dependencies.preloadedModules?.get(...)` in `envelope-loader.ts` -> `frontend-lifecycle_test.ts` (`--filter "probes each installed frontend module once"`) FAILED (exit 1: `probeRunCalls` was `2`, expected `1` at line 744).

## 2026-12-06 — Round 2 Full Verification & Gate Runs (`faf8c11c6`)

- `deno test --allow-all .llm/tools/fitness/check-public-jsdoc-codenames_test.ts`: **exit 0** (4 passed, 0 failed).
- `deno test --allow-all .llm/tools/fitness/`: **exit 0** (28 passed, 0 failed).
- `deno test --allow-all --unstable-kv packages/cli/src/public/features/generate/{replace-set,frontend,devtools,plugins}/ packages/cli/src/kernel/application/plugin/frontend-handshake* packages/cli/src/kernel/adapters/config/plugin-manifest/frontend-* packages/cli/src/public/features/plugins/doctor/frontend-handshake/`: **exit 0** (196 passed, 40 steps, 0 failed).
- `deno test --allow-all --unstable-kv packages/cli/src/public/features/plugins/{install,update,remove,doctor}/ packages/cli/src/local/features/plugins/`: **exit 0** (399 passed, 56 steps, 0 failed).
- `deno test --allow-all --unstable-kv packages/devtools-core/ packages/plugin-frontend-core/`: **exit 0** (124 passed, 0 failed).
- Full root `deno task test`: **exit 1** — **10,716 passed, 236 ignored, 4 failed** (out of 10,956 results; zero non-Chrome failures across the entire workspace). All 4 failures are host-missing-Chrome (`no runnable Chrome-family executable found`) browser E2E tests:
  - `packages/cli/e2e/tests/application/gates/scaffold/generated-browser-conformance_test.ts:56` (`real generated browser: signin/provider/callback and the next guarded app read`)
  - `packages/cli/e2e/tests/application/gates/scaffold/generated-browser-conformance_test.ts:198` (`browser conformance detects a generated BFF regression that strips Secure`)
  - `packages/cli/e2e/tests/application/gates/scaffold/generated-browser-conformance_test.ts:217` (`browser conformance detects a generated SDK call that omits bearer forwarding`)
  - `packages/cli/e2e/tests/application/gates/scaffold/generated-client-cache_test.ts:41` (`generated production Fresh gives changed immutable client modules new URLs`)
- `deno task --cwd packages/cli check`: **exit 0**.
- `deno task check` (root workspace, 4,840 files / 41 batches): **exit 0**.
- `deno task lint` (3,440 files / 44 batches): **exit 0**.
- `deno task fmt:check` (3,440 files / 44 batches): **exit 0**.
- `deno task quality:cli`: **exit 0** (0 lint findings, 0 fmt findings, unchanged baseline).
- `deno task quality:scan`: **exit 0** (`findings: []`, `allowCount: 7`).
- `deno task --cwd packages/cli publish:dry-run`: **exit 0** (`Success Dry run complete`).
- `deno task arch:check`: **exit 0** (locks + zod + db + doctrine `--all-roots` PASS).
- `deno run --allow-read --allow-run .llm/tools/fitness/check-doctrine.ts --root packages/cli`: **exit 0** (`FAIL=0 WARN=74 INFO=1`, exact baseline).
- `deno task doc:lint --root packages/cli`: **exit 0** (`totalErrors: 0`).
- All 6 carrier checks: `check:design-skill` (**0**), `check:assets-barrel` (**0**), `check:agent-docs-prose` (**0**), `check:mcp-export-corpus` (**0**), `check:publish-assets` (**0**). *(Correction recorded in Round 3: `check:aspire-version-parity` had been run while `plugin-install-transaction.ts` was still untracked; on the committed `faf8c11c6`/`a1cb31edb` tree `git grep -il aspire` matched the newly committed file, causing `check:aspire-version-parity` to exit **1** with `manifestFresh: false` until Round 3 regenerated `.llm/tools/validation/fixtures/aspire-surface-manifest.tsv`.)*
- Additional repo checks: `check:emitted-samples` (**0**), `check:streams-types` (**0**), `check:netscript-jsr-specifiers` (**0**), `check:aspire-host-ports` (**0**), `docs:links` (**0**), `harness:config:validate` (**0**).

## 2026-12-06 — Round 3 Review Fixes (`73ca50f09`)

Addressed both blocking findings (P1, P2) and all 4 P3 items:

1. **P1 (`check:aspire-version-parity` stale manifest):** Regenerated `.llm/tools/validation/fixtures/aspire-surface-manifest.tsv` via `deno run --allow-read --allow-run=git --allow-write=.llm/tools/validation/fixtures .llm/tools/validation/aspire-surface-manifest.ts` (+1 row for `packages/cli/src/public/features/plugins/host/plugin-install-transaction.ts`; `rows=1058 unmatched=0`), verified `deno task check:aspire-version-parity` exits `0` (`ok: true`, `manifestFresh: true`) on the committed tree, and corrected the Round 2 worklog line above.
2. **P2 (Per-installation DevTools `exclude-and-diagnose` policy, RFC 0005 §6):**
   - Added `DevToolsErrorAttribution` to `DevToolsEmissionError` (`devtools/contracts.ts`, `parse-devtools.ts`, `resolve-devtools.ts`) and `extraDiagnoses` / `extraWarnings` merging into `resolveDevToolsPlan` & `emitDevtoolsRegistry`.
   - Added `packages/cli/src/public/features/generate/devtools/advisory-lifecycle.ts` (`emitDevtoolsAdvisoryLifecycle`) and wired it in `emit-all-registries.ts`: in `mode: 'lifecycle'`, attributes `DevToolsEmissionError` (via structured attribution) and DevTools `ReplaceSetTypeCheckError` (via per-installation `dryRun: true` checks + specifier matching) to only the offending installation(s), records each excluded installation in `devtools.diagnosis.json` using `@netscript/devtools-core`'s `LoadFailureDiagnosis` shape (`state: 'load-failure'`, `fullyQualifiedId?`, `module?`, txid-sanitized `message`, also surfaced in `devtoolsQuarantined`), emits explicit per-installation exclusion warnings (dropping the inaccurate "previous DevTools registry preserved" wording), and re-emits the valid remainder so valid siblings (`gamma`) land and removed plugins (`alpha`) leave zero orphans across all 6 DevTools files. `PathContainmentError` and `ReplaceSetSwapError` remain fatal.
3. **P3-1 (`deno.lock` rollback):** Added `join(projectRoot, 'deno.lock')` to `collectPluginInstallSnapshotPaths` in `plugin-install-transaction.ts` and extended `frontend-lifecycle_test.ts` to assert byte-identical `deno.lock` restoration after simulated JSR-scaffold lock mutations on both public and local failed installs.
4. **P3-2 (Inactive-family crash recovery):** Added `detectStrandedStagingFamilies` in `emit-all-registries.ts` scanning `.netscript/generated/.staging/` under containment for `<family>-*.backup` entries so stranded backups from empty-set crashes recover cleanly even when zero pointers remain and live `targetDir` is absent. Added proving test in `frontend-lifecycle_test.ts` (including symlinked backup rejection with `PathContainmentError`).
5. **P3-3 (Restored doctor & handshake probe budgets):** Restored `probeFrontendModule` default budget in `frontend-handshake-probe.ts` to `#2834`'s `5_000 ms` / `1 MiB` (matching `probeFrontendHandshakes` for handshake prep and doctor) and moved the `15_000 ms` / `2 MiB` budget override exclusively to `envelope-loader.ts`. Added unit test in `frontend-handshake-probe_test.ts` and budget assertions in `frontend-lifecycle_test.ts`.
6. **P3-4 (JSDoc placement & duplicate removal):** Moved the `interpretProbeResult` JSDoc back onto the exported function in `frontend-handshake-probe.ts`, exported `isPlainRecord` alongside `compareCodeUnits` in `replace-set-fs.ts`, and removed duplicate local `compareCodeUnits`/`isRecord`/`isPlainRecord` definitions in `envelope-loader.ts`, `subpath-resolver.ts`, and `parse-devtools.ts`. Updated `drift.md` entry `D-4`.

## 2026-12-06 — Round 3 Failing-First Negative-Control Evidence

1. **R3-NC-1 (P1 `check:aspire-version-parity`):** Ran `deno task check:aspire-version-parity` on `a1cb31edb` before regenerating `aspire-surface-manifest.tsv` -> FAILED (exit 1: `fail: 1`, `manifestFresh: false`, `"Aspire surface manifest is stale; rerun aspire-surface-manifest.ts"`).
2. **R3-NC-2 (P2 per-installation DevTools exclusion):** Reverted `emit-all-registries.ts` to the old whole-family catch behavior -> `frontend-lifecycle_test.ts` (`--filter "devtools RFC 0005 policy"`) FAILED (exit 1 at line 625: fresh broken-only install emitted no diagnosis and printed wrong "previous DevTools registry preserved" wording).
3. **R3-NC-3 (P3-1 `deno.lock` rollback):** Removed `join(projectRoot, 'deno.lock')` from `collectPluginInstallSnapshotPaths` in `plugin-install-transaction.ts` -> `frontend-lifecycle_test.ts` (`--filter "rolls back byte-identically"`) FAILED (exit 1 at line 313: `deno.lock` retained the mutated remote entry).
4. **R3-NC-4 (P3-2 inactive-family crash recovery):** Removed `|| stranded.app` and `|| stranded.devtools` in `emit-all-registries.ts` -> `frontend-lifecycle_test.ts` (`--filter "recovers stranded"`) FAILED (exit 1 at line 904: `generated.app?.outcome` was `undefined`, expected `"written"`).
5. **R3-NC-5 (P3-3 probe budget separation):** Reverted `probeFrontendModule` defaults to `15_000` / `2 * 1024 * 1024` in `frontend-handshake-probe.ts` -> `frontend-handshake-probe_test.ts` (`--filter "5 s / 1 MiB"`) FAILED (exit 1 at line 544: got `timeoutMs: 15000, maxOutputBytes: 2097152`, expected `5000 / 1048576`).

## 2026-12-06 — Round 3 Verification & Gate Runs (`73ca50f09`)

- `deno test --allow-all --unstable-kv packages/cli/src/public/features/generate/{replace-set,frontend,devtools,plugins}/ packages/cli/src/kernel/application/plugin/frontend-handshake* packages/cli/src/kernel/adapters/config/plugin-manifest/frontend-* packages/cli/src/public/features/plugins/doctor/frontend-handshake/`: **exit 0** (`198 passed (40 steps), 0 failed`).
- `deno test --allow-all --unstable-kv packages/cli/src/public/features/plugins/{install,update,remove,doctor,host}/ packages/cli/src/local/features/plugins/`: **exit 0** (`400 passed (59 steps), 0 failed`).
- `deno test --allow-all .llm/tools/fitness/check-public-jsdoc-codenames_test.ts`: **exit 0** (`4 passed, 0 failed`).
- `deno task --cwd packages/cli check`: **exit 0**.
- `deno task quality:cli`: **exit 0** (0 lint findings, 0 fmt findings, unchanged baselines).
- `deno task quality:scan`: **exit 0**.
- `deno task arch:check`: **exit 0**.
- `deno run --allow-read --allow-run .llm/tools/fitness/check-doctrine.ts --root packages/cli`: **exit 0** (`FAIL=0 WARN=74 INFO=1` — exact baseline, zero new warnings).
- `deno task doc:lint --root packages/cli`: **exit 0** (`totalErrors: 0`).
- `deno task --cwd packages/cli publish:dry-run`: **exit 0** (`Success Dry run complete`).
- All 6 carrier checks: `check:design-skill` (**0**), `check:assets-barrel` (**0**), `check:agent-docs-prose` (**0**), `check:mcp-export-corpus` (**0**), `check:publish-assets` (**0**), `check:aspire-version-parity` (**0**, `ok: true`, `manifestFresh: true`).
- `deno task docs:links`: **exit 0** (`broken-links=0`).

## 2026-12-06 — Round 4 Final Fix

- **P2 (DevTools window mismatch in app emitter):** Added `if (route.outcome === 'window-mismatch' && route.diagnosis.family === DEVTOOLS_FAMILY.family) continue;` right after the `foreign-family` check in `packages/cli/src/public/features/generate/frontend/resolve-frontend.ts`, so `devtools/v2` envelopes are skipped by the app emitter and quarantined by the DevTools emitter in `devtools.diagnosis.json` without failing `plugin install`, `plugin update`, or `generate plugins`.
- **Lifecycle test & failing-first evidence:** Added `devtools RFC 0005 window-mismatch: devtools/v2 succeeds across install, update, and generate plugins, quarantines in devtools.diagnosis.json, and leaves app registry and sibling plugins unaffected` in `packages/cli/src/public/features/generate/frontend/frontend-lifecycle_test.ts`. Before the fix it failed (exit 1: `FrontendEmissionError: Installation "workers" declares devtools/v2, outside host window [1].` at `resolve-frontend.ts:159`); after the fix it passed (exit 0).
- **Duplicate helper cleanup:** Removed duplicate `compareCodeUnits` in `frontend/resolve-frontend.ts` and `isPlainRecord` in `frontend/resolve-frontend-items.ts`, importing both from `../replace-set/replace-set-fs.ts`.
- **Verification:** `deno task --cwd packages/cli check` (0), `deno test --allow-all .llm/tools/fitness/check-public-jsdoc-codenames_test.ts` (0, 4 passed), `deno fmt --config .llm/tools/quality/cli-quality.deno.json --check` & `deno lint --config .llm/tools/quality/cli-quality.deno.json` on all 3 changed TS files (0), `deno task check:aspire-version-parity` (0), `generate/{replace-set,frontend,devtools,plugins}/` (0, 89 passed / 40 steps), `plugins/{install,update,remove}/` (0, 42 passed / 51 steps).
