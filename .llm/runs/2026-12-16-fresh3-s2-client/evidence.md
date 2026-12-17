# S2 client evidence · 2026-12-16

Execution SHA `c8c9198d89421a3190f03df775becb3916ad5422`. The package diff from
that commit was empty at test start. Deno 2.9.8, TypeScript 6.0.3, Vite 8.4.1,
Preact 11.2.0, Playwright Core 1.63.0 and Chrome for Testing 159.0.8154.6.
The existing fixture builds both production environments, serves the emitted
Fetch handler and assets on loopback, and closes the browser and listener.
The member test task does not discover the browser files.

## Regression comparison

From `packages/fresh-runtime` with `CHROMIUM` pointing to the local headless shell,
ran the same command against both inputs.

```sh
deno test --allow-all --frozen --reporter=pretty \
  tests/hydration_browser.ts tests/nav-post-fence_browser.ts \
  tests/nav-region-concurrency_browser.ts tests/nav-prefetch_browser.ts \
  tests/nav-scroll_browser.ts
```

Started each correction with a failing targeted case. Replayed the final test files
against an isolated source archive of `2584589c4` with its original manifests and
lock. Checked every runtime source and fixture helper against that commit by
byte comparison. The five test files were identical to the final files. Each
still begins with the full original file, byte for byte. Both invocations ran
the same 23 distinct test names, with no skips.

| File | Base plus new tests | Corrected client |
| --- | --- | --- |
| `hydration_browser.ts` | 4 pass, 1 fail | 5 pass |
| `nav-post-fence_browser.ts` | 1 pass, 4 fail | 5 pass |
| `nav-region-concurrency_browser.ts` | 2 pass, 3 fail | 5 pass |
| `nav-prefetch_browser.ts` | 1 pass, 1 fail | 2 pass |
| `nav-scroll_browser.ts` | 2 pass, 4 fail | 6 pass |
| Total | 10 pass, 13 fail (81 seconds) | 23 pass, 0 fail (41 seconds) |

| Probe | Before | After |
| --- | --- | --- |
| Ancestor signal and click, layout, circle | Title stuck at 1, disconnected and zero width, XHTML circle | Title 2, connected and positive width, SVG circle |
| Edited id-less form on 422 | Reset to initial and lost all choices | Latest edit, selected radio and checkbox, both options, new hidden token, blank password |
| GET named controls | `action` and `target` blocked interception | Preserved unrelated key, replaced stale tag, kept both tags and choices and submitter |
| Sibling and overlapping reads | Sibling left the POST pending | Sibling completed, overlapping read won and settled the connected form as superseded |
| Partial redirect | 204 handoff never reached destination | One keyed POST then one unkeyed GET. 307, 308, foreign and credentialed controls issued no follow-up |
| Nested generation and absent target | Obsolete outer content replaced child and missing module ran | Current child survived and missing module did not run |
| Head, ordinary sibling and table rows | Second cell dropped | Updated title and ordinary region, both rows remained |
| Module failures | Inline exception stranded the form | Failure state, resubmission, successful bindings without randomUUID, bounded syntax cleanup and inert unmarked script |
| Prefetch | Four requests including fragment, wrong inherited target and visible URL | One claimed request to the actual endpoint |
| Back to a removed child | Old shell remained | Visible URL restored the destination document |
| Multi-step native traversal | URL moved with stale page | Back and Forward restored each view, native state survived and replaceState changed the later request URL |
| Scrolling while waiting | Snapped to (0, 0) | Preserved (219, 703) on a region and (1024, 1988) on a no-scroll page |
| Page fetch failure | New URL with old DOM | Failed partial GET then one document GET at the visible destination |

Additional loopback probes used the same production fixture. A reserved HTTP test
origin was fulfilled from the local listener through Playwright. Chromium verified
`isSecureContext === false`, no `crypto.randomUUID` and available `getRandomValues`.
On the base the signal-bound swap timed out. The corrected swap rendered `updated:0`
and a click yielded `updated:1`. An initial attempt to rewrite the network URL
directly timed out on both inputs. Fulfilling the request preserved the browser's
origin for all assets. The [worklog](./worklog.md) records the separate raw redirect
matrix and the required server integration.

An island-only counter with native pushState, Back and Forward retained its state
and made no additional script requests during traversal. Summing separately gzipped
external JS responses measured 11,544 bytes on the parent and 12,568 on the client
tip. The boot chunk grew from 4,911 to 5,935 bytes. This is a minimal fixture,
independent of the website and any S7 host or release acceptance gate.

