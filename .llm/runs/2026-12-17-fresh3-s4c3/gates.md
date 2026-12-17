# RFC 0017 S4c-3 · Validation ledger

See [implementation and drift](./worklog.md). Local checks on Deno 2.9.8,
V8 15.0.245.2 and TypeScript 6.0.3. No remote status inference.

## Scope and results

- `final` is the 27-path product commit `148d4f3ab1966bc5b8bc35bd9d80f3c8ddd031c8`.
  `fixture` is the subsequent two-file test correction `e31813cacd53df0ae3875bde0cc33544b8fb6155`.
  The full UI and CLI verdicts belong to `final`. The correction did not
  change the member test sources, their configs, any package implementation
  or any lock. The independent producer check, widened catalog guard and
  root validation ran again at the correction SHA.
- Fresh UI used its own frozen lock. All 1,102 tests passed, none ignored.
  Its 493-file check passed in five batches. That includes the unchanged
  Markdown production build and the corrected gap-install, prose and
  secret-field fixtures. The S3d harness and `test:preact11` remain intact.
- CLI member passed 2,837 tests (723 steps), with three ignored and no failures.
  Its task runs `deno test --allow-all`.
  The CLI quality gate kept 27 existing lint and 124 formatting baseline
  files. The targeted CLI lint and format checks passed eight files each.
  Separately ran the focused scaffold and README tests (183 passed, three
  steps), plus the app catalog, template, runtime, resource and registry
  group (21 passed, 42 steps). The probe tests used real generated apps,
  including Chromium auth, its negative controls and the two production
  client-cache builds. The clicks returned A then B. Their immutable
  entries changed from `fresh.boot-D_0b4_HG.mjs` to `fresh.boot-CuqWf8cf.mjs`.
  The non-CI app writer test observes all process attempts and confirms
  none. The staged JSR and local resolver tests still pass.
- The runtime passed 66 tests including offline staged JSR source and
  pack builds, both server targets, peer identity and Chromium clicks
  inside and outside the suspended section. The 11-entrypoint doc lint
  passed. Its 88 type-resolution warnings were byte-identical to S4c-2's
  output. No suppression added. Fresh passed 383 tests with six steps.
- The browser-free root check selected 5,119 files in 43 batches with
  zero diagnostics. Emitted-sample check passed 56 samples across 42
  artifact paths. JSDoc example tests passed 27, snippets passed 33 and
  AI resource tests passed 20. Both registry version-rewrite tests passed.
- All four generated carrier checks passed. Docs generated 112 component
  pages and 24 presets. The preview type-check and browser bundle ran
  through `build:fresh-ui`. The site build and coverage check passed with
  existing nested-alert warnings. No carrier drift after regeneration.
  MCP counted 47 packages, 396 subpaths, 11,753 symbols and corpus SHA-256
  `52980f09ded757671cb08079745983afd1bf65e6eb8e573a27aff0e9b53bcbcc`.
- The scoped check consumed `scan-npm-catalog-compliance.ts --json` and
  required every adopted entry to equal `catalog:` in its manifest.
  It rejected any finding for the three manifests except an absent
  workspace catalog entry. Zero adopted-package violations. There were
  186 records overall. Six warnings in scope have no catalog owner
  (runtime rou3, UI highlight.js and four Fresh AI/transport packages).
  The dependency gate also passed private lock, DB and Zod alignment.
- All four frozen checks passed using the maintained root guarded-service,
  Expo, prepared desktop and generated README resolutions. Also ran
  `verify-clean-clone-readme.ts` from the CLI E2E scaffold gates. It installs
  the generated app frozen, verifies generated routes are tracked, runs
  the README's literal `deno task check` in a new Git clone and checks
  installed lock bytes before and after. All seven reference lock tests
  passed, including the stale CLI negative control in a disposable source
  archive. The production lock checker runs there. Unrelated rehearsal
  steps are simulated by that test.
- No general root test, live `scaffold.runtime`, S4d navigation suite or
  remote CI verdict is claimed. These are scoped implementation checks.

## Controls and tooling boundaries

- `docs:snippets:test` at the integration base failed only the old
  scoped Fresh 2 expectations (32 passes, one failure). The replacement
  asserts exact shared Vite, Preact, renderer and JSX targets and rejects
  extra scopes. The existing router split and unrelated-conflict controls
  remain. Both disposable stable and canary registry assertions also
  failed expecting ^10.29.8 before updating the test.
