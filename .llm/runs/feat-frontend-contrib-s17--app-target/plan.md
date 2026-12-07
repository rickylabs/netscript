# Plan — feat-frontend-contrib-s17--app-target (#939)

## Scope & Goal

Implement **#939** (`[frontend-contrib S17] AppTarget scaffolder seam + plugin resource add --app`, Part of `#922`, milestone `0.0.11`):

1. `ScaffolderContext` (and `PluginCommandContext`) gains `target?: AppTarget`.
2. `PluginResource` (and `InstallStarterResource`) entries may declare `target: 'frontend'` and optional `requiredProcedures`.
3. Public & local CLI verb `netscript plugin resource add <plugin> <resource> --app <target>` lands **app-owned starters** with **provenance headers**.
4. Re-add (`plugin resource add --app`) and `plugin update <name>` **report drift and never overwrite** app-owned starter files, while recognising unedited starters as clean through their provenance header.
5. **S-13 law**: starters never fabricate backend surface; referencing a procedure the plugin does not expose is refused before any write.
6. **D7 separation**: scaffolded starters are app-owned one-shot copies, kept distinct from the transactional live-contribution emitters (`.netscript/generated/{app,devtools}/`).
7. **Containment & atomicity**: every target app path and artifact path resolves through `createPathContainment` before any write; any failed add leaves the target app byte-identical.
8. Migrate `@netscript/plugin-ai`'s `chat-route` starter onto `AppTarget` so one generator (`chatRouteScaffolder`) serves both the existing plugin install/scaffold path and `plugin resource add ai chat-route --app <target>` with byte-identical output.

## Archetypes & Public Surfaces

| Package | Archetype | Public Surface Changes |
| --- | --- | --- |
| `packages/plugin` (`@netscript/plugin`) | ARCHETYPE-4 (Public DSL/Builder) | `./protocol` + `.`: `AppTarget`, `ScaffolderContext.target?`, `ScaffoldResult.driftedFiles?`. `./adapter`: `ItemScaffoldContext`, `ItemScaffolder.emit(input, context?)`, `PluginResourceTarget`, `PluginResource.{target?, requiredProcedures?}`, `InstallStarterResource.{target?, requiredProcedures?}`, `NetScriptPlugin.exposedProcedures?`, `PluginCommandContext.target?`, `resolveAppTargetPath`, provenance helpers (`STARTER_PROVENANCE_TAG`, `StarterProvenance`, `StarterProvenanceInput`, `ParsedStarterFile`, `StarterDriftReason`, `StarterDriftInspection`, `computeStarterBodySha256`, `formatStarterWithProvenance`, `parseStarterProvenance`, `inspectStarterDrift`), S-13 validator (`StarterProcedureValidationResult`, `ValidateStarterProceduresOptions`, `validateStarterProcedures`). |
| `plugins/ai` (`@netscript/plugin-ai`) | ARCHETYPE-5 (Plugin Package) | `./adapter`: `chatRouteResource` (`target: 'frontend'`, `requiredProcedures: ['chat']`), `aiAdapterPlugin.exposedProcedures` derived from `Object.keys(aiContract)`, `aiAdapterPlugin.info.version`, `aiStarterResources` referencing `chatRouteResource`, `chatRouteScaffolder` accepting `ItemScaffoldContext.target`. |
| `packages/cli` (`@netscript/cli`) | ARCHETYPE-6 (CLI/Tooling) | New public/local command group `plugin resource` with `plugin resource add <plugin> <resource> --app <target> [--dry-run] [--project-root <path>]`; `plugin update` starter drift reporting; `normalizePluginItemArgs` guard for `plugin resource add`; `dispatchPluginScaffold` optional `target?: AppTarget`. |

## Contract-First File List