## Package and repository checks

The frozen member suite passed 49 tests. Combined `deno task --cwd packages/fresh-runtime doc-lint`
checked all 11 entries with 88 upstream resolution warnings. The declaration check
first flagged TS9011 and TS9028 on the extracted URL helper. Its explicit parameter
type cleared both. The MCP corpus remained at 47 packages, 396 subpaths and 11,752
symbols. JSDoc checked 790 examples with zero failures. The README ratchet checked
146 fences, retaining five existing type errors in four READMEs.

For each gate verified its working directory, ID, requested and actual Git head,
exit code and outcome. Recomputed the hash using the gate contract's canonical
request and checked uniqueness. Receipts are local to
`.llm/tmp/gate-receipts/fresh3-s2-client-c8c9198d8/`.

| Command | Outcome | Request SHA-256 |
| --- | --- | --- |
| `deno task --cwd packages/fresh-runtime check` | PASS | `9c6ac1392ead0f54f1bfc88f8c57a21fcca1b5e1ca3de4ce5949d343c2cc16d9` |
| `deno task --cwd packages/fresh-runtime lint` | PASS | `cde45021d6fc6cb37f1cf67e578b5e61bb5b19dbd7423d7a194ec6de7597cb73` |
| `deno task --cwd packages/fresh-runtime fmt:check` | PASS | `51773f313bb804707c1af9920b9a3a3c423b3754f5c6094d936640ef34aed27f` |
| `deno task --cwd packages/fresh-runtime test` | PASS | `3b52d190c5e55743b28dcd46c819e75a78bf5d19ca0cac68dbb6f3adbcf9b09b` |
| `deno task --cwd packages/fresh-runtime publish:dry-run` | PASS | `8fb70866cfd27ce9e116da8d18fc4a84f604316baf43e0e08d52b2decc669e54` |
| `deno task check:mcp-export-corpus` | PASS | `148a42daf21cbc921b85668c88de5505f090634413cccfa0ba2de4c20f915291` |
| `deno task check:assets-barrel` | PASS | `08ec0ac73d82c89abe06a78430df88f803899a707098a868819ea600543c74a4` |
| `deno task deps:check` | PASS | `6682696a62d6addca72c6615d3788385e357d073455aa94437e6338e3fef2c5e` |
| `deno task quality:gate` | PASS | `8ed94d347675e68f5bfead21f49589deddf88434aca3f1e084dfcb50b3be161e` |
| `deno task docs:jsdoc-examples` | PASS | `b99f47c3ed30b2eb45c97d158e38b713eb9383f73306d7746c2cb81c087323f3` |
| `deno task docs:readme-fences` | PASS | `692572afc39059d1198f200eb7a0aa22e279bf8c5ac594b95af6113a6d6786ed` |

## Input and transcript digests

Probe logs are under `.llm/tmp/fresh3-s2-client/`. The first three rows are repository inputs.

| Input or transcript | SHA-256 |
| --- | --- |
| `deno.json` | `53385999a2f5c57a19ebce666c0d33412f9bb13d348417e64929b7293b839f9c` |
| `deno.lock` | `696cf36ab3a7285ce9adee90b07d3c90a167683ee37bf466a4edbd2e3b876161` |
| `packages/fresh-runtime/deno.json` | `e8613dba1e2a9b2442f6b8f12bf820c49eba222d59d1139a8fa22e7ac5e123a6` |
| `replay-parent.log` | `c0144012949559a410699efeac97f78f0f94f8fbf2ff3d3f2a430f361efe355c` |
| `all-client` | `dad694c9002ff9dfafbade1da9436ff6ccc07bfe078f8322bc23ed3d6e19d8cb` |
| `prg.log` | `304296b04d601b354856cd5998e32f8610cee611ea74fbf74798d47d3861bb04` |
| `fulfill-parent` | `4d5eedf86bb993479fcb5043380dbbf8f6a3182c9a89a9f8d30b57f1d7c5a8d6` |
| `fulfill-impl` | `8724ce5a849865f66fb5f1248301d7b6288259b3dedef2d10071a592e285a2eb` |
| `parent-size.log` | `16c76b4545099cfce791c7edcc496a23a9ba8fcd6ed6d57849c6ad6b2ad0d506` |
| `impl-size.log` | `11bd7e68189db6a3d7b4a57a0ea06681f8c23d74a610ebfc5249e15eb3a38117` |
| `doc-lint` | `0dd23024cd328e61456a6789fd37f46ad8fe276a3e83437e7f34f925aebf6d16` |
