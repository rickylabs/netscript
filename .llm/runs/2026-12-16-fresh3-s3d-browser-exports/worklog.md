# RFC 0017 S3d follow-up · managed npm exports · #2808, #2803

Branch `fix/fresh3-s3d-browser-exports-local` starts at
`e3d6bca7606e878a1691181f9b5a774f3eff644f`, the preserved [S3d-2 tip](../2026-12-16-fresh3-s3d-2/worklog.md).
Implementation `c3fd5ebeb13d3a48c677e6a5d9ec891357dcf47c` has that single parent.
Seven implementation paths and two evidence paths. Local work only.

## Diagnosis

A standalone production build of the packed runtime failed in two ways on the base.
A Deno import map entry selected the Node ESM file through `import.meta.resolve`.
The MCP client imported the same dependency transitively and `createRequire(importer).resolve`
selected its Node CJS file. Returning either absolute path to Vite skipped package export
selection. The client guard correctly rejected `node:crypto`. Without its override the old
S3d fixture passed 232 tests, then failed its build with the same error.

Deno still selects the installed package. On the client the plugin asks Vite to resolve
the package's own name and subpath from that selected entry, preserving import kind and
skipping the Fresh hook during that lookup. Vite applies the environment conditions.
SSR retains its original Deno resolution. Local files, virtual entries, pinned Preact,
and server-only checks remain separate. A versioned npm alias for the server renderer
now hits the guard too. The [drift record](./drift.md) lists boundaries and lock changes.

## Independent reproduction and results

Ran Deno 2.9.8, TypeScript 6.0.3 and Chromium 159.0.8154.6 via Playwright Core 1.63.0.
Packed the clean base and implementation separately with `deno pack --output <archive>`
from `packages/fresh-runtime`. Extracted outside the workspace. The app had its own Deno
manifest and frozen lock, no installed node_modules tree, no fixture, UI or CLI imports,
and no resolver override. Nitro created its own output under node_modules/.nitro.
An observation plugin logged imports and the modules in each Vite environment.

| Input in the counter island | Base client, rejected | Fixed client | Fixed SSR |
| --- | --- | --- | --- |
| Default import mapped to `npm:pkce-challenge@5.0.2` | index.node.js | index.browser.js | index.node.js |
| `startAuthorization` from `npm:@modelcontextprotocol/client@2.5.0` | index.node.cjs | index.browser.js | index.node.cjs |

- Mapped the packed `./vite` entry to its emitted JavaScript. Materialized both npm
  inputs in the builder. Used Vite 8.4.1, Nitro 3.0.261103-rc, Rolldown 1.3.4, Preact
  11.2.0, preact-render-to-string 6.8.3, @prefresh/vite 4.0.2, magic-string 1.5.0
  and rou3 1.0.0. Ran `deno install --cached-only --entrypoint build.ts`, then
  `deno run --cached-only --frozen -A build.ts` with `createBuilder`, `fresh()` and `buildApp()`.
- Each corrected server ran from the emitted .output directory on loopback port zero.
  Chromium saw the server's `function 0`, clicked once, and saw `function 1` on the same
  element. No unsuccessful HTTP responses, page errors or console errors.
- A separate functional build generated a challenge on the server and another on a click.
  Each accepted its verifier and rejected a modified verifier. Another build loaded both
  5.0.1 and 5.0.2 in each environment and verified across versions. The resolved graph
  retained both versions and selected the proper export for each. No auth flows or
  external credentials were used.
- A synthetic scoped subpath with a nested browser condition failed against the base
  plugin. The committed regression now checks the emitted browser marker and calls the
  generated server route under both deno-server and node-server. Side-effect-only imports
  of internal server code, rou3, node:crypto and an aliased server renderer fail the
  client build. A separate import/require probe emitted both distinct browser markers.
- The package archives had 65 files each. Only UPSTREAM.md and src/build/vite-plugin.js
  changed. All eleven exported JavaScript and declaration pairs were present.

## Verification on the implementation commit

- Fresh runtime passed 50 member tests. Explicit `deno test --frozen --allow-all tests/*_browser.ts`
  passed another 10, including the render negative control. The doc-lint task checked all
  11 entrypoints. The authenticated upstream comparison covered ten existing groups,
  with the build change recorded separately in the upstream ledger.
- Fresh UI checked and linted 493 files each.
  The full Preact 10 member run passed 1,101 tests with zero failures and zero ignored.
  The exact 48-suite comparison passed 232 tests each on 10.29.8 and 11.2.0.
  The Preact 10 command in the member was `deno test --unstable-kv --frozen --lock=deno.lock
  --cached-only --allow-read --allow-env` with the paths in the retained tests file.
