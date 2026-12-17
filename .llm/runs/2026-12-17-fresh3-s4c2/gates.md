# Validation ledger · RFC 0017 S4c-2

See [scope and ancestry](./worklog.md) and [drift and unresolved gates](./drift.md).
No CLI runtime suite, Docker, Aspire host, benchmark, publish or remote job ran here.
A passing member test or local receipt does not grant merge clearance.

## Implementation results

`ea6adb17ddf7ae39446fece6d134ce2a3af58eb4` ran on Deno 2.9.8
(Linux x86-64, TypeScript 6.0.3). The official runs used the repository's
allowlisted gate runner with low process priority. Browser tests used local
Chrome for Testing via the repository fixtures and an isolated Playwright
session directory. RAYON_NUM_THREADS, GOMAXPROCS and DENO_JOBS were 3.
The CLI member wrapper used a 75-minute timeout because prior full runs took
over half an hour. This was a single test command, separate from live CLI E2E.

- Root check passed 5,121 files in 43 batches. CLI and CLI E2E member checks,
  CLI quality, repository quality, dependency checks, 56 emitted TypeScript
  samples from 42 artifact paths, scaffold versions, the provider boundary,
  NetScript JSR specifiers and the UI registry embed check passed.
- Fresh checked and linted, passed 383 tests plus six steps, and completed
  publish dry-run. Runtime checked and linted, passed doc-lint and completed
  publish dry-run. Its initial 64/66 result came from two registry tunnel
  failures fetching crossws during fixture setup. Rerunning the identical
  command on the same SHA passed all 66, including both offline JSR builds.
  Fresh member doc lint and the joint comparison remain red.
- Runtime browser probes passed all 27 cases, including 390 and 1440 px
  hydration plus the render negative control. The Fresh browser task ran
  eight suites with 10/11 passing. The single missing public navigation
  event remains visible. Form handling, real route binding, Query snapshots,
  defer swap and planted double-swap control, worker DB updates, route purity,
  modal controls, terminal EventSource and the two-origin MCP test passed.
- Fresh UI checked all 493 selected files with its own frozen lock.
  The full suite passed 1,101/1,102. The S4c-3 gap-install fixture was the
  sole failure. Its paired scratch controls are recorded in drift.
- The full CLI member command passed 2,836 tests and 727 steps with three
  ignored, zero failures in 36m50s.
  The direct scaffold gate tests passed 182 cases and three steps. They include
  browser auth controls and the generated two-build immutable cache test.
  All eight catalog/generator tests and 42 steps, and all ten combined
  showcase AI and stream resource cases passed.
- Generated asset barrel, MCP corpus and publish assets passed. Agent docs
  prose fails in the S4c-3 preview generator. All four tracked lock files
  and the CLI, UI and MCP generated files matched the implementation after
  validation.

## Verifiable receipts

The labels match the commit table in the worklog. The earlier `verified`
and `atomic` labels are run identifiers. They carry failures. The `verified`
root check wrote extra root lock rows while executing, so it is diagnostic
only. The `atomic` UI test started on the second candidate and finished while
the CLI-only correction was being prepared. The first `atomic` CLI test was
explicitly interrupted at exit 130 when its cold build exposed the wildcard.
It is superseded by the complete `final` runs.

For each JSON receipt in
`.llm/tmp/gate-receipts/fresh3-s4c2-<label>-<first-nine-SHA>/<key>.json`,
recomputed SHA-256 of `canonicalRequest` from
`.llm/tools/gates/contract.ts`. Checked unique hashes, gate ID, invocation,
reported and actual Git head, working directory, expected timeout, outcome
and exit code. Also compared the complete stream hashes whenever the
receipt contains the untruncated stream. A receipt proves its command.
All rows, including failed or interrupted attempts, are included below.

