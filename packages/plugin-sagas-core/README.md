# @netscript/plugin-sagas-core

[![JSR](https://jsr.io/badges/@netscript/plugin-sagas-core)](https://jsr.io/@netscript/plugin-sagas-core)
[![CI](https://github.com/rickylabs/netscript/actions/workflows/ci.yml/badge.svg)](https://github.com/rickylabs/netscript/actions/workflows/ci.yml)
[![Docs](https://img.shields.io/badge/docs-rickylabs.github.io-blue)](https://rickylabs.github.io/netscript/)

**The reusable saga core for NetScript: a fluent DSL for durable, multi-step workflows plus runtime
ports, a native engine, durable transports, and deterministic testing primitives.**

Sagas are the honest answer to distributed transactions: a sequence of steps, each with a
compensation, driven by messages that may arrive twice or out of order. This package gives you the
whole discipline as code. `defineSaga` builds a frozen, typed definition (state, handlers,
compensations, signals, queries), and `createSagaRuntime` drives it through explicit ports for
storage, transport, clock, and idempotency. Nothing is global: applications inject their own
durability, and tests inject deterministic in-memory doubles.

This is the core the deployable [`@netscript/plugin-sagas`](https://jsr.io/@netscript/plugin-sagas)
plugin binds to a NetScript host; use it directly for custom hosts, libraries, and tests.

## Why teams use it

- **A fluent, typed saga DSL**: `defineSaga(id).state().on().build()` produces a frozen
  `SagaDefinition`; handlers return cascaded effects via `send`, `schedule`, `sagaComplete`,
  `sagaFail`, and `sagaCompensate`.
- **At-least-once, exactly-applied**: idempotency keys reserve a message target before delivery and
  record applied `(instanceId, key)` pairs, so duplicates return `alreadyApplied` instead of
  re-running effects.
- **Compensation as a first-class handler**: `.compensate()` registers the unwind path next to the
  forward path, and `sagaCompensate` triggers it from any handler.
- **Signals and queries**: `defineSignal` and `defineQuery` give running instances a typed
  interaction surface beyond their event stream.
- **Durable transports and stores included**: `./transports` ships Redis Streams and Garnet LIST
  delivery adapters; `./stores` exposes the store port behind a stable subpath so persistent
  backends stay out of the root barrel.
- **Deterministic testing**: `./testing` ships in-memory stores, a controllable clock, and a
  runtime helper, so saga logic is unit-testable with no infrastructure.

## Architecture

```mermaid
flowchart LR
    D["defineSaga(...)<br/>handlers · compensations<br/>signals · queries"] --> R["createSagaRuntime()<br/>engine · scheduler · compensator"]
    R --> P["Injected ports<br/>store · bus · clock · idempotency"]
    P --> T["Transports<br/>Redis Streams · Garnet LIST"]
    P --> Mem["In-memory doubles<br/>(deterministic tests)"]
    R --> FX["Cascaded effects<br/>send · schedule · compensate"]
```

## Install

```bash
deno add jsr:@netscript/plugin-sagas-core@<version>
```

Pin `<version>` to match your installed CLI; bare `jsr:@netscript/*` specifiers do not resolve on
the pre-release line.

## Quick example

Author a saga with the fluent DSL:

```typescript
import { defineSaga, sagaComplete, send } from '@netscript/plugin-sagas-core';

type RegistrationState = { status: 'pending' | 'welcoming' | 'done' };
type UserRegistered = { userId: string; email: string };

const registrationSaga = defineSaga('user-registration')
  .state<RegistrationState>({ status: 'pending' })
  .on<'UserRegistered', UserRegistered>('UserRegistered', (saga, event) => {
    saga.state.status = 'welcoming';
    return [
      send('WelcomeEmailRequested', { email: event.payload.email }, {
        idempotencyKey: `welcome:${event.payload.userId}`,
      }),
    ];
  })
  .on('WelcomeEmailSent', (saga) => {
    saga.state.status = 'done';
    return [sagaComplete()];
  })
  .build();

console.log(registrationSaga.id); // "user-registration"
```

Then register definitions with the native runtime and start it:

```typescript
import { defineSaga } from '@netscript/plugin-sagas-core';
import type { SagaDefinition, SagaState } from '@netscript/plugin-sagas-core';
import { createSagaRuntime } from '@netscript/plugin-sagas-core/runtime';

const definition = defineSaga('order-audit')
  .state<SagaState>({})
  .on('orders.created', () => [])
  // Registration takes the widened definition shape.
  .build() as SagaDefinition;

const runtime = createSagaRuntime();
await runtime.register([definition]);
await runtime.start();
await runtime.stop('example complete');
```

For the started single-point form, use `startSagas({ definitions })` from
`@netscript/plugin-sagas-core/presets`; the returned `runtime` accepts `publish()` immediately and
the returned `shutdown()` owns teardown. Low-level `createSagaRuntime()` remains explicit about
`register()` and `start()`. A definition that emits `schedule()` requires a scheduler in a low-level
composition; the scaffolded plugin runner supplies its queue-backed scheduler.

Reserve a signal and a query, register a compensation, and fail explicitly when an event cannot be
applied:

```typescript
import { defineQuery, defineSaga, defineSignal, sagaFail } from '@netscript/plugin-sagas-core';

type OrderState = { total: number; cancelled: boolean };

const CancelOrder = defineSignal<{ reason: string }>('CancelOrder');
const OrderTotal = defineQuery<number>('OrderTotal');

const orderSaga = defineSaga('order')
  .state<OrderState>({ total: 0, cancelled: false })
  .on<'ItemAdded', { price: number }>('ItemAdded', (saga, event) => {
    saga.state.total += event.payload.price;
    return [];
  })
  .compensate<'ItemAdded', { price: number }>('ItemAdded', (saga, event) => {
    saga.state.total -= event.payload.price;
    return [];
  })
  .onSignal(CancelOrder, (saga, payload) => {
    saga.state.cancelled = true;
    return [sagaFail(payload.reason)];
  })
  .onQuery(OrderTotal, (saga) => saga.state.total)
  .build();
```

## Telemetry contract

Inject `SagaInstrumentation` through `createSagaRuntime({ native: { instrumentation } })`; the
composition root gives the engine, bridge, and compensator the same instance. Saga operations emit
these spans:

When `createNativeBus` receives a prebuilt `native.engine` without an `instrumentation` option, the
bridge uses its own noop instrumentation instance; pass the same instrumentation explicitly when the
prebuilt engine and bridge must share telemetry.

| Span                      | Runtime owner | Meaning and outcomes                                                                                       |
| ------------------------- | ------------- | ---------------------------------------------------------------------------------------------------------- |
| `saga.handle`             | Engine        | Handler execution; `success` or `error`                                                                    |
| `saga.cascade.send`       | Bus bridge    | Downstream internal-message dispatch; `success` or `error`                                                 |
| `saga.cascade.schedule`   | Bus bridge    | Scheduler persistence call; `success` or `error`                                                           |
| `saga.cascade.spawn`      | Bus bridge    | Defensive rejected attempt; **error-only** because child-saga lifecycle is unsupported                     |
| `saga.cascade.compensate` | Compensator   | Registered compensation execution; `success`, missing-handler `skipped`, or `error`                        |
| `saga.cascade.complete`   | Engine        | Participation of a complete effect in transition resolution; outcome follows the resolved persisted status |

Every engine-originated saga span carries `netscript.correlation.id`, the cross-plane convention
exported as `NetScriptCorrelationAttributes.CORRELATION_ID` by `@netscript/telemetry/attributes`,
plus the saga-domain `netscript.saga.correlation_key`. The message's `correlationId` wins for the
cross-plane ID, then its `correlationKey`; a saga's `.correlate()` rule wins for the domain key. Cascade spans consume
those two engine-selected values unchanged. Explicit W3C trace context makes each cascade span a
direct child of the operation that produced it, including compensation-generated cascades.

For scheduled child messages, an explicit child `correlationKey` wins. When the child omitted one,
it receives the upstream cross-plane ID, or the key of the scheduling instance if the published
message carried a `correlationId` of its own. The current `send()` DSL has no child-correlation option,
so the bridge leaves the nested message's domain key unset and supplies the upstream cross-plane ID
to the engine separately. A rule-less downstream saga therefore retains its existing
`<sagaId>:<type>` domain identity while its spans remain joined to the upstream operation.

`saga.cascade.complete` is emitted whenever a handler returns a complete effect, including a
storeless runtime. Its `netscript.saga.status` is the resolved persisted status, not a success flag.
For mixed terminal effects it can be `failed` or `compensating`; the span also records whether the
complete effect supplied a result.

Direct `SagaCompensator` callers may omit the optional correlation and parent fields for source
compatibility. The compensator does not invent fallbacks from the message, a correlation rule, or a
default. A missing handler is observable as `skipped`; a registered handler without an
engine-resolved `correlationKey` fails validation. **Behavior change:** direct callers that invoke a
registered compensation handler without that key now receive `SAGA_VALIDATION_FAILED`. This
no-fallback rule applies to correlation and span parenting; when no instrumentation span context
exists, the compensation handler still sees the handled message's existing
`traceparent`/`tracestate` for backward compatibility.

## Public surface

| Entry                     | What it gives you                                                                                          |
| ------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `.`                       | The saga DSL: `defineSaga`, `defineSignal`, `defineQuery`, and the cascaded-effect helpers                 |
| `./runtime`               | `createSagaRuntime`: engine, scheduler, and compensator                                                   |
| `./ports`                 | `SagaStorePort`, `SagaBusPort`, `SagaClockPort`, `SagaIdempotencyPort`, and siblings                       |
| `./transports`            | Redis Streams and Garnet LIST delivery adapters                                                            |
| `./stores`                | The durable store port behind a stable subpath                                                             |
| `./middleware`            | Hono saga middleware and SSE event middleware                                                              |
| `./integration/workers`   | Explicit workers-port helpers for jobs and tasks (`triggerJob`, `triggerTask`); `send()` does not use them |
| `./integration/publisher` | The `SagaPublisherPort` boundary                                                                           |
| `./contracts/v1`          | The versioned saga API contract                                                                            |
| `./presets`               | Started `startSagas` / `startSagaHandlers` composition helpers                                             |
| `./testing`               | In-memory stores, controllable clock, runtime test helper                                                  |

The always-current symbol list is
[`deno doc jsr:@netscript/plugin-sagas-core@<version>`](https://jsr.io/@netscript/plugin-sagas-core/doc)
(pin `<version>` on the pre-release line, as above).

## Permissions

- **DSL, domain, ports, contracts, in-memory stores, and `./testing`:** run in memory and require no
  Deno permissions.
- **Durable stores and transports (`./stores`, `./stores/backends`, `./transports`, `./discovery`):**
  require `--allow-net` for Redis/Garnet or database hosts, `--allow-env` for Aspire discovery and
  connection variables, and `--unstable-kv` when using Deno KV stores.

## Docs

- **Sagas reference** (the sagas family surface):
  [rickylabs.github.io/netscript/reference/sagas/](https://rickylabs.github.io/netscript/reference/sagas/)
- **Durable Workflows** (durability, retries, and DLQ behavior):
  [rickylabs.github.io/netscript/durable-workflows/](https://rickylabs.github.io/netscript/durable-workflows/)
- **Checkout saga tutorial** (build a multi-step saga end to end):
  [rickylabs.github.io/netscript/tutorials/storefront/04-checkout-saga/](https://rickylabs.github.io/netscript/tutorials/storefront/04-checkout-saga/)
- **API docs on JSR**:
  [jsr.io/@netscript/plugin-sagas-core/doc](https://jsr.io/@netscript/plugin-sagas-core/doc)

## Compatibility

The DSL and definitions are plain TypeScript, importable anywhere. The durable transports require
their backing infrastructure (Redis or Garnet) and
[the pinned workspace Deno version](https://github.com/rickylabs/netscript/blob/next/.github/toolchain.env);
the in-memory defaults and
testing surface run with zero permissions.

## License

Apache-2.0. See [LICENSE](https://github.com/rickylabs/netscript/blob/main/LICENSE). Published to
JSR with cryptographically verified provenance.

## Checked command relay sink

`./integration/commands` exports `createSagaCommandOutboxSink`. Supply an existing
`SagaPublisherPort` at composition and register the returned sink with the service relay. It calls
`publishSagaOrThrow` after the local command commit, forwards the stable outbox id as
message/idempotency identity, and propagates correlation and W3C fields. Only a checked accepted
receipt with matching message type and valid time settles the relay; rejected, unavailable or
malformed responses leave the row unpublished. No queue or relay is added. Cancellation is
cooperative before/after the awaited publisher because this port has no signal parameter; the
supplied publisher owns its transport timeout. Publication followed by a crash before local
settlement permits redelivery; downstream processing must be idempotent.

```ts
import {
  createSagaCommandOutboxSink,
  type SagaPublisherPort,
} from '@netscript/plugin-sagas-core/integration/commands';
declare const publisher: SagaPublisherPort;
const sink = createSagaCommandOutboxSink({ id: 'sagas', publisher });
```

## Atomic saga-to-worker commands

Ordinary transition handlers can return `workerJobEffect(selectedJob, payload, route)` or
`workerTaskEffect(selectedTask, payload, route)` from `./integration/workers`. Select
`.durableWorkerCommands()` on the saga definition. These effects are pure declarations; existing
`send()` remains an internal saga-message cascade. Worker effects are unavailable in compensation or
nested scheduled cascades. A task used here requires `.payload(selectedRuntimeSchema)`; the legacy
type-only task overload remains available for ordinary task execution.

The selected schema validates detached bounded JSON before any transition write. Schema
transformations that change canonical payload identity are refused. Command identities use the saga
id, instance id, next version and original handler-effect ordinal. The producer forwards correlation
and W3C context into the existing command outbox. Configure C5's worker sink topic map with the same
selected job/task id as the effect; destination/topic are host-owned routing policy.

`MemorySagaStore` supplies the atomic transition/replay contract for deterministic tests.
`createDrizzlePostgresSagaTransitionStore` (and the multi-dialect Drizzle store dispatchers in
`@netscript/plugin-sagas`) supply SQL persistence across the compiled `ns_sagas` Drizzle space.
State, correlation, history, command intents and the hashed inbound marker commit or roll back
together. A failed transition can retry its inbound key; a committed replay writes nothing.
Existing KV stores refuse durable worker commands before handler or store work; they retain their
ordinary saga behavior.

Migrate the shipped `ns_sagas` Drizzle space from `@netscript/plugin-sagas/database/<dialect>`
before selecting the SQL backend; production construction performs no DDL. The marker covers
canonical saga transitions and does not implement general transport idempotency parity. Deleting a
saga instance retains committed outbox commands and replay markers for their independent delivery
lifetime. The host owns provider connections and shutdown.

Use the C5 command relay and its checked worker receipt sink for delivery. Delivery is at least
once; exactly once effective application additionally requires durable downstream idempotency. The
saga package adds no relay timer, leasing, retry or settlement loop. Worker progress continues
through the native durable execution stream; worker completion uses `publishSagaOrThrow()`.

## PostgreSQL command retention

The sagas plugin contributes the `ns_sagas` Drizzle space (including `netscript_command_outbox` and
`saga_runtime_command_applied_key`) with native PostgreSQL CHECK constraints and partial due-work
index predicates.

Use `createPostgresSagaCommandRetention` from `@netscript/plugin-sagas-core/stores` in the
background retention job. Pass the `transactions` of `createPostgresCommandClient`, a finite
`transactionTimeoutMs`, the `schema` of the tables (`nsSagasSpace.namespace` from
`@netscript/plugin-sagas/database/postgres`), and the saga groups' completed-days policy as
`completedRetentionDaysBySaga` (seven-day default), persisting `nextCursor` between invocations.
Each page examines/deletes at most 100 rows per family. Pending/leased outbox records and active
saga markers survive; terminal marker age starts at completion, and deletion rechecks fresh state.
Keep canonical state until replay markers are gone. The shared outbox window defaults to the
longest configured saga window.

See the [schema, migration and cursor recipe](https://rickylabs.github.io/netscript/reference/plugin-sagas-core/#installed-outbox-schema-and-postgresql-retention).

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
`archiveToDb: true` explicitly enables the optional Drizzle database archive for that saga group
and requires a host Drizzle `ns_sagas` space. The default `archiveToDb: false` skips it, keeping
KV-only installs DB-free. With `Sagas.Projection.Backend: database`, the SQL query projection
remains required runtime state so `listInstances`, `getInstance`, and stream hydration stay
populated independently of archival.

Migration: `KvSagaAppliedKeyStore.activeTtlMs` is deprecated and no longer expires open replay
markers. Configure `completedRetentionDays` to match the canonical terminal window instead. Markers
survive open instances and receive their deadline only after terminal state.

The independent core `SagaScheduler` uses `KvSagaSchedulerStore` from `./stores` for durable
scheduled records. Bind canonical state with `bindRetentionStore(store, { completedRetentionDays })`
before startup, and drive `cleanupRetention()` from a background service loop. The shipped durable
runtime already drives that hook for an injected scheduler. Match the scheduler policy to the
canonical store's policy. Each pass inspects at most ten records, persists its cursor, and assigns
KV TTL or deletes records after the origin's terminal deadline. All scheduler outcomes (pending,
claimed, dispatched, failed) share that deadline. Open instances and all unscoped records, including
new schedules without an origin, remain durable without TTL. Due delivery checks canonical origin
state before forwarding; missing canonical state cancels explicitly scoped records. Replay
identified by origin, message idempotency key (or message id), and scheduled time cannot overwrite
existing outcomes or renew a deadline. Unkeyed schedules receive distinct identities. CAS
cancellation preserves concurrent rewrites, expired claims recover after a 30-second lease, and late
outcomes cannot recreate deleted records. A time-ordered due index honors the caller's batch limit
and moves claims to their lease deadline atomically with the record; retained outcomes never delay
due work. Claim tokens stay private to the adapter; settlement and cancellation use its returned
claim snapshot. Empty claims make no KV writes. The host owns the KV adapter and injects the same
clock into scheduler and adapter.

```ts
import { DenoKvAdapter } from '@netscript/kv';
import { SagaScheduler } from '@netscript/plugin-sagas-core/runtime';
import { KvSagaSchedulerStore, KvSagaStore } from '@netscript/plugin-sagas-core/stores';
import type { SagaClockPort } from '@netscript/plugin-sagas-core/ports';

declare const clock: SagaClockPort;
await using kv = new DenoKvAdapter(await Deno.openKv(':memory:'));
const canonical = new KvSagaStore({ kv, now: () => clock.now(), completedRetentionDays: 7 });
const scheduler = new SagaScheduler({
  clock,
  store: new KvSagaSchedulerStore({ kv, now: () => clock.now() }),
  dispatch: async () => {}, // Supply the host's delivery port.
});
scheduler.bindRetentionStore(canonical, { completedRetentionDays: 7 });
await scheduler.start();
await scheduler.cleanupRetention(); // The background host drains pages and backs off when idle.
await scheduler.stop();
```

Custom scheduler stores retain their existing API; binding canonical retention requires their
optional `cancel` and `cleanupRetention` capabilities. All core schedulers, including unbound ones,
use content-hashed replay identities; unbound schedulers do not enforce originating-instance
retention. This core store does not archive to a database. Retention does not cover unscoped
schedules or delayed entries held by a native queue provider. To assign deadlines to terminal
records written before retention was enabled, follow
[Backfill legacy KV runtime retention](https://github.com/rickylabs/netscript/blob/main/docs/operations/kv-runtime-retention-backfill.md).

## Discovery metadata

`@netscript/plugin-sagas-core/discovery` exports immutable `NETSCRIPT_CONTRIBUTION_BUILDERS`
patterns for the plugin SDK `additionalBuilders` option. `defineSaga` → `sagas`, `defineSignal` →
excluded (no independent contribution id), `defineQuery` → excluded (no independent contribution
id). The CLI composes first-party metadata before walking the project, independently of plugin
update order.

### Atomic applied keys and transition persistence

Every configured native saga store must implement `SagaTransitionCommitPort` with atomic state
and replay support (`isSagaAtomicStore`). The engine commits the applied digest, next envelope,
correlation ownership and transition history together **after** a handler succeeds. A handler error,
failed write or process kill before that commit leaves the message eligible for redelivery. A
committed key makes redelivery a no-op; concurrent writers still arbitrate through the atomic
version check. Handlers must remain pure because an uncommitted handler can run again.

`KvSagaStore` supports this protocol over persisted Deno KV and Redis. Its committed digests live
under a separate nested namespace within the existing `applied` retention family. Legacy bridge
reservations and raw applied-key records are ignored by stored sagas, including after an upgrade.
Open-instance digests remain durable; terminal digests follow the configured completed retention.

KV stores advertise `transitionOutbox: 'unsupported'` and reject worker-command intents before
writing any rows. `isSagaTransitionStore` remains the stricter worker-command capability; use the
Drizzle `ns_sagas` transition store in `@netscript/plugin-sagas` for atomic worker commands. Custom
stores must migrate to the atomic commit contract before registration. Projection and recording
decorators preserve their delegate's exact guarantees.

Scheduled and cascaded effects dispatch after the transition commit. A crash between the commit and
the dispatch can lose them, because redelivery of a committed message does not run its cascades
again. `SagaOutboxPort` is the reserved port for committing those effects with the state.

## Ordered observation feed

`KvSagaEventFeed` from `@netscript/plugin-sagas-core/adapters` provides the API's portable KV
observation journal. It retains the latest 256 events in 256 slots plus one head key. The first
append onto an absent head creates an epoch; later appends inherit that epoch through an atomic
compare-and-set. Successful commits define order, and stable `epoch:sequence` ids survive API
restarts while KV survives.

Publish observations with `feed.append(event, { signal })`. A subscription uses the host's KV and
cancellation signal; save each printed data id if you need to resume later:

```typescript
import type { WatchableKv } from '@netscript/kv';
import { KvSagaEventFeed } from '@netscript/plugin-sagas-core/adapters';

async function printSagaEvents(
  kv: WatchableKv,
  signal: AbortSignal,
  afterId?: string,
): Promise<void> {
  const feed = new KvSagaEventFeed(kv);
  for await (const item of feed.subscribe({ afterId, signal })) {
    if (item.type === 'event') {
      console.log(item.id, item.event);
    }
  }
}
```

Without `afterId`, subscriptions start live after their ready barrier, and the ready item carries the
id at which they start, unless the journal is empty. With a retained id, they replay later events
then continue live, and the ready item carries no id. Each reader has its own
cursor; reading never removes another reader's history. Falling behind the global 256-event window
raises `SagaEventFeedError` with reason `history-lost`; malformed or future ids raise
`invalid-cursor`. Obtain a fresh application snapshot before subscribing without the old cursor.
Cancellation closes only the subscription, leaving the host's KV open. This observation journal
is separate from durable saga runtime acceptance and follows the configured KV's durability.

The feed requires native atomic compare-and-set and fixed-key watch support. It reads directly
addressed slots and performs no keyspace scan or polling loop. Concurrent successful commits define
publish order across feed instances; invocation start order is not guaranteed. A slow reader keeps
at most 256 records locally and receives an explicit gap if it is overtaken.

Import `SagaEventFeedError` from `@netscript/plugin-sagas-core/domain`. Its `reason` is
`invalid-cursor`, `history-lost`, or retryable `unavailable`; known history bounds are returned as
`oldestId` and `latestId`. A cursor from another epoch or a reset store is a history gap. An id
beyond the current head is invalid. The oldest retained event's predecessor remains a valid replay
cursor. The fixed retention count covers all events, including those filtered out by an HTTP
subscription, and adds no TTL or background pruning. Each event follows the backend's per-value
size limit.

Only explicit CAS conflicts retry, up to 64 attempts. A failed or aborted native commit may already
have succeeded, so append does not blindly retry it. Runtime acceptance precedes the API's event
append; observation and saga execution are separate commits. A failed append is logged and traced,
and the HTTP publication still answers with the acceptance. A retry with the same idempotency key
runs the saga once and can append a separate notification. Readers can deduplicate replayed
notifications by their stable event id.

The journal uses the versioned `['saga', 'event-feed', 'v1']` prefix. Legacy random-key history and
per-connection numeric ids have no reconstructible global order. During upgrade, drain old API
instances and clear saved subscription cursors; start a fresh subscription. The feed neither scans
nor migrates the legacy prefix. Obsolete legacy keys can be removed separately through the host's
KV maintenance path; the 257-key bound applies to the new journal only.
