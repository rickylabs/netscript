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

### Round 2 Fixes (PR #2877 Review Findings #1–#13)
- **P1 #1:** Re-exported `AppTarget, FrontendFramework` in `plugins/{workers,streams,auth,triggers,sagas}/scaffold.ts` and `AppTarget, FrontendFramework, ItemScaffoldContext` in `plugins/workers/doctor.ts`. `doclint-sweep.ts` moved from 5 failing plugins to `{}`.
- **P1 #2:** Fixed `#add-only-resources` -> `#add-only-and-app-targeted-resources` and reworded resource naming prose in `docs/site/reference/plugin-ai/index.md`. `docs/site check:links` moved from exit `1` to exit `0` (`47334 internal links across 377 pages — all resolve`).
- **P1 #3:** Migrated `chat-route` to a working 4-file multi-artifact starter (`routes/chat.tsx`, `islands/ChatIsland.tsx`, `routes/api/ai/chat-stream.ts`, `components/ui/chat-markdown.tsx`) forwarding only to `/api/plugins/ai/chat`, byte-identical across headless install and `plugin resource add --app`. Added `plugin-resource-scaffold_test.ts` verifying `deno check --unstable-kv`, `deno fmt --check`, and `deno lint` (Fresh rules) exit `0` on all 4 landed files inside a real scaffolded app.
- **P2 #4:** Added `createPluginFrontendStartersProbe` (`mode: 'all-frontend'`) and wired it into `inspectPluginStarterDrift` / `update-plugin-command.ts` to compare against current generator output (`upstream-changed`, `missing-provenance`, `local-edit`, `clean`, and version mismatch printed; absent files never created; existing files never overwritten).
- **P2 #5:** Hardened `extractAppRelativeArtifactPath` to reject `.` / `..` / empty segments and moved `assertNoBackendSurfacePath` to post-containment `relative(appRoot, contained.path)` and `relative(projectRoot, contained.path)`.
- **P2 #6:** Normalized leading UTF-8 BOM and CRLF -> LF before parsing and SHA-256 hashing in `provenance.ts`; made all 4 starter files `deno fmt --check`-clean under the scaffold default fmt config; documented custom-formatter `local-edit` behavior.
- **P2 #7:** Unified S-13 procedure source of truth in `probe-entry-renderer.ts` (declared `exposedProcedures` first, recursive nested oRPC router scan as fallback); documented authoritative `requiredProcedures` vs heuristic body scan.
- **P3 #8–#13:** Printed `driftedFiles` in public and local `plugin install`; added `FileSystemPort.writeFileExclusive` (`createNew: true`) and mid-write rollback tracking; rejected `*/` in provenance header values; removed unhardened `--app` flag parsing from `toCli()` and hardened `scaffold-cli-runner.ts` `isAppTarget`; un-exported `computeStarterBodySha256` & `STARTER_PROVENANCE_TAG` from `@netscript/plugin/adapter` and dropped unused `target` from `DispatchPluginScaffoldOptions`; derived reserved `plugin` subcommands directly from the Cliffy command tree in `run-public-cli.ts`.
- **Failing-first negative controls:** All 10 Round 2 negative controls (`NC-3`..`NC-11`, `NC-13`) verified `mutated_exit=1` -> `restored_exit=0`, plus `#1` (`doclint-sweep`) and `#2` (`check:links`) captured failing before edits.
- **Merged `origin/main` (`2cd2be42e`, `#2870`):** Commit `f999bbb59`; bumped `EXPECTED_PUBLIC_DIRECT_COMMAND_COUNT` to `115`, kept both sides on docs & `cli-quality-baseline.json`, regenerated carriers (`2b97686b9`, `3334052aa`, `e14681fcc`).
- **Final Round 2 test & gate results:**
  - `packages/plugin` tests: exit `0` (`243 passed, 0 failed, 2 ignored`)
  - `plugins/ai` tests: exit `0` (`44 passed, 0 failed`)
  - `plugins/workers` tests: exit `0` (`330 passed, 0 failed, 21 ignored`)
  - `plugins/streams` tests: exit `0` (`117 passed, 0 failed`)
  - `plugins/auth` tests: exit `0` (`124 passed, 0 failed`)
  - `plugins/triggers` tests: exit `0` (`66 passed, 0 failed, 15 ignored`)
  - `plugins/sagas` tests: exit `0` (`192 passed, 0 failed, 5 ignored`)
  - `packages/cli` tests: exit `1` (`3,490 passed, 4 failed, 3 ignored`; 0 non-Chrome failures — all 4 are host-missing-Chrome browser tests in `generated-browser-conformance_test.ts` [lines 56, 198, 217] and `generated-client-cache_test.ts` [line 41])
  - All 6 `check:*` carriers, `docs:accuracy` (`115/115`), `docs:exports-drift`, `docs/site check:links`, `quality:cli`, `quality:scan`, `arch:check`, doctrine ×3 (`plugin: 4`, `ai: 5`, `cli: 74`), `doclint-sweep` (`{}`), codename test, and type-checks: all exit `0`.