| Step | Command | Result | Receipt request hash |
| --- | --- | --- | --- |
| atomic | `deno task --cwd packages/fresh test:browser` | FAIL | `b972fc865b306850bb87e43a2389da9b140b5287c61b8ce96b63ad9f1789ce1d` |
| atomic | `deno task --cwd packages/fresh-runtime check` | PASS | `2dc2f30b83aa637f2e3f44f7af9858f6147020658992221f6bf33721ea8f266b` |
| atomic | `deno task --cwd packages/fresh-runtime lint` | PASS | `ac480816140098f0cf583ef082491f58a3a1fbf6222429297251c12efb255dad` |
| atomic | `deno task --cwd packages/fresh-runtime test` | PASS | `e59a9ae4bf78c59ac45c0f30c7a26f858c904fa9d3dd6ae13f6963cba42aa483` |
| atomic | `deno task --cwd packages/fresh-runtime publish:dry-run` | PASS | `c6c084fcca8619f4cc11af3c75ad97f3603ccab1d54f7ea560a811e831cc0e3a` |
| atomic | `deno task --cwd packages/fresh check` | PASS | `26495875cd2a9eaf56691f0be14534f8350f9f11d3eade1280421dac6ef63edc` |
| atomic | `deno task --cwd packages/fresh lint` | PASS | `8504fd44fc0c1be05073977444c4d6e4af16d7b8f883d5e17a25441c478832bc` |
| atomic | `deno task --cwd packages/fresh test` | PASS | `c01102cee1f368542e657d9f0f3d1945f32a7326f8fe4c3ab34fa8b55cc8e98f` |
| atomic | `deno task --cwd packages/fresh publish:dry-run` | PASS | `dca60c31feda028b70646d50dd019eb48c1c723a9da975321cf678978430ae23` |
| atomic | `deno task --cwd packages/fresh-ui check` | PASS | `dc23f491a696cc60907742aae55467f29b0bae58949f76c57fe52e3bb832bd32` |
| atomic | `deno task --cwd packages/fresh-ui test` | FAIL | `c4a9723684908e43ea3659d89d539cd030864cb84aa1ef984183aa2d0518fc76` |
| atomic | `deno task --cwd packages/cli test` | Interrupted | `dd93ec2d8f056cccb721278716fedca7ff7f9cad33496f4a03e0daf67aacc664` |
| final | `deno task --cwd packages/fresh test:browser` | FAIL | `884c0ee84c7b466c6b65b621a9f4e8f782044856bf2d6baaff7b3af484af2106` |
| final | `deno task --cwd packages/fresh-runtime check` | PASS | `dc3990fa7224944d4b0efa468724cb747ddcf098b39a3aa2ca565f1d95cd1fe6` |
| final | `deno task --cwd packages/fresh-runtime lint` | PASS | `6fc16f5f899f29bbb7bd3d7d78ceb65182ef6fbb821807f5d22893f131108005` |
| final | `deno task --cwd packages/fresh-runtime test` | FAIL | `fb01190d4dde6facada66d7a20454f2976b071f8d10a42f5be83154e884c3aed` |
| final | `deno task --cwd packages/fresh-runtime publish:dry-run` | PASS | `358b968a467e06b77bf746ec563d4cbe3054fb2bdb46d39fc56933599496baf2` |
| final | `deno task --cwd packages/fresh check` | PASS | `d7d5470b487abbc63cb1100a993f2e59ba35a2b3dd4585652a95d88b9bbfefb6` |
| final | `deno task --cwd packages/fresh lint` | PASS | `0e622686007defd7b207b94cede3645d381b1700a59f50ca07e752e0233da579` |
| final | `deno task --cwd packages/fresh test` | PASS | `f6728a3381591c7e0afacb5dc9069e43600d33e8b32ad4d80fd2df3884e69646` |
| final | `deno task --cwd packages/fresh publish:dry-run` | PASS | `f47679311e8d1df52be5558c67f639d56e55c08e146fad8e0c778cfd25a188d0` |
| final | `deno task --cwd packages/fresh-ui check` | PASS | `8a7706aa71f478137e7aea120fa997594eeb9ac5e7b0edd6519c35b17c21b34d` |
| final | `deno task check:netscript-jsr-specifiers` | PASS | `00d9a54f53bfc0c67c7be2e77aaf84c8e5697022dd7578ec4aa958a3aefbaf7c` |
| final | `deno task check:scaffold-versions` | PASS | `1af2a6e8a0df79ba7c0374d554dc66d88a042cf53ef9fe0c6457e9c4fcad5860` |
| final | `deno task check:scaffold-provider-boundary` | PASS | `16e1bc205a8c53f83fd8734ea50592b8a320bb0b85b145650c76eef32cf07a2d` |
| final | `deno task --cwd packages/cli check` | PASS | `0ae9b20167c745ee1776d3fc5a0ec632cece7790f8fd3d1cc9f248deb9d89187` |
| final | `deno task --cwd packages/cli/e2e check` | PASS | `0560497d0b4928ffbba7d420bc9689f1164f24ca9996ce160ecbd06504bba0bf` |
| final | `deno task quality:cli` | PASS | `f2e6e0748dc2ab436083ba7f743d48d466eff0474046493231a34f86668e8188` |
| final | `deno task check:agent-docs-prose` | FAIL | `67c9b7ebeb6f2cddfff60a5ce1e80532124ba5f8de089a66af3e0e8d6f3c7ba1` |
| final | `deno task check:mcp-export-corpus` | PASS | `37f63b6bfd19db6a98c15a11160fb2f0f04c5a1fbbe58b529fa42d2a8021a4be` |
| final | `deno task check:assets-barrel` | PASS | `7b504e55af696359078011742248457ff0c0e7172f67189601caec39863d112d` |
| final | `deno task check:publish-assets` | PASS | `69f99dcf25fbaa676fbe9c07689152ea99c0f0ab6472f3dad9813594f79df276` |
| final | `deno task deps:check` | PASS | `63bacbedea430a7dadffde66aded1a05f4353154baba18db4a81107777c79f5f` |
| final | `deno task quality:gate` | PASS | `2b2d31a6dc6d83253dc16db32ca4a0ee1efcd7e42cee3f9c65d127a3e390ce9a` |
| final | `deno task check` | PASS | `fca966c7a0446036381124fb080c13054f1c8da5ecfb41813849502483e2ce4e` |
| final | `deno task check:emitted-samples` | PASS | `5a613cf008ee8622b147bd6fe34304d6a94ced71a07b7a34c559cf2af52021b8` |
| final | `deno task --cwd packages/fresh-ui test` | FAIL | `ab39bd770f150eea81e0bb4cf597d58614a74638e7f63b1f26e9761a99689208` |
| final | `deno task --cwd packages/cli test` | PASS | `e46cfe05d50c45c0b17756eeee0db2643337182f1966cc702aea72bc427da768` |
| retry | `deno task --cwd packages/fresh-runtime test` | PASS | `5f8bf0ba1b7afe0c86d516a028f990685fb6626aaba04275287bf18d451f215d` |
| verified | `deno task --cwd packages/fresh test:browser` | FAIL | `4f913997b3b4c445096474187a398d12a6adfc724706b1a0bf4c79650ca8a445` |
| verified | `deno task --cwd packages/fresh-runtime check` | PASS | `972b6b74f53f9759560732ac35aa7e705e50eabc395f1ebcdf19e0ba8a5193f9` |
| verified | `deno task --cwd packages/fresh-runtime lint` | PASS | `f94ffb377d123784da8a4b4f14f5135ad4a8fbf042ecb4a4f8970a3262b2f415` |
| verified | `deno task --cwd packages/fresh-runtime test` | PASS | `bdfba603b08ffcaaa9fb9222ea070a2abad36ef754afac938ed18e824acc8aee` |
| verified | `deno task --cwd packages/fresh-runtime publish:dry-run` | PASS | `480a994ce2fce3d924c9576fc3c9e7106014fbd8cb0616892a07f2a16aa53210` |
| verified | `deno task --cwd packages/fresh check` | PASS | `8d4838202f0764aa5826decc60d9183e0fa3478aaa5cd806c6ebf9f721a6215d` |
| verified | `deno task --cwd packages/fresh lint` | PASS | `1144d9980db007d8e4c3b3b6ccf47a0db8cb0cf65da3f8fc7fe714c4e53e2c26` |
| verified | `deno task --cwd packages/fresh test` | PASS | `af91e568cd62eedcfce458bc38cc77ca9da733692ffca5cd65bd7a5cb00373d6` |
| verified | `deno task --cwd packages/fresh publish:dry-run` | PASS | `41ce012d917a3d811332a661d777e976a1babbf1d0c8995395b8912da0524648` |
| verified | `deno task --cwd packages/fresh-ui check` | PASS | `391b98a9fe0ac3e87e2dbf32929e425768b6d1810fc690fc8e6e7da451aa0ea7` |
| verified | `deno task check:netscript-jsr-specifiers` | PASS | `91620f1b65d51e9971a7e263cc169959b56c24323400aa00c3264af6c83d30ba` |
| verified | `deno task check:scaffold-versions` | PASS | `a1879bc2c22c4e48b2e51391fb22f8086da7633b84ecdc840667d2d8d4f44ac8` |
| verified | `deno task check:scaffold-provider-boundary` | PASS | `37d0fc28309d29896d1d297c97480443875f9c1fe073290197ee544950a4da5c` |
| verified | `deno task --cwd packages/cli check` | PASS | `de5e92889a0bd31a7117df9a8a4a9c927df9e2da727cadcf4eca9a731ba5c3f7` |
| verified | `deno task --cwd packages/cli/e2e check` | PASS | `f1a88bf8f5db8dbf41e091b2bc5b6d509e89d203d2197c1d509c6d351de1f344` |
| verified | `deno task quality:cli` | PASS | `416c8b16d4f74bd2c845459ca7b988f521bb2ce09fd5e5c7155f22aba7e09351` |
| verified | `deno task check:agent-docs-prose` | FAIL | `c683cca25af34b040dbd1fd125671a3f7499c57000a9499cdc65ae01227a7544` |
| verified | `deno task check:mcp-export-corpus` | PASS | `ccfe6d0957987a1064742b1c481e961f0c4de2bc2341d37561a3a5e583c0df4a` |
| verified | `deno task check:assets-barrel` | PASS | `ed85b747a6946dd280e95b584a456f7e041483df5cdeeec9abfdb05a4b343da3` |
| verified | `deno task check:publish-assets` | PASS | `599ef83abc4a11d48f010f4fd071294725113bfdb72996376f44fb0f7fb9a96e` |
| verified | `deno task deps:check` | PASS | `b3870b111e2c00ddc758e221cf14b326fe8aa0be2978261be4f7ceb05f6f5d50` |
| verified | `deno task quality:gate` | PASS | `a7beb236af031211b4bbbe9d6d5b83cc1ab7048f4bbe635264dec4c71eff5b96` |
| verified | `deno task check` | PASS | `646c34881c17b7f2eb9867b3c33395c407d0162a5f9316515b9b6a8c6b29e92c` |
| verified | `deno task check:emitted-samples` | PASS | `8140006dc9d26c2b324ecf26bdc59acbb4a2219dbdeb3c78b261835f37ae0352` |

