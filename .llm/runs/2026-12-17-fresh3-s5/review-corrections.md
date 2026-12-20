# RFC 0017 S5 review corrections

## Decision and scope

The initial independent evaluation of `c4afd596675494dddac4f851da555fb2550f7e52`
requested changes. The independent recheck accepted S5 locally at
`634ba50eb685a82a37d32b98e8854461d31ded04` (parent
`413f3ce10588250f30e3cd61a885fc9838949852`). The nine-path correction
includes three production files, fixture inputs, an extracted build helper
and two suites. It follows the [first integration run](./integration.md).
The binary diff SHA-256 is
`7ad0cfacd93f7848c9d9d016bb4ef366f4ea7351ebc0ac989005865b74b3016e`.
The local independent report is
`artifacts/2026-12-17-fresh3-s5/review-634ba50eb.md` in the project,
SHA-256 `bc782cb043ad03882a0bd32173bc7db0a3584e0a77ca9fc30dda8192b0f0c431`.

- A mounted service now handles its own authentication and request telemetry
  after explicit `preConfigure` and before Fresh static files and middleware.
  The composition fixture applies web middleware to every path. Direct RPC
  and REST calls now match the standalone service's async context and single
  server span with and without an incoming trace parent. Web SSR retains
  its own span and SDK calls.
- The REST adapter classifies the decoded suffix before dispatch. Reserved
  RPC paths return 404 and malformed encodings return 400. The service gets
  the original escapes on accepted requests.
- Vite bundles the OpenTelemetry API with the SSR graph. Testing with a
  local copy of the locked API in the staged app exercises both ESM and CJS
  consumers. The original root-context assertion stays enabled.
- A real Nitro `server/api/stream.ts` exercises a streaming POST, a live SSE
  response and client cancellation. Startup and shutdown errors remain
  visible even if the expected lifecycle sequence never completes.

## Controls and direct runs

The same test files in an archive of the correction produced three failures
when both old server files were restored. Reverting the adapter alone returned
200 for `%72pc/custom` where 404 was required. Reverting mount order alone
failed both direct-service tests. With just the old Vite plugin the build
started but reported `IN_PROCESS_ROOT_CONTEXT_ACTIVE` at runtime. Restoring
all three files passed all six tests. A separate copy without the local
OpenTelemetry installation also passed all six. The evaluator independently
exercised raw Hono routes, incoming trace context, local and ancestor module
resolution, delayed body chunks, cancellation and injected startup failure.

Deno 2.9.8 passed the composition fixture's `check` and `test` tasks. The
eight edited TypeScript files passed frozen type checking with `--unstable-kv`,
formatting and lint. The SDK and Service command from the [original
ledger](./gates.md) passed 20 tests. All 27 cases from the five
`packages/fresh-runtime/tests/*_browser.ts` files passed. Both package
publication checks were dry runs. The five maintained locks and MCP corpus
are unchanged. Runtime doc lint passed across 11 entries with upstream
warnings. Fresh doc lint still reports 50 errors. Its transcript from the task
line, normalized only for checkout location, matches the original S5 output
byte for byte (SHA-256 `9ac24b295e5d06e0f17b71b0dc2d83b251bafab90942b2988e3299f8ae92e9a8`).

## Repeatability

The first full browser run timed out waiting for the form fixture. Three
separate Vite starts served the form with HTTP 200 in 1.93–2.02 seconds.
The focused test and the unchanged full rerun passed. The Playwright CLI
ran headless with the local Chromium process sandbox disabled. The two-origin
MCP iframe checks remained enabled.

Early runtime runs lacked the local Chrome shared library path and the
temporary JSR installation could not resolve Nitro's `crossws` dependency
through the loopback-only proxy. The final setup used the installed Chrome
159 libraries and warmed the consumer npm inputs with Deno outside the proxy.
The real install still uses the fixture proxy and both builds still run
frozen and cached-only after proxy shutdown. This verifies a populated cache.
A first scratch install inherited the host's shared `/tmp/package.json`
and updated its shared lock and modules. The Fresh, runtime and browser suites were repeated
with a dedicated temporary directory outside that tree and with no ancestor
package manifest or modules. A long scratch path also exceeded Chromium's
socket limit, so the final runs used a short project path. A superseded
driver was stopped and its receipt is excluded even though it returned success.

