# Plan — Contribution States in `plugin doctor` (#937, #1476)

- **Branch:** `feat/plugin-doctor-contribution-states` (from `origin/main` @ `0cd0828d1`)
- **Issues:**
  - `#937` (`[frontend-contrib S15]`, p2, Part of `#922`): Doctor frontend check + five-state taxonomy
  - `#1476` (`[devtools W2b]`, p1, Part of `#400`): diagnose the contribution states in plugin doctor
- **Archetype / Gates:** Archetype 6 (`packages/cli`); `F-1` (<= 500 lines/file), `F-2` (reuse shipped resolvers/prober/containment), `F-3` (layering), `F-4` (composition over inheritance), `F-14` (zero `console.*` in published code), `F-16` (<= 12 children/dir in new folders), `quality:cli`, `quality:scan` (zero `any`, zero plugin-name coupling), `arch:check`, `doc:lint`, `check-public-jsdoc-codenames_test.ts`, `check:aspire-version-parity`, `docs:accuracy`, `docs:exports-drift`. Must not deepen `packages/cli` doctrine baseline (`FAIL=0 WARN=74`).
- **Authorities:**
  - `rfcs/0005-devtools-contribution.md` §6 (`:1336-1375`), §7 (`:1776-1790`), §10 D-6 (`:3237-3266`), §13 (`:4347-4480`), §14 (`:4520`)
  - `rfcs/0010-frontend-contribution.md` §2.4 (`:339-349`), §8 (`:678-680`)
  - `.llm/runs/plan-frontend-contrib--seed/design/canonical/03-discovery-and-registry.md` (`:89-95`), `05-scaffolding-and-cli.md` (`:18`)
  - Merged `#2833` (`@netscript/devtools-core`, `@netscript/plugin-frontend-core`), `#2834` (`probeFrontendModule`), `#2841` (`createPathContainment`), `#2871` (W2a transactional emitters & diagnoses).

## State-Count Reconciliation (Five vs Six)

- **Upstream five-state taxonomy** (`.llm/runs/plan-frontend-contrib--seed/design/canonical/03-discovery-and-registry.md:92-94`, `#937`, and `rfcs/0005-devtools-contribution.md:3253-3256` §10 D-6) names five verbatim display strings:
  1. `unknown zone` (`unknown-zone`)
  2. `known-but-unmounted` (`known-but-unmounted`)
  3. `capacity-rejected` (`capacity-rejected`)
  4. `window-mismatch quarantine` (`window-mismatch`)
  5. `load-failure quarantine` (`load-failure`)
- **RFC 0005 §6 amendment Q-M4** (`rfcs/0005-devtools-contribution.md:1338-1351`) explicitly adopts those five states and adds a **sixth state**, `zone-contract-mismatch` (class: `quarantine`), to distinguish a known zone name targeting an unserved `/v<major>` version suffix from a typo (`unknown-zone`). RFC 0005 §14 (`:4520`) and `@netscript/devtools-core` (`packages/devtools-core/src/contracts/v1/diagnosis.ts:18-25`, `CONTRIBUTION_DIAGNOSIS_STATES`) carry all six states; RFC 0010 §2.4 (`rfcs/0010-frontend-contribution.md:339-349`) adopts the same six states for both `app` and `devtools`.
- **`#1476` discrepancy:** `#1476`'s title says "six contribution states" (matching RFC 0005 §6/§14), whereas its first acceptance box says "prints **all five** contribution states" (reflecting the pre-amendment §10 D-6 prose at `rfcs/0005-devtools-contribution.md:3253-3256`).
- **Resolution:** Implement the exhaustive 6-state `@netscript/devtools-core` taxonomy (`CONTRIBUTION_DIAGNOSIS_STATES`) in one shared map `CONTRIBUTION_DIAGNOSIS_LABELS`:
  - `'unknown-zone'` -> `'unknown zone'` (`ok: false`)
  - `'known-but-unmounted'` -> `'known-but-unmounted'` (`ok: true`, info only — explicitly not quarantine, per RFC 0005 §6 `:1369-1375`)
  - `'capacity-rejected'` -> `'capacity-rejected'` (`ok: false`)
  - `'window-mismatch'` -> `'window-mismatch quarantine'` (`ok: false`)
  - `'load-failure'` -> `'load-failure quarantine'` (`ok: false`)
  - `'zone-contract-mismatch'` -> `'zone-contract-mismatch quarantine'` (`ok: false`)
  Every one of the five required strings from `#937` / `#1476` / canonical rev 3 is printed verbatim, AND RFC 0005 §6's sixth state (`zone-contract-mismatch quarantine`) is also handled and fixture-tested with zero unhandled union arms.