- **CI Follow-Up (`release:preflight self-imports`):** Updated `scanSelfImportSource` in `.llm/tools/release/preflight-text-imports.ts` to skip `import`/`export` statements whose statement start falls inside a Babel `template` token range (fail-closed on parse errors), added failing-first + negative-control tests in `.llm/tools/release/preflight-text-imports_test.ts`, and verified `deno task release:preflight`, preflight tests, `plugin-resource-scaffold_test.ts`, and `plugins/ai check` all exit `0`.

### Round 3 Fixes (PR #2877 Runtime Review Findings N1–N3)
- **Topology decision:** Chat starter works **without** `@netscript/plugin-streams` by default (direct in-process SSE from `POST /api/ai/chat-stream`, zero module-scope durable-streams calls; docs link to `/ai/how-to/build-a-durable-chat/` for optional multi-tab durable-session upgrades). Shared body contract: `{ sessionId?, message: { role: 'user', text }, model? }` (`model` defaults to `DEFAULT_CHAT_MODEL`; extra client transcript fields ignored).
- **N1 (P1) — In-process wiring, no startup crash, single source of truth:**
  - Rewrote `plugins/ai/src/adapter/resources/chat-route/chat-island.stub.ts` to drop module-scope `createNetScriptChatConnection`, post `{ sessionId: 'default', message: { role: 'user', text } }` directly to `CHAT_STREAM_ENDPOINT = '/api/ai/chat-stream'`, parse SSE `AgentChunk` frames incrementally into `ChatMarkdown`, surface HTTP/stream errors, and abort via `AbortController` on Stop/unmount.
  - Rewrote `plugins/ai/src/adapter/resources/chat-route/chat-stream-route.stub.ts` to run the workspace agent loop in-process via pure Web Platform `URL` + `Deno.stat` + `/* @vite-ignore */` lazy loading (no `node:*` imports, no HTTP forwarding, no streams env required, fallback provider registration via `@netscript/ai/<provider>`), streaming `AgentChunk` SSE frames with `request.signal` -> `loop.stop()` cancellation, exporting `handler` (Fresh 2 `HandlerFn` & `Request` callable), `handleChatRequest`, `streamChat`, `aiRouter`, and `aiRouteContract`.
  - Removed duplicate `streamProxyScaffolder` from `aiStarterResources` (`plugins/ai/src/adapter/plugin.ts`) and deleted obsolete `plugins/ai/src/adapter/resources/stream-proxy/` and `plugins/ai/tests/fixtures/chat-route-stubs.ts`; pointed `VALIDATE_AI_CHAT_ROUTE_SCRIPT` (`packages/cli/e2e/src/application/gates/scaffold/runtime/behavior-scripts.ts`) at `ai/routes/api/ai/chat-stream.ts`. Kept S-13 `requiredProcedures: ['chat']` honest with zero unserved gateway paths.
  - Updated `docs/site/reference/plugin-ai/index.md` and `plugins/ai/README.md`.
