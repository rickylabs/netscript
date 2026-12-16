# Fresh UI client corrections for RFC 0017 S3, #2808

The integration base was `606f300274d08d1f8d82260efc50d41141b745b8`. The client fix is
`94dbb4180b2e0ac0b5534d244b3f8fdd4a7c4d4e`. The 11 files include the regenerated registry,
client fixture, browser assertions and component tests. No catalog, lock or public type changed.

## Reproduction

The fixture installs Button, Pagination, Search and CitationChip with the CLI.
It runs the real Vite 8 client with the automatic JSX transform. After hydration it
mounts a fresh set of controls, then dispatches cancelable click events on six controls.
The server rendering and Deno JSX tests alone missed the duplicate callbacks.

With the new test on the base, the recorded calls were `xxxxbxsx3`. Each `x`
was the caller's lowercase spread handler. Preact 11 registered both callback spellings.
On the corrected build the trace is `bs3`. The three unavailable controls cancel
activation and the remaining controls call their intended handlers once each.
Button and Pagination retain a lone lowercase handler on enabled controls.
Search and CitationChip own activation through their component callbacks.

## Checks

- `deno task --cwd packages/fresh-ui test:preact11` passed with Preact 11.2.0,
  324 sources, 13 exports and seven files copied by the CLI. Chromium 159 passed
  the client assertions, hydration, LiveQuery, Query, A2UI, modal and sandbox checks.
- Identical 48 suites passed 233 tests on each of Preact 10.29.8 and 11.2.0.
  The full frozen Preact 10 member suite passed 1101 of 1,102 with zero ignores.
  One generated Markdown build failed. See the integration blocker below.
- The member check, lint and registry check passed, as did 20 focused primitive tests.
- The following eight request hashes were recomputed with the canonical gate helper.
  Both SHA fields matched the implementation and all outcomes were PASS with exit code 0.
  The initial token check used the wrong directory. The corrected check ran in the UI member.

- `quality-gate`  `ab53032d8323f62e4d02cb53fa7847323eec948a0ee6f067e561a4e7d90ce7a2`
- `assets-barrel`  `bfe2c0f1e09120f8c63e758ce1f0a90781ad3c21d3053772cf76794e0b89833e`
- `deps-check`  `cc8543f1b2184d90bb0af600c828057363bdfaa745e7c6a2a2e7e44f9281df74`
- `mcp-export-corpus`  `832ed183f7f5bae10367f63f485270b6b026d5a6b7674603fe46424194e9ba15`
- `fresh-ui-tokens`  `ce8adb83ab32390056899ca65f9b63dca67dd731eeeb8c7aaf845dcd53fa80be`
- `fresh-ui-lock-regression`  `125444fb47bb1dcc91d23dea7556f30439d6d28ea421afdd8fd39786bd82441b`
- `publish-assets`  `b87b30770a81ead9e14643f4c4b1e6f17850548a8c40754e713fa179f5f8c9ed`
- `publish-dry-run`  `33ea972d49dd2196814f78dcbebc70b64f0c0879bed92acc71407b9ea0398cf0`

## Open integration blocker

The production island build in `tests/registry/markdown-renderer.test.ts:161` passed
its browser bundling step. The Vite 7 server bundle failed to resolve
`@netscript/fresh-runtime` from the generated project's copy of
`packages/fresh/src/runtime/server/mod.ts`. That file gained its runtime re-export
in S4a. The S3 correction leaves Fresh and the CLI untouched. The S4b tests
exercise the workspace fixtures, which have access to the package.

The S4c-1 CLI dependency work must include this unmodified test. Recheck the
entire frozen member after integrating the real resolver and copier changes.
This remains a stop for the assembled Fresh 3 branch.

## Local transcript SHA-256 values

Under `.llm/tmp/fresh3-s3-client-fixes/`

- `red.log`  `8a5255f36953090669ec9a6401671f9c77689cb5d7eba933e6fa778968d6b1b9`
- `corrected.log`  `470379b82c272419bdfb3e7da5d30c8e06b591fdb8235953f57b49078dcfb193`
- `matched-suites.txt`  `302b6d163ba738ceaf115afcbeca3bbeb1ee4f30fed034b0163e9e8768776b08`
- `paired10.log`  `2e91b96c14f2361465c6b2429e4c6947829f2cdb5b71afb6f6200b64e9936d4c`
- `fresh-ui-test.log`  `008f3bfe8af76065316d56fd8fc850c3913f5432bad01b8a0c6439be680dd0e2`
- `primitives.log`  `85924d7d57c2181349fe5c0aacd38770c1dc7ba60e89db7faa255c5101908ad0`

This is a local compatibility check. Production deployment and the coordinated catalog change remain separate.

## Standards mode check

The independent recheck accepted the S3 fixes. It suggested that rendering the
page fragment might put Chromium in quirks mode. A direct assertion after the
initial document loaded found `document.compatMode === 'CSS1Compat'` with the
existing shell. The isolated production browser build and all 233 tests passed
with this assertion. The fixture needs no additional HTML wrapper. This result
does not change the outstanding S4c-1 integration failure.
