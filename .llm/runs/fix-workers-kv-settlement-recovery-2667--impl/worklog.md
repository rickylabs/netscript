# Worklog: #2667 post-effect KV settlement recovery (PR #2725)

## Run Metadata

| Field          | Value                                                                         |
| -------------- | ----------------------------------------------------------------------------- |
| Run ID         | `fix-workers-kv-settlement-recovery-2667--impl`                               |
| Branch         | `fix/2667-workers-kv-settlement-recovery` (PR #2725)                          |
| Archetype      | ARCHETYPE-5 plugin (`plugins/workers`) + `packages/plugin-workers-core` store |
| Scope overlays | none                                                                          |
| Owner design   | Option 1 with 1i (issue #2667), unchanged                                     |

## Round 5 (implementation), base head `1af461125`

| Role        | Identity                                                                             |
| ----------- | ------------------------------------------------------------------------------------ |
| Implementer | `claudeAgent/claude-opus-5-5` at `xhigh` (T3 child session, local worktree)          |
| Coordinator | Claude Opus 5.5, main lane (separate session)                                        |
| Evaluator   | planned `codex/gpt-6.2-sol` at `xhigh` (cross-family, separate session; not run here) |

Scope: the three Round-4 IMPL-EVAL P1 findings on head `1af461125`. All three share one root cause,
the same one as the Round-3 P1: settlement proof was scoped to the caller idempotency key. The
invariants, the mechanism and the full ordering table are in [`design.md`](./design.md).

### Design checkpoint

- Settlement proof is now **receipt-scoped**. A durable settled-receipt record
  `[prefix, 'settled-receipt', callerKey, messageId]` is written atomically with every
  recovery-path pending-guard clear. `claim()` and `inspect()` check it first (and the claim CAS
  fences it). In-process trackers carry receipt identity, and their shortcuts fire only for the
  same receipt.
- Two deviations from the coordinator's suggested mechanism, both recorded in `design.md`:
  - the record is **not consumed** on use, because consuming before the native ack would reopen
    replay on crash; it expires by TTL;
  - the record is written on **every** recovery-path clear, not only on foreign clears. That also
    covers concurrent-duplicate and handback copies, and it stays off the hot path.
- Retention: `receiptTtlMs` option, or env `NETSCRIPT_WORKERS_IDEMPOTENCY_RECEIPT_TTL_MS`.
  Default 7 days; floor `max(appliedTtlMs, activeTtlMs)`.
- File-size discipline (F-1):
  - the latch-retry machinery moved from `settlement-recovery.ts` (497 lines at base) to the new
    `settlement-latch-retry.ts`;
  - the store's quarantine write moved to the new `kv-worker-idempotency-quarantine.ts`;
  - no touched file exceeds 500 lines. The over-cap queue adapters are untouched this round.

### Audit (step 3)

Every place that clears a pending guard, drops a latch, or answers `alreadyApplied`/`completed` from
caller-key state:

| Site                                                     | Before                                        | After                                                                      |
| -------------------------------------------------------- | --------------------------------------------- | -------------------------------------------------------------------------- |
| pre-claim `pendingCompletions` shortcut                  | fired for any receipt (Round-4 F1)            | same receipt only; owner `messageId` stored on the entry                   |
| pre-claim latch shortcut                                 | answered N from M's retry (audit find)        | N helps settle M, then claims or stays retained; never answered from M     |
| latch `inFlight` wait → `quarantined`                    | any receipt                                   | same receipt only; others re-evaluate                                      |
| `settlingEffects` wait                                   | fell through to claim (TTL-0 duplicate replay) | same receipt answered by the in-flight outcome; others re-evaluate        |
| repair terminal / running clears                         | no receipt proof (Round-4 F2)                 | atomic clear + settled-receipt record for the guard owner                 |
| latch retry and late-applied clears (pump or N)          | no receipt proof (Round-4 F3)                 | atomic clear + settled-receipt record                                      |
| running-row repair, owner ID absent vs queue receipt     | queue receipt acked without running           | provably distinct receipt runs its own effect                              |
| `clearLatch` by key                                      | could drop another claim's latch              | token-guarded                                                              |
| `pendingCompletions.delete` by key                       | could drop another execution's entry          | execution-ID-guarded                                                       |
| normal-path clear (first attempt, receipt in hand)       | unchanged                                     | unchanged (no record; TTL-0 ack window documented)                        |
| Case (b) quarantine vs distinct receipt                  | caller-key fence                              | unchanged; owner question raised (see design.md)                           |

### RED (on `1af461125`, new file `plugins/workers/tests/settlement-receipt-scope_test.ts`)

Command:
`deno test --allow-all --unstable-kv --sanitize-ops --sanitize-resources --trace-leaks plugins/workers/tests/settlement-receipt-scope_test.ts`

The first run reproduced F1, F2 (TTL 0, live-then-expired), F3 and the latch audit case. The
`ttl-expired` variant passed only because msg-2's own fresh marker covered msg-1. The test was
tightened to let every marker expire, then re-run against base:

```text
Round-4 F1: repeated same-process delivery of a distinct receipt ... FAILED   (job #1: acked, expected handback)
Round-4 F2: ... (ttl-0) ... FAILED                                            (calls [msg-1, msg-2, msg-1])
Round-4 F2: ... (ttl-expired) ... FAILED                                      (calls [msg-1, msg-2, msg-1])
Round-4 F2: ... (ttl-live-then-expired) ... FAILED                            (calls [msg-1, msg-1])
Round-4 F3: Case (b) background pump settlement ... FAILED                    (calls [msg-1, msg-1, msg-1])
Round-5 audit: distinct receipt meets another receipt's in-process latch ... FAILED (msg-2 never ran)
Round-5 audit: concurrent duplicate of the same receipt ... FAILED            (calls [msg-1, msg-1])
FAILED | 0 passed | 7 failed
```

A final full-file RED run against the base sources (all 8 tests, including the direct-dispatch
audit case) is recorded under "RED re-check" below.

### GREEN and validation (head before push)

| Command                                                                                                                                                                                                                                                          | Exit / result                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `deno test ... --sanitize-ops --sanitize-resources --trace-leaks plugins/workers/tests/settlement-receipt-scope_test.ts`                                                                                                                                          | 0 · 8 passed                                                              |
| `deno test ... packages/plugin-workers-core/src/stores/kv-worker-idempotency-receipt_test.ts`                                                                                                                                                                     | 0 · 5 passed                                                              |
| Sanitized related set (14 files: receipt-scope, regressions, round3, post-success, kv-settlement-recovery, settlement-persistence, case-ab, store, store concurrency, execution-retention, worker-settlement-metrics, type-refs, queue receipt-retention, queue nack-ambiguity) | 0 · 59 passed, 0 failed, 1 ignored (pre-existing real-Redis test)         |
| Case (b) polling test `kv-settlement-case-ab-recovery_test.ts` × 5 (sanitized)                                                                                                                                                                                    | 0 × 5 · 3 passed each                                                     |
| `run-deno-check.ts --root packages/queue --root packages/plugin-workers-core --root packages/telemetry --root plugins/workers --ext ts,tsx` (passes `--unstable-kv`)                                                                                             | 0 · 523 files, 0 findings                                                 |
| `run-deno-lint.ts` (same roots, `--ext ts,tsx`)                                                                                                                                                                                                                  | 0 · 523 files, 0 findings                                                 |
| `run-deno-fmt.ts` (same roots, `--ext ts,tsx --ignore-line-endings`)                                                                                                                                                                                             | 0 · 523 files, 0 findings                                                 |
| `deno task quality:gate` (quality:scan + arch:check)                                                                                                                                                                                                             | 0 · no F-1/F-10/F-16 warning on any touched file                          |
| `deno publish --dry-run --allow-dirty` in `packages/plugin-workers-core`, `plugins/workers`                                                                                                                                                                      | 0, 0 · no slow types (pre-existing dynamic-import warnings only)          |
| `git diff origin/main...HEAD -- deno.lock`                                                                                                                                                                                                                       | empty                                                                     |

Carrier regeneration and docs checks follow the source commit, because the corpus generator reads
committed sources. They are recorded below.

### RED re-check (all 8 tests, base sources restored over head `539844477`)

`git checkout 1af461125 -- <the 7 changed source files>`, run, `git checkout HEAD -- <same>`:
`FAILED | 0 passed | 8 failed`. That covers F1, F2 ×3, F3, the latch audit, the concurrent-duplicate
audit and the direct-dispatch audit. The working tree was clean afterwards.

### Carriers and docs (after source commit `539844477`)

| Command                            | Exit                                                                   |
| ---------------------------------- | ---------------------------------------------------------------------- |
| `deno task gen:mcp-export-corpus`  | 0 · `export-surface-corpus.generated.ts` refreshed (2 lines)           |
| `deno task check:mcp-export-corpus`| 0                                                                      |
| `deno task check:publish-assets`   | 0                                                                      |
| `deno task check:agent-docs-prose` | 0                                                                      |
| `deno task check:assets-barrel`    | 0 (no diff beyond the corpus)                                          |
| `deno task docs:exports-drift`     | 0                                                                      |
| `deno task docs:accuracy`          | 0                                                                      |

### Drift: a parallel lane pushed a competing Round-5 fix to the PR branch

`git fetch` at 14:14 CET showed the PR branch at `28e3de126`, not the base `1af461125`:

- `01a9a3dec fix(workers): keep receipt-level settlement proof across Round-4 replay paths`
- `28e3de126 chore(mcp): refresh export-surface corpus`

Both were authored 14:04–14:06 CET by the same git identity, co-authored by Claude Opus 5.5. That
lane chose a different mechanism. On every `markApplied` it writes a no-TTL per-receipt proof
(`[prefix, 'receipt', key, messageId]`), and the owner receipt consumes that proof on its
normal-path clear or on its recovery skip.

Cross-check (sanitized; checkouts restored afterwards):

| Suite                                                                 | On their head `28e3de126` | On this head `539844477` |
| --------------------------------------------------------------------- | ------------------------- | ------------------------ |
| `settlement-receipt-scope_test.ts` (this lane, 8 tests)               | 4 passed, **4 failed**    | 8 passed                 |
| `settlement-recovery-round4_test.ts` (their lane, 4 tests)            | 4 passed                  | 4 passed                 |

Their failures:

1. **F3, second redelivery after the pump settles.** The first redelivery consumes the proof, so a
   second copy of the original receipt (lost ack, or a duplicate copy) replays.
2. **Latch audit, second redelivery.** Same consume-on-use window.
3. **Concurrent duplicate of the same receipt at TTL 0.** The duplicate replays.
4. **Direct dispatch, then a queue receipt.** The queue receipt is acked without running.

A fast-forward push is impossible without integrating `01a9a3dec`. Superseding another lane's pushed
design is the coordinator's decision, so this lane did not push, merge, or comment on the PR. The
head stays local in this worktree pending that decision.

## Adoption by the #2725 owner lane (2026-11-29)

The PR-owner lane (RFC 0011 implementation thread, Claude Opus 5.5) adopted this branch rather than
continue its own Round-6 redesign.

- **Pre-adoption check.** The Round-5 evaluator's independent probe suite (`independent_test.ts`,
  written against `28e3de126`) was run on `1f5e46a38`. Record-kind and flag names were ported
  (`receipt` → `settled-receipt`, `receiptApplied` → `receiptSettled`), and record-count assertions
  that encoded the superseded design were removed. Leftover-proof assertions became a bounded-TTL
  check. Result: **32/32 passed** for jobs and tasks under
  `--sanitize-ops --sanitize-resources --trace-leaks`, including the native-listener ack-loss probes
  (TTL 0, 30 ms, 60 s), the sequential partial-write probe, and both Case (b) pump probes. The same
  suite failed 12 assertions on `28e3de126`.
- **Merge.** `44b18abb0` on `fix/2667-workers-kv-settlement-recovery`. Its tree is `1f5e46a38` plus
  `plugins/workers/tests/settlement-recovery-round4_test.ts` from `28e3de126`. Both heads are
  parents, so the PR branch fast-forwarded with no force-push. `settlement-delivery.ts` was dropped
  with the superseded design.
- **Validation at `44b18abb0`.**
  - Sanitized settlement suites: 58 passed, 0 failed, 1 ignored (needs a Redis broker).
  - Full `plugins/workers` and `packages/plugin-workers-core` tests: 384 passed, 0 failed,
    22 ignored.
  - Carrier gates, `quality:gate` and four publish dry-runs exited 0.
  - `git diff --check` was clean and `deno.lock` was unchanged.
- **Round 6.** IMPL-EVAL was dispatched to Codex `gpt-6.2-sol` at `xhigh`. That evaluator is
  cross-family to both builders (Gemini and Claude).

### Owner decision: quarantine scope (recorded verbatim)

Relayed from the 0.0.10 release lane, which asked the owner directly.

> **Owner decision (Eric, 2026-11-29, chosen option verbatim):** "Keep per-key, document it, follow up"

- Durable quarantine stays scoped to the caller key for 0.0.10. A later distinct receipt that reuses
  a quarantined key keeps today's `quarantined_skip` behaviour until an operator clears the
  quarantine. No code change.
- The behaviour is documented in this PR, in
  `docs/site/reference/plugin-workers-core/index.md#settlement-after-a-successful-handler`, with a
  pointer from `docs/site/background-processing/workers.md`. That covers the per-key scope and the
  `appliedTtlMs: 0` consequence.
- Follow-up: #2727, "fix(workers): park deliveries blocked by a quarantined idempotency key instead
  of acknowledging them". Milestone Durable Background Work, `priority:p2`. Referenced from the PR
  without a closing keyword.
- For IMPL-EVAL, this is an accepted owner decision. The per-key quarantine skip is not graded as a
  "no silent loss" regression.

### Round 6 IMPL-EVAL interrupted: no verdict

The first Round-6 session (Codex `gpt-6.2-sol`, `xhigh`, on `44b18abb0`) was stopped by the
provider's cybersecurity content filter before it posted a verdict. Its last message named two gaps
it planned to test:

1. **A retained native receipt outliving its settled-receipt record.**
   - This is the documented bound of the design, not a defect. The record lives for the effective
     `receiptTtlMs`: default seven days, and never shorter than the applied or active TTL.
   - A retained receipt that returns after that window is treated as a new delivery.
   - The bound is stated in the public reference, in
     `docs/site/reference/plugin-workers-core/index.md#settlement-after-a-successful-handler`.
   - It is configurable with `NETSCRIPT_WORKERS_IDEMPOTENCY_RECEIPT_TTL_MS`.
2. **A sequential claim missing the record while a recovery clear deletes the guard.**
   - Confirmed and fixed in `e72d93b92`.
   - The cause: `inspect()`, the no-CAS sequential claim, and the atomic claim's read-only
     fallback all read the settled-receipt record in parallel with the pending guard. Recovery
     clears write the record before deleting the guard. So the receipt read could resolve before
     the write while the guard read resolved after the delete.
   - The fix is one `#readSettledState` helper that reads the key-level markers first and the
     record second. The in-loop atomic claim keeps its parallel reads because its CAS asserts the
     receipt key is absent.
   - Regression: `kv-worker-idempotency-receipt_test.ts`, with a non-atomic store whose guard read
     is held at a gate. It fails without the fix and passes with it.

A fresh Round-6 session will be dispatched on the new head, with neutral wording in the brief.

### Round 6 rerun interrupted, and the owner chose the next evaluator route

The second Round-6 session also ended on the provider's cybersecurity content filter. It used Codex
`gpt-6.2-sol` at `xhigh`, a neutrally worded brief, and head `afb802969`, and it produced no verdict.
By then it had passed the scoped type, lint and format checks and all four publish dry-runs. Its
last message said it was starting two sequential-store cases:

- a failed applied-marker write;
- a delayed guard delete that overlaps a second receipt.

Both concern only stores without `atomic()`. All three first-party KV adapters (Deno KV, Redis,
Memory) implement `atomic()`, so the worker never takes that fallback path by default. On it, even
the claim is best effort (`has`, then `set`).

The owner was asked which provider should run the fresh Round-6 review. The options were Sol via
OpenRouter, Sol via Copilot, Neon via OpenRouter, or a narrower Codex retry. Answer, verbatim:

> "Try Astra 6.2 in a separate thread"

Round 6 is therefore dispatched to Codex `gpt-6.2-astra` at `xhigh` as a separate delegated review
thread. That reviewer is OpenAI, so it stays cross-family to both builders (Gemini and Claude).

## Round 6 IMPL-EVAL result and fixes

Round 6 (Codex `gpt-6.2-astra`, `xhigh`, on `f5e2f9502`) returned **CHANGES_REQUESTED**. Verdict:
https://github.com/rickylabs/netscript/pull/2725#issuecomment-7257209977. All four checked-in
suites and the ported Round-5 suite passed. The independent probes failed 17 times across six
findings. Fixes are in `2a3118c2a`.

| # | Severity | Finding | Fix |
| - | -------- | ------- | --- |
| 1 | P1 | A stale latch quarantined a receipt that a peer had already settled. The completed row became `quarantined` and distinct N was skipped. | `writeQuarantine` reads and fences the quarantined message's settled-receipt record. The latch then finishes through late discovery. |
| 2 | P1 | A higher-count claim already waiting at its CAS took over a live claim after the latch was set, so the provider ran twice. | In-process admission is reserved from the pre-claim check until the lease's `ended`. Same-receipt redeliveries wait for and are answered from that outcome. |
| 3 | P2 | A fractional `receiptTtlMs` on Redis let the guard delete run while the receipt write failed. Options and environment handled negative values differently. | All store TTLs are rounded up to whole milliseconds before any mutation. Negative or non-finite values throw from both sources. |
| 4 | P2 | Custom non-CAS store: a failed applied-marker write was verified as success through the pending guard. | `atomic()` is now required; see the owner decision below. |
| 5 | P2 | Custom non-CAS store: a delayed old delete erased a newer receipt's guard. | Same as #4. |
| 6 | P2 | Undelivered recovery kept sweeping after a peer listener settled the retained receipts. | Tracked receipts age out after `RETAINED_RECEIPT_HORIZON_MS` unless they are retained again. |

### Owner decision: stores without compare-and-swap (recorded verbatim)

The owner was asked how `KvWorkerIdempotencyStore` should treat KV stores without `atomic()`,
given that F4 and F5 exist only on that path and F5 cannot be closed without compare-and-swap.
Answer:

> "Require atomic() (Recommended)"

`WorkerIdempotencyKvStore.atomic` is now required. The constructor throws `TypeError` ("missing
atomic()") when it is absent, and every sequential fallback is removed. This is a type-level change
for custom stores in `@netscript/plugin-workers-core`; first-party code is unaffected.

### Validation of the fixes

- New regressions fail on `f5e2f9502` and pass on `2a3118c2a`:
  - `plugins/workers/tests/settlement-recovery-round6_test.ts`: 6 cases, F1 with redelivery and
    pump resume plus F2, for jobs and tasks. All 6 fail on the old source.
  - `deno-kv-receipt-retention_test.ts`: the F6 horizon case. On the old controller, sweeps went
    from 1 to 4 after the horizon.
- New store cases in `kv-worker-idempotency-receipt_test.ts`: F3 whole-millisecond expiries and TTL
  validation, the `atomic()` requirement, and the `inspect()` read-order race.
- `plugin-workers-core` store tests: 18 passed. The carrier and docs gates exit 0 without
  regeneration.

## Round 7 IMPL-EVAL result and fixes

Round 7 (Codex `gpt-6.2-astra`, `xhigh`) ran on `47d5dae96`, after a steer from `cdedce4fd` for a
test-only fixture fix. Verdict: **CHANGES_REQUESTED**
(https://github.com/rickylabs/netscript/pull/2725#issuecomment-7257858555). All 70 checked-in
settlement tests passed with real Redis. The repository-wide check passed on 4,465 files. Independent
probes failed 12 assertions across four findings. The fixes are in `a29e5a5d1`.

| # | Severity | Finding | Fix |
| - | -------- | ------- | --- |
| 1 | P1 | Receipt A was admitted first and held the key's only admission slot. Receipt M claimed without an admission, and its count-2 redelivery took over M's latched claim, so the provider ran twice. | Admissions are tracked per key and receipt. Each admitted queue delivery guards its own redeliveries. |
| 2 | P2 | A stale latch adopted another receipt's pending guard ahead of its own settled proof. With only its own proof present, it rewrote its completed row's timestamp and duration. | The receipt check runs first. Markers count as proof only when they carry this claim's token. `receiptSettled` late discovery is terminal, with no row write and no guard clear. |
| 3 | P2 | A failed scan at the horizon, or a fallback written after the last empty scan, stranded the native receipt. | Receipts are retired only after a successful sweep that started at least one horizon after the last retention, measured on a monotonic clock. |
| 4 | P2 | `receiptTtlMs: 1e19`, or `appliedTtlMs: Infinity` raising the floor, let Redis delete the guard while the receipt write failed. | Every effective TTL is validated to a finite safe-integer range before any mutation. |

Regressions:
- `plugins/workers/tests/settlement-recovery-round7_test.ts`: F1, and F2 with and without a foreign
  guard, for jobs and tasks. All 4 fail on `47d5dae96`.
- `packages/queue/tests/deno-kv-undelivered-horizon_test.ts`: the horizon cases, moved out of the
  receipt-retention suite to keep it under the test-size cap. The failed-sweep case fails on the old
  controller.
- `kv-worker-idempotency-receipt_test.ts`: the TTL range case.

## Round 8 IMPL-EVAL result and fixes

Round 8 (Codex `gpt-6.2-astra`, `xhigh`, on `35e3055cf`) returned **CHANGES_REQUESTED**
(https://github.com/rickylabs/netscript/pull/2725#issuecomment-7258305677). All 77 checked-in
settlement tests passed. Independent probes failed 15 assertions across six findings.

| # | Severity | Finding | Fix |
| - | -------- | ------- | --- |
| 1 | P1 | A second unresolved claim on one store overwrote the first receipt's latch. The provider ran M, N, M. | Latches are keyed per claim token. |
| 2 | P1 | Two store instances over the same KV in one process had separate latches. A count-2 redelivery ran M twice. | The optional `recoveryScope` on the port is shared per KV handle and prefix, and the tracker is keyed by it. |
| 3 | P2 | A stale latch with a cached applied state rewrote a completed row's timing. | `settleRecoveredCompletion` reads the row first and leaves a terminal row unchanged. |
| 4 | P2 | A failed resume scan stranded an existing native fallback. | `retryScan` keeps sweeping until one scan succeeds. |
| 5 | P2 | An explicit `markApplied` TTL of `-1`, `-Infinity` or `NaN` deleted the active claim. | The TTL is validated before the zero-TTL branch. |
| 6 | P2 | A tokenless quarantine adopted another receipt's marker. | Without a token, a marker counts only when its message id matches. |

Each finding has a regression that fails on `35e3055cf`:
- `settlement-recovery-round8_test.ts`: F1, F2 and F3, for jobs and tasks (6 cases).
- `deno-kv-undelivered-horizon_test.ts`: F4.
- `kv-worker-idempotency-receipt_test.ts`: F5 and F6.

The design notes now mark these Round-8 changes. They also correct the active-claim-TTL residual,
which had said a foreign marker could serve as proof. The PR body no longer describes the removed
non-CAS fallback.

## Round 9 IMPL-EVAL result, owner decision, and fixes

Round 9 (Codex `gpt-6.2-astra`, `xhigh`, on `715bf71e0`) returned **CHANGES_REQUESTED**
(https://github.com/rickylabs/netscript/pull/2725#issuecomment-7258904572) with nine findings: one
P1, seven P2 and one P3. All 86 checked-in settlement tests passed. Four findings (F1, F2, F4, F8)
stem from the Round-8 shared recovery scope.

### Owner decision: review-loop cap (recorded verbatim)

The owner was asked how to proceed, given a loop that was not converging and 0.0.10 waiting on
this PR. Answer:

> "Fix most, final capped round (Recommended)"

- Fixed now: F1 (P1), F2, F3, F5 (read-failure case), F6, F7, F8 and F9.
- Filed as follow-ups:
  - #2728: keep latch recovery running when the pump-arming worker stops (F4).
  - #2729: fence recovery completion against a concurrent terminal transition (the F5 race).
- Round 10 is the final review. Only a new P0 or P1 finding blocks the merge; new P2 and P3
  findings become follow-up issues.

### Fixes (`75dc00d10`)

| # | Severity | Finding | Fix |
| - | -------- | ------- | --- |
| 1 | P1 | A helper acknowledged a receipt against its own execution store and its own applied TTL. | Latches carry `origin` (the creating worker's stores), and every retry uses it. A Case (a) repair that cannot see the row hands back. |
| 2 | P2 | `JSON.stringify` merged `-0` and `0` prefixes and threw on bigint prefixes. | The scope id encodes each key part by Deno KV identity. |
| 3 | P2 | A helper always retried the first latch even when it was blocked by another. | One bounded pass tries every foreign latch. |
| 4 | P2 | The pump stopped with the arming worker while a sibling stayed live. | Deferred to #2728. |
| 5 | P2 | Recovery rewrote a terminal row after a failed status read, or across a concurrent completion. | A read failure now defers. The race is deferred to #2729. |
| 6 | P2 | A tokenless quarantine deleted another receipt's active claim. | The active claim is released only when the message id matches. |
| 7 | P2 | A refused tokenless `markApplied` confirmed from another receipt's marker. | Readback requires the supplied execution id. |
| 8 | P2 | The latch gauge stayed stale for the owning worker. | Clearing a latch updates both the owner's and the clearer's gauge. |
| 9 | P3 | A late scan failure armed a timer for a departed queue. | `retryScan` ignores queues without a route. |

Regressions that fail on `715bf71e0`:
- `settlement-recovery-round9_test.ts`: 8 cases.
- `kv-worker-idempotency-receipt_test.ts`: F2, F6 and F7.
- `deno-kv-undelivered-horizon_test.ts`: F9. The op sanitizer flags the stray timer.

The F8 regression imports `npm:@opentelemetry/api@^1.9.1`, the range already pinned by the root
import map; `deno.lock` is unchanged.

## Round 10 IMPL-EVAL result, owner decision, and fixes

Round 10, the planned final round (Codex `gpt-6.2-astra`, `xhigh`, on `65119de12`), returned
**CHANGES_REQUESTED** with five blocking P1 findings
(https://github.com/rickylabs/netscript/pull/2725#issuecomment-7260002764). Three trace back to the
Round-8 shared recovery scope or the Round-9 missing-row handback. One non-blocking P2 was filed as
#2730.

### Owner decision: how to proceed after Round 10 (recorded verbatim)

> "Constrain topology, fix, 1 round (Recommended)"

- Workers that share an idempotency namespace (KV store and key prefix) must share its
  execution-state store and its TTL settings. This is documented in the plugin-workers-core
  reference; the default worker runtime already builds both stores over one KV store.
- Fix the remaining P1s, then run one more capped review round.

### Fixes (`7255842de`)

| # | P1 finding | Fix |
| - | ---------- | --- |
| 1 | A helper wrote another receipt's settled record with its own shorter `receiptTtlMs`. | Topology constraint: workers sharing a namespace use the same TTL settings. |
| 2 | Recovery scopes disagreed with backing-store key identity for `-0` and `NaN` prefixes. | Prefix parts of `-0`, `NaN` or `Infinity` are rejected at construction. |
| 3 | A latch whose execution row was deleted recorded `receiptSettled`. | A vanished row is `ExecutionRowMissingError`; latch retry quarantines with `post_effect_execution_missing`, retiring its own guard in the same commit. |
| 4 | A failed guard cleanup plus retention blocked the key permanently. | A Case (a) repair retires an orphan guard without a settled receipt, then acknowledges or retries the claim (this reverses the Round-9 handback). |
| 5 | A warm cached pending completion kept handing back a durably settled receipt. | The shortcut checks `inspect().receiptSettled` first. |

Regressions: `settlement-recovery-round10_test.ts` covers findings 3–5 for jobs and tasks, and all
six fail on `65119de12`. The scope test now asserts that unsupported prefixes are rejected. The
Round-9 test for workers with separate execution stores was removed: that topology is unsupported,
and its handback behaviour caused finding 4.

Generated carriers were refreshed in `3d2aa67d4`, `368979211` and `191a9271c`.

## Round 11 (capped IMPL-EVAL, Codex gpt-6.2-astra xhigh): CHANGES_REQUESTED on `1da31a2b4`

`1da31a2b4` removed two test helpers left unused in Round 9 (CI lint gate, `no-unused-vars`). The
review (https://github.com/rickylabs/netscript/pull/2725#issuecomment-7260497385) reproduced four
P1 findings for jobs and tasks, plus one P2:

1. Retiring an orphan guard without a receipt let the still-outstanding original receipt run again
   after retention (default settings, day 5, inside the seven-day receipt window).
2. Case (a) acknowledged, or recorded `receiptSettled` for, an execution whose row disappeared
   before it completed (initial settlement, repair status read, read-then-null race).
3. Redis-equivalent prefixes (`['a', 1]` / `['a', '1']`, `['a:b']` / `['a', 'b']`) addressed one
   durable claim through two recovery scopes.
4. A caller-owned `Uint8Array` prefix changed after the recovery scope was derived.
5. (P2) The quarantine logs reported `post_effect_mark_applied_unconfirmed` for a vanished row.

### Owner decision: how to proceed after Round 11 (recorded verbatim)

> "Fix all, one more round (Recommended)"

### Owner decision: missing execution row in Case (a) (recorded verbatim)

> "Fence receipt, keep key open (Recommended)"

- When the applied mark is durable but the execution row is gone, the original receipt is recorded
  as settled (it never re-runs), the key is released for new work, and a
  `worker.settlement.execution_missing` warning log and metric are emitted. All three completion
  paths use this policy, and the reference documents it as defined behaviour.

### Fixes (`d0a2474d1`)

| # | Finding | Fix |
| - | ------- | --- |
| 1 | Orphan-guard retirement left the outstanding original receipt unprotected. | The guard is retired with a settled-receipt record for the message that applied the effect (`recordSettledReceipt: true`). That message can never run again, and the key is released for new work. This reverses the Round-10 "without a settled receipt" detail. |
| 2 | Case (a) with a missing row acknowledged or marked settled without an operator signal. | Per the owner policy, initial settlement (`settleAppliedExecution`), the repair status read and the read-then-null race all fence the applied message's receipt, never report the row repaired, and emit `worker.settlement.execution_missing` (warn) plus `netscript.worker.settlement.executions_missing`. Latch retry and late applied discovery keep the Round-10 `post_effect_execution_missing` quarantine. |
| 3 | Redis-equivalent prefixes split one durable claim across two recovery scopes. | Prefix parts must be strings without `:`, so every adapter addresses the same keys. |
| 4 | A caller-owned byte prefix changed after construction. | Byte parts are rejected, and the store keeps a frozen private copy of the prefix. |
| 5 (P2) | Quarantine logs used the fixed reason. | Failure and success diagnostics, and the retained-receipt error, carry the effective reason. |

Regressions live in `settlement-recovery-round10_test.ts`, which gained four Round-11 tests per
concept plus stronger Round-10 F3 (logged reason) and F4 (fenced receipt) assertions; the
`tests/` directory gains no new child. The store scope test asserts the rejected prefixes and the
private copy, and the telemetry test asserts the new counter. Negative control: with the
`1da31a2b4` runtime and store sources restored, 12 of the 14 Round-10/11 tests fail (both
Round-10 F5 tests are unchanged and pass) and the prefix test fails; all pass on `d0a2474d1`.

Carriers refreshed in `9c9df7abd` (prose), `0f9812300` (corpus) and `4d6ba1de5` (publish assets).

### Validation on `4d6ba1de5`

- Repo-wide `run-deno-check.ts --root packages --root plugins --ext ts,tsx`: 4,471 files, 0 errors.
- CI lint gate (`run-deno-lint.ts`, same roots and exclude): 0 occurrences.
- Tests: `plugins/workers` 299 passed, 0 failed; `packages/plugin-workers-core` 131/0;
  `packages/telemetry` 74/0; sagas runtime 42/0; triggers scheduled idempotency 3/0. With
  `--sanitize-ops --sanitize-resources --trace-leaks`: workers settlement suites 58/0 and
  workers-core stores 26/0.
- `quality:gate` 0 (the only F-16 warnings are `packages/ai` and `packages/plugin-triggers-core`
  `src/ports`, both 13 on `main`); publish dry-runs for queue, telemetry, plugin-workers-core and
  workers 0; carrier checks, `docs:exports-drift`, `docs:accuracy`, docs build and `check:links`
  (39,396 links across 345 pages) 0; `deno.lock` unchanged; `git diff --check` clean.
- Unrelated, pre-existing: `tests/runtime/background-stream-hook_test.ts` reports a
  `plugin-streams-core` producer backoff timer and database leak under `--sanitize-ops
  --trace-leaks`. It passes with default flags, and neither the test nor streams-core is touched.

## Round 12 (capped IMPL-EVAL, Codex gpt-6.2-astra xhigh): CHANGES_REQUESTED on `c79373cff`

The review (https://github.com/rickylabs/netscript/pull/2725#issuecomment-7261110277) verified every
Round-11 fix in its original ordering and reproduced four new P1 findings for jobs and tasks, plus
one P2:

1. With the guard already cleared, the missing-row path reported a receipt as fenced while writing
   nothing; a duplicate delivery of an acknowledged M re-ran after its applied TTL.
2. Redis joins key parts with `:`, so two (caller key, message id) pairs produced one receipt key
   and N was acknowledged on M's record.
3. A prefix ending in a lone surrogate and one ending in U+FFFD addressed one durable key through
   two recovery scopes.
4. A restarted direct invocation (no message ids) re-ran when its row was missing at the repair
   read, because that branch used the loose distinct-receipt rule.
5. (P2) A retained-receipt error on a quarantined redelivery reported the default reason.

### Owner decision: how to proceed after Round 12 (recorded verbatim)

> "Fix all, verify-only Round 13 (Recommended)"

- Fix all five with job and task regressions. Round 13 verifies only these five fixes: it blocks
  only if a listed fix fails or a fix regresses the existing suites. No new exploratory review.

### Fixes (`36c83d48a`)

| # | Finding | Fix |
| - | ------- | --- |
| 1 | Missing-row path claimed a fence it never wrote when the guard was already cleared. | `clearPendingCompletion({ recordSettledReceipt: true })` falls back to a live applied marker for the same execution and records its message's receipt (CAS on the marker's versionstamp), so the warning is always backed by a record. |
| 2 | Redis receipt keys collided across (caller key, message id) pairs. | The settled-receipt key is `[...prefix, 'settled-receipt', JSON.stringify([key, messageId])]`: one part, so a `:` join is unambiguous. Claim CAS, `inspect()` and quarantine all use the same key builder. |
| 3 | Lone-surrogate and U+FFFD prefixes split one claim across scopes. | Prefix parts must be well-formed UTF-16; `resolveWorkerIdempotencyKey` canonicalizes the resolved key with `toWellFormed()` so in-process maps match durable keys. |
| 4 | A receipt-less direct retry re-ran when its row was missing at the repair read. | The missing-row branch returns `retryClaim: provablyDistinctReceipt`, the rule the vanish-inside-`complete()` branch already used. |
| 5 (P2) | Quarantined redelivery's retained error used the default reason. | `handleQuarantinedClaimOnRedelivery` passes the stored reason to `retainedReceiptError`. |

Regressions: `settlement-recovery-round10_test.ts` adds Round-12 F1 and F4 per concept and extends
Round-10 F3 with the retained-error reason. The store receipt test adds a colon-joining adapter
(F2), the lone-surrogate prefix and the key canonicalization (F3). Negative control with the
`c79373cff` store, key-resolution and repair sources restored: Round-12 F1 and F4 (jobs and
tasks), the Round-10 F3 reason check, and the F2 and F3 store tests fail; all pass on `36c83d48a`.

Docs `a1f6b7057`; carriers `627ae36b7`, `bc26a0c18`, `c8a2e7904`.

### Validation on `c8a2e7904`

- Repo-wide check 4,471 files / 0 errors; CI lint gate 0 occurrences.
- Tests: workers 303/0, plugin-workers-core 133/0, telemetry 74/0, sagas runtime 42/0, triggers
  scheduled idempotency 3/0. Sanitized (`--sanitize-ops --sanitize-resources --trace-leaks`):
  workers settlement suites 62/0, workers-core stores 28/0.
- `quality:gate` 0 (F-16 warnings only on `packages/ai/src/ports`,
  `packages/plugin-triggers-core/src/ports` and `packages/plugin-sagas-core/src/stores`, all
  unchanged from `main`); four publish dry-runs 0; carrier checks, `docs:exports-drift`,
  `docs:accuracy`, docs build and `check:links` (39,396 / 345) 0; `deno.lock` unchanged;
  `git diff --check` clean.

## Round 13 (verify-only IMPL-EVAL, Codex gpt-6.2-astra xhigh): CHANGES_REQUESTED on `885f251d6`

The review (https://github.com/rickylabs/netscript/pull/2725#issuecomment-7261477787) verified
R12-2, R12-3, R12-4 and R12-P2 as fixed, and acceptance boxes 2 and 3. R12-1 still reproduced when
Redis expired M's applied marker immediately before the fallback read, or between that read and the
receipt CAS (which returned `{ ok: false }` and was discarded): no receipt was written, the
`execution_missing` warning still fired, and the outstanding M ran twice.

### Owner decision: how to proceed after Round 13 (recorded verbatim)

> "Fix R12-1 and merge"

- Fix R12-1 with job and task regressions, then merge on green CI without another IMPL-EVAL
  round. This is an explicit owner override of the PASS requirement for this PR.

### Fix (`c0915ceb8`)

`clearPendingCompletion` gains `settledMessageId`. Both Case (a) repair clears pass the applying
message id the claim already read (`claim.appliedMessageId`, else the cached pending owner). The
store records the receipt for the guard's message, else a matching live applied marker's, else
`settledMessageId`. Only the guard is version-checked, so a marker expiring between the read and
the commit can no longer cancel the fence. A guard for another execution is still left untouched.

Regressions: `settlement-recovery-round10_test.ts` adds a Round-13 test per concept that expires
M's applied marker immediately after N's repair read; the store receipt test adds the
no-guard/no-marker fallback and the other-execution guard control. Negative control with the
`885f251d6` sources restored: the Round-13 test (jobs and tasks) and the store fallback test fail;
all pass on `c0915ceb8`. No carrier regeneration was needed (all four checks exit 0).

### Validation on `c0915ceb8`

- Repo-wide check 4,471 files / 0 errors; CI lint gate 0 occurrences.
- Tests: workers 305/0, plugin-workers-core 135/0, sagas runtime 42/0, triggers scheduled
  idempotency 3/0. Sanitized: workers settlement suites 64/0, workers-core stores 30/0.
- `quality:gate` 0; publish dry-runs for plugin-workers-core and workers 0; `docs:exports-drift`
  and `docs:accuracy` 0; carrier checks 0; `deno.lock` unchanged; `git diff --check` clean.
- Per the owner decision, no further IMPL-EVAL round runs; merge follows green CI.
