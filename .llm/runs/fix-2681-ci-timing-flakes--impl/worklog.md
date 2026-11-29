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
| 2026-11-29T06:25+01:00 | S3 | IMPL-EVAL R1 Remediation + Tier-A Review + Gate + Reconcile | Addressed Codex `gpt-6.2-sol` IMPL-EVAL R1 `FAIL_FIX` findings: (C1) wrapped both test helpers in `worker-abort-lifecycle_test.ts` with `@std/testing/time` `FakeTime` declared before `new Worker(...)` so `WebPlatformJobRunnerClock` binds mocked `Date.now`/`setTimeout`, captured real timers for `bounded()` hang-guard, enqueued before `worker.start()` with `TEST_IDLE_POLL_INTERVAL_MS = 60_000`, and drove job timeout + abort grace deterministically via `time.runMicrotasks()` + `time.tickAsync(...)`; (C2) recorded explicit Tier-A substantive pre-sign-off review entries below and documented single-session Neon posture in `drift.md`; (A1) refreshed `context-pack.md`; preserved R1 `evaluate.md`. Verified Codex's exact C1 `Atomics.wait` dispatch-stall probes (`lifecycle-timeout` 150 ms PASS, `progress-drain-timeout` 550 ms PASS), **50/50** isolated sanitizer runs (exit 0, 0 leaks), `plugins/workers` 165/165 `check`/`lint`/`fmt` (0 findings), `deno task quality:scan` (`ok: true`), and `deno task arch:check` (`FAIL=0`). Reconcile note: PR #2718 stays in `status:impl-eval` for IMPL-EVAL R2; Advisory A2 (`deno-kv-sibling-pause_test.ts` unchanged baseline timeout) noted as out of scope for #2681. |

## Tier-A Slice Review Log (Amendment A1)

Operating posture: this leaf runs directly in the single owner-authorized Neon session (`antigravity/gemini-4-neon`, `thought_level: "xhigh"`) with no separate Tier-B/C/D implementation sub-agent; independent separate-session cross-family IMPL-EVAL (`codex/gpt-6.2-sol` `xhigh`) enforces the hard no-self-certification invariant. Substantive pre-sign-off checks per slice:

- **S1 (`7da71bb3a`, `worker-abort-lifecycle_test.ts`)**: Verified `MemoryDeadLetterStore` injection eliminates the default disk SQLite KV `"database"` resource leak on `timeout` (asserted via `deadLetters.depth()`) and `ManualDrainClock` removes wall-clock drain races (asserted via `drainClock.pendingCount === 0`); zero product files touched; zero `any`/`deno-lint-ignore`. *Gap found by IMPL-EVAL R1 (C1)*: `InProcessJobRunner` still used real wall-clock 100/500 ms job deadlines before handler readiness — remediated in S3.
- **S2 (`14e284b96`, `shutdown-requeue_test.ts`)**: Verified `withTempKvPath` + file-backed `DenoKvAdapter({ path, queueName })` exercises real dedicated-listener close/reopen restarts, cleans up the temp directory in `finally`, eliminates the 5,000 ms `parkDelayMs` vs 5,000 ms `bounded()` collision across all 3 modes (`shutdown`, `explicit`, `throw`), and changes zero product code.
- **S3 (pre-commit review, `worker-abort-lifecycle_test.ts`)**: Verified `using time = new FakeTime()` is declared before `await using kv` and `new Worker(...)` so (a) `WebPlatformJobRunnerClock` captures mocked `Date.now` and `setTimeout` cleanly, (b) LIFO `using` disposal tears down `kv` before restoring real globals, and (c) `realSetTimeout`/`realClearTimeout` captured at module load keep `bounded()` functional as a real wall-clock hang-guard without leaking timers. Verified `queue.enqueue(...)` precedes `worker.start()` so `MemoryQueueAdapter` pops the delivery immediately without idle polling, `time.runMicrotasks()` lets `InProcessJobRunner` enter `settleProgress()` before aborting, and `time.tickAsync(...)` deterministically advances job timeout (`100 ms`) and abort grace (`5 ms`). Verified file length (`356` LOC < `500` F-1 cap), zero product edits, zero `any`/`deno-lint-ignore`/debt, and passing C1 reproduction probes (`150 ms` and `550 ms` dispatch stalls).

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
