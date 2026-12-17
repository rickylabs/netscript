# RFC 0017 S4b · Fresh fixture and runner consolidation

Local `feat/fresh3-s4b-local` work for part of #2809 under #2803. Starts directly
at S4a `b370374936b11209ca4e69cead65841a618a279e`. The separate S2 client and
server follow-ups are outside this ancestry.

| Step | Git HEAD | Paths | What changed |
| --- | --- | ---: | --- |
| base | `b370374936b11209ca4e69cead65841a618a279e` | 0 | Reproduced 9 failures in the shared workspace |
| fixtures | `da6313f3daa3804f1cce6b68746fc93c97bc04e1` | 21 | Nine fixture entry points, nine Vite configs, a shared helper, peer regression and deletion of the telemetry stand-in |
| runners | `235a0492d5841a3aceff1751d05f9c7df36171ea` | 8 | Both shared helpers, five browser runners and the defer bundle test |

The two steps overlap in `tests/_fixtures/vite-runtime.ts`. All 28 distinct
implementation paths are under `packages/fresh/tests/`. Two evidence files
follow in a separate commit. See [drift and controls](./drift.md) for the three
paths beyond the RFC estimate and the remaining cutover constraints.

Use Deno 2.9.8, the checked-in workspace, @playwright/cli 0.1.17 and Chrome for
Testing 159.0.8154.6. The browser executable, daemon and socket locations,
temporary files and headless sandbox setting were scoped to child processes.
Both browser gates used the same eight-file member task. No member exclusion,
installation, temporary import map or replacement lock was used for the S4b runs.

## Reproduction and validation

- With the S4a source and only the new test present, the peer test failed on the
  renderer's SSR import. At the fixture commit, both the regression and the real
  defer build passed. Repeat from `packages/fresh` with
  `deno test --unstable-kv --frozen --cached-only --allow-all tests/_fixtures/vite-runtime_test.ts tests/defer-island-client-bundle_test.ts`.
- Checked all 27 surviving changed TS/TSX files directly with
  `deno check --unstable-kv --frozen --cached-only`, `deno fmt --check` and
  `deno lint` without a slow-type exemption. Derive those paths with
  `git diff --name-only --diff-filter=ACM b37037493 235a0492d -- packages/fresh/tests`.
  This includes fixture configs and browser runners outside the member check.
- The MCP export corpus still reports 47 packages, 396 subpaths and 11,753
  symbols, digest `b6a9e6626952891817eda445f3abbf057c1965278f7719d473d39dce34692d40`.
  Asset generation left no tracked changes. Dependency and quality gates passed
  with existing warnings including default exports and isolated reference workspaces.

## Results at the runner commit

The member suite passed 382 tests with six steps, including the new resolver
regression and the real defer build. The focused frozen pair passed again.
The defer test still checks exactly one island, its client entry flag, its
defer metadata and the emitted `partial-miss` policy.

The eight browser files passed all 11 cases in 2m56s. Both Query snapshots
reported `main`, a Query client, hydration and interactivity. The old snapshot
refetched once and the fresh snapshot did not refetch. The navigation cases
covered native form redirect, superseded partial responses, generated routes,
an interactive route-local island and one cache-miss defer swap. The three
built fixtures verified real worker updates and teardown, route hook stability
and modal behavior. EventSource termination and two-origin MCP isolation
remained green.

Full stdout hashes in the gate receipts are
`03dcb754f9763494f351b8855110ac2d054228204d85026cd023dd8c8c0d47c6` for the
member tests and
`890fdcaa857a7a38b88094c8c5d5ad97c8061601a38071da88e781fbfebcb6cc` for the
browser tests. The latter still emits Deno's legacy abort warning in the MCP
test. No abort behavior was changed here.

## Gate receipts

