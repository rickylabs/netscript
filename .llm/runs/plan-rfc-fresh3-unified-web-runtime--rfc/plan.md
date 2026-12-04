# Plan — NetScript-Owned Fresh 3 Runtime (`Vite 8` + `Nitro v3` + `Preact 11`) & Unified Web Runtime (`#823`)

- **RFC:** `rfcs/0000-fresh3-unified-web-runtime.md` (status: `Draft`, Round-10 revision after
  `antigravity` / `gemini-4-hydrogen` `xhigh` Round-9 `CHANGES_REQUESTED`)
- **Rebased `HEAD` (`origin/main`):** `65652e201`
  (`feat(cli,fresh-ui,docs): add A2UI/MCP-Apps CLI scaffolding, Registry v2 items, catalog codegen, and docs (RFC 0014 S7) (#2777)`)
- **Umbrella Boundary (`F2`, `#2444`):** Standalone **`epic:web-runtime`** umbrella in milestone
  **`Fresh 3 & Unified Web Runtime`** (`packages/fresh-runtime`, Vite 8 + Preact 11 migration, Nitro
  v3 `.output/`, `#823` single-runtime spec; `#892` retains cloud deploy adapters; `#830` retains
  desktop packaging; `#327`/`#823` retain `#451/#453/#454/#455`; `[web-runtime S2]` implements
  kernel fixes `Refs #2623 #2624 #2625 #2647`; **`[web-runtime S4d]`** switches
  `coordinator.ts:148`, lands docs, and closes `#2623/#2624/#2625/#2647`; `#2444` closes on
  `[web-runtime S6b]`).

## Locked Architectural Decisions

1. **Housing Boundary, Entrypoints (`S1a` `createDefine`), Notices & Failing Doctrine Gates:**
   Sibling Archetype-3 `packages/fresh-runtime` with thin subpaths unified strictly under
   **`src/entrypoints/*.ts`** (`packages/fresh-runtime/src/entrypoints/vite.ts`) and `createDefine`
   exported from root `packages/fresh-runtime/mod.ts` in `S1a` (`<= 15` exports); strict
   `<= 500`/`300` LOC & `<= 12` children/depth `<= 4` (`doctrine-shape_test.ts`);
   `isolatedDeclarations: true` zero slow-types allowlist; `0` `deno doc --lint` pre-merge;
   `root-surface-freeze_test.ts`; verbatim 3-notice contents inside JSR tarball + `.output/`.
