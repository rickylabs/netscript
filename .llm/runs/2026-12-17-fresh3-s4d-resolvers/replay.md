# RFC 0017 S4d on next after #2990

The protected branch received #2990 at 922f679c28cbab7a3f162457c2253e93402e1320.
Its sole parent is c3182c3358a3e23ace0dea93cdbae5698fe112d9 and its tree is
8d6c5ff22de8822c37645075a64153526175da49, identical to the reviewed 58a485e18.
The merge covers the foundation through S4c-1. The following work remains local.

## Integration

The local branch `feat/fresh3-s4d-next-local` starts at that squash commit.
The 24 changes from 58a485e18..a457d3232 were replayed without changing any
intermediate tree. Each row below records the original commit and its equivalent
on the new base. See the [S4c-3 ledger](../2026-12-17-fresh3-s4c3/integration.md)
for the browser, CLI, UI, release and reference checks on the earlier trees.

```text
614601b47743fe0a6832449e4e4fb7d31ee97790	9b80c9577e7fca0ef5379b1debb49280ba54dd91
2023088d6a841256fe6bb6d0840791192ea8baee	bfee4d3a0ee902e5898bb912337d824871ec9f01
bfa33dabbc880333dab4bbf41930e6de3d7aa507	e70a5ae9a387e2050194e23ae5f65302840f0abc
4d7769b9d07fad72ca67f120dd814cc1592475f4	9f461f128e8848cbd6f35eac36038e70d0e02b76
5fe41a3d0124f55b26c744522980ee518a6948cf	54eb3400ab05287c9863465290921f6b96579ea7
fbde089f7976b242084ed8886c210e1a3ed108fd	9012569162dd21541bd22160f829f7dfea2133cd
22bff18ad16b9410fb6c91184cd6c90e7f853280	5df13923267762eec4d639523a4dc2a418145587
c3ba558d995e110adf9cf8c4e91e5ffd179afd16	50539ecf532adad844723d70c3746f808fa97388
d3a0dfd367b03ff5d2ba5ab9d8acd875914e9e31	c4b0c53422a360855fd707402d902dc54f572f75
73fd7b858a4f3b1bc850a28f34d39f2e037f1a44	e8f1ae4552187a91293b4f965854939a5bc56f7d
c6e8d061d50eb2a17415cbd151ebc9c092a25c05	6527e1387ce65e3062bc3cf539d88d2ba2f249ef
f95f64da5cdd002dcbb97c81b956e51cd841cab4	a934751ef8623432d6e947b44880475ec15a9f27
bdb0a1b6948b423e350d6e1f2b932c40c74d404a	bb3f01b220cd9a2fc14bbd5c2ad05a89626bfe9b
d7b546ec05ddbfbaac233d996479dc0f0f3d8b68	9c39a0e561ea7462686ad550eaeb24f3c8e9df91
b34d268a0f7578f3c3b73b4c66acf5dfdd5dedca	81cd9640dfc04ed8a01135ffd430e57fa5ac08f6
eec97dc4c9adc3d00f28a9829e1f3594c46c8903	dc55a45693c4d8a0107219cd0e1846c4cd344eae
d48830059a396223f8586e0bddb43994cbf950db	0a2293cbc6041567ccf9133ceebe994b9274256a
76f9c5e8e0a1d3ec91b2e70895d3e7eda664d5a2	a3a0fdc3076a562391927ea086cc10a15afc9a26
96f27e2862772b40008f51257b57ca3ff4396729	2fb4f79f084815efd652e8592600f1ad7cde7c03
fa213c7fb81f91ba503aa4b865bd246c31c88322	ba2c9f347271a44f326ce50524de4685639dad71
145d480cdd588162bc1213be324a7f38bfec9a4e	8b6449f852d1244ebdbacc367d2c101edf7b5dde
3ce7973e266569cb8f9d7fd975cd2925f3422943	d4b5404b87abf8fa02cfb7d195e625c6fb33ee0d
2e5d960245fb3d1008c9d6ce7f2224e14681b075	fd5255839fe8f5a9f707addb37ff7fe19c72ab10
a457d32324da6e3ceb4cfcc270ac9d9da0119da3	5dc781a1ccd141f1bb4f7aae50cb6fb489549402
```

The [resolver implementation](./worklog.md) and [isolated evidence](./gates.md)
replay as 2526b15fa, ef5b3e870 and 3bfab2c78. The combined tree at 3bfab2c78
matches Git's merge of a457d3232 and 1d825591a exactly, including both the JSR
entry check and the established server external handling. All five maintained
lockfiles match the pre-retirement implementation. The isolated comparison
harness and its own lock were retired with the owner's approval.