Raw receipts are local to
`.llm/tmp/gate-receipts/fresh3-s4b-<step>-<9-char-head>/`. Recomputed SHA-256
of the gate contract's `canonicalRequest` for each invocation. Verified unique
hashes, requested and actual Git HEAD, invocation ID, cwd, outcome and exit
code. The first failure is the preserved negative control.

| Step | Command | Result | Receipt request hash |
| --- | --- | --- | --- |
| base | `deno task --cwd packages/fresh test:browser` | FAIL | `a360f56e98382b152c4c7d2ba0a42d1d95bd8f97f1ef364a7881696d1b5b84b3` |
| runners | `deno task --cwd packages/fresh check` | PASS | `1a5bba3012ca8eb46f8edf65339ede65f1745c57e46358717fff8689dc1eeed5` |
| runners | `deno task --cwd packages/fresh lint` | PASS | `1cc7207dd10f1f32043443cd298b74aed831c6ccfe23ea637f0bbdf7773c3a4e` |
| runners | `deno task --cwd packages/fresh fmt:check` | PASS | `fb2d138fe57b894af1f44dc0c999b1ad565e56da9137231d8b1b9838bcf1b994` |
| runners | `deno task --cwd packages/fresh test` | PASS | `ce81d8e0b011fb82a32fdf627ac53d4ffcab8a34c2f3890a08c61dc40a2d5a98` |
| runners | `deno task --cwd packages/fresh test:browser` | PASS | `d92561d43276a3c931d6688d94a801283572227f7d5b3f05b63654ce9a71daa1` |
| runners | `deno task check:mcp-export-corpus` | PASS | `179f9aa949da745dadf9a746171210b807ebb91a34a38fcd76c7eb7a3731ddf2` |
| runners | `deno task check:assets-barrel` | PASS | `cb26762db73593fbaec6f7605e313cbf3f96b141ab297d2748beeeb9666926a2` |
| runners | `deno task deps:check` | PASS | `bc52de347aa2a85e454621f3e3ad38b2a5088af03ac9fce2f1fe3de02abd0c6c` |
| runners | `deno task quality:gate` | PASS | `84913dbb180986e78f90a2b32d49b1bf6f91316ebda0f9ed7ea6cab593498c61` |

## Additional checks

Ran the same peer comparison against each of the nine actual Vite configs
under `deno eval --frozen --cached-only`. For each config, start Vite with
middleware mode, watching and HMR off, and dependency discovery off. Use
`app.tsx` when present and otherwise `main.ts`. Repeat the test's two
environments, four owners and four subpaths. Close each server in a finalizer.
All **288** IDs matched. Each fixture produced the same 32-line transcript,
digest `c16f8a79693fc66aa7e56d4ead50d5ca89ee57c0054ae7dbb896f440472b9b99`.

With the Query fixture as cwd, ran
`deno run --frozen --cached-only -A vite --config vite.config.ts --host 127.0.0.1 --port <free-port> --strictPort`
with `DEBUG=vite:resolve` and fetched `/?hydrationNow=1775000000000`. The HTTP
200 body had 803 bytes with the island, server snapshot and interactive control.
The [S4a shared-workspace trace](../2026-12-16-fresh3-s4a/drift.md) returned
15 bytes. A separate frozen, cached-only run of the modal browser test also
passed with its private production build outside the workspace.

For the four production fixtures, used Vite's `createBuilder` with the real
config, a private output directory and a post-build `generateBundle` observer.
For each environment, collected the distinct module IDs from all emitted
chunks. Every output contained exactly one Preact core, all Preact files came
from 10.29.8 and no chunk contained an unresolved `catalog:` module.

| Fixture | Client modules | SSR modules | Core count per environment |
| --- | ---: | ---: | ---: |
| db-collection-browser | 4 | 4 | 1 |
| route-purity-browser | 4 | 4 | 1 |
| fresh-ui-modal-browser | 3 | 3 | 1 |
| defer-island-client | 3 | 3 | 1 |

Counts include Preact core, hooks and JSX runtime. The two four-module builds
also use compat. Vite emitted warnings for existing TanStack AI peer ranges.

