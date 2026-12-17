# Fresh 3 CI follow-up for #2990

The hosted head was `1f95fd5bd` on protected base `c3182c335`. The corrective code ends at
`a96f6ca4a7d4b2c8c5c21df7afe6c425ae33988b`. Checks used Deno 2.9.8 on Linux.

## Scaffold and release

- [Quality](https://github.com/rickylabs/netscript/actions/runs/49932242895/job/153899346062)
  rejected a bare self-import in the Fresh server test. `dc7399d24` imports the same
  server entrypoint relatively. All 13 server cases and all four preflight checks passed.
- [Scaffold static](https://github.com/rickylabs/netscript/actions/runs/49932242812/job/153899041229)
  failed at the README command. Seeding the fixture with the repository lock rebound Vite
  plugins to 8.4.1 while the generated app used 7.3.8. The resulting TS2769 on the app's
  Vite config reproduced locally. A fresh consumer install kept the intended Vite 7 and
  Preact 10 peers. `d19e0c9bd` uses the consumer's own reference lock. It matched an
  independent entrypoint install byte for byte (SHA-256
  `8680bf912da45b1dcad86eb6af166d47e52860b979afa8ec982bdd435e976190`).
  The gate verifies the frozen install, both tracked route artifacts and the literal
  `deno task check` in a Git clone. Installation and the clone check preserved the lock.
- At `d19e0c9bd` the clean clone, service (9/9) and contracts (5/5) passed.
  The initial plugin attempt could not reach Docker. The retry using the project daemon
  at `af70a323a` passed 18/18 with no containers present before or after.
- Review found that the first rehearsal regenerated CLI identity ahead of the lock
  check while the shared release sequence checked it too early. Three order assertions
  failed against the old code. `a96f6ca4a` checks the locks after generating publish
  assets for both stable and canary. The disposable stable rehearsal now invokes
  `prepareRelease` with the actual bump, CLI generator and four reference checks.
  It verifies that stale CLI identity fails and leaves the bumped lock unchanged, then
  the regenerated identity passes. Unrelated release steps use test doubles.
  Unknown refresh arguments exit 2 without scaffolding.

## Measured shards

The three hosted test reports matched their gate receipt SHA-256 hashes.

- [Shard 4](https://github.com/rickylabs/netscript/actions/runs/49932242895/job/153899346340)
  failed 38 cases. Installing the workspace alone preserved the lock. Loading the whole
  shard added a missing `npm:zod@^4.6.5` resolution used by the historical producer
  probe and changed seven existing peer resolutions. The Fresh 2 isolation assertion
  reproduced the Preact 11 binding. `9e448c463` retains only Deno's added specifier
  pointing to the already installed Zod 4.6.7. The historical probe is unchanged.
  All 38 cases passed with the original shard module list and the one-line lock delta
  on the hosted source. A separate frozen run of the probe and all affected suites
  passed 84 tests. Both runs left the root and Fresh UI lock digests unchanged.
- [Shard 5](https://github.com/rickylabs/netscript/actions/runs/49932242895/job/153899346541)
  hit a Chrome DevTools startup timeout. The same generated client cache test passed
  locally in Chrome for Testing 159, including both builds and clicks. The deadline
  is unchanged. A separate root discovery probe exposed an uncaught error in the
  standalone Preact 11 script because its relative paths assumed the fixture directory.
  The discovered test now runs that entire certification in a child at its own root,
  with the isolated import map and frozen lock. Child failures fail the test.
- [Shard 6](https://github.com/rickylabs/netscript/actions/runs/49932242895/job/153899346404)
  lacked Playwright's cached Chromium executable. Measured shards now pass the Ubuntu
  runner's Chrome path via `CHROMIUM`. The managed-form browser job keeps its own
  installation. The workflow regression failed before the change. The eight workflow
  contracts, four single-pass rendering tests including the late-head Chromium check,
  and the isolated Preact 11 production certification passed together. Local launches
  used the available Chrome for Testing executable. Hosted startup is still to verify.

## Validation and rollout

At `a96f6ca4a`, all 15 changed TypeScript files passed frozen checking, lint and
formatting. The combined targeted run passed 64 tests. The separate consumer-only
canary rehearsal used a disposable source archive with `0.0.12-canary.7` as a test
input. It ran the actual bump, CLI identity generation and four frozen checks through
the shared preparation sequence. All four locks stayed byte-identical during checks.
The active branch version is unchanged. No package, tag or release was created.

The second Aspire parity phase, publish asset verification and release preflight
passed. Each gate below returned exit 0 and PASS. The receipt and execution commits
matched the tested head. The request hashes were recomputed with the gate contract.

| Gate | SHA-256 of canonical request |
| --- | --- |
| CLI quality | `af672330090bb67900f233c5de81bd2c30a24c2146f48a398689427673c9a2c9` |
| Quality | `d9b46b41cf17e11625ecf26b3f3670b8790b3d2d8a6cf1f24ca647cb95c694ac` |
| Aspire version parity | `74f97734129808c2f2a6acaa8a3bddf2fbef98f4bd5c26d9a1257ab8aa148a9e` |
| Dependency checks | `4334c92b20dd02411d633749601f81945da0a211638358b1431cd0582026579e` |

The full 124-step runtime result remains scoped to [the earlier integrated
implementation](integration.md). The reruns here cover the affected gates and the
reported failures. Hosted CI and independent evaluation of these corrections are
separate requirements. No live registry validation was attempted.

When changing scaffold peers in S4c-2, regenerate the consumer lock with
`deno task deps:refresh:readme-lock`, then run `deno task deps:check:reference-locks`
and the clean-clone gate. Roll back the changes from `dc7399d24` through `a96f6ca4a`
together if needed. That restores the earlier test and release sequence, including
the failures on this dual-major graph. Keep the feature out of a release until the
corrected checks pass.
