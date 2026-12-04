# Context Pack — RFC: NetScript-Owned Fresh 3 Runtime (`Vite 8` + `Nitro v3` + `Preact 11`) & Unified Web Runtime (`#823`)

- **Run ID:** `plan-rfc-fresh3-unified-web-runtime--rfc`
- **Archetype:** RFC / Architecture Plan (`rfcs/0000-fresh3-unified-web-runtime.md`)
- **Worktree & Branch:** `/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime`
  (`docs/rfc-fresh3-web-runtime`)
- **Initial Review Base Commit:** `5593a7978` (Round 1 reviewed against remote `4d63ba348`; Round
  2/3 reviewed against `dc8911386`)
- **Current Rebased `HEAD` (`origin/main`):** `65652e201`
  (`feat(cli,fresh-ui,docs): add A2UI/MCP-Apps CLI scaffolding, Registry v2 items, catalog codegen, and docs (RFC 0014 S7) (#2777)`,
  incorporating RFC `0014` S3–S7: `#2756`, `#2757`, `#2759`, `#2761`, `#2777`, `91` Preact
  11-migrated files (`87` `JSX.*` + `4` non-`JSX.*` incl. `minimal-dom.ts`) in `packages/fresh-ui`,
  live `./a2ui` & `./mcp-apps`, and 8th Fresh browser suite `mcp-two-origin-sandbox_browser.ts`)
- **Plan Generator Session:** `0018e261-d45e-4bfd-b0d8-d9dad0bba01a` (cross-family Antigravity
  subagent)
- **Round-1 Evaluator Session:** `Astra xhigh RFC review: Fresh 3 & Unified Web Runtime`
  (`t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A3aeda8a1-7e5b-45b0-b6a8-38dc2490dd4e%3Adelegate-task%3Arfc-fresh3-astra-review-r1`,
  `codex` / `gpt-6.2-astra`, `reasoningEffort: xhigh`, `VERDICT: CHANGES_REQUESTED`)
- **Round-2 Evaluator Session:** `Astra xhigh RFC review R2: Fresh 3 & Unified Web Runtime`
  (`t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A3aeda8a1-7e5b-45b0-b6a8-38dc2490dd4e%3Adelegate-task%3Arfc-fresh3-astra-review-r2`,
  `codex` / `gpt-6.2-astra`, `reasoningEffort: xhigh`, `VERDICT: CHANGES_REQUESTED`)
- **Round-3 Evaluator Session:** `Hydrogen xhigh RFC verify R3: Fresh 3 & Unified Web Runtime`
  (`t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A3aeda8a1-7e5b-45b0-b6a8-38dc2490dd4e%3Adelegate-task%3Arfc-fresh3-hydrogen-verify-r3`,
  `antigravity` / `gemini-4-hydrogen`, `thought_level: xhigh`, `VERDICT: CHANGES_REQUESTED`)
- **Round-4 Evaluator Session:** `Hydrogen xhigh verify R4: Fresh 3 Unified Web Runtime RFC`
  (`t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A45e06c65-a613-4088-addd-3a5d5b58f6ac%3Adelegate-task%3Arfc-fresh3-hydrogen-verify-r4`,
  `antigravity` / `gemini-4-hydrogen`, `thought_level: xhigh`, `VERDICT: CHANGES_REQUESTED`)
- **Round-5 Evaluator Session:** `Hydrogen xhigh verify R5: Fresh 3 Unified Web Runtime RFC`
  (`t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A45e06c65-a613-4088-addd-3a5d5b58f6ac%3Adelegate-task%3Arfc-fresh3-hydrogen-verify-r5`,
  `antigravity` / `gemini-4-hydrogen`, `thought_level: xhigh`, `VERDICT: CHANGES_REQUESTED`)
- **Round-6 Evaluator Session:** `Hydrogen xhigh verify R6: Fresh 3 Unified Web Runtime RFC`
  (`t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A45e06c65-a613-4088-addd-3a5d5b58f6ac%3Adelegate-task%3Arfc-fresh3-hydrogen-verify-r6`,
  `antigravity` / `gemini-4-hydrogen`, `thought_level: xhigh`, `VERDICT: CHANGES_REQUESTED`)
