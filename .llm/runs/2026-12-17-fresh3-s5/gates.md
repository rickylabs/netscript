# RFC 0017 S5 · Verification ledger

All final gates ran on `c4afd596675494dddac4f851da555fb2550f7e52` with
Deno 2.9.8 / TypeScript 6.0.3 on Linux x86_64. See [the worklog](./worklog.md)
for the base, ownership, drift, scope and rollback. These are local results.
The implementation checkout retains diagnostic logs and replay commands
under `.llm/tmp/fresh3-s5/`. In particular, `direct-summary`, `control-summary`
and `gates-final` record the process results. The tracked tables below
retain the receipts and output hashes independently of that scratch space.

## Production test and interpretation

One `createBuilder().buildApp()` produces a Nitro Deno server outside the
checkout. Each scenario runs the same `.output/server/index.mjs` with
`deno run --frozen --cached-only --unstable-no-legacy-abort -A` from the
output directory on a reserved loopback port. There is no replacement HTTP
handler. The build and service use Vite 8.4.1, Nitro 3.0.261103-rc, srvx
1.0.10, Preact 11.2.0 and oRPC contract/server 1.17.3. The fixture uses
OpenTelemetry API 1.9.1, context-async-hooks 2.9.0, core 2.12.1 and
sdk-trace-base 2.12.0, as resolved by the unchanged lock.

| Request | Unified | Split HTTP | Assertion in both |
| --- | --- | --- | --- |
| POST `/api/rpc/v1/orders-rpc/read` | Same process | API process | Exact RPC path and envelope |
| POST `/api/orders/item` | Same process | API process | `/api/item` and REST payload |
| GET `/?id=…` | SDK in-process | SDK to separate API PID | HTML with service PID, RPC path, subject and ID |

- Each cell exercises no credentials (401), insufficient scope (403) and
  overlapping Alice and Bob (200). Each pair must meet at a barrier before
  either returns. The service's principal survives suspension. Fresh's
  caller ALS is restored on return and absent inside the service. The
  initial root snapshot also yields null when called inside a deliberately
  occupied ALS store. The default split web process has no registration
  or service startup and returns 404 for both direct API calls.
- The SDK client span must descend from the same-trace `fresh.request`.
  The service SERVER span must have the exact CLIENT ID from traceparent as
  direct parent. An initial direct Fresh-to-SDK parent assertion failed.
  The real trace went through `orpc.read` and `send_request`. The test
  walks actual parent IDs, matching the SDK's own parity proof. It still
  requires both ends and the full chain, on both transports.
- The tests abort an in-flight request on each path, observe an AbortError
  at the caller and require service cancellation with no completion.
  HTTP calls reach a Deno runtime and execute waitUntil work. Unit coverage
  checks receiver binding, runtime identity, signal, request identity for
  RPC, a repeated query and POST body for REST, unrelated paths and segment
  boundaries. An in-process SDK call has no HTTP runtime.
- No-request processes must finish startup and stop on SIGTERM even when
  the signal precedes completion of a delayed startup. The trace requires
  exactly one matching registration, unregister and completed shutdown.
  Builder failure must stop with `startup-failure`. A post-registration
  error must unregister and stop manually. Other cases exercise repeated
  disposal, one failing stop alongside a healthy peer, duplicate routing,
  and a real stopped app returning 503.

## Direct checks

The following logs use `NO_COLOR=1`. Commands start at repository root.
`F` is `packages/fresh/tests/fixtures/unified-runtime-composition`.
`I` is `packages/fresh/tests/unified-runtime-invariance_test.ts`.
`changed` is the 11 TS/TSX inputs to `d446e9c8d`. The fixture task reports
a non-member config warning before its explicit root command.
The two original generated consumer files are
`packages/fresh/tests/generated-app-{local,jsr}-resolver_browser.ts` in
that order. They used the repository Playwright CLI (0.1.17), a separate
session directory and Google Chrome for Testing 159.0.8154.6. Their real
builds and interactions cover local and loopback packed JSR resolution,
SSR, hydration, design exclusion, alias and plugin islands, navigation
and frozen offline reuse. Other Fresh browser files and full CLI E2E
were outside this focused S5 rerun.

