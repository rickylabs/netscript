# RFC 0017 S6a · Local verification

[Scope, adoption, integration and rollback](./worklog.md).
Linux `x86_64-unknown-linux-gnu`, Deno 2.9.8, TypeScript 6.0.3, Node v24.20.0.
The reviewed workspace graph kept Vite 8.4.1, Nitro 3.0.261103-rc, srvx 1.0.10, Preact
11.2.0, oRPC 1.17.3 and OpenTelemetry API 1.9.1. Checks used a bounded
thread pool, local Chrome for Testing and a project-owned temporary root.
No Docker, live Aspire, host deployment, shared benchmark, registry upload
or remote write ran.

## What ran from the generated project

`packages/cli/e2e/tests/fixtures/standalone.ts` drives the public deployment
command and the local-source generator. Each of the four cases independently
ran `netscript-dev init acme --path <scratch> --app-name web --db none --service --service-name orders --no-git --editor none --ci --yes`.
The Node split and binary cases also supplied `--no-aspire`. The tests check
that difference in the generated app inventory. On the final consumer commit
each workspace started with its generated files, ran the documented root
`deno install`, type-checked seven real app, configuration and service entries
with `--unstable-kv --frozen` and verified the lock bytes after build.
Earlier iterations seeded the README fixture lock and used `install --entrypoint`.
The final runs remove that input. Only the normal package manager cache is
shared for building.

`TMPDIR=/home/agent/projects/netscript/artifacts/tmp.ULEflVT3dN`. Before
launch the test rejects every ancestor with `node_modules`, `package.json`,
`deno.json` or `deno.jsonc`. The host's existing `/tmp` package tree cannot
supply dependencies. The test asserts exactly one top-level item at the
destination. It removes the disposable source before each unified launch.
The split control retains only its separate process's source workspace.
Every deployed process receives a cleared environment, private empty home,
cache and temporary directory, assigned loopback host and port, production
mode, CORS origin and telemetry service name. The split control also receives
one live service endpoint. Runtime commands use ordinary Nitro output without
an app import map or checkout-specific source resolution.

| Case | Material copied and launched | Observed |
| --- | --- | --- |
| Deno default | `.output` only, `deno run -A --cached-only --unstable-no-legacy-abort .output/server/index.mjs` | Unified checks passed. Importing unbuilt main completed without a listener. Duplicate, unknown and unsupported preset inputs rejected. |
| Node 24 | `NITRO_PRESET=node-server`, `.output` only, `node .output/server/index.mjs` | Unified checks passed. Verified Node major and emitted Nitro preset. |
| Node 24 split | Same Node command and a separate generated Deno `orders` listener | The live service endpoint beat the deliberately stale Vite URL. SSR and health succeeded, the local mount returned 404 and emitted server code contained no Service preset, Hono class or started-handle shutdown marker. Both processes exited cleanly. |
| Host binary | One `dist/bin/web` copied from `netscript deploy build` | Unified checks passed. Starting with the Node preset still produced Deno output for compilation. The verbose compile trace contained the host target, minimal config, three includes, frozen, cached-only and abort flags, with no lock or type-check bypass on this path. |

Every process returned `200` and exactly `web / Web / healthy` and
`orders / Service / healthy` in parsed `/health`, with no workspace
degradation. SSR served an HTML document with `Seed Order` and the live
hashed boot asset. The browser asset bytes matched the file identified by
`public/.vite/manifest.json`. Both notice files equalled the runtime's
verbatim `THIRD_PARTY_NOTICES.md` and the HTTP copy matched too.
The unified mounts served `/api/rpc/v1/orders/list` and
`/api/orders/v1/orders/list`, each returning one record out of forty.
The probes check allowed and denied origins and a one-byte-over-limit request
returning `413`, `PAYLOAD_TOO_LARGE` and `maxBytes=1048576`. SIGTERM produced
exit 0 and a single started-service shutdown per unified app. The split web
process owned zero such handles. All four logged the expected assigned
origin and mode.

## Red controls and scope

- On the S5 base the initial generated Deno app failed with “Expected a
  handler or page” from route companions, Node failed with “Deno is not
  defined”, and the CLI rejected `--compile-target`. Subsequent Node runs
  reached logger and debug reads, an unavailable `Uint8Array.fromBase64`,
  and a healthy endpoint with missing seeded SSR records. The latter traced
  to Node's streamed request duplex requirement. Keeping the SSR record
  assertion is essential.
- A stale compiled `VITE_ORDERS_URL` shadowed the active server URL in the
  first split run and `orders` was unavailable. The split control now builds
  with the stale value and succeeds on the independently assigned service port.
- The first compile without node module resolution could not import
  `require-in-the-middle`. A manual resolution test at the checkout root
  produced a 697,038,872 byte executable. Scoping it to the emitted server
  produced a 112,122,336 byte executable in the same diagnostic experiment.
  These are diagnostic file sizes. No benchmark ran.