6cac54925c38c87d3f344f6bbee8f4395796211d adds a regression for editing a plugin
without changing the application route. The fixture uses the original overall
30-second startup bound, including the first SSR compilation. The built app
still has to serve all three routes with the new values and an unchanged lock.
The 17 focused tests passed. All 14 Chromium cases passed in the combined
Fresh suite, including both production consumers. The JSR test uses a local
registry and the two packed packages. It closes the registry before the frozen
build and verifies the generated server in Chromium. No package upload occurred.

Quality rejected the new test fixture's divergent @std/path range. The one-line
correction at 301eb66c607bd880f9e2b51d5fc1e7322e4e4ff4 uses the already locked
major and a basename subpath, then switches to dirname from the module root.
The direct centralization check and actual generated app test passed after
the correction. Only this CLI fixture string differs from the browser run.
The member tasks, browser code, framework and dependencies are unchanged.

## Boundaries

The CLI runtime smoke for #2990 applies to the earlier foundation. Further
adoption, service hosting, standalone output and integrated Aspire verification
remain separate. Keep the S4d evaluation independent of the earlier approvals.
Fresh standalone documentation lint retains 50 diagnostics, including references
across public entrypoints. No exception was added. See the resolver ledger for
the reproduction and comparison. There is no approval here to publish a preview.
Rollback is to retain the protected foundation, omitting this local follow-up.

## Integrated verification

At 301eb66c6 both members passed check, lint, format checks, tests and publication
dry runs. Fresh passed 383 tests with six steps. The runtime passed 69 tests and
its 11-entrypoint documentation check with 88 upstream resolution warnings.
Seven repository checks passed after the standard path correction.

The first nine rows record the execution commit, gate, outcome and recomputed
request hash. This includes the earlier failing quality check. The remaining
rows are SHA-256 hashes of command transcripts under the local validation
directory's s4d subdirectory.

```text
6cac54925 fresh-browser PASS f26c292e0ed77d0dfac3547bec0e8147a33dd6ca48c1fbdc070e688b52fd5ccd
6cac54925 quality-gate FAIL f98a545108b63894de7902c9cc2a4f908dd988b140a0792e6adb1c4d02950f0b
301eb66c6 quality-gate PASS 1babe9a29af68c31fc7f583f4906664b3fe44c8647ef9cb6521875a8635ed9eb
301eb66c6 agent-docs-prose PASS 72a263edc7df50a7fd7baa8efc460bfe05239918e6591b86f4fa4763ddc0bf55
301eb66c6 assets-barrel PASS b0bd928d4f720846b0b1f8b2cf98575c970e5f9923eec7c60e6d4d5e80ceb343
301eb66c6 mcp-export-corpus PASS f41b10fd6cfba49e575a06a04e925760234c7e4f5864b9c75a5f299f3321bde4
301eb66c6 publish-assets PASS c5b9bf882e553a50d3b9f2805dddbf5974514cb53dcb0a4f2996c9d67ab748dd
301eb66c6 deps-check PASS 863d0c13a3f8a488a24703aeec485d4edfc5c6a7229c30f96caac24e004ba20e
301eb66c6 exports-drift PASS 8ef928adbbd020c501a64b6ad4ba619db232f225f0b9d5226d418d8535259fb4
76bf0f9a329f0720119ee75e911dfc50a2805b615f7550fea28c384f787def5a  consumer.log
d629eb31b9d787edde58653d1f463ba86e0608d54c58883ea4ea88b1c4759dd8  scaffold-test.log
cee87faca6a0983babc5847fafa986fbba4ac87f15e9c6117f168f728060e26b  scaffold-recheck.log
e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855  centralize.log
92204eea7cd9eb4e14685b03593b9deec85507ec14b7db16eea8cfcace63cad5  fresh-check.log
7bb4f377b63adfba9748430b8cccb980e721710236c2868c122dbe8382ed0008  fresh-lint.log
af9ea2525bfb688ba824ce9fd425b00a5e50ec270b5abaeaf5cf3f7641df8079  fresh-fmt:check.log
1f1917937e2cd8b13bdc08f449f54ef6f2075b858f1865a48490bdd645d68526  fresh-test.log
6801dd572d299d69ee1d3207d49681b1372ead282e1a38f420fea1a305c62bae  fresh-publish:dry-run.log
2d3738a467af1bdc530afc1fd8f3e7ea0e1ee5984caacef056df9857ed7340c6  fresh-runtime-check.log
fb905385a833485b88d14ab1dcdf5b21ba7a7cb4dd9263ce4f509abbac387880  fresh-runtime-lint.log
b1cde39f9519a394a5ee6998f183727263515c6df64a2efed9829968d1738e19  fresh-runtime-fmt:check.log
76728fb99237b3efffe6c4e8a8fc8b53f9481fe7918d021c22b752ff662cc8c2  fresh-runtime-test.log
11f5a533711e575b84d72b105d1c29c9aa17a06fdf9ac3f7bd078243467a84cc  fresh-runtime-publish:dry-run.log
0dd23024cd328e61456a6789fd37f46ad8fe276a3e83437e7f34f925aebf6d16  runtime-doc.log
```
