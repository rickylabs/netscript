# Plan: Issue #2681 — Deterministic Fixes for Two Timing-Dependent CI Flakes

## Run Metadata

| Field          | Value                                                              |
| -------------- | ------------------------------------------------------------------ |
| Run ID         | `fix-2681-ci-timing-flakes--impl`                                  |
| Branch         | `fix/2681-ci-timing-flakes`                                        |
| Phase          | `implement` (PLAN-EVAL: N/A — recorded in `worklog.md`)            |
| Target         | `plugins/workers` (test), `packages/queue` (test)                  |
| Archetype      | Archetype 5 (`plugins/workers`) + Archetype 2 (`packages/queue`)   |
| Scope overlays | `none`                                                             |

## Archetype

- `plugins/workers` — **Archetype 5 (Plugin Package)** (`worker-abort-lifecycle_test.ts` only).
- `packages/queue` — **Archetype 2 (Integration)** (`shutdown-requeue_test.ts` only).
- Per `.llm/harness/archetypes/README.md`, Archetype 5 is the larger archetype when spanning both;
  both packages' test/static/fitness gates are run.

## Current Doctrine Verdict

From `docs/architecture/doctrine/10-codebase-verdict-and-handoff.md`:

- `plugins/workers`: **Refactor** (Archetype 5) — keep connector thin; do not introduce new debt.
- `packages/queue`: **Keep** (Archetype 2) — preserve provider-neutral queue abstraction.

## Axioms in Play

| Axiom | Why it matters |
| --- | --- |
| `A13` | Crash/drain boundaries must be explicit and testable via injected clock ports, not wall-clock races. |
| `A14` | Tests and gates preserve doctrine and must remain deterministic under CI load and resource sanitizers. |

## Goal

Eliminate both timing-dependent CI flakes reported in #2681 deterministically without changing
product behavior, prove ≥50 consecutive isolated `--sanitize-ops --sanitize-resources` runs per test
file plus 5 green full CI runs, clear independent separate-session IMPL-EVAL, and merge with
`Closes #2681`.

## Scope

- `plugins/workers/worker/worker-abort-lifecycle_test.ts`:
  - Inject `deadLetters: new MemoryDeadLetterStore<JobMessage>()` in both test setups to eliminate
    real disk SQLite KV I/O and the `"database"` resource leak.
  - Inject a deterministic `ManualDrainClock` (`WorkerDrainClock`) with an explicit schedule barrier
    (`waitForScheduled()`) and advance by `resolveWorkerDrainBudget(...).workMs` in shutdown tests
    so `Worker.drain` never races wall-clock `abortGracePeriodMs` / `settlementMs`.
  - Use a generous hang-guard timeout in `bounded()` (`10_000 ms`) and generous non-timeout job
    deadline (`60_000 ms`) so CI runner pauses never trigger false hang or timeout errors.
- `packages/queue/tests/shutdown-requeue_test.ts`:
  - Run the Deno KV adapter-restart tests against a temp file-backed SQLite database
    (`Deno.makeTempDir` + `new DenoKvAdapter({ path, queueName: name })`) instead of caller-owned
    `:memory:` (`DenoKvAdapter.withKv`), exercising real dedicated-listener adapter close/reopen
    restarts without hitting the 5,000 ms `parkDelayMs` race against `bounded()` (5,000 ms).
  - Clean up the temp directory deterministically in `finally`.

## Non-Scope

- Zero product code changes in `packages/queue`, `packages/plugin-workers-core`, or
  `plugins/workers` (no product defect found; `DenoKvAdapter.withKv` delayed re-enqueue parking is
  documented behavior).
- Unrelated test files outside #2681.

## Hidden Scope

- `worker-abort-lifecycle_test.ts` had a real `--sanitize-resources` `"database"` leak on both
  `timeout` tests (`Worker queue-to-Deno handler aborts on timeout` and
  `Worker cancellation during unawaited progress drain retains timeout ownership`) due to omitted
  `deadLetters`. Fixing both setups prevents the second test from leaking once the first stops
  opening global `getKv()`.

## Locked Decisions

