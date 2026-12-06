# Plan — Transactional Frontend & DevTools Registry Emission (#930, #1475)

- **Branch:** `feat/cli-transactional-frontend-devtools-emission` (from `origin/main` @ `b01c8efba`)
- **Issues:** `#930` (`[frontend-contrib S8]`, p0, Part of `#922`), `#1475` (`[devtools W2a]`, p1, Part of `#400`)
- **Archetype / Gates:** Archetype 6 (`packages/cli`); `F-2` (no helper reinvention), `F-3` (layering), `F-4` (inheritance), `F-16` (<= 12 children/dir), `F-1` (<= 500 lines/file, <= 300 domain), `quality:cli`, `quality:scan`, `arch:check`, `doc:lint`. Must not deepen `packages/cli` baseline (`FAIL=0 WARN=74`).
- **Authorities:** RFC 0005 (§6 L6, §10 L12, §13, §14), RFC 0010 (Accepted unified frontend contribution layer), `.llm/runs/plan-frontend-contrib--seed/design/canonical/{03,05,06}-*.md`, merged `#2833`, `#2834`, `#2841`.

## Shared Helper API (`packages/cli/src/public/features/generate/replace-set/`)

Built **once** (satisfying F-2) and shared by both the `app` frontend emitter and the `devtools` emitter. Every read, staged write, swap, backup, and removal goes through `#2841`'s `createPathContainment` / `resolveLexicalContainedPath` before the first mutation.

### Contract-first File Map

1. **Shared transactional helper** (`packages/cli/src/public/features/generate/replace-set/`, <= 8 files):
   - `contracts.ts` — `TransactionalFile`, `TransactionalReplaceSetRequest`, `TransactionalReplaceSetDependencies`, `TransactionalReplaceSetResult`, `ReplaceSetCheckRunner`, `ReplaceSetCheckResult`, `ReplaceSetFileOps`, `ReplaceSetTypeCheckError`, `ReplaceSetSwapError`, `LoadedPluginEnvelopes`, `ResolvedPluginModule`.
   - `replace-set-transaction.ts` — `executeTransactionalReplaceSet(request, deps)` implementing L12:
     1. Pre-flight containment via `createPathContainment(projectRoot, { fs })` on `targetDir`, `stagingParentDir`, `stagingDir`, `backupDir`, every staged/target file path, and project `deno.json`/`deno.jsonc`; rejects any `../`, absolute path, NUL byte, symlink escape, or symlinked target directory with `PathContainmentError` before any write.
     2. Stages all files deterministically (sorted by `name` code-unit order) into `.netscript/generated/.staging/<family>-<txid>/` using `{ createNew: true }`.
     3. Runs `deno check --unstable-kv` on `<stagingDir>/<checkFileName>` via `ProcessPort` (or injected `checkRunner`). Any failure cleans up staging, leaves live `targetDir` untouched, and throws `ReplaceSetTypeCheckError` carrying the real `deno check` diagnostic.
     4. Compares staged bytes against live `targetDir` (exact file set + byte-for-byte equality). If identical, cleans up staging and returns `{ outcome: 'unchanged' }` without touching live files (mtime/inode preserved). If `dryRun`, cleans up staging and returns `{ outcome: 'dry-run' }`.
     5. Atomically swaps via `Deno.rename`: first-time swap is one atomic `rename(stagingDir, targetDir)`; replacement moves existing `targetDir` to contained `backupDir`, renames `stagingDir` to `targetDir`, rolls back `backupDir -> targetDir` on any swap error, and removes `backupDir` after commit.
   - `envelope-loader.ts` — shared out-of-process envelope discovery (`loadInstalledFrontendEnvelopes`) reusing `#2834`'s `collectFrontendPointers`, `resolveInstalledFrontendModule`, `frontendProbePermissionFlags`, `frontendReadPermissionIssue`, and `readConsumerInspectionLock`, plus `resolvePluginSubpathSpecifier` (export-map lookup + `createPathContainment(packageRoot)`).
   - `emit-all-registries.ts` — `createContributionRegistryGenerator` coordinating both `app` and `devtools` transactional replace-sets for `generate plugins`, `plugin install`, `plugin update`, and `plugin remove` (preserves zero-write parity when no frontend pointer exists and no projection dir exists on disk; always emits deterministic empty replace-set when a previously present projection loses its last contributor).
   - `mod.ts` — curated barrel.
   - `replace-set-transaction_test.ts` — shared helper unit + containment + rollback + byte-identical skip + mid-generation SIGKILL tests.

