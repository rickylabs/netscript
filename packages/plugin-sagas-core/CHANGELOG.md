# Changelog

## Unreleased

- Add `schema` to the options of `createPostgresSagaCommandRetention`.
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

- Add `SagaMessage.correlationId`. It names the flow on spans and worker commands beside the
  `correlationKey` that selects the instance. A cascaded `send` or `schedule` passes it on. A message
  without it keeps its behaviour.
- `SagaEngine` passes the `concurrencyKey` of a cascaded `send` to the next saga, as `SagaBusBridge`
  does.
- The `subscribe` contract declares `UNAUTHORIZED` (401) and `FORBIDDEN` (403) for a subscription
  that the service refuses. `UNAUTHORIZED` also ends a stream whose principal expired.
- The `ready` item of `KvSagaEventFeed.subscribe()` carries the `id` at which a live subscription
  starts.
- Add the span event `event.write_failed` for an accepted publication whose stream event was not
  written.
