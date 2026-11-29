# Evaluation: PR #2718 / Issue #2681

## Metadata

| Field          | Value                                                                                                                                                                                                                                                               |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Run ID         | `fix-2681-ci-timing-flakes--impl`                                                                                                                                                                                                                                   |
| Target         | [PR #2718](https://github.com/rickylabs/netscript/pull/2718), [issue #2681](https://github.com/rickylabs/netscript/issues/2681), `fix/2681-ci-timing-flakes`                                                                                                        |
| Head           | `14e284b96d8c868c76584ae14e300a6d94055587`, verified in the checkout, `origin`, and PR metadata                                                                                                                                                                     |
| Baseline       | `80c45587c8431a54af0e792d9d9c8857f1883754`                                                                                                                                                                                                                          |
| Worktree       | `/home/agent/.t3/worktrees/repo/fix-0010-workers-flakes-b4791d2b9d884d40`                                                                                                                                                                                           |
| Archetype      | 5 — Plugin Package (`plugins/workers`), 2 — Integration (`packages/queue`), both test-only                                                                                                                                                                          |
| Scope overlays | None                                                                                                                                                                                                                                                                |
| Generator      | Antigravity Gemini 4 Neon, Google family, owner-authorized `xhigh`. [Generator session](t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/mcp:launch:b68c3351f0078b1957589debc2235fbfc23932a2ad6498babc5f7d3fe4069097)                                            |
| Evaluator      | 2026-11-29, independent Codex `gpt-6.2-sol` at `xhigh`, OpenAI family. [Evaluator session](t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3Ab2a24fb6-673b-430f-9b4e-0d85a749e09c%3Adelegate-task%3Aimpl-eval-2681-round-1) |
| Route          | `straightforward` / `IMPL-EVAL`, round 1. Codex is one of the alternatives in the owner authorization in `worklog.md`. Requested and observed runtime identities agree. Fallback and paid OpenCode route are inapplicable.                                          |
| Runtime        | Deno 2.9.8, Linux x86_64                                                                                                                                                                                                                                            |

## Process Verification

| Check                                           | Result | Evidence                                                                                                                                                                                                                                                                                                                      |
| ----------------------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Plan-Gate decision preceded implementation      | PASS   | `c367bd74e` records `PLAN-EVAL: N/A` in `worklog.md` for a bounded test repair with independent slices and a fixed issue contract. `workflow/run-loop.md` §4 allows this.                                                                                                                                                     |
| Design section exists in worklog                | PASS   | `## Design` appears in `c367bd74e`, with existing ports, derived drain budget, test fixture placement, slice gates, and contributor path.                                                                                                                                                                                     |
| Commit slices match Design                      | PASS   | Bootstrap `c367bd74e`, workers `7da71bb3a`, queue `14e284b96`. The latter two include the planned `worklog.md` and `context-pack.md` changes and have matching PR comments. [Commit trail](https://github.com/rickylabs/netscript/pull/2718/commits)                                                                          |
| Each slice has a passing named gate             | PASS   | S0 records draft creation. S1 and S2 PR comments report 50/50 sanitized runs each plus the planned wrapper and fitness results. The independent reruns are below. The targeted delay failure is a separate runtime finding.                                                                                                   |
| Tier-A review before slice sign-off             | FAIL   | `supervisor.md` assigns the generator and supervisor roles to the same Neon session. The worklog and slice comments show automated evidence, scope, and reconciliation. They contain no separate substantive supervisor review before either sign-off commit, as required by `workflow/run-loop.md` §5 and the harness skill. |
| Separate-session and different-family IMPL-EVAL | PASS   | Generator and evaluator session links and runtime identities above. `supervisor.md`, `worklog.md`, and `drift.md` record the owner route override.                                                                                                                                                                            |
| Agent brief skill selection                     | FAIL   | The dispatched evaluator prompt contains `## SKILL` with the four requested skills. The initial MCP launch brief in the generator session names the harness but omits the `## SKILL` section required by evaluator protocol rule 13. Advisory A3.                                                                             |
| No speculative seams                            | PASS   | All new code runs from existing `Deno.test` cases. The clock is locally instantiated at both worker setup sites, and `withTempKvPath` wraps all three Deno KV modes.                                                                                                                                                          |
| Constants used for finite vocabularies          | PASS   | Existing `as const` case tables and status assertions are preserved. New drain constants feed `resolveWorkerDrainBudget`, and its result drives the shutdown cases.                                                                                                                                                           |
| Product behavior and surface                    | PASS   | Full baseline-to-head diff has two `_test.ts` files and six scoped run records. No production, export, manifest, CI, or lock change.                                                                                                                                                                                          |
| Merge close-gate                                | FAIL   | Both issue acceptance boxes and two PR DoD boxes remain open. The hosted close-gate logged exit 1 for those four boxes. Five full hosted runs are supervisor-owned and outside the local evaluation evidence. [Close-gate job](https://github.com/rickylabs/netscript/actions/runs/46227880457/job/141236912782)              |

## Static Gates

| Gate             | Command or check                                                                                             | Result | Evidence                                                                                                       | Notes                                                                                                                                         |
| ---------------- | ------------------------------------------------------------------------------------------------------------ | ------ | -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Narrow typecheck | `run-deno-test.ts` with native check enabled                                                                 | PASS   | Isolated test runs reached the named cases and exited 0.                                                       | `--unstable-kv` enabled.                                                                                                                      |
| Slice typecheck  | `deno run --allow-read --allow-run .llm/tools/run-deno-check.ts --root <root> --ext ts,tsx`                  | PASS   | Workers 165 files, 2 batches. Queue 88 files, 1 batch. Zero failed batches or diagnostics.                     | Wrapper uses `deno check --unstable-kv`.                                                                                                      |
| Format           | Same invocation with `run-deno-fmt.ts`                                                                       | PASS   | 165/165 workers files and 88/88 queue files processed. Zero findings, dropped files, or refusals.              | Check mode.                                                                                                                                   |
| Lint             | Same invocation with `run-deno-lint.ts`                                                                      | PASS   | 165/165 workers files and 88/88 queue files processed. Zero findings, dropped files, or refusals.              | Exit 0 for both roots.                                                                                                                        |
| Code quality     | `deno task quality:scan`                                                                                     | PASS   | Exit 0, repository coverage `ok: true`, `findings: []`, seven existing allowances and zero allowance failures. | Added-line search also found zero `any`, `deno-lint-ignore`, unsafe casts, or `quality-allow`.                                                |
| Doc lint         | Publish file list and export diff                                                                            | N/A    | Neither test ships. Package docs, JSDoc and export targets are outside the diff.                               | JSR audit evidence below.                                                                                                                     |
| Publish dry-run  | `deno run --allow-read --allow-run --allow-env .llm/tools/fitness/audit-jsr-package.ts --root <root> --text` | PASS   | Both audit runs exited 0 and reported `dry-run: OK`.                                                           | Existing cardinality warnings. Each `slowTypeWarnings=1` report quotes the Deno progress line `Checking for slow types in the public API...`. |
| Link/path check  | `git diff --check 80c45587c8431a54af0e792d9d9c8857f1883754...HEAD` and live PR/comments                      | PASS   | Exit 0, affected paths resolve, and remote branch and PR head match.                                           | The context pack's S2 step needs a status refresh.                                                                                            |

## Fitness Gates

`deno task arch:check` exited 0. Every reported root had `FAIL=0`. The table records the scope of
that result and the manual checks for test-only changes.

| Gate | Function                          | Result | Evidence                                                                                                                                                             | Violations                                    |
| ---- | --------------------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| F-1  | File-size lint                    | PASS   | Modified suites are 334 and 172 lines, below the F-1 warning threshold of 500.                                                                                       | None introduced.                              |
| F-2  | Helper-reinvention scan           | PASS   | `withTempKvPath` brackets resource acquisition, reuse across restarts, and disposal. `ManualDrainClock` implements the clock seam and provides a scheduling barrier. | None.                                         |
| F-3  | Layering check                    | PASS   | Test imports existing core and queue subpaths. No production import changes.                                                                                         | None introduced.                              |
| F-4  | Inheritance audit                 | PASS   | The test clock implements the existing interface. No new inheritance.                                                                                                | None.                                         |
| F-5  | Public surface audit              | PASS   | Baseline diff has zero public files or export-map changes.                                                                                                           | None introduced.                              |
| F-6  | JSR publishability gate           | PASS   | Both package dry-runs exited 0. Both publish filters exclude the modified fixtures.                                                                                  | None introduced.                              |
| F-7  | Doc-score gate                    | PASS   | JSR audit reports both READMEs and descriptions. Production docs and symbols are outside the diff.                                                                   | None introduced.                              |
| F-8  | Workspace `lib` override check    | PASS   | `arch:check` exit 0. Compiler config outside diff.                                                                                                                   | None introduced.                              |
| F-9  | Permission declaration check      | PASS   | Filesystem effects are in the queue test fixture and run with `--allow-all --unstable-kv`. Product permissions are outside the diff.                                 | None introduced.                              |
| F-10 | Test-shape audit                  | PASS   | Existing Deno test registration and enabled cases are preserved. Worker settlement and DLQ assertions were strengthened.                                             | Runtime determinism failure documented below. |
| F-11 | Forbidden-folder lint             | PASS   | `arch:check` exit 0. No new package or plugin directories.                                                                                                           | None introduced.                              |
| F-12 | Naming-convention lint            | PASS   | Existing file names and fixture types follow suite naming.                                                                                                           | None.                                         |
| F-13 | Saga and runtime invariants       | N/A    | Runtime declarations and product code are outside the diff. Targeted drain and handback behavior was exercised below.                                                | —                                             |
| F-14 | Console-log lint                  | PASS   | No new console output in the PR's test or product code.                                                                                                              | None.                                         |
| F-15 | Re-export-of-upstream lint        | PASS   | No new exports.                                                                                                                                                      | None.                                         |
| F-16 | Folder-cardinality lint           | PASS   | No roots or file counts added by these test changes. Existing workers/queue warnings appear in the audit.                                                            | No delta.                                     |
| F-17 | Abstract-derived co-location lint | PASS   | No abstract or derived classes added.                                                                                                                                | None.                                         |
| F-18 | Sub-barrel lint                   | PASS   | No new or modified barrel.                                                                                                                                           | None.                                         |
| F-19 | Scoped source gate runners        | PASS   | All six scoped check/lint/fmt wrapper invocations exited 0 with no coverage gaps.                                                                                    | None.                                         |

## Runtime Gates

The repeated runs used
`deno run --allow-read --allow-write --allow-run
.llm/tools/run-deno-test.ts -- --allow-all --unstable-kv --sanitize-ops --sanitize-resources <file>`.

| Gate                         | Validation                                                                                                                                          | Result  | Evidence                                                                                                                                                                                                                                                                                                                                |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workers repeated isolated    | `plugins/workers/worker/worker-abort-lifecycle_test.ts`                                                                                             | PASS    | 50/50 exit 0, each 7 passed, 0 failed, 0 ignored. No sanitizer failures.                                                                                                                                                                                                                                                                |
| Queue repeated isolated      | `packages/queue/tests/shutdown-requeue_test.ts`                                                                                                     | PASS    | 50/50 exit 0, each 9 passed, 0 failed, 12 ignored. No sanitizer failures.                                                                                                                                                                                                                                                               |
| Concurrent load              | 12 paired wrapper runs with `--parallel --no-check`, four processes at once pinned to one logical CPU with `taskset -c 0`. Both sanitizers enabled. | PASS    | All 12 exited 0. Each reported 16 passed, 0 failed, 12 ignored.                                                                                                                                                                                                                                                                         |
| Worker drain under delay     | In-memory `deno eval` probe pausing 300 ms immediately after the first `Worker.stop()` on each instance.                                            | PASS    | Timeout, shutdown, and reentrant blocked-progress shutdown cases all passed despite a pause longer than the 200 ms drain budget. Positive evidence for `ManualDrainClock`.                                                                                                                                                              |
| Worker job abort under delay | Same exact test file, with `InProcessJobRunner.dispatch()` returning its pending promise and then pausing before the start microtask.               | FAIL    | 150 ms for `lifecycle-timeout` and 550 ms for `progress-drain-timeout`. Each expired before handler entry and failed `Lifecycle did not settle.` The probe exited 1. Reproduction below.                                                                                                                                                |
| KV restart under delay       | Exact three local Deno KV tests, with 100 ms after each real adapter stop and enqueue delay instrumentation.                                        | PASS    | Shutdown mode performed 8 stops and enqueued eight times at 0 ms and once at 25 ms. Explicit and thrown modes performed 3 stops each and each enqueued three times at 0 ms. Zero 5,000 ms enqueues. Caller-owned `:memory:` control observed a 5,000 ms enqueue after route removal.                                                    |
| Adjacent drain and KV tests  | Sanitized wrapper over `worker-drain-budget_test.ts`, `deno-kv-lifecycle_test.ts`, and `deno-kv-sibling-pause_test.ts`.                             | FAIL    | Both runs exited 1 with 17 passed and 1 failed. The unchanged sibling-pause backlog case timed out while waiting for 100 messages after resume (`deno-kv-sibling-pause_test.ts:369`). A filtered native run with both sanitizers reproduced it. A diff against baseline was empty for the adjacent tests and adapter code. Advisory A2. |
| Full hosted CI               | Five exact-head hosted runs before `status:ready-merge`                                                                                             | NOT_RUN | Tracked separately by the supervisor. The close-gate was red during evaluation.                                                                                                                                                                                                                                                         |
| Release/scaffold gate class  | Scope review                                                                                                                                        | N/A     | Test-only leaf. No release cut or scaffold/publication-shape changes.                                                                                                                                                                                                                                                                   |

## Consumer Gates

| Consumer                            | Validation                                              | Result  | Evidence                                                                                                                        |
| ----------------------------------- | ------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Public package and plugin consumers | Production and export diff, JSR dry-runs                | N/A     | No public consumer wiring or manifest changes.                                                                                  |
| Deno KV handback                    | Existing adapter through actual temp file-backed SQLite | PASS    | Same message ID, headers, delivery counts, and final ack assertions in all three modes. Queue connection closes between rounds. |
| Optional backends                   | Redis, Garnet, Postgres, AMQP                           | NOT_RUN | Their 12 cases were ignored by their existing environment gates. Their assertions and adapter path are identical to baseline.   |

## Anti-Pattern Check

| AP          | Status | Evidence                                                                                                                | Notes                                                                                          |
| ----------- | ------ | ----------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| AP-1        | CLEAR  | Modified files are 334 and 172 lines with coherent lifecycle scopes.                                                    | F-1 threshold is 500.                                                                          |
| AP-2        | CLEAR  | Temp lifecycle and deterministic clock add behavior to the platform calls.                                              | Test-local only.                                                                               |
| AP-3–AP-8   | N/A    | No new product interfaces, inheritance, factory, or container.                                                          | —                                                                                              |
| AP-9        | CLEAR  | New fixtures each own one behavior.                                                                                     | No new mode flags.                                                                             |
| AP-10       | CLEAR  | Worker assertions now propagate stop failures instead of accepting the drain `TimeoutError` in `settleStop`.            | —                                                                                              |
| AP-11       | CLEAR  | Explicit per-test `MemoryDeadLetterStore` prevents lazy shared KV use on job timeout.                                   | Both setups assert terminal DLQ depth.                                                         |
| AP-12       | CLEAR  | Manual drain timing is port-driven.                                                                                     | The untouched runner's short job deadlines still make the test setup nondeterministic. See C1. |
| AP-13–AP-24 | N/A    | No production logging, re-exports, config, permissions, naming, folders, snapshots, registries, or composition changes. | —                                                                                              |
| AP-25       | CLEAR  | Temp SQLite effects occur inside an explicit test fixture with `finally` cleanup.                                       | No new module-load or product effects.                                                         |

## Arch-Debt Delta

| Metric                | Count | Evidence                                                                                                      |
| --------------------- | ----- | ------------------------------------------------------------------------------------------------------------- |
| New entries           | 0     | Baseline-to-head diff of `.llm/harness/debt/arch-debt.md` is empty.                                           |
| Resolved entries      | 0     | Existing workers and queue entries were reviewed and left in place.                                           |
| Deepened violations   | 0     | No package file counts, imports, or surfaces change.                                                          |
| Unrecorded violations | 0     | Scoped manual review, quality scan, and doctrine gate. C1 concerns the unchanged runner's timing in the test. |

## Findings

| Severity | Finding                                                                 | Evidence                                                                                                                                                                                                                                                                                                                                 | Required action                                                                                                                                                                                                                    |
| -------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| High     | **C1. Worker timeout test can still fail solely from scheduler delay.** | `worker-abort-lifecycle_test.ts:109,146,242,278` uses 100/500 ms real job deadlines and waits for a handler-owned `ready` promise. `in-process-job-runner.ts:64,79,111` computes the real deadline before scheduling execution and throws before invoking the handler if it elapsed. Two exact-head delay probes reproduced the failure. | Drive the job deadline and abort grace with test-controlled time after observing handler readiness and, for the progress case, sink entry. Keep the memory DLQ and manual drain clock. Rerun the delayed case and both sanitizers. |
| Medium   | **C2. Required Tier-A sign-off evidence is missing.**                   | `supervisor.md` combines both roles. The available S1/S2 worklog and PR comments document the implementation and gates without a pre-sign-off review by a separate supervisor.                                                                                                                                                           | Supply the sign-off review record if present and capture the required review for the repair slice.                                                                                                                                 |
| Low      | **A1. Context pack is partly stale.**                                   | `context-pack.md` still lists committing and pushing S2 under Next Steps after `14e284b96` and the S2 comment landed.                                                                                                                                                                                                                    | Refresh S2's hash, push, and phase status during reconciliation.                                                                                                                                                                   |
| Advisory | **A2. Existing Deno KV sibling-pause backlog case timed out locally.**  | All three diagnostic runs failed at the resume delivery deadline in the unchanged fixture. The test and adapter implementation match baseline.                                                                                                                                                                                           | Track separately from the shutdown handback repair.                                                                                                                                                                                |
| Low      | **A3. The generator launch brief omitted the skill chapter.**           | The initial agent-authored MCP launch message in the generator session starts with `use harness` and omits `## SKILL`. The evaluator brief includes it.                                                                                                                                                                                  | Include the skill chapter in future implementation and repair briefs.                                                                                                                                                              |

## Lessons for Promotion

| Lesson                                          | Pattern                                                                                                                                                        | Applies to              | Confidence |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- | ---------- |
| Control the clocks that determine test ordering | Hold the runner deadline until the handler and any prerequisite progress sink are observable. Advance the drain clock separately at the work boundary.         | Worker/runtime fixtures | High       |
| Match adapter ownership to the restart contract | Use a dedicated file-backed listener for full adapter restart behavior. Use a caller-owned handle when explicitly testing continued listener life and parking. | Integration fixtures    | High       |

## Verdict

| Field     | Value                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Verdict   | **FAIL_FIX**                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Rationale | The work scope and both diagnosed fixes are sound. The drain delay and KV restart probes pass. The worker suite still fails under a simulated 150 ms scheduler pause in the exact timeout case in #2681, and the progress timeout case has the same issue with 550 ms. The harness record also lacks evidence of pre-sign-off Tier-A review. Test-only repair and review are in scope. Hosted CI and close-gate readiness remain separate merge requirements. |

## Reproducing C1

From the evaluated checkout, run the following source with
`deno eval --unstable-kv
--frozen-lockfile '<source>'`. This registers the unchanged test callbacks
in the diagnostic process and inserts a stall in the scheduling gap. The sanitizer results above
come from the native test runner. The diagnostic returns 1 if it observes the test failures.

```ts
import { InProcessJobRunner } from './packages/plugin-workers-core/src/runtime/in-process-job-runner.ts';

const cases = new Map();
Deno.test = (name, fn) => {
  if (typeof name === 'string') cases.set(name, fn);
};
await import('./plugins/workers/worker/worker-abort-lifecycle_test.ts');

const dispatch = InProcessJobRunner.prototype.dispatch;
const counter = new Int32Array(new SharedArrayBuffer(4));

for (
  const [id, ms, name] of [
    [
      'lifecycle-timeout',
      150,
      'Worker queue-to-Deno handler aborts on timeout and records the terminal cause',
    ],
    [
      'progress-drain-timeout',
      550,
      'Worker cancellation during unawaited progress drain retains timeout ownership',
    ],
  ] as const
) {
  let matched = 0;
  InProcessJobRunner.prototype.dispatch = function (job, input) {
    const pending = dispatch.call(this, job, input);
    if (job.id === id) {
      matched++;
      Atomics.wait(counter, 0, 0, ms);
    }
    return pending;
  };
  try {
    await cases.get(name)();
    console.log(`${id}: PASS after ${ms} ms dispatch pause (${matched} matched)`);
  } catch (error) {
    console.error(`${id}: FAIL after ${ms} ms dispatch pause (${matched} matched)`, error);
    if (!matched || !(error instanceof Error) || error.message !== 'Lifecycle did not settle.') {
      throw error;
    }
    Deno.exitCode = 1;
  }
}
```
