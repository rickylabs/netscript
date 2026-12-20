# Fresh 3 integration on the protected branch foundation

This is local evidence for #2809 under #2803. The original S4c-3
[worklog](./worklog.md) and [gate ledger](./gates.md) describe the isolated
implementation. They retain their original SHAs. This file records the replay and
the subsequent corrections. No merge, release or publication is implied.

## Commit mapping

- The base at c3ba558d9 contains the S4c-2 cutover and initial corrections,
  descending from 58a485e18. The extra scanner and router changes replay as
  d3a0dfd36 and 73fd7b858. The fixture correction is c6e8d061d.
- S4c-3 commits 148d4f3ab, e31813cac and 13aea86e2 replay as f95f64da5,
  bdb0a1b69 and d7b546ec05ddbfbaac233d996479dc0f0f3d8b68. The earlier
  version-registry expectation was identical. The snippet compiler test kept
  the updated workspace scope. All 29 paths from 2023088d6..13aea86e2 match
  13aea86e2 byte for byte at d7b546ec0 and 2e5d96024.
- The navigation work replays as b34d268a0, eec97dc4c, d48830059 and
  76f9c5e8e0a1d3ec91b2e70895d3e7eda664d5a2. The Fresh browser suite passed
  12/12 there, including the public push event, the form redirect and the
  deferred fetch. Both isolated stream consumers and 37 focused CLI, runtime,
  registry and snippet tests passed. These checks follow the failed runs
  retained in [the paired log](../2026-12-17-fresh3-s4c2/paired.md).
- 96f27e2862772b40008f51257b57ca3ff4396729 refreshes the embedded MCP manual
  and its inventory. Regeneration of the CLI docs and prose provenance produced no
  changes. The four carrier gates passed. An initial readiness run introduced
  wildcard standard-library lock entries. Restoring the prior graph and using the
  existing major ranges in fa213c7fb allowed readiness to run frozen. The 16
  readiness tests passed. No registry writes were made.

## Live server checks

The second S4c-2 evaluation at 22bff18ad found duplicate routes after editing a
running application. The later 73fd7b858 separates route generations. Independent
S4c-3 review confirmed that genuine duplicate registrations still fail.

For the two Redis failures, generate the README application with prepareReadmeFixture,
copy README_REFERENCE_LOCK and install its entrypoints frozen. Add a route using the
explicit npm requirement and one importing the workspace KV adapter. Leave the
application import map alone. Before the resolver change, development failed to load
the npm URL and the production server could not import the bare name. Both returned
HTTP 500. A production build by itself had succeeded.

145d480cd lets Vite dev load the CommonJS file and gives Deno's production server
the importing member's npm requirement. It also handles missing package metadata,
query strings and symlinks on the graph. The probes for both routes and the home
page returned 200 in development and with the built server. The generated Deno
lock remained byte identical. An intermediate synthetic fixture using the repository
config to load a different project's node_modules failed CommonJS loading. The
committed regression uses the generated application's native Vite configuration
and executes a live route edit, a production build and a cached server restart.
Loading an unrelated project through an external Vite host remains unverified.

The first complete UI run passed 1,101/1,102. The Markdown fixture encountered
a dependency age rejection during fresh resolution. A focused retry then reached
the frozen build with missing @std/path and @std/internal entries. The fixture now
performs the documented workspace install after adding the Markdown island and
asserts that the production build preserves that lock (3ce7973e2). The focused
suite passed 3/3. No minimum dependency age was changed. The reviewer's separate
resource-slice age failure did not recur in the six-test local rerun under the
default policy. The affected fixture still performs unlocked resolution.

2e5d960245fb3d1008c9d6ce7f2224e14681b075 refreshes the MCP export inventory
after the Vite option change. The inventory covers 47 packages and 396 subpaths.

## Verification and limits

At 2e5d96024, Deno 2.9.8 passed both package checks, lint, format checks and
publish dry runs. Fresh passed 383 tests and six steps. The runtime passed 69.
Chromium passed 27 runtime tests and 12 Fresh tests. The runtime doc check
covered 11 entrypoints and retained 88 upstream type resolution warnings.
The separate Fresh-only documentation diagnostics are not waived. The local
Chromium process used the test image's library path with its OS sandbox disabled.
The cross-origin iframe assertions ran unchanged.

The MCP manual tests passed 30/30. Frozen documentation links, snippets, emitted
samples and publication readiness passed with the root lock unchanged. The
35 release preparation, registry, reference lock and canary tests include a
disposable version bump. The stale generated CLI version failed against the
bumped README fixture as expected. Regenerating the CLI version allowed all four
reference contexts to pass. The rehearsal stubs external release steps and does
not authorize publication.