- The early auth suite rejected the missing public SDK in-process mapping.
  Both service-first and auth-first guarded scenarios, policy and public
  route controls passed after resolver and probe corrections. The local and
  packed Fresh resolver suites used production builds and real Chromium.
- The runtime shape gate caught a thirteenth test file. The entire manifest
  check moved into the existing shape suite with the original limits.
  It asserts the exact inventory including renamed and disabled plugins and
  omits workdirs, app environment, metadata and connection strings.
- The historical runner failure reproduced in an archive of the S5 base.
  Its pre-Aspire 17 reconstruction had picked up three later Nitro ignores.
  The original released output from `01e096049` hashes to
  `3704a834cf105d03d830b26221596054d06aa0330855604ddeff027764e741d0`.
  The test retains both upgrade and edited-runner refusal.
- A focused rerun of the generated AI starter failed before Vite with
  missing `@std/fs`, `@std/jsonc` and `@std/path` resolutions. A clean
  generated workspace with the documented install passed the same frozen
  production build. The corrected test keeps the original four-file and
  runtime assertions, now also checking the lock.
- Fresh runtime doc lint passed across the root and ten entrypoints.
  Fresh doc lint still reports 50 diagnostics with the identical S5 log hash.
  Service root doc lint still reports the existing `NetScriptProcedureMeta.mcp`
  private type reference at `packages/contracts/src/domain/procedure-meta.ts:205`.
  The S5 archive reproduces it after normalizing the checkout path and
  excluding first-install notices. No doc-lint exclusions changed.
- The stock telemetry task failed the subprocess test at
  `tests/adapters/otel_provider_test.ts:124` with 79 passing. This also
  reproduced on the S5 archive. Granting run permission for the Deno
  executable alone in a direct invocation passed all 80 tests. The member
  task remains unchanged. A frozen bundle of `packages/telemetry/config.ts`
  returned identical Deno and Node values for service `standalone-web`,
  version `1.2.3`, endpoint `http://localhost:4318` and debug logging.
- The SDK task here passed 231 tests and 101 steps, then failed the hidden
  Deno global control at `tests/integration/service-url-resolver_test.ts:99`.
  The coordinator owns `b6f6c9d1b83e1ec4ce5a406590f99ec67927ae81`. Applying
  only that file in a disposable archive of `49f8a2a08` passed five focused
  resolver cases and the entire SDK member (232 tests, 101 steps). This
  separate experiment leaves the local branch unchanged. The archive first
  lacked test tooling and four documentation inputs. Including the original
  tools and SDK reference resolved those archive setup errors.

## CLI sweep and review replay

The long `deno task --cwd packages/cli test` run started during
implementation and finished in 33m34s. It reported **2,834 passed,
724 steps, 12 failures and 3 ignored**. It compiled before later fixes
landed and read mutable generated inputs. Treat this as a diagnostic run
with no immutable whole-member verdict. Its failure list covered ten files
and an uncaught asynchronous configuration error. No test was excluded
or changed to ignored.

- The activity and scaffolder tests expected the old listener call.
  The released-runner, Vite callback, AI starter and cold/warm Chromium
  failures each have separate focused corrections.
- The isolated dependency-mutation control failed on this branch and the
  S5 archive. Before correction, reconciling a new ranged server changed
  `1.17.3_@opentelemetry+api@1.9.1` to `1.17.4` for the client. Selecting
  the server patch through the committed server specifier preserves the
  original exact client assertion, checks addition of the new server edge,
  and retains frozen denial before install and after subsequent drift.
  Both the unseeded `acme` and AI starter workspaces separately resolved
  oRPC client/server 1.17.4 with the 1.9.1 API peer.
- All four deployment cases observed degraded workspace inventory in the
  long member run. A direct control with `NODE_ENV=development` reproduced
  the same failure. The final test explicitly supplies that value during
  every build. The initial member-directory replay encountered Node 26.8.2
  after shell directory activation. The two Node 24 assertions correctly
  rejected it. Setting PATH after changing directories resolved both the
  version command and the cleared-environment child to Node 24.20.0.
- All ten affected files were replayed together at `a79f71c02` from
  `packages/cli` with the command below. All 33 tests passed. This includes
  the new async-config test and both generated AI and browser-cache cases.
  The coordinator owns live `scaffold.runtime` and final integration.

```sh
deno test --frozen --allow-all --unstable-kv e2e/src/application/gates/scaffold/install-generated-probe_test.ts e2e/tests/application/gates/scaffold/generated-client-cache_test.ts e2e/tests/{standalone-deno-output,standalone-node-output,deploy-build-binary}_test.ts src/kernel/adapters/service/{record-activity,scaffolder,workspace-mutator}_test.ts src/kernel/templates/app/production-theme_test.ts src/public/features/plugins/resource/plugin-resource-scaffold_test.ts
```

