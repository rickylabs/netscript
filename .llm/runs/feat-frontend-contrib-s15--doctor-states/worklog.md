# Worklog — Contribution States in `plugin doctor` (#937, #1476)

- **Branch:** `feat/plugin-doctor-contribution-states`
- **Base:** `origin/main` (`0cd0828d1`, later merged `9e58fca2a`)
- **Issues:** `#937` (`[frontend-contrib S15]`, Part of `#922`), `#1476` (`[devtools W2b]`, Part of `#400`)

## Research & Baseline

- Read `AGENTS.md`, skills (`netscript-doctrine`, `netscript-harness`, `netscript-cli`, `netscript-tools`, `netscript-pr`), RFC 0005 (§6, §7, §10 D-6, §13, §14), RFC 0010 (§2.4, §8), canonical design rev 3 (`01`, `03`, `05`), `#937`, `#1476`, `#2872`, and merged `#2833` / `#2834` / `#2841` / `#2871`.
- Ran `deno doc` on `@netscript/devtools-core`, `@netscript/plugin-frontend-core`, and `#2871` W2a entrypoints before reading source.
- Measured `packages/cli` doctrine baseline on `origin/main`:
  - `deno run -A .llm/tools/fitness/check-doctrine.ts --root packages/cli`: `FAIL=0 WARN=74 INFO=1` (exit 0).

## Implementation Summary

1. **Non-breaking diagnostic extensions to `#2871` W2a resolvers:**
   - Added `AttributedMissingExport`, `mountId` on `probeFailures`, and optional probe overrides in `packages/cli/src/public/features/generate/replace-set/{contracts,envelope-loader,mod}.ts`.
   - Added `resolveMode?: 'emit' | 'diagnose'` and `missingExports` to `resolveAppFrontendPlan` and `resolveDevToolsPlan` so doctor reuses the exact same resolvers, `planZoneContributions`, capacity planning, and `renderAppFrontendReplaceSet`/`renderDevToolsReplaceSet` renderers without duplicating logic or blocking on the first diagnosis (while still propagating `PathContainmentError`).
2. **Unified read-only contribution doctor on the shipped `extraChecks` seam (`packages/cli/src/public/features/plugins/doctor/contributions/`):**
   - `contracts.ts` — exhaustive `CONTRIBUTION_DIAGNOSIS_LABELS` covering all 6 `@netscript/devtools-core` states (verbatim 5-state taxonomy + RFC 0005 §6 `zone-contract-mismatch quarantine`).
   - `extra-checks-runner.ts` — `createReadOnlyDoctorContext` (path-contained via `#2841` `createPathContainment`, rejects `writeText`) and single shared `runExtraDoctorChecks` runner.
   - `format-taxonomy.ts` — exhaustive `ContributionDiagnosis` and check formatters keyed by `mountId`.
   - `contained-manifest-reader.ts`, `diagnosis-document-parser.ts`, `generated-output-inspector.ts`, `generated-output-checks.ts`, `contribution-doctor-checks.ts`, `mod.ts` — contained discovery, `#2834` `probeFrontendModule` (`cached-only`, 5 s / 1 MiB budget), persisted `frontend.diagnosis.json`/`devtools.diagnosis.json` reuse (preserving `advisory-lifecycle` `load-failure` exclusions without false drift), and orphan/stale/staging generated-output detection (report-only, never repairs).
   - Wired through `doctor-plugin-use-case.ts` and `public-command-dependencies.ts` (`resolveContributionExtraChecks`).
3. **Reference docs:**
   - Added concise, process-free `### Frontend and DevTools contribution diagnostics` section to `docs/site/cli-reference.md`.

## Failing-First Negative Control Evidence

Temporarily stubbed `diagnoseContributions` in `packages/cli/src/public/features/plugins/doctor/doctor-plugin-use-case.ts` to return `[]` and stubbed `writeText` in `packages/cli/src/public/features/plugins/doctor/contributions/extra-checks-runner.ts` to resolve instead of rejecting, then ran:

