# RFC 0017 S3b-1 · #2808 (partial) · 2026-12-16

## Inputs and drift

The local branch `feat/fresh3-s3b-1-local` starts at the requested integration
`82a4c632a38327fb59da6d43d870cd10c156acc8`, with parents
`dae14ef8f2fef2d5ac46dbd8f880e04096106787` and
`86b6b59d089dfb8899c313d8839ed16da234242e`. The implementation and generated
registry are `417fcee9858f3ab8c3b22c1a0f5bedf5607ee09b`. Across both commits
there are 23 paths, comprising 17 UI sources, two tests, one generated file
and three records. Fresh UI stays at the existing DSL/Builder package boundary.
No exported entrypoints, catalogs, locks, versions or CSS changed.

RFC §4.1 counted 259 source files and expected 24 JSX files plus the status
banner in S3b. The current 324 TS/TSX files under `src` and `registry` include
42 roots from alert-dialog through flow-diagram. On Preact 11 the integrated
baseline matches the saved S3a diagnostic set exactly. In range, 34 files
have 56 errors. This requires two steps to fit the path limit. Counted errors
at their source location separately from diagnostics pulled in by imports.

The first 21 roots group Button and ButtonGroup with alert-dialog, alert,
aspect-ratio, attachment, attribute-chip, avatar, badge, breadcrumb, card,
citation-chip, collapsible, data-table, desktop-dialog, desktop-notification,
desktop-tray-menu, desktop-update-prompt, desktop-window-chrome, detail-layout
and empty-state. Button links own href and client navigation. Disabled and busy
links lack destinations. Real buttons retain form attributes and native types.
CitationChip uses native button attributes and reserves its fixed type. Its
role key is addressed with the other native control restrictions in S3b-2.
The existing dialog contract already supports alertdialog. Both desktop update
branches now use polite status divs. The other 16 transpiled sources are
byte-identical to the baseline under `deno transpile --unstable-kv --no-lock
--source-map none`. The banner diff changes only the opening and closing tags.

## Graph checks

| Preact 11 scope | Baseline errors | S3b-1 errors |
| --- | ---: | ---: |
| First 21 roots with dependencies | 21 | 0 |
| Second 21 roots with dependencies | 42 | 41 |
| All 42 roots with dependencies | 62 | 41 |
| Locations within those 42 sources | 56 in 34 files | 35 in 17 files |
| All 324 sources | 141 in 86 files | 120 in 69 files |

[Baseline](./baseline.tsv) and [residual](./residual.tsv) list exact location and
diagnostic code. All 21 removals are in scope. No additions. The six extra
dependency errors in the range check come from kbd, spinner, skeleton and
registry/lib/section-navigation. Subsequent steps own the remaining work.

Deno 2.9.8 and TypeScript 6.0.3. Used the [S3a reproduction](../2026-12-16-fresh3-s3a/worklog.md)
with the revisions above, unchanged compiler settings and no edits to S3a probes.
The actual member uses `--frozen --lock=deno.lock`. For the second graph a
temporary archive uses only the eight workspace packages from that reproduction,
`preact` mapped to `npm:preact@11.2.0` and the two SSR ranges mapped to 6.8.3.
Ran `deno check --unstable-kv --cached-only` with the member lock or isolated
`--no-lock` on the root lists above. All 42 roots pass on 10.29.8. All 13
declared exports pass on both versions.

Checked active `deno info --json` modules for button-contract and alert-dialog.
Each graph uses one Preact including JSX runtime and hooks, 10.29.8 or 11.2.0.
The renderer 6.8.3 and signals 2.11.4 point at that same Preact. Signals core
resolves to 1.14.5 and 1.15.0 respectively. Both use clsx 2.1.1. The frozen member
uses tailwind-merge 3.7.1 and the isolated graph uses 3.7.3, verified in the
S3b-2 evidence pass. No dependency edits in the checkout.

Ran `deno test --unstable-kv --cached-only --allow-env --allow-read --allow-write
--allow-run` with the same lock options on button-contract, desktop,
citation-chip, avatar and data-table under `tests/registry/components/ui`.
18 passed on each graph, including negative type assertions and SSR checks for
form forwarding, destructive action and cancel state, alertdialog labeling,
status roles and Fresh navigation. No whole-suite Preact 11 result is claimed.

## Gates at the implementation commit

| Command | Exit | Receipt request hash |
| --- | --- | --- |
| `deno task check:assets-barrel` | 0 | `57b0a8967b965e4b4e25639b740c1dfeb2efaf133d4fb46a2ceb04095615dbdd` |
| `deno test --no-lock --allow-read --allow-write --allow-run .llm/tools/validation/fresh-ui-quality_test.ts` | 0 | `e5a8f97a8892f33f860cf0e29b6b2824cb0cdf424f7ed17d6040e2d0ba23db19` |
| `deno task check:mcp-export-corpus` | 0 | `8d6e3615318d7be00bfaa6dc73ff60d57415bd39a067b4e35bbb23e62346fdb2` |
| `deno task quality:gate` | 0 | `572c88765582e73188f8b72652d5d10e83bf12bbc44c5f1aa3b267852bfcf865` |
| `deno task --cwd packages/fresh-ui check` | 0 | `e0bad894604bb369c46bc236bd4cc76f7139f12366db493acfc0a8a9f4a3c468` |
| `deno task --cwd packages/fresh-ui lint` | 0 | `ca850f8f653ba8bd93c6f5ecfc2a2b1cb282e20aeae4919d7d6b7d160f9c7b4b` |
| `deno task --cwd packages/fresh-ui test` | 0 | `76771cad7b803b2c4d38f77d608bd1193e242caf506b4f39f874c84c1c16755c` |

The frozen suite passed 1,087 tests with zero failures or ignores. Member check
and lint each covered 488 files. All five lock regression tests passed. Existing
quality warnings remain advisory. Standalone member `registry:embed:check` and
scoped `deno fmt --check` for 19 edited TS/TSX files passed.

Ran `deno task gen:assets-barrel` and `deno task gen:mcp-export-corpus --allow-dirty`
before the implementation commit. The outer registry file SHA-256 is
`885656c51bbb88c771d38a049cab544731d0df89a054483e05aa0ef9b6915852`.
Decoded all 226 entries against disk. Exactly the 17 edited sources changed.
The inner registry embeds JSON only and stayed identical. MCP stayed at
`bf270c61d6b2a61ec7bd76e3b302f63d15e8059b945109696715988619c4d538`
(47 packages, 396 subpaths, 11,752 symbols). One output path changed despite
the RFC allowance for two.

Extra `deno doc --lint --lock=deno.lock --frozen` on the 12 TypeScript exports
exited 1 with the same byte-for-byte transcript as S3a. Its 242 missing JSDoc
and 104 private reference errors are pre-existing. The S3d DOM fixture and
browser harness remain out of scope. No E2E, Docker or shared services used.

Raw inputs, logs and dependency graphs are indexed by
`.llm/tmp/fresh3-s3b-1-417fcee98/inputs.sha256`. Gate receipts are under
`.llm/tmp/gate-receipts/fresh3-s3b-1-417fcee98/`. Rollback is a local revert
of the implementation including its generated file after removing dependent
changes. No host or dependency migration is needed.