## Additional probes

The following hashes refer to full unedited outputs under
`.llm/tmp/fresh3-s4c2/` in this checkout. This section covers direct
commands, not additional gate-runner receipts. The cold staging, frozen
negative controls, import resolution and failure boundaries are detailed
in [drift](./drift.md).

- Ran `deno test --unstable-kv --frozen --allow-all` against both
  `packages/cli/e2e/{src,tests}/application/gates/scaffold` directories,
  runtime `tests/*_browser.ts`, and separately the AI showcase unit and
  browser files plus streams `resources.test.ts`. App catalog probes included
  `scaffold-app-catalog_test.ts`, `generators-config_test.ts`,
  `production-theme_test.ts`, `route-templates_test.ts` and
  `fresh-runtime-scaffold_test.ts`.
- Ran the UI Markdown and registry authoring files with read, write, run and
  env permissions, unstable KV and the frozen private UI lock. The unchanged
  production build case passed. Verified the root grid type check against the
  root lock and ran the real notifications test with KV and loopback.
- Ran the existing member `doc-lint` tasks and `deno doc --frozen --lint`
  with all 28 declared Fresh and runtime exports from both revisions.
  Compared diagnostic category, message and source path as multisets.
- Parsed `deno run --frozen --allow-read .llm/tools/deps/scan-npm-catalog-compliance.ts --json`
  into a failing check restricted to the two adopting manifests. Asserted the
  active pins use `catalog:` and rejected every warning apart from missing
  root entries. The first scratch assertion incorrectly expected UI to declare
  a renderer directly. The corrected assertion checks the actual declared
  dependencies of each manifest and keeps the full warning filter.