- The previous writer, adapter and catalog were relocated to scratch with
  their test imports pointed at the checkout. The non-CI gate recorded the
  attempted old initializer without starting it. Earlier scratch attempts
  used an ignored test path and then a mismatched catalog (TS2339). Neither
  counted as a control. The plain input role omission also failed TS2322
  before preserving the union.
- Copied only the gap test's import prologue and repo location to use
  absolute fixture paths, leaving generated source intact. The two runs
  differ only at the Preact range. With ^10.29.8 the Alert scope, root,
  body and title were missing. With ^11.2.0 all assertions passed. In a
  separate copy of the generated preview map, restoring just Preact 10
  hooks and JSX reproduced TS2345 (missing toggle-event `source` in
  collapsible). The real generated map passed with the same two preview
  inputs and no source edits.
- The gap browser tooling SSR and bundle build processed 203 modules.
  The UI package's native frozen graph produced 188 distinct non-empty
  SSR variants. The standalone parity map also asks for tailwind-merge
  ^3.7.0, while the UI member lock has ^3.7.1. Supplying the member lock
  directly therefore failed frozen. Generated a separate scratch lock
  from a copy with exactly one additional specifier (^3.7.0 → 3.7.1) and
  repeated the map render frozen. The member and parity HTML JSON were
  byte-identical (`ee8cd33cf3c26255ac07be17c61f575d23e7a89e059d49543dcf1655077ec733`).
  Alert variants retained status for info/success and alert for
  warning/destructive. No visual parity run is claimed.
- The CI timing-discovery test initially lacked read access to environment
  variable `CI_SHARD_WORKFLOW`. Rerunning with only that variable allowed
  passed. No change to CI or previously recorded timing weights.

## Receipt checks

Commands ran through `deno task gates:run`. The 32 passing receipts use
the gate key and a directory prefix for member commands, preceded by `fresh3-s4c3-<stage>-<short-sha>-`.
Receipts are retained locally in `.llm/tmp/gate-receipts/`. Checked both
Git identities, timeout (75 minutes for CLI member tests and 30 minutes
otherwise), working directory, catalog argv, gate and invocation IDs, outcome and exit
code. Recomputed request SHA-256 with `canonicalRequest` from
`.llm/tools/gates/contract.ts`, checked uniqueness and verified complete
non-truncated output hashes.

