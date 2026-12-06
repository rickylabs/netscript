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
