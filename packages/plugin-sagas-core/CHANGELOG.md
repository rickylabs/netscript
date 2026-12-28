# Changelog

## Unreleased

- Stop retrying non-retryable `DbError` failures (such as `db.query.invalid_input` and
  `db.query.failed`) in `SagaEngine.classifyRetry`, while continuing to retry transient
  `retryable: true` database outages and timeouts.

- Add `createPrismaSagaCommandRetention` for bounded, cursor-based PostgreSQL outbox/replay cleanup,
  preserving active saga markers and leases with per-saga terminal-completion windows.

- Publish factory-owned discovery axes and exclusions through `./discovery`.
- Add `KvSagaSchedulerStore` at `./stores` and bind the core `SagaScheduler` to originating instance
  deadlines. Bounded background sweeps preserve open sagas, expire every scoped scheduler outcome,
  resume after restart, and avoid replay deadline renewal or concurrent-claim cancellation. A
  time-ordered due index honors batch limits, skips retained outcomes, and recovers expired leases.
  Deadline updates preserve in-flight claims; idle claims make no writes and CAS tokens stay private
  to the adapter. New and legacy unscoped schedules remain durable without TTL.

- Retain applied replay keys for open sagas. `KvSagaAppliedKeyStore.activeTtlMs` is deprecated and
  no longer expires open markers; migrate callers to `completedRetentionDays`, aligned with the
  canonical store's terminal retention window. This changes the former active-key TTL behavior.
- Bound terminal history sweeps to Deno KV atomic limits and advance cursors past each processed
  key.

- Add the thin checked saga command outbox sink at `./integration/commands`.