| Step | Command | Result | Receipt request hash |
| --- | --- | --- | --- |
| final | `deno task --cwd packages/cli test` | PASS | `2025188e2fc3cd7c0b9f26a72ee0e67f6272b3b627e41bf2e53ed975197acbd1` |
| final | `deno task --cwd packages/fresh-ui test` | PASS | `e845c6a292c048cfad368e766ac55bf330f8994fab112efcb07cd231e03328ce` |
| final | `deno task --cwd packages/fresh-ui check` | PASS | `9c76cb4dcf194df8259ecefe062ac5d53aac4448c20c4b4daba02451b1847743` |
| final | `deno task --cwd packages/fresh-runtime check` | PASS | `b4b9fbdbff4a7db96c3b2164895d94ad1bf3c9d9d37ed87e7d4e829105485e94` |
| final | `deno task --cwd packages/fresh-runtime lint` | PASS | `d9e244fcd0d7f56dfaafadaea7a5957a37093acb2bdac149094a183630e3da56` |
| final | `deno task --cwd packages/fresh-runtime test` | PASS | `462ffb7bc3c6acbcfbb3cf2c63a1f4b937d8a953026e66d88443995fcbeb7f72` |
| final | `deno task --cwd packages/fresh-runtime publish:dry-run` | PASS | `69b03d5902e4ee5dc605802bffa6f6c148cfd498c224cc2c1859c4916db009cc` |
| final | `deno task --cwd packages/fresh check` | PASS | `4ad532deeb8f22361c05eec921e5f2c2ac364703cf6c8623bddc909d2ce1fac1` |
| final | `deno task --cwd packages/fresh test` | PASS | `6edf40fe95ac56f3846c63ddbfbc9884d767a28a68cbae88e0b2a746897a77b6` |
| final | `deno task --cwd packages/cli check` | PASS | `fc134d3bdb81cef920e02777e322c67525deb4f459ca5a5f842ebf67895afad1` |
| final | `deno task --cwd packages/cli/e2e check` | PASS | `9c8733d5343bbd3ee3d9ee515d95fd81227fb1b017e0479da4b48fdfde8b9204` |
| final | `deno task check:scaffold-versions` | PASS | `78dca9de7798d340eb3695b4589535fc8fcb6a915d7a51254881e7e90b7c7c0c` |
| final | `deno task check:scaffold-provider-boundary` | PASS | `d1cfea7ffc1b1d24bb9977cb3a87d0999f72d5b6a8835615ade98fd91f84be95` |
| final | `deno task check:netscript-jsr-specifiers` | PASS | `42518ca35e90128b58a3a39c7b2d842dc4aeb7d745dae2b62425f6d4578b65b1` |
| final | `deno task quality:cli` | PASS | `62022372878723c28acdc86bf1d85275b29a201e336d7a55c813420d485a53af` |
| final | `deno task deps:check` | PASS | `2bd9696de4d4cbc698aa1423e9fe9bd49f07a667b0b208ec554cee43ba7b2fba` |
| final | `deno task check:agent-docs-prose` | PASS | `fadccf2a2a7c1203964970facac79f50d70ee632eeaa922f39e6ea4f16767ed0` |
| final | `deno task check:mcp-export-corpus` | PASS | `e4d1bb74bdda2fba703025c4522f780a5820d82e8c1cfecd2e5ae61c4cd62e19` |
| final | `deno task check:assets-barrel` | PASS | `46bb0d2894b2aa82aaa81ceffabc56f4f653d5e00770754283855c8a838ce2e9` |
| final | `deno task check:publish-assets` | PASS | `324ccfdcdf8c8cd4dfbfc24cfdf793f57df5eee87e57ee85a4b558f2afb2b1ef` |
| final | `deno task quality:gate` | PASS | `0363c47a2079a12aabeeff9bfb47f0fd7fd925fd423ae0838a25ed971ebbd68c` |
| final | `deno task check` | PASS | `0de3cc8c3ec75d1685774f522324cd426f515c75b1f98ab869e0604bb8d95f0d` |
| final | `deno task check:emitted-samples` | PASS | `0edc122a889efa4163aaaea7d75d95caed3532dee195bd2eb9b37847bba90233` |
| fixture | `deno task --cwd packages/fresh-runtime check` | PASS | `62c7bf1aba0c5400b3a46c2b27cb1992ed948aa3305c8d59068849288f6b1286` |
| fixture | `deno task --cwd packages/fresh-runtime lint` | PASS | `803d5d9ee5bdf02ead005a12024135aa259eb16acd298531324de7cc5e254d30` |
| fixture | `deno task --cwd packages/fresh-runtime test` | PASS | `5d4f5e8ca1ce5cb4d67f106039a67a7e4dc0e79cf89f9b362d2265dfa6e102c4` |
| fixture | `deno task --cwd packages/fresh-runtime publish:dry-run` | PASS | `00c7638b6565b67c945063c42bfe95a31e00472f0345c3392cd45311156a3b91` |
| fixture | `deno task --cwd packages/fresh check` | PASS | `2dc97b00913081b336c7fd821bc61c5f9efa4fdf54774d17e7e3c817583c2f44` |
| fixture | `deno task deps:check` | PASS | `5c988eae39b6508d68f1f0ad2ed07dacb05fd166ddd2121c8b77cb31a64c06aa` |
| fixture | `deno task quality:gate` | PASS | `5799e588554151601f3a3efa1af69b48d262a77f209250745fc0dec541055e6f` |
| fixture | `deno task check` | PASS | `ff260bb9ac0de4c6662b7fe2e9d456ae2903c67ca74932e4f2ef227b0e9055a0` |
| fixture | `deno task check:emitted-samples` | PASS | `62ca434474be2376e6b7572bed77046937952268caf365e255dcc59625dff745` |

## Direct checks and control logs

These are separate command logs, without gate-runner receipts. Raw local
outputs are under `.llm/tmp/fresh3-s4c3/`. The table lists hashes of the
complete unedited log files. The initial red results are included to show
the regressions and distinguish them from final verdicts.

