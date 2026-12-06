# Worklog — feat-frontend-contrib-s17--app-target (#939)

- Branch: `feat/plugin-resource-app-target` from `origin/main` (`0cd0828d1`).
- Run dir: `.llm/runs/feat-frontend-contrib-s17--app-target/`.
- Issue: `#939` (`[frontend-contrib S17] AppTarget scaffolder seam + plugin resource add --app`, Part of `#922`, milestone `0.0.11`).

## Progress Log

### Research & Planning
- Read `AGENTS.md`, `netscript-doctrine`, `netscript-harness`, `netscript-cli`, `netscript-tools`, `netscript-pr`.
- Read RFC `#890` (`plan-frontend-contrib--seed/rfc.md`), canonical design rev 3 (`00-overview.md`, `05-scaffolding-and-cli.md`, `06-doctrine-fit.md`, `examples/ai.md`), `rfcs/0010-frontend-contribution.md` (§8, §10-§11).
- Audited merged seams `#2841` (`createPathContainment`, `PathContainmentError`), `#2871` (`replace-set-fs.ts`, `subpath-resolver.ts`, `frontend-handshake-probe.ts`), `#2834`/`#2833` (`FrontendFramework`, `.withFrontend`).
- Discovered `normalizePluginItemArgs` in `packages/cli/src/public/composition/run-public-cli.ts` would hijack `plugin resource add ...` into `plugin item-add` unless guarded; added explicit guard + unit test to plan.
- Discovered `plugins-group.ts`, `run-public-cli.ts`, and `run-public-cli_test.ts` are in `cli-quality-baseline.json`; planned formatting + baseline removal.
- Wrote `plan.md`, `worklog.md`, and `drift.md`.

### Implementation
- **`@netscript/plugin` (ARCHETYPE-4):**
  - Added `AppTarget`, `ScaffolderContext.target?: AppTarget`, `ScaffoldResult.driftedFiles?: readonly string[]` in `packages/plugin/src/protocol/scaffolder.ts` (re-exported from `./protocol`, `.`, and `./scaffold`).
  - Added `ItemScaffoldContext` and optional `context?: ItemScaffoldContext` on `ItemScaffolder.emit`.
  - Added `packages/plugin/src/adapter/starter/provenance.ts` (`STARTER_PROVENANCE_TAG`, `StarterProvenanceInput`, `StarterProvenance`, `ParsedStarterFile`, `StarterDriftReason`, `StarterDriftInspection`, `computeStarterBodySha256`, `formatStarterWithProvenance`, `parseStarterProvenance`, `inspectStarterDrift`, `resolveAppTargetPath`).
  - Added `packages/plugin/src/adapter/starter/surface.ts` (`ValidateStarterProceduresOptions`, `StarterProcedureValidationResult`, `validateStarterProcedures` — S-13 enforcement).
  - Extended `PluginResource`, `InstallStarterResource`, `PluginCommandContext`, `NetScriptPlugin.exposedProcedures`, `runInstallCommand`, `collectInstallArtifacts`, `plugin-cli-runner`, `scaffold-cli-runner`, and `factory`.
  - Added unit tests in `packages/plugin/src/adapter/starter/provenance_test.ts` and `packages/plugin/src/adapter/scaffold-cli-runner_test.ts`.
- **`@netscript/plugin-ai` (ARCHETYPE-5):**
  - Migrated `chatRouteScaffolder` onto `AppTarget` (`resolveAppTargetPath(context.target, 'routes/chat.tsx')`, preserving `ai/routes/chat.tsx` fallback when `AppTarget` is omitted).
  - Exported `chatRouteResource` (`name: 'chat-route'`, `target: 'frontend'`, `requiredProcedures: ['chat']`), derived `exposedProcedures: Object.keys(aiContract)`, set `info.version`, registered `chatRouteResource` in `aiAdapterPlugin.resources` and `aiStarterResources`.
  - Added tests in `plugins/ai/src/adapter/resources/resources.test.ts`.