- **Round-7 Evaluator Session:** `Hydrogen xhigh verify R7: Fresh 3 Unified Web Runtime RFC`
  (`t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A45e06c65-a613-4088-addd-3a5d5b58f6ac%3Adelegate-task%3Arfc-fresh3-hydrogen-verify-r7`,
  `antigravity` / `gemini-4-hydrogen`, `thought_level: xhigh`, `VERDICT: CHANGES_REQUESTED`)
- **Round-8 Evaluator Session:** `Hydrogen xhigh verify R8: Fresh 3 Unified Web Runtime RFC`
  (`t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A45e06c65-a613-4088-addd-3a5d5b58f6ac%3Adelegate-task%3Arfc-fresh3-hydrogen-verify-r8`,
  `antigravity` / `gemini-4-hydrogen`, `thought_level: xhigh`, `VERDICT: CHANGES_REQUESTED`)
- **Round-9 Evaluator Session:** `Hydrogen xhigh verify R9: Fresh 3 Unified Web Runtime RFC`
  (`t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A45e06c65-a613-4088-addd-3a5d5b58f6ac%3Adelegate-task%3Arfc-fresh3-hydrogen-verify-r9`,
  `antigravity` / `gemini-4-hydrogen`, `thought_level: xhigh`, `VERDICT: CHANGES_REQUESTED`)
- **Target Milestone & Umbrella (`F2`, `#2444`):** Milestone **`Fresh 3 & Unified Web Runtime`**
  under a new standalone **`epic:web-runtime`** umbrella (`TBD`, filed post-review) owning
  `@netscript/fresh-runtime`, Vite 8 + Preact 11 migration, Nitro v3 `.output/` runtime artifact,
  and `#823` single-runtime composition (`#892` retains cloud deploy adapters; `#830` retains
  desktop singleton-graph packaging; `#327`/`#823` retain `#451/#453/#454/#455` containment;
  `#2623`, `#2624`, `#2625`, `#2647` close via exact **`[web-runtime S4d]`** leaf PR after public
  `coordinator.ts` + docs wiring; `#2444` closes via **`[web-runtime S6b]`** once `S4c-1`/`S4c-2`/
  `S4c-3`/`S4d` + `S5` + unified `S6a` complete under the fork resolution).
- **Debt Lifecycle (`F1`):** `PAGEBUILDER-LEGACY-COMPAT-TREE` (plus 33 `./builders` form re-exports
  in `page-compat.ts:8-42` and all `7` enumerated `page-compat/*.ts` modules) and
  `FORMPAGEPROPS-PLAYGROUND-MIGRATION` (`form/_internal/page-types.ts` propagating through
  `form/mod.ts:92-94`) keep `@deprecated{removal: 0.2}` shims through `0.1.0`;
  **`[web-runtime S8a]`** (`29` files) promotes canonical replacements (incl.
  `DefinePageMethodHandler`, `PairedRouteTarget`, and `./navigation/mod.ts:24-39` types), annotates
  all shims (`page-compat.ts`, `7` `page-compat/*.ts` files, `form/_internal/page-types.ts`),
  rewires `definePage`/`definePartial` + all `9` builder/browser fixtures, wires dual type fixtures
  into `packages/fresh/deno.json:29`, and regenerates `export-surface-corpus.generated.ts`;
  **`[web-runtime S8b]`** (`<= 14` files) rewires docs (`partials.md:92,130` incl.
  `PageErrorPrimitives`/`PagePartialLinkProps`), MCP export corpus/tests, and updates
  `.llm/harness/debt/arch-debt.md` scheduling breaking deletion at **`0.2.0`**.
- **AP-26 Hygiene:** Framework-generic paths and `acme` consumer placeholders only; zero
  private/downstream repository names, orgs, or private issue numbers.

## Authoritative Inputs Read (Verified at `65652e201`)

### Repo, Doctrine, Harness & RFCs

- `AGENTS.md`, `.agents/skills/netscript-harness/SKILL.md`
- `rfcs/README.md`, `rfcs/0000-template.md`, `rfcs/0007-gpuix-native-desktop-renderer.md`
- `rfcs/0010-frontend-contribution.md` (`line 213` accepted runtime plugin adapter
  `@netscript/fresh/plugins` vs `./vite`; `line 508` M6 `@preact/signals-core` dedupe)