Final deploy and template suite at `a79f71c02` from the repository root
passed 52 tests and 90 steps.

```sh
deno test --frozen -A --unstable-kv \
  packages/cli/src/kernel/adapters/deno-deploy \
  packages/cli/src/kernel/adapters/config/deploy-config \
  packages/cli/src/kernel/adapters/deploy/compile/compile_test.ts \
  packages/cli/src/public/features/deploy/build/{build-windows-prebuild,deploy}_test.ts \
  packages/cli/src/kernel/templates/app/{production-theme,route-templates,generators-config}_test.ts \
  packages/cli/src/kernel/templates/aspire/helpers/tests/generators-background-app_test.ts \
  packages/fresh-runtime/tests/doctrine-shape_test.ts
```

Earlier direct regressions on `0fdfa732b` covered deployment, scaffold
health and workspace capabilities, Fresh application options including
`fsRoutes: false` and `'/admin'` with a custom static handler, app and
service generators, Aspire registration, body limits, CORS, SDK discovery,
`defineService` and middleware (95 tests and 172 steps). At that head the
Fresh member passed 388 with 6 steps, runtime 70, Service 461 with 277
steps and 3 ignored, config 35, logger 19, and the emitted sample checker
validated 56 TypeScript samples across 42 paths. The new runtime legacy
settings case brought the final runtime total to 71. Fresh retained its
unified and split production invariance test.

Other direct commands below use the checkout root. The browser probes run
real Chromium with separate sessions. The stock telemetry permission failure
and sibling SDK fix are tracked separately above. Carrier regeneration
verified 47 packages, 396 subpaths and 11,760 symbols. The export payload
digest on this lineage is
`64f0bc435d43c3086cbcf84fc00b7fe60f4a1f7135445d0ceef2dd84b7fcd7d4`.

```sh
deno test --frozen -A --unstable-kv packages/fresh/tests/generated-app-{local,jsr}-resolver_browser.ts
deno test --frozen -A --unstable-kv \
  packages/cli/e2e/tests/application/gates/scaffold/generated-browser-auth-policy_test.ts \
  packages/cli/e2e/src/application/gates/scaffold/generated-guarded-service_test.ts \
  packages/cli/src/kernel/application/scaffold/writers/workspace-capabilities_test.ts
deno test --allow-env --allow-read --allow-run="$(command -v deno)" --unstable-kv --frozen packages/telemetry/tests
deno test --allow-all --frozen --unstable-kv .llm/tools/generate-publish-assets_test.ts
deno task --cwd packages/fresh-runtime doc-lint
deno task --cwd packages/fresh doc-lint
deno doc --lint --frozen packages/service/mod.ts
```

At the final implementation head the local and packed browser cases passed
2/2 and the guarded policy and workspace capability rerun passed 12/12.
The source-only format and lint checks
covered all 61 changed non-generated TypeScript paths. The scope used
`deno fmt --no-config --check --single-quote --line-width 100` and
`deno lint --no-config`, supplemented by the CLI and package gate receipts.

The final root check selected 5,139 files across 43 batches and reported
zero diagnostics. All 19 structured commands at the implementation head
passed. The complete receipt history includes three earlier failures,
each reported here with its independent control or correction.

## Direct command and diagnostic log hashes

These combined output SHA-256 values identify local files under `.llm/tmp/fresh3-s6a/`. The red rows describe individual runs, including intermediate working trees. Their filename labels are independent of receipt stage IDs.

