# Changelog

## Unreleased

- `triggerJob` and `triggerTask` return `runId` and `acceptedAt` and accept an `idempotencyKey`.
  `triggerTask` also accepts `traceparent` and `tracestate`. Implementations of the contract and
  test doubles must return both new fields.
- Add `KvWorkerIdempotencyStore.acceptTrigger`, which keeps the receipt of a keyed trigger, and an
  `id` option for `KvExecutionState.create`.
- Add `createWorkerCommandClient`, which connects a typed workers service client to the command
  outbox sink.
- Publish factory-owned discovery axes and exclusions through `./discovery`.
- Add bounded bytes/JSON stdin to task builders and execution options; close stdin after delivery
  and use null stdin when no payload is supplied.
- Retain the last 1 MiB of stdout/stderr by default without failing chatty tasks; explicit output
  byte caps fail closed. Normalize aborts/timeouts and terminate owned process groups/trees.
- Add checked command outbox worker sink with branded target registration and normalized receipt settlement.
- Describe worker applied keys as an at-least-once guard window, including the effect-to-mark crash.
