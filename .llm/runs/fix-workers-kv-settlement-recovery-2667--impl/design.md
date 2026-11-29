# Design — #2667 Round 5: receipt-scoped post-effect settlement proof

Owner-fixed design: **Option 1 with 1i** (issue #2667). This round does not change that design.
It moves the proof that "this delivery's effect was applied" from the caller idempotency key to the
queue receipt (message ID).

## Root cause (Round-3 P1 and all three Round-4 P1s)

Post-effect settlement proof was keyed only by the caller idempotency key. That covered the applied
marker, the durable no-TTL `pending-complete` guard, and the in-process tracker maps
(`pendingCompletions`, `unpersistedEffects`, `settlingEffects`). With `appliedTtlMs: 0`, or once an
applied marker expires, the key is legitimately reused by the next distinct receipt. Key-scoped
proof then conflated two receipts:

- A distinct receipt N was answered from another receipt M's state. N was acked without running
  (Round-4 F1), and N was acked from M's in-process latch (found in the Round-5 audit).
- M's proof was deleted by a path that did not hold M's receipt: N's repair (Round-4 F2) or the
  background pump (Round-4 F3). M's retained receipt then claimed again and replayed.

## Invariants

- **I1 (zero replay).** A receipt with message ID M whose provider effect was applied never invokes
  the provider again. This holds whoever settles the row: M itself, a distinct receipt N reusing the
  caller key, or the background pump. It holds for every `appliedTtlMs` value, including 0 and an
  expired marker.
- **I2 (no silent loss).** A distinct receipt N that shares a caller key with a stranded receipt M
  is acked only in two cases: N's own provider effect ran, or N is legitimately deduped by a live
  applied marker with TTL > 0. While M's guard cannot be resolved, N hands back without charging an
  attempt and keeps its native receipt. N is never answered from M's state.
- **I3.** Rounds 1–3 behaviour stays intact: Case (a) exact-row repair; Case (b) durable quarantine
  with a distinct reason and takeover fencing; the quarantine-write-failure branch (no ack, no
  counted requeue, pre-claim latch, KV-independent log, health and metric); the generation-guarded
  pump; and the undelivered-recovery controller.

## Mechanism (final choice)

1. **Durable settled-receipt record.** Key `[prefix, 'settled-receipt', <callerKey>, <messageId>]`,
   value `{ key, messageId, executionId?, settledAt }`, TTL `receiptTtlMs`.
   - Written by `KvWorkerIdempotencyStore.clearPendingCompletion(key, executionId,
     { recordSettledReceipt: true })`, in the **same atomic commit** that deletes the pending guard.
     The owner message ID comes from the guard's own durable provenance (`marker.messageId`, copied
     from the active claim at `markApplied`), never from the in-hand receipt.
   - Every **recovery-path** clear passes `recordSettledReceipt`: Case (a) repair (terminal or
     running row, live marker or guard-only), latch retry (redelivery, distinct receipt or pump),
     and late applied discovery. Only the first-attempt normal-path clear omits it. There the owner
     receipt is in hand and is acked next, so the hot path pays no extra write.
   - The receipt is keyed by caller key **and** message ID, so the proof can only answer for that
     exact message on that key.
2. **Checked first in `claim()` and `inspect()`.** The receipt key is read alongside the other
   markers and outranks them. A hit returns `{ claimed: false, alreadyApplied: true,
   receiptSettled: true }` and the dispatcher acks without calling the provider. The claim CAS also
   checks `receiptKey versionstamp null`. This closes the race in which a concurrent foreign clear
   lands between the separate marker reads and the claim commit.
3. **The record is not consumed.** It expires by TTL. Deleting it from the handler would reopen
   replay if the process died between the delete and the native ack. The suggested "consume" step
   was therefore deliberately not adopted.