- `rfcs/0011-in-process-service-link.md` (`#451`, `@netscript/sdk/in-process`,
  `ServiceClientTransport`, `AsyncLocalStorage.snapshot()`)
- `rfcs/0012-orpc-router-client-pipeline.md` (`line 375` — `0.0.10` pins oRPC v1 `@orpc/*@^1.17.3`;
  oRPC v2 depends on RFC `0013` / `#2674`)
- `rfcs/0014-a2ui-and-mcp-apps.md` (`#2741`, S4 `#2757`, S5 `#2759`, S6 `#2761`, S7 `#2777` merged
  on `65652e201`)
- `docs/architecture/doctrine/{02-public-surface,05-folder-structure,06-archetypes,07-composition-and-extension,09-anti-patterns-and-fitness-functions,10-codebase-verdict-and-handoff,11-plugin-thinness-and-base-seams}.md`
- `.llm/harness/debt/arch-debt.md`, `.llm/harness/evaluator/plan-protocol.md` (`lines 7, 35`),
  `.llm/harness/gates/plan-gate.md` (`lines 19, 26-27`),
  `.llm/runs/plan-fable5-remediation-roadmap--seed/fable-5-remediation-plan/MILESTONE-TRAIN.md`
- `.llm/tools/run-deno-{check,fmt,lint}.ts` (`run-deno-check.ts:326-349`, `run-deno-lint.ts:113-120`
  — root scripts scan `--root packages --root plugins` ignoring member `deno.json` `exclude`),
  `.llm/tools/deps/{check-private-lock-workspace,scan-npm-catalog-compliance,why}.ts`,
  `.llm/tools/validation/{check-internal-doc-links,check-netscript-jsr-specifiers,check-scaffold-versions}.ts`,
  `.llm/tools/fitness/{audit-jsr-package,check-doctrine,check-scaffold-provider-boundary}.ts`,
  `.llm/tools/release/surface-diff.ts`

### Framework Packages, Templates, Tools & Docs Inspected (`65652e201`)

- `deno.json` (root `version: "0.0.10"`, `isolatedDeclarations: true`, `catalog`, `check` includes
  `packages/cli/e2e` at lines `5,39` and `fmt:check`/`lint` at lines `170,181`;
  `deno task check:mcp-export-corpus`/`check:assets-barrel`/`check:publish-assets`/`publish:dry-run`
  at lines `127,128,131,161`), `deno.lock` (`lines 211, 1943, 3099-3104` `rou3@0.7.12` &
  `better-call` -> `rou3@0.9.2`)
- `tools/compat/fresh-ui-preact11/` (outside `--root packages --root plugins`: temporary Preact
  `11.2.0` + Vite `8.4.1` harness during `S3d`, deleted in `S4d`)
- `packages/fresh/`: `deno.json` (`8` `test:browser` suites incl.
  `mcp-two-origin-sandbox_browser.ts` and `form-navigation_browser.ts:14,22-23,280-336`; `check`
  task line `29`), `mod.ts`, **`42` audited Fresh/Vite/manifest importers/fixtures/runners** (`1`
  `deno.json` + **`17`** `src/**` [`12` source + `5` tests, excluding
  `src/runtime/desktop/bind-desktop-rpc-window_test.ts:182`] + **`18`** fixture files across **`9`**
  dirs [excluding `fixtures/query-hydration-age-browser/app.tsx:8`]
  - **`5`** hardcoded Vite 7/`_fresh`/`.vite` test runners [`query-hydration-age_browser.ts:27`,
    `db-collection_browser.ts:41`, `fresh-ui-modal_browser.ts:83`, `route-purity_browser.ts:44`,
    `defer-island-client-bundle_test.ts:37`] + `package-manifest_test.ts:18-24`), plus
    `src/application/route/manifest.ts:20` (`IGNORED_DIRECTORIES`),
    `src/application/builders/define-page/navigation/link.tsx:1,48` (`HTMLAttributes` Preact 11
    migration in `S4a`), `src/runtime/server/stream.ts` (safe cancel fix in `S4a`), `src/internal/`,
    `src/runtime/server/{mod,define-fresh-app,query-cache-invalidation,fresh-app-telemetry,stream,stream-error-boundary}.ts(x)`,
    `src/application/builders/{mod,define-partial}.tsx`,
    `src/application/builders/define-page/{mod,types,catalog,internal,page-compat,page-compat/*,builder/{mod,state},runtime/render,navigation/mod,tests/surface.test.ts}`,
    `src/application/defer/{DeferIsland,DeferPage}.tsx`,
    `src/application/form/{mod,_internal/{types,page-types,prop-types,descriptor-types},field-descriptors/{descriptor,aria-data},runtime/types,components/{form-region,enhancement},control-props-element-assignability_test}.ts(x)`,
    `src/application/route/{mod,types}.ts`, `src/application/vite/vite.ts`,
    `src/runtime/navigation/{mod,coordinator,coordinator_test,keyed-partial}.ts(x)`,
    `tests/{runtime-catalog-dependencies.ts,package-manifest_test.ts,form-navigation_browser.ts,mcp-two-origin-sandbox_browser.ts,db-collection_browser.ts,fresh-ui-modal_browser.ts,query-hydration-age_browser.ts,route-purity_browser.ts,defer-island-client-bundle_test.ts,stream-eventsource-terminal_browser.ts,_fixtures/{vite-runtime,browser-runtime}.ts,fixtures/builders/*,fixtures/{form,defer-client,defer-island-client,partial,query-hydration-age,route-binding,route-purity,db-collection}*/*}`