## Check API on the Existing `extraChecks` Seam (L7, L8)

Per locked decisions **L7** (pure reuse of `DoctorCheckSpec` `extraChecks`, no parallel runner) and **L8** (strictly read-only):

- `createReadOnlyDoctorContext(projectRoot, fs): Promise<PluginCommandContext>` — read-only context (`dryRun: true`) whose `fileSystem.readText` / `fileSystem.exists` enforce `createPathContainment(projectRoot, { fs })` and whose `fileSystem.writeText` always rejects with `'Doctor checks are read-only.'`.
- `runExtraDoctorChecks(extraChecks: readonly DoctorCheckSpec[], context: PluginCommandContext, idPrefix: string): Promise<readonly PluginDoctorCheck[]>` — the **single** runner shared by both `checkPluginDoctor` (`adapter.doctor?.extraChecks`) and host-composed contribution `extraChecks`. Maps binary `DoctorCheck` (`{ name, ok, message }`) to `PluginDoctorCheck` (`status: check.ok ? 'healthy' : 'error'`, per RFC 0005 §6 `:1369-1375`) and catches thrown errors into `'error'` rows.
- `collectContributionDoctorCheckGroups(context: PluginCommandContext, options: ContributionDoctorOptions): Promise<readonly ContributionDoctorCheckGroup[]>` — discovers installed plugins (contained), probes envelopes via `#2834`'s `probeFrontendModule` with its 5 s / 1 MiB budget and `resolution: 'cached-only'`, reuses `#2871`'s `resolveAppFrontendPlan` / `resolveDevToolsPlan` (in read-only `diagnose` mode) + persisted `frontend.diagnosis.json` / `devtools.diagnosis.json` + `renderAppFrontendReplaceSet` / `renderDevToolsReplaceSet` byte comparison, and emits `ContributionDoctorCheckGroup[]` where each group is keyed by `subject: mountId` (or `'contributions'` for unattributed workspace-level generated-output / containment checks) and carries `extraChecks: readonly DoctorCheckSpec[]`.
- `createContributionDoctorExtraChecks(options): readonly DoctorCheckSpec[]` — convenience `DoctorCheckSpec[]` surface for plugin adapters plugging directly into `adapter.doctor.extraChecks`.
- `PluginDoctorDependencies` gains optional `resolveContributionExtraChecks?: (context: PluginCommandContext) => Promise<readonly ContributionDoctorCheckGroup[]>`, wired in `public-command-dependencies.ts` for both public `netscript plugin doctor` and maintainer `netscript-dev plugin doctor`. Returns `[]` on non-frontend projects with zero generated frontend/devtools trees (preserving zero-overhead parity).

## Contract-First File List

### Minimal additive extensions to `#2871` resolvers (reuse, never duplicate)
1. `packages/cli/src/public/features/generate/replace-set/contracts.ts` — add shared `AttributedMissingExport` type; add `mountId` on `DiscoveredFrontendEnvelopes['probeFailures']` and optional `resolution`/`timeoutMs`/`maxOutputBytes`/`probeModule` on `EnvelopeDiscoveryDependencies`.
2. `packages/cli/src/public/features/generate/replace-set/envelope-loader.ts` — honor optional `resolution`/`timeoutMs`/`maxOutputBytes`/`probeModule` (preserving existing generator defaults) and carry `mountId` on `probeFailures`.
3. `packages/cli/src/public/features/generate/frontend/contracts.ts` — add optional `resolveMode?: 'emit' | 'diagnose'` on `AppFrontendHostConfig` and `missingExports?: readonly AttributedMissingExport[]` on `ResolvedAppFrontendPlan`.
4. `packages/cli/src/public/features/generate/frontend/resolve-frontend.ts` & `resolve-frontend-items.ts` — in `'diagnose'` mode (default remains `'emit'`), collect all diagnoses (`unknown-zone`, `known-but-unmounted`, `capacity-rejected`, `window-mismatch`, `zone-contract-mismatch`, `load-failure`) and `missingExports` across all installations instead of throwing on the first blocking error (while still propagating `PathContainmentError`).
5. `packages/cli/src/public/features/generate/devtools/contracts.ts`, `resolve-devtools.ts`, `parse-devtools.ts` — add optional `resolveMode?: 'emit' | 'diagnose'` on `DevToolsEmitterHostConfig` and `missingExports?: readonly AttributedMissingExport[]` on `ResolvedDevToolsPlan`; in `'diagnose'` mode skip `app`-family window mismatches (owned by `app` projection), collect `missingExports` and non-containment errors as `LoadFailureDiagnosis`, and still propagate `PathContainmentError`.