4. **Retention.** `receiptTtlMs` is a store option, or `NETSCRIPT_WORKERS_IDEMPOTENCY_RECEIPT_TTL_MS`
   (same pattern as the other TTLs). The default is 7 days, and the effective value is
   `max(receiptTtlMs, appliedTtlMs, activeTtlMs)`. *(Round 6.)* Zero selects the default. A negative
   or non-finite value throws, from options and from the environment alike. Every store TTL is
   rounded up to whole milliseconds before any mutation. Redis runs the rest of a transaction when
   one command rejects a fractional expiry, so an unrounded TTL could delete the guard without
   recording the receipt.
5. **In-process trackers carry receipt identity.**
   - `pendingCompletions` entries carry the owner `messageId`, and the pre-claim shortcut fires only
     for the same receipt. Deletes are conditional on the execution ID.
   - `settlingEffects` entries carry `messageId` and the final `outcome`. A concurrent duplicate of
     the same receipt is answered `completed` after an in-flight settle completes. Any other
     receipt re-evaluates.
   - *(Round 6, revised in Round 7.)* **Admissions are per key and receipt**
     (`tracker.admissions`).
     - A queue delivery that passes the pre-claim checks reserves its own receipt on the key. It
       does this in the same synchronous turn as the checks, and holds the reservation until its
       lease's `ended` resolves.
     - A redelivery of that receipt, including one with a higher delivery count, waits and takes the
       recorded outcome. It never claims over a live in-process effect, even when a distinct
       receipt was admitted on the key first.
     - Distinct receipts do not wait on each other's admissions.
     - Direct (non-queue) dispatch takes no admission, because only queue deliveries can take over
       a claim by delivery count.
     - Settlement reservations in `settlingEffects` are unchanged.
   - `unpersistedEffects` (latch): a distinct receipt helps run the latched receipt's
     settlement-only retry (which writes the receipt record), but is never answered from it:
     - after the latch clears, it re-evaluates and goes on to its own claim;
     - while the retry fails, it keeps its native receipt uncharged (`QueueReceiptRetainedError`);
     - if the retry handed it back (completion deferred), it returns handled.
   - `clearLatch` takes the claim token, so one claim never drops another claim's latch.
6. **Message ID absent** (direct dispatch). Two absent IDs compare equal, so direct callers keep
   today's caller-key-scoped recovery. A running row left by a direct dispatch is repaired, and a
   provably different queue receipt then runs its own effect. Stores without
   `clearPendingCompletion` cannot hold a receipt record; they keep today's behaviour, documented in
   the port JSDoc.

## Delivery-ordering table

Legend: M = original receipt, N = distinct receipt reusing the caller key, P = background pump, R =
process restart (in-process trackers lost). "ack" means acked without a provider call unless stated.
Tests: `S` = `plugins/workers/tests/settlement-receipt-scope_test.ts`, `REG` =
`settlement-recovery-regressions_test.ts`, `R3` = `settlement-recovery-round3_test.ts`, `AB` =
`runtime/kv-settlement-case-ab-recovery_test.ts`, `ST` =
`packages/plugin-workers-core/src/stores/kv-worker-idempotency-receipt_test.ts`.

### Case (a): applied marker durable, `executionState.complete` unconfirmed (M handed back uncharged)