- `packages/fresh-ui/`: `deno.json` (`32,61,64` `--lock=deno.lock --frozen`, `exports` includes
  `./a2ui`, `./mcp-apps`), `deno.lock`, `registry.ts`, `registry.generated.ts`,
  `src/registry/assets/registry.generated.ts`, **`91` Preact 11-migrated files** (`19` core `src/` +
  `4` `src/{a2ui,mcp-apps}` + `65` `registry/components/ui/` [incl. `flow-diagram.tsx`,
  `tool-approval-card.tsx`, `sidebar-shell.tsx:83-87`, `desktop-update-prompt.tsx:46,89`,
  `hover-card.tsx:48,53`, `select.tsx:54`] + `2` `registry/islands/{SidebarToggle,Toast}.tsx` + `1`
  fixture `tests/_fixtures/minimal-dom.ts:20-69`),
  `tests/{a2ui_surface_renderer_test,mcp_apps_frame_and_policy_test}.tsx`,
  `tests/registry/{markdown-renderer.test.ts:74,256,gaps-install.test.ts:43,secret-kv-chips-lock.test.ts:18}`,
  `tests/contracts/utility-prose.ts:50`, `registry.json` (`3847,3926,5554,5586,5617,5649`)
- `packages/cli/`: `deno.json`, `src/kernel/constants/jsr-specifiers.ts:8`,
  `src/kernel/constants/scaffold/{scaffold-app-catalog,scaffold-app-catalog_test,scaffold-packages,scaffold-workspace-packages}.ts`,
  `src/kernel/domain/dependency-closures/{netscript-web-runtime-closure,netscript-web-runtime-closure_test}.ts`,
  `src/kernel/templates/workspace/{deno-json,dependency-closure-verifier,dependency-closure-verifier_test}.ts`,
  `src/kernel/templates/app/{generators-config_test.ts:112,165-188,427-432,route-templates_test.ts:355,production-theme_test.ts:23-41}`,
  `src/kernel/adapters/templates/app/{generate-app-deno-json,generate-vite-config,generate-app-tsconfig}.ts`,
  `src/kernel/adapters/scaffold/{import-resolver.ts:113,fresh-adapter.ts,tests/fresh-adapter_test.ts}`,
  `src/kernel/application/scaffold/writers/write-init.ts`,
  `src/kernel/application/ui/registry-deno-json{,_test}.ts`,
  `src/kernel/application/resource-slice/render-resource-slice_test.ts:384-385,441-475`,
  `src/kernel/adapters/plugin/workspace-mutator{,_test}.ts`,
  `src/kernel/assets/{embedded.generated.ts,agent-docs.generated.ts,publish-assets.generated.ts}`,
  `src/kernel/assets/app/{main.ts.template,vite.config.ts.template,client.ts.template,utils.ts.template,routes/(_shared)/health.ts.template,routes/_layout.tsx.template,routes/health.tsx.template,routes/examples/crud.tsx.template}`,
  `src/kernel/assets/showcase/ai/app/{page,NorthwindChat}.tsx.template`,
  `src/kernel/templates/aspire/helpers/register/generate-register-apps.ts:233`,
  `src/kernel/adapters/config/deploy-config/deploy-config-resolvers.ts:252,278`,
  `src/kernel/adapters/deno-deploy/{deno-deploy-preflight.ts:10,deno-deploy-cli.ts}`,
  `src/kernel/adapters/deploy/compile/{compile-targets,compile-bundler,compile-runner,compile_test}.ts`,
  `src/maintainer/adapters/{local-import-resolver.ts:48,packages-copier.ts:63,packages-copier_test.ts:5-34,plugin-file-collector.ts:40}`,
  `src/public/adapters/{jsr-import-resolver.ts:82,jsr-import-resolver_test.ts}`,
  `src/public/features/deploy/{deploy-group.ts:41,build/build-windows-prebuild.ts}`,
  `src/public/features/ui/migrate/migrate-ui-variants-use-case.ts`,
  `tests/showcase-ai/fixture.ts:159`, `e2e/src/adapters/showcase/packed-build.ts:19`,
  `e2e/src/application/gates/scaffold/{runtime-gates.ts,probe-generated-guarded-service.ts:147,generated-guarded-service_test.ts:64,111,142,generated-quality-probes.ts:148,182}`,
  `e2e/tests/application/gates/scaffold/{generated-browser-auth-policy_test.ts:51,68,generated-browser-fixture.ts:3,101-108,generated-client-cache_test.ts:190,216}`
