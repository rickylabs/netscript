# Research — RFC: NetScript-Owned Fresh 3 Runtime (`Vite 8` + `Nitro v3` + `Preact 11`) & Unified Web Runtime (`#823`)

- **Rebased `HEAD` / `origin/main`:** `65652e201` (NetScript `0.0.10`, RFC `0014` S3–S7 landed)
- **Benchmark Evidence:** Spike Lane 5 (`fresh3-vite8-nitro` inside `framework-bench-dind`,
  `--cpus=1.0`, Chromium 156 `5` cold + `5` warm runs; container memory sampled via
  `docker stats --no-stream {{.MemUsage}}` in `harness-lib.ts:661`, `appPeakMemMiB` in
  `summary.json:75`, **not** single-process RSS)
- **AP-26 Hygiene:** Framework-generic paths and `acme` synthetic placeholders only.

## 1. Inspected Upstream `@frsh/fresh@3.0.0-alpha.202610031718` Inventory & Defects

`@frsh/fresh@3.0.0-alpha.202610031718` compiles to **6,401 LOC** across `dist/` with **three
distinct MIT license/attribution sources**:

1. Kernel (`5,640` LOC across `build/` `1,627`, `client/` `2,026`, `server/` `1,732`, `runtime/`
   `223`, `entrypoints/` `32`): MIT `Copyright (c) 2026 the Fresh authors`.
2. Vendored `devalue` serializer (`dist/vendor/` `761` LOC): `dist/vendor/devalue/LICENSE` MIT
   `Copyright (c) 2018-19`.
3. DOM property setter port (`setProperty` / `IS_NON_DIMENSIONAL` in `dist/client/islands.js:355`):
   MIT `Copyright (c) 2015-present Jason Miller` / Preact contributors.

### Verified Upstream Alpha & Workspace Compatibility Findings

1. **Double `renderToString()`, Module Globals, Shell & `<Head>` Mismatch
   (`dist/server/render.js:206-270`):** `DefaultApp` expects `props.children` (`_app.tsx` expects
   `Component`); module globals `currentRender` / `currentConfig` fail concurrent async Suspense
   (`AsyncLocalStorage<ServerRenderContext>` required); page-owned `<Head>` metadata
   (`define-page/runtime/render.tsx:71`) requires buffered pre-flush `<head>` injection + post-flush
   `<template data-fresh-head>` reconciliation; `stream.ts:106,117` uses `renderStream.cancel()`;
   `stream-eventsource-terminal_browser.ts:39` uses raw `Deno.serve` instead of `srvx/deno`.
2. **`render()` instead of `hydrate()` (`dist/client/islands.js:33,69,78,237`):** Preact 11 passes
   `parentDom.firstChild` into diff on ordinary `render()` too, and Fresh's document-wide scan
   expects island markers to unwrap. A negative control failing under `render()` plus pre-boot input
   value/focus survival and single post-unwrap click invocation are required.
3. **`rou3` Graph, Subpath Pathing & Lockfile Inspection (`deno.lock:211,1943,3099-3104`):**
   - `packages/service/deno.json:29` -> `npm:rou3@^0.7.12` (resolved `0.7.12`),
   - `better-call@1.4.6` (`deno.lock:3104`) -> transitively resolves `rou3@0.9.2`,
   - `@frsh/fresh@3.0.0-alpha.202610031718` -> `^0.11.0`,
   - `nitro@3.0.261103-rc` -> **`^1.0.0`** (canonical preset id `deno-server`, alias `deno`, at
     `nitro/dist/_presets.mjs:1081`).
   - Entrypoint path unified strictly on `packages/fresh-runtime/src/entrypoints/vite.ts` (matching
     `docs/architecture/doctrine/05-folder-structure.md:16`), and `rou3-graph_test.ts` inspects
     `deno info --json` across `packages/service/mod.ts`, `packages/fresh-runtime/mod.ts`, and
     `packages/fresh-runtime/src/entrypoints/vite.ts`. `packages/fresh-runtime/mod.ts` exports
     `createDefine` in `S1a`, and `packages/fresh/src/runtime/server/mod.ts` re-exports it in `S4a`.
