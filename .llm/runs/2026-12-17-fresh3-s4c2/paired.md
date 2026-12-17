# S4c-2 corrective changes with the S4d navigation preparation

Local verification branch `feat/fresh3-s4c2-navigation-check-local`. This keeps the
independently submitted S4c-2 review range intact at 22bff18ad. The prepared navigation
commits replayed on c3ba558d9 through 7e34004ed. Neither the atomic cutover nor the
following changes are part of the foundation PR at 58a485e18. Apply the catalog
cleanup before final S4d integration. To unwind, drop dependent commits in reverse order.

## Two additional regressions

- While the 7e34004ed browser suites passed (12 Fresh and 27 runtime), quality:gate
  followed a short-lived graph entry inside a fixture's .fresh directory. It disappeared
  before the scanner could read it. A new test first reported hits inside .fresh and
  .nitro as well as routes. 4dd43816c excludes those generated directories alongside
  .output in the scanner and structured wrappers. Real application diagnostics remain.
  The tooling tests passed 66/66. The regenerated agent tools passed 36/36 CLI tests.
- Vite kept the generated project's server entry alive across a plugin edit. The
  generated router mounted the same design route twice and the next request returned
  HTTP 500. 67cb5dd35 creates a router per generation, recompiles root handlers against
  the current assets and retains child handler configuration. Duplicate paths within
  one generation still throw. The regression keeps two generations live and checks
  prefix, state, child middleware, island URLs and the untouched original entry.
  The focused routing and rendering selection passed 43/43.

## Reproduction and verification at 67cb5dd359c449df1d6ce14d48f1aa07dfe37356

- Generate the README fixture via prepareReadmeFixture, copy README_REFERENCE_LOCK,
  install the exact entrypoints frozen, and add a GET /alias returning
  basename('/a/b/c') from @plugins/workers/streams. The test plugin initially
  re-exports basename from jsr:@std/path@^1.1.6. Start Vite on loopback with its native
  loader. Fetch /alias, replace the plugin export with dirname as basename from
  jsr:@std/path@1, observe the file change, fetch again and restore the file.
  The initial scratch reproduction and the independently regenerated consumer now
  both return 200 c followed by 200 /a/b. The production build and both requests
  preserve the reference lock (7630d3629eea30f57245de53497cbde4ab7514d7cf44b02d279ae0f34f51a6c6).
- The scratch route and plugin used double quotes. Root formatting correctly rejected
  these two hand-written files. After formatting only those files, formatting and lint
  passed after the build. The synthetic Vite-only alias gave TS2307 under Deno until
  mapped to ../../plugins/workers/streams/mod.ts in the scratch app imports. The
  same type check passed then with the same frozen lock. No generated defaults changed.
- Fresh passed 383 tests with six steps. The public coordinator now has six observer
  tests in place of seven interception tests. The runtime passed 69 tests including
  the added router regression and all 27 browser cases in a separate invocation.
  Both packages passed check, lint, formatting and publish dry run. The runtime's
  11-entrypoint doc lint passed with 88 existing npm resolver warnings. The MCP
  generator initially rejected the dirty tree as intended. After commit it produced
  no diff. Quality, dependencies, assets and MCP export corpus all passed.
- First Fresh browser pass attempt ran with tooling and package tests. Ten passed.
  The defer case saw two fetches and the showcase case timed out on page load.
  A second attempt passed both but timed out in the document redirect case (11/12).
  An instrumented probe observed two submissions separated by a fresh document GET
  on the first of ten navigations. The next nine and eight more across four Vite
  restarts each requested the panel once. A full document reload explains the second
  submission. Its trigger remains unconfirmed. No browser assertion or timeout changed.
- A third, isolated run passed ten cases. The two errors were HTTP 404 console
  messages for favicon requests. Probes against the form, partial and defer fixtures
  established the failing URLs. Each fixture now serves an empty 204 for its icon.
  Attaching the observer on about:blank before navigating captures first-load errors.
  No console filtering was added. The three probes then saw 204 and no errors.
  The corrective changes from 3b234300b are carried by c6e8d061d on the integrated
  branch. The post-replay browser run passed all 12 cases at 76f9c5e8e.
  See [integration evidence](../2026-12-17-fresh3-s4c3/integration.md).

## Gate and transcript verification

The paired and final labels below name the original verification directories.
Both reference earlier stages. The ten request hashes were recomputed against the
recorded execution commits and include the four failures described above.
The first three file digests identify the live pre-fix and post-fix observations
and their driver. The remaining digests cover the local corrective work.