### 1. `@netscript/plugin`
- `packages/plugin/src/protocol/scaffolder.ts` — add `AppTarget`, `ScaffolderContext.target?`, `ScaffoldResult.driftedFiles?`.
- `packages/plugin/src/protocol/mod.ts` & `packages/plugin/mod.ts` — re-export `AppTarget`.
- `packages/plugin/src/adapter/item/item-scaffolder.ts` — add `ItemScaffoldContext`, extend `ItemScaffolder.emit(input, context?)`.
- `packages/plugin/src/adapter/starter/provenance.ts` — canonical provenance header formatter, strict parser, Web Crypto SHA-256 body digest, drift classifier, `resolveAppTargetPath`.
- `packages/plugin/src/adapter/starter/surface.ts` — S-13 backend-surface validator (`validateStarterProcedures`).
- `packages/plugin/src/adapter/contract.ts` — `PluginResourceTarget`, `PluginCommandContext.target?`, `PluginResource.{target?, requiredProcedures?}`, `InstallStarterResource.{target?, requiredProcedures?}`, `NetScriptPlugin.exposedProcedures?`.
- `packages/plugin/src/adapter/commands/install.ts` — thread `target` into `collectInstallArtifacts` and `runInstallCommand`; stamp provenance on `target: 'frontend'` starters; enforce S-13 before first write; report drift in `driftedFiles` and never overwrite drifted starters.
- `packages/plugin/src/adapter/runner/plugin-cli-runner.ts` — thread `target` and starter metadata for `add`/`generate` on `target: 'frontend'` resources.
- `packages/plugin/src/adapter/scaffold-cli-runner.ts` — parse & validate optional `target?: AppTarget` in `--context-json`.
- `packages/plugin/src/adapter/factory.ts` — forward `target` in `toScaffold()` and optional `app`/`framework` flags in `toCli()`.
- `packages/plugin/src/adapter/mod.ts` — re-export new contract/helper symbols.
- `packages/plugin/src/scaffold/mod.ts` — re-export `AppTarget`, `FrontendFramework`, `ItemScaffoldContext`.
- `packages/plugin/src/adapter/starter/provenance_test.ts` — unit tests for provenance format/parse, drift classification, `AppTarget` path resolution, and S-13 enforcement.

### 2. `plugins/ai`
- `plugins/ai/src/adapter/resources/chat-route/chat-route.ts` — migrate `chatRouteScaffolder` onto `AppTarget`, export `chatRouteResource` (`target: 'frontend'`, `requiredProcedures: ['chat']`).
- `plugins/ai/src/adapter/resources/mod.ts` — export `chatRouteResource`.
- `plugins/ai/src/adapter/plugin.ts` — derive `exposedProcedures: Object.keys(aiContract)`, set `info.version`, register `chatRouteResource` in `resources` and `aiStarterResources`.
- `plugins/ai/src/adapter/resources/resources.test.ts` — tests for `AppTarget` emission, `chatRouteResource`, and one-generator-two-callers equivalence.

### 3. `packages/cli`
- `packages/cli/src/public/features/plugins/resource/contracts.ts` — contracts for `addPluginResource`, `StarterFileOutcome`, `PluginResourceProbePort`.
- `packages/cli/src/public/features/plugins/resource/resolve-app-target.ts` — resolves `--app <target>` against `NetScript.Apps` and `deno.json` workspace members strictly through `createPathContainment`.
- `packages/cli/src/public/features/plugins/resource/probe-entry-renderer.ts` — renders the nonce-framed child probe entry script.
- `packages/cli/src/public/features/plugins/resource/probe-plugin-resource.ts` — scoped zero-write subprocess probe invoking the installed plugin's `./adapter` resource generator and `./contracts` procedure inventory via `resolvePluginSubpathSpecifier` + seeded consumer lock + nonce framing.
- `packages/cli/src/public/features/plugins/resource/starter-drift.ts` — read-only app starter provenance scanner for `plugin update`.
- `packages/cli/src/public/features/plugins/resource/add-plugin-resource.ts` — orchestrates target resolution, scoped generation, S-13 refusal, pre-write containment on every artifact, provenance stamping, drift-preserving write, and full rollback on failure.
- `packages/cli/src/public/features/plugins/resource/plugin-resource-command.ts` — Cliffy `plugin resource` / `plugin resource add` command group.
- `packages/cli/src/public/features/plugins/resource/mod.ts` — feature barrel.
- `packages/cli/src/public/features/plugins/resource/plugin-resource-add_test.ts` — full integration & negative-control test suite (all 6 required tests).
- `packages/cli/src/public/features/plugins/plugins-group.ts` & `packages/cli/src/local/features/plugins/plugins-group.ts` — register `.command('resource', ...)`.
- `packages/cli/src/public/features/root/public-command-dependencies.ts` — wire `pluginResourceDependencies`.
- `packages/cli/src/public/composition/run-public-cli.ts` & `run-public-cli_test.ts` — guard `normalizePluginItemArgs` against rewriting `plugin resource add` into `plugin item-add`.
- `packages/cli/src/public/features/plugins/dispatch/dispatch-plugin-verb.ts` — forward optional `target?: AppTarget` in `--context-json` and accept optional `driftedFiles` in `ScaffoldResult`.
- `packages/cli/src/public/features/plugins/update/update-plugin-command.ts` & `update-plugin-command_test.ts` — inspect and report app-owned starter drift without overwriting during `plugin update`.
- `.llm/tools/quality/cli-quality-baseline.json` — drop baselined entries for edited files (`plugins-group.ts`, `run-public-cli.ts`, `run-public-cli_test.ts`).

