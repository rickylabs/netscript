# RFC 0017 S6a · Generated standalone Fresh deployments

Local implementation of [#2811](https://github.com/rickylabs/netscript/issues/2811),
under [#2803](https://github.com/rickylabs/netscript/issues/2803), part of
[#2444](https://github.com/rickylabs/netscript/issues/2444).
See [the validation record](./gates.md) for controls, hashes and deferred work.

## Inputs and integration

`feat/fresh3-s6a-local` starts at the preserved `feat/fresh3-s5-local` head
`636e7c5b31cd16d5516eac72262bb82bcd5335f7`. Relative to the reviewed S5
implementation `c4afd596675494dddac4f851da555fb2550f7e52` the only inputs
added were the S5 worklog and gate ledger. This branch stays on that ancestry.

Keep the coordinator's S4d replay, S5 lifecycle and OpenTelemetry corrections
(`634ba50eb`) and SDK correction (`b6f6c9d1b`) at integration. The SDK change
is needed for the hidden-Deno browser control. Do not overwrite it with this
branch's earlier discovery work. Regenerate the MCP export corpus from the
combined clean source after resolving the Fresh Vite changes. Recheck the
CLI asset barrel if any embedded inputs change. Coordinate the CLI templates,
Service preset, config schema and generated outputs with Drizzle. The
coordinator checked `origin/next-drizzle-v1` at `f9b5cfec0` for overlapping
product files before this work. No Drizzle edits belong to this slice.

## Running the generated app

1. Generate a local-source application with `web` and enabled `orders`.
   The test uses `--db none`. Run `deno install` in the generated root.
   The production app task retains dependency closure, node_modules
   verification and frozen Vite resolution.
2. Default builds stay split. Start the generated `orders` process separately
   and supply its URL at launch using `services__orders__http__0`. A live
   server binding wins over stale compiled Vite keys. The SDK's pure helper
   retains browser-first behavior for explicitly supplied sources.
3. For an integrated build set `NETSCRIPT_UNIFIED_SERVICES=orders` when
   running `deno task --cwd apps/web build`. The comma-separated setting
   accepts unique enabled Deno services with generated builder exports. No
   Aspire setting or missing app inventory selects this automatically.
   Vite dev ignores the list. Only the server environment can load the
   virtual service entries. The empty list emits no service implementation.
4. Preset order is `NITRO_PRESET`, then `deploy.nitroPreset` in the project
   config, then `deno-server`. The alternative is `node-server`. Run the
   copied output with `deno run -A --unstable-no-legacy-abort .output/server/index.mjs`
   or `node .output/server/index.mjs` as appropriate. The tests additionally
   force cached-only Deno resolution with a fresh, empty runtime cache.
   Aspire still generates `dev` by default. An explicit `start` sets
   `MODE=production`.
5. A host binary uses the same integrated build variable. The Linux proof
   invoked the public CLI with `deploy build --compile-target x86_64-unknown-linux-gnu --no-cli --no-parallel --no-env-file --no-tasks --skip orders --verbose --ci --output-dir <root>/dist`.
   Skipping the separate service executable keeps the server inside the web
   binary. The planner receives loopback database and cache inventory variables
   to avoid container discovery. This memory-backed example uses neither.
   The executable runs from an empty directory and needs no sibling files.

## Design, drift and why the scope changed

RFC sections 3.3–3.4 listed 18 paths. The coordinator authorized the additional
production and test changes after the generated app exposed missing pieces.
The exact inventory below includes the generated paths and tests.

- `defineService` had only a listening entry. Extracted `createServicePreset`
  returns a configured builder. The existing API still forwards hostname
  and TLS to `serve`. Both paths share auth, body limit, CORS, database,
  stream, middleware and health setup. Generated database and memory entries
  export one configured builder and call `serve` only when run as the main
  program. Unified startup takes a clean SDK context snapshot, starts each
  selected builder once and registers its app. Shutdown unregisters the SDK
  entry. Partial startup failure stops started handles. S5 owns the mounted
  handles after handoff. The browser-auth reconciler and real guarded probes
  follow the new call site for both install orders. All local and JSR
  resolver paths include the SDK in-process subpath.
- Real generated resource pages import `index.layout.tsx` and `index.route.ts`
  as companions. Treating them as pages failed startup. The Vite filter
  now excludes those files in both modes and retains production design
  exclusion. The generated server uses the runtime manifest for production,
  preserving reference and consumer names without serializing full settings.
  Development keeps workspace discovery. Health calls the in-process app
  or the discovered split URL. SSR and the optional credential-aware client
  use the same transport choice. Declaring a service alone cannot produce a
  healthy result.
- Server-only environment reads use the runtime's `node:process` adapter.
  The SDK and telemetry paths that also reach browser consumers avoid
  importing Node shims. Deno permissions and defaults still apply. Node 24
  also required `duplex: 'half'` when forwarding streamed bodies and a
  portable decoder for the compressed README eagerly loaded via the sample
  telemetry route. The generated carrier uses `atob` and `Uint8Array.from`.
  The compressed payload is unchanged.
- Deployment reads root `appsettings.json` first and falls back to the
  legacy AppHost file. Without Aspire, workspace Fresh detection requires
  the Fresh Vite import and a build task. Disabled and non-Deno resources
  remain skipped. Explicit entries and prebuild tasks win. The installed
  Deno Deploy CLI accepts a directory positional argument. Preflight reads
  the built config and entry and the deploy command targets `.output`
  unless the caller supplies an explicit entry. Only local preflight and
  argument construction ran. No hosted deployment ran.
- The existing host override lives under `deploy.targets.windows.compileTarget`.
  The CLI exposes `--compile-target` for a non-mutating host override. The
  binary prebuild always uses `deno-server`. Both compiler paths recognize
  `.mjs`. Nitro compilation runs inside `.output` with an exclusively
  created minimal `.compile-web.json` (`nodeModulesDir: 'manual'`), traced
  server modules, public assets and notice. It retains `--frozen`,
  `--cached-only` and `--unstable-no-legacy-abort`. It adds no lock, check
  or minimum-age waiver. The nested dependency tree is needed for OpenTelemetry.
- The generated AI starter checked four individual files and skipped the
  README installation. Importing the project config from Vite requires the
  full declared graph. The corrected consumer test installs once and freezes
  its direct check, then proves the production build preserves the lock.
  The standalone suite also starts from generated files alone. The historical
  runner test reconstructs the released pre-Nitro text without changing
  the accepted legacy hashes or the edited-runner negative control.

## Corrections on the S6a stack

The coordinator supplied the independent report on integrated
`b6f6c9d1b83e1ec4ce5a406590f99ec67927ae81`. The CLI corrections stay
separate from the coordinator's SDK and telemetry guards, Node database
diagnostics and runtime HMR work.

- The local app included `@netscript/fresh/vite`. The public JSR scaffold
  resolves Fresh subpaths through the package and maps
  `@netscript/fresh-runtime/vite` directly. Both generated shapes now
  require a build task and an explicit Vite integration. The regression
  runs the public CLI's real `init` in both Aspire modes and inspects its
  emitted app, settings and workspace through the deployment planner. This
  tests target discovery and includes. It makes no assumption about
  `@netscript/fresh-runtime` publication.
- Declared app directories own their normalized locations before additional
  workspace members are inferred. Disabled and non-Deno locations cannot
  reappear under a directory alias. Explicit workdirs, config-only apps,
  custom `paths.apps` and absent workspace arrays are covered. Explicit
  `./.output/server/index.mjs` defaults to a build. Nested output includes
  follow the actual entry path. Skipping an app prevents the prebuild but
  leaves its sibling active. An exclusive config collision produces a failed
  target result and preserves the other file.
- Production composition now follows the Vite build command. An inherited
  `NODE_ENV=development` had disabled both unified mounts and inventory in
  emitted artifacts. The controls retain that input during all four final
  launches. A blank preset override falls through to sync or async project
  configuration. An empty settings object rejects an unknown service with
  the intended configuration error. The build manifest, service selection
  and live inventory support the legacy host layout only when the root
  settings are absent. Node development-mode navigation hides references
  without a Deno global.
- For the Deno Deploy adapter, an explicit nonstandard `dist/server/index.mjs`
  selects its containing output directory only when emitted `nitro.json`
  identifies the matching Deno server entry and Nitro framework. An
  unmarked or mismatched custom path remains an authored file. Binary
  auto-detection still targets the generated `.output` convention. An arbitrary
  renamed output without marker information cannot be inferred at planning
  time before the first build.
- **Preflight limit**. The documented unstable-API check reads the selected
  entry and its config. It does not traverse generated chunks. The regression
  places `Deno.openKv` in a conditional chunk and then in the entry, verifying
  the distinction. A real local bundle contained conditional `Deno.openKv`
  in `server/_ssr/kv.mjs` and `server/_virtual_netscript-services.mjs`.
  A full token scan could reject working apps due to unused branches. The
  existing check can miss a reachable API inside a chunk. The coordinator
  retained the documented scope for S6a. Browser-shared example query
  clients still use HTTP. Standalone SSR coverage proves the scaffolded
  records path and does not generalize to every authored page.
- A new registry patch moved unseeded generated workspaces to oRPC 1.17.4.
  The original reviewed locks stay on 1.17.3. The mutation test now takes
  the added server patch from the committed catalog resolution so it can
  test adding a member independently of a server-driven upgrade. The client
  still has the original range, its full resolved identity must remain equal,
  the new edge must appear, and all unlocked/frozen drift controls remain.

## Limits and rollback

The coordinator owns the full live `scaffold.runtime` run. Nothing here
asserts Aspire process behavior, external database or cache availability,
Windows execution, a deployed host, publication or merge readiness. S6b
codemods and S7 remain separate. Existing projects need the corresponding
builder exports and generated app changes before opting in.

For an operational rollback rebuild without `NETSCRIPT_UNIFIED_SERVICES`
and run the previous split service endpoints. For a code rollback revert
the listed commits newest first, or drop this local series before integration.
Preserve unrelated coordinator changes and regenerate shared carriers on
the resulting source. No version, catalog, database schema or lock migration
is involved.

## Verified commit chain

| Commit | Tree | Paths | Subject |
| --- | --- | ---: | --- |
| `f6509f8d47a66fd58506e1ab21ad514460bb50e6` | `92a46324ade3c1df3c75faedfc4317cde42c0415` | 1 | test(cli): reconstruct the released quality runner before Nitro exclusions |
| `27794ff8ded9b8cd606b5e33e5f3e0fda914cf43` | `9456e67e9e83d38b1627d5def4ac08ca4ed55391` | 19 | feat(service): share the listener preset and support portable Fresh startup |
| `b3d36face0bfb13da9c9d7fbc1cf4e41b263e7ee` | `8a2a46f396487ebe4caa361ed1388bd401682650` | 28 | feat(cli): compose selected services in generated production apps |
| `99bd70fbdb32ad3624ac97bed40a1abc334c2482` | `29018f71b8ab6804e5d90a42cb650e65feb6bbaf` | 17 | feat(cli): compile and verify isolated Nitro production artifacts |
| `d1c4b4c430ad60cd44f1f13145fbed14bc6ff9ef` | `3e998ba52a6e7e01f1202b938eb08e1362042b0e` | 1 | chore(mcp): regenerate config, SDK and Service surfaces for S6a |
| `c93f878b36aba411164dd1e520859ebe621548ee` | `ffde983a12978c1bac8c24e562765a262575c3c3` | 3 | test(cli): verify generated route policy and production request limits |
| `0fdfa732bca67fddbfb1e0007b81ded2e2f26a7e` | `f9873b934fc4550b2a57c6d0a4a3c2abdc8f5059` | 3 | test(fresh-runtime): keep the manifest contract in the existing shape suite |
| `49f8a2a08729cc89c5a140df1bcfc263b68db7d1` | `2e680c090c74e70ca5cf3afcccf53bd328bd0f05` | 2 | test(cli): install the generated graph before frozen production checks |
| `37feee54280de6470ab368a381e0a0b69ef09dab` | `b6e3a4fe28089485cff8fc2fbf21e54f0e65fc64` | 1 | test(cli): keep cold and warm client builds on one installed graph |
| `e4ffdee0f6b68ed30d61e87c30e77db44209a6d0` | `10814c0d20450442a4887c6fe91aece80f21f0bd` | 1 | test(cli): isolate workspace mutation from oRPC server upgrades |
| `37de87e7468d355bf3883f1b4420940695b9a58b` | `a4831e2854e2da32e6955e143367bab37954f143` | 3 | fix(cli): discover public Fresh builds by declared app directory |
| `db02eb95c7f4aadf0c1df592c03f54388605db9d` | `9a9d765666db65863fee608b830c8424ac0cbf46` | 4 | fix(cli): honor skipped prebuilds and report per-target config collisions |
| `345260dd036ba73d0815a7b9dc5aabbe25d06970` | `84d28d5adb42d65ab8e536d26c90ba0179109917` | 10 | fix(cli): bind generated service and inventory decisions to Vite builds |
| `a79f71c025e36ccaeabf12bed72e8c5f0c59daa5` | `40b72426c080c3fa10df7823ac7b2b4d8900bd26` | 5 | fix(cli): recognize explicit Nitro output roots without claiming authored entries |

75 files changed, 1741 insertions(+), 277 deletions(-). All 14 implementation and correction commits are local. The SHA-256 of `git diff --binary 636e7c5b3 a79f71c02` is
`1c56cde63aecec289899ffc68fef639e9614c0b831a8541c2ce0ccea8adf9e39`.
The evidence-only commit adds this worklog and the verification ledger.

## Implementation inventory

```text
.llm/tools/generate-publish-assets.ts
packages/cli/e2e/src/application/gates/scaffold/generated-guarded-service_test.ts
packages/cli/e2e/src/application/gates/scaffold/install-generated-probe_test.ts
packages/cli/e2e/src/application/gates/scaffold/probe-generated-guarded-service.ts
packages/cli/e2e/tests/application/gates/scaffold/generated-browser-auth-policy_test.ts
packages/cli/e2e/tests/application/gates/scaffold/generated-client-cache_test.ts
packages/cli/e2e/tests/deploy-build-binary_test.ts
packages/cli/e2e/tests/fixtures/standalone.ts
packages/cli/e2e/tests/standalone-deno-output_test.ts
packages/cli/e2e/tests/standalone-node-output_test.ts
packages/cli/src/kernel/adapters/config/deploy-config/deploy-apps_test.ts
packages/cli/src/kernel/adapters/config/deploy-config/deploy-config-resolvers.ts
packages/cli/src/kernel/adapters/config/deploy-config/deploy-config.ts
packages/cli/src/kernel/adapters/deno-deploy/deno-deploy-cli.ts
packages/cli/src/kernel/adapters/deno-deploy/deno-deploy-cli_test.ts
packages/cli/src/kernel/adapters/deno-deploy/deno-deploy-preflight.ts
packages/cli/src/kernel/adapters/deploy/compile/compile-bundler.ts
packages/cli/src/kernel/adapters/deploy/compile/compile-runner.ts
packages/cli/src/kernel/adapters/deploy/compile/compile-targets.ts
packages/cli/src/kernel/adapters/deploy/compile/compile_test.ts
packages/cli/src/kernel/adapters/plugin/browser-auth-reconciler.ts
packages/cli/src/kernel/adapters/scaffold/import-resolver.ts
packages/cli/src/kernel/adapters/service/record-activity_test.ts
packages/cli/src/kernel/adapters/service/scaffolder_test.ts
packages/cli/src/kernel/adapters/service/workspace-mutator_test.ts
packages/cli/src/kernel/adapters/templates/app/generate-app-deno-json.ts
packages/cli/src/kernel/application/scaffold/writers/scaffold-health_test.ts
packages/cli/src/kernel/application/scaffold/writers/workspace-capabilities_test.ts
packages/cli/src/kernel/assets/app/lib/scaffold-capabilities.ts.template
packages/cli/src/kernel/assets/app/lib/scaffold-service-context.ts.template
packages/cli/src/kernel/assets/app/main.ts.template
packages/cli/src/kernel/assets/app/navigation.ts.template
packages/cli/src/kernel/assets/app/routes/(_shared)/health.ts.template
packages/cli/src/kernel/assets/app/routes/examples/telemetry/(_shared)/telemetry-trace.ts.template
packages/cli/src/kernel/assets/app/vite.config.ts.template
packages/cli/src/kernel/assets/auth/bff.ts.template
packages/cli/src/kernel/assets/embedded.generated.ts
packages/cli/src/kernel/assets/service/adapters/record-activity.ts.template
packages/cli/src/kernel/assets/service/main.memory.ts.template
packages/cli/src/kernel/assets/service/main.ts.template
packages/cli/src/kernel/constants/deploy.ts
packages/cli/src/kernel/constants/scaffold/scaffold-packages.ts
packages/cli/src/kernel/templates/app/generators-config_test.ts
packages/cli/src/kernel/templates/app/production-theme_test.ts
packages/cli/src/kernel/templates/app/route-templates_test.ts
packages/cli/src/kernel/templates/aspire/helpers/register/generate-register-apps.ts
packages/cli/src/kernel/templates/aspire/helpers/tests/generators-background-app_test.ts
packages/cli/src/kernel/templates/service/generators_test.ts
packages/cli/src/maintainer/adapters/local-import-resolver.ts
packages/cli/src/public/adapters/jsr-import-resolver.ts
packages/cli/src/public/features/deploy/build/build-deploy-command.ts
packages/cli/src/public/features/deploy/build/build-deploy.ts
packages/cli/src/public/features/deploy/build/build-windows-prebuild.ts
packages/cli/src/public/features/deploy/build/build-windows-prebuild_test.ts
packages/cli/src/public/features/plugins/resource/plugin-resource-scaffold_test.ts
packages/config/src/domain/config-section-types.ts
packages/config/src/domain/schemas/deploy-schema.ts
packages/fresh-runtime/src/build/fs-routes.ts
packages/fresh-runtime/tests/doctrine-shape_test.ts
packages/fresh/src/application/vite/vite.ts
packages/fresh/src/runtime/server/define-fresh-app.test.ts
packages/logger/config.ts
packages/logger/orpc-plugin.ts
packages/mcp/src/infrastructure/export-surfaces/export-surface-corpus.generated.ts
packages/mcp/src/publish-assets.generated.ts
packages/sdk/src/discovery/mod.ts
packages/sdk/src/discovery/service-url.ts
packages/service/mod.ts
packages/service/src/middleware/service-cors.ts
packages/service/src/presets/define-service.ts
packages/service/src/primitives/body-limit.ts
packages/service/src/primitives/handlers.ts
packages/telemetry/src/config/environment.ts
packages/telemetry/src/config/runtime-env.ts
packages/telemetry/src/orpc/error-plugin.ts
```