- `deno task --cwd packages/fresh-ui test:preact11` checked 324 sources, 13 exports,
  four CLI-installed files and the production fixture with strict isolated declarations.
  The fixture asserted the actual client and SSR dependency entries before tree shaking
  and the emitted Preact, compat and hook modules. The bundled outputs excluded React.
  Harness lint and formatting and standalone `registry:embed:check` passed.
- The CLI ran `ui:add button` in a temporary project using the frozen workspace.
  In Chromium the copied Button and catalog Badge survived hydration. LiveQuery insert,
  Query refetch, A2UI updates, Dialog, Sheet, Drawer, the nonmodal control and two-origin
  MCP sandbox passed. The guest could access neither cookies nor the parent DOM. The
  same-origin frame stayed blocked. No browser or host configuration changes.
- A separate frozen, cached-only run of add-ui-command_test.ts, registry-deno-json_test.ts
  and ui-install_test.ts passed 23 CLI tests. No full CLI E2E, release, S4 or host work.

## Local evidence

Raw data is in `.llm/tmp/fresh3-s3d-exports-c3fd5ebeb/`. The retained `replay.sh` builds
fresh external apps from the two archives and the inputs under `repro/`. It passed again
in a new scratch directory with CHROMIUM set to the local Chrome for Testing shell.
`verify.py` checks graph selection, file and lock identities and test parity.
`hashes` holds the SHA-256 list. Run `sha256sum -c hashes` there to verify the logs.

| Retained evidence | SHA-256 |
| --- | --- |
| `base` | `c9c7d36315fda46258ceb9a0f7e13d4256c7a4647f6ee4cd7d07df05e7d0fb53` |
| `final.tgz` | `8f3fc71749016ec01c34eae86572c9497b2cab4d44f9e6e9c2c54c9b429d39f9` |
| `before-mapped` | `9d5f089eac9e6be8f38510c4addfbaef1bdd337339d7c768f00b264b75525cd8` |
| `before-transitive` | `cd299ced3178aec2bad5efdb87c2933b6d2eed94765683daa9dbd2d9d9bc62bc` |
| `before-test` | `7307202caef38db6c48b6b99552b36650f522c9e0f05ad26fb1292668800b9a5` |
| `ui-without-alias` | `0a83e70aabe7ff832f101f6c916706d92db6b2a22bd3832fe0c0c6303a02827e` |
| `final-mapped` | `fcf55bed51d059227cc033a5369df59848a42e03349d6789896a4eb0be07e795` |
| `final-transitive` | `8ef526b30c7b2a79ee255f4279a3b8a276db12598a6560c3cd08ae51d3d4a5f6` |
| `function-live` | `5c807a6a03e51ae104beb094952cded5e6f15a6aafc3295a249b7b70538ccafc` |
| `versions-build` | `6e1f0d5918e189be7aa9dd95eaa83a6bc72c26638f91c54010b105645ca6de6d` |
| `ui10` | `8a9597940021d7a0605210d5d1c327a18add42552fe2a2693b7537e0c1340bb1` |
| `final-ui` | `6fe5071408db5999f4b93f96c216d3856cbb30b61e3285e8ed3f603974c39489` |
| `rt-browser` | `3201b80d2783b6f84e30cf63c4fa33c31b9caff9f5dc3efa996f1220c7d62822` |
| `cli` | `065182953b948c2aa77a0f83f4f0ddb0fb67411c1faaf8c74cecba1b0a3bd06a` |
| `verification` | `aab4d2513e661b60e89588aee729c937579b03e5275b34ec6703e0d6fb3523f1` |
| `replay` | `db4bcae4592da09145960b22171b0c98f378b04e7748d7632cc773fcf54f6fc0` |

## Gate receipts

All fourteen requests used the implementation as both requested and actual Git HEAD.
Verified exit codes, invocation IDs, working directories, terminal outcomes and distinct
canonical request hashes using the repository gate contract via the local `receipts.ts` helper.
The local JSON directory is `.llm/tmp/gate-receipts/fresh3-s3d-exports-c3fd5ebeb/`.