- Ran the generated app's production build and `deno task start` on an
  ephemeral loopback port. Verified response status, document and boot markers,
  notice bytes, lock stability and closed listener. Used the shipped
  `runDesignProductionExclusionProbe`, then checked the same routes with Vite
  in development under both host modes.

| Log | Probe | Result | SHA-256 |
| --- | --- | --- | --- |
| `frozen-registry` | UI Markdown production build and historical registry compatibility with member lock | 8 passed | `6d66e717aca92edd6010a277e79675ecfb102ee9c1099cca5e8d2d5e5f0515a7` |
| `frozen-notify` | Notification inbox, KV, Web Push and FCM loopback | 1 passed | `6af9f0283d08ed0021cc0ee32a33ddbbf0366191c9204b748d85973a9e622860` |
| `frozen-grid` | Frozen root check on Fresh UI data-grid test | Pass | `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855` |
| `frozen-db` | Fresh check:streams-types | Pass | `dbf2fb7c3f4086b61a67b74b910274ebc5968d6dc85c66dd14b5f79ab36e0545` |
| `frozen-guard` | Fresh root freeze, AI import boundary and DB guard tests | 9 passed | `93a60755ee6bb715464968c6755ff281e590d900c08279cbe6d2f27e4b4c2ba7` |
| `final-registry-embed` | UI registry:embed:check | Pass | `ad1c2e31871bfd55c3d0074ae162daf48c5b9973d72822288333302d04720de0` |
| `final-core` | CLI app catalog, generators, route transforms, production theme and runtime scaffold | 8 passed, 42 steps | `3c3c69e17ee08f88ef9a94f8bcfce5e2b5035c1c3e4b9793e57723022b904403` |
| `final-catalog` | Full npm catalog scan JSON, informational | Report | `fa91fb086cea38106f42262cae18cbcf69f96b8348e075cb99ce0d23e13f6e22` |
| `final-catalog-scope` | Fail on available catalog entries skipped in Fresh or Fresh UI | Pass | `879868c0b913761dcfaad7e487ab4128c3574099c386d65cbb8b3600a635c93a` |
| `final-hydration` | Runtime browser suites | 27 passed | `425489c07ca7321144c9ebac973a3a9be3230117101ee405f25d97e2b480a328` |
| `frozen-showcase` | AI showcase, mounted browser and streams resource tests | 10 passed | `c105325d7fc5de4dfb89e999548dd318d9843004272c111dfcef00b1cc77b9c2` |
| `final-scaffold` | CLI scaffold gate Deno tests | 182 passed, 3 steps | `031f3856eb45e9ef3faa59a082273a9f8326cc3512ed61268711ab26d310a8c6` |
| `final-api-doc` | Runtime doc-lint | Pass | `0dd23024cd328e61456a6789fd37f46ad8fe276a3e83437e7f34f925aebf6d16` |
| `base-doc` | Base Fresh doc-lint | 46 errors | `fc3e0ce83d3c34dc4e52ffe64a53d314a91280455f2bf727e163ad83616023db` |
| `final-doc` | Fresh doc-lint | 50 errors | `d0e7a2c5e970f13210338a7a6aaab0a40e05bd03ad7d01aedb9075b215aba926` |
| `base-joint-doc` | Base joint doc lint, 28 entry points | 45 errors | `218ee13ffa560a16cede05ef9f4a6dda6bda62aa9b1aee0085daf163ee6d75ba` |
| `final-joint-doc` | Final joint doc lint, 28 entry points | 45 errors | `5983fe9da2ca5b496403fe7e8f8bb1a3b9a82e3b889e52e00b6503e125fe5e65` |
| `final-cold-local` | New local CLI project, no override, clean cache | Pass | `1f2a841bb61dbbd4a1b92166638e20176a5d795463758c9cfb3270ab3fb96405` |
| `final-cold-public` | Public CLI project with workspace-staged dependencies, clean cache | Pass | `a910c9cb6282e2ac793b19bda39d7f1cb327e1a47f5540f09e33b8e56f623160` |
| `frozen-design` | Production design exclusion and planted-control restoration | Pass | `88cd26081995618bfdf135df1f9196b16b21cff63ef5cea47bf2f34165ba8e88` |
| `production-server` | Real generated deno task start, 200 / 404, notice equality and clean shutdown | Pass | `1aa23d4adb642be8db555ab902cfcad7d4a16965fc98b937d65d2861d77981a8` |
| `devpositive` | Fresh Vite development with MODE=development | 302 and 200 | `b925ca4df9ea21112543f94daa4c7d476a1fd43f0e8d72973731f807ce7c65fb` |
| `devnegative` | Fresh Vite development with MODE=production | 404 | `229d9453da3bb8a4f468b6bd20f99e450c1b1d9c3ab89e2748ebaa184e0246fb` |
| `gaps-counter4` | Isolated gap-install fixture on Preact 11 | 1 passed | `446e5d7e82fc368a724499c9c83533e3250e17fd4ff46af63da6391433892749` |