```text
deno test --allow-all --unstable-kv \
  packages/cli/src/public/features/plugins/doctor/contributions/contribution-doctor_test.ts \
  packages/cli/src/public/features/plugins/doctor/contributions/contribution-doctor-e2e_test.ts
```

- **Stubbed result:** `FAILED | 0 passed | 13 failed` (exit 1) — every single taxonomy fixture (states 1–6), every `#937` check (missing export map, invalid zone, orphan/stale generated output, failed handshake), name-coupling (`mountId`), read-only (`writeText` rejection), containment, and real CLI `devtools/v2` window-mismatch e2e test failed. Notably, in the stubbed e2e run, `netscript plugin doctor` emitted only `frontend	warning	Frontend handshake matches generated cache` and silently dropped the `devtools/v2` `window-mismatch` state.
- **Restored result:** `ok | 13 passed | 0 failed` (exit 0).
- **Combined doctor + W2a generate suites:** `ok | 398 passed | 0 failed` (exit 0).

## Gate Results

| Gate | Command | Exit | Notes |
| --- | --- | --- | --- |
| CLI typecheck | `deno task --cwd packages/cli check` | `0` | Clean across all 6 CLI entrypoints |
| Focused contribution doctor tests | `deno test --allow-all --unstable-kv packages/cli/src/public/features/plugins/doctor/contributions/` | `0` | `13 passed \| 0 failed` |
| Doctor + W2a generate suites | `deno test --allow-all --unstable-kv packages/cli/src/public/features/plugins/doctor/ packages/cli/src/public/features/generate/{devtools,frontend,replace-set}/` | `0` | `398 passed \| 0 failed` |
| Full `packages/cli` test suite | `deno run --allow-read --allow-write --allow-run .llm/tools/run-deno-test.ts -- --allow-all packages/cli` | `1` (host-browser only) | `3493 passed \| 3 ignored \| 4 failed` — all 4 failures are Chrome-only browser gates lacking a Chrome executable on this host: `generated-browser-conformance_test.ts:56`, `:198`, `:217`, and `generated-client-cache_test.ts:41` (`no runnable Chrome-family executable found`). Zero non-browser failures. |
| CLI fmt & lint (no-exclude config) | `deno fmt/lint --config .llm/tools/quality/cli-quality.deno.json <changed>` + `deno task quality:cli` | `0` | 0 lint findings, 0 fmt findings, unchanged baseline |
| Code quality & name-coupling scan | `deno task quality:scan` | `0` | `ok: true`, `findings: []`, 0 plugin-name coupling violations, 0 `any`/casts |
| Architecture & deps check | `deno task arch:check` | `0` | All roots + deps checks passed |
| Doctrine check (F-2/F-3/F-4/F-14) | `deno run -A .llm/tools/fitness/check-doctrine.ts --root packages/cli` | `0` | `FAIL=0 WARN=74 INFO=1` (0 new warnings vs `main` baseline; zero `console.*` in all changed/added published files) |
| Doc lint | `deno task doc:lint --root packages/cli` | `0` | `totalErrors: 0` across `./mod.ts`, `./scaffolding.ts`, `./testing.ts` |
| Public JSDoc codenames | `deno test --allow-read .llm/tools/fitness/check-public-jsdoc-codenames_test.ts` | `0` | `4 passed \| 0 failed` |
| Aspire version parity | `deno task check:aspire-version-parity` | `0` | `ok: true`, `manifestFresh: true` |
| Docs accuracy | `deno task docs:accuracy` | `0` | `PASS` |
| Docs exports drift | `deno task docs:exports-drift` | `0` | `PASS` (40/40) |
| Merge-readiness `scaffold.runtime` | Hosted CI via `e2e-cli-gate` label | Hosted | Not run locally per policy; satisfied by hosted runtime CI tiers |

## Round 2 Fixes (Addressing PR #2876 Round 1 Review)

