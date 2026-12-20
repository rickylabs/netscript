# RFC 0017 · S2 · #2807 · 2026-12-16

## Local stack and scope

The isolated branch `feat/fresh3-s2-local` starts at S1c
`5e5f68cf39194a4a7f51cdb4571e120e7eeadcd2`. Its first four commits implement S2. The
fifth updates the package's attribution and lifecycle documentation. The final commit adds
only this log and the [eight test transcripts and packed-consumer reproduction](./evidence.md).

| Commit | Local change |
| --- | --- |
| `6d2298d48f889e69d5fbf19c23060b11f48d287e` | First fix for initial hydration, plus the two-width Chromium control |
| `3d421f788cbef20058e6b16f3647838029e991cf` | Distinguish controlled state on the next click and test explicit adoption |
| `47403cc26f2453c06f6f6bdc93473b62391ee060` | Single-pass head and shell, late metadata, stream isolation and disconnects |
| `6e49de8ec674fe81f0a17b7ec6f324e61886a7f3` | Retained roots, navigation, commands, intent prefetch and disposal |
| `86669793101d4b2ff1ce6b7fec2d0b925f20d638` | Validated SHA including package docs and patch ledger |

No edits to the 11 entrypoints, seven root values, public types, package manifest, lockfiles,
catalog or Fresh 2 peers. The SSR side-effect import and Preact compatibility renderer remain.
`git ls-remote origin refs/heads/next-fresh3` reported
`78791d87fc99ffa98bfbf4e2556ac4ed44437ea0` before and after implementation. No remote writes.
The parent's earlier snapshot of draft #2990 counted one Figma success and ten skips.
It cannot validate this stack.

## Reproductions and observed behavior

**Controlled input.** Read the parent's S1c website control and the controlled component.
The neutral package fixture withholds the real Vite JS chunks, types SO-10480, selects
[3, 6] and releases the chunks. Before the change, the preservation assertion failed with
the same node and focus but an empty value and [0, 0]. The render control still fails
preservation at both widths. Its test-only transform fails if it misses the production
hydration call. The runtime has no conditional render workaround.

| 390 and 1440 px | At boot | After one unrelated counter click |
| --- | --- | --- |
| Render control | Same focused node, empty, [0, 0] | Empty, one click |
| Hydrate with empty controlled state | Same focused node, SO-10480, [3, 6] | Empty, one click |
| Hydrate with mount-time ref adoption | Same focused node, SO-10480, [3, 6] | SO-10480, [3, 6], one click |

Focus moves normally to the clicked button. Neither boot nor the counter dispatches a
synthetic input event. A subsequent real input edit survives the next click. Hydration
preserves the browser's edits at boot. Only the component can choose how controlled state
should follow the DOM. A separate isolated consumer built the packed JS with Vite's native
config loader and a populated npm cache. Both widths retained value, selection, node and
counter state across a keyed prop update with adoption. No website source was changed.

**Server.** Both `children` and `Component` shells produce a nonempty body. Preact's root
hook measured one call per synchronous render including metadata. A second head render
would increment the counter. The current Fresh 2 builder resolves a real `withMeta`
descriptor under its own peer. The test then compiles the existing production `renderHead`
module with the new runtime via test-local aliases. The first shell contains the initial
title and description. Chromium observes one final title, one updated description, the
resolved Suspense subtree and no remaining delta template.

Two independent requests flush fallback markup before either gate opens. They finish in
reverse order, each with only its own late title, asset URLs, island props, index zero,
signal binding and one boot trailer. The reader forwards cancellation to the producer.
The real srvx 1.0.10 Deno adapter receives a disconnect, serves another successful request
and closes under `--unstable-no-legacy-abort` without a locked-stream or signal warning.
S1c already generates module-scope asset and CSS lookups. The renderer does no async
manifest imports per request. This slice adds no speculative preload policy for static pages.

**Regions and commands.** A keyed editor receives new props, retains its DOM node and
local counter, then unmounts once. Append and prepend attach only the incoming bindings.
Removed controls lose their subscriptions. Region and no-scroll swaps preserve both axes.
Page navigation resets to [0, 0] and three traversals restore saved coordinates and the
override URL. A deferred hidden GET form and sibling link finish after a custom-path
`/items/7/tabs/logs` swap despite the older Navigation API signal aborting. A second
counterexample failed when two links shared their enclosing region. The first response
timed out because source-based cancellation aborted it. Generations now use the returned
boundary names. Both siblings finish and an older answer cannot overwrite a newer target.

The held POST test submits twice while pending and observes one request, one effect,
the same `__submission_id__`, matching Idempotency-Key and an unchanged history entry key.
A close GET wins, the stale response drains through text completion, and a deliberate
reopen succeeds. Further POST, PUT, PATCH and DELETE requests return inline 422 or 500
errors with the typed value preserved. Transport failure, abort and disposal during a
pending fetch report uncertain without retry. A later submit event is no longer intercepted.