### Diagnostic probes and earlier attempts

| Log | Probe | Result | SHA-256 |
| --- | --- | --- | --- |
| `member-test` | Initial pre-commit CLI, before Nitro launcher fix | 2,835 passed, one failed, three ignored | `bc728fbce32f4ddf847322955f0e6608a14a821561cb5f44445cbdfb00b90e12` |
| `ai-resource1` | Nitro without workspace config, dynamically imported AI agent | Fail | `e0136298585598c43c980f30291b85db5ee8b0bbd316ab2d845d01bd5440f1d0` |
| `ai-resource2` | Nitro with workspace config, full no-key, capture and streaming probes | 1 passed | `93efc3923083fe6943efbc62abc9805555e5a9c92051bb47db1acc81ca229e45` |
| `focal1` | Vite 8 with old task permissions | Denied | `ba5b0fb3e1a634e5906a5c305466b308a284d8b4cb432954c20c760f29eca452` |
| `deps1` | DB guard before catalog resolution | Fail | `a542bb46ab7d99bd38788fb46a39fcc5a64981bb867c0d36abc3766a3a7e8cfd` |
| `db-test` | DB graph and declaration controls after fix | 7 passed | `782de7db67635510077dfd1a83253aae506c03698f7c5c473eea849f788791dc` |
| `graph-runtime` | Runtime peer assertion before UI lock repair | Fail | `b3522157d655a1bcf494ab0eab9e67af64e4366cbb1bc45bea9c23cd270ccb77` |
| `ui-sync` | UI lock:update, second pass byte-stable | Pass | `8eb4df37919d004fafaff4b365862aa77d73dc06f3711e4d08afc04b47aa8865` |
| `gaps-negative` | Same scratch gap fixture with checked-in Preact 10 pin | Alert scope and parts missing | `c03f89e6a186bbf0839a1bee7ff782c7ce571e944409b555ef7b1142d610ffd4` |
| `pre-ui` | First UI attempt, registry historical pins and gap fixture | 1,100 passed, 2 failed | `537801c3fcf1dbb59974f6775fbe93315bad7c1d54ff3af28bae6088d70adc67` |
| `prior-notify` | Frozen test graph with old Preact 10 edge | Fail | `284464d599daf80d45cde18e34cd30e09ad5d228bd3a2b64fc45e51c36e293e8` |
| `frozen-control` | Frozen root lock missing the renderer test specifier | Fail | `d9c32cbe890a2ddb5893b4c6ecc34f282e9e630bdca91497b5bc70b36d6998d8` |
| `frozen-complete` | Renderer test with the restored root lock edge | Pass | `65a64fbee20ea1dc5687c2afea549fe82e16238843a44588d8221c18dfa2426a` |
| `query-clock` | Raw SSR clock comparison | Old and fresh both stale at fixed date | `e1c129deb556a7a05994ec60ac4123ddee45905372ed9d42a97253927b421d6e` |
| `browser3` | Quiet browser rerun before Query clock alignment | 9 passed, 2 failed | `6371f6d380dc5a0e406be46f6e080110c75c7d040272bc7b21b971914f7fd1ac` |
| `browser4` | Quiet browser rerun after Query clock alignment | 10 passed, 1 failed | `bcc55ae1cfbdc14aa33261138a029612b9804ca6d0afef9c690621d83583f6f9` |
| `docs-preview` | Generated preview using the real mixed hooks and JSX pins | TS2345 | `0af4a0d33a50de38394a573b4135c6ced6eab91be1818c7b09c0e15359e6e014` |
| `docs-preview-counterfactual` | Same preview with only two Preact subpaths corrected in scratch | Pass | `9aa779d3e591b9d93aee35ffb260dd451ecab283806aa49b685f7c305ed48d4b` |
| `repeat-local` | Local cold project using npm Vite invocation | Added wildcard | `da4957c7054d5908ff5ce34962e6fc11038599fc4c5a71e26795e0a9f48ae957` |
| `repeat-public` | Staged cold project using npm Vite invocation | Added wildcard | `c6cee4c2d5a73eb1ee52be6448163874bdddb7e5e5ab1b31c955b987dabacbb3` |
| `compiled-source` | File-URL source projection under app | 9 TS2875 | `72c8cb67d11133b9d45a8ae10e5af079a674d5ed892b5c7ab1c5e2ad68f52867` |
| `compiled-artifact` | File-URL packed JS projection under app | 3 TS2558 | `aa30be083ceedf716f879e606b3e402cb218d126b7c80607d13cd2acaeb81ed2` |
| `pack-base-log` | Fresh base pack | 38 declaration warnings | `70362b39b801c6bc997d54d6d689fe0f851d17d2912f3645140b5aa17fbd9a2a` |
| `pack-final-log` | Fresh final pack | 39 declaration warnings | `ff0e54046de753c6421f320fbc1da6bb2e2c724d5ee8ada1ccb82c6368b0ad05` |
| `ai-peers` | Dedicated AI peer gate | Pass | `82f5d4e80dde6352394737d875c344644e016053f8c12aae5550ea70220cf340` |