| Log | Result or observed failure | SHA-256 |
| --- | --- | --- |
| `red-deno` | S5 reproduction, missing route handler | `f0a87d100af7fb88e0f46574cac80670aa83108168ee7b8929f44f8c622583d5` |
| `red-node` | S5 reproduction, Deno global unavailable | `27bb554ccaa96d0a6910d5b4534b695d8a17b3f1bee7a9e402a04417ba92cd41` |
| `red-binary` | S5 reproduction, host compile flag rejected | `3bf99dfa33073ddd15a7fba57535a2c74a5e507cec65b4d3176cd9b1ffcb909e` |
| `node1` | Node startup environment failure | `b74a1f7c786562cfe47dd9755076f8abd10422cda9a40e2602618208540526d5` |
| `node3` | Node debug environment failure | `9dfad77d144dfa0888e06699e404902ed2d5dbb22a1c185736183440036e0efd` |
| `node4` | Missing native base64 method | `606cd634fc7779570dab7f55eb34ae31a2e48d95c3439dbce7dcdc8275332a31` |
| `node5` | Missing SSR records | `4c689ac11e8d93c466bd5dc77d10094a32dd1e5dbb2fbfeacb76958e5f6868e3` |
| `node6` | Initial corrected Node launch | `94c977c8b508e62dd7bbdc0ea8757f4af82aa7ed0a4f6fd581bd10c5a6d68809` |
| `bin2` | Unresolved nested tracing dependency | `c540c677eb830eddd25a2d7afcda52c16b33d4f990c30cfaa243590bebcf5839` |
| `compile-man` | Diagnostic manual compile | `4606a50790a2839d80dbd49546bce871f2344a4e68e8132a969f97d5fa6fa7d0` |
| `compile-frozen` | Diagnostic isolated compile | `c66edeca7515e8e438f18e7a3d7901187971c03cc0e4e5cd8760cffbb726ba38` |
| `splitred` | Missing live split override | `9ea2a870c88e7772dc1a9eec043aae79b63fa8c289e53bd418095f5f974ed911` |
| `auth1` | Rejected SDK mapping | `cfb60e07ed30b7ca0e7be4488e504adff422a7d45b6181eca1345930a96a8cf2` |
| `legacybase` | Historical failure on S5 | `74eb12074ccb5522d20823b95445049d691afb33b870d1703d28683ff4cdbcff` |
| `legacygreen` | 7 historical tests passed | `9ba954e9990488c0e281646dc5ba0abe595298bedb00f026dd143e43079135c2` |
| `plugincontrol` | AI starter lock closure red | `a7e8863f005b77c249fab802806d02397ef77229266188fd0b75ec352508b6bd` |
| `consumerplugin` | AI starter, 1 passed | `5a9cbf484d1e4886f7767d15c1c1d23c2c74bbc83faf9e465d1d1c78cb93650b` |
| `cachecontrol` | Warm cache build lock closure red | `4895f5b161a8d59dfc89483928dfd086262508410950d9793d22e3842cc260bc` |
| `cachegreen` | Cold and warm Chromium, 1 passed | `e6b648454a9eba693c568913ee92af16a4dce52b6be59b364c780860a9dc86c9` |
| `installprobebase` | Registry mutation on S5 | `efd432276c64d3e38173dabbf5b51c30bd0a51dd637f0d2782a9ceb7b498fcdb` |
| `installprobe` | Registry mutation on 49f8a2a08 | `7c1b1df94da4a4a1db7c033fcb2fe4338cdbe893d75d2e0185fb940a705628af` |
| `installgreen` | Mutation and missing lock guards passed | `c7f538a6bc64e172238311bd1d3453a02a8d874177847ae221c491924990247e` |
| `inventoryred2` | All 5 deployment inventory objections failed | `267a12115f0d1867fb80c5e34ddee0dfe7fcf4a5338c6163d5d3d10d8ad787ad` |
| `inventorygreen` | 21 inventory and compile tests passed | `829a8292345ad7605e4a0b40c875d4be3de27c3bd1106a9f3f0e588b9b514a51` |
| `skipred` | Prebuild and collision objections both failed | `062a41a538cfd6f2a74d31be66cc22329aa61e6226405a29b2389fa23028793a` |
| `skipgreen` | 9 tests and 5 steps passed | `3ebd5f7fd98f2f06ebd3699aefd211688a7c1659bf85034007198d95afd57e97` |
| `templatereviewred` | 3 template and manifest failures | `e5c5602c6391eb13ba3c888db9e5fcb5d78f1ec44a9a678bef1172b38f0b4e1e` |
| `templatedone` | 16 tests and 23 steps passed | `56cdc47047c8d7cfb2fab3269dc4b4f32eadabad63b48ffb64cbe436651e0e60` |
| `envdevelopment` | Development NODE_ENV caused degraded health | `e3fd12996f7ddc016f262d5d303f178ee9534bf746c6621be7a7db39c62369ec` |
| `envbuild` | Isolated Deno launch after the build correction | `1901908a025e478116a51b9fd70556307a3adca27140c0695ba75ddb8da7910d` |
| `outputred` | Both custom-output controls failed | `a19d2270cf8979d79bae76065c81c2d98da19d15accf249490a2378c08fdb077` |
| `outputgreen` | 31 deployment checks passed | `cf9d9ef8cd2b44025e128877191cb30e4c5c05430f14b14f760ee7a7fe624a77` |
| `consumerfour` | First committed unseeded replay, 4 passed | `38c672cfda834b1c175aa1e60fadd28dee21d1006dddbcf58897e9aa79de7dd1` |
| `browsersfinal` | S4d local and packed Chromium, 2 passed | `a6756df023c44a24fa6e79583cfc52ff064ac779338b85dd1f5af29277ef22d9` |
| `authfinal` | Guarded policy, browser auth and capabilities, 12 passed | `648b86837f9018c566524d3f47ebd29231e98da85382ffccda710e9f7a1aeecc` |
| `focusedfinal` | Earlier focused regression set, 95 passed with 172 steps | `892de9563984a4d13e5850263cc9f6343379e949aa5ccaebb5b54026b170cfb4` |
| `combinedverified` | Final deployment and template set, 52 passed with 90 steps | `a6db651fdca5725e6e1474c309edade030b385417ed91c52ef2693e9c64f05c9` |
| `msgverified` | Publish asset generator, 6 passed | `1dea87c4e49bfd725963172aa4c113f98d81fc21a8fda47c51bb3ab8971cd84f` |
| `mcpreplay` | Export corpus replay unchanged | `779e3e6eeab40ff17d003922451d5643a273f3f518aa346f8beda0ca39091d29` |
| `cli1` | Full CLI member during development, 12 failures | `93737891aff8e4b5371942f0b748fe5a309a9375e8f79c6f2b280510eb016dac` |
| `clifailedreplay` | First failed-file replay, 31 passed and both Node 24 requirements red under Node 26 | `dd444a062ce74876a1028862673c00caa94f87e2d23f5381c53da51748918298` |
| `clifailedverified` | Final failed-file replay under Node 24 | `0ed03295c5936cf3401c812e18771c87a5066f023d69ac9ab35a74d47224532e` |
| `telemetrybase` | Stock telemetry task lacks run permission on S5 | `fe6dd4a8b606310f78732e9584c74572ad4da388b3e17e2019366c6839e488f4` |
| `telemetryfinal` | Telemetry direct, 80 passed | `6182b191bf28c154edf160e05917956706998efff8ad5923f608bd5be4ca8b93` |
| `node-parity` | Node configuration fields | `d1ab611d11b602f3ab4a2498c3c4c5b835acae0cd928e082f326faa8839a9c93` |
| `deno-parity` | Deno configuration fields | `d1ab611d11b602f3ab4a2498c3c4c5b835acae0cd928e082f326faa8839a9c93` |
| `sdkjoined3` | Separate SDK overlay, 232 passed with 101 steps | `460910a5d2de1b874380ad9ffad1a6b98381f1b8cb46b37dc462606df9810fa2` |
| `freshdocsverified` | Fresh documentation baseline, 50 diagnostics | `435365b38dd909eedc6af51843b656d5152f8b33feba4f5b78adb8c833ca65a1` |
| `runtimedocsverified` | Fresh runtime doc lint passed | `0dd23024cd328e61456a6789fd37f46ad8fe276a3e83437e7f34f925aebf6d16` |
| `servicedocsverified` | Service documentation baseline, 1 diagnostic | `7c3e6db0da5ad595f013e1e4697b3735c13a1ed9743c905be165d46eb7db064b` |
| `fmtverified2` | Final source format, 61 files | `8872657ec8fdb2a104089f888bad779de391e3c194fe497a25e67652f8f59454` |
| `lintverified2` | Final source lint, 61 files | `8872657ec8fdb2a104089f888bad779de391e3c194fe497a25e67652f8f59454` |
| `browsersverified` | Final local and packed browser replay | `361030c3e96b16ab651cfba2064aa2368a8af6f360f38dd8a75795cc10c6b9af` |
| `authverified` | Final guarded policy and capabilities replay | `78dfd7c7b0486e1b96db2fb94d2498e74f1be7395d5074a54a5dc281c2072688` |

