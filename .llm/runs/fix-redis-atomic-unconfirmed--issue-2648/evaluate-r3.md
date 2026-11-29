# Evaluation: PR #2649 / Issue #2648 (IMPL-EVAL Round 3)

## Metadata

| Field          | Value |
| -------------- | ----- |
| Run ID         | `fix-redis-atomic-unconfirmed--issue-2648` |
| Target         | [PR #2649](https://github.com/rickylabs/netscript/pull/2649), [issue #2648](https://github.com/rickylabs/netscript/issues/2648), branch `fix/redis-atomic-unconfirmed` |
| Evaluated head | `3173baf8bb08c9a80a0e707b2f757e5fb75a5e03` (evaluator checkout and hosted PR head agree) |
| Baseline       | `80c45587c8431a54af0e792d9d9c8857f1883754` |
| Archetype      | 2 Integration (`packages/kv`), 6 CLI / Tooling (`packages/cli/e2e`, `.llm/tools/docs`) |
| Scope overlays | Docs (`packages/kv/README.md`, generated MCP export corpus) |
| Evaluator      | IMPL-EVAL Round 3, 2026-11-29. Anthropic `claudeAgent/claude-fable-5-2` at `xhigh`, separate session, isolated worktree. Generator: Google `antigravity/gemini-4-neon` at `xhigh`. Rounds 1 and 2 ran on OpenAI `codex/gpt-6.2-sol`. |
| Hosted snapshot | 2026-11-29T05:56Z |

## Process Verification

| Check | Result | Evidence |
| ----- | ------ | -------- |
| Plan-Gate decision recorded | PASS | `worklog.md:9` records a justified `PLAN-EVAL: N/A` (re-apply of a reviewed change). Recording before implementation is not provable; that is disclosed in `drift.md` entry 4. |
| Design section exists in worklog | PASS | `worklog.md:11` (`## Design`). |
| Commit slices match design plan | PASS | S1 `56ec06269` KV, S2 `a80920e03` validation, S3 `eb9573f83` generated carriers and run dir, S4 `3173baf8b` Round 1 repairs. |
| Each slice has a passing gate | PASS | Evaluator reran the focused tests and static gates on the final head (below). S4 gate evidence is in PR comment 7251275543. |
| Slice review and ordering (A1) | PASS with recorded drift | S1–S3 reviews are retroactive and the first run artifacts landed in S3. `drift.md` entry 4 discloses this. History cannot be repaired further; independence comes from this separate-session, different-family evaluation. Not held against the verdict. |
| Evaluator route | PASS with note | Owner authorization (`worklog.md:5`) names both Codex and Claude evaluators. The switch of evaluator between rounds departs from the lane-policy rule to re-steer the same evaluator session and is not yet recorded in `drift.md`. |
| No speculative seams | PASS with note | `documentedScaffoldCommand` has only a test caller (finding N3). The strict export-corpus flags have no in-repo caller (finding N5). |
| Constants used for finite vocabularies | PASS | `KvAtomicCommitUnconfirmedReason`, `DOCUMENTED_SCAFFOLD_SCOPED_RESOURCES`, `INVOCATION_ARTIFACT_DIRECTORY`, diagnostic allowlists. |

## Static Gates

All commands ran in the evaluator worktree at the evaluated head. The working tree stayed clean.

| Gate | Command or check | Result | Evidence |
| ---- | ---------------- | ------ | -------- |
| Narrow typecheck | `deno check --unstable-kv` on the eight touched `.llm/tools/docs` files | PASS | exit 0 |
| Slice typecheck | `run-deno-check.ts --root packages/kv --root packages/cli/e2e --ext ts,tsx` | PASS | exit 0, 394 files, 0 diagnostics |
| Format | `run-deno-fmt.ts --root packages/kv --ext ts,tsx --ignore-line-endings` | PASS | exit 0, 63 files, 0 findings |
| Lint | `run-deno-lint.ts --root packages/kv --ext ts,tsx` | PASS | exit 0, 63 files, 0 findings, 0 dropped |
| Doc lint | `deno task doc:lint --root packages/kv --pretty` | PASS | exit 0, 0 diagnostics on 4 entrypoints |
| Publish dry-run | `cd packages/kv && deno publish --dry-run --allow-dirty` | PASS | exit 0, "Dry run complete" |
| Quality scan | `deno task quality:scan` | PASS | exit 0, 0 allowance failures; the diff adds no `any`, double cast, or lint suppression |
| Aspire parity | `deno task check:aspire-version-parity`, then `-- --phase 2` | PASS | both exit 0; checked 1058, fail 0, `manifestFresh: true` |
| MCP corpus | `deno task check:mcp-export-corpus` | PASS | exit 0; sha256 `76581adb…e418fe`, 37 packages, 314 subpaths, 9503 symbols |

CLI E2E scoped lint and format were not rerun by this evaluator; hosted `quality` and `code-quality`
are green on the head.

## Fitness Gates

| Gate | Function | Result | Evidence |
| ---- | -------- | ------ | -------- |
| F-1  | File-size lint | PASS | `redis.adapter.ts` 704 → 704 lines; `verify-documented-scaffold.ts` 497 → 477; new files 80–342 lines. `check-doctrine.ts --root packages/kv`: FAIL 0, WARN 4, all existing. |
| F-2  | Helper-reinvention scan | PASS | `atomic-result.ts` enforces an ioredis-specific receipt contract. |
| F-3  | Layering check | PASS | Error type lives in `application/errors.ts`; only the Redis adapter imports the validator. |
| F-4  | Inheritance audit | PASS | `KvAtomicCommitUnconfirmedError extends KvError`. |
| F-5  | Public surface audit | PASS | `mod.ts` adds one class and one type; the validator stays private. |
| F-6  | JSR publishability gate | PASS | Publish dry-run exit 0. |
| F-7  | Doc-score gate | PASS | KV doc lint 0 diagnostics. |
| F-8  | Workspace `lib` override check | PASS | No manifest changed. |
| F-9  | Permission declaration check | PASS | Cleanup subprocess gains `--allow-env=HOME,USERPROFILE` (`verify-documented-scaffold.ts:297`) for the collector that reads them. |
| F-10 | Test-shape audit | PASS | Inert transports; 64 focused tests pass. |
| F-11 | Forbidden-folder lint | PASS | No new folder. |
| F-12 | Naming-convention lint | PASS | Existing conventions followed. |
| F-13 | Saga and runtime invariants | N/A | No durable workflow changed. |
| F-14 | Console-log lint | PASS | KV uses the package logger with static messages. |
| F-15 | Re-export-of-upstream lint | PASS | New exports are package-owned. |
| F-16 | Folder-cardinality lint | PASS | Measured on every directory that gained a file: `runtime/evidence` 6 → 12 (at the cap of 12, not over), `kv/adapters/redis` 8 → 9, `scaffold` 94 → 94, `scaffold/runtime` 31 → 31. `check-doctrine.ts --root packages/cli/e2e`: FAIL 0, WARN 18, none new. |
| F-17 | Abstract-derived co-location lint | N/A | No abstract family added. |
| F-18 | Sub-barrel lint | PASS | No barrel added. |
| F-19 | Scoped source gate runners | PASS | Wrapper evidence above. |

## Runtime Gates

| Gate | Validation | Result | Evidence |
| ---- | ---------- | ------ | -------- |
| Focused tests | The nine-file `run-deno-test.ts` invocation from the brief | PASS | exit 0; 64 passed, 0 failed, 0 ignored |
| Independent adapter probe | Public `RedisKvAdapter.atomic()` over an inert transport, 13 receipt shapes × 2 cleanup modes, plus a zero-mutation commit | PASS | 27 of 27. Sparse tuple, `[null, undefined]`, sparse outer array, array-like object and non-array results give `malformed_result`; `[Error]` and `[Error, x]` give `command_failed`; rejected EXEC gives `execution_unconfirmed`. Each failure: one EXEC, zero notifications, no `cause`, no payload text. `[null, null]` commits. |
| Pinned ioredis shape | Resolved `ioredis@5.11.1` `built/utils/index.js:51-68` | PASS | `wrapMultiResult` emits `[error]` for a failed command and `[null, item]` otherwise, as the fixture models. |
| Hosted `quality`, `code-quality`, `check-test` (6 shards), `scaffold-static` | PR checks on the head | PASS | All `success`. |
| Hosted `scaffold-runtime (aspire + docker + postgres)` | Job 141241403454 | FAIL | 113 passed, 1 failed: `behavior.service-client-refetch`, "timed out waiting for users.list request count 1". |
| Hosted `scaffold-runtime-sqlite (aspire + sqlite + garnet)` | Job 141241403501 | FAIL | 105 passed, 1 failed: the same gate and error. |
| Hosted `close-gate` | Job 141241194745 | FAIL | Three unchecked Definition-of-Done boxes and the fourth #2648 acceptance box. |
| Hosted `desktop-native-linux` | Job 141241403416 | N/A | Reports `success` in 4 s through the "Skipped by policy" step; every real step is skipped. |

## Consumer Gates

| Consumer | Validation | Result | Evidence |
| -------- | ---------- | ------ | -------- |
| Workspace KV import | Probe imports `KvAtomicCommitUnconfirmedError` and `KvError` from the package root and `RedisKvAdapter` from `redis.ts` | PASS | The thrown error is a `KvError` with `possiblyApplied === true`. |
| Generated app browser RPC | Hosted runtime lanes | FAIL | Finding B1. The failing path is outside this change. |
| Published KV canary | Post-merge release follow-up | N/A | Deferred by `plan.md`. |

## Anti-Pattern Check

| AP    | Status | Evidence |
| ----- | ------ | -------- |
| AP-1  | CLEAR | No file crossed or deepened the 500-line threshold. Cohesion note in finding N4. |
| AP-2  | CLEAR | Helpers add validation or ownership policy. |
| AP-3  | CLEAR | `KvStore.atomic` signature unchanged; E2E observer fields are bounded. |
| AP-4  | CLEAR | Inheritance stays inside KV. |
| AP-5  | N/A | |
| AP-6  | N/A | |
| AP-7  | N/A | |
| AP-8  | N/A | |
| AP-9  | CLEAR | Notes in findings N3 and N5. |
| AP-10 | N/A | |
| AP-11 | CLEAR | New modules do no work at import time. |
| AP-12 | N/A | |
| AP-13 | CLEAR | Published KV logs through the package logger. |
| AP-14 | CLEAR | |
| AP-15 | CLEAR | |
| AP-16 | CLEAR | |
| AP-17 | N/A | |
| AP-18 | CLEAR | Corpus byte assertion reports lengths and digests only. |
| AP-19 | CLEAR | Cleanup subprocess permissions cover the new environment reads. |
| AP-20 | CLEAR | |
| AP-21 | N/A | |
| AP-22 | CLEAR | |
| AP-23 | N/A | |
| AP-24 | N/A | |
| AP-25 | CLEAR | Process and filesystem effects stay inside the E2E execution and evidence boundary. |
| AP-26 | CLEAR | No downstream consumer name in the diff or the run directory. |

## Arch-Debt Delta

| Metric                | Count | Evidence |
| --------------------- | ----- | -------- |
| New entries           | 0 | `git diff 80c45587c..3173baf8b -- .llm/harness/debt/arch-debt.md` is empty. |
| Resolved entries      | 0 | None claimed. |
| Deepened violations   | 0 | Line counts and folder cardinality above. |
| Unrecorded violations | 0 | |

## Findings

| Severity | Finding | Evidence | Required action |
| -------- | ------- | -------- | --------------- |
| High, blocking (B1) | Both hosted runtime lanes are red on the evaluated head, on one gate, and the failure repeats. It is not a flake: `behavior.service-client-refetch` has failed in all three runtime jobs completed since the rebase (SQLite on `eb9573f83`, Postgres and SQLite on `3173baf8b`). The cause is most likely in the baseline, not in this change. | The same KV and E2E change passed this gate on the previous base (`fdbef564d`, SQLite 116 of 116, 2026-11-26). This diff touches no file under `packages/sdk`, `packages/service`, `packages/fresh` or the probe. Baseline commit `80c45587c` (#2703) changed the browser RPC call from a bare `transportFetch(...)` to `options.transportFetch(request, nextInit)` at `packages/sdk/src/internal/fetch-rpc-link.ts:168`; the default is `globalThis.fetch` (`packages/sdk/src/client/http-client-link.ts:52`, no override at `service-client.ts:113`). Headless Chromium rejects that form with "Failed to execute 'fetch' on 'Window': Illegal invocation" (checked locally), so the refetch never reaches the network, which matches the timeout. Deno ignores the receiver, so Deno tests pass. No PR merged after #2693 ran the runtime tier (#2702–#2711 all skipped it). The line is still present on `origin/main` (`05c97a7ae`, line 171). A full runtime run on the baseline was not performed. | Fix the SDK call on `main` in its own PR with a control that fails under a receiver-checking `fetch`. Update this branch from `main`, rerun both runtime lanes, and evaluate the resulting head. Do not rerun the red lanes on `3173baf8b` and do not apply `status:ready-merge` to it. |
| Blocking by consequence (B2) | `close-gate` cannot be satisfied on this head. | PR Definition of Done has three open boxes; #2648's fourth acceptance box requires recorded CI and E2E evidence, which is red. | Clear after B1, on the new head. |
| Low (N1) | The run record calls the runtime failure a transient flake. | `worklog.md:69`. | Correct it in `drift.md` with the three failing jobs. |
| Low (N2) | `desktop-native-linux` is recorded as passed. | `worklog.md:69`; job steps show a policy skip. | Record it as skipped by policy. |
| Low (N3) | `documentedScaffoldCommand` is exported but has no production caller, and its comment calls it the actual walkthrough call site. | `verify-documented-scaffold.ts:64-72`; the real call is `runDocumentedScaffoldCommandOutput` at `:389`. The test still exercises the shared path. | Route `runVariant` through it or correct the comment. |
| Low (N4) | `database-generate-diagnostic.ts` now owns the walkthrough's process runner, contradicting its own header. | Header at `:1` ("no additional Aspire calls") and `:61` ("never a subprocess wrapper") against `runObservedCommand` at `:159-218`, which spawns every documented command including `aspire start`. The move kept `runtime/evidence` at 12 entries, exactly the cap. | Fix the header now; split or rename when that folder next changes. The next file added there crosses F-16. |
| Low (N5) | The strict export-corpus flags have no in-repo caller. | `--git-read-wrapper` and the three `--doc-*` flags appear only in `--help` text and tests. They are in `plan.md` decision 2 and are unrelated to #2648. | None required; note the scope in the merge summary. |
| Low (N6) | Evaluator switch and Round 2 verdict are not in the run directory. | No `evaluate-r2.md`; `drift.md` has no entry for the move from Codex to Claude. This is round 3 of 5 for the feature tier, the owner-notification point. | Archive Round 2 and this file; add the drift entry; notify the owner. |
| Low (N7) | #2648's evidence for boxes 1–3 cites commit `8e8b6296`. | Issue body. | Cite the final head when mirroring acceptance evidence. |

## Lessons for Promotion

| Lesson | Pattern | Applies to | Confidence |
| ------ | ------- | ---------- | ---------- |
| A repeated runtime failure after a rebase needs a base control before it is called a flake | Compare with the same change's last run on the previous base, and check whether merged PRs skipped the runtime tier. | All archetypes | High |
| Browser-only breakage passes every Deno gate | A native `fetch` stored on an object and called as a method throws in browsers and works in Deno. SDK transport changes need the runtime tier. | Integration, Public DSL | High |

## Verdict

| Field     | Value |
| --------- | ----- |
| Verdict   | `FAIL_FIX` |
| Evaluated head | `3173baf8bb08c9a80a0e707b2f757e5fb75a5e03` |
| Rationale | The change itself is sound: source, tests, static gates, fitness gates, AP-1 to AP-26 and the debt delta all pass, and the Round 1 findings are fixed. The plan's required hosted runtime lanes are terminally red on this exact head, so the plan's gate set and the #2648 acceptance evidence cannot be completed here. The failure is most likely a baseline regression from #2703 and needs a fix on `main`, which produces a new head to evaluate. |