| Command | Exit | Receipt request hash |
| --- | --- | --- |
| `deno task --cwd packages/fresh-runtime check` | 0 | `abcf348cf0edbe28fed319fa30367e7ce45bafbef95c9a18f88033472a25a1a2` |
| `deno task --cwd packages/fresh-runtime lint` | 0 | `5e5ac90f09d5ff6d4277e36d402619529112c95292b4c87cf720c031b2bb2f99` |
| `deno task --cwd packages/fresh-runtime fmt:check` | 0 | `ace267e17d907e2b22952f31eff3cda6cb3c410a602bee8757e67656a7015ecd` |
| `deno task --cwd packages/fresh-runtime test` | 0 | `da8a079edda578cf56cab46e3e32755714db5695e8c35268e2198bf3619ce68b` |
| `deno task --cwd packages/fresh-ui check` | 0 | `d9ac37acef291d9691432bebe7a388c296e3953a1a79d490c124e4d7062ebdea` |
| `deno task --cwd packages/fresh-ui lint` | 0 | `e3ee466a9effa5dcc7e01413ace772e2714ec1252390ec6f1ef3a9129b3c6b3a` |
| `deno task --cwd packages/fresh-ui test` | 0 | `e0030f0e3813afd8541b32fbf0000a916b4d800ce0d12f9e031bb8258a099d6c` |
| `deno task --cwd packages/fresh-ui tokens:check` | 0 | `6b8b4023b9336aa83c11e5ca626c5408e8b933ef3b678381efa2493282d39bd3` |
| `deno test --no-lock --allow-read --allow-write --allow-run .llm/tools/validation/fresh-ui-quality_test.ts` | 0 | `1182f6b76560e1fb0e2a3496fdc2f7b5f17bdc6f1f0dba2f2e1c6c0f77728de0` |
| `deno task check:assets-barrel` | 0 | `00c4ba7048830c96c23aedf3cf287c615dbd7ced1cffff64473774246e37a6c0` |
| `deno task check:mcp-export-corpus` | 0 | `ec2b2a6613ba3c7153df96359ef7c3a4664e15b866eb5147c22e7bb64f0fd346` |
| `deno task quality:gate` | 0 | `4a97ec9fa890afb649959775fe5de8007c55215834ff854de66831ab46675867` |
| `deno task check:publish-assets` | 0 | `5d5ea0e8c212c6b7ee8a93141ae8ed3a2d69956c1325a57d8014286451800d3d` |
| `deno task publish:dry-run` | 0 | `d471b12600f7e5ca6c0a568470d4edc0a7f347bb879bf3e1fa5b727be5a29d35` |

## Integrated S3 on the corrected runtime

The 20 local commits from `bcc769980` through `c3f12ccbb85a743833589214696fe4aef02e23e9`
retain the topic boundaries of S3a, S3b-1/2, navigation, S3c-1/2 and S3d-1/2.
This log update is separate. The existing S1a fixes are ancestors, so the two
temporary merge commits in the initial stack were unnecessary. The runtime part
of the conditional export repair already runs in S1c. Only the fixture part was
needed here. I checked the resulting Fresh UI and compatibility fixture trees
against `01e626641` with git diff. Both comparisons were empty. The shared CLI,
runtime, root manifest and primary locks are unchanged from integrated S2.

The frozen Fresh UI suite passed 1,101 tests with no failures or skips.
The same 48 suites passed 232 tests each on Preact 10 and 11. The Preact 11
check covered 324 sources, 13 exports and four files installed by ui:add.
The production browser fixture passed hydration, query updates, keyboard
and modal interaction and the two-origin MCP sandbox. The client resolved
the browser challenge module and SSR resolved the Node module.
Member check, lint and registry embedding passed. The following receipts
were verified against the implementation SHA and canonical request hashes.

- `quality-gate`  `256a65f3cb3c058195fde975e5962e360bf392277ae6a86cbb1327e2f27ddec5`
- `assets-barrel`  `e29631a902e17e577e9c6f56fca127ffd614fe0b751d132fb21be41096d6bf50`
- `deps-check`  `d045a7af427b1daa56090b610fdda4c4980bc7a5721886c5a86770103dd2bc2a`
- `mcp-export-corpus`  `faf84c38997ccf3f030451784f935bcfcf519fafbf8eb8bbea01e9b4b489ae5a`
- `fresh-ui-tokens`  `5811802556f58316e54ee9fd04009ff2da3135cb96fb960d1a3eba8e0f1d814d`
- `fresh-ui-lock-regression`  `c2569369a2fb05591ef2d1c4cf3d5fa694bd4c265711222791f7c579878ffb60`
- `publish-assets`  `510a0ae065b63958a969a2e85ff2244f747dc1082d91d0553dbacfb768951d26`
- `publish-dry-run`  `49acb7698654b95d66cb4102b8ce0649e1c7eec55fcb503f93a69276dafb3935`