2. **Root-Check-Isolated `S3d` Preact 11 Harness, Pre-Cutover `S4c-1` & Atomic `S4c-2`/`S4c-3` (Zero
   Bare-Specifier Import-Map Aliases):**
   - `S3d` puts its `5` isolated Vite `8.4.1` + Preact `11.2.0` files OUTSIDE `packages/` under
     **`tools/compat/fresh-ui-preact11/`** so neither `packages/fresh-ui/deno.json`'s `--frozen`
     Preact 10 checks NOR root `deno.json:39,170,181`'s `--root packages --root plugins` scans break
     before `S4c-2` (and `S4d` deletes `tools/compat/fresh-ui-preact11/`).
   - `S4c-1` (`28` files; Vite 7 / Preact 10 untouched) wires `@netscript/fresh-runtime` (`./`,
     `./runtime`, `./vite`) into CLI JSR specifiers/closures/resolvers/copiers (adding `.output`
     ignores across `packages-copier.ts:63`, `plugin-file-collector.ts:40`, `packed-build.ts:19`),
     updates `generate-app-deno-json.ts:49-116` (`resolveNetScriptImports`) +
     `generators-config_test.ts`, and switches `showcase/ai/app/page.tsx.template`,
     `showcase-ai/fixture.ts:159`, `probe-generated-guarded-service.ts:147`
     (`@netscript/fresh-runtime`
     - conditional `appConfig.imports.fresh`), `generated-guarded-service_test.ts:64,111,142`,
       `generated-browser-auth-policy_test.ts:51,68`, and
       `plugins/streams/src/adapter/resources/{consumer/consumer.stub.ts,resources.test.ts}` (`:113`
       / `:121` / `:192`) + regenerated `embedded.generated.ts` directly to
       `@netscript/fresh-runtime` (keeping `deno task check:emitted-samples` green) — eliminating
       bare-specifier `'fresh'` aliases before Vite 8 cutover.
   - `S4c-2` (`29` files) atomically switches root catalog (`vite: "8.4.1"`, `preact: "^11.2.0"`),
     root `deno.lock`, `fresh`, `fresh-ui/deno.{json,lock}`, `packages/fresh-ui/registry.json` +
     `registry.generated.ts`, `markdown-renderer.test.ts:74,256` (`preact@^11.2.0` +
     `.output/server/index.mjs`), `fresh-compat.ts`, `vite.ts` (without `S5`'s `unifiedRuntime`),
     `tests/_fixtures/{vite,browser}-runtime.ts`, `package-manifest_test.ts:18-24` (`"catalog:"` +
     `deno pack` + clean-`DENO_DIR` SSR), `scaffold-app-catalog{,_test}.ts` (drops `FRESH_CORE`,
     `SCAFFOLD_APP_IMPORTS.fresh`, `SCAFFOLD_APP_IMPORTS['@fresh/plugin-vite']`; keeps ONLY unused
     `FRESH_PLUGIN_VITE` string constant until `S4c-3`), `generate-app-deno-json.ts:139-153`
     (`**/.output/*`), `generators-config_test.ts:112,165-188,427-432`,
     `route-templates_test.ts:355`, `production-theme_test.ts:23-41` (`createNetScriptVitePlugin`),
     core CLI Vite 8 templates (preserving `DESIGN_ROUTE_GROUP_PATTERN` `ignore` rule +
     `islandSpecifiers` on `createNetScriptVitePlugin`), `embedded.generated.ts`,
     `generated-browser-fixture.ts:3,101-108`, `generated-quality-probes.ts:148,182`,
     `generated-client-cache_test.ts:15,103,147-164,190-217`,
     `plugins/streams/src/adapter/resources/resources.test.ts:193-194` (`preact@^11.2.0`),
     `.llm/tools/fitness/check-scaffold-provider-boundary.ts:4` (`vite@8.4.1`), and
     `export-surface-corpus.generated.ts`.
   - `S4c-3` (`20` files) switches `packages/fresh-runtime/deno.json` to `"catalog:"`, retires
     `FRESH_PLUGIN_VITE` and the legacy `@fresh/init` adapter across
     `scaffold-app-catalog{,_test}.ts`, `fresh-adapter{,_test}.ts`, and `write-init.ts`, drops
     legacy `appConfig.imports.fresh` fallback in `probe-generated-guarded-service.ts:147`, and
     updates remaining Preact 10 pins (`registry-deno-json{,_test}.ts`, `plugins/ai`,
     `packages/fresh-ui/tests/{contracts/utility-prose,registry/gaps-install.test,registry/secret-kv-chips-lock.test}.ts`,
     `render-resource-slice_test.ts:384-385,441-475`, `tools/docs-site/fresh-ui/generate.ts`,
     `tools/fresh-ui-browser/*`, and drops temporary `vite`/`preact*` entries from
     `SCOPED_MEMBER_IMPORTS` in `.llm/tools/docs/snippet-workspace.ts`).
   - `S4d` (`22` files) switches public `coordinator.ts:148` + `coordinator_test.ts`, updates docs
     - adds `docs/site/reference/fresh-runtime/index.md` / `xref.ts` / `check-exports-drift.ts` (+
       `4` regenerated doc/provenance carriers), verifies
       `form-navigation_browser.ts:14,22-23,280-336` +
       `generated-app-{local,jsr}-resolver_browser.ts` (local HTTP JSR proxy serving `deno pack`
       tarballs) registered in `packages/fresh/deno.json:27`, drops `test:preact11`, and deletes
       `tools/compat/fresh-ui-preact11/`.
3. **Kernel Repairs (`S2`, `S4d`):** Single-pass `DefaultApp` `children` + `_app` `Component`,
   `AsyncLocalStorage<ServerRenderContext>`, `<Head>` delta reconciliation, fixed `stream.ts`,
   `srvx/deno` `--unstable-no-legacy-abort`, `preact.hydrate()`, `#2623`, `#2624`, `#2625`, `#2647`.
4. **Unified `#823`, Consolidated `S6a` (`18` files, Fixed `deno-deploy-cli.ts` Path) & `S6b`:**
   `S5` (`11` files) ships `createNitroServiceHandler` (`handle.app.fetch(req)`),
   `defineFreshApp({ unifiedServices })`, `/api/rpc/v1/<routerName>/**`
   (`v1.<routerName>`/`rpcPath`), and `/api/<serviceName>/**`. `S6a` (`18` files, using verified
   path `packages/cli/src/kernel/adapters/deno-deploy/deno-deploy-cli.ts`) wires `unifiedRuntime`,
   `health.ts.template`, `service-url.ts:135`, `service-cors.ts:29`,
   `deploy-config-resolvers.ts:252,278`, `deno-deploy-preflight.ts:10`, `compile-*`
   (`compile-targets.ts:149,155`), `build-windows-prebuild.ts`, `embedded.generated.ts`, and `3`
   out-of-tree standalone/binary E2E suites.
5. **Sharded `S3` (`91` Preact 11-migrated files: `87` `JSX.*` + `4` non-`JSX.*`), `S4` (`42`
   Audited Importers/Fixtures/Runners + `route/manifest.ts:20` + `link.tsx` + `stream.ts` + Form
   `ControlProps`) & Split `S8a` (`29`) + `S8b` (`<= 14`):** Every commit slice across `S1a`–`S8b`
   is strictly **`<= 29` files (`< 30`)**.

## Close-Gated Implementation Slices (`[web-runtime S1a]`–`[web-runtime S8b]`)

- **`[web-runtime S1a]` (`25` exact files; Deps: None):** Package bootstrap (`"version": "0.0.10"`,
  `"license": "Apache-2.0"`, no redundant `LICENSE`), `createDefine` on `mod.ts`, notices
  (`THIRD_PARTY_NOTICES.md`), root `deno.json` 5 `"catalog"` entries ONLY (`"workspace"` already has
  `"packages/*"`), root `deno.lock` + `packages/fresh-ui/deno.lock`, `doctrine-shape_test.ts`,
  `root-surface-freeze_test.ts`, doctrine `38 -> 39` sync (`06-archetypes.md`,
  `10-codebase-verdict-and-handoff.md`), W3C `scopes` support across
  `.llm/tools/docs/{snippet-workspace,snippet-compiler,jsdoc-example-compiler}.ts`, all `5`
  workspace-count test suites (`check-doctrine-docs_test.ts`, `check-doctrine_test.ts`,
  `check-root-coverage_test.ts`, `jsdoc-example-compiler_test.ts`, `snippet-compiler_test.ts` with
  `catalogCount: 42 -> 47`), `agent-docs.generated.ts`, and `export-surface-corpus.generated.ts`
  (gated on `docs:jsdoc-examples`, `docs:snippets`, `docs:readme-fences`, `check:mcp-export-corpus`,
  `deps:check`).
- **`[web-runtime S1b]` (`15` exact files; Deps: `S1a`):** Core server kernel (`src/server/*` `8`),
  `src/runtime/mod.ts`, `mod.ts`, `check-upstream-delta.ts`, `router-specificity_test.ts`,
  `doctrine-shape_test.ts`, and regenerated `agent-docs.generated.ts` +
  `export-surface-corpus.generated.ts`.
- **`[web-runtime S1c]` (`22` base files, `<= 25` w/ locks + optional `arch-debt.md`; Deps:
  `S1b`):** Build (`6`), client base (`boot,islands,signals,events`), concrete subpaths (`./vite`,
  `./runtime`, `./signals`, `./events`, `./serializable`, `./nitro`, `./internal/client`,
  `./internal/server` — zero wildcards), `rou3-graph_test.ts`, `agent-docs.generated.ts`, and
  `export-surface-corpus.generated.ts`.
- **`[web-runtime S2]` (`18` files; Deps: `S1c`; `Refs #2623 #2624 #2625 #2647`):** Kernel
  single-pass SSR, hydration, streaming, client `head.ts` & `markers.ts`, `#2623–#2625/#2647`.
- **`[web-runtime S3a]` (`28` incl. `export-surface-corpus.generated.ts` +
  `check:mcp-export-corpus` + preserved `role?: 'dialog' | 'alertdialog'` on
  `DialogContentElementProps`/`SheetContentElementProps`), `S3b` (`27`, incl.
  `desktop-update-prompt.tsx:46,89`, `alert-dialog.tsx:81`, & `button.tsx:26`), `S3c` (`27`, incl.
  `hover-card.tsx:48,53`, `pagination.tsx:92-96`, `input.tsx:11-27` `{ ...props, type }`, &
  `type='password'` on `key-value-editor.tsx:180-181`/`secret-field.tsx:277-278`), `S3d` (`24`,
  incl. `select.tsx:54`, `Toast.tsx:39-41,110`, `tests/_fixtures/minimal-dom.ts:20-69`
  `MinimalNode.remove()`, Deps: `S1c`, `S2`, `tools/compat/fresh-ui-preact11/`):** Rebased `91`
  files (`87` `JSX.*` + `4` non-`JSX.*`: migrating `TS2312` interfaces, 0-arg `useRef()`,
  `<aside role='status'>`, conditional `href`, `MinimalNode.remove()`, and dual
  `10.29.8`/`11.2.0`-compatible spreads + certifying ALL `packages/fresh-ui/{src,registry}` files &
  tests under Preact `11.2.0` in `test:preact11`); member vs root task distinction
  (`deno.json:128,131,161`).
- **`[web-runtime S4a]` (`28`):** `fresh-compat.ts` + `vite.ts` + `route/manifest.ts:20` (`.output`
  ignore) + Preact 10/11 `navigation/link.tsx:1,48` (explicit 15-member `FreshLinkAriaRole` +
  `Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'role'>`) + `form/_internal/prop-types.ts:134-299`
  (remove `type`, `list`, and `role` from `ControlProps`) + `const TOverrides` across
  `form/{_internal/descriptor-types.ts:46-48,field-descriptors/{descriptor.ts:69-71,aria-data.ts:14-17}}`
  - `form/control-props-element-assignability_test.tsx` (incl. 0-arg `<input>`) +
    `runtime/server/stream.ts` cancel fix + `17` `src/**` importers (`12` source incl.
    `server/mod.ts` `createDefine` re-export + `5` tests) + `export-surface-corpus.generated.ts`.
- **`[web-runtime S4b]` (`25`):** `18` fixtures across `9` dirs + `2` `_fixtures` + `5` hardcoded
  runners.
- **`[web-runtime S4c-1]` (`28`; Deps: `S1c`, `S2`):** Pre-cutover CLI `@netscript/fresh-runtime`
  registry, closures, copiers, `.output` ignores (`packages-copier.ts:63`,
  `plugin-file-collector.ts:40`, `packed-build.ts:19`), `generate-app-deno-json.ts:49-116`,
  `generators-config_test.ts`, showcase-AI (`page.tsx.template` +
  `NorthwindChat.tsx.template:52,55`), `probe-generated-guarded-service.ts:147`, `e2e` scaffold
  gates (`@netscript/fresh-runtime`), `plugins/streams` consumer stub/test (`:113`, `:121`, `:192`),
  and `embedded.generated.ts`.
- **`[web-runtime S4c-2]` (`29`; Deps: `S4a`, `S4b`, `S4c-1`, `S3d`; `Refs #2444`):** Atomic catalog
  (`vite: "8.4.1"`, `preact: "^11.2.0"`), locks, `fresh`, `fresh-ui`, `registry.json` +
  `registry.generated.ts`, `markdown-renderer.test.ts:74,256`, `package-manifest_test.ts`,
  `scaffold-app-catalog{,_test}.ts` (zero `'fresh'` import-map aliases),
  `generate-app-deno-json.ts:139-153`, `generators-config_test.ts:112,165-188,427-432`,
  `route-templates_test.ts:355`, `production-theme_test.ts:23-41`, core CLI Vite 8 templates
  (preserving `DESIGN_ROUTE_GROUP_PATTERN` `ignore`), `embedded.generated.ts`,
  `generated-browser-fixture.ts:3,101-108`, `generated-quality-probes.ts:148,182`,
  `generated-client-cache_test.ts:15,103,147-164,190-217`,
  `plugins/streams/.../resources.test.ts:193-194`, `check-scaffold-provider-boundary.ts:4`
  (`vite@8.4.1`), and `export-surface-corpus.generated.ts`.
- **`[web-runtime S4c-3]` (`20`; Deps: `S4c-2`):** Switch `packages/fresh-runtime/deno.json` to
  `"catalog:"`, retire unused `FRESH_PLUGIN_VITE` and legacy `@fresh/init` adapter
  (`scaffold-app-catalog{,_test}.ts`, `fresh-adapter{,_test}.ts`, `write-init.ts`), drop
  `appConfig.imports.fresh` fallback in `probe-generated-guarded-service.ts:147`, update
  `registry-deno-json{,_test}.ts`, `plugins/ai` (`preact@^11.2.0`),
  `packages/fresh-ui/tests/{contracts/utility-prose,registry/gaps-install.test,registry/secret-kv-chips-lock.test}.ts`,
  `render-resource-slice_test.ts:384-385,441-475` (`InlineNotice` `HTMLAttributes<HTMLDivElement>` +
  `role?: 'status' | 'alert'`), `tools/docs-site/fresh-ui/generate.ts`, and
  `tools/fresh-ui-browser/*`, `.llm/tools/docs/snippet-workspace.ts`.
- **`[web-runtime S4d]` (`22`; Deps: `S4c-3`; `Closes #2623`, `Closes #2624`, `Closes #2625`,
  `Closes #2647`):** `coordinator.ts:148`, `coordinator_test.ts`, docs (`form.md:215,226-232,270`
  aligned to 0-arg `controlProps()`) + `docs/site/reference/fresh-runtime/index.md` / `xref.ts` /
  `check-exports-drift.ts` (+ `4` regenerated doc/provenance carriers + `docs:exports-drift` &
  `publish:readiness` gates), `form-navigation_browser.ts`,
  `generated-app-{local,jsr}-resolver_browser.ts` (`packages/fresh/deno.json:27`), drop
  `test:preact11`, delete `5` files under `tools/compat/fresh-ui-preact11/`.
- **`[web-runtime S5]` (`11`; Deps: `S2`, `S4c-2`):** `server/mod.ts` (`createNitroServiceHandler`),
  `defineFreshApp({ unifiedServices })`, `unifiedRuntime`, invariance fixture/test, and
  `export-surface-corpus.generated.ts`.
- **`[web-runtime S6a]` (`18`; Deps: `S4d`, `S5`; `Refs #2444`):** Standalone `.output/`, health,
  `service-url.ts:135`, `service-cors.ts:29`, `deploy-config-resolvers.ts:252,278`,
  `deno-deploy-preflight.ts:10`, `packages/cli/src/kernel/adapters/deno-deploy/deno-deploy-cli.ts`,
  `compile-*` (`compile-targets.ts:149,155`), `build-windows-prebuild.ts`, `embedded.generated.ts`,
  `3` standalone/binary E2E suites.
- **`[web-runtime S6b]` (`14`; Deps: `S6a`; `Closes #2444`):** `ui:migrate preact11` & `fresh3`
  codemods + fixture.
- **`[web-runtime S7]` (`8`; Deps: `S5`, `S6a`):** Standalone
  `tools/bench/fresh3-s1-regression.ts --preset deno-server --port 18080`,
  `NETSCRIPT_FRESH_SSR_PASSES`, `vite-rfc0010-plugin_browser.ts`.
- **`[web-runtime S8a]` (`29`; Deps: `S7`; `F1`, `B7`):** Canonical promotions on
  `@netscript/fresh/builders` & `./route`, `@deprecated{removal: 0.2}` across `page-compat.ts` + all
  `7` enumerated `page-compat/*.ts` modules + `form/_internal/page-types.ts` (propagating via
  `form/mod.ts:92-94`), `9` builder/browser fixtures, `surface.test.ts`, dual type fixtures wired
  into `packages/fresh/deno.json:29`, and `export-surface-corpus.generated.ts`
  (`check:mcp-export-corpus`).
- **`[web-runtime S8b]` (`<= 14`; Deps: `S8a`; `F1`, `B7`):** Docs (`partials.md:92,130`,
  `builders.md`, `form.md`, `reference/fresh/index.md`), `docs-examples_test.ts`, MCP corpus tests,
  `.llm/harness/debt/arch-debt.md` (`0.2.0`), doc/provenance carriers & all 4 `check:*` checks.