2. **App frontend emitter (#930)** (`packages/cli/src/public/features/generate/frontend/`, <= 8 files):
   - `contracts.ts` — `AppFrontendHostConfig`, `EmitAppFrontendInput`, `EmitAppFrontendResult`, `ResolvedAppFrontendPlan`, `FrontendEmissionError`.
   - `route-collisions.ts` — segment-level route pattern parser (`static`, `param`, `optional-param`, `catchall`), full cross-plugin & intra-plugin route-pattern overlap detection (colon `:id` and Fresh bracket `[id]` equivalence, dynamic-vs-static cross-plugin overlap, wildcard overlap), `basePath` conflicts (exact and prefix overlap + host `basePath` composition), reserved host path protection (`/_fresh`, `/api`, `/api/plugins`, `/_ns`, both raw and under host `basePath`), and route-param vs filename-param (`K-11`) + `_layout` rejection.
   - `resolve-frontend.ts` — validates `app` envelopes using `@netscript/plugin-frontend-core` (`routeEnvelope`, `findIdentityCollisions`, `assertContributionKey`, `assertContributionOrder`, `resolveZoneTarget`, `planZoneContributions`, `failsInstall`), resolves every `ModuleRef` through `resolvePluginSubpathSpecifier`, validates nav `routeId` targets, and orders deterministically.
   - `render-frontend.ts` — deterministic renderers for all 6+1 files under `.netscript/generated/app/`:
     - `frontend.registry.ts` (identities, resolved bases, literal lazy loaders, zones, descriptors, islands, nav, procedures, quarantined data)
     - `frontend.islands.ts` (`pluginIslandSpecifiers`)
     - `frontend.routes.ts` (typed route entries + href builders)
     - `frontend.css` (`@layer ns-plugins, ns-app;` prelude + plugin CSS imports)
     - `frontend.gateway.ts` (deny-by-default `/api/plugins/<mountId>/<procedureId>` table)
     - `frontend.check.ts` (static imports of all generated sibling modules + every referenced plugin module)
     - `frontend.diagnosis.json` (6-state generate-time diagnosis record)
   - `emit-frontend-registry.ts` — `emitAppFrontendRegistry` composing discovery -> resolution -> rendering -> `executeTransactionalReplaceSet`.
   - `mod.ts` — curated barrel.
   - `emit-frontend-registry_test.ts` — full `#930` test suite (collision rules, type-broken install failure, empty-set emission, byte-identical skip, staged failure rollback, mid-generation SIGKILL, containment escapes, lifecycle install/update/remove).

3. **DevTools emitter (#1475)** (`packages/cli/src/public/features/generate/devtools/`, <= 7 files):
   - `contracts.ts` — `DevToolsEmitterHostConfig`, `EmitDevToolsRegistryInput`, `EmitDevToolsRegistryResult`, `ResolvedDevToolsPlan`, `DevToolsEmissionError`.
   - `resolve-devtools.ts` — validates `devtools` envelopes using `@netscript/devtools-core` (`DEVTOOLS_FAMILY`, `DEVTOOLS_ZONE_IDS`, `DEVTOOLS_FAILURE_POLICY`, `routeEnvelope`, `findIdentityCollisions`, `assertContributionKey`, `assertContributionOrder` for L6 out-of-range generate-time error, `resolveZoneTarget`, `planZoneContributions` with anchors + capacity + limitPerPlugin), ignores envelope `base` with info warning (forces `<devtoolsBase>/p/<mountId>/...`), resolves referenced modules/procedures through `resolvePluginSubpathSpecifier`.
   - `render-devtools.ts` — deterministic renderers for all 6 files under `.netscript/generated/devtools/`:
     - `devtools.registry.ts` (identities, ordered contributions with literal lazy loaders, procedures, quarantine data)
     - `devtools.islands.ts` (`devtoolsIslandSpecifiers`)
     - `devtools.routes.ts` (namespaced `<devtoolsBase>/p/<mountId>/...` entries)
     - `devtools.css` (`@layer ns-plugins, ns-app;` + CSS imports)
     - `devtools.check.ts` (static imports of generated sibling modules + every referenced DevTools module)
     - `devtools.diagnosis.json` (6-state machine-readable record)
   - `emit-devtools-registry.ts` — `emitDevtoolsRegistry` composing discovery -> resolution -> rendering -> `executeTransactionalReplaceSet`.
   - `mod.ts` — curated barrel.
   - `emit-devtools-registry_test.ts` — full `#1475` test suite (L12 transactional emission, mid-generation SIGKILL, byte-identical skip, removing last contribution -> empty emission with zero dangling imports, L6 out-of-range `order` generate-time error, staged failure rollback, containment escapes, input shuffle determinism).

4. **CLI lifecycle wiring (additive edits)**:
   - `packages/cli/deno.json` — add `"@netscript/devtools-core": "jsr:@netscript/devtools-core@0.0.10"` if needed for workspace/JSR publish parity (verify lock hygiene).
   - `packages/cli/src/public/features/generate/plugins/generate-plugin-registries-command.ts` — optional `generateFrontendRegistries` hook called during `generate plugins`.
   - `packages/cli/src/public/features/plugins/install/install-plugin.ts` — optional `generateFrontendRegistries` hook called inside `compileInstalledPluginRegistries` (propagates `ReplaceSetTypeCheckError` with real `deno check` diagnostic to fail install).
   - `packages/cli/src/public/features/plugins/update/update-plugin-command.ts` — runs `generateFrontendRegistries` inside `stage.root` (via `installPlugin`) and commits/re-syncs live `projectRoot`.
   - `packages/cli/src/public/features/plugins/remove/remove-plugin.ts` & `plugin-removal-plan.ts` — snapshots `.netscript/generated/app`, `.netscript/generated/devtools`, `.netscript/generated/frontend.handshake.json`, and runs `generateFrontendRegistries` after plugin removal to emit deterministic empty sets.
   - `packages/cli/src/local/features/plugins/install/install-local-plugin.ts` & `packages/cli/src/local/features/plugins/plugins-group.ts` — pass through `generateFrontendRegistries`.
   - `packages/cli/src/public/features/root/public-command-dependencies.ts` — wire `createContributionRegistryGenerator` onto `generatePluginRegistriesCommandDependencies`, `pluginInstallDependencies`, and `pluginRemoveDependencies`.

## Acceptance-Box-to-Test Map

### Issue `#930`
| Acceptance box | Proving test(s) |
| --- | --- |
| `gate: type-broken contribution fails install with real diagnostic` | `emit-frontend-registry_test.ts`: installs a local plugin whose route/view module has a TS type error via `installPlugin` with `generateFrontendRegistries` wired; asserts rejection with `ReplaceSetTypeCheckError` containing the real `TS2322` diagnostic and filename, and previous live set untouched. |
| `gate: plugin remove leaves zero dangling imports (empty-set emission test)` | `emit-frontend-registry_test.ts`: installs frontend plugin, emits non-empty set, removes plugin via `removePlugin` with `generateFrontendRegistries` wired; asserts all 6+1 files remain valid empty modules with zero imports of departed plugin and pass `deno check`. |
| `gate: staged failure leaves previous set untouched` | `emit-frontend-registry_test.ts` + `replace-set-transaction_test.ts`: emits valid v1 set, then fails v2 during staged `deno check` AND during swap (`rename` error rollback); asserts v1 files are byte-for-byte intact and no staging residue remains. |

### Issue `#1475`
| Acceptance box | Proving test(s) |
| --- | --- |
| `packages/cli/src/public/features/generate/devtools/` emits the DevTools registry by staging output, `deno check`-ing a generated `*.check.ts` that imports **every** referenced module, then atomically swapping or rolling back (**L12**, RFC 0005 §10). | `emit-devtools-registry_test.ts`: emits DevTools panel + island + CSS + read procedure; asserts `devtools.check.ts` statically imports every referenced module, staged `deno check` succeeds, live set is swapped in, and broken module rolls back leaving previous set intact. |
| `Test: killing the process mid-generation leaves **no partial registry** (RFC 0005 §14 proving gate, verbatim).` | `emit-devtools-registry_test.ts` & `emit-frontend-registry_test.ts`: spawns a real child Deno process running each emitter, sends `SIGKILL` mid-generation (both on initial generation and regeneration over v1); asserts zero partial registry on disk (either absent or complete v1 byte-identical). |
| `Test: regenerating with unchanged inputs produces a byte-identical result and **skips** the write (RFC 0005 §14, verbatim).` | `emit-devtools-registry_test.ts` & `emit-frontend-registry_test.ts`: runs emitter twice with unchanged inputs (and with shuffled input order); asserts byte-identical content, second run returns `outcome: 'unchanged'`, and live file mtimes/write-counts are untouched. |
| `Test: removing the last contribution produces an **empty emission with no dangling import** (RFC 0005 §14, verbatim) — the registry-leak-on-remove defect class.` | `emit-devtools-registry_test.ts`: emits DevTools contribution then regenerates after removing the last plugin/contribution; asserts all 6 files exist as valid empty modules with zero references to departed plugin and pass `deno check`. |
| `Out-of-range \`order\` is rejected as a **generate-time error** (**L6**, RFC 0005 §6).` | `emit-devtools-registry_test.ts`: tests `order: 101`, `order: -101`, `order: 1.5`; asserts generate-time `ContributionContractError` (`order-out-of-range`) before any swap, leaving previous set untouched. |
| `deno task check`, `deno task test`, `deno task quality:scan`, and `deno task arch:check` exit 0 for `packages/cli`; gates **F-2**, **F-3**, and **F-4** evidenced via `check-doctrine.ts --root packages/cli`. | Gate run recorded in `worklog.md` and PR body with raw exit codes and `check-doctrine.ts --root packages/cli` output (`FAIL=0 WARN<=74`). |

### Additional Required Tests (Prompt §3)
- Frontend collision rules (`emit-frontend-registry_test.ts`): duplicate route patterns (`:id` vs `:jobId`, `[id]` vs `:id`, cross-plugin dynamic/static overlap, catchall overlap), reserved paths (`/_fresh`, `/api`, `/api/plugins`, both raw and composed with host `basePath`), and `basePath` conflicts (exact and prefix overlap).
- Regeneration on `plugin install`, `plugin update`, and `plugin remove` (`emit-frontend-registry_test.ts`).
- Symlink and `../` escapes in any emitted, staged, or plugin-module path raise `PathContainmentError` before any write (`replace-set-transaction_test.ts`, `emit-frontend-registry_test.ts`, `emit-devtools-registry_test.ts`).

## Declared Drift (see `drift.md`)
- Output projection directory for `app` follows Accepted RFC 0010 §1 M1 (`.netscript/generated/app/frontend.*`) instead of superseded `#890` rev 2's flat `.netscript/generated/frontend.*`, so `app` and `devtools` projections are strictly separated (`INV-4`) and directory-swappable without interfering with sibling `.netscript/generated/frontend.handshake.json` or `plugin-*` directories.
- CSS prelude uses RFC 0010 C2's corrected `@layer ns-plugins, ns-app;` instead of `#890`'s inverted `@layer ns-app, ns-plugins;`.
- Out-of-scope items remain untouched: existing divergent runtime/walker generators, doctor wiring (`#937`/`#1476`), host runtime (`#931`), and generated DevTools host root (`W3-a`).