4. **Doctrine Checker, Surface Diff, F-7 & Catalog Scanner Semantics:**
   - `.llm/tools/fitness/check-doctrine.ts:373-408` emits `WARN` (not error) for file LOC (`500`
     general, `300` in `/domain/`, `*types.ts`, `*schemas.ts`) and F-16 cardinality (`12`), and
     `.llm/tools/release/surface-diff.ts:252-257` only fails on `undeclaredMajors` (allowing
     additions). Failing tests (`doctrine-shape_test.ts` & `root-surface-freeze_test.ts`) enforce
     these strictly.
   - `docs/architecture/doctrine/09-anti-patterns-and-fitness-functions.md:262` (`F-7`) measures
     JSR's external stable documentation score (`100` post-canary/publish), distinct from local
     pre-merge `deno doc --lint` (`0` diagnostics).
   - `.llm/tools/deps/scan-npm-catalog-compliance.ts --fail-on-violation` exits `1` with **149–154**
     pre-existing repo findings (including `packages/service/deno.json:29`'s retained `rou3` pin!).
     Catalog gating must filter `--json` to adopted packages in touched manifests (`fresh-runtime`,
     `fresh`, `fresh-ui`).
   - `packages/fresh/tests/package-manifest_test.ts:18-24` currently asserts
     `manifest.imports[dep].startsWith('npm:') === true` for all 5 `runtimeCatalogDependencies`
     (`@preact/signals`, `@tanstack/preact-query`, `@tanstack/query-core`, `@tanstack/react-db`,
     `vite`), which `S4c-2` reconciles for `"catalog:"` + `deno pack` / dry-run resolved manifest
     verification + clean-`DENO_DIR` Vite 8 SSR probe.
5. **Shipped SDK, Service, Discovery, CLI/Deploy/E2E & Navigation Seams (`65652e201`):**
   - `packages/sdk/deno.json:6` has **no** `@netscript/sdk/http` export (`createHttpClientLink` is
     internal to `packages/sdk/src/client/`); public callers pass
     `transport: createInProcessTransport()` or `{ kind: 'http' }` plus `resolveServiceUrl`
     (`getServiceUrl` from `@netscript/sdk/discovery`), and
     `createServiceClient({ serviceName, routerName })` builds `/api/rpc/v1/<routerName>`
     (`service-client.ts:162-181`, `rpc-path.ts:24`). `StartedService`
     (`packages/service/src/types.ts:98`) exposes `{ app, name, stop }`; mounts call
     `handle.app.fetch(req)` and align router nesting (`v1.<routerName>` / `rpcPath`). Workspace
     `0.0.10` pins oRPC v1 (`rfcs/0012:375`; oRPC v2 depends on RFC `0013` / `#2674`).
   - `health.ts.template:52,123` uses `findWorkspaceRoot(Deno.cwd())` AND `getServiceUrl(name)`
     whose server branch (`packages/sdk/src/discovery/service-url.ts:135`) uses `Deno.env` only
     (`service-cors.ts:29` and `main.ts.template:17` also read `Deno.env` directly), failing on
     standalone Node 24 `.output/`.
   - Root `deno.json:5,39` includes `"packages/cli/e2e"` in the workspace `check` graph, Deno
     rejects bare specifiers on the RHS of import maps (`"fresh": "@netscript/fresh-runtime"` in
     `generated-guarded-service_test.ts:111` or `generate-app-deno-json.ts:152`), and
     `packages/fresh-ui/tests/registry/markdown-renderer.test.ts:256` invokes
     `netscript-dev.ts init` -> `deno task build` (`line 249`) and stats `_fresh/server.js`.
     Therefore `S4c` eliminates bare-specifier `'fresh'` import-map aliases completely:
     - **`S4c-1` (`28` files; Vite 7 / Preact 10 untouched)** adds `@netscript/fresh-runtime` (`./`,
       `./runtime`, `./vite`) across CLI `jsr-specifiers.ts:8`, `scaffold-packages.ts:60`,
       `scaffold-workspace-packages.ts`, `netscript-web-runtime-closure{,_test}.ts`,
       `dependency-closure-verifier{,_test}.ts`, `import-resolver.ts:113`,
       `local-import-resolver.ts:48`, `packages-copier.ts:63` (`".output"` ignore),
       `packages-copier_test.ts:5-34`, `plugin-file-collector.ts:40` (`'.output'` ignore),
       `jsr-import-resolver{,_test}.ts:82`, `workspace-mutator{,_test}.ts`,
       `generate-app-deno-json.ts:49-116` (`resolveNetScriptImports`), `generators-config_test.ts`,
       `packed-build.ts:19` (`'.output'` ignore), `showcase/ai/app/page.tsx.template`
       (`@netscript/fresh-runtime/runtime`), regenerated `embedded.generated.ts`,
       `showcase-ai/fixture.ts:159` (`@netscript/fresh-runtime`),
       `probe-generated-guarded-service.ts:147` (`@netscript/fresh-runtime` + conditional
       `appConfig.imports.fresh`), `generated-guarded-service_test.ts:64,111,142`,
       `generated-browser-auth-policy_test.ts:51,68`, and
       `plugins/streams/src/adapter/resources/{consumer/consumer.stub.ts,resources.test.ts}` (`:113`
       / `:121` / `:192` -> `@netscript/fresh-runtime` keeping `check:emitted-samples` green).
     - **`S4c-2` (`29` files)** atomically flips root `catalog` (`vite: "8.4.1"`,
       `preact: "^11.2.0"`), root `deno.lock`, `fresh`, `fresh-ui/deno.{json,lock}`,
       `packages/fresh-ui/registry.json` (`3847,3926,5554,5586,5617,5649`) + regenerated
       `src/registry/assets/registry.generated.ts`, `markdown-renderer.test.ts:74,256`
       (`preact@^11.2.0` + `.output/server/index.mjs`), `fresh-compat.ts`, `vite.ts` (without `S5`'s
       `unifiedRuntime`), `tests/_fixtures/{vite,browser}-runtime.ts`,
       `package-manifest_test.ts:18-24`, `scaffold-app-catalog{,_test}.ts` (drops `FRESH_CORE`,
       `SCAFFOLD_APP_IMPORTS.fresh`, `SCAFFOLD_APP_IMPORTS['@fresh/plugin-vite']`; keeps ONLY unused
       `FRESH_PLUGIN_VITE` until `S4c-3`), `generate-app-deno-json.ts:139-153` (`start`, drops
       `update`/`'fresh'` lint tag, sets `exclude: ['**/.output/*']`),
       `generators-config_test.ts:112,165-188,427-432`, `route-templates_test.ts:355`,
       `production-theme_test.ts:23-41` (`createNetScriptVitePlugin`), core CLI templates
       (`vite.config.ts.template` preserving `DESIGN_ROUTE_GROUP_PATTERN` `ignore` &
       `islandSpecifiers` on `createNetScriptVitePlugin`, `utils.ts.template`,
       `_layout.tsx.template`), regenerated `embedded.generated.ts`,
       `generated-browser-fixture.ts:3,101-108`, `generated-quality-probes.ts:148,182`,
       `generated-client-cache_test.ts:15,103,147-164,190-217`,
       `plugins/streams/src/adapter/resources/resources.test.ts:193-194` (`preact@^11.2.0`),
       `.llm/tools/fitness/check-scaffold-provider-boundary.ts:4` (`vite@8.4.1`), and
       `export-surface-corpus.generated.ts`.
     - **`S4c-3` (`20` files)** switches `packages/fresh-runtime/deno.json` temporary
       `vite`/`preact` `npm:` pins to `"catalog:"`, retires `FRESH_PLUGIN_VITE` and the legacy
       `@fresh/init` adapter across `scaffold-app-catalog{,_test}.ts`, `fresh-adapter{,_test}.ts`,
       and `write-init.ts`, drops legacy `appConfig.imports.fresh` fallback in
       `probe-generated-guarded-service.ts:147`, and updates remaining Preact 10 references
       (`registry-deno-json.ts:7`, `registry-deno-json_test.ts:98`,
       `plugins/ai/src/adapter/{plugin.ts:41,resources/resources.test.ts:90}`,
       `packages/fresh-ui/tests/{contracts/utility-prose.ts:50,registry/gaps-install.test.ts:43,registry/secret-kv-chips-lock.test.ts:18}`,
       `render-resource-slice_test.ts:384-385,441-475`,
       `tools/docs-site/fresh-ui/generate.ts:105-107`, and
       `tools/fresh-ui-browser/{gap.deno.json:13,render-variant-cases.mjs:1,variant-parity.imports.json:3-8}`)
       and removes temporary `vite`/`preact*` entries from `.llm/tools/docs/snippet-workspace.ts`.
   - Public single-binary CLI command **`netscript deploy build`** (`deploy-group.ts:41` ->
     `build-windows-prebuild.ts` -> `compile-targets.ts:149,155`, `compile-bundler.ts:54`,
     `compile-runner.ts:119`) also passes through `deploy-config-resolvers.ts:252,278` and
     `kernel/adapters/deno-deploy/{deno-deploy-preflight.ts:10,deno-deploy-cli.ts}`, which default
     `app.entrypoint` to `'main.ts'` and switch to `.output/server/index.mjs` alongside Aspire,
     health discovery, and 3 standalone/binary E2E suites in unified **`S6a` (`18` files)**.
   - Direct scan at `65652e201` verified **`42`** audited Fresh/Vite importers/fixtures/runners
     under `packages/fresh` (`1` `deno.json` + **`17`** `src/**` [`12` source incl. `server/mod.ts`
     - `5` unit tests; excluding `bind-desktop-rpc-window_test.ts:182` `client.echo('fresh')`] +
       **`18`** fixture files across **`9`** dirs [excluding `query-hydration-age-browser/app.tsx:8`
       `mode: 'old' | 'fresh'`] + **`5`** hardcoded Vite 7/`_fresh`/`.vite` test runners
       [`query-hydration-age_browser.ts:27`, `db-collection_browser.ts:41`,
       `fresh-ui-modal_browser.ts:83`, `route-purity_browser.ts:44`,
       `defer-island-client-bundle_test.ts:37`] + `package-manifest_test.ts`), plus
       `route/manifest.ts:20` (`IGNORED_DIRECTORIES` adds `'.output'`), `navigation/link.tsx:1,48`
       (`Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'role'>` + explicit 15-member
       `FreshLinkAriaRole`), `form/_internal/prop-types.ts:134-299` (`type`, `list`, `role`),
       `form/{_internal/descriptor-types.ts:46-48,field-descriptors/{descriptor.ts:69-71,aria-data.ts:14-17}}`
       (`const TOverrides`), `form/control-props-element-assignability_test.tsx`, and
       `runtime/server/stream.ts` (cancel fix), cleanly sharded into `< 30`-file slices `S4a`
       (`28`), `S4b` (`25`), `S4c-1` (`28`), `S4c-2` (`29`), `S4c-3` (`20`, incl. `InlineNotice`
       `role?: 'status' | 'alert'` on `render-resource-slice_test.ts:468-470`), and `S4d` (`22`,
       incl. `coordinator_test.ts`, `form.md:215,226-232,270`,
       `form-navigation_browser.ts:14,22-23,280-336`, both registered resolver browser suites,
       `docs/site/reference/fresh-runtime/index.md` + `xref.ts` + `check-exports-drift.ts`, `4`
       doc/provenance carriers, & deleting `5` `tools/compat/fresh-ui-preact11/` files).
   - Open issue `#2444` originally conditioned migration on upstream Fresh 3 reaching stability;
     owning `@netscript/fresh-runtime` supersedes that wait premise across `S4c-1`–`S4c-3` and
     `S6a`/`S6b`.

## 2. Spike Lane 5 Empirical Performance Summary (`appPeakMemMiB` = Container Memory)

| Target (`stack-variant`)                               |  Clean Build (`ms`) | SSR RPS (`c=16`, `p50/p99`) | Stream TTFC (`ms`) | Cold Start `p50` (`ms`) | Client JS Raw/Gzip (`KB`, chunks) | Hydration (`ms`) | App Img (`MB`) | Peak Container Mem (`MiB`) | LH Cold/Warm Perf (Cold LCP `ms`) |
| ------------------------------------------------------ | ------------------: | --------------------------: | -----------------: | ----------------------: | --------------------------------: | ---------------: | -------------: | -------------------------: | --------------------------------: |
| `netscript-s1` (Wave F2 Fresh 2 + Vite 7)              |           21,556.97 |      476.51 (`33.74/85.13`) |               5.71 |                  695.96 |             103.38 / 37.08 (`12`) |              740 |         443.10 |                     598.10 |               99 / 100 (`843.65`) |
| `fresh3-deno-s1` (Spike Fresh 3 + Vite 8 + Deno 2.9.8) | 1,005.01 (`21.45×`) |      475.46 (`31.84/89.50`) |               7.12 |                  343.11 |              73.67 / 26.42 (`10`) |              581 |         175.88 |                     188.90 |               99 / 100 (`805.41`) |
| `fresh3-node-s1` (Spike Fresh 3 + Vite 8 + Node 24.20) |   980.06 (`22.00×`) |      472.10 (`29.79/98.48`) |               8.50 |                  330.02 |              73.67 / 26.42 (`10`) |              548 |         231.49 |                     269.10 |               99 / 100 (`804.70`) |
| `nitro-preact-deno-s1` (Spike #823 + Deno 2.9.8)       | 1,136.00 (`18.98×`) |      966.90 (`14.84/44.21`) |               9.56 |                  330.27 |               60.25 / 20.12 (`1`) |              631 |         175.76 |                     132.90 |              100 / 100 (`687.37`) |
| `nitro-preact-node-s1` (Spike #823 + Node 24.20)       |   958.94 (`22.48×`) |      928.83 (`14.21/46.01`) |               3.83 |                  359.51 |               60.25 / 20.12 (`1`) |              550 |         231.38 |                     193.40 |              100 / 100 (`690.31`) |

Spike benchmark command/lock notes: `extended/spikes/with-bench-lock.sh:3` lives in the external
benchmarking repo, while `tools/bench/fresh3-s1-regression.ts` is created in NetScript's repo by
`S7`; standalone runs execute
`deno run --allow-all tools/bench/fresh3-s1-regression.ts --preset
deno-server --port 18080`,
driving `autocannon -c 16 -d 10 --warmup [-c 4 -d 2]` and `NETSCRIPT_FRESH_SSR_PASSES=1` vs `2`
(`--ab-single-pass`).

## 3. Rebased `@netscript/fresh-ui`, Browser Suite & `page-compat` Audit (`65652e201`)

- **`packages/fresh-ui/` (`91` Preact 11-migrated files: `87` `JSX.*` + `4` non-`JSX.*`):** `19`
  core `src/` + `4` RFC `0014` `src/{a2ui,mcp-apps}/` + `65` `registry/components/ui/` (incl.
  `flow-diagram.tsx`, `tool-approval-card.tsx`, `sidebar-shell.tsx`, `select.tsx:54` in `S3d`,
  `desktop-update-prompt.tsx:46,89`, `hover-card.tsx:48,53`, `button.tsx:26`,
  `pagination.tsx:92-96`, preserved `DialogContentElementProps`/`SheetContentElementProps` `role`,
  `{ ...props, type }` on `input.tsx:11-27`, `type='password'` on
  `key-value-editor.tsx:180-181`/`secret-field.tsx:277-278`) + `2`
  `registry/islands/{SidebarToggle,Toast}.tsx` + `1` fixture (`tests/_fixtures/minimal-dom.ts:20-69`
  `MinimalNode.remove()`). Until `S4c-2`, `packages/fresh-ui/deno.json:32,61,64` runs `--frozen`
  checks against Preact `10.29.8`, AND root `deno.json:39,170,181` runs
  `.llm/tools/run-deno-{check,fmt,lint}.ts --root packages` ignoring member `deno.json` `"exclude"`
  fields (`run-deno-check.ts:326-349`, `run-deno-lint.ts:113-120`). Therefore `S3d` isolates Preact
  `11.2.0` + Vite `8.4.1` testing outside `--root packages --root plugins` under
  **`tools/compat/fresh-ui-preact11/`** (`5` files, deleted in `S4d`), invoked by `test:preact11` in
  `packages/fresh-ui/deno.json`. Root `deno.json:128,131,161` owns `check:assets-barrel`,
  `check:publish-assets`, and `publish:dry-run`.
- **RFC `0010` Distinction:** `@netscript/fresh/vite`
  (`packages/fresh/src/application/vite/vite.ts`) is the Vite 8 build hook tested in `S7`
  (`vite-rfc0010-plugin_browser.ts`), distinct from accepted RFC `0010` runtime plugin adapter
  `@netscript/fresh/plugins` (`rfcs/0010:213`, predecessor `#931`).
- **`page-compat.ts:1-49` + 33 Direct Form Re-Exports + `7` `page-compat/*` Modules + Promotions
  (`S8a` `29` + `S8b` `<= 14`):** `page-compat.ts:8-42` directly re-exports 33 form types already
  permanently public at `@netscript/fresh/form` (`form/mod.ts:64-110`); `definePage()` returns
  `PageRootBuilder`, `define-partial.tsx:11-15` imports 5 types from `page-compat/*`, zero
  `DefinePageForm` exists, `catalog.ts:193` defines `DefinePageMethodHandler`, `route/types.ts:283`
  defines `PairedRouteTarget`, `./navigation/mod.ts:24-39` exports internal link/route types to
  promote publicly in `S8a`, all `7` `page-compat/*.ts` files are enumerated in `S8a`,
  `form/_internal/page-types.ts` deprecations propagate via `form/mod.ts:92-94`, and
  `docs/site/web-layer/partials.md:92,130` documents `PageErrorPrimitives`/`PagePartialLinkProps`
  (`S8b` updates docs, MCP corpus/tests, and `arch-debt.md` `0.2.0` schedule).