- `packages/service/`: `deno.json:29`, `src/types.ts:98`,
  `src/builder/{service-builder-impl,service-rpc}.ts`, `src/primitives/rpc-path.ts`,
  `src/middleware/service-cors.ts:29`, `tests/auth/contract-procedure-index-conformance_test.ts:63`
- `packages/sdk/`: `deno.json:6`, `src/client/service-client.ts:181`,
  `src/in-process/registry.ts:150`, `src/discovery/service-url.ts:135`
- `plugins/{ai,streams}/`: `ai/src/adapter/{plugin.ts:41,resources/resources.test.ts:90}`,
  `streams/src/adapter/resources/{consumer/consumer.stub.ts,resources.test.ts:193-194}`
  (`S4c-1`/`S4c-2`)
- `tools/docs-site/fresh-ui/generate.ts:105-107`,
  `tools/fresh-ui-browser/{gap.deno.json:13,render-variant-cases.mjs:1,variant-parity.imports.json:3-8}`
  (`S4c-3`)
- `docs/site/`: `web-layer/{builders,partials,route,form}.md`, `reference/fresh/index.md`,
  `reference/fresh-runtime/index.md` (`S4d`), `_data/xref.ts` (`S4d`)
- `.llm/assets/agent-docs/provenance.json`,
  `.llm/tools/fitness/{check-doctrine-docs,check-doctrine}_test.ts` (`38 -> 39`),
  `.llm/tools/quality/check-root-coverage_test.ts` (`39 -> 40` / `37 -> 38`),
  `.llm/tools/docs/{check-exports-drift.ts,snippet-workspace.ts,snippet-compiler.ts,jsdoc-example-compiler.ts,jsdoc-example-compiler_test.ts,snippet-compiler_test.ts}`,
  `packages/mcp/src/infrastructure/docs/agent-docs-prose.generated.ts`
- `packages/mcp/`: `src/publish-assets.generated.ts`,
  `src/infrastructure/export-surfaces/export-surface-corpus.generated.ts`,
  `tests/{embedded-export-surface-corpus_test,export-surface-flows_test,fixtures/export-surfaces/corpus.fixture}.ts`

### Upstream Kernel, Benchmark & Issue Audit

- Spike Lane 5: `extended/spikes/fresh3-vite8-nitro/REPORT.md`,
  `extended/spikes/with-bench-lock.sh:3`, `results/spikes/fresh3-vite8-nitro/summary.json`,
  `extended/subsystems/shared/harness-lib.ts:661`, `nitro/dist/_presets.mjs:1081`, `@frsh/fresh`,
  `devalue`, Preact `setProperty` MIT notices, `preact@10.29.8` & `11.2.0`
- GitHub issues audited: `#823`, `#830`, `#892`, `#327`, `#2444`, `#2623`, `#2624`, `#2625`,
  `#2647`, `#2674` (RFC `0013`)