Prefetch tests verify same-origin GET, Fresh-Partial, no-store mode, two independent
reduced-data refusals, one claim, no reuse on the next click, no CacheStorage entries,
and four observed drains through EOF for eviction, expiry, wrong URL and changed generation.
Telemetry includes the click-minus-intent delay. The default claim window is 750 ms.

## Validation

On the validated SHA all eight new files passed individually with `--allow-all --frozen`.
A separate repeat passed nine browser tests and seven server tests. One of the server
tests also runs Chromium. The frozen member suite passed 49 tests. The structured frozen
suite passed 54 with no skips, including Fresh 2 manifest and root freeze, Service
conformance and CLI scaffold catalog. The focused graph, doctrine, specificity and Service
invocation passed 28. Counts overlap. The five browser files require explicit invocation.

- Member check, lint, fmt:check, doc-lint and publish:dry-run all passed without a waiver.
  The wrappers covered 51 TypeScript files. Member lint and format covered 54 including JS.
  The Fresh UI frozen check covered 487 files in five batches.
- The CLI assets and MCP surface checks passed. MCP remains at 47 packages, 396 subpaths
  and 11,752 symbols with SHA-256
  `d54b18b7149b6ef297318d964babb77c7e64b5b9dd7b2e61973e3bdcf8fb53f3`.
- JSDoc and snippet tool tests passed 27 and 33. JSDoc checked 790 examples without
  failures. Site snippets checked 36 fences. The package README standard passed. The
  README ratchet passed 146 checked fences with five existing errors in four other READMEs.
- The pinned archive checker verified the baseline and embedded notices. The ten-group
  JSON report SHA-256 is `be2b4bf060a14dc5429faa9c595b0d7e00b45777b5c63814ebb2f60f2bf67f4e`.
  The targeted catalog scan passed for all five S1a build dependency prefixes.

Local receipts in `.llm/tmp/gate-receipts/fresh3-s2-866697931/` report PASS with
`gitHead` and `actualGitHead` both equal to the validated SHA.

| Command | Exit | Request SHA-256 |
| --- | ---: | --- |
| `deno task quality:gate` | 0 | `ab47a5c35e4641bb5c530e5f11eb220d86e244e6a017c66bc0aa1f68b90a9d4f` |
| `deno task check:assets-barrel` | 0 | `38de26ad975965110b28d4737d9e3c7779e1ffa92015811ed7a31c0359752dba` |
| `deno task deps:check` | 0 | `094fc88b2e33b530fc9cf489a5cbc4b6cffedaf0678d455dbfeecfa8ece0b4f9` |
| `deno task docs:jsdoc-examples` | 0 | `4b1e03548edd2d042519f9f63d5ef31f4f3a1991abeb21c55f023eebc6992426` |
| `deno task docs:readme-fences` | 0 | `3ebb0d9aa0f25f8453ac5b794e9b5024f549f2d44ad9407c36b1bbc4e27802f0` |

## Drift and limitations

- 17 of the RFC's 18 paths changed. The existing `render-partial.ts` already emits
  outermost boundaries, nested markers, head deltas and region-local binding state.
  Reused that protocol. Seven additional paths bring the package total to 24. The boot
  owner wires disposal, serialization emits a boot for navigation-only or late-head
  pages, context accepts the query fallback only with affirmative same-origin fetch
  metadata, one shared script runs the browser fixtures, and three package documents
  update the upstream ledger and stale behavior descriptions. The two run artifacts
  make 26 paths. No test or source size rule changed.
- The existing query-only negative control remains. Without an explicit header,
  `fresh-partial=true` also requires Sec-Fetch-Site same-origin, Sec-Fetch-Dest empty
  and a cors or same-origin mode. A normal document visit cannot select partial HTML.
- The provisioned playwright-cli command was absent. The test-only driver uses an
  isolated exact Playwright Core 1.63.0 import with `--no-config --no-lock` and the
  installed Chromium. The catalog scanner warns on this pin in addition to the seven
  inherited runtime pins. The driver is excluded from the tarball. No workspace lock
  or production dependency changed.
- Combined lint passed all 11 entries with zero documentation lint errors. Deno emitted
  88 resolver warnings from @types/node and Vite declarations. The supplemental individual
  `doc:lint` wrapper still exits 1 with the same 23 sibling-type references as S1c.
  The JSR audit exits 0 with its progress-banner warning. Pack omits standalone types
  for 18 internal modules. The package test verifies every exported declaration target.
- The browser fixtures use generated Fresh 3 routes and the same deferred GET form
  protocol as DeferPage. Integration with the released Fresh 2 coordinator, real
  DeferPage and managed form builders, their public docs and closure of #2623, #2624,
  #2625 and #2647 remain in S4d. No client activity provider was added to the existing
  idle navigation accessor. No S3 peer migration, S4 catalog switch, S7 host integration,
  CLI runtime E2E, Docker, shared benchmark, release work or merge-readiness verdict.

