# Research: Issue #2681 — Two Timing-Dependent CI Flakes

## Re-baseline Against `origin/main` (`80c45587c8431a54af0e792d9d9c8857f1883754`)

Verified live against `origin/main` on 2026-11-29. Issue #2681 names two timing-dependent test
failures observed on 2026-11-25 without code changes in either area:

1. `plugins/workers/worker/worker-abort-lifecycle_test.ts` (line 29):
   `"Worker queue-to-Deno handler aborts on timeout and records the terminal cause"` failed with
   `TimeoutError: Worker drain budget elapsed.` at `drainWorker`
   (`packages/plugin-workers-core/src/shutdown/worker-drain.ts`).
2. `packages/queue/tests/shutdown-requeue_test.ts` (line 101):
   `"Deno KV shutdown handback preserves delivery attempts across adapter restarts"` failed with
   `Error: Timed out waiting for lease test worker` in
   `packages/queue/tests/_fixtures/redis-lease-harness.ts` (`bounded()` default 5,000 ms).

## Concrete Findings

### Finding 1 — `plugins/workers/worker/worker-abort-lifecycle_test.ts`

1. **Uninjected disk-backed default DLQ + `"database"` resource leak:**
   - Both test setups (`worker-abort-lifecycle_test.ts:67-78` and `:185-196`) omit `deadLetters` when
     constructing `new Worker(...)`.
   - `Worker` (`plugins/workers/worker/worker.ts:114`) falls back to
     `createDefaultJobDeadLetterStore(this.queueName)` (`plugins/workers/worker/job-dead-letters.ts:16`),
     which instantiates `KvDeadLetterStore` without an explicit KV handle.
   - On `cause === 'timeout'` (and ONLY `timeout`, because `cancel` is `AbortError` and `shutdown`
     takes the `requeue` branch), `processWorkerJob` (`plugins/workers/worker/job-dispatcher.ts:266-293`)
     first calls `executionState.complete(...)` (which resolves the test's `terminal.promise` and
     immediately lets the test invoke `worker.stop()`), and **then** runs `await deadLetter(...)`,
     which lazily calls `getKv()` (`packages/queue/adapters/kv-dead-letter-store.ts:243`) — opening
     and writing the shared on-disk SQLite Deno KV database while `worker.stop()` is draining.
   - **Direct reproduction:** Running
     `deno test --allow-all --unstable-kv --sanitize-ops --sanitize-resources plugins/workers/worker/worker-abort-lifecycle_test.ts`
     failed immediately on line 29 (`cause === 'timeout'`, 174 ms) with:
     `Leaks detected: "database" was created during the test, but not cleaned up during the test.`
2. **Tight wall-clock `Worker.drain` budget:**
   - Both test setups configure `drainTimeoutMs: 200` and `workerPoolOptions: { abortGracePeriodMs: 5 }`
     without passing `drainClock`.
   - `resolveWorkerDrainBudget({ drainTimeoutMs: 200, abortGracePeriodMs: 5 })` yields
     `workMs = 187 ms`, `abortGracePeriodMs = 5 ms`, `settlementMs = 8 ms`.
   - Under real wall clock, `timeout` races disk SQLite DLQ open/write + listener stop against 200 ms,
     `shutdown` races handler exit + claim release + queue close against `5 ms + 8 ms = 13 ms`, and
     `verifyBlockedProgressWorker('shutdown')` races `InProcessJobRunner`'s 5 ms abort grace directly
     against `drainWorker`'s 5 ms `abortCompleted` wall-clock deadline.
   - `WorkerOptions` (`plugins/workers/worker/worker-options.ts:141`) already extends
     `WorkerDrainOptions` and forwards `drainClock` to `drainWorker` (`worker.ts:109`). Injecting a
     deterministic `ManualDrainClock` (modeled on
     `packages/plugin-workers-core/tests/runtime/worker-drain-budget_test.ts`) with an explicit
     schedule barrier plus `deadLetters: new MemoryDeadLetterStore<JobMessage>()` eliminates both
     the disk KV resource leak and every wall-clock drain race with zero product changes.

### Finding 2 — `packages/queue/tests/shutdown-requeue_test.ts`

1. **Direct 5,000 ms `parkDelayMs` vs 5,000 ms `bounded()` collision on `:memory:` `DenoKvAdapter.withKv`:**
   - Line 101 runs 8 restart rounds with `await using kv = await Deno.openKv(':memory:')` and
     `DenoKvAdapter.withKv(kv, name)`.
   - `DenoKvAdapter.withKv` uses `SingleKvConnection` (`dedicatedListener = false`,
     `packages/queue/adapters/_kv-queue/connection.ts:40-41`), whose single `listenQueue` loop stays
     running while `kv` is open (`deno-kv.adapter.ts:123-126`).
   - Inside `repeatedHandback` (`shutdown-requeue_test.ts:34-43`), the handler calls `stop.abort()`
     (synchronously removing the route from `#routes`, so `this.#routes.isEmpty === true`), then
     calls `await delivery.nack({ requeue: true, preserveDeliveryCount: true })`, which immediately
     enqueues the envelope back onto Deno KV (`delay = undefined`).
   - If Deno KV's background delivery wakes `#route()` during the gap between `stop.abort()` /
     `nack()` and the next round's `queue.listen(...)` (while `done`, `queue.stop()`, and
     `ensureDispatcher()` run), `KvQueueDispatcher.#route()`
     (`packages/queue/adapters/_kv-queue/dispatcher.ts:387-403`) sees `this.#routes.isEmpty === true`
     and `!this.#connection.dedicatedListener`, and re-enqueues the envelope with
     `this.#policy.parkDelayMs = 5_000 ms` (`dispatcher.ts:58`).
   - Round `r + 1` then calls `await bounded(receipt.promise)` whose timeout is also `5_000 ms`
     (`redis-lease-harness.ts:23`), producing `Error: Timed out waiting for lease test worker`.
   - **Direct reproduction:** Instrumenting `Deno.Kv.prototype.enqueue` on the exact `withKv` loop
     with a 15 ms simulated scheduler pause between `queue.stop()` and the next round's
     `queue.listen()` immediately triggered `HIT PARK DELAY: 5000`.
2. **File-backed `DenoKvAdapter({ path, queueName: name })` matches real adapter restarts and cannot hit `parkDelayMs`:**
   - With a temp SQLite KV file (`PathKvConnection`, `dedicatedListener = true`), `#route()` waits
     for `#admittedDeliveries === 0` and bounds any closing-loop handback to
     `DEDICATED_HANDBACK_DELAY_MS = 25 ms`, `#stopLoopWhenIdle()` closes the dedicated listener
     connection on stop, and `queue.stop()` releases the last lease and closes the dispatcher cleanly.
   - Between adapter stop and restart, no listener runs on the file, so arbitrary CI scheduler pauses
     cannot bounce the envelope into a 5,000 ms park delay.
   - **Direct verification:** Running the same 8-round loop on a temp file-backed `DenoKvAdapter`
     with two 50 ms simulated pauses between rounds completed in 646 ms with **0** `parkDelayMs` hits.
   - No product defect is present: `DenoKvAdapter.withKv` explicitly documents delayed re-enqueue
     parking for caller-owned handles (`deno-kv.adapter.ts:123-126`).

## JSR-Audit Surface Scan

Zero exported files or public APIs change in `plugins/workers` or `packages/queue`; edits are
strictly confined to test files (`worker-abort-lifecycle_test.ts` and `shutdown-requeue_test.ts`).

## Open Questions

None — both root causes are directly reproduced and resolved without changing product behavior.