## Protected locks

Before and after SHA-256 values match.

```text
8e493c5ce4eddb54533b6f2b6cab48c12a96b7e1f5ddb74471b455b97a4f798f  deno.lock
e6776ec76b9d2869b4682f1421778dd7c8c446736b8bca5716f18cf68d49be8f  packages/fresh-ui/deno.lock
58a16249d2dffe1af12d21e8ab043a4988aea538543fa58a577599473ddee182  packages/cli/e2e/fixtures/desktop-native/deno.lock
7630d3629eea30f57245de53497cbde4ab7514d7cf44b02d279ae0f34f51a6c6  packages/cli/e2e/fixtures/clean-clone-readme/deno.lock
b356d539f77f057924f43c55464739eb0fb4cccc035962476f5f4c5afe56794a  resources/examples/expo-streams/deno.lock
```

## Structured command receipts

All rows checked the command catalog, cwd, invocation ID, timeout, outcome, exit code, requested and actual Git heads and SHA-256 of the canonical request. Untruncated stream hashes were also verified. The scratch files live under `.llm/tmp/gate-receipts/fresh3-s6a-<stage>-<short-head>/`. Each request hash identifies its own command.

- `final` on `d1c4b4c430ad60cd44f1f13145fbed14bc6ff9ef` passed 25/28 commands.
- `green` on `0fdfa732bca67fddbfb1e0007b81ded2e2f26a7e` passed 30/30 commands.
- `consumer` on `49f8a2a08729cc89c5a140df1bcfc263b68db7d1` passed 6/6 commands.
- `verified` on `a79f71c025e36ccaeabf12bed72e8c5f0c59daa5` passed 15/15 commands.
- `carriers` on `a79f71c025e36ccaeabf12bed72e8c5f0c59daa5` passed 4/4 commands.