## Generated inputs and outputs

| Path | SHA-256 |
| --- | --- |
| `deno.lock` | `1dbcdb622d111dcd1048eba32fbe554dd1d0d2cbf126340982c6305ff0c5c0ed` |
| `packages/fresh-ui/deno.lock` | `e6776ec76b9d2869b4682f1421778dd7c8c446736b8bca5716f18cf68d49be8f` |
| `packages/cli/e2e/fixtures/desktop-native/deno.lock` | `86cf6a66d4fbef3b8f8fc9b12ef466d62891b28a9f5ce8dd52cbe5361ecf86de` |
| `resources/examples/expo-streams/deno.lock` | `ccf6dc32944469b6e0aada72154ea1b844d703ba284432f23bb35c93708c26dd` |
| `packages/cli/src/kernel/assets/embedded.generated.ts` | `94c3f0fd524d0a90fc3f3d1c69765ae893e842c5378a5ac43abe0a4a072e9e8c` |
| `packages/mcp/src/infrastructure/export-surfaces/export-surface-corpus.generated.ts` | `71140982d6d9d497da95ec38fe0d3d579beb6c5b6aa0298249880c6d40ed3fc4` |
| `packages/fresh-ui/src/registry/assets/registry.generated.ts` | `1651b66f7e85f66d5952f7976a0b197d1739f18bc3d524a5a40d074e23df4408` |