### Contribution doctor checks (`packages/cli/src/public/features/plugins/doctor/contributions/`, 11 files <= F-16 cap 12)
6. `contracts.ts` — `ContributionFamily`, `CONTRIBUTION_DIAGNOSIS_LABELS`, `ContributionDoctorCheckGroup`, `ContributionDoctorOptions`, `PersistedDiagnosisDocument`, `ContainmentFinding`.
7. `extra-checks-runner.ts` — `createReadOnlyDoctorContext` (contained + read-only) and shared `runExtraDoctorChecks`.
8. `format-taxonomy.ts` — exhaustive `ContributionDiagnosis` formatter printing verbatim taxonomy labels + `mountId` attribution + check formatters for missing exports, handshakes, containment, and generated output.
9. `contained-manifest-reader.ts` — read-only, `createPathContainment` + `lstat`-enforced reader for installed `scaffold.plugin.json` manifests (refusing `../` and symlink escapes).
10. `diagnosis-document-parser.ts` — strict read-only parser for persisted `frontend.diagnosis.json` / `devtools.diagnosis.json` and `extractRegistryMountIds` helper.
11. `generated-output-inspector.ts` — read-only, `createPathContainment` + `lstat`-enforced inspector for `.netscript/generated/app`, `.netscript/generated/devtools`, and `.netscript/generated/.staging`.
12. `generated-output-checks.ts` — `emitFamilyChecks` (live + persisted diagnosis merge & deduplication) and `emitGeneratedOutputChecks` (orphan extra files, missing files, orphaned `mountId`s no longer installed, stale byte drift via `renderAppFrontendReplaceSet`/`renderDevToolsReplaceSet` while preserving persisted `advisory-lifecycle` `load-failure` exclusions without false drift, and `.staging/{app,devtools}-*` residue).
13. `contribution-doctor-checks.ts` — unified check builder wiring contained manifest discovery, `probeFrontendModule` (5 s / 1 MiB, `cached-only`), `resolveAppFrontendPlan` & `resolveDevToolsPlan` (`resolveMode: 'diagnose'`), persisted diagnosis merge, and generated-output checks into `DoctorCheckSpec` groups keyed by `mountId`.
14. `mod.ts` — curated barrel.

### Existing doctor wiring & reference docs
15. `packages/cli/src/public/features/plugins/doctor/doctor-plugin-use-case.ts` — reuse `runExtraDoctorChecks` in `checkPluginDoctor` and add optional `resolveContributionExtraChecks` executed through the same `runExtraDoctorChecks` seam under `createReadOnlyDoctorContext`.
16. `packages/cli/src/public/features/root/public-command-dependencies.ts` — wire `resolveContributionExtraChecks` onto `pluginDoctorDependencies.doctor`.
17. `docs/site/cli-reference.md` — document read-only frontend & DevTools contribution diagnostics and the contribution state taxonomy under `## Plugins`.

### Tests (`packages/cli/src/public/features/plugins/doctor/contributions/`)
18. `contribution-doctor_test.ts` — unit & integration tests covering:
    - one fixture per taxonomy state (all 5 required + 6th `zone-contract-mismatch`), asserting doctor lines verbatim;
    - `#937` checks: missing export map, invalid zone against host descriptor, orphan/stale generated files & staging residue, failed handshake (via `#2834` `probeFrontendModule` with 5 s / 1 MiB budget);
    - name coupling: output keyed by `mountId`, two installations of one plugin with different `mountId`s reported separately;
    - read-only: tree hash before and after doctor is byte-identical, and `context.fileSystem.writeText` rejects;
    - containment: symlink and `../` in pointer, package export, symlinked export target, manifest, and generated paths yield containment errors and never read outside the project.