| Step | Command | Result | Receipt request hash |
| --- | --- | --- | --- |
| final | `deno task check:netscript-jsr-specifiers` | PASS | `8ce41d9f9b2395c23377baa6a35aa44c1ce5117bd830c2ab46113a1fcbdda0b1` |
| final | `deno task check:assets-barrel` | PASS | `5aa068ee0eb326bf18a0ef9ea62f97a2ffb2dbdb1e0d878cd5cbaa5a7c1eb25c` |
| final | `deno task check:publish-assets` | PASS | `60f508ffe95fb8c0101169a4cecdd0cc929f03c4bd675eb31c4175fa722f79d3` |
| final | `deno task check:agent-docs-prose` | PASS | `338660526453fcf16bb690aca646ef0380cc625e858998bca0a3deb37a2254d6` |
| final | `deno task check:mcp-export-corpus` | PASS | `e8101654a45373b0a4cbc3549444c3e2678ad916927d238af52d271aaf53cae2` |
| final | `deno task deps:check` | PASS | `99ed4cea799079556ebffbfd76d498aa2c558e9d7470ba41f6e4d75ad906c484` |
| final | `deno task quality:gate` | PASS | `7f5bd7c94435847980176dbeecd8f5d0282a95ace33ff915808af954d7936597` |
| final | `deno task --cwd packages/cli check` | PASS | `34fe8879eabdfbfa016f8dff99b8def023ac68f9b201081d49e9e1b4d6e82a6f` |
| final | `deno task --cwd packages/fresh check` | PASS | `4fc77d14076a93e6049c504deb55770ffa3c72fa45467720129687b82a62b034` |
| final | `deno task --cwd packages/fresh lint` | PASS | `9b0a35ce048499a1fcfd474ca2b7befad33e8dc782a86093f4c67c8a3c6e0cde` |
| final | `deno task --cwd packages/fresh fmt:check` | PASS | `3e541e7973fa9d1bd4bd60d70ccfbf2b97f662c0f5a794c52baeff52c27bb829` |
| final | `deno task --cwd packages/fresh-runtime check` | PASS | `0476995517e0144e417abf40469738094f2dd33ed35703c2fcda1276388390d0` |
| final | `deno task --cwd packages/fresh-runtime lint` | PASS | `583cd6f27f8a2938215beff8baccaa280b468c0cbbd59976875fac09eb71f0e3` |
| final | `deno task --cwd packages/fresh-runtime fmt:check` | PASS | `03e562f970222b01b33a9e0ba09a26109744ac81cf3d1d56f9dfa616fada2541` |
| final | `deno task --cwd packages/service check` | PASS | `a851411025b9730140207c511ec6ecaa852a9c6c712cb11043b65d4f59b3d042` |
| final | `deno task --cwd packages/sdk check` | PASS | `9a6c3632d14595ef4cd5ff03cabcea43b90b2087d9e23c80ae83efaf059219e5` |
| final | `deno task --cwd packages/logger check` | PASS | `c5b53f359ac82bc4bfdc3b37b83c0784de3edabf9d0354017f4c6041c8964c4c` |
| final | `deno task --cwd packages/config check` | PASS | `b82615f10897a3a53603f431b3933a579b6d460d09211f3d4f47cee77549283d` |
| final | `deno task --cwd packages/telemetry check` | PASS | `59d2fcace898eb198cab6b1c45e241daa7aba694704cddc39f99f6409533d781` |
| final | `deno task --cwd packages/fresh-runtime test` | FAIL | `e8bfd3bf714d1784a56c6040430468d9aab683b6963be627fd9cc624d8f092c5` |
| final | `deno task --cwd packages/fresh test` | PASS | `07292df5a5aa52bfcf1408b846689de24a93a4315e0fb90c3785be474fb0da5d` |
| final | `deno task --cwd packages/logger test` | PASS | `fc1436c448fd2b147628866936ff25418bfc5339a79aead80729ccc8d80cfc5a` |
| final | `deno task --cwd packages/telemetry test` | FAIL | `f567c406d15f328f4d06b92eada736b0cc3ea6307a48905a576454ab5845926b` |
| final | `deno task --cwd packages/config test` | PASS | `f93c066e87a4d13ad35643b6d175f33e522568698c542347f6d22cb29d59897a` |
| final | `deno task --cwd packages/service test` | PASS | `5bd26328eb720a2bd490157754e06bc9929e6bf1b78fc34e6b59ec07a6003b7f` |
| final | `deno task --cwd packages/sdk test` | FAIL | `950c7e87cb84fe369e59d4d4b70bc30f882050a321f0d9d2857b82eed6691dda` |
| final | `deno task check:emitted-samples` | PASS | `1b3ffe0977de32f530ccc0290c09f6acb2a96860a4cc7dfc2e102f74b1ed71e9` |
| final | `deno task check` | PASS | `551c820dc5c592c195a77b6b6e1c22b09be72c08c821b42ad35d4e42f4b3a707` |
| green | `deno task check:netscript-jsr-specifiers` | PASS | `40518521cc5aaf734900a3e74095fff632cec636a3f02514ce72ebd52145bb50` |
| green | `deno task check:assets-barrel` | PASS | `ea70f211eac318b14545c701ee7e046bb051d40b5e7fac98af2b9d617ee58064` |
| green | `deno task check:publish-assets` | PASS | `85605fa0e48ac7d9a699419082e8c18d70b69ccd47ef5b2c100c0a600b0ecbee` |
| green | `deno task check:agent-docs-prose` | PASS | `9cd0a7eb0c163ff7a39502e971cb12e6ad49bdc424105552d6f8fdc2789eb155` |
| green | `deno task check:mcp-export-corpus` | PASS | `c9bf61c0e9a74279015b2c8212f742bb901294bb211ceadfe60944d4aa46ef70` |
| green | `deno task deps:check` | PASS | `7364dfaa56bd42629c892c4650c8f5c6b78f5af0676e974d23722b7859cbc2a8` |
| green | `deno task quality:gate` | PASS | `c0492b15fd1a8c82220099c366a96c0f0b4cb975ca4b633705c6132d8a870df4` |
| green | `deno task --cwd packages/cli check` | PASS | `0712f2bcf04f7691c74c477ca652a5b6653744a4fb8c840fb7df7c330e0e5037` |
| green | `deno task --cwd packages/fresh check` | PASS | `9cf09b7a7f75abbb762eec070060e2471c302d0564d8880b1646965dba5d9388` |
| green | `deno task --cwd packages/fresh lint` | PASS | `2ec345d13e00676e6232a83d99c2a72be4d82db09031e2320ec6dd5c82b26e03` |
| green | `deno task --cwd packages/fresh fmt:check` | PASS | `a0b46534e402ce52d9259035eea8af5333e5f49a9f7f77cdfa3f73a5f39fd239` |
| green | `deno task --cwd packages/fresh-runtime check` | PASS | `9ff405c5f83c73b6bd3c50cb414c9b13e9f781bac20a4ee1d28b6fb4e7fd6406` |
| green | `deno task --cwd packages/fresh-runtime lint` | PASS | `91c5195a186192080c786efcd46cb207790344eb7d7c46271955f49fc4585369` |
| green | `deno task --cwd packages/fresh-runtime fmt:check` | PASS | `bed5655ca77042e649f0759d49f34883bd7dd2b3b89b453383e97be6defded6b` |
| green | `deno task --cwd packages/service check` | PASS | `f238c7b5d37156dbe1527306310f02740b1f41cf1758a9cfd3dd6322131c59f1` |
| green | `deno task --cwd packages/sdk check` | PASS | `45e1328297b6aa3a7a7820fec31a4fe086fb421096bf7f1edafcd9a8025788e3` |
| green | `deno task --cwd packages/logger check` | PASS | `093895b039a59554648ccb68a76943dbe5b34979edbc54676c756bb3070191eb` |
| green | `deno task --cwd packages/config check` | PASS | `9f374d9e4945e310d4eb1993654d6124bf3fa6269838306e9f173cb560010eb4` |
| green | `deno task --cwd packages/telemetry check` | PASS | `0c3a5fe33b1253a9370851e45815e40663019a6a92a3fb71904273b7a956a2bb` |
| green | `deno task --cwd packages/fresh-runtime test` | PASS | `86e0e355bd282adeb80ee8f13c94d6bd13fdbb77fd19cad425f40c10690ad879` |
| green | `deno task --cwd packages/fresh test` | PASS | `76b0000f31868807ba59d0e64ac3ef9f87279bb8d1822fe2b1fb4d3288832225` |
| green | `deno task --cwd packages/logger test` | PASS | `e24ecdc4f02f01ba02ce8b4b5e141355017dd5999dbf5c7ed0ef17f8048423ca` |
| green | `deno task quality:cli` | PASS | `75f121025b14b7cb1d6d13eae49648d47d52d5cd86d6dff0290852264281d1eb` |
| green | `deno task --cwd packages/config test` | PASS | `11c4887bc6565b70a5a25aaaac2d73235ff25b1e7e9e9c1f59a78c545a7fd86f` |
| green | `deno task --cwd packages/service test` | PASS | `eeeef4f557e0d187660287e711ca8ce7144e85a755e68e6c209661774e8ad627` |
| green | `deno task check:scaffold-provider-boundary` | PASS | `0a47d3218cad0898df008ec5c6e2ff61c1099718e8b09cbe8396c44c62101225` |
| green | `deno task check:scaffold-versions` | PASS | `3548515a89c601a99573dc114ac98f93d33718264db8579a1d1226dd1622db7c` |
| green | `deno task --cwd packages/cli/e2e check` | PASS | `af3849082a4ad67b0b82c53937af06209b87e510d26b954cd87647fa6265c7a5` |
| green | `deno task check:emitted-samples` | PASS | `4dbed0ec62fd172f40ed3267f9957420df05a6686391b9f85daa7ae5a9de13a4` |
| green | `deno task check` | PASS | `15ac41e48462b9b514451667e75741b90a14124e5e7aa357cbe6aa1b29146aab` |
| consumer | `deno task quality:cli` | PASS | `7f55912d5cc602555aba3cad8017aec80a1adcd8b01ad0ee4a79f04a7c3d667c` |
| consumer | `deno task --cwd packages/cli check` | PASS | `aa1b17f6f81cdf1e80ccf595c7f5f0541d902f5a348de1a9051e9699088da2be` |
| consumer | `deno task --cwd packages/cli/e2e check` | PASS | `f6ce99eeef20e901931d4173adb80a78b2b6d3d1eb0526f829b0c51059341f38` |
| consumer | `deno task quality:gate` | PASS | `f81369c9246ba284b6652e64d8fa8ab998a51bbc6052d1c7633b59d15cfecb9f` |
| consumer | `deno task check:emitted-samples` | PASS | `53db12cdeba6025b87a244b6cdb9eaae019c0794dc6000d29f36b96edb475be5` |
| consumer | `deno task check` | PASS | `ca65b556f6e19b11fab360c04985b979da71f4896e31077ed5e56c4e93c23303` |
| verified | `deno task quality:cli` | PASS | `774e6958c0f3736fdcc90a3324db30ee98a5ffa6acb06c0cbe04bf8849bfee0e` |
| verified | `deno task --cwd packages/cli check` | PASS | `2505e5f2e1b621fd303279d23fcad21b3bddb65ba79b78e49773ba1c046e76a6` |
| verified | `deno task --cwd packages/cli/e2e check` | PASS | `2a930bef53e0a104d9d7abd12bf5cc83aa157c7a42d10b81fbb37bbc030dbad7` |
| verified | `deno task check:assets-barrel` | PASS | `c55abb77319da110597c0aa04f500f9509d72793b4a3d905d29715ca8fdfc649` |
| verified | `deno task --cwd packages/fresh-runtime check` | PASS | `2563e77c286c80c2ef4c4a259c0fc4598070d7cab8bdd9525b09dc0136c6c24a` |
| verified | `deno task --cwd packages/fresh-runtime fmt:check` | PASS | `aac218dc8a4f418118464923fc4a179781769339883ab8a23da7590afbcbc9e2` |
| verified | `deno task --cwd packages/fresh-runtime lint` | PASS | `1cc682a470748b04a959e1b13b5ddf7fdb9a1b9a85b4aa3b1c387910a2070ae8` |
| verified | `deno task --cwd packages/fresh-runtime test` | PASS | `7f088e1b8b2fbfa3a6ea430380bd9b2c1a1bd1f96721e3364687f6e003f66b33` |
| verified | `deno task --cwd packages/fresh test` | PASS | `e4ce2ddcb1b114c0dcb3e6ad91cec3250a8f1de8adc903dd6f8f99290c8e7f12` |
| verified | `deno task quality:gate` | PASS | `30de077d1adae9188d2e909c20cf0fd9afeb96a72922e1e10fb5372a8b5fadc5` |
| verified | `deno task check:emitted-samples` | PASS | `036c909f2eb648de7d6c310fcf24978991497ece6a1ff16016d989a1a56eb7e8` |
| verified | `deno task check:scaffold-provider-boundary` | PASS | `e8c5646c4621431106284523b4ed499a66c28e4d36309f2dcb76111acdee820e` |
| verified | `deno task check:scaffold-versions` | PASS | `40f96eb70e48f5fecdad4a54aa118358438fc8d2ebecf88d8a4c075d2c0d6d92` |
| verified | `deno task deps:check` | PASS | `ad3e7b0540429e2f469a7897ac4e077b59dcb4b51dc979dc4f85d42b57109f72` |
| verified | `deno task check` | PASS | `5efde6442fbb054dac5c798fe29a6ad9c5e54cc83ef0f77a3567bd169e32314a` |
| carriers | `deno task check:netscript-jsr-specifiers` | PASS | `c3851ff73a92f19059d91424296e34d6e96a3e0bad8bb33c081f135bda756929` |
| carriers | `deno task check:publish-assets` | PASS | `c3a37d714010ff9c47d5e340890a2455d9850fdfd43b5a736a5222b74c69c7c4` |
| carriers | `deno task check:agent-docs-prose` | PASS | `805959d95216ea39f2ef647b4273adac69e35e72d1ffeef634c6dce62a5fd790` |
| carriers | `deno task check:mcp-export-corpus` | PASS | `ecf3f17eea66f84a9a1902e2acaeb7e703c72312b658c1b82bb1ba8f19427abf` |