## S4d retirement

At a457d32324da6e3ceb4cfcc270ac9d9da0119da3 the owner approved removing the
temporary comparison harness including its isolated deno.lock. There were eight
tracked files under tools/compat/fresh-ui-preact11, superseding the RFC's
estimate of five. The only other change was removing the temporary test task
from packages/fresh-ui/deno.json. No active references remain. All five
maintained locks are unchanged relative to 2e5d96024. Restore the harness
and task together by reverting this change if a side-by-side check is needed.

The registry embedding check, 493-file UI check and lint, dependency checks
and 15 shard tests passed after retirement. Actual CI discovery found 1,672
modules and included the generated Redis regression in shard five. The earlier
measured time for the retired initializer test does not add it back into
discovery. The original S4c-3 review's condition on browser receipts is covered
by the two passing browser records below.

## Integration gates

These 16 gate records passed with exit code zero. I recomputed the canonical
request hash and checked both the requested and actual Git commit on each one.
The c3 and ssr prefixes name subdirectories of the local validation directory
.llm/tmp/fresh3-s4c2-integration.

```text
c3 76f9c5e8e fresh-browser PASS f5286bea239182af7cdf1b74d249003cd626142a9498b8b3bae280a162ee18ce
c3/checks 96f27e286 quality-gate PASS 179ff06d2af16c9e02f29eb74760235e19c5685da17680220a7f3168c406c2f0
c3/checks 96f27e286 agent-docs-prose PASS 1212a9fd8c37742d3c6717e40c550593aadfde71fbf99d7bb095b7fca3a423ed
c3/checks 96f27e286 assets-barrel PASS f10e127c159d814d8884c7e1ab6f9c28ec4ea91a2645723475e4e5707f0a580a
c3/checks 96f27e286 mcp-export-corpus PASS c63b3ff649869ecd2261109a58b5a26e59e9ba63f121816a1e6f194ab74d19b4
c3/checks 96f27e286 publish-assets PASS 7cacd2a9645b9be93e42fee79a3f4e66a17f759979dcb4b5e63ef85add8d7ebe
c3/checks 96f27e286 deps-check PASS ea8db1862bacd3722baabdbfbf22de0ba717374bdf3282934aa88c97216c3421
c3/checks 96f27e286 exports-drift PASS 2294dc4349548b1c69c46e0b720c948b48670ae567323d906a7aec8faef57a5a
ssr 2e5d96024 fresh-browser PASS 955d4abc1e6844c45ea15fc2628791055c43497b802f77043eaace772a9553c1
ssr/checks 2e5d96024 quality-gate PASS efad8c604295e4128b4784750af67932b808968dc676886b4788c0ecee76f2c0
ssr/checks 2e5d96024 agent-docs-prose PASS fb6f08603d4c1d79543330e7663fefced80ff224c629f8e11ca093106e684996
ssr/checks 2e5d96024 assets-barrel PASS 572658956deb5133fe35b29e010753b5f9b493615403b4bc567442846ac1337f
ssr/checks 2e5d96024 mcp-export-corpus PASS 4fda64136dbe105d7560dea80f538bcdca63f80c711263ab5286bb05674460ca
ssr/checks 2e5d96024 publish-assets PASS 6fc34e361697802b3096be5a18bc15afda23457a40515e61ca8aae6d8f63706f
ssr/checks 2e5d96024 deps-check PASS 2d107dcc4478d3b7ba84264861568901f90f6b627d31d9ebb70615a6ccc5196d
ssr/checks 2e5d96024 exports-drift PASS d74f298df4cd5ecd56dea969394f5a324bdadb0222445fae10ff9ca69ae0e7d7
```

## Member rerun and review disposition

The full frozen Fresh UI rerun started at 2e5d96024. It passed 1,102 tests
with zero failures and zero ignored. During this command the approved
retirement removed the isolated harness and its task. The member test
command, suite sources, application code and all five maintained locks
were unchanged throughout. The separate post-removal checks above used the
committed retirement revision.

Independent S4c-2 recheck at 2e5d96024 confirmed the live route and plugin edits,
the direct and workspace Redis imports in development and production, and the
unchanged lock. The reviewer observed one 15-second compilation timeout under
concurrent load. The integrated fixture now uses the existing 30-second route
deadline across all requests and checks edited plugin content and route content
in development and after the server restart. It still fails immediately on
unexpected status or content. The original S4c-3 approval also required the
freshly recorded browser results above.