## Selected gate receipts

The root check covered 5,136 files in 43 batches with zero diagnostics.
The Fresh suite passed 389 tests and six steps, the runtime suite passed
69 tests and all 14 Fresh browser cases passed, including both generated
consumer builds. The following 15 receipts at `634ba50eb` all have verified
canonical request hashes, commands, working directories, matching recorded
and actual Git heads, distinct invocation IDs, PASS and exit 0. All 26
complete output streams matched their byte counts and hashes. Four streams
were truncated and could not be rehashed from their tails.

The local directory `.llm/tmp/fresh3-s5-review/634ba50eb/` retains all 22
attempts, including four failures and three superseded successes. The
verified attempt index `verified.tsv` has SHA-256
`843affa618d9d19ffde7ea27fe9d3186a42abaa1bacf3d0e4efd01af98d1fe1a`.

| Working directory | Gate | Request SHA-256 |
| --- | --- | --- |
| `packages/fresh` | `fresh-browser` | `cfb2a0958b4c3b05127292340578afc22cfcfa5c702dbd59b3fe237154d8087f` |
| `packages/fresh` | `check` | `89633136e0623b1f3453fc7472f9cf2652c02a16c0c9d4fc40244a518054ec1e` |
| `packages/fresh` | `fmt-check` | `2385afe33ab6d0f1882db7d2054ac8add21ae2a5098ced4774f67170987845dc` |
| `packages/fresh` | `lint` | `8038969f777bc57ad90c362c8927b0c7d8640ebf58139de203ca29807fca1959` |
| `packages/fresh` | `publish-dry-run` | `174ef91eadb3958f10248135990a8f6080069b1966f1b4442571627bca9e4729` |
| `packages/fresh-runtime` | `check` | `905fd7b9ec0698ef176f1e93ed2197e95779054ca589aecdf0ee6affa5951fcd` |
| `packages/fresh-runtime` | `fmt-check` | `7744a9cb53b6804e6a7ca240fa9838ebe14b9e29b2340ef33e5b19941b7c7db7` |
| `packages/fresh-runtime` | `lint` | `b96b8e02cfed9a53c25ae3747ae830808db9e0904a3e7f33e0d3c6c46765aee6` |
| `packages/fresh-runtime` | `publish-dry-run` | `df068dd419409d792a5d54d5d8799f81b714ff285dfcfbef248584a126c69f12` |
| `packages/fresh-runtime` | `test` | `861c1694c37a70aecbd521235ee2b5c804ae01aadb202b776eccfca6ad4a5166` |
| `packages/fresh` | `test` | `eebda032b3a6419058c7c2e7f67cdab2219f41eed2f2ca93d6e90d6fc999bb96` |
| `.` | `check` | `6aa51ccf4d830899811cb5a2ff1dd82bf0651a36686a951d9e5d54e4b68a5a21` |
| `.` | `deps-check` | `5fa09132191eb1fbf0bb737515bde5f99bae09b22d11ccabc40d899ea05dbec7` |
| `.` | `mcp-export-corpus` | `51e5af8239afbd4a348f6d7511275e2e4f232b24b96de1c33bb3b30f31b1b1f6` |
| `.` | `quality-gate` | `6ce6da78adbe86d7439209305b7038ce45b256aaa88c89cf31178596a58b1389` |

## Integration and rollback

Carry the corrections with S5 into the S6a integration. Regenerate the
shared corpus if S6a changes public declarations. Repeat the compiled
fixture, standalone targets, generated consumers and full Aspire CLI
runtime on the combined commit before requesting merge. No remote write
or publication occurred. Reverting `634ba50eb` as a unit returns to the
reviewed defects, so keep unified mounts disabled if backing out the fix.