## Local evidence digests

The following focused transcripts are under `.llm/tmp/fresh3-s4b/`. Keep the
probe results separate from the gate receipts. The root lock digest remained
`696cf36ab3a7285ce9adee90b07d3c90a167683ee37bf466a4edbd2e3b876161`.

| Transcript | SHA-256 |
| --- | --- |
| `red-peers` | `a7e553c6d9b1fb82b7fdeeaea130e5d2893184b6e30788354e659ca3aeca8ae9` |
| `base-resolutions` | `968c67ecf79bb2bd264e42d67030d716ce6c379b65ededa6acdecf1a469485cf` |
| `stage1-check` | `20b84c7fbce1255bd70245c92a32b70b6be588fbaa27dd2fd783bf9dc4397aca` |
| `fixture-scope` | `b57db9ca43e53cf6b67cf7c2120276c0ed2e0549b8f9a891de68a41b3dc73d18` |
| `step2-check` | `d1325c339f16e5b5173d84f9aed85a59c7e27433c10d03ccb72164371200366a` |
| `verified-focused` | `0047cfc5a1a4fa7a1ae2b857cdd338570e6b0c25940fc07f4155f81693a08bee` |
| `verified-query` | `2e772f331f5be5cb96886de5f547e92e1f9f51e1e3c269ca4b97bcaee3df0050` |
| `external-modal` | `826d8c06f695cadb2397aee20f0a0b61e629e217f491075fcf21c8f83e24d169` |
| `comparison` | `361e8e96cb8c633b9f1550e5a971e4e6acf2b36a857b7a0739480c377874de86` |
| `verified-db-collection-browser.json` | `cdc28152a81eaea6398aa788d9414a2fa9d545006c9465b7bd643621d9ad649c` |
| `verified-defer-island-client.json` | `0b7f6fc1d84f97984b339b8e2c0c33be7c6f4be5bc7ce55c4bf618278d76cd08` |
| `verified-fresh-ui-modal-browser.json` | `b976abeb60dedeab149e9b17c690165d7fbc6c3b8726cc858ecd71510c7bcd29` |
| `verified-route-purity-browser.json` | `cdc28152a81eaea6398aa788d9414a2fa9d545006c9465b7bd643621d9ad649c` |
| `audited` | `c4ce8ac180313eed268bffca1d1f6b96cdef7d3759c3b2d8033e895295f797ee` |

## Integration on the corrected S2 and S3 stack

The local S4a tip `d76581589` follows `56e236048`. S4b follows it at
`7d08e4b782307033b365d8713b10bc4a933cec36`. The integrated Fresh tree matches
the original `a661b090b` tree. The runtime, Fresh UI, CLI, root manifest and
locks remain unchanged from the corrected base.

At this integrated commit the Fresh member check, lint, formatting, 382 tests
with six steps and the publish dry run passed. The shared workspace browser
task passed 11 tests in all eight files using Playwright CLI 0.1.17 and the
headless Chrome for Testing executable. The launch options used the same
process-local sandbox setting as S4b. The Fresh 3 runtime was present.
These results cover both steps together. The catalog cutover remains separate.

Recomputed request hashes against the implementation and execution commits.

- `quality-gate`  `beb75197fda5bd0bd953a9fec2aadcfed3a4cb78aeda327142daced23321dbbc`
- `assets-barrel`  `23f1c3f645fdc16935687cbff08801158e021147143440047d92875eb94c8078`
- `deps-check`  `e6c77297e8ce43de8c6302653fa3c57b0228bbc9f2a848705f626fb39c63cd7b`
- `mcp-export-corpus`  `0d46cb8a0b8c9fcdd172bae93e291adf2329403a1f2d3d024af1f93eace920e3`
- `fresh-browser`  `315f696e8879dcc0d03861369ada6695303319b6d2a16a69b3e99856b50a19a0`