- `final-scaffold` used `deno test --frozen --unstable-kv -A` on the
  kernel's app route templates, production theme, generators config,
  scaffold app catalog, UI import merge and resource-slice renderer tests,
  and `packages/cli/tests/fresh-runtime-scaffold_test.ts`.
  `final-probes` used the same options on both CLI E2E
  `{src,tests}/application/gates/scaffold` directories and
  `tests/application/verify-clean-clone-readme_test.ts`. The clean clone
  ran separately via `deno run --frozen --allow-all` on the real
  `src/application/gates/scaffold/verify-clean-clone-readme.ts`.
- The AI plugin's `src/adapter/resources/resources.test.ts` and the
  `.llm/tools/deps` registry and reference lock tests used the same frozen
  test options. Both isolated consumer checks used the individual fixture
  config and the existing `--no-lock --unstable-kv` contract, independent
  of the frozen package, root and generated consumer gates. See
  `fixture-both` for both commands. Scope validation parsed
  `deno run --frozen --allow-read .llm/tools/deps/scan-npm-catalog-compliance.ts --json`.
- The gap comparison used the frozen UI lock, member config and read,
  write, run and env permissions. Preview comparison ran
  `deno check --frozen --unstable-kv` on the generated `preview.tsx` and
  `tools/docs-site/fresh-ui/preview.tsx` with the generated config and
  each indicated import map. The SSR utility used the UI JSX compiler
  options and `render-variant-cases.mjs` against `packages/fresh-ui` with
  and without the parity map. `gap-build.ts` uses its standalone config.