19. `contribution-doctor-e2e_test.ts` — end-to-end real CLI test (`packages/cli/bin/netscript.ts` `init`, `plugin install`, then `plugin doctor`) proving a `devtools/v2` contribution is reported as `window-mismatch quarantine` (quarantined, not silently dropped) and exits 1 while keeping generated/plugin files byte-identical.

## Acceptance-Box-to-Test Map

### Issue `#937`
| Acceptance box | Proving test(s) |
| --- | --- |
| `gate: each of the five states reproducible in a fixture and printed verbatim` | `contribution-doctor_test.ts`: 6 dedicated fixtures (`unknown-zone` -> `unknown zone`, `known-but-unmounted` -> `known-but-unmounted`, `capacity-rejected` -> `capacity-rejected`, `window-mismatch` -> `window-mismatch quarantine`, `load-failure` -> `load-failure quarantine`, plus RFC 0005 §6 `zone-contract-mismatch` -> `zone-contract-mismatch quarantine`) run through `createDoctorPluginCommand` + `doctorPlugin` and asserting verbatim printed lines. |

### Issue `#1476`
| Acceptance box | Proving test(s) |
| --- | --- |
| `` `netscript plugin doctor` prints **all five** contribution states (RFC 0005 §14 proving gate, verbatim), driven through the existing `extraChecks` seam rather than a new mechanism. `` | `contribution-doctor_test.ts`: taxonomy fixtures driven via `DoctorCheckSpec` `extraChecks` + `runExtraDoctorChecks` seam, plus direct seam test proving `extraChecks` runs under read-only `PluginCommandContext`. |
| `An e2e assertion proves a **window-mismatch contribution is quarantined, not silently dropped** (RFC 0005 §14, verbatim).` | `contribution-doctor-e2e_test.ts`: real CLI `plugin install` of a `devtools/v2` plugin followed by real CLI `plugin doctor`, asserting non-zero exit and verbatim `window-mismatch quarantine` output (not silently dropped). |
| `` The doctor output resolves contributions by `mountId`, never by plugin name (RFC 0005 §13.2 host-side plugin-name-coupling row), asserted by `deno task quality:scan`. `` | `contribution-doctor_test.ts` (two installations of one package with distinct `mountId`s reported under separate `mountId` reports/rows) + `deno task quality:scan` exit 0. |
| `` No `console.*` is added to published code; gate **F-14** evidence linked (RFC 0005 §13.4). `` | `deno run -A .llm/tools/fitness/check-doctrine.ts --root packages/cli` (F-14 clean, `FAIL=0 WARN<=74`) + source check confirming zero `console.*` in all changed files. |
| `` `deno task check`, `deno task test`, `deno task quality:scan`, and `deno task arch:check` exit 0 for `packages/cli`, with `check-doctrine.ts --root packages/cli` covering F-2/F-3/F-4 (RFC 0005 §13.3). `` | Recorded in `worklog.md` and PR body with raw exit codes. |
| `` `deno task e2e:cli run scaffold.runtime --cleanup` is run **at the merge-readiness pass**, not per intermediate commit (RFC 0005 §13.3 A6 row), and its exit code is recorded in the PR. `` | Satisfied by the hosted runtime CI tiers (`e2e-cli-gate` label applied at PR open); coordinator records tier result at merge. |

## Declared Drift (see `drift.md`)
- Reconciled five-vs-six taxonomy count by supporting all 6 `@netscript/devtools-core` states (`unknown zone`, `known-but-unmounted`, `capacity-rejected`, `window-mismatch quarantine`, `load-failure quarantine`, `zone-contract-mismatch quarantine`).
- Out-of-scope items remain untouched: mutating/repair actions (L8), DevTools host UI rendering, host runtime (`#931`), scaffolder seam (`#939`), and `#2872` follow-ups.
- Local package `deno.json` export-map checks run directly read-only without network; JSR packages stay offline-safe (`cached-only`) per L8.
- Existing `doctor-plugin-command.ts` writes the pre-existing MCP diagnostic evidence receipt under `.netscript/agent/diagnostics/`; `doctorPlugin` and all contribution `extraChecks` perform zero writes anywhere in the project tree.