| Command or input | Observed result | SHA-256 of output |
| --- | --- | --- |
| `deno check --frozen --unstable-kv <changed>` | Passed, cached with empty log | `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855` |
| `deno lint <changed>` | 11 files passed | `12991526e5055d98f4e4dd72a24159022caff201c9b17a0005e1379f8fc63a9f` |
| `deno fmt --check <changed> F/deno.json` | 12 files passed | `b088b5128ef6004c3d76132fa8457ceb0ab47f76dee6b9f4ef67bd5b96120874` |
| `deno check --unstable-kv --frozen F/main.ts` | Passed | `06f37bded0559a301115078cc91b86dbb44787755c588efb685bb774a15d667c` |
| `deno task --cwd F check` | Passed, includes the route | `5c4e3c6e1e95341f77c160239738d4e8734549d076b49cd28cf334657d7a480f` |
| `deno task --cwd F test` | 4 passed | `66d050385d57fca96675dee3cc6a34a82601ed87c95a513a3332511d2f762b64` |
| `deno test --allow-all --frozen --unstable-kv I` | 4 passed | `fdecdcd9a089d2cdf58b4968275e764d77364ddc005076295c73d47197f9e8eb` |
| `deno test --allow-all I` | 4 passed | `71ed8a2839b7c7b3552e9dca1f1c7babb30180723ed8c449ca321a03a4194859` |
| `SDK and Service command below` | 20 passed | `bdbd481ff1be7a7539e29b36d88b898d63bec12e3cdae82fb5186b4703175d92` |
| `deno test --allow-all --frozen --unstable-kv <generated consumers>` | 2 passed | `0b3112f03361ccb02fa50b989991655ad7ebc2a159b8ce1b1ab30564314b1cdf` |
| `deno task --cwd packages/fresh-runtime doc-lint` | 11 entries passed with dependency warnings | `0dd23024cd328e61456a6789fd37f46ad8fe276a3e83437e7f34f925aebf6d16` |
| `deno task --cwd packages/fresh doc-lint` | Failed, 50 baseline errors | `435365b38dd909eedc6af51843b656d5152f8b33feba4f5b78adb8c833ca65a1` |
| `Same Fresh documentation task at 77d3b56bd` | Failed, same 50 errors | `12e97494d545034666b0fdc2aa9a61330bbfc4a10e63afc0d1afc5bab60b2227` |
| `deno task gen:mcp-export-corpus at d446e9c8d` | Passed on clean sources | `c4f922ecd91f343a79fe4fece02c22fee7ff4ec613fb7a8a3f4612d3493f79ba` |

The focused Service/SDK command expands to nine files. It passed five SDK
cases and fifteen Service cases.

```bash
deno test --allow-all --frozen --unstable-kv \
  packages/sdk/tests/integration/in-process-parity-*_test.ts \
  packages/service/tests/{procedure-pipeline-stage1b-auth,procedure-pipeline-stage1b-lifecycle,rpc-path,shutdown-coordinator}_test.ts
```

The unmodified baseline was read from
`git archive 77d3b56bd deno.json deno.lock packages plugins`.
After substituting its root path and comparing from the `Task doc-lint`
line (the archive printed a build-script preamble), the complete Fresh
documentation transcripts are byte-identical. Both have 17 missing JSDoc
and 33 private-type-reference diagnostics. The SHA-256 from the first
`error[` line is `d4a001991ce426865c63e747a96c969687cf5fa9796ea32ba18ba1467e3ea7db`.
No diagnostic exclusion was added.

## Failure controls

First, the missing API failed compilation on the base. After implementation
the initial JSR regression occurred on the unchanged generated consumer,
before switching to the structural handle. The proxy was left unchanged.
The frozen graph count below includes every entry in `modules` and counts
Hono by the literal `@hono/hono/` in `specifier`.