## Follow-up on native browser history

I tested a packed island on a static document without `f-client-nav`. The page selected
the HTTP example, then added a tab with `history.pushState()`. At `0ea6b2b03`, Back
requested a partial, followed by a full page reload. The island lost its state at
both 390 and 1440 CSS pixels. The original five receipts still refer only to
`86669793101d4b2ff1ce6b7fec2d0b925f20d638`.

The extra case in `nav-scroll_browser.ts` tests both directions before and after
a Fresh swap in a document that has client navigation enabled. Before the fix the
new test observed two spurious fetches and the original scroll test passed.
Commit `3c603a8b93e7f2b48a418d1d1f7c1ebcd56f394c` requires recorded positions
for both ends of the traversal. The same test now passes without a request.
The original region, page, override URL and two-axis scroll checks still pass.

On that commit the scoped check, lint and format wrappers covered 51 files.
The structured frozen test wrapper passed 49 member tests and all 10 tests
in the five explicitly named Chromium files with no skips. Combined doc lint
checked 11 entries with 88 upstream warnings. The package publish dry run passed.
The additional per-entry diagnostics documented above remain open.

The local receipts in `.llm/tmp/gate-receipts/fresh3-s2-history-3c603a8b9/`
have the following verified request hashes and exit codes.

| Command | Exit | Request SHA-256 |
| --- | ---: | --- |
| `deno task quality:gate` | 0 | `2567ed9ca073b2f87200388cd28cae660bcea7966d1f7367abf70f91558e9a03` |
| `deno task deps:check` | 0 | `754ea67e75af8cf9914a67afd9c5ca2b91ffa73af03539dde7ce1e8ae38f0e69` |

The website study at `1c19ce01f4cb1bf265b39218c69d33e0ed1765fb` passed all eight
loads on the corrected package. The homepage still requests no scripts. The SDK
example retains its selected tab and DOM node across Back and Forward with zero
new requests. External client JavaScript on that example grew from 10,559 bytes
gzipped on S1c to 14,609 on this build. The client entry includes the navigation
engine even when the page has no managed links. These are fixture measurements.
No lockfiles, entrypoints, dependency pins or branch protections changed.

## Integration after independent evaluation

On corrected S1c `382c51379`, I replayed S2 through `2584589c4`, the
[server corrections](../2026-12-16-fresh3-s2-server/worklog.md) and the
[client corrections](../2026-12-16-fresh3-s2-client/worklog.md).
These original receipts apply to their recorded commits. The integrated
implementation is `7a7710c25e9c31d68437c16d746501fcef3eafd6`.

The server-only combination passed 62 frozen tests and the original 10 browser tests.
On the combined client and server at `13d9f0d66`, two new controls reproduced the missing
redirect handoff. An explicit partial POST returned 302 where the client needed a 204,
and the browser never saw a successful command response. Native fetch redirect handling
could replay the POST on a 307 or 308. A manual redirect hides the destination.

The final app handles eligible 302 and 303 responses after middleware. It validates the
destination against the original request, removes representation headers, cancels the
discarded body and retains both cookies. The client follows the same-origin destination
with one new GET. Tests check the exact method and key sequence, including the absence of
a submission key on the GET and the cookie read on the receipt page. Native submissions
retain their HTTP redirects. The server leaves other methods, nonlocal destinations and
307/308 untouched. Managed fetch still rejects raw redirects.

- `deno task --cwd packages/fresh-runtime test` passed 63 tests. Member check, lint,
  fmt:check, doc-lint and publish:dry-run passed on the same implementation.
- `deno test --allow-all --frozen packages/fresh-runtime/tests/*_browser.ts` passed
  all 24 cases using the generated application. This includes the original hydration
  negative control, nested regions, form validation, both redirect paths, scroll and history.
- Eleven public entrypoints pass documentation lint together. Both report modes retain
  23 isolated references. No change to the approved S1c public API contract.
- The following passing request hashes were recomputed from the recorded commands.
  Both SHA fields were checked against the implementation above.

- `quality-gate`  `40c73382ed38f0b78d65f20b2f0e2ad8fb95ee95dc86e75f3e2a10a0558e2f86`
- `assets-barrel`  `bb2e0bd8a2368cecf6cc168fbccb881421ba2286a9025871619978df232da668`
- `deps-check`  `b5dc830c781f9f869024b3c632f5b69dbd5fc8234430acaf0251c180d623e9f5`
- `mcp-export-corpus`  `7dced5df3901db1b4b75f70ebe99960345b88dfe73c024b538af765793d01289`
- `doc-lint`  `64a9fbe99ce7bf0383c02ccb6de1c1c7048969fe92999e274858cd3ff8d03362`
