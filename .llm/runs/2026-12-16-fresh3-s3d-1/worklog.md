# RFC 0017 S3d-1 · complete the Fresh UI migration · #2808 partial

Local branch `feat/fresh3-s3d-1-local` starts at
`2989a8c8f4e14515236eea6589be0f0ae926d07a`, the S3c-2 integration with
the six CLI and CLI E2E paths from the S1a candidate. No edits to those
paths. This step has 23 paths including these two records.

- Implementation `ac8fb0d96a4f99be8ef99c8341f964120542ba11` moves the
  remaining UI props to top-level Preact element attributes. Select,
  Switch, Spinner and Toc own the relevant native roles. Toc.Item still
  requires a destination. Toc's pending focus and Toast's two timers
  start at undefined. ToastSurface accepts the role from either island.
- MinimalNode.remove delegates to the current parent and tolerates detached
  nodes. The regression covers double removal, sibling order, parent linkage
  and reattachment. Type assertions protect Select, Switch and Toc.Item.
  Rendered markup distinguishes four notification severities, both Spinner
  announcements and the checked native switch with form association.
- Follow-up `492237354de83e6f648c2788032897b476271258` changes two imports
  used only by type assertions to import type after verbatim-module-syntax
  caught both during lint. No runtime edits in that follow-up.

## Evidence

Deno 2.9.8. Used the [S3c probe setup](../2026-12-16-fresh3-s3c-nav/worklog.md)
with the frozen member lock and an isolated cached Git archive. Active
`deno info --json` edges on native-status include one Preact with hooks and
JSX runtime per graph, 10.29.8 and 11.2.0 respectively. Renderer 6.8.3
and signals 2.11.4 bind the corresponding peer. clsx is 2.1.1 and
tailwind-merge is 3.7.1 frozen and 3.7.3 isolated.

Both implementations checked all 324 source and registry files and 13
declared exports together on each graph with `deno check --unstable-kv`
(334 distinct roots). All 55 focused tests passed per graph on each commit,
including native-status, foundation, message, command-palette, tool-call-card,
docs-navigation, chart-data, a2ui_surface_renderer and mcp_apps_frame_and_policy.
Registry embedding checks passed. Implementation receipts below cover 493
member files and 1,101 member test results, zero failures or ignores.
The original lint failure is retained. The full member test runs again on
the S3d-2 implementation.

## Gate receipts

Recomputed SHA-256 from each canonical request. Checked invocation ID, requested
and actual Git HEAD, outcome and exit status. Raw receipts and probe logs are
local under `.llm/tmp/gate-receipts/` and `.llm/tmp/` by the IDs below.

### fresh3-s3d-1-ac8fb0d96

| Command | Exit | Receipt request hash |
| --- | --- | --- |
| `deno task --cwd packages/fresh-ui check` | 0 | `6820a58324581aeea3ce67a3256da24a6bd7ef4e46e469c60c19e9e06bdd08a2` |
| `deno task --cwd packages/fresh-ui lint` | 1 | `2b3016718505def4c8ef874631e1066b5100d11341b7954bc596d378ba3c63fc` |
| `deno task --cwd packages/fresh-ui test` | 0 | `5772e01d9f6551da808c005f3d3428b7db008f7f29c0cb372ddb984006656bd4` |
| `deno task check:assets-barrel` | 0 | `e346eb4accf58afe26f6205b6e969099c52fb60f3433d8add733ff522c816a3c` |
| `deno task check:mcp-export-corpus` | 0 | `39d427f3658cdff55f956b6dcff09a67dac09b27c1ea0250771e9c01c3b8723d` |
| `deno test --no-lock --allow-read --allow-write --allow-run .llm/tools/validation/fresh-ui-quality_test.ts` | 0 | `549a62aa7588674d86ca95174cc5d8183715f8526d4a80cff28471acd71d903e` |
| `deno task quality:gate` | 0 | `e098e74acae0f3be86d4e72bbb4323fb3488e92e1b64dc0f9ba454f613b5064c` |

### fresh3-s3d-1fix-492237354

| Command | Exit | Receipt request hash |
| --- | --- | --- |
| `deno task --cwd packages/fresh-ui check` | 0 | `1c0ffe1c157cdcd81f38f2417c40b61e59da202dea6a067d8cb83ed641054c7d` |
| `deno task --cwd packages/fresh-ui lint` | 0 | `e58308c6641abd347cff2dc6d8f343226ce08af267603fbb894d6347f7cdd53d` |
