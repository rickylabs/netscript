# Fresh 3 through S4c-1 on protected next

This checkpoint integrates RFC 0017 S1a through S4c-1 on `next-fresh3`.
It keeps the generated app on Fresh 2, Vite 7 and Preact 10 until the atomic
S4c-2 change. The new runtime and its browser certification use Vite 8 and
Preact 11. The code is part of #2803 and #2809. No release, package version
change, deployment or public registry test is part of this checkpoint.

## Exact scope

- Reviewed and tested implementation `980d6a1a122333b26106a23decce5d40e514ac0f`,
  tree `2d8e8106a2653e624be8465b429dd699e7347070`.
- Previous #2990 head `824665ba9bde9310834df433e7564ba130a86f58` is an ancestor.
  The implementation continues from the reviewed S3 corrections at `94dbb4180`
  through the [S4c-1 work](worklog.md) at `a97189028`. It preserves the S3
  evidence and adds a Chromium standards-mode assertion in `d1921035a` and
  `090eb6162`.
- The second parent of `980d6a1a1` is the protected base
  `c3182c3358a3e23ace0dea93cdbae5698fe112d9` from [#3000](https://github.com/rickylabs/netscript/pull/3000).
  The merge tree matches `git merge-tree --write-tree`. Workflow files are
  identical to that base. Neither Drizzle nor the presentation PR is included.
- The implementation diff against that base contains 388 paths, 337 outside
  `.llm/runs/`. The feature stays on one branch. The RFC's proposed small PRs
  are represented by 86 non-merge commits of at most 28 paths each, plus the
  base sync. The review boundaries below preserve the dependencies between
  corrections. The evidence commit adds only run records.

## Why the first draft cannot land alone

I ran the same `packages/fresh/tests/_fixtures/vite-runtime_test.ts` against
three isolated archived trees with their own locks, copying the new test
into the older trees. Its SHA-256 was
`0cfdcdf24b06f1061592e94e03fe70fd2155eb9001f0c98d182d70de7ceb8f1f`
in all three. The test compares the Vite resolution seen by each peer with
the active app's own Preact resolution. The final runs used an isolated
parent directory to avoid an unrelated ancestor `node_modules` lookup.

| Tree | Result |
| --- | --- |
| Protected base `c3182c335` | Pass |
| Merge of S1a `824665ba9` and the base, tree `df10897832cfbc85f5a01f685db92d3b9b76f5cf` | Fail. SSR resolved Preact 11.2.0 for the renderer and 10.29.8 for the app. |
| Integrated `980d6a1a1` | Pass |

The [shared browser fixture repair](../2026-12-16-fresh3-s4b/worklog.md)
keeps the renderer and app together. S4a's server export also needs S4c-1's
consumer mappings. Before those mappings the full Fresh UI suite failed at
`markdown-renderer.test.ts:161`. The same test now passes, including the Vite 7
production build. The test blob is unchanged from the base
(`99993685754628a4490388b2e6a25ac2b854e467`).

## Independent evaluations

These are scoped implementation verdicts. The coordinator ran the integrated
tests separately. Review text is preserved with trailing whitespace trimmed.

| Scope | Reviewed implementation | Decision and dependencies |
| --- | --- | --- |
| [S1a](../2026-12-16-fresh3-s1a/review-fca2efd94/evaluate.md) | `fca2efd94` | Pass after isolated catalogs, local peer pins and frozen worker startup were corrected. |
| [S1b and S1c](reviews/review-s1bc-382c51379.md) | `c2c3097b2`, `382c51379` | Pass together with the S2 server fix. The root stays at seven exports. Public sibling types are checked across all eleven entrypoints. |
| [S2](reviews/review-s2-7e89f53e0.md) | `7e89f53e0` | Pass after the streaming rollback, retained bindings, POST redirects, history and fragment recovery fixes. |
| [S3](reviews/review-s3-94dbb4180.md) | `94dbb4180` | Pass after the client click guards and hidden label dimensions were corrected. The consumer failure was assigned to S4c-1. |
| [S4a and S4b](reviews/review-s4ab-7d08e4b78.md) | `7d08e4b78` | Pass as a pair. The shared browser suite passed all 11 tests. |
| [S4c-1](reviews/review-980d6a1a1.md) | `980d6a1a1` | Pass for consumer resolution and the protected base integration. Full member and runtime results follow. |

## Coordinator checks

- Deno 2.9.8. Recomputed the request hashes of all 43 [S4c-1 receipts](gates.md)
  and verified commit ancestry. Forty succeeded. The earlier stale manual was
  regenerated in `8af6c1536`. Two interrupted wrappers have no final verdict.
  The direct CLI member run passed 2,836 tests with three opt-in Garnet tests
  ignored. The builder recorded that run at `d3064d0b3`.
- `deno task --cwd packages/fresh-ui test` at `980d6a1a1` passed all 1,102 tests
  with the member lock frozen, zero failed and zero ignored.
- `deno task --cwd packages/fresh-ui test:preact11` at the same commit passed
  233 tests in 48 suites. It checked 324 sources, 13 exports and seven copied
  files. The Vite 8 and Nitro build passed Chromium 159 in standards mode
  with hydration, retained input, single activation, hidden labels, focus return,
  LiveQuery, Query, A2UI and the two-origin MCP sandbox.

## Full scaffold runtime

I ran `deno task e2e:cli run scaffold.runtime --cleanup --format pretty`
with report and event log output enabled on `980d6a1a1`. The run used
Aspire 17.0.0, a dedicated local Docker daemon, PostgreSQL and an explicit
Chromium executable. It started at 2026-12-16T22:59:19Z and finished at
23:28:17Z. The reported duration was 1,737,117 ms.

All [124 steps](runtime-980d6a1a1.tsv) passed on the first attempt. The declared
IDs from `deno task e2e:cli gates scaffold.runtime` matched the start events,
finish events and report in order. The report contained zero skips and
failures. This covers generated code, plugin registration, migrations and
seeding, database failure and recovery, service readiness, authentication,
desktop and mobile app checks, hydration, replay and telemetry.

The last step stopped Aspire. The daemon had zero containers both before
and after. All five resource probes succeeded twice. The first scan showed
six recently started Aspire processes whose ownership could not be established.
They exited on their own. The second scan found no entry pointing into the
checkout or its generated project. The only recent process
in the second scan was the reporter's own Aspire query.
Both visible AppHosts belonged to other projects and were left untouched.

### Follow-up confined to the browser fixture

Applying the root lint rules to every changed TypeScript source, including
the normally excluded compatibility tools, caught one implicit submit
button in the client-only test. Commit `6e9969ff1` sets its type to `button`.
I reran the full Preact 11 check and Chromium fixture with those bytes.
All 233 tests and the browser assertions passed. Scoped lint and formatting
processed all 305 changed non-generated TypeScript files with zero findings.
The independent verdict, full Fresh UI member run and CLI runtime above
apply to `980d6a1a1`. No package, CLI or generated consumer changed afterward.

### SHA-256

| Artifact | Digest |
| --- | --- |
| Frozen Fresh UI report | `c3c50cfec754f303a9c33370d22f5e08a40364756a524e24d6aa00c071f026ee` |
| Preact 11 log on the reviewed implementation | `dfc503080cfc11d75fcbfdd00a3cab5e6a75e98e7f2f03960f84f1add2191604` |
| Preact 11 log after the button fix | `2c8e4e44d9b32ff69554bfcdaa8eaf0ba41d5922deb00215a2fe13bfedc334c7` |
| Three peer-resolution controls | `5e385519c4a45def3212aae1319dda56566b7d3354869ebf30532cb544c87bc5` |
| Declared gates | `f474d54a6f853cde1436f477e771cebc16690575e471083df24174c7b870d17e` |
| CLI report | `fc17382aca377f9281bf0f61fecb2b4123b873c16da8e88024f51a45cdad1847` |
| CLI event stream | `9af8d9d39e32a0849a44dd1364a52fd0b92ee8273503f05d558711ee41fa3ff3` |
| Per-step TSV | `538dd4368e1372fd5a05df14de1f93d09b8ad0294c0f4df2891241e850a54adf` |
| Initial resource check | `daa08523efad5424f81bb58cdf5482faafb264126bfed399ab2ba85ba0fc301a` |
| Follow-up resource check | `76509b846bd3b2a3af0d450cd88395e0d017f719e6a3cfd8991ca66f7c303467` |

## What this lets us test on GitHub

[PR #3000](https://github.com/rickylabs/netscript/pull/3000) verified the protected
base with [quality](https://github.com/rickylabs/netscript/actions/runs/49892817849/job/153775972211),
[check-test](https://github.com/rickylabs/netscript/actions/runs/49892817849/job/153775975345),
[deps-report](https://github.com/rickylabs/netscript/actions/runs/49892817849/job/153775969988)
and [breaking-migration](https://github.com/rickylabs/netscript/actions/runs/49897791752/job/153775916934).
Its tested merge result `5ef7276e1` and the merged base have tree
`f3725fc6066204c0fad01fe6d7890d1badd6e8b0`. These checks establish coverage
for the base. Review the fresh non-draft checks and tested merge result of
#2990 separately before any integration decision.

## Rehearsals for later branch syncs

Both exercises used disposable trees or Git's in-memory merge machinery.
No rehearsal result is in the feature branch.

- Against Drizzle `f9b5cfec01fa186bc0a4df80daf046c7d81e2a38`, the only shared
  files were the archetype and codebase verdict documents. Git produced tree
  `a36a34abb88be8080103fce428fa6feb79a65a54` without conflicts. Repeat after
  either branch changes. Verify generated registries, consumers and locks
  together before selecting a release.
- Against main `a8685f15b66e0734b1232f03f59644719949fa58`, the sole conflict
  was `packages/mcp/src/publish-assets.generated.ts`. The combined manual
  retained 347 entries, including the 77 updated component pages and four
  presentation changes. In an archive of the tentative tree,
  `deno task gen:publish-assets` rebuilt the digest. Both
  `check:publish-assets` and `check:agent-docs-prose` then passed.
  Ten MCP tests passed with the Deno subprocess permission enabled, and the
  frozen check of Fresh, the runtime and CLI passed without lockfile changes.
  Regenerate from the actual combined sources at sync time.

## Remaining boundaries and rollback

S4c-2 must change the shared catalog, locks, templates, fixture helpers and
output format together. Retire the temporary local overrides in that change.
The pre-cutover CLI run exercises Fresh 2. The Preact 11 harness exercises
the future runtime separately. Neither proves a generated Fresh 3 app works
after the switch. S4c-3 removes the transitional dependencies. S4d owns the
public navigation switch, documentation and consumer verification. The
[standalone package probes](drift.md) still show diagnostics under the legacy
overrides and in the direct JavaScript tarball projection.

If this checkpoint is withdrawn before adoption, revert the feature as one
unit, keeping the protected base. Restore the previous catalog, reference
locks, generated CLI and MCP assets and local launch configuration together.
No application data migration is involved. Re-run the peer regression,
Fresh UI tests and full scaffold runtime against the resulting tree.
