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
