# S4c-1 gate evidence

[Worklog, commit labels and file list](./worklog.md) · [Drift and rollback](./drift.md)

The local receipt root is `.llm/tmp/gate-receipts`, with directory names
`fresh3-s4c1-<step>-<short SHA>`. Recomputed each hash with the repository's
`sha256(canonicalRequest(receipt))` and checked its unique invocation ID,
working directory, requested and actual Git heads, outcome and exit code.
For both interrupted requests only the initial request and nonterminal
state could be verified. They have no exit-code field. The direct CLI member
transcript is authoritative for the eventual result. The final check group
is labelled `member` in the table. The earlier `final` group identifies the
generated-only commit before member test corrections.

All 13 gates on `d3064d0b3ad80ac56ad299d39cf1895257a620ba` passed.
The root check covered 5,120 files in 43 batches with zero diagnostics.
CLI quality covered 1,315 files in seven batches with zero findings.
The dependency and repository quality gates returned success with warnings.
The JSR specifier guard scanned 3,759 entries with one allowance and zero
ranges. The emitted-sample check covered 56 samples from 42 artifact paths.
The MCP export corpus contains 47 packages, 396 subpaths and 11,753 symbols.
Its SHA-256 is `033e2c7779b5f73286b43d6c611777a432a4bc6289884204b087d8ba5ba47066`.

All 43 requests below have distinct verified hashes. They include 40 passes,
the inherited generated-docs failure and both interrupted test attempts.
The separate full CLI test at the same final implementation SHA passed
2,836 tests and 727 steps with zero failures and three ignored.

