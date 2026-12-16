# RFC 0017 · S3a · #2808 (partial) · 2026-12-16

## Local scope and inputs

The isolated `feat/fresh3-s3a-local` branch starts directly at the parent's S2 log
`2584589c4a92f3b2ef764de209b3a59dc86afcd8`. The implementation and generated assets are
`a109e4dd0e6d98dbcf9e5edd42f0adde4bc70a87`. Its parent retains the native history fix
`3c603a8b93e7f2b48a418d1d1f7c1ebcd56f394c`. The following commit adds only these two
records. Remote `next-fresh3` remained at `78791d87fc99ffa98bfbf4e2556ac4ed44437ea0`
on both reads. No remote changes or release operations.

Fresh UI is archetype 4, DSL/Builder. The existing package entrypoints and registry
copy-source boundary stay in place. [Drift and follow-on work](./drift.md) explains why
the dual-compatible A2UI and MCP Apps declarations need no edits, why the sidebar
still uses native lists and how the data-grid contract evolved.

Deno 2.9.8, TypeScript 6.0.3, V8 15.0.245.2-rusty. Fresh UI, AI, SDK and themes are
workspace version 0.0.11. Fresh UI keeps its own frozen lock and the existing
`npm:preact@^10.29.8` map. Root and member manifests and locks have zero diff.

| Active dependency | Frozen member | Isolated probe |
| --- | --- | --- |
| Preact, hooks, JSX runtime | 10.29.8 | 11.2.0 |
| preact-render-to-string | 6.8.3 | 6.8.3 |
| @preact/signals | 2.11.4 | 2.11.4 |
| @preact/signals-core | 1.14.5 | 1.15.0 |
| @modelcontextprotocol/ext-apps | 2.0.4 | 2.0.4 |
| @modelcontextprotocol/client and core | 2.4.0 and 2.3.1 | 2.5.0 and 2.5.0 |
| Zod 4 | 4.6.7 | 4.6.7 |

Checked `deno info --json` on `tests/consumer-render.test.tsx` and
`tests/a2ui_surface_renderer_test.tsx` for both graphs. Each active npm module list
resolves one Preact, including hooks and JSX runtime. The selected signals and SSR
packages each have an edge to that exact Preact instance. Counting all records in
`npmPackages` would also count inactive workspace versions. The isolated probe uses
cached resolution outside the checkout. Its transitive differences above are
observations, with no corresponding catalog or lockfile changes.

## Dual-graph evidence

| Check | Frozen 10.29.8 | Isolated 11.2.0 |
| --- | --- | --- |
| 88 scoped source files plus mod.ts, interactive.ts and primitives.tsx | 0 errors on both revisions | 159 errors on S2, 0 on S3a |
| All 13 declared entrypoints including contracts.json | Pass | Pass |
| Focused runtime, sidebar, consumer JSX, grid and catalog tests | 76 passed | 63 passed |
| Five negative assertions with directives removed in throwaway copies | Five expected errors | Five expected errors |
| Strict null and inferred return controls | TS2322 and TS9007 | TS2322 and TS9007 |

The 13 additional tests on Preact 10 come from the notification inbox integration
module. Its imports reach unported registry controls. On 11, including that module
hits 18 errors in eight registry files. The scoped test run keeps the notification core
and native feed/article checks. The unchanged member suite covers all integrations.

Consumer tests render Dialog, Sheet and Drawer with native default dialog semantics,
and both Dialog and Sheet with explicit alertdialog and aria-modal. Grid markup
preserves native table, row and link semantics. Text and datalist search inputs retain
the combobox role. Removing only the five new expect-error comments produced
TS2322 twice for dialog and sheet roles, TS2353 for a row link role, TS1360 for
mixed row activation and TS2322 for a checkbox combobox on both versions.
Transpiling the 24 production files at S2 and S3a with Deno's experimental
`transpile --unstable-kv --lock=deno.lock --frozen --source-map none --outdir …`
gave 24 byte-identical JS pairs. The sorted JS digest manifest has SHA-256
`4c7f269289adadd13a5ad16820584971893c9e9f713ac85a07b9275c9a376479`.