- **`@netscript/cli` (ARCHETYPE-6):**
  - Added `packages/cli/src/public/features/plugins/resource/` (`contracts.ts`, `resolve-app-target.ts`, `probe-entry-renderer.ts`, `probe-plugin-resource.ts`, `starter-drift.ts`, `add-plugin-resource.ts`, `plugin-resource-command.ts`, `mod.ts`, `plugin-resource-add_test.ts`).
  - Wired `plugin resource add <plugin> <resource> --app <target>` into public and local `plugins-group.ts` and `public-command-dependencies.ts`.
  - Guarded `normalizePluginItemArgs` in `run-public-cli.ts` + added test in `run-public-cli_test.ts`.
  - Forwarded `target?: AppTarget` and `driftedFiles` in `dispatch-plugin-verb.ts`.
  - Wired post-commit starter drift reporting (read-only, never overwrites) into `update-plugin-command.ts` + test in `update-plugin-command_test.ts`.
  - Formatted edited baselined files and removed their entries from `.llm/tools/quality/cli-quality-baseline.json`.
- **Docs & Command Census:**
  - Updated `docs/site/reference/cli/commands.md`, `docs/site/cli-reference.md`, `docs/site/reference/plugin/index.md`, `docs/site/reference/plugin-ai/index.md`.
  - Bumped `EXPECTED_PUBLIC_DIRECT_COMMAND_COUNT` from `112` to `113` in `.llm/tools/docs/check-accuracy-and-discoverability.ts`.

### Failing-First Negative-Control Proofs
Every required proof was verified to FAIL (`exit=1`) when the corresponding guard/behavior was stubbed or reverted, then restored and verified PASS (`exit=0`):
1. **One generator, two callers:** stubbed `chat-route.ts` to ignore `context?.target` -> `plugin-resource-add_test.ts` FAILED (`exit=1`), restored -> PASS (`exit=0`).
2. **Drift reported, never overwritten (re-add):** allowed overwrite on drifted entry in `add-plugin-resource.ts` -> `plugin-resource-add_test.ts` FAILED (`exit=1`), restored -> PASS (`exit=0`).
3. **Drift reported, never overwritten (`plugin update`):** stubbed `inspectPluginStarterDrift` to return `[]` -> `update-plugin-command_test.ts` FAILED (`exit=1`), restored -> PASS (`exit=0`).
4. **Provenance header:** stubbed `formatStarterWithProvenance` to return raw body -> `packages/plugin/src/adapter/starter/provenance_test.ts` FAILED (`exit=1`), restored -> PASS (`exit=0`).
5. **No fabricated backend surface (S-13):** stubbed `validateStarterProcedures` to return `{ ok: true }` -> `plugin-resource-add_test.ts` FAILED (`exit=1`), restored -> PASS (`exit=0`).
6. **Containment (`../` / symlink -> `PathContainmentError`):** bypassed `appContainment.resolve` in `add-plugin-resource.ts` -> `plugin-resource-add_test.ts` FAILED (`exit=1`), restored -> PASS (`exit=0`).
7. **Failed add rollback (app byte-identical):** disabled rollback loop in `commitPlannedStartersWithRollback` -> `plugin-resource-add_test.ts` FAILED (`exit=1`), restored -> PASS (`exit=0`).