| Step | Command | Result | Receipt request hash |
| --- | --- | --- | --- |
| consumers | `deno task check:netscript-jsr-specifiers` | PASS | `4df711193b17ec69f7bfcf52af6086f5f01bdab8e3c5045858ad9245840c62f1` |
| consumers | `deno task check:scaffold-versions` | PASS | `94053cf454adc3154a215b8462ff521a386ef51f7a8c0e0551ebf5528231bcc1` |
| final | `deno task check:netscript-jsr-specifiers` | PASS | `f192b9dc0266b3ba526b25857378398b57914de5ea028136ec78db81adbab5e3` |
| final | `deno task check:scaffold-versions` | PASS | `3bae3cead81b9e60bbfceb1229f1f98a06ae3fbddf37c1544c128e728f809255` |
| final | `deno task --cwd packages/cli check` | PASS | `c25a8b88347674bbdda61566de162ae0de174d0265a86993283483eb59c5cf19` |
| final | `deno task --cwd packages/cli/e2e check` | PASS | `aa2250128bed72986795a1957e78b6aa2200e40c95c0ebe614ebc0b66cdab0ac` |
| final | `deno task check:emitted-samples` | PASS | `dd4f14f2f491887039f841bf6b1ce6aa1651c3fa8a0b6e655fd521f6117dd52d` |
| final | `deno task check` | PASS | `ebfe4c95fb39362965476632f318fdaf265f8ab087ed469b5d4514775c42a5c8` |
| final | `deno task quality:cli` | PASS | `2377e4db758ee025491714322b405d964feafbb79657c59107dc6350a0cf754e` |
| final | `deno task check:agent-docs-prose` | PASS | `bda594ae2c67832291493df5789c691b02545979a09187ee146757587ffcecba` |
| final | `deno task check:mcp-export-corpus` | PASS | `3d9dc56326d48509b5fb5838f9f4dd32e0803cb19b04f9c1b707718f57516639` |
| final | `deno task check:assets-barrel` | PASS | `707fb099336da6eb69b62c565ac680fd4567cc57642ef852e843f1bfce5922cc` |
| final | `deno task check:publish-assets` | PASS | `210d2e5dc4cfd3bb10021b033dc1280fb38243d1c59b891e0994af6d44fcd5ef` |
| final | `deno task deps:check` | PASS | `b60aae1351a03536706c812d4d90b8e889d28f68ca48cd19d02c8aa5f0a77be6` |
| final | `deno task quality:gate` | PASS | `71074c520e7dffd58131347c325a0a2f27ef00e79866dbfa45b1eb69dd9a46a9` |
| final | `deno task --cwd packages/cli test` | Interrupted | `9f5136610a5241efe3a2f776d6f6cdf49fd2a8dacd54330423b67a396c66ed16` |
| member | `deno task check:netscript-jsr-specifiers` | PASS | `822e1771bd56a92c11dee1b2dea56fd1e6353cfe8092b9ead16991c5c9da5d46` |
| member | `deno task check:scaffold-versions` | PASS | `34cc451122e028ea82485e6cf6687c8ae75757c0ee42bdee4487ed047a4071b2` |
| member | `deno task --cwd packages/cli check` | PASS | `0df1a96a3684bebd158411fc2d2f0f3c0d6b7bb5180b09b5b0bac579c826749e` |
| member | `deno task --cwd packages/cli/e2e check` | PASS | `01afb5ff242868d35b621d2a5aa29ba6badf6ef3dee8732cf685455c2f6171a9` |
| member | `deno task check:emitted-samples` | PASS | `8c57b42e4a4ffabd3fe8ddf504760e89083e07c239dd8625383dd3957573e8da` |
| member | `deno task check` | PASS | `25cd237cbeeb05cadfa05d4f2bb97001239e9b535e195dd71d6654483693c92f` |
| member | `deno task quality:cli` | PASS | `766da4164939597a780e2d9a61d13747b49e16c48e69fa92337e13d38417dfb5` |
| member | `deno task check:agent-docs-prose` | PASS | `31536f07144de7c692588f747211b209ec84deb372656afecbf2dfd9620e5218` |
| member | `deno task check:mcp-export-corpus` | PASS | `4c5fa380250d53de28d21467221efa8e46f38bc6f781481fbdc6da153b6755b8` |
| member | `deno task check:assets-barrel` | PASS | `1852ee6e57be1fec7b81acfc50a083baaf782acec29142c2786bebcf0a8bf772` |
| member | `deno task check:publish-assets` | PASS | `bcb3d53e0f99b1009808a734335006380e5cd64a0b4dc721a6dd9a33d733cc46` |
| member | `deno task deps:check` | PASS | `6be1049f4c6978116eac4a2d91ac57f6b42ec8e2b4e2e8c50f7a79248c33086c` |
| member | `deno task quality:gate` | PASS | `0d53a8385fc841085414020703a5cdcb37a00bb85d035eb2c968742cb0eaa1ee` |
| verified | `deno task check:netscript-jsr-specifiers` | PASS | `2a401caca26ff46dd72e62df6439c496ae8c98d1066a88daa7230386ea376d8e` |
| verified | `deno task check:scaffold-versions` | PASS | `22dca8c00c1bbd7ba7def7d9825f95c8407bc769f692245f0a5d0790408f9a1a` |
| verified | `deno task --cwd packages/cli check` | PASS | `bce6a494f5a9f3fe9aef544478727fa9b04beb89f5525408fd9dcdb4d8ed0b9e` |
| verified | `deno task --cwd packages/cli/e2e check` | PASS | `66aae692e8e38e499290be5261df14ace6cfebc5d7f6bcce9dc9b5c30c3891f8` |
| verified | `deno task check:emitted-samples` | PASS | `25e1a057c390c7b1d6ddcd2635ebf5f310d327c4dce3b9caca40109cf8a048da` |
| verified | `deno task check` | PASS | `cdc4f8b166c08839b2d8fd37c31dd89a0afa6da69ef553532fb9102fc81a79d3` |
| verified | `deno task quality:cli` | PASS | `31dba13308d7b1b436aafda330fd0cc9a818b00a9e4e63d699c5a5fdc23ea342` |
| verified | `deno task check:agent-docs-prose` | FAIL | `e6224d5ebba3ad7279b8a1162b49d8548e00398e3282fc530d064d7a8a506b39` |
| verified | `deno task check:mcp-export-corpus` | PASS | `d2bba26d62701859eee848db73b37401e7d74c429bf88e607b93b54194f21f40` |
| verified | `deno task check:assets-barrel` | PASS | `6364a39c76941da73f6fc5d25d7998c913601b89509d2d684c77e8f86011c3e1` |
| verified | `deno task check:publish-assets` | PASS | `11c0774b39a569e5200004a7656a58eae9cb3578d7a525e3bc20551591011f82` |
| verified | `deno task deps:check` | PASS | `4fd6a57588f52ed9b39b7a852f157156af72151bd6b57bd320d37d52730475e3` |
| verified | `deno task quality:gate` | PASS | `f407ec214d535b0da7fc514bbb07b2ce2e2bca23db6e94e978edc8f213150deb` |
| verified | `deno task --cwd packages/cli test` | Interrupted | `cfe1c045bb84cd6ce006efe2e6f26430e1416f40f2bfbd137fa0bb8e0d0a4313` |