On 11, loaded the named root, interactive, A2UI and MCP Apps exports and confirmed
all 18 basic catalog entries. The two RFC 0014 suites passed 12 selected SSR, policy
and transport tests with 8 DOM tests filtered. The separate unfiltered run reported
11 passed and 11 failed including two uncaught failures and four cancellations.
All seven thrown errors were `TypeError: n.remove is not a function` at the
Preact 11 utility calling the S3d minimal DOM fixture. Isolated reruns confirmed the
same failure on the interrupted transition, guest write and verification tests.
The selected SSR check includes all 18 basic components, Fresh UI and McpApp.
The S3d browser matrix and complete Preact 11 certification remain open.

## Replay of the isolated control

Run from the repo root. Repeat with the S2 revision for the baseline. The scratch
workspace retains the real package sources and compiler settings. Only its workspace
membership and Fresh UI import map are adjusted. Leave the checked-in maps alone.

```bash
probe=$(mktemp -d)
rev=a109e4dd0e6d98dbcf9e5edd42f0adde4bc70a87
git archive "$rev" deno.json packages/{ai,contracts,fresh-ui,fresh-ui-themes,plugin-streams-core,sdk,service,telemetry} | tar -xf - -C "$probe"
cd "$probe"
python3 - <<'PY'
import json
from pathlib import Path
root = Path('deno.json')
config = json.loads(root.read_text())
config['workspace'] = ['packages/*']
root.write_text(json.dumps(config, indent=2))
member = Path('packages/fresh-ui/deno.json')
config = json.loads(member.read_text())
config['imports']['preact'] = 'npm:preact@11.2.0'
for version in ('^6.8.3', '^6.7.0'):
    config['imports']['npm:preact-render-to-string@' + version] = 'npm:preact-render-to-string@6.8.3'
member.write_text(json.dumps(config, indent=2))
PY
cd packages/fresh-ui
find src registry -name '*.ts' -o -name '*.tsx' | sort > "$probe/all"
grep -E '^(src/(presentation|runtime|a2ui|mcp-apps)/|registry/(islands/SidebarToggle|components/ui/sidebar-shell|lib/sidebar-navigation)\.tsx)' "$probe/all" > "$probe/scoped"
options=(--unstable-kv --no-lock --cached-only)
deno check "${options[@]}" $(cat "$probe/scoped") mod.ts interactive.ts primitives.tsx
deno check "${options[@]}" $(python3 -c 'import json; print(*json.load(open("deno.json"))["exports"].values())')
deno info --no-lock --json tests/consumer-render.test.tsx > "$probe/info-ui.json"
deno info --no-lock --json tests/a2ui_surface_renderer_test.tsx > "$probe/info-a2ui.json"
perm=(--allow-env --allow-read --allow-write --allow-run)
deno test "${options[@]}" "${perm[@]}" tests/consumer-render.test.tsx tests/data-grid.test.tsx tests/runtime/{_internal,accordion,action-menu,combobox,dialog,drawer,popover,tabs,tooltip} tests/registry/components/ui/sidebar-shell.test.tsx tests/a2ui_catalog_compiler_test.ts
suites=(tests/a2ui_surface_renderer_test.tsx tests/mcp_apps_frame_and_policy_test.tsx)
deno test "${options[@]}" "${perm[@]}" --filter '/AP-24|SSR renders|enforces maxDepth|chrome preserves|Declarative McpApp|resolveEffectiveMcpAppGrant|McpApp policy hardens|HtmlWidgetFrame is disabled|McpAppFrame wraps all states|OriginCheckedPostMessageTransport/' "${suites[@]}"
# Both commands below are expected to return nonzero until the remaining shards land.
deno check "${options[@]}" $(cat "$probe/all")
deno test "${options[@]}" "${perm[@]}" "${suites[@]}"
```