### Pre-Merge Validation Results
- `deno task --cwd packages/cli check`: exit `0`
- `deno task --cwd packages/plugin check` (`deno check --unstable-kv ...`): exit `0`
- `deno task --cwd plugins/ai check` (`deno check --unstable-kv ...`): exit `0`
- No-exclude `deno fmt --check` & `deno lint` across all 17 touched `packages/cli` files: exit `0`
- `.llm/tools/run-deno-fmt.ts` & `.llm/tools/run-deno-lint.ts` on `packages/plugin` (199 files) and `plugins/ai` (42 files): exit `0`
- `.llm/tools/run-deno-test.ts -- --allow-all packages/plugin`: exit `0` (`241 passed, 0 failed, 2 ignored`)
- `.llm/tools/run-deno-test.ts -- --allow-all plugins/ai`: exit `0` (`44 passed, 0 failed, 0 ignored`)
- `.llm/tools/run-deno-test.ts -- --allow-all packages/cli`: exit `1` (`3,487 passed, 4 failed, 3 ignored`; 0 non-Chrome failures — all 4 failures are host-missing-Chrome `no runnable Chrome-family executable found` in `packages/cli/e2e/tests/application/gates/scaffold/generated-browser-conformance_test.ts` [3 cases] and `generated-client-cache_test.ts` [1 case])
- `deno task quality:cli`: exit `0`
- `deno task quality:scan`: exit `0` (`findings: []`, `allowCount: 7`)
- `deno task arch:check`: exit `0`
- `.llm/tools/fitness/check-doctrine.ts --root packages/plugin`: exit `0` (`FAIL=0 WARN=4 INFO=1` — baseline)
- `.llm/tools/fitness/check-doctrine.ts --root plugins/ai`: exit `0` (`FAIL=0 WARN=5 INFO=1` — baseline)
- `.llm/tools/fitness/check-doctrine.ts --root packages/cli`: exit `0` (`FAIL=0 WARN=74 INFO=1` — baseline)
- `deno task doc:lint --root packages/cli`: exit `0` (`0 errors`)
- `deno doc --lint` on touched `@netscript/plugin` entrypoints (`./src/adapter/mod.ts`, `./src/protocol/mod.ts`, `./src/scaffold/mod.ts`): exit `0` (`0 errors`; package-wide `doc:lint` exit `1` due to 18 pre-existing `privateTypeRef` errors in untouched `contract-base`/`service`)
- `deno task doc:lint --root plugins/ai`: exit `1` (16 pre-existing errors; `./scaffold.ts` has `0` `privateTypeRef` errors)
- `deno test --allow-all .llm/tools/fitness/check-public-jsdoc-codenames_test.ts`: exit `0`
- `deno task check:aspire-version-parity`: exit `0`
- `deno task docs:exports-drift`: exit `0`
- `deno task docs:accuracy`: exit `0` (`113/113`)

### Merge `origin/main` & Carrier Regeneration
- Merged `origin/main` (`9e58fca2a`, commit `12fafbf64`, zero conflicts).
- Regenerated carriers in required order, committing after each step that changed files:
  1. `deno task --cwd packages/fresh-ui tokens:embed`: exit `0` (no diff)
  2. `deno task gen:assets-barrel`: exit `0` (no diff)
  3. `deno task gen:agent-docs-prose`: exit `0` -> committed `94a9ff2e1` (`packages/mcp/src/infrastructure/docs/agent-docs-prose.generated.ts`)
  4. `deno task gen:mcp-export-corpus`: exit `0` -> committed `dd626e87d` (`packages/mcp/src/infrastructure/export-surfaces/export-surface-corpus.generated.ts`)
  5. `deno task gen:publish-assets`: exit `0` -> committed `f7fff183b` (`packages/mcp/src/publish-assets.generated.ts`)
- Post-carrier `check:*` & final gate sweep:
  - `deno task check:design-skill`: exit `0`
  - `deno task check:assets-barrel`: exit `0`
  - `deno task check:agent-docs-prose`: exit `0`
  - `deno task check:mcp-export-corpus`: exit `0`
  - `deno task check:publish-assets`: exit `0`
  - `deno task check:aspire-version-parity`: exit `0`
  - `deno task docs:accuracy`: exit `0` (`113/113`)
  - `deno task docs:exports-drift`: exit `0` (`40/40`)
  - `deno task quality:cli`: exit `0`
  - `deno task quality:scan`: exit `0`
  - `deno task arch:check`: exit `0`
  - `deno test --allow-all .llm/tools/fitness/check-public-jsdoc-codenames_test.ts`: exit `0`
  - `deno check --unstable-kv packages/mcp/mod.ts`: exit `0`
  - `git diff origin/main -- '*deno.lock'`: empty (zero lockfile churn)