## Direct transcript SHA-256

```text
e3a21517a17df4cfea48baef246902064e4eaa8254601ada9a6d84525806d593  c3/targeted.log
5779f71d7593b01b2999f6d657ddd85401cd77ce243d93957cde3aa14582bad7  c3/docs:links.log
03c614a64d51c39e504176c64027ca62b09b1169fd2f346998a11b119c4b3320  c3/docs:snippets.log
f201c08e77ca5fa2f60c942a9a2d739c5c63b2064389ea4b567604515d02b73b  c3/streams.log
ac3785d518894efe8e88be4d2aab25bd05ffabac7674fc38998967b26c8457e0  c3/ui.log
7332747fb32726e5150a75fc2d5c4cf93b9f2bb3a646b6bc99dd7f9fc76e932c  c3/frozen-readiness.log
3b776f1594e36c564a77e2533fb2ca2cb17db0b8549a25d43889a4c0ef0520b6  c3/readiness-tests.log
55e8781f17a82ab3eac7159986c5416124a5e3a7b303a93cb85472f987454d26  ssr/before-dev.log
39be79cd9240d91fe1a7eebe19946a942bd6a36fd8e33341145b63d4219ba0df  ssr/before-start.log
1c1faea4b25288202d269b3d36be077f5c489f8cf89f778cfa65d45fbe5025b1  ssr/final-dev.log
360ef716710591ccf15c398760228cad0a83748777b8e36189337a4bbe5dac0b  ssr/final-build.log
9b4886614636d02d320051cc9b0f4f6171ca4f682788fd08d052318432b3100f  ssr/final-start.log
aa9f883a578abe65171ea8277f1809b38d6bdfa0bbeeed3d0c7a39169ecdb39a  ssr/scaffold-test.log
52b44028204bdfe3a16e99ee937d905040a47dd7fa2e11e0a245a7783af8776c  ssr/focused.log
2ecee412b4523f0f8dc19d67c970891ca126cbc0c29ba12b2083ea5cab255edd  ssr/resource.log
4897a54981ece6429f0466233672f146db34d03279b81771446610c7e59c1055  ssr/markdown.log
a152f203402f39795b6fd56257ec16f66f8abd068368a4b2cb1f96be8e78527e  ssr/markdown2.log
476f845dc9369a3b8a3278c41751ee45443a5e4e4a20b147ec39e598bc5be15a  ssr/ui.log
4bef7a488bfb486668bc76852b3fe6301b2a21773beb41aa039b606a95d8979c  ssr/fresh-test.log
4ff04bdc91aeea0859b66392ef4aa471d74cbe6b0aab4490298d01201ff75cba  ssr/fresh-runtime-test.log
978cd72f8499f2a3327c0d2a99a193c4064620f568f944aa8a86281ce8dab87f  ssr/runtime-browsers.log
876c8a61a99c17f5890eef28d624a29472b32d31c72243cf1525616ccfa4ca2c  ssr/mcp.log
5779f71d7593b01b2999f6d657ddd85401cd77ce243d93957cde3aa14582bad7  ssr/docs:links.log
03c614a64d51c39e504176c64027ca62b09b1169fd2f346998a11b119c4b3320  ssr/docs:snippets.log
c8b43314d975761ae9be6b2cafcee4fa53494715b37563323989975521265626  ssr/publish:readiness.log
7d6c7b9f3620afefec0959dff165573e64889c5e47425f098146996a43b7efd7  ssr/check:emitted-samples.log
6d87ec2b2ad3c251d297cb528a4c98446c38f19ee7c9260d13fd48c475035c44  ssr/rehearsal.log
0aaaabc78ba44c0f0467e31696d0adf87d5ee4f0eddabb19494bb98938704c34  retire/shards.log
ad1c2e31871bfd55c3d0074ae162daf48c5b9973d72822288333302d04720de0  retire/registry:embed:check.log
3ece9c9c752a04e4b3daffa56e4d5b585fb3cbaed3c4a9264eeb38f396e6e56b  retire/check.log
09a7f0d4a446fa73a01d7c1a55fac65631986d36f41bde218226672d3223d6a1  retire/lint.log
2c0776d42b6d56e20a8d702c1e46bf5a94097355a9ef139bd8e80d2f4cfa02d8  retire/deps.log
d3b0de1f7f99f15695948905d4b230bfb4205edd2b52be043cb936369076413f  retire/discovery.log
```
