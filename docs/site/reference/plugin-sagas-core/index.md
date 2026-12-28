---
layout: layouts/base.vto
title: '@netscript/plugin-sagas-core'
---

# `@netscript/plugin-sagas-core`

Saga DSL, runtime ports, adapters, transports, stores, telemetry, config and testing primitives for
NetScript sagas. `defineSaga` builds a frozen, typed definition (state, handlers, compensations,
signals, queries), and the runtime drives it through explicit ports for storage, transport, clock
and idempotency, so applications inject their own durability and tests inject in-memory doubles.

The deployable [`@netscript/plugin-sagas`](/reference/sagas/) plugin binds this core to a NetScript
host; use the core directly for custom hosts, libraries and tests.

## Sub-path exports

| Export | Entrypoint | Purpose |
| --- | --- | --- |
| `@netscript/plugin-sagas-core` | `./mod.ts` | The userland saga DSL: `defineSaga`, the cascaded-message constructors, signals, queries, and the definition types they produce. See [details](#root-surface-netscriptplugin-sagas-core). |
| `@netscript/plugin-sagas-core/builders` | `./src/builders/mod.ts` | The builder layer behind the DSL, for tooling that constructs definitions programmatically. |
| `@netscript/plugin-sagas-core/domain` | `./src/domain/mod.ts` | Saga domain vocabulary and policy defaults (`DEFAULT_RETRY_POLICY`, `DEFAULT_IDEMPOTENCY_WINDOW_MS`, `DEFAULT_RETRY_MAX_ATTEMPTS`). |
| `@netscript/plugin-sagas-core/ports` | `./src/ports/mod.ts` | The port interfaces the runtime depends on: store, bus, transport, clock, idempotency, telemetry. |
| `@netscript/plugin-sagas-core/runtime` | `./src/runtime/mod.ts` | The engine: `createSagaRuntime`, `createSagaEngine`, `createSagaCompensator`, `createSagaScheduler`, and the idempotency-key helpers. See [details](#composing-a-runtime). |
| `@netscript/plugin-sagas-core/adapters` | `./src/adapters/mod.ts` | Concrete port adapters, including `createSagaBusBridge`. |
| `@netscript/plugin-sagas-core/transports` | `./src/transports/mod.ts` | Saga bus transports (`createNetScriptRedisTransport`, `createGarnetListTransport`) with their message and delayed-entry codecs. |
| `@netscript/plugin-sagas-core/stores` | `./src/stores/mod.ts` | KV-backed instance, scheduler, and applied-key stores, `openSagaRuntimeKv`, and the shared canonical-store backend selectors (`kv` or `database`). |
| `@netscript/plugin-sagas-core/stores/backends` | `./src/stores/saga-store-backend.ts` | Backend selectors and projection env/value/type contracts without importing persistent adapters. |
| `@netscript/plugin-sagas-core/middleware` | `./src/middleware/mod.ts` | Host middleware: `createSagaMiddleware`, `createSSEEventsMiddleware`, `emitSagaEvent`. |
| `@netscript/plugin-sagas-core/integration/workers` | `./src/integration/workers/mod.ts` | Selected-schema pure worker effect constructors plus explicit trigger helpers for callers outside synchronous handlers. See [details](#atomic-worker-command-effects). |
| `@netscript/plugin-sagas-core/integration/publisher` | `./src/integration/publisher/mod.ts` | Non-throwing publisher contracts plus `publishSagaOrThrow` for an explicit exception boundary. |
| `@netscript/plugin-sagas-core/integration/commands` | `./commands.ts` | Checked existing-publisher sink for the service command relay. See [details](#checked-command-sink). |
| `@netscript/plugin-sagas-core/telemetry` | `./src/telemetry/mod.ts` | Telemetry attributes and instrumentation helpers, including an OpenTelemetry tracer factory. |
| `@netscript/plugin-sagas-core/config` | `./src/config/mod.ts` | `defineSagaConfig` and the saga runtime configuration schemas. |
| `@netscript/plugin-sagas-core/contracts/v1` | `./src/contracts/v1/mod.ts` | Version 1 saga API schemas and contract route types (`sagasContract`, `sagasContractV1`). |
| `@netscript/plugin-sagas-core/streams` | `./src/streams/mod.ts` | Durable stream schemas for projected saga instance records (`sagasStreamSchema`). |
| `@netscript/plugin-sagas-core/presets` | `./src/presets/mod.ts` | Preset composition helpers: `startSagas`, `startSagaHandlers`. See [details](#composing-a-runtime). |
| `@netscript/plugin-sagas-core/abstracts` | `./src/abstracts/mod.ts` | Abstract runtime contracts and reserved extension-point base classes. |
| `@netscript/plugin-sagas-core/testing` | `./src/testing/mod.ts` | `createTestSagaRuntime` plus in-memory bus and store doubles for deterministic verification. |
| `@netscript/plugin-sagas-core/agent` | `./src/agent/mod.ts` | `defineAgent`: the agent-shaped builder over the same saga definition. |
| `@netscript/plugin-sagas-core/discovery` | `./src/builders/discovery.ts` | [Contribution-builder discovery metadata](#discovery-metadata). |

`resolveSagaStoreBackend` accepts an optional `defaultBackend` used only when neither
environment nor appsettings selects a backend; invalid configured values (including legacy
`'prisma'`) always fail closed with migration guidance. Runner backend selection controls
canonical state (`kv` or `database`); Drizzle SQL spaces for each dialect live under
`@netscript/plugin-sagas/database/*`.

## Root surface (`@netscript/plugin-sagas-core`)

### Defining a saga

| Symbol             | Kind       | Description                                               |
| ------------------ | ---------- | --------------------------------------------------------- |
| `defineSaga`       | function   | Start a userland saga definition chain.                   |
| `SagaBuilder`      | interface  | The userland fluent saga builder.                         |
| `SagaBuilderPhase` | type alias | Typestate phase for the userland saga builder.            |
| `SagaDefinition`   | type alias | Frozen saga definition produced by the fluent DSL.        |
| `SagaState`        | type alias | Base state shape accepted by saga definitions.            |
| `SagaContext`      | type alias | Handler context passed to pure saga projections.          |
| `SagaHandler`      | type alias | Synchronous saga handler that returns cascaded messages.  |
| `SagaEvent`        | type alias | Event shape inferred by `defineSaga().on(type, handler)`. |
| `SagaMessage`      | type alias | Base event or command delivered to a saga handler.        |

### Cascaded messages

A handler is a pure projection: it returns cascaded messages rather than performing effects.
Opted-in ordinary transition handlers can also return the explicit pure
[worker effects](#atomic-worker-command-effects).

| Symbol | Kind | Description |
| --- | --- | --- |
| `send` | function | Create a cascade that republishes an internal saga message onto the saga bus. |
| `schedule` | function | Create a cascaded scheduled message. |
| `sagaComplete` | function | Create a terminal saga completion message. |
| `sagaFail` | function | Create a terminal saga failure message. |
| `sagaCompensate` | function | Create a cascaded compensation message. |
| `spawn` | function | **Rejects** an unsupported child-saga spawn request — spawn cascades are not implemented. |
| `CASCADED_MESSAGE_KINDS` | const | Cascaded message kinds emitted by saga handlers. |
| `CascadedMessage` | type alias | Message emitted by a saga handler as its only side-effect ledger. |
| `CascadedMessageKind` | type alias | Cascaded message discriminator. |
| `CascadedMessageOptions` | type alias | Common options accepted by cascaded message constructors. |
| `CascadedMessageTarget` | type alias | Target identity carried by a cascade. The default send dispatcher treats its id as a saga message type; it does not enqueue jobs. |
| `SendOptions` | type alias | Options for republishing an internal saga message onto the saga bus. |
| `SagaScheduleDelay` | type alias | Delay accepted by the `schedule()` cascaded-message constructor. |
| `SpawnOptions` | type alias | Options reserved for the unsupported `spawn()` cascade. |

### Signals and queries

| Symbol              | Kind       | Description                                                                          |
| ------------------- | ---------- | ------------------------------------------------------------------------------------ |
| `defineSignal`      | function   | Define a signal that can be sent to a running saga instance.                         |
| `defineQuery`       | function   | Define a synchronous read-only query for a running saga instance.                    |
| `SignalDefinition`  | type alias | Signal definition reserved by the public DSL.                                        |
| `QueryDefinition`   | type alias | Query definition reserved by the public DSL.                                         |
| `SagaSignalHandler` | type alias | Signal handler reserved by the userland saga DSL.                                    |
| `SagaQueryHandler`  | type alias | Synchronous query handler reserved by the userland saga DSL.                         |
| `SyncQueryResult`   | type alias | Synchronous query result accepted by `onQuery`; promises are rejected at type level. |

### Correlation and identity

| Symbol                | Kind       | Description                                                       |
| --------------------- | ---------- | ----------------------------------------------------------------- |
| `SagaCorrelation`     | type alias | Extracts a correlation key from an incoming saga message.         |
| `SagaCorrelationKey`  | type alias | Branded correlation key used to route messages to saga instances. |
| `SagaCorrelationRule` | type alias | Named correlation rule stored on a saga definition.               |
| `SagaId`              | type alias | Branded saga definition identifier.                               |
| `SagaInstanceId`      | type alias | Branded saga instance identifier.                                 |
| `SagaMessageId`       | type alias | Branded message identifier for runtime and diagnostics records.   |

### Policies

| Symbol | Kind | Description |
| --- | --- | --- |
| `RetryPolicy` | type alias | Retry policy for saga handlers and cascaded messages. |
| `SagaConcurrencyOptions` | type alias | Concurrency options accepted by the saga builder. |
| `SagaConcurrencyPolicy` | type alias | Concurrency policy for a saga definition. |
| `SAGA_DURABILITY_TIERS` | const | Durability tiers supported by saga definitions. |
| `SagaDurabilityTier` | type alias | Saga durability tier. |

## Handlers are synchronous

A saga handler is synchronous and returns cascaded messages; it does not `await`. This makes replay
deterministic and keeps the compensation path a pure function of the transcript. Work outside the
handler belongs to an explicit integration. `send(...)` and `schedule(...)` route internal saga
messages; neither calls a service nor enqueues a worker job. Use the
`@netscript/plugin-sagas-core/integration/workers` helpers for worker integration, or let a trigger
enqueue a job whose result is published back to the saga, as in the
[checkout tutorial](/tutorials/storefront/04-checkout-saga/).

> [!WARNING]
> `spawn()` is in the surface but rejects: child-saga spawn cascades are unsupported, and calling it
> raises rather than silently succeeding. Its return type is `never`, so a handler that returns
> `spawn(...)` does not type-check into the cascade union by accident.

## Composing a runtime

`@netscript/plugin-sagas-core/runtime` exposes `createSagaRuntime`, which takes explicit ports
instead of globals. The store, transport, clock, and idempotency edges are injected, so the same
definitions run against Redis or Garnet in production
(`@netscript/plugin-sagas-core/transports`) and against in-memory doubles in tests
(`@netscript/plugin-sagas-core/testing`).

`@netscript/plugin-sagas-core/presets` covers the common case: `startSagas` composes a runtime
and starts it, and `startSagaHandlers` binds a definition set to an already-composed runtime.

## Checked command sink

`createSagaCommandOutboxSink` adapts the existing `SagaPublisherPort` through `publishSagaOrThrow`.
It forwards stable outbox message/idempotency identity, correlation and W3C context, checks type and
acceptance time, and returns only normalized identity/time. Rejected, unavailable, mismatched and
malformed results cannot settle. The supplied publisher owns transport timeout; cancellation is
cooperative around its awaited call. A post-publication crash can redeliver the same identity, so
consumer side effects require independent idempotency. Construction starts no work and requires no
permissions; supplied publishers own their permissions.

| Symbol                        | Kind       | Description                                       |
| ----------------------------- | ---------- | ------------------------------------------------- |
| `createSagaCommandOutboxSink` | function   | Compose a checked existing saga publisher sink.   |
| `SagaCommandSinkOptions`      | type alias | Registry identity and supplied checked publisher. |
| `CommandJson`                 | type alias | Service-owned decoded canonical payload.          |
| `CommandTraceContext`         | type alias | Service-owned validated W3C fields.               |
| `CommandOutboxDelivery`       | type alias | Service-owned decoded delivery.                   |
| `CommandOutboxSink`           | interface  | Service-owned documented acceptance boundary.     |
| `CommandOutboxAcceptance`     | type alias | Service-owned normalized checked identity/time.   |

## Atomic worker-command effects

| Symbol | Kind | Description |
| --- | --- | --- |
| `WORKER_COMMAND_EFFECT_KINDS` | const | Finite distinct `worker-job` and `worker-task` effect tags. |
| `WorkerCommandEffect` | type alias | Pure intent privately bound to a selected worker definition and detached payload. |
| `SagaTransitionEffect` | type alias | Ordinary transition ledger union of existing cascades and explicit worker commands. |
| `SagaTransitionHandler` | type alias | Synchronous typed transition projection. |
| `workerJobEffect` | function | Binds a selected schema-backed job to its required payload before persistence. |
| `workerTaskEffect` | function | Binds a selected runtime-schema task to its required payload. |
| `WorkerCommandEffectOptions` | type alias | Host-owned destination/topic routing. |
| `WorkerJobEffectDefinition` | type alias | Selected branded job plus its runtime payload schema. |
| `WorkerTaskEffectDefinition` | type alias | Selected branded task plus its runtime payload schema. |
| `SagaTransitionCommitPort` | interface | Explicit atomic optimistic transition, replay and outbox boundary. |
| `SagaTransitionCommitRequest` | type alias | Expected version and detached complete local row set. |
| `SagaTransitionCommitResult` | type alias | Commit result; false means already committed inbound replay with no new writes. |
| `SagaTransitionStore` | type alias | Existing saga store with the explicit atomic capability. |

Select `.durableWorkerCommands()` on the saga definition. Registration refuses KV stores without
atomic transition support before any handler/storage work; the test memory store and the Drizzle
database transition store (`createDrizzlePostgresSagaTransitionStore` from
`@netscript/plugin-sagas/database/postgres`) satisfy the capability. `send()` stays an internal
saga-message cascade. Worker effects are valid only in ordinary top-level transitions; compensation
and nested scheduled cascades retain their existing ledger.

Selected schema validation and bounded canonical I-JSON encoding precede all transition writes.
Non-JSON prototypes/accessors and schema transformations changing canonical identity are refused.
Stable versioned SHA-256 command identities include saga id, instance id, next version and original
effect ordinal. State CAS, correlation, history, outbound intents and hashed inbound marker share
one commit. Failed work retains retry eligibility; committed replay writes nothing. The marker
applies only to this protocol.

Apply the compiled `ns_sagas` Drizzle space migrations before selecting the `database` backend.
Configure the generic relay's worker sink topic map with the same selected definition id; routing
is explicit host policy. The relay handles leases, bounded retries, drain, checked receipts and
settlement. Delivery is at least once; one effective application additionally requires durable
worker idempotency. [Send saga commands to the workers service](/services-sdk/command-relay/#send-saga-commands-to-the-workers-service)
shows the whole composition.

### Installed outbox schema and PostgreSQL retention

Installing the sagas plugin contributes the `ns_sagas` Drizzle database space, which owns
`saga_runtime_state`, `saga_runtime_transition`, `saga_runtime_correlation`,
`saga_runtime_command_applied_key`, `saga_instances`, and `netscript_command_outbox` together with
reviewed PostgreSQL `CHECK` constraints and partial due indexes.

Run the normal application migration workflow after installation:

```sh
netscript db migrate --db postgres
```

For bounded PostgreSQL cleanup of both `netscript_command_outbox` and
`saga_runtime_command_applied_key`, use `createPostgresSagaCommandRetention` from
`@netscript/plugin-sagas-core/stores` with the `transactions` of `createPostgresCommandClient`. Pass
`schema` for tables outside the `search_path` of the connection:

```ts
import { loadConfig } from '@netscript/config';
import {
  createPostgresSagaCommandRetention,
  type SagaCommandRetentionCursor,
} from '@netscript/plugin-sagas-core/stores';
import { nsSagasSpace } from '@netscript/plugin-sagas/database/postgres';
import type {
  PostgresCommandClient,
  TransactionClientPort,
} from '@netscript/database/commands/postgres';

declare const root: TransactionClientPort<PostgresCommandClient>;
declare function loadRetentionCursor(): Promise<SagaCommandRetentionCursor | undefined>;
declare function saveRetentionCursor(cursor: SagaCommandRetentionCursor | undefined): Promise<void>;

const config = await loadConfig();
const completedRetentionDaysBySaga: Record<string, number> = {};
for (const group of config.sagas?.groups ?? []) {
  for (const saga of group.sagas) {
    completedRetentionDaysBySaga[saga.id] = group.retention?.completedDays ?? 7;
  }
}
const retention = createPostgresSagaCommandRetention(root, {
  transactionTimeoutMs: 5000,
  schema: nsSagasSpace.namespace,
  completedRetentionDaysBySaga,
});
const page = await retention.prune({
  now: new Date(),
  limit: 50,
  cursor: await loadRetentionCursor(),
});
await saveRetentionCursor(page.nextCursor);
```

Only published or terminal rows strictly older than the retention window are deleted. Pending work
and any row with a lease survive, including an expired lease. Applied keys expire only for
`completed`, `failed`, `cancelled`, or `compensated` canonical state. Each call examines and
deletes at most `limit` rows per family (1–100) using primary-key cursors so retained rows do not
block progress.

| Symbol | Kind | Description |
| --- | --- | --- |
| `createPostgresSagaCommandRetention` | function | Compose bounded PostgreSQL outbox and atomic replay cleanup. |
| `PostgresSagaCommandRetentionOptions` | type alias | Finite transaction deadline, optional `schema`, and default/per-saga/outbox windows. |
| `PostgresSagaCommandRetention` | interface | Explicit-clock `prune` page operation with cancellation. |
| `SagaCommandRetentionCursor` | type alias | Progress across both primary-key scans. |
| `SagaCommandRetentionResult` | type alias | Per-family scanned/deleted counts and the next cursor. |
| `CommandOutboxRetentionResult` | type alias | Shared outbox page result re-exported from the database contract. |

## KV retention

Topic groups declare `retention.completedDays` (default 7) and `retention.archiveToDb` (default
false). Open `pending`, `running`, and `compensating` instances retain canonical state,
correlations, transition history, applied replay keys, and the KV query projection until they become
terminal. `activeDays` is a legacy active-window hint; it does not expire live replay data.

Terminal `completed`, `failed`, `cancelled`, and `compensated` instances expire after
`completedDays`, measured from the terminal timestamp. Canonical state, forward and reverse
correlations, new terminal transitions, and `saga_instances` query documents use KV `expireIn`. The
saga service applies the same deadline to earlier transitions and applied keys in atomic pages of at
most 10 entries (12 checks and 11 mutations including state and cursor), conservatively bounded for
Deno KV's mutation byte budget even for full-size values. A persistent `sagas/retention` cursor
resumes that work after restart and is deleted once all history has received its TTL. Low-level
`KvSagaStore` callers must drive `cleanupRetention()`; it returns whether work remains. The shipped
durable runtime drains backlog without a polling delay, backs off from 100 ms to 30 seconds while
idle, and logs/retries transient sweep failures with exponential backoff. Retention failures do not
prevent runtime startup. A backlog can delay migration of historical keys, so backend expiry alone
is guaranteed only after their terminal deadline has been assigned. No API read or owner app session
drives cleanup.

Transport reservations already use their separate deduplication TTL. With a KV query projection,
`archiveToDb: true` explicitly enables the optional database archive for that saga group and
requires a host Drizzle `ns_sagas` space handle. The default `archiveToDb: false` skips it, keeping
KV-only installs DB-free. With `Sagas.Projection.Backend: database`, the Drizzle `saga_instances`
projection remains required runtime state so `listInstances`, `getInstance`, and stream hydration
stay populated independently of archival.

> [!IMPORTANT]
> `KvSagaAppliedKeyStore.activeTtlMs` is deprecated and no longer expires open replay markers.
> Configure `completedRetentionDays` to match the canonical terminal window instead. Markers survive
> open instances and receive their deadline only after terminal state.

### Scheduled cascades

The default saga runner stores new scheduled cascades in the existing KV polling queue under
`queue:pending/sagas-scheduled`; ready messages still use the configured delivery provider. Each
scheduled cascade carries its originating durable instance id separately from the destination
correlation. Pending, running, and compensating instances keep their timers. Terminal transitions,
including `sagaComplete()` alongside `schedule()`, still enqueue follow-ups. Timers remain eligible
for delivery until the origin's `completedAt` (or terminal `updatedAt`) plus `completedDays`
deadline, regardless of their destination. After that deadline, or once canonical state has expired,
pending and due timers are cancelled. `SagaQueueScheduler.retentionDrops` counts every successful
pending key deletion and every due-message drop; lost CAS races do not increase it. A cancellable
scheduler binds canonical state and its retention policy before startup; the existing background
retention loop inspects at most 101 pending keys and cancels at most 100 per pass. A persistent
queue cursor resumes across restart and prevents an active prefix from starving terminal cleanup.
Cancellation uses per-key CAS, so it does not remove a concurrently rewritten message. Backlog is
drained without an idle delay; idle and failure waits use the existing 100 ms to 30 second backoff.
Cleanup requires no API read or owner session. Due timers check canonical state before forwarding to
the delivery queue; an already forwarded/in-flight delivery remains subject to the engine's existing
terminal checks.

### Custom schedulers

Custom runner delivery queues preserve their existing native-delay behavior unless the host supplies
`scheduledQueue` with the `cancelPending` capability. Low-level `SagaQueueScheduler` callers supply
that queue, bind the canonical store with matching `completedRetentionDays`, and drive
`cleanupRetention()`. Without a bound store or cancellation capability, startup logs a warning and
uses the ready queue's native delays. This preserves injected-engine and custom-factory runner
configurations. Cleanup before binding returns false; a second start is rejected. The independent
core `SagaScheduler` uses `KvSagaSchedulerStore` from `./stores` for bounded retention. Bind
canonical state and the matching `completedRetentionDays` policy before startup; low-level callers
drive `cleanupRetention()` from a background service loop. The shipped durable runtime drives this
hook for an injected scheduler. A pass inspects at most ten records and persists its cursor across
restart. Pending, claimed, dispatched, and failed records receive KV TTL anchored to the origin's
terminal deadline; expired scoped records are deleted with CAS. Open instances and all unscoped
records, including new schedules without an origin, survive without TTL. Due delivery checks
canonical origin state; missing state cancels scoped records. Replay keyed by origin, message
idempotency key (or message id), and scheduled time does not renew the deadline or replace outcomes.
Unkeyed schedules have distinct identities. Claim leases recover after 30 seconds; stale claim
outcomes cannot replace newer claims or recreate deleted records. The host owns the KV adapter and
injects the same clock into scheduler and adapter. A time-ordered due index honors the caller's
batch limit and atomically re-keys claims to their lease deadline; retained outcomes never delay due
work. Adapter-private claim tokens survive deadline updates, and empty claims make no KV writes.
Custom stores need the optional cancellation and cleanup capabilities when binding retention. All
core schedulers, including unbound ones, use content-hashed replay identities; unbound schedulers do
not enforce originating-instance retention. No database archive or app read drives this path. KV
canonical reads are batched in native pages of at most ten keys. Only explicitly scoped new messages
are cancellation candidates; legacy unscoped queue messages and native-provider delayed entries need
separate migration.

> [!WARNING]
> Terminal records written before the retention policy was installed need a migration or backfill.
> Only new scoped delayed messages are cancelled; legacy saga/trigger terminal records, new and
> legacy unscoped schedules, and native-provider delayed messages are not covered.

## Discovery metadata

The `@netscript/plugin-sagas-core/discovery` entrypoint (`./src/builders/discovery.ts`) exports
`NETSCRIPT_CONTRIBUTION_BUILDERS`. Pass these immutable patterns through the plugin SDK
`additionalBuilders` option. The CLI composes first-party metadata before walking the project, so
single-plugin updates succeed regardless of workers/streams order.

## Next steps

- [`@netscript/plugin-sagas`](/reference/sagas/): the deployable plugin that binds this core to a
  NetScript host.
- [`@netscript/plugin-workers-core`](/reference/plugin-workers-core/): the worker primitives the
  `integration/workers` helpers dispatch to.
- [`@netscript/plugin-streams-core`](/reference/plugin-streams-core/): the producer behind the
  projected instance stream.
