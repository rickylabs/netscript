# RFC 0017 S4d · Resolver validation

See the [worklog](./worklog.md) for scope, dependency selection, production
changes and rollback. Post-commit results below are from
`a1202a3e9304e940c60e7f7c4eee45d1c976a3b9` on Linux x86_64, Deno 2.9.8,
TypeScript 6.0.3, V8 15.0.245.2, GNU tar 1.34, Playwright CLI 0.1.17
and Chrome for Testing 159.0.8154.6. Tests ran sequentially with fresh
`resolver-local-<nonce>` and `resolver-jsr-<nonce>` sessions in a private
Playwright session directory. The final CLI inventory showed no browsers.

## Real generated consumers

```sh
deno test --allow-all --frozen --unstable-kv \
  packages/fresh/tests/generated-app-local-resolver_browser.ts \
  packages/fresh/tests/generated-app-jsr-resolver_browser.ts
deno test --allow-all --frozen --unstable-kv \
  packages/fresh/src/runtime/navigation/coordinator_test.ts \
  packages/fresh/src/application/defer/DeferIsland.test.ts \
  packages/fresh/tests/package-manifest_test.ts
```

The first command passed 2/2 in 37 seconds (local 20s, packed 16s).
The second passed 17/17 (6 coordinator, 9 defer, 2 package and cold
catalog cases). The focused tests overlap the Fresh member suite.

- The JSR case observed checksummed metadata and actual JavaScript and
  declaration requests for Fresh `/server`, `/navigation`, `/defer/island`
  and `/vite`, and runtime root, `/runtime` and `/vite`. The registry was
  stopped before the frozen phase.
- Both consumers type-check the entrypoints, generated routes, islands,
  root NetScript config and additional API contract file. Conditional
  types reject numeric navigation targets, a defer action without a
  partial, and a numeric partial name. The plugin imports signals-core
  directly and checks instance identity during SSR and constructor
  equality with the application's signals package in Chromium.
- The production response includes the app alias label, plugin island
  and defer form in the SSR fallback. The emitted JS contains the
  destination and excludes the unique design-only sentinel. Five
  design URLs return 404. This also tests the possibility of middleware
  masking a shipped route.
- Chromium observed exactly one details partial carrying `filter=ready`
  and one destination partial without it. The plugin click advanced
  `Plugin island: 0` to `Plugin island: 1`. Public coordinator installation,
  navigation, subscription and disposal preserved the document with
  exactly one `push:/destination` notification. No page errors, failed
  requests, console errors or warnings were observed in the probe.
- The nine existing Fresh browser cases are registered ahead of the
  two additions. Their integrated run belongs to the coordinator.

## Failure controls

The final packed suite ran separately with
`deno test -A --frozen --unstable-kv packages/fresh/tests/generated-app-jsr-resolver_browser.ts`.
Before committing, only this slice's production diffs were removed for
the controls. The test files and task registration were held fixed.
All seven implementation TS/TSX hashes matched again after restoration.

| Production source | Observed result | Log SHA-256 |
| --- | --- | --- |
| `76f9c5e8e` | Failed in 22s. Rolldown `UNRESOLVED_ENTRY` on `.fresh/jsr/…/@netscript/fresh/0.0.11/src/application/defer/island.js` | `0d5c9161ec4bdd9e9dc126900e18f8cb41f4f72faa75d07c786c0c54ef1fcbc3` |
| Runtime fix only, equivalent to `613da92a7` | Failed in 33s. SSR passed, but no partial requests or page errors arrived before the 10s deferred content timeout | `7ca440a9be212f9d01cd52d53bd6d12dfb7445487b6b2fa3c2ae396cd46d9785` |
| `a1202a3e9` | Both local and packed cases passed together | `637351155c7a0da432ffbc92fcad17fb5adf6363c18b310efaf8a12133716f1d` |

An earlier retained packed consumer reproduced the inert ref (archive
SHA-256 `9e0a75267afb39de0ccc5f0ee30f3a634c5fd96d42714e2b358522edbb609acd`).
On that graph `deno check --frozen --cached-only --unstable-kv types-probe.ts`
rejected `navigate(123)` and `DeferComponent({action:'/abc'})` with TS2345,
and `Partial({name:91})` with TS2322. Log SHA-256
`a9e72b74f82fca25d59d94cb1772fa928af6b0e3f71ed61ecfc247a24cc23987`.
These deliberately invalid calls were isolated from the committed positive
checks. The initial lockless age-policy failure log has SHA-256
`8609540a7cee3843b991cbcf819481bdf213ed5d83d2219c3bdc59581b4c29cb`.

## Member and repository receipts

Fresh passed 383 tests (6 steps), runtime passed 69. Both dry runs completed
without publication. The dependency check and quality gate passed. Quality
still reports advisory warnings. The member's lint task retains its existing
flags. Direct lint below covers every changed TS file without exclusions.

The 12 JSON receipts are under
`.llm/tmp/gate-receipts/fresh3-s4d-resolvers-final-a1202a3e9/` in the
implementation checkout. Each invocation ID is that directory name plus
`-<key>`, with keys `app-` or `runtime-` plus the catalog gate ID for
member tasks, and the unprefixed gate ID for root commands. All are first
attempts. Verification recomputed the canonical SHA-256 request, checked
the catalog argv, directory, invocation ID, 1,800,000ms timeout, expected
and actual Git HEAD, unique hashes, outcome and exit code. Non-truncated
stream hashes were also verified. Fresh test stdout, Fresh dry-run stderr,
dependency stdout and quality stdout have truncated receipt tails.