- **N2 (P1) — `ChatMarkdown` infinite loop:** Unified block predicates (`matchFenceStart`, `isFenceEnd`, `matchHeading`, `isUnorderedListItem`, `isOrderedListItem`, `isBlockStarter`) and enforced a structural per-iteration progress guarantee in `chat-markdown.stub.ts`. Added `plugins/ai/src/adapter/resources/chat-route/chat-markdown_test.ts` (5 SIGKILL-bounded hang regressions + 200-trial bounded fuzz test); verified 6/6 hung/failed before the fix and 6/6 pass in 136ms after.
- **N3 (P2) — SSRF via `Host` header:** Eliminated by construction (zero HTTP forwarding, zero `req.url` origin derivation, `GET` returns `405 Method Not Allowed`). Verified with both unit (`resources.test.ts` fetch spy) and live raw-TCP forged-`Host` + `Authorization` capture-server assertions (`0` hits) in `plugin-resource-scaffold_test.ts`.
- **Failing-first runtime proof & verification:** Extended `plugin-resource-scaffold_test.ts` to build `apps/web`, boot `_fresh/server.js` without streams env (tracking/killing only its PID), check `/health` (200), `/chat` (200), untouched default POST (200 SSE reaching agent layer), invalid body (400), forged-`Host` GET (405) & POST (200, 0 SSRF hits), deterministic `@netscript/ai/testing` stub provider streaming (`"delta":"Hello from stub agent"`), and absence of duplicate `ai/routes/chat-stream.ts`. Confirmed failing-first (`Durable streams URL not found` server exit 1 on unmodified starter), then passing (`44.9s`).
- **Merged `origin/main` (`b6227a647`, `#2876`):** Resolved `public-command-dependencies.ts` keeping both `pluginResourceDependencies` and `createPluginDoctorDependencies`, regenerated all 5 carriers in order (`41e4d2638`, `a0f8b8989`), zero lockfile churn, census `115/115`.
- **Final Round 3 gates (all exit `0`):** `packages/cli check`, `packages/plugin check`, `plugins/ai check`, `packages/mcp/mod.ts check`, `plugins/ai` tests (`51/51`), `packages/plugin` tests (`243/243`, 2 ignored), CLI changed-area + runtime tests (`88/88`), `preflight-text-imports_test.ts` (`21/21`), no-exclude fmt/lint on 26 touched CLI files, fmt/lint wrappers on `plugins/ai` (43 files) and `packages/plugin` (199 files), `release:preflight`, `quality:cli`, `quality:scan` (0 findings, allowCount 7), `arch:check`, `check:emitted-samples` (54 samples, 40 paths), `docs:accuracy` (115/115), `docs:exports-drift`, `docs/site verify` (47,336 links across 377 pages, 13 caveats), doclint sweep (0 `privateTypeRef` across all touched entrypoints), all 6 `check:*` carrier/parity gates.

