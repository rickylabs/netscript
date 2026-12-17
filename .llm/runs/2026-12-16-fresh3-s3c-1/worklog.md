# RFC 0017 S3c-1 · navigation and presentation · #2808 partial

Local `feat/fresh3-s3c-1-local` starts at the navigation tip
`54793d2ad79a83d6bbc97766d95d7a55a8670644` on the S3b-2 base.
24 paths including 18 component sources, two tests, the generated registry
and three evidence files. No dependency, manifest, package export, theme or
host changes.

## Contract and checks

The group covers hero, hover-card, icon-button, inline-notice, item, label,
location-marker, marker, menubar, menu-items, navigation-menu, page-header,
pagination, panel, progress, resizable, responsive-table, ruled-grid and
scroll-area. Menu-items required verification only. IconButton keeps required
label and icon, native button attributes and the separate link variant with
required href. Consumers can still supply clientNav for links. Site navigation
keeps native landmarks and anchors. HoverCard's timeout ref explicitly starts
undefined and supports cancellation and reset.

Pagination distinguishes enabled destinations from disabled snapshots. Keys,
previous and next require a URL unless disabled by flag or state. The runtime
RangeError remains for malformed calls. The original test now removes href
from a valid VNode before rendering, preserving the runtime failure assertion
and checking its message. Compile-time negatives independently check missing
destinations. The component renders separate native anchors so disabled items
have no href, retain a link role and block activation. See the [drift record](./drift.md)
for a duplicate tabindex found with caller-supplied values and its follow-up.

Used the same Deno 2.9.8, TypeScript 6.0.3, options, input inventory and
[graph procedure](../2026-12-16-fresh3-s3c-nav/worklog.md). Active module
records for navigation-contract show one Preact with JSX runtime and hooks
at 10.29.8 frozen or 11.2.0 isolated. Renderer 6.8.3 and signals 2.11.4 each
use the same Preact in their graph. Both use clsx 2.1.1. Tailwind-merge is
3.7.1 frozen and 3.7.3 in cached isolation.

- Both graphs passed the 13 declared exports, navigation hook and all 19 roots.
  All 48 form-field through secret-field roots also pass under frozen 10.
- 23 tests passed per graph in navigation-contract, button-loading,
  button-contract, section-navigation, docs-primitives and resizable. These
  include all eight previously blocked loading tests plus native link activation,
  disabled cancellation, named triggers, role and form forwarding checks.
- In temporary copies all eight intentional errors were rejected per version,
  covering missing labels, link URLs, invalid action props, pagination states
  and landmark role override. No ignore or suppression directives added.
- Deno transpile without source maps produced 16 unchanged JS pairs. HoverCard
  initializes its timer explicitly. Pagination branches on destination state.

## Verified gates

| Command | Exit | Receipt request hash |
| --- | --- | --- |
| `deno task --cwd packages/fresh-ui check` | 0 | `165553e959130402edebc90f61465e8cbc2b96f39e4c29ef57e7b6225f1ef4c9` |
| `deno task --cwd packages/fresh-ui lint` | 0 | `96fd52bf448a6b9dc03f0c0f17ca824ffcfe8b73410d18e2f00de6cbcdd1f11b` |
| `deno task --cwd packages/fresh-ui test` | 0 | `f128d3cfc87469a99eda88cfb8038cffec7b462511a7345d81385b83cc5dbd4f` |
| `deno task check:assets-barrel` | 0 | `92f3c5310e7bf8d7f7eb6cce461217fe64108f89356162e5cb69183d7cc91c18` |
| `deno task check:mcp-export-corpus` | 0 | `e23c8f4246cacbc8f5821bce7112ab2d5e8ae9ecc73608078df31a10b1067887` |
| `deno test --no-lock --allow-read --allow-write --allow-run .llm/tools/validation/fresh-ui-quality_test.ts` | 0 | `d1a4a348fd4c713da36d462e00b8664a0accd7e33cd04c6481771e81564764bc` |
| `deno task quality:gate` | 0 | `816f886ca89bef7cda2a50096f5844f8ac36863a98f20b8aaafdec333a1db828` |

All 7 receipts above passed at implementation `20f8d123f0ac2ec7745371cb2a1984d67df12b94`.
Recomputed each request hash with the repository's canonicalRequest and sha256
and verified both gitHead and actualGitHead against the implementation. Member
check and lint covered 491 files. The frozen member suite passed 1,095
tests with zero failures and zero ignores. Five lock regression tests passed.
Existing quality warnings are advisory. Standalone member `registry:embed:check`
and `deno fmt --check` passed for the registry and 20 edited TS/TSX files.

Regenerated with `deno task gen:assets-barrel` and
`deno task gen:mcp-export-corpus --allow-dirty`. Decoded all 226 entries in
`packages/fresh-ui/registry.generated.ts` and compared each with the source on
disk. Only the 18 edited registry source entries changed. The file SHA-256 is
`9b28c3770bde57c6f7246a661b3048d7339bb0dd7da90fafe13aa5205e2c8213`. Inner JSON and MCP
corpus were unchanged. MCP payload SHA-256 remained
`bf270c61d6b2a61ec7bd76e3b302f63d15e8059b945109696715988619c4d538`
(47 packages, 396 subpaths, 11,752 symbols). Both drift checks passed.

Local receipts live under `.llm/tmp/gate-receipts/fresh3-s3c-1-20f8d123f/` and
raw graph checks and test logs under `.llm/tmp/fresh3-s3c-1-20f8d123f/`,
indexed by `inputs.sha256`. See [drift](./drift.md) and [exact remaining
diagnostics](./residual.tsv). To undo this step, revert the implementation
with its generated asset after later dependent steps. No dependency migration
or remote changes. Remaining work on #2808 and #2803 stays open.