| Local output | Input or check | Observed result | SHA-256 |
| --- | --- | --- | --- |
| `baseline-snips` | Original docs:snippets:test | 32 passed, one stale global assertion | `724ad415022bdfaddf11aec639c5edd6ebc2d56628198d11473315a49cc3161d` |
| `bump-test` | Unchanged registry assertions on real registry | Two stale Preact 10 expectations | `e746eb8f30837bcb0cc4ee5808fcd3e642b5a2a08aef83ee158bd501953f246e` |
| `negative-init3` | Old non-CI writer plus restored adapter and plugin constant | Blocked attempted upstream process | `cac38a653fd1e2dbc560e66f22d31fa86071a19c2ba3ce61a1404a035a34faf0` |
| `resource` | Ordinary input Omit | TS2322 | `f29ef90896d0ee30de3feaf7f7cee822c85f47c7c05a6c6210dea8a3cc394810` |
| `prerefs` | First four-context check | Expo metadata mismatch | `feec5fc86a36bc8a4db9769766e70c0da7e91ff2ce9e311a1f5651fa0923a9c8` |
| `prefrozendesktop` | Prepared desktop fixture before regeneration | Same mismatch | `ed5e915c12409a3e6dc5e4b08525309fcc6042b90e4ebbb94d1bbf9862b347f5` |
| `prefrozenreadme` | Prepared README consumer before regeneration | Pass unchanged | `86c26ff14e26732392fded45b2d19dd9393da8368cca9c921e81c1469ecf20fb` |
| `refresh-expo` | Expo entrypoint lock refresh | Only runtime metadata | `6ae138e3eca9cef5200f3fcc52a9af1ace2a28fefdc7416b6d73f4a13c71ef8f` |
| `refresh-desktop` | Desktop scratch lock refresh | Only runtime metadata | `980f75938eda9d325b7ddadeaba926ca6d4b0d26f6cf86b8f1229e5d6ef1cf6f` |
| `final-refs` | deps:check:reference-locks | Four passed | `4ace3ea604168ff21037dadd4fedf6ebb728d57bedda4c0724994f526ee6d9e0` |
| `final-clone` | Clean clone and documented check | Pass, no lock mutation | `a03ed0d534ced9a1239ab7a56b2bc2effe11747b8d212012314855824526ac3e` |
| `final-probes` | Scaffold gate test files and README test | 183 passed | `c32cba70875315fd4d363118496dae3b15c8f4f0d1e591fd765be7f84b70225b` |
| `final-scaffold` | Generated app and resource-slice checks | 21 passed | `ab9f4fd7e4f5f7c38cc60e0a844b2cb083b7a09b5ed43bae514a0efdb32d2f70` |
| `final-ai` | AI plugin resource tests | 20 passed | `ee75e946c2c65fcbc44fa2d0ef554e1b91882ce1aff8a609aab37b6cbf23dadb` |
| `final-bump-test` | Registry pin rewrite tests | Two passed | `d3c9f8d4d3c1d071d795b1820a7dcd96e6fd825099c18c3bd290b4845faa3453` |
| `final-jsdoc` | docs:jsdoc-examples:test | 27 passed | `b8cca27f57c5cecd193ba96a0800bfe57ec671e574d23654cd223a17a959698d` |
| `final-snippets` | docs:snippets:test | 33 passed | `f93a55a1930b92d64a2c9f99538069526912e80e47c9ae04d3393710a03090a0` |
| `final-runtime-doc` | Runtime doc-lint | 11 files, same warnings as S4c-2 | `0dd23024cd328e61456a6789fd37f46ad8fe276a3e83437e7f34f925aebf6d16` |
| `final-embed` | UI registry:embed:check | Pass | `ad1c2e31871bfd55c3d0074ae162daf48c5b9973d72822288333302d04720de0` |
| `ui-gaps-10` | Old range, with current registry | Missing four Alert contracts | `4ec5ed1564db5ed51ca99284689902514a09a99758f8fd7b2892daa8c6592863` |
| `ui-gaps-11` | New range, same installed source assertions | Pass | `f1ee1256d9a79fa366ff299c77b94b0ffde3d799006e1f2f8dbcbb1e0bc8296f` |
| `preview-negative` | Preact 10 hook and JSX mappings | TS2345 | `0af4a0d33a50de38394a573b4135c6ced6eab91be1818c7b09c0e15359e6e014` |
| `preview-positive` | Generated preview config | Pass | `b3f2742f967458eceeb1cbfa06cd6b18f2e9a3e009b4e73a1f5302c02237af2e` |
| `ui-bundle` | Gap SSR and production fixture bundle | 203 modules | `7ce52cea90d53124d8c62c87277819dc0e070ef262cc7b452bc6f01db4945588` |
| `ui-render` | Native UI SSR | 188 cases | `a04a5c8bb50f32ec08577eafe9544806c2e85a513545d29609c97b5bbf23004b` |
| `ui-map-render` | Parity map against private UI lock | Different Tailwind range | `aff2e7315209d446eaaf08432371dc8373a89ea72e70f8ed0c3508dd28eb32b1` |
| `ui-map-verified` | Parity map against separate frozen scratch lock | 188 cases, identical output | `a04a5c8bb50f32ec08577eafe9544806c2e85a513545d29609c97b5bbf23004b` |
| `ci-discovery2` | Current test discovery and assignment | Exactly once | `59061b09547577920f5fc2016930eb5a162ada80def4c972b34f1ace5ab10ab4` |
| `final-streams` | Producer config at first commit | Missing MCP Apps entry | `e3f2811046ae283c02d8c17e5f0dbba6eec38f0544667d8b53762af665cc789d` |
| `guard-before` | Final guard on first producer config | Missing durable streams state catalog range | `a45ae99e12385852f4eda3801ebf7b6ac0e0be7c83d6e52f5116f8acc3083ffe` |
| `guard-current` | Same guard on corrected producer config | Pass | `7c356afdc30ab2a1b3da3889c3a19284e4dcabec2f5998dbbce71d68d1d5a29d` |
| `fixture-both` | Direct isolated type checks and hash verification | Both passed, five matches | `70965478da2f6f2c7984cf26da94bc58c4fb457aae3eaa93649cf71c162f7b23` |
| `fixture-ref` | Four frozen checks on correction | All passed | `4744ff8114efe208e327036fad7bf1770c9000299453f55e5ff4a9edd14d5966` |
| `fixture-lock-tests` | Reference lock regression suite | Seven passed | `36283bc5fdab8a13e3624ddff011a644e4a1694659d9b51013a4253d4da4928a` |
| `fixture-catalog` | Workspace catalog JSON | 186 records | `47e88f19452a799b101ffe474e12129983e6f740df7d788adbd1b140c65cc5c7` |
| `fixture-scope` | Three adopting manifests, peer ranges and historical Zod | No adopted-package findings | `51c37cbce5ec0dc1409dd31208446810620c503422d19db4385ce160eb61c882` |
| `fixture-ui-embed` | UI registry:embed:check on correction | Pass | `ad1c2e31871bfd55c3d0074ae162daf48c5b9973d72822288333302d04720de0` |