- **P2-1 (resolver shape isolation):** `resolve-devtools.ts` (`pluginKind`, non-array `contributions`) and `resolve-frontend.ts` (`normalizePluginMountBase`) record `load-failure` and `continue` in `diagnose` mode instead of throwing; `resolveSafely` isolates any per-plugin throw into a mountId-keyed `load-failure quarantine` row while keeping `PathContainmentError` propagation intact (`contributions:containment`).
- **P2-2 (doctrine debt repayment for `cli-frontend-handshake-929`):** split `doctor-plugin-use-case.ts` by report family into `doctor/diagnostics/` (`report-helpers.ts`, `apphost-docker-checks.ts`, `configured-plugin-checks.ts`, `plugin-manifest-checks.ts`, `create-doctor-dependencies.ts`, plus moved non-baselined diagnostic checks/tests) and moved `diagnoseContributionGroups` into `contributions/extra-checks-runner.ts`. Metrics vs `main`:
  - `doctor-plugin-use-case.ts`: `1029` (main) → `343` lines (F-1 warning cleared)
  - `src/public/features/plugins/doctor/`: `15` (main) → `11` immediate children (F-16 warning cleared)
  - `public-command-dependencies.ts`: `604` (main) → `592` lines (-12 lines vs main)
  - Total `packages/cli` warnings: `74` (main) → `72` (`FAIL=0`). Amended `.llm/harness/debt/arch-debt.md` and regenerated `.llm/tools/validation/fixtures/aspire-surface-manifest.tsv`.
- **P3-3:** updated `docs/site/cli-reference.md` `known-but-unmounted` description to match `@netscript/devtools-core` (`zones.ts:178`).
- **P3-4:** `emitFamilyChecks` replays only persisted `load-failure` exclusions so fixing a zone typo never replays stale persisted `unknown-zone` errors.
- **P3-5:** included `problem.installationId` (and recorded manifest `mountId`) in `installedMountIds` and guarded stale-byte comparison during incomplete plugin loads.
- **P3-6:** filtered contribution-owned handshake failure kinds (`invalid-manifest`, `invalid-pointer`, `invalid-installation`, `probe-failed`, `invalid-envelope`) from `frontend` report when contribution checks run, shared a per-invocation probe memo in `createPluginDoctorDependencies` (probing each pointer once), filtered rejected envelope indices so rejected envelopes emit once, and suppressed duplicate `devtools:export-map` rows when a persisted `load-failure` already covers the same `(mountId, fqId, module)`.
- **P3-7:** added `findBasePathCollisions` / `findRouteCollisions` in `route-collisions.ts` so `resolve-frontend.ts` attributes collisions to every colliding `mountId` instead of `sortedPlugins[0]`.
- **P3-8:** added `createReadOnlyFileSystemPort` rejecting `writeFile`, `createDir`, `remove`, `copy`, `removeEntry` structurally inside `collectContributionDoctorCheckGroups`.
- **P3-9:** `frontend:staging-residue` and `devtools:staging-residue` report `warning` (not `error`) via `ContributionDoctorCheckSpec.severity`; recorded `devtools:registry-drift` → `devtools:generated-output` and W3-deferred `devtools:prod-gate` in `drift.md`.
- **P3-10:** family-specific rejected-envelope check names, `ensureSentence` removing `".. Run:"`, family-scoped handshake strings in healthy rows, non-mountId workspace subject `workspace:contributions`, and deduplicated `Plugin doctor failed:` summary names.
- **P3-11:** aligned doctor probe defaults to `ENVELOPE_PROBE_TIMEOUT_MS` (`15_000`) and `ENVELOPE_PROBE_MAX_OUTPUT_BYTES` (`2 MiB`).
- **Round 2 failing-first evidence:** `contribution-doctor-regressions_test.ts` (14 tests): `0/10` failed against unmodified head `a25c90607`, plus `0/4` failed on targeted stub controls for `P2-1d`, `P3-6c`, `P3-8`, `P3-11` -> **`14/14` passed** after fixes (`412 passed | 0 failed` across doctor + devtools + frontend + replace-set suites).