| Command or input | Observed result | SHA-256 of output |
| --- | --- | --- |
| `Original contract against base` | TS2305, TS2353 and TS7053 for the missing adapter, mount map and disposer | `56422f26f380ce488167322e95edd5566463ec657149043aa35cec14fa366053` |
| `Composition before adding unifiedServices` | TS2353 | `8429a39b4e698d0fc9e9ce6a075ccc4c8e10b93ec60fbf431a38bba5f8a7d96a` |
| `Vite from independent nested fixture` | Frozen lock rejected oRPC 1.17.4 graph | `7e301d4d6a7a8945974d363ac5a428abab809e00c8c39e27eb5fc99f53d51d77` |
| `Workspace links from nested fixture` | Missing Zod catalog | `1662ca89b98a9d14b60144c288e50db6d3e54464d85393084966a60c55c80184` |
| `Relative Nitro virtual plugin ID` | UNRESOLVED_IMPORT | `c74d345181874b3e8e26812c6b514495186d4b1e0cab22ffddb524b4b3308298` |
| `Initial direct parent assertion` | Observed two intervening oRPC spans | `c52c5c35460a58032b9af45a161c317856761102b822705cee7b866df85633b9` |
| `Service root type in public Fresh server` | Local passed. Packed offline check failed with JSR package not found @hono/hono at Service http-auth-edge-state.ts:12 | `e887fb92a28b42cef5b18a4ca5a85e1db94f9a94c24a7f4520e264f3ba26c5d4` |
| `deno info --frozen --json packages/fresh/src/runtime/server/mod.ts` | 200 modules, 0 Hono | `208cdb26377af0863dc535774b6265e485666189ee6eaf3869ef48f0156b0b2e` |
| `deno info --frozen --json packages/service/mod.ts` | 278 modules, 43 Hono | `ebeadbe80586ddc45d355ccc7b6ead823fd8e3ea1d541f4ce1f493ee4857c3a4` |

The final four mutations below were applied individually to a separate
`git archive c4afd5966 deno.lock deno.json packages plugins resources/examples/expo-streams/deno.lock`
export. Each used `deno test --allow-all --frozen --unstable-kv I --filter "one compiled"`.
Restoring the original bytes between cases held the tests fixed. All twelve
feature inputs and five reference locks matched again after restoration.

| Command or input | Observed result | SHA-256 of output |
| --- | --- | --- |
| `Remove the forwarded async disposer from the virtual SSR entry` | Failed, no unregister or stop after idle SIGTERM | `1f0501791be256704e38122cbe27aeef909762888942394df5ba3e38c778489d` |
| `Capture inside caller.run('tainted', ...)` | Failed, root carried tainted instead of null | `f47caa1dee3f4a6e3680857f0ebaf875d4fd1cf91f98bde23ddf4b9e9dfdd348` |
| `Repeat the same SDK registration` | Failed before successful composition and binding confirmation | `af0bd06d1bed0381517d0192404ad57f9b535b0a39879e8b9c99f0e3dc543aa6` |
| `Omit unifiedRuntimePlugin in the Vite build` | Failed, no startup before the first request | `d52ecbfcc91045eba90b41da5adabb7b8e4cb8e4d092a94df915068530b560ae` |
| `Restore the exact sources` | 1 passed, 3 filtered | `686f43a853cb801e1a24a0d3c0601736adf15e12e8ce200fc72cafb3211c76ce` |

## Canonical receipts

`deno task gates:run` wrote the fourteen receipts in
`.llm/tmp/gate-receipts/fresh3-s5-final-c4afd5966/`. Each uses invocation
ID `fresh3-s5-final-c4afd5966-<key>`, with `app-` or `runtime-` prefixes
for the corresponding member commands. Validation recomputed SHA-256 of
`canonicalRequest`, checked uniqueness, allowlisted argv, directories, the
1,800,000 ms timeout, both expected and actual Git heads, invocation IDs,
exit codes and outcomes, and rehashed each untruncated output tail.
Fresh test, dependency and quality stdout and Fresh dry-run stderr have
truncated tails.