### Round 4 Fixes (PR #2877 Bounded Final Review Findings F2, F1, F3 + D-06)
- **F2 (P1) — Unbound `provider.createChatClient`:** Bound `const createChatClient = provider.createChatClient.bind(provider)` in `plugins/ai/src/adapter/resources/agent/agent.stub.ts` so class-based `ModelProviderPort` implementations (like `AnthropicModelProvider` with `#modelIds`) preserve their receiver. Added failing-first unit test in `plugins/ai/src/adapter/resources/resources.test.ts` with a class provider holding `#modelIds`: failed at `830179c94` with `Cannot read private member #modelIds from an object whose class did not declare it`, passes after fix.
- **F1 (P1) — AI install registry compilation & removal of broken chat-route fallback:**
  - Exported `compileAiProjectRegistries(workspaceRoot)` from `plugins/ai/src/cli/sync-ai-project.ts` and invoked it from `plugins/ai/scaffold.ts` when `!context.dryRun && context.options.includeSamples !== false` so `plugin install ai` leaves `.netscript/generated/plugin-ai/tools.registry.ts` and `agents.registry.ts` ready out of the box (preserving `--dry-run`, `--no-samples`, and idempotent re-runs).
  - Removed the entire fallback runtime/provider path (`fallbackRuntime`, `createFallbackAiRuntime`, `ensureFallbackProviderRegistered`, fallback `createAgentLoop`, and value imports from `@netscript/ai` & `@netscript/ai/agent`) from `plugins/ai/src/adapter/resources/chat-route/chat-stream-route.stub.ts`.
  - Replaced `loadOptionalAiModule` error-swallowing with `loadRequiredAiModule` / `requireAiDirectoryUrl`, surfacing broken or missing `ai/agents/assistant.ts` or `ai/ai.ts` as an SSE `error` chunk (followed by `done`) naming the module, underlying cause, and remediation command (`netscript plugin install ai --name ai --force`). Added failing-first unit test in `plugins/ai/src/adapter/resources/resources.test.ts` (failed at `830179c94` by falling through to the broken fallback; passes after fix).
- **F3 (P2) — Real-chain runtime verification (`assistant.ts -> ai/ai.ts -> provider`):**
  - Updated `packages/cli/src/public/features/plugins/resource/plugin-resource-scaffold_test.ts` to assert `.netscript/generated/plugin-ai/{tools,agents}.registry.ts` exist right after `plugin install ai` (failed at `830179c94`), strip all `ANTHROPIC_*` env vars in no-key mode, assert the untouched built Fresh server emits the actionable missing-key SSE error (`ANTHROPIC_API_KEY ... not set`, rejecting bare `done`, `No model provider registered`, and `Cannot read private member`), and drive a second untouched server instance with `ANTHROPIC_BASE_URL` pointed at a local capture server + dummy `ANTHROPIC_API_KEY` asserting the request hits `/v1/messages` with `x-api-key` and `model: "claude-sonnet-5-5"`, returns the `401 invalid x-api-key` SSE error + `done`, and never echoes the dummy API key in the SSE stream.
- **Drift log (`D-06`):** Appended `D-06` to `.llm/runs/feat-frontend-contrib-s17--app-target/drift.md` recording the `stream-proxy` removal (shipped in `0.0.10` but never mounted, not public API, legacy `ai/routes/chat-stream.ts` survives `plugin update` byte-identical).
- **Merged `origin/main` (`dc5f69860`, `#2880`):** Commit `3cd60a2b5`; regenerated carriers in order (`tokens:embed` -> `gen:assets-barrel` -> `gen:agent-docs-prose` -> `gen:mcp-export-corpus` [`6e95e5bfb`] -> `gen:publish-assets` [`8b4ccd65b`]); zero lockfile churn; census `115/115`.
- **Final Round 4 gates (all exit `0`):** `packages/cli check`, `packages/plugin check`, `plugins/ai check`, `packages/mcp/mod.ts check`, changed-area tests (`410 passed, 0 failed, 2 ignored`), `install-local-plugin_test.ts` (`6 passed, 0 failed`), no-exclude fmt & lint on 26 touched `packages/cli` files, fmt & lint wrappers on `plugins/ai` + `packages/plugin` (`242` files, `0` findings), `release:preflight`, `quality:cli`, `quality:scan`, `arch:check`, `check:emitted-samples` (`54` samples / `40` paths), `docs:accuracy` (`115/115`), `docs:exports-drift` (`40/40`), `docs/site verify`, and all 6 carrier/parity checks (`check:design-skill`, `check:assets-barrel`, `check:agent-docs-prose`, `check:mcp-export-corpus`, `check:publish-assets`, `check:aspire-version-parity`).