| ID | Decision | Rationale |
| --- | --- | --- |
| `L1` | Use `WorkerOptions.drainClock` (`ManualDrainClock`) + `MemoryDeadLetterStore` in `worker-abort-lifecycle_test.ts` | Eliminates wall-clock drain races and disk SQLite resource leaks without changing product code. |
| `L2` | Use temp file-backed `DenoKvAdapter({ path, queueName })` in `shutdown-requeue_test.ts` | Eliminates the 5,000 ms `parkDelayMs` vs 5,000 ms `bounded()` race on persistent `:memory:` loops and exercises true dedicated-listener adapter restarts. |
| `L3` | Zero product behavior changes | Matches #2681 Acceptance Box 2; both causes are test-harness configuration mismatches. |

## Open-Decision Sweep

| Decision | Status | Notes |
| --- | --- | --- |
| None | resolved | All design decisions locked from reproduced root causes. |

## Risk Register

| Risk | Mitigation |
| --- | --- |
| `ManualDrainClock` could mask a genuine hang in `worker.stop()` | Assert `drainClock.pendingCount === 0` after teardown and retain `bounded(..., 10_000)` hang guard. |
| Temp SQLite directory could leak on test failure | Wrap in `withTempKvPath` with `try/finally { await Deno.remove(dir, { recursive: true }); }` matching `deno-kv-lifecycle_test.ts`. |
| `verifyBlockedProgressWorker` shutdown case might leave `finishProgress` pending during teardown | Confirmed `InProcessJobRunner` settles via `abortGracePeriodMs: 5` and `finally` resolves `finishProgress` before test exit; verified under `--sanitize-ops --sanitize-resources`. |

## Anti-Patterns to Resolve or Avoid

| AP | Status | Plan |
| --- | --- | --- |
| `AP-10` / `AP-12` | avoid | Use injected `WorkerDrainClock` port rather than wall-clock sleeps; never swallow unexpected errors. |
| `AP-11` | resolve (in test) | Remove implicit global `getKv()` usage in `worker-abort-lifecycle_test.ts` by injecting `MemoryDeadLetterStore`. |

## Fitness Gates

| Gate | Required | Expected evidence |
| --- | --- | --- |
| `F-1..F-19` | yes | `deno task quality:scan` + `deno task arch:check` + scoped wrappers (`run-deno-check`, `run-deno-lint`, `run-deno-fmt`, `run-deno-test`) + `audit-jsr-package.ts`. |

## Arch-Debt Implications

| Entry | Action | Notes |
| --- | --- | --- |
| `.llm/harness/debt/arch-debt.md` | `none` | No new debt introduced and no existing debt deepened (zero new files in package/plugin source dirs). |

## Validation Plan

| Order | Gate | Command or check | Expected result |
| --- | --- | --- | --- |
| 1 | 50x isolated worker flake test | 50 consecutive `deno test --allow-all --unstable-kv --sanitize-ops --sanitize-resources plugins/workers/worker/worker-abort-lifecycle_test.ts` | 50/50 pass, 0 leaks |
| 2 | 50x isolated queue flake test | 50 consecutive `deno test --allow-all --unstable-kv --sanitize-ops --sanitize-resources packages/queue/tests/shutdown-requeue_test.ts` | 50/50 pass, 0 leaks |
| 3 | Scoped wrappers | `run-deno-{check,lint,fmt}.ts` on `plugins/workers` and `packages/queue`; `run-deno-test.ts` on both suites | exit 0 |
| 4 | Code quality & doctrine | `deno task quality:scan`, `deno task arch:check`, `audit-jsr-package.ts` | exit 0 |
| 5 | Independent IMPL-EVAL | Separate-session Codex `gpt-6.2-sol` (`xhigh`) or Claude `claude-fable-5-2` (`xhigh`) | `PASS` |
| 6 | Hosted CI | 5 full green CI runs on PR head + close-gate pass | 5/5 green |

## Risks

See Risk Register above.

## Dependencies

- Issue #2681 (milestone `0.0.10`).

## Drift Watch

- If any real product defect appears during 50x runs or CI, record it in `drift.md` and file a
  dedicated issue per #2681 acceptance criterion 2.