```text
paired browser.json fresh-browser PASS 0 a866ef1da4a978d6a1d065ded1428c4895c24bac9926c6f2ad260b44f2d843de
paired mcp-export-corpus.json mcp-export-corpus PASS 0 718fcd405148e8b654a68ee2c61bab523e8d2ce677870b1f86ff0ab477df10b0
paired quality-gate.json quality-gate FAIL 1 12c5e91ede393c424f813256dc29d08560b9901815a4c22ec624dd9ca28d561e
final assets-barrel.json assets-barrel PASS 0 1e4ec2d330c2f1e79367daa9d8274762305de39afff1c14d69cfbac09fc24300
final browser.json fresh-browser FAIL 1 42735e43887af7499100f423a6b91965403d7b806928372acff438b98e7b8f84
final deps-check.json deps-check PASS 0 e4b3885196f8820443067ac79e90e0dbad1e2116f11e4a653da853c8442f4bba
final isolated.json fresh-browser FAIL 1 769a6e2f15abd6fa0ff5d6c4f786b8f6799adbf20be1e05e28a48c31a30dafc8
final mcp-export-corpus.json mcp-export-corpus PASS 0 11b5b6ec6ac1ed390e0eca9757ef14e6c9081b47aa50edd8129322fba2cb3295
final quality-gate.json quality-gate PASS 0 7998e01b424bb274f0b3a80c941394c1f7a8dfaad3d3c389f125c296c5ed151d
final retry-browser.json fresh-browser FAIL 1 9009ded0c5e1d7ee77c39832cddd501cb3b3b70d92889bf4843d419c47ed325d
199c6509bc6db1a7b3c2b9541e188983b56f0cd9c8d5e2a40d9c31d49efbe7de  dev.log
4bddb9d5db1e8b3f07c8cb982f72956c644e7e1f26414ddce1982763cb2b849c  dev-after.log
afe02048584029425528e049cd228654a3922af3ca087c28962fa3b822c691c3  dev-check.ts
baa72bdce63bac29835a1a6fea2c96235344c6d21825e0ea60afb44c16561d87  scan-before.log
9b789f96623fe00b59b2b88b8225e084ce0dfb984980cb59b2da05e83eb334ca  scan.log
b8021d9c7022237fdc7d547eb50ad035d5fc98f7d1e8dae1967435526f566104  agent.log
d62b22ec380bfe856fe13b29419268af06f96d905c81f0a41b28f89a2f10acdf  routing.log
a8ef5524c43a85e7f912106137ebf0588b639d0e0ca33e9919a9acc1b37a8bfd  generate-mcp-clean.log
92204eea7cd9eb4e14685b03593b9deec85507ec14b7db16eea8cfcace63cad5  fresh-check.log
0d2e17aa883243810667c2c44386fbd2e7bb15049b8b3da4b9ac27bbd8687b10  fresh-lint.log
6f6a5c2d8c19442d4f4b600cc3952318014448de3f9cd6a3543a45b737e97065  fresh-fmt:check.log
7d7ee766d5801a8c43db56fa9dad58caa7faf38cd532a7c2d4da74cb1136fa20  fresh-test.log
e2e0be4832de3eaffede378e192d896b512cad2124766922f626ed0f93d3ba4a  fresh-publish:dry-run.log
2d3738a467af1bdc530afc1fd8f3e7ea0e1ee5984caacef056df9857ed7340c6  fresh-runtime-check.log
fb905385a833485b88d14ab1dcdf5b21ba7a7cb4dd9263ce4f509abbac387880  fresh-runtime-lint.log
b1cde39f9519a394a5ee6998f183727263515c6df64a2efed9829968d1738e19  fresh-runtime-fmt:check.log
9aff253174900813dbae35c8d250f8653336e7b4543d3702223ae0200077d01e  fresh-runtime-test.log
f3d0e60bad412a231d8714c2c5b128cb0f007202ff6fe91b37db578831ec9e85  fresh-runtime-publish:dry-run.log
0dd23024cd328e61456a6789fd37f46ad8fe276a3e83437e7f34f925aebf6d16  runtime-doc.log
ab5d017ed09f04ef0b249ab0dc21fda9c13a5eae74c3fe0258652aa18cf492ed  runtime-browsers.log
afe02048584029425528e049cd228654a3922af3ca087c28962fa3b822c691c3  live.ts
364a05572a7dc7c60609fffcc9ac8ad2b05d1114aa29270a126f04acfe343794  live-prepare.log
bdb22e2222d11cabb2235590d63f1d77af66f869e62eb8920b67a07e34c92333  live.log
10477b00fd6f7eef8cc32fcdccdc6a7462bd5fabf02d8d70fd3fd00317edd871  live-production.log
2f971af2e3a753dde49df91b84d8f850bd56cf4f41cee081f797abeb6feaff13  live-fmt:check.log
19c2e0c2d42c35754fd60019b1403c0efd151af4144f78abdf043c7ec3fab4c3  clean-fmt:check.log
57c6f9b710923ec479b45be0201b3e9ce41564ec1e61f0218098e0ea5bb0ae78  clean-lint.log
be4615e3f66d8a768726461a05fd73259149bca2f0a23f7cde8d6ad249d7c0ff  clean-check.log
b5a9683cb3e1cf74c458326da7af19c410fb7610c7f3f9732b9f7d9b63a9baca  mapped-check.log
8df1fdf7b3b3ec8f5168ed4ea8b8f02d1e6ffa0e8152d61bd24667e87a95c376  defer-duplicate.log
1f505918a0b45b99b2f57c291d2ed17acfb2e70f2a611811935f5234965645dc  trace1/probe.log
2b5cee0256748f1caca584fe8f3a77ff675da1cacf2324cb1749799094218dc3  trace2/probe.log
3fce3336bf4a7b7c72e34ae130c7f151599ef5724850184c7b372208d19dda67  trace3/probe.log
ee89a0426480ea1610cbed0ee9433baf6f9cc2393a51297541fe603c76abb127  trace4/probe.log
5c8074dbcb70381b9ffcade5c4f1888691729e0155dd036f89a0671186e24d46  icons-before.log
34dfae2f28afe132491ad0f0c8892b044255c8578dbc0318732b1e5e6f231622  icons-after.log
84ba434712394a6741b2c90526ce1cbd1890de44f76677c372388c6bd4c01d01  icon-check.log
```