| Ordering                             | TTL 0                                                                                                    | TTL > 0 live                                                                       | TTL expired                                                       | Covered by             |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ---------------------- |
| M (same process)                     | own `pendingCompletions` shortcut repairs M's row, records receipt, ack                                  | same                                                                               | same                                                              | AB, REG F3             |
| R → M                                | claim sees own guard, repairs row, records receipt, ack                                                  | claim sees own live marker, repairs, ack                                           | own guard, repair, ack                                            | REG F2, AB             |
| N → M                                | N repairs M's row, clears guard **with M's receipt record**, retries claim, runs own effect; M → ack     | N repairs, records M, deduped (legit); M → ack by marker or record after expiry    | as TTL 0                                                          | S F2 (3 variants)      |
| R → N → M                            | as N → M (durable guard and record)                                                                      | as N → M                                                                           | as N → M                                                          | S F2 (fresh process)   |
| N while guard clear fails, N again   | each N attempt hands back uncharged (owner-aware shortcut never fires for N); after recovery N runs      | N deduped by live marker (legit)                                                   | as TTL 0                                                          | S F1, R3 F1            |
| normal-path clear fails, then N or M | M already acked; N clears guard with M's record and runs; a later M duplicate acks                       | N deduped (legit)                                                                  | as TTL 0                                                          | S F1, R3 F1            |
| P                                    | n/a (no latch in Case a)                                                                                 | n/a                                                                                | n/a                                                               | —                      |
| concurrent M duplicate               | waits on `settlingEffects`; same receipt → answered by the first delivery's outcome                     | same                                                                               | same                                                              | S audit (concurrent)   |
| direct dispatch, then queue N        | N repairs the row and runs its own effect (owner ID absent ≠ N)                                          | N deduped (legit)                                                                  | as TTL 0                                                          | S audit (direct)       |

### Case (b): `markApplied` unconfirmed, quarantine durable

| Ordering   | TTL 0 / live / expired (quarantine has no TTL)                                                      | Covered by       |
| ---------- | --------------------------------------------------------------------------------------------------- | ---------------- |
| M, R → M   | claim sees quarantine, finishes a stranded row to `quarantined`, ack; never replays                 | AB, REG F4       |
| N, R → N   | **unchanged:** caller-key quarantine fences N (`quarantined_skip`, operator-visible). See Open question | AB (takeover fence) |
| P          | n/a (no latch once quarantine is durable)                                                           | —                |

### Case (b) quarantine-write failure: in-process latch, receipt retained