## Direct transcripts

Local logs are in `.llm/tmp/fresh3-s4c1/`. These digests identify the
captured bytes of each run, including negative controls. The worklog and
drift report give commands, outcomes and the limits of each probe.
`direct-member-test` is the first complete run. `checked-member-test` is
the complete rerun after the fixture fixes.

| Local log | SHA-256 |
| --- | --- |
| `red` | `6bc06aba48f66a003fd37248e13a783d2c46dc4ddad016abbe62f2b733f986a3` |
| `core` | `dd652f9da9d48e030a6b76efb28b65a83bf257678cf612fc8aa42b985e8b1a4f` |
| `markdown-registry` | `5ef950af5ebfb0de9a8b9c539b06d8c852cdbf3ac4cb55f874b4e465492eb2b2` |
| `title-red-log` | `f1673df633bd289e0f8a4e93363eafef9390202b0e96d6c8a3dfe467623a1c10` |
| `final-core` | `b55d76c038cad805fa29bf80dbb91194a2e1d6d508b469a8dd727eda5aa1d15b` |
| `markdown-final` | `920e97516b91932d10ae60e8453492d6b67d18e198358c723589f268a54db2f4` |
| `final-scaffold` | `b235ecf3f3145f1479b63dfbfba4c2d00fbbe71bf7295b238e160b1758aaed4d` |
| `final-showcase` | `5f578b77d9d3e128c064ec8bf12f2c19772ef213fe703920b4443abbf4ff2f24` |
| `final-browser-report/browser-report.json` | `f086b1944b6270fd2ac76659df0e478e7db46d8f0f0910317a3a1a68a2aacef6` |
| `final-showcase-report/rendered-tests.json` | `803506721ad4d836d0790ad2d6389b0a598968e97955bf1cd8a898b3b09d1a32` |
| `direct-member-test` | `07ce318fb4604e87c30538ac6ab85fc6f127ac6c392716669de5420bd456d545` |
| `recovered` | `4ed1d87dd224d5bb208e46f4fcf5edd96b3a028488ce7aec786cf8d0390ca8bf` |
| `checked-member-test` | `369257f20c3ca4cd3d223c7de7b78830b051f3954c3e0d0b4d7f0679aae80d12` |
| `materialized-second` | `1ec12a7927d16e3ca14f0ff6dd04641edda4f183131743427490a3cb6246c7cc` |
| `public-final` | `b289c06ab2e5ab28d02df2b425e9e4fca252808081a0c38811dc97bd08a510d7` |
| `public-cold` | `12110e03ca86ee2adf078945e2037b7acca7958643d92a9abc3848c708006293` |
| `standalone-log` | `8c81727b5498f36b9f0e390ad48e29b1210dacbaba4cda455762471bce1ff29e` |
| `outside-log` | `6113fbf1aa8b3d734e4e6f243120625c0fe46a711f489bee09d1c280aa7ca72e` |
| `jsx-log` | `63ca44bb6689bf3eb35a65ab66252270682892e12d0768ad03b76e6c9015c27f` |
| `artifact-log` | `b13d99788c6490c386ede7673e8b28afbef400e6be1b2f2c75eaea4e6462fff3` |
| `artifact-pack-fresh` | `14b54ac1926cf6e38c25dac57f0a54b1935e11769ff850a50b5ac3a1f3a54731` |
| `artifact-pack-fresh-runtime` | `95367582de476c7051cf4b329870f672c46a0a93e40e2c4074ad8f76dd6c8b17` |
| `artifact-jsr-build` | `97ffc38626bc8b552ce45a2e23c5fb5910f80136de9a86be5584957119436437` |
| `artifact-jsr-entry-check` | `0bbf5b1096be6631ccfa4fdb6c973b60409d38e2c7f61cfce6cc43dd711a47f3` |
| `artifact-jsr-config-check` | `c1b88ad81696fa5a5b0d4ec947e2b7472da2590f35cc54b10c6d2c9007a5265a` |