## Repository verification

In the normal member graph, use `--lock=deno.lock --frozen` in place of
`--no-lock`, include all of `tests/runtime` in the focused run and run both RFC
0014 suites without a filter. The frozen scratch control needs the original root
workspace and member deno.json and package.json files, including CLI E2E. A reduced
workspace triggered the frozen lock guard, so the Preact 10 negative control used
the complete manifest set. No lock was relaxed. The negative tests used copies of
`tests/consumer-render.test.tsx` under the same relative directory with only the five
`// @ts-expect-error` lines removed. A separate compiler control assigned null to a
string in an exported function with an inferred return type.

Local raw probes, dependency graphs and diagnostic transcripts are indexed by
`.llm/tmp/fresh3-s3a-a109e4dd0/inputs.sha256`. The receipt directory is
`.llm/tmp/gate-receipts/fresh3-s3a-a109e4dd0/`. All recorded gate commands ran at
the implementation SHA. The member commands use `--cwd packages/fresh-ui`.

| Gate | Result | Receipt request hash |
| --- | --- | --- |
| `deno task --cwd packages/fresh-ui check` | PASS, exit 0. 487 files in 5 batches | `04a828e39f9344c96b949ad916be339e792a9e9e6d90a2c67eae5576293cc76e` |
| `deno task --cwd packages/fresh-ui lint` | PASS, exit 0. 487 files in 3 batches | `ccac26274c4093a5213fac85452891a9a2505d26ca9021ae9e61165bbc231be9` |
| `deno task --cwd packages/fresh-ui test` | PASS, exit 0. 1,084 passed, 0 failed, 0 ignored | `0ae805b755ac9948ee8b5c3cf7002164d5798d943a0745b95fa5e5dfb797f8fb` |
| `deno task check:assets-barrel` | PASS, exit 0. No regeneration diff | `066ed5aa42c8d738649847ce5851f0101c9b69f71b5347e7db3e965455e771c8` |
| `deno task check:mcp-export-corpus` | PASS, exit 0. 47 packages, 396 subpaths, 11,752 symbols | `13abed47806e65ff4b7f14670721e1673e661fbb8fa20002af3b4a5a287cbb85` |
| `deno task quality:gate` | PASS, exit 0. Includes architecture and dependency checks, advisory warnings remain | `7937c3c7ab985d166aa103dcf76d48108d406859cabd388f6e6fd8b2679d4a8c` |
| `deno test --no-lock --allow-read --allow-write --allow-run .llm/tools/validation/fresh-ui-quality_test.ts` | PASS, exit 0. Five passed | `faac04863425fa7c5d05d871f38bcb9bb9e118a116c3efbcd4f6a19d3e228f4b` |

`deno task --cwd packages/fresh-ui registry:embed:check` passed independently
and during the assets check. Scoped `deno fmt --check` passed all 25 edited
non-generated TypeScript files. The frozen member `deno publish --dry-run`
exited 0 without uploading. The extra combined `deno doc --lint --lock=deno.lock --frozen`
over all 12 TS and TSX exports exited 1 on both revisions as detailed in the drift
record. No waivers were used.

`deno task gen:assets-barrel` and `deno task gen:mcp-export-corpus --allow-dirty`
generated the outputs before committing. The checked MCP payload SHA-256 is
`bf270c61d6b2a61ec7bd76e3b302f63d15e8059b945109696715988619c4d538`.
The source registry barrel has file SHA-256
`4b855a66e805844c32215791696297e6629c284945942a2e213407fc97789223`.
The unchanged inner JSON embedding has file SHA-256
`dac0a3790968ce3909fea18fc667d0f241d5c4736006591b61860e275a145570`.

The local implementation can be reverted as one commit, including both generated
changes. No migration of host applications or dependencies occurs here. No Docker,
shared benchmark, CLI runtime E2E or browser certification was run. These results
apply to S3a only.