| Ordering                        | TTL 0                                                                                                             | TTL > 0 live                                       | TTL expired                    | Covered by          |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- | ------------------------------ | ------------------- |
| M (same process)                | own latch: settlement-only retry; success → complete and record receipt → ack; failure → retained, no charge     | same                                               | same                           | REG F1, AB          |
| P → M                           | pump settles row, clears guard **with M's record**, drops latch; M (same or fresh process) → `receiptSettled` ack | pump settles; M → live marker or record → ack     | same as TTL 0                  | S F3, REG F5        |
| P → N                           | N claims and runs its own effect                                                                                  | N deduped by M's live marker (legit)              | N runs                         | S F3                |
| N (same process, latch present) | N helps retry M; failure → N retained uncharged; success → M recorded, N claims and runs its own effect          | success → N deduped (legit)                       | N runs                         | S audit (latch)     |
| N then M                        | M → `receiptSettled` ack (record written by N's helping retry)                                                    | same                                               | same                           | S audit (latch)     |
| R → M                           | **documented crash boundary** (issue Case b item 5): latch lost; needs a provider-side idempotency key            | same                                               | same                           | — (documented)      |
| R → N, or N in another process  | M's live active claim → active conflict (pre-existing counted requeue for concurrent same-key work)              | same                                               | same                           | — (pre-existing)    |

## Crash boundaries and residual risk

- **First-attempt TTL-0 ack window (pre-existing, by design).** With `appliedTtlMs: 0`, the normal
  path clears its own guard and returns. If the process dies before the native ack, the same
  message redelivers with no proof. This is the "no dedupe window" semantic of TTL 0. Closing it
  would need a receipt row on every delivery, which TTL 0 deliberately avoids.
- **Process death while latched (documented in the issue).** No change.
- **Active-claim TTL expiry while latched.** *(Revised in Round 8.)* Once M's active claim
  expires, while M's handler is still running or while M is latched, N can claim the key. This is
  the documented budget limit: keep timeout and retries below the active claim TTL. Both unresolved
  claims then keep their own latch, because latches are keyed per claim token.
  - M's quarantine never treats N's marker as its own proof; proof requires M's token or message ID.
  - M quarantines once N's guard clears, or settles from its own settled-receipt record.
- *(Round 10.)* **Supported topology.** Workers that share an idempotency namespace (KV store and
  key prefix) share its execution-state store and TTL settings. Under that constraint, a missing
  execution row means the row was deleted or removed by retention, never that it lives in another
  store.
  - A latch whose row vanished is quarantined with `post_effect_execution_missing`.
  - A Case (a) repair retires an orphan guard without recording a settled receipt.
  - A cached own pending completion yields to durable receipt proof.
  - Prefix parts of `-0`, `NaN` or `Infinity` are rejected.
- *(Round 9.)* **Latch origin.** Each latch records the worker, idempotency port and execution
  store that created it. Whichever worker retries the latch settles through those stores, so a
  helper never completes the wrong row or applies its own TTL. A Case (a) repair that cannot see
  the execution row hands back rather than recording settlement. One bounded helping pass tries
  every foreign latch on a key.
- *(Round 9.)* **Follow-ups.** Pump hand-off between workers in one scope is #2728; a fenced
  recovery completion is #2729.
- *(Round 8.)* **Recovery scope.** In-process recovery state is scoped to the port's
  `recoveryScope`. `KvWorkerIdempotencyStore` shares one scope per KV handle and key prefix, so
  two stores over one namespace in a process share latches, admissions and pending completions.
  Separate processes, or separate KV handles to the same database, remain outside the in-process
  latch, as issue #2667 scopes it.
- *(Round 8.)* **Terminal rows.** Recovery completions (latch retry and late discovery) read the
  row first and leave a terminal row unchanged. They still clear the guard and record the
  settled receipt.
- *(Round 8.)* **Owed scans.** A failed startup or resume undelivered scan arms sweeps for that
  queue until one succeeds. `markApplied` validates an explicit TTL before choosing the zero-TTL
  branch.
- **Custom ports** without `clearPendingCompletion` keep caller-key behaviour.
- *(Round 6.)* **`KvWorkerIdempotencyStore` requires `atomic()`.** This follows the owner decision
  recorded in the worklog. The non-CAS fallback could not prevent an old guard delete from erasing a
  newer guard, and even its claim was a non-atomic has-then-set. The fallback is removed and the
  constructor rejects a store without `atomic()`. The Deno KV, Redis and Memory adapters all provide
  it.
- *(Round 6, refined in Round 7.)* **Quarantine fences settled receipts.**
  - `writeQuarantine` checks the delivery's own settled-receipt record first, reports it as
    `already_applied` with `receiptSettled`, and asserts it absent in the commit.
  - A pending or applied marker counts as the delivery's proof only when it carries the delivery's
    claim token. Another receipt's guard is never adopted.
  - Late discovery with `receiptSettled` is terminal: the latch is released with no row write and
    no guard clear.
- *(Round 6, refined in Round 7.)* **Undelivered-recovery horizon.**
  - A retained receipt is retired only after a successful sweep that started at least
    `RETAINED_RECEIPT_HORIZON_MS` (5 min) after its last retention.
  - Age is measured on a monotonic clock, and a failed scan never retires anything.
  - Every retained native attempt re-arms tracking just before Deno writes its fallback, so a
    fallback is visible within the horizon.
  - Residual: a native rejection delayed in real time by more than the horizon after its last
    retention. The startup and re-listen sweeps still recover such an entry.
- *(Round 7.)* **TTL range.** Every effective TTL, floors included, must be a finite millisecond
  value in `[0, Number.MAX_SAFE_INTEGER]` after rounding up, or the constructor or `markApplied`
  throws before any mutation.
- **Open question for the owner (not guessed).** Case (b) durable quarantine is caller-key scoped,
  so a *distinct* receipt reusing a quarantined key is acked as `quarantined_skip`. At TTL 0 that
  reads against a literal I2. The issue's design does not say whether quarantine fences only the
  quarantined delivery or the whole key. Changing it would also change the Round-1–3 takeover
  fencing (I3). This round leaves it unchanged and asks the owner to decide. **Resolved
  2026-11-29:** keep it per key, document it, and follow up in #2727 (see the worklog).
