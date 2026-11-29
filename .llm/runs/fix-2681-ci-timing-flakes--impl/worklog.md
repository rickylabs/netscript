# Worklog: Issue #2681 — CI Timing Flakes (`worker-abort-lifecycle_test.ts` & `shutdown-requeue_test.ts`)

## Run Metadata

| Field          | Value                                                            |
| -------------- | ---------------------------------------------------------------- |
| Run ID         | `fix-2681-ci-timing-flakes--impl`                                |
| Branch         | `fix/2681-ci-timing-flakes`                                      |
| Archetype      | Archetype 5 (`plugins/workers`) + Archetype 2 (`packages/queue`) |
| Scope overlays | `none`                                                           |

## Owner Authorization (Verbatim)

> Owner confirmed tackling #2667 and #2681 for `0.0.10` on 2026-11-29. Run on **Neon** (`antigravity/gemini-4-neon`, `thought_level: "xhigh"`); keep independent separate-session IMPL-EVAL mandatory (Codex `gpt-6.2-sol` or Claude `claude-fable-5-2` `xhigh`, or Hydrogen `xhigh` for pass 2).

## Plan-Gate Decision

- **`PLAN-EVAL: N/A`** — Recorded prior to implementation per `.llm/harness/workflow/run-loop.md` §4:
  this leaf is a bounded two-file test-flake repair whose issue body (#2681) and live reproductions
  already fix the exact contract, scope, acceptance criteria, and gates with zero public-API or
  product behavior changes. Tier-A slice review and mandatory independent separate-session IMPL-EVAL
  remain in full force.

## Design

### Public Surface

- None — zero changes to any exported module, package contract, or runtime behavior.

### Domain Vocabulary

- `ManualDrainClock` (test-local in `worker-abort-lifecycle_test.ts`) — deterministic
  `WorkerDrainClock` implementation with `waitForScheduled()` barrier and `advance(ms)`.
- `withTempKvPath` (test-local in `shutdown-requeue_test.ts`) — scoped temp SQLite directory helper
  for file-backed `DenoKvAdapter` restart tests.

### Ports

- Consumes existing `WorkerDrainClock` (`@netscript/plugin-workers-core/shutdown`),
  `resolveWorkerDrainBudget` (`@netscript/plugin-workers-core/shutdown`), and
  `MemoryDeadLetterStore` (`@netscript/queue/testing`). No new ports created.

### Constants

- Existing `resolveWorkerDrainBudget({ drainTimeoutMs: 200, abortGracePeriodMs: 5 })` derives
  `workMs` (`187`) rather than duplicating numeric literals.
- `TEST_BOUNDED_TIMEOUT_MS = 10_000` (hang-guard only, not a product budget).

### Commit Slices

| # | Slice | Gate | Files |
| - | ----- | ---- | ----- |
| 0 | Harness bootstrap (`fix-2681-ci-timing-flakes--impl`) + open draft PR | Artifacts complete & draft PR live | `.llm/runs/fix-2681-ci-timing-flakes--impl/*` |
| 1 | Prove `worker-abort-lifecycle_test.ts` is drain-clock deterministic and leak-free | 50x isolated `--sanitize-ops --sanitize-resources` + scoped wrappers | `plugins/workers/worker/worker-abort-lifecycle_test.ts`, `.llm/runs/fix-2681-ci-timing-flakes--impl/{worklog,context-pack}.md` |
| 2 | Prove `shutdown-requeue_test.ts` Deno KV restarts cannot hit 5s `parkDelayMs` race | 50x isolated `--sanitize-ops --sanitize-resources` + full package gates (`quality:scan`, `arch:check`, `audit-jsr-package`) | `packages/queue/tests/shutdown-requeue_test.ts`, `.llm/runs/fix-2681-ci-timing-flakes--impl/{worklog,context-pack}.md` |
| 3 | Remediate IMPL-EVAL R1 findings (C1 `FakeTime` runner deadline & abort grace, C2 Tier-A review record, A1 context-pack refresh) | Codex C1 150ms/550ms dispatch-stall probes + 50x isolated `--sanitize-ops --sanitize-resources` + scoped wrappers + `quality:scan` + `arch:check` | `plugins/workers/worker/worker-abort-lifecycle_test.ts`, `.llm/runs/fix-2681-ci-timing-flakes--impl/{worklog,context-pack,drift,evaluate}.md` |
| 4 | Independently-reviewed Tier-A sign-off commit (Claude Fable 5.2 `APPROVED_FOR_SIGNOFF` on `299803428`, R2 `evaluate.md`, refreshed `context-pack.md`) | Independent Claude Fable 5.2 Tier-A review (`APPROVED_FOR_SIGNOFF`, 40/40 concurrent sanitizer runs, 956 queue handback probe iterations) + Codex IMPL-EVAL Round 3 | `.llm/runs/fix-2681-ci-timing-flakes--impl/{supervisor,worklog,context-pack,drift,evaluate}.md` |

### Deferred Scope

- None for #2681. Issue #2667 (workers post-effect KV settlement recovery) is handled in its own
  separate clean leaf PR after #2681 lands.

### Contributor Path

- Worker drain-lifecycle tests should always inject `MemoryDeadLetterStore` (to avoid opening the
  global disk SQLite KV store) and `ManualDrainClock` via `WorkerOptions.drainClock` when testing
  `Worker.stop()` drain boundaries.
- Deno KV adapter-restart tests should use a temp file-backed `DenoKvAdapter({ path, queueName })`
  when exercising stop/reopen restarts so `PathKvConnection` closes the dedicated listener cleanly.

## Progress Log

| Time | Slice | Step | Notes |
| ---- | ----- | ---- | ----- |
| 2026-11-29T05:55+01:00 | S0 | Bootstrap | Created branch `fix/2681-ci-timing-flakes` from `origin/main` (`80c45587c`), reproduced both root causes, wrote run artifacts and Design checkpoint, recorded `PLAN-EVAL: N/A`, opened draft PR #2718 (`c367bd74e`) with milestone `0.0.10`. |
| 2026-11-29T06:02+01:00 | S1 | Implement + Gate + Reconcile | Injected `MemoryDeadLetterStore` and deterministic `ManualDrainClock` (`waitForScheduled` + `advance(TEST_DRAIN_BUDGET.workMs)`) into both helpers in `plugins/workers/worker/worker-abort-lifecycle_test.ts`. Verified **50/50** consecutive isolated runs with `--sanitize-ops --sanitize-resources` (exit 0, 0 leaks) plus `run-deno-{check,lint,fmt}.ts` across `plugins/workers` (165/165 files, 0 findings). Reconcile note: PR #2718 carries `Closes #2681`, milestone `0.0.10`, labels `type:fix`, `area:plugins`, `area:queue`, `priority:p2`, `status:impl`; issue #2681 is open in milestone `0.0.10` with no new comments. |
| 2026-11-29T06:08+01:00 | S2 | Implement + Full Gate + Reconcile | Switched Deno KV adapter-restart tests in `packages/queue/tests/shutdown-requeue_test.ts` to temp file-backed `DenoKvAdapter({ path, queueName })` with deterministic `finally` cleanup, closing dedicated listeners cleanly across restarts and eliminating the 5,000 ms `parkDelayMs` collision. Verified **50/50** consecutive isolated runs with `--sanitize-ops --sanitize-resources` (exit 0, 0 leaks), `packages/queue` `check`/`lint`/`fmt` (88/88 files, 0 findings), combined `run-deno-test.ts` (`16 passed, 0 failed, 12 ignored`), `deno task quality:scan` (`ok: true`, `findings: []`, `allowCount: 7`), `deno task arch:check` (`FAIL=0`), and `audit-jsr-package.ts` (`dry-run: OK` on both `packages/queue` and `plugins/workers`). Reconcile note: zero product files modified; PR #2718 ready to move to `status:impl-eval` for independent separate-session IMPL-EVAL and 5 hosted CI runs. |
| 2026-11-29T06:25+01:00 | S3 | IMPL-EVAL R1 Remediation + Gate + Reconcile | Addressed Codex `gpt-6.2-sol` IMPL-EVAL R1 `FAIL_FIX` findings: (C1) wrapped both test helpers in `worker-abort-lifecycle_test.ts` with `@std/testing/time` `FakeTime` declared before `new Worker(...)` so `WebPlatformJobRunnerClock` binds mocked `Date.now`/`setTimeout`, captured real timers for `bounded()` hang-guard, enqueued before `worker.start()` with `TEST_IDLE_POLL_INTERVAL_MS = 60_000`, and drove job timeout + abort grace deterministically via `time.runMicrotasks()` + `time.tickAsync(...)`; committed as `299803428` and pushed. Verified Codex's exact C1 `Atomics.wait` dispatch-stall probes (`lifecycle-timeout` 150 ms PASS, `progress-drain-timeout` 550 ms PASS), **50/50** isolated sanitizer runs (exit 0, 0 leaks), `plugins/workers` 165/165 `check`/`lint`/`fmt` (0 findings), `deno task quality:scan` (`ok: true`), and `deno task arch:check` (`FAIL=0`). Hosted CI run `46229189552` (attempt 1 on `299803428`) passed all 6 test shards, `check-test`, `quality`, `code-quality`, and `command-postgres`. |
| 2026-11-29T07:35+01:00 | S4 | Independent Tier-A Sign-Off + R2 Bookkeeping + Reconcile | Codex IMPL-EVAL Round 2 (`299803428`) verified C1 resolved and all code/test/sanitizer/fitness/JSR gates PASS, returning `FAIL_FIX` solely on C2 (independent pre-sign-off Tier-A review) and A1 (`context-pack.md` phrasing). Dispatched independent separate-session Tier-A pre-sign-off slice review to Claude Fable 5.2 (`claude-fable-5-2`, Anthropic family, session `7d773986-7c6d-4e36-9f52-fb258300f580`, T3 thread `tier-a-review-2681-s4`) on exact head `299803428`. Claude Fable 5.2 returned `APPROVED_FOR_SIGNOFF` with zero blocking findings. Recorded actual sequence honestly: S1–S3 were pushed prior to independent Tier-A review; S4 is the independently reviewed sign-off commit (zero code/test diff from `299803428`), committing R2 `evaluate.md`, verbatim Tier-A review record, refreshed `supervisor.md`/`drift.md`/`context-pack.md`. Reconcile note: moved issue #2681 label from `status:triage` to `status:impl-eval` to match PR #2718; dispatching Codex IMPL-EVAL Round 3 on S4 head. |

## Tier-A Slice Review Log (Amendment A1)

### Actual Review & Sign-Off Sequence

1. S1 (`7da71bb3a`), S2 (`14e284b96`), and S3 (`299803428`) were authored and pushed by the
   owner-authorized Neon generator session (`antigravity/gemini-4-neon`, Google family) with only
   same-session checks prior to push.
2. IMPL-EVAL Round 2 (`codex/gpt-6.2-sol`, OpenAI family) passed all technical gates on `299803428`
   and flagged C2 (absence of independent pre-sign-off Tier-A review).
3. An independent separate-session Tier-A reviewer — **Claude Fable 5.2 (`claude-fable-5-2`,
   Anthropic family)**, distinct from both the Google generator and the OpenAI IMPL-EVAL —
   substantively reviewed exact head `299803428d4eec75ca809a2d35bf5b032a7c8271` read-only and
   returned **`APPROVED_FOR_SIGNOFF`**.
4. **S4** is the independently reviewed sign-off commit carrying zero code/test modifications from
   reviewed head `299803428`.

### Independent Tier-A Pre-Sign-Off Review (Verbatim — Claude Fable 5.2 on `299803428`)

- **Model / family:** Claude Fable 5.2 (`claude-fable-5-2`), Anthropic family (`effort: "xhigh"` requested; reviewer notes inability to self-attest effort)
- **Session:** Claude Code session `7d773986-7c6d-4e36-9f52-fb258300f580` (T3 thread `[use harness ## SKILL - .agents/skills/netscript-harness/SKILL.md - ....](t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3Ab2a24fb6-673b-430f-9b4e-0d85a749e09c%3Adelegate-task%3Atier-a-review-2681-s4)`)
- **Reviewed head:** `299803428d4eec75ca809a2d35bf5b032a7c8271` (baseline `80c45587c8431a54af0e792d9d9c8857f1883754`)
- **Decision:** **`APPROVED_FOR_SIGNOFF`**

> **Decision: `APPROVED_FOR_SIGNOFF`.** There are no blocking findings in the code diff. Two non-blocking advisories on the queue test and three record-keeping items for S4 are listed below.
>
> **What I ran:**
> - Sanitizer runs, 40 per file, both files concurrently (`--frozen --allow-all --unstable-kv --sanitize-ops --sanitize-resources`): 40/40 and 40/40.
> - `deno check --unstable-kv --frozen`, `deno lint`, `deno fmt --check` on the two files (raw spot check, not the wrappers): exit 0.
> - `deno task quality:scan`: exit 0, `ok: true`, `allowCount: 7`, no allowance failures.
> - `deno task arch:check`: exit 0, `FAIL=0` on all 38 roots.
> - Fake-timer probe on a scratch copy of the workers test: zero live fake timers after each of the 7 tests, checked after the KV adapter was disposed.
> - Diff scan for `any`, `deno-lint-ignore`, `quality-allow`, `as unknown as`, `@ts-`: none.
> - Diff scope: two `_test.ts` files plus seven run artifacts; zero product files.
> - Queue handback probes replicating `repeatedHandback` on file-backed `DenoKvAdapter`: Batch A (180 iters, 0 timeouts, 0 count mismatches, max 1,182 ms, 7 leftover copies in 4 iters, enqueue delays 0 ms x840 and 25 ms x199, 0 5,000 ms parks); Batch B (180 iters, 0 timeouts, 0 mismatches, max 534 ms, 0 leftovers); Batch C (`explicit`/`throw`, 6 parallel, load avg ~35 on 16 cores, 596 iters, 0 timeouts, 0 mismatches, max 1,498 ms, 0 leftovers in 180 checked).
>
> **1. Correctness: workers test (S1 + S3) — pass.** Determinism holds (`FakeTime` for job deadline & abort grace, `ManualDrainClock` for drain, 10 s `bounded()` hang guards only). Ordering does not depend on scheduling; `FakeTime` is installed before `new Worker(...)`; enqueueing before `worker.start()` prevents parking on fake 60 s poll timer; does not mask bugs; dropping `settleStop` loses nothing; root cause matches code.
>
> **2. Correctness: queue test (S2) — pass, with two advisories.** Root cause confirmed (`withKv` persistent loop hits 5,000 ms `parkDelayMs` vs 5,000 ms `bounded()`; file-backed path takes 25 ms dedicated-listener handback and closes between rounds).
> - **Advisory A:** `repeatedHandback` still uses the shared 5 s `bounded()` default (worst measured round 1.5 s, ~3x headroom); optional 30 s override would add headroom.
> - **Advisory B:** Batch A left extra deliverable copies after final ack in 4/180 iterations under heavy concurrent load (existing at-least-once product behavior at `dispatcher.ts:330-338`, 0 count mismatches in 836 explicit/throw iterations and 80 real test runs; record in `drift.md` for owner triage).
> - **Coverage shift:** `withKv` stays covered by lifecycle, requeue-fence, and nack-ambiguity tests.
>
> **3. Coherence across slices — pass.** S1, S2, S3 match Design checkpoint, L1–L3, and both acceptance boxes.
> **4. Doctrine fit — pass.** A13/A14, AP-1 (356 & 172 LOC), AP-10, AP-11, AP-12, AP-25 all clear; zero `any`/lint-ignore/casts, zero product changes, zero new debt.
> **5. Gaps and overreach:** No overreach. Nit: issue #2681 still carries `status:triage` while PR is `status:impl-eval`.
> **Required in S4 (record-keeping only):** (1) record review verbatim with identity and actual S1–S3/S4 sequence in `worklog.md`; (2) refresh `context-pack.md`; (3) commit Round 2 `evaluate.md`.

### Earlier Generator Pre-Commit Checks (Retained for Auditability)

- **S1 (`7da71bb3a`, Neon):** `MemoryDeadLetterStore` + `ManualDrainClock` eliminated the `"database"` leak and drain race (C1 pre-readiness job-deadline gap found by IMPL-EVAL R1 and fixed in S3).
- **S2 (`14e284b96`, Neon):** `withTempKvPath` + file-backed `DenoKvAdapter` eliminated the 5 s `parkDelayMs` race across all 3 modes with zero product edits.
- **S3 (`299803428`, Neon):** `FakeTime` + `realSetTimeout` hang-guard + enqueue-before-start + `time.runMicrotasks()` + `time.tickAsync(...)` passed Codex's 150 ms & 550 ms dispatch-stall probes and 50/50 sanitized runs.

## Decisions

| Decision | Reason | Source |
| -------- | ------ | ------ |
| `PLAN-EVAL: N/A` | Bounded 2-file test flake fix with zero product changes and explicit issue acceptance criteria. | `workflow/run-loop.md` §4 |
| Inject `MemoryDeadLetterStore` + `ManualDrainClock` in `worker-abort-lifecycle_test.ts` | Eliminates global disk SQLite `"database"` resource leak and wall-clock drain timeout flake. | `research.md` Finding 1 |
| Use temp file-backed `DenoKvAdapter` in `shutdown-requeue_test.ts` | Eliminates 5,000 ms `parkDelayMs` vs 5,000 ms `bounded()` race on `:memory:` `withKv` and exercises true dedicated-listener restarts. | `research.md` Finding 2 |

## Drift

| Drift | Severity | Logged in drift.md |
| ----- | -------- | ------------------ |
| Owner model override (`antigravity/gemini-4-neon`, `thought_level: "xhigh"`) | minor | yes |

## Gate Results

### Static Gates

| Gate | Command or check | Result | Notes |
| ---- | ---------------- | ------ | ----- |
| Check (`plugins/workers`) | `deno run --allow-read --allow-run .llm/tools/run-deno-check.ts --root plugins/workers --ext ts,tsx` | `PASS` | 165 files, 2 batches, 0 errors |
| Lint (`plugins/workers`) | `deno run --allow-read --allow-run .llm/tools/run-deno-lint.ts --root plugins/workers --ext ts,tsx` | `PASS` | 165/165 files, 0 findings |
| Fmt (`plugins/workers`) | `deno run --allow-read --allow-run .llm/tools/run-deno-fmt.ts --root plugins/workers --ext ts,tsx` | `PASS` | 165/165 files, 0 findings |
| Check (`packages/queue`) | `deno run --allow-read --allow-run .llm/tools/run-deno-check.ts --root packages/queue --ext ts,tsx` | `PASS` | 88 files, 1 batch, 0 errors |
| Lint (`packages/queue`) | `deno run --allow-read --allow-run .llm/tools/run-deno-lint.ts --root packages/queue --ext ts,tsx` | `PASS` | 88/88 files, 0 findings |
| Fmt (`packages/queue`) | `deno run --allow-read --allow-run .llm/tools/run-deno-fmt.ts --root packages/queue --ext ts,tsx` | `PASS` | 88/88 files, 0 findings |

### Fitness Gates

| Gate | Result | Evidence | Notes |
| ---- | ------ | -------- | ----- |
| `quality:scan` | `PASS` | `deno task quality:scan` — `ok: true`, `findings: []`, `allowCount: 7` | Zero new `any`, casts, or `deno-lint-ignore` |
| `arch:check` | `PASS` | `deno task arch:check` — exit `0`, `FAIL=0` across all 38 roots | Zero new or deepened debt |
| `audit-jsr-package` | `PASS` | `audit-jsr-package.ts --root packages/queue --text` and `--root plugins/workers --text` — both `dry-run: OK` | Zero exported modules touched |

### Runtime Gates

| Gate | Result | Evidence | Notes |
| ---- | ------ | -------- | ----- |
| 50x `worker-abort-lifecycle_test.ts` | `PASS` | S3: 50/50 consecutive isolated runs with `--sanitize-ops --sanitize-resources` (exit 0, 0 leaks) + Codex C1 dispatch-stall probes (`150 ms` & `550 ms` `Atomics.wait`, both PASS) | Zero wall-clock job-deadline, abort-grace, or drain races |
| 50x `shutdown-requeue_test.ts` | `PASS` | 50/50 consecutive isolated runs with `--sanitize-ops --sanitize-resources` (exit 0, 0 leaks) | Zero 5s `parkDelayMs` races |
| Combined structured test wrapper | `PASS` | `run-deno-test.ts -- --allow-all --unstable-kv --sanitize-ops --sanitize-resources plugins/workers/worker/worker-abort-lifecycle_test.ts packages/queue/tests/shutdown-requeue_test.ts` — `16 passed, 0 failed, 12 ignored` (exit 0) | Re-verified on S3 |
| 5 full CI runs | `PENDING` | Run 1 on `14e284b96` (`46227880457`) passed `test-1`/`test-2`/`test-4`/`test-5`/`test-6`/`quality`/`code-quality`; 5 full runs will execute on the post-S3 IMPL-EVAL-certified head | Required by #2681 Acceptance Box 1 |

### Consumer Gates

| Consumer | Result | Evidence | Notes |
| -------- | ------ | -------- | ----- |
| Public exports | `N/A` | Test-only diff | Zero exported modules touched |

## Handoff Notes

- Evaluator should verify both test files introduce zero product behavior changes, pass repeated
  runs with `--sanitize-ops --sanitize-resources`, pass scoped wrappers + `quality:scan` +
  `arch:check`, and satisfy #2681 acceptance evidence.