| Step | Command | Result | Receipt request hash |
| --- | --- | --- | --- |
| final | `deno task --cwd packages/fresh check` | PASS | `0535f601e1e19b90930fafc285688298811c1900987e544e9fa6895315a93c7a` |
| final | `deno task --cwd packages/fresh test` | PASS | `c4e7ba3b747133f3fb8347d790462613f8045a41185aefb98c496dc9e972240d` |
| final | `deno task --cwd packages/fresh lint` | PASS | `3dac48177718f0debd82ce5890b77d00516ad761d0c76e404aa079b044ecafd5` |
| final | `deno task --cwd packages/fresh fmt:check` | PASS | `20ea8d162af40ffd35b3ae07ba61a79c379bdb8c4dc2fbcde87d698d5cc8c9d7` |
| final | `deno task --cwd packages/fresh publish:dry-run` | PASS | `36a1782132d45d79efd86b443bf78a52038be519231a16480f9bac29725c7a16` |
| final | `deno task --cwd packages/fresh-runtime check` | PASS | `942175a68c69e0d2ce6eb5e6c4d2c9af6a7768fe5010138161815835b911abdc` |
| final | `deno task --cwd packages/fresh-runtime test` | PASS | `9a683bce67551a06813a43520241839cd1d09b2c36662b1a6e3ff5e4a793a9f9` |
| final | `deno task --cwd packages/fresh-runtime lint` | PASS | `c9705a3dfdbb515d4538525585b490b7815ce06081c5197b64ca16a5f73ee5d7` |
| final | `deno task --cwd packages/fresh-runtime fmt:check` | PASS | `54f3f4a43a4ad88ef6d0dddc97f3434945811942157e2e254109e111ba00a88d` |
| final | `deno task --cwd packages/fresh-runtime publish:dry-run` | PASS | `971f41be3c0719a63a1d23e00f06c1cb9487c607497607638416acd5eea5858f` |
| final | `deno task deps:check` | PASS | `17d34ceb6e7f5ca9f698592f7f2968cdce7b6a65836dce35e645193c75e875ea` |
| final | `deno task quality:gate` | PASS | `8f44374fc5d1f1d945b154f78d73ddb0acab78c3638ac09652ea08c90e32952a` |

## Direct logs and the existing Fresh documentation failure

`changed` below means the seven changed TS and TSX files in
`git diff --name-only 76f9c5e8e a1202a3e9`. Logs use `NO_COLOR=1`.

| Command | Result | Log SHA-256 |
| --- | --- | --- |
| Focused test command above | 17 passed | `49c6c866a75fef7c3736ad7e081db9df3c07d14d94b89447112ae126cd7c318d` |
| `deno check --frozen --unstable-kv <changed>` | 7 files passed | `f051141a3a5650170935defe8584ef8044dda534a87db53e4c135de61133247f` |
| `deno lint <changed>` | 7 files passed | `6282b0c8c60b59178c7708a97629980b64fb748f4e0e7ab67f0b0e061bd64ed1` |
| `deno fmt --check <changed> packages/fresh/deno.json` | 8 files passed | `444c975deb5af69f2679667253f8e18b2647b30431d6f1ab916380a737d69968` |
| `deno task --cwd packages/fresh-runtime doc-lint` | Passed 11 entrypoints with dependency warnings | `0dd23024cd328e61456a6789fd37f46ad8fe276a3e83437e7f34f925aebf6d16` |
| `deno task --cwd packages/fresh doc-lint` | **Failed**, 50 errors | `435365b38dd909eedc6af51843b656d5152f8b33feba4f5b78adb8c833ca65a1` |
| Same Fresh command at `76f9c5e8e` | **Failed**, 50 errors | `59bf9b61ad40dadd5bfabd31d4267f6f68afa4fdafb88d072c5bcfff52a6af14` |

The baseline came from `git archive 76f9c5e8e deno.json deno.lock packages plugins`.
After replacing the archive root with the implementation root and starting
at the `Task doc-lint` line, reports are byte-identical, including warnings
and all 17 missing-JSDoc and 33 private-type-reference errors. The diagnostic
block starting at the first `error[` hashes to
`d4a001991ce426865c63e747a96c969687cf5fa9796ea32ba18ba1467e3ea7db`
on both. No documentation waiver or public API change was introduced.

## Unchanged locks

SHA-256 comparison passed against the pre-edit inventory and the integrated
base for all five files.

```text
8e493c5ce4eddb54533b6f2b6cab48c12a96b7e1f5ddb74471b455b97a4f798f  deno.lock
e6776ec76b9d2869b4682f1421778dd7c8c446736b8bca5716f18cf68d49be8f  packages/fresh-ui/deno.lock
58a16249d2dffe1af12d21e8ab043a4988aea538543fa58a577599473ddee182  packages/cli/e2e/fixtures/desktop-native/deno.lock
7630d3629eea30f57245de53497cbde4ab7514d7cf44b02d279ae0f34f51a6c6  packages/cli/e2e/fixtures/clean-clone-readme/deno.lock
b356d539f77f057924f43c55464739eb0fb4cccc035962476f5f4c5afe56794a  resources/examples/expo-streams/deno.lock
```
