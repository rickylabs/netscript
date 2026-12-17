# RFC 0017 S4d acceptance for #2809

Independent review approved `301eb66c607bd880f9e2b51d5fc1e7322e4e4ff4` with no
blocking findings. This is the S4d implementation on the protected `next` base
`922f679c28cbab7a3f162457c2253e93402e1320`. Commit
`77d3b56bdecd683ba1797026c716442d76917809` then recorded the
[replay and verification history](./replay.md) and the two preceding ledgers.
S5 started from that evidence commit.

## Browser verification

The original Chromium run used `6cac54925`, before the one-line CLI fixture
correction. We repeated all cases on the exact reviewed revision, including
local and packed consumers. A second run exercised the test change below.
Both invocations used the `fresh-browser` gate to run `deno task test:browser`
in `packages/fresh`. For each receipt we recomputed the canonical request hash,
matched the requested and actual Git revisions, checked the exit code and
verified the reported test total. Local receipts are under
`.llm/tmp/fresh3-s4c2-integration/s4d/accepted/`.

| Git revision | Passed | Duration (ms) | Request SHA-256 |
| --- | ---: | ---: | --- |
| `301eb66c607bd880f9e2b51d5fc1e7322e4e4ff4` | 14/14 | 101328 | `7a905de23891c19bc581f7d9e4596795a41eed25b4d9daabaa845e7c48b5367a` |
| `49241d540722ff581aa7046aa75740d6a0700ec7` | 14/14 | 97659 | `0c1130f809c6c3ddaf686a65037d8d197e03dc5a935a8b42128e91d0912187fe` |

## First navigation

The reviewer observed that the lifecycle test loaded the page once before
attaching its listeners. Commit `49241d540722ff581aa7046aa75740d6a0700ec7`
changes only `packages/fresh/tests/navigation-lifecycle_browser.ts`. Readiness
now uses the fixture health endpoint. Chromium starts at `about:blank` and
records page errors, console warnings and errors, failed requests and HTTP
errors before the first page load. The test requires a single document request
through the partial redirect and history traversals. All original assertions
remain. The focused test, frozen type check, format check and lint passed.
Reverting this test commit restores the previous assertions without affecting
runtime code or the S5 base.

## Scope

Chromium ran headless with its process sandbox disabled on this host.
The packed test seeds the maintained README consumer lock and may fetch locked
third-party dependencies during installation. It stops its local JSR proxy
before building. It does not exercise a public release. The 50 standalone
Fresh documentation diagnostics and 39 internal packing warnings remain for
S8b. This verification covers S4d only. Integrated CLI and Aspire validation
belongs to S6a after S5. No publication or merge clearance was issued.