| Step | Command | Result | Receipt request hash |
| --- | --- | --- | --- |
| final | `deno task --cwd packages/fresh check` | PASS | `56f2e6784c036d9c83c4769608dfcb540a1c9944e8ab627f76958f792d58e790` |
| final | `deno task --cwd packages/fresh test` | PASS | `02d41f33fd02f324db4fdd0a617eaea5f3f1cb99dd78c0342ce348794af8d5ed` |
| final | `deno task --cwd packages/fresh lint` | PASS | `d335b5055aee452afe173e88313dd32e54e097bd390e09d6ad17107dbf7c298e` |
| final | `deno task --cwd packages/fresh fmt:check` | PASS | `fa3b400146a3c30aa954a142917c26cc303a64a94c350f509f009ca93f97ed1e` |
| final | `deno task --cwd packages/fresh publish:dry-run` | PASS | `f8181eff704ab3639545e240bd2711b3ddf176d2e8c3a1e0c5d43485007324ab` |
| final | `deno task --cwd packages/fresh-runtime check` | PASS | `5d7ee9b537a45488f0e18daacd43248349f2972279817ce466fee50df8e4796f` |
| final | `deno task --cwd packages/fresh-runtime test` | PASS | `b11526a37a2caaf92b12643b414d8f5eafdd418f560d71e1238f9b10216a2250` |
| final | `deno task --cwd packages/fresh-runtime lint` | PASS | `1ba2f2efc9d704c4299e6b84c9b5668a9211c5db956eaf08f2e2e474093b1f54` |
| final | `deno task --cwd packages/fresh-runtime fmt:check` | PASS | `a5e372c36fda65b713c90857d5bac3bbb14cddc43c490bd609b653aec24ec981` |
| final | `deno task --cwd packages/fresh-runtime publish:dry-run` | PASS | `393d774139e129b584cea6d543eebc00553a923952d4af3cb1901b9b8cf63142` |
| final | `deno task deps:check` | PASS | `746eb109c40be466460a2b3059c66614d2f30a8ffa50f587365727faeeb7f607` |
| final | `deno task quality:gate` | PASS | `0ab1cd68a899482266412731643fb854df2513baa528045782b033325aa73187` |
| final | `deno task check:mcp-export-corpus` | PASS | `e4be625ec2c62696cb699b0688a1cb3778a224999ab5721b51a3e3e419defa70` |
| final | `deno task check` | PASS | `326acc02d11c76c1585444c1b7c16534e90282d6aaaa9d5e0441df182c9ce777` |

Fresh passed 387 tests (6 steps), Fresh Runtime passed 69. Root check
selected 5,133 files in 43 batches with zero diagnostics. Its desktop
fixture reached 15 SDK modules with no unmapped imports. Quality and
the package dry runs passed with existing warnings. The regular package
lint is supplemented by the direct, unmodified lint of every changed TS
or TSX input above.

The MCP generator initially refused the dirty read set. After committing
the sources, standard generation passed without overrides. Only
`fresh ./server` (21 to 27 symbols) and `fresh ./vite` (17 symbols)
changed. Check and generation both reported framework 0.0.11, 47 packages,
396 subpaths and 11,759 symbols. Compressed corpus SHA-256 is
`388474f688d7ea2dfb88367dc26d13284e2e43e38fe38999d198d71b7a532d4b`.
The generated carrier hashes to
`b79cd69b6a352a101389b09fa0f136456a72830c5d0858b16b04fca0d659aee8`.

## Frozen inputs

Verified before and after the implementation and browser runs with
`sha256sum -c`. All five hashes also match the integration base.

```text
8e493c5ce4eddb54533b6f2b6cab48c12a96b7e1f5ddb74471b455b97a4f798f  deno.lock
e6776ec76b9d2869b4682f1421778dd7c8c446736b8bca5716f18cf68d49be8f  packages/fresh-ui/deno.lock
58a16249d2dffe1af12d21e8ab043a4988aea538543fa58a577599473ddee182  packages/cli/e2e/fixtures/desktop-native/deno.lock
7630d3629eea30f57245de53497cbde4ab7514d7cf44b02d279ae0f34f51a6c6  packages/cli/e2e/fixtures/clean-clone-readme/deno.lock
b356d539f77f057924f43c55464739eb0fb4cccc035962476f5f4c5afe56794a  resources/examples/expo-streams/deno.lock
```