### 4. Docs & Census
- `docs/site/reference/cli/commands.md` & `docs/site/cli-reference.md` — document `netscript plugin resource add <plugin> <resource> --app <target>`.
- `.llm/tools/docs/check-accuracy-and-discoverability.ts` — bump `EXPECTED_PUBLIC_DIRECT_COMMAND_COUNT` from `112` to `113`.
- `docs/site/reference/plugin/index.md` & `docs/site/reference/plugin-ai/index.md` — document new exports (`AppTarget`, provenance/drift/S-13 helpers, `chatRouteResource`).

## Core Contracts

### `AppTarget`
```ts
export interface AppTarget {
  readonly app: string; // workspace-relative POSIX path, e.g. '.' or 'apps/web'
  readonly framework: FrontendFramework; // 'fresh'
}
```

### Provenance Header Format
Prepended at byte 0 of every landed app-owned starter file (valid comment syntax in `.ts`, `.tsx`, `.js`, `.jsx`, `.css`; regular `/* ... */` comment so `@module` JSDoc and `deno doc --lint` are unaffected):
```ts
/*
 * @netscript-starter
 * plugin: @netscript/plugin-ai
 * resource: chat-route
 * version: 0.0.10
 * sha256: <64-char lowercase hex SHA-256 of UTF-8 body bytes>
 */

<body bytes>
```

### Drift-Detection Rule
1. File does not exist -> `created` (written once on `add`, never fabricated on `update`).
2. File exists and lacks a valid leading `@netscript-starter` header -> `drifted` (`reason: 'missing-provenance'`), **never overwritten**.
3. File exists with a valid header, and `SHA-256(body) !== header.sha256` -> `drifted` (`reason: 'local-edit'`), **never overwritten**.
4. File exists with a valid header, `SHA-256(body) === header.sha256`:
   - If compared against expected generator output and `(plugin, resource, body)` differs -> `drifted` (`reason: 'upstream-changed'`), **never overwritten**.
   - Otherwise -> `clean` (unedited, recognized solely via provenance header; zero writes).

## Acceptance-to-Test Map

| Acceptance Box / Required Proof | Test File & Case |
| --- | --- |
| `gate: ai chat-route starter migrated onto AppTarget (one generator, two callers)` | `packages/cli/src/public/features/plugins/resource/plugin-resource-add_test.ts` ("one generator, two callers: ai chat-route from plugin scaffold and plugin resource add --app are byte-identical") + `plugins/ai/src/adapter/resources/resources.test.ts` |
| `gate: drift-report-not-overwrite behavior test` | `packages/cli/src/public/features/plugins/resource/plugin-resource-add_test.ts` ("drift is reported, never overwritten on re-add; unedited starter is recognised as clean via provenance header") + `packages/cli/src/public/features/plugins/update/update-plugin-command_test.ts` ("plugin update reports app-owned starter drift without overwriting and recognises clean starters") |
| Provenance header present, parseable, identifies plugin/resource/version | `packages/plugin/src/adapter/starter/provenance_test.ts` + `plugin-resource-add_test.ts` |
| No fabricated backend surface (S-13) | `packages/plugin/src/adapter/starter/provenance_test.ts` + `plugin-resource-add_test.ts` ("refuses starter referencing an unexposed procedure before writing any file") |
| Containment (`../` or symlink gives `PathContainmentError` before any write) | `plugin-resource-add_test.ts` ("rejects ../ traversal and symlink escape in --app and emitted artifact paths with PathContainmentError before any write") |
| Failed add leaves app byte-identical | `plugin-resource-add_test.ts` ("failed add rolls back partial writes and leaves app byte-identical") |

## Declared Out-of-Scope / Drift

- Doctor 6-state checks (`#937`/`#1476` — parallel lane).
- Host runtime (`#931`).
- New contribution kinds (`#2751`).
- `#2872` follow-ups.
- Automatic `router.ts` / route-ref merge into app templates (tracked under `#932` / `#941`; this slice keeps starter writes isolated to the starter's own files per D7).
- `deno task e2e:cli` and `netscript-local-docker` (owned by hosted runtime CI tiers via `e2e-cli-gate`).
