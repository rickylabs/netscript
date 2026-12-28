---
layout: layouts/base.vto
title: Durable sagas
templateEngine: [vento, md]
order: 1
---

# Durable sagas

A durable saga is a message-driven state machine whose state survives a process crash. One fluent
builder defines the saga; the runtime persists it to a durable store, and the **sagas plugin** serves
it on its assigned port.

In the [storefront checkout saga](/tutorials/storefront/04-checkout-saga/), payment capture succeeds,
fulfillment fails and the process restarts between those steps. The saga persists the intermediate
state and declares the refund as compensation. Recovery reads the persisted state.

{{ comp.diagram({
  src: "/assets/diagrams/saga-state-machine.svg",
  alt: "Saga state machine: an event advances the saga through typed states, a compensation branch unwinds a failed step, and every transition checkpoints to a kv or database store.",
  caption: "A saga is a state machine. Each inbound message runs a handler that mutates typed state and returns an effect ledger (advance, complete, fail, compensate); the runtime checkpoints state between messages to the durable store (kv or database) so an instance survives a crash."
}) }}

## Saga state model {#what-it-is}

A saga pairs a typed state object with one handler per message type. Each handler advances state and
returns an effect ledger. The runtime persists state between messages so an instance that is
mid-flight when the process restarts resumes where it left off. A background job is a single
idempotent unit; a saga correlates many messages into one long-running instance and declares
compensation, the undo of an already-applied step. The
{{ comp.xref({ key: "explain:durable-workflows" }) }} explains why state must outlive the process.

| You need | Import from |
| --- | --- |
| The fluent builder and effect helpers | `@netscript/plugin-sagas-core` |
| The config-time companion, `defineSagaConfig` | `@netscript/plugin-sagas-core/config` |
| The durable runtime factory `createDurableSagaRuntime` and the HTTP publisher `createSagaPublisher` | `@netscript/plugin-sagas/runtime` |

Install streams with `netscript plugin install streams`, then add sagas with
`netscript plugin install @netscript/plugin-sagas`. It installs at
`plugins/sagas/`, and `netscript.config.ts` references it as `./plugins/sagas/mod.ts`. For
local-source contributor samples inside the NetScript monorepo, run
`deno run -A packages/cli/bin/netscript-dev.ts plugin install saga --name sagas --samples`.

## Minimal example: an order saga with compensation

This saga defines typed state, three `.on(...)` handlers and a `.compensate(...)` branch that
unwinds a charged payment when fulfillment fails. It records workflow state and consumes worker
results; it does not use `send(...)` to address a service or job. The failure path returns
`sagaCompensate(...)`; the engine runs the matching compensation handler, records cancellation and
fails the instance.

```ts
// plugins/sagas/order-saga.ts
import {
  defineSaga,
  sagaComplete,
  sagaCompensate,
  sagaFail,
} from '@netscript/plugin-sagas-core';

// The state is the source of truth that survives across messages and crashes.
type OrderState = Readonly<{
  status: 'awaiting-payment' | 'awaiting-fulfillment' | 'completed' | 'cancelled';
  orderId?: string;
  paymentId?: string;
}>;

type OrderPlaced = Readonly<{ orderId: string }>;
type PaymentCaptured = Readonly<{ orderId: string; paymentId: string }>;
type FulfillmentFailed = Readonly<{ orderId: string; reason: string }>;

export const orderSaga = defineSaga('order-saga')
  // Durability tier: where the runtime checkpoints state between messages.
  .durability('t1')
  // Typed initial state, seeded once at instance creation.
  .state<OrderState>({ status: 'awaiting-payment' })
  // Handler 1: record the workflow. A trigger enqueues payment work separately.
  .on<'OrderPlaced', OrderPlaced>('OrderPlaced', (saga, event) => {
    saga.state = { ...saga.state, orderId: event.payload.orderId };
    return [];
  })
  // Handler 2: payment captured. Advance toward fulfillment.
  .on<'PaymentCaptured', PaymentCaptured>('PaymentCaptured', (saga, event) => {
    saga.state = {
      ...saga.state,
      status: 'awaiting-fulfillment',
      paymentId: event.payload.paymentId,
    };
    return [];
  })
  // Handler 3: fulfillment failed AFTER we charged. Request the compensation branch.
  .on<'FulfillmentFailed', FulfillmentFailed>('FulfillmentFailed', (saga, event) => {
    return [sagaCompensate({ type: 'FulfillmentFailed', payload: event.payload }, event.payload.reason)];
  })
  // Compensation: record cancellation, then fail the instance.
  .compensate<'FulfillmentFailed', FulfillmentFailed>('FulfillmentFailed', (saga, event) => {
    saga.state = { ...saga.state, status: 'cancelled' };
    return [sagaFail(`order ${event.payload.orderId} unfulfilled: ${event.payload.reason}`)];
  })
  .build();

export default orderSaga;
```

{{ comp callout { type: "important", title: "Compensation is a branch and an effect" } }}
<code>.compensate(eventType, handler)</code> registers an undo handler keyed by message type, and a running handler routes into it by returning <code>sagaCompensate(message, reason?)</code>. The undo logic lives in the <code>.compensate()</code> handler, not inline in the forward path. Every outcome, including <code>sagaComplete</code>, <code>sagaFail</code>, <code>send</code> and <code>schedule</code>, is a named effect returned from a handler, never a fall-through. <code>spawn()</code> is reserved, and calling it throws <code>SAGA_NOT_IMPLEMENTED</code>.
{{ /comp }}

`createDurableSagaRuntime(...)` installs the native `SagaCompensator` automatically, so a
`sagaCompensate(...)` returned by a registered forward handler runs its matching
`.compensate(type, ...)` branch without a second dispatch call. If you compose the lower-level
`createSagaRuntime(...)` yourself, pass `native.compensator`. Externally supplied compensation
cascades also need `native.resolveCompensation`, so the runtime can recover the definition,
instance, and state. Missing compensators, resolvers, matching branches, and unknown effect kinds
fail with a named `SAGA_NOT_IMPLEMENTED` error instead of being discarded.

### Compensation persistence {#what-a-compensation-persists}

A compensation is two persisted transitions, and neither needs a follow-up message. The `.on()`
transition that returns `sagaCompensate(...)` saves the instance as `compensating`. When the
`.compensate()` branch finishes, the runtime saves the branch's state change and outcome as the
next version of the instance, with the same versioned transition commit as `.on()`, on plain and
atomic stores alike:

| `.compensate()` branch outcome     | Persisted status                                        |
| ---------------------------------- | ------------------------------------------------------- |
| returns `[]` (or only `send`s)     | `compensated`: the undo finished (terminal)             |
| returns `[sagaFail(reason)]`       | `failed` (terminal)                                     |
| returns `[sagaComplete(result)]`   | `completed` (terminal)                                  |
| returns `[sagaCompensate(...)]`    | stays `compensating` until the nested branch finishes   |
| throws                             | `failed`, with `metadata.compensationError` set; every partial state change (including in-place edits of nested objects) is discarded and the error is rethrown |

- **State isolation:** A branch runs on its own copy of the state. Editing `saga.state` in place is
  safe because nothing is saved unless the branch returns.
- **Effect ordering:** Effects returned by one handler run in order. Each `sagaCompensate(...)` runs
  against the latest state and version saved for its instance during that dispatch and saves its own
  outcome as the next version. That latest version includes an earlier compensation, other sagas
  that handled the same message and any transition a `send(...)` caused, whether the instance
  handled the message itself or it came back through other sagas. For
  `[sagaCompensate(releaseStock), sagaCompensate(refundPayment)]`, both branches' state changes are
  kept and the last outcome sets the final status.
- **Failure routing:** A `sagaFail(...)` returned from `.on()` saves `failed` first. If a
  `.compensate()` branch is registered for that message type, it then runs and the table above
  decides its saved outcome. A branch's own `sagaFail` ends the instance and is never routed back
  into the branch.
- **Compensating status:** `compensating` means the undo is still running; it is not a final status.
  An ordinary `.on()` handler that returns no terminal effect leaves a `compensating` instance as
  `compensating` and never returns it to `running`. Rows that runtimes before 0.0.8 left at <!-- copy-ok: version historical breaking-change release scope per R-COPY-VERSION -->
  `compensating` still load. To end one, deliver a message whose `.on()` handler returns
  `sagaFail(...)` or `sagaComplete(...)`.
- **Replay identity:** Each outcome commit expects the version the compensation ran against and
  takes its replay identity from that version. A redelivered outcome is not applied twice:
  `SagaEngine.commitCompensation(...)` reports `committed: false`, and the branch's cascades are not
  dispatched again.

## Key types

`SagaState` is the base shape your typed state must satisfy, `SagaContext` is the read-only context
passed to every handler, and `SagaDefinition` is the frozen object that `build()` returns and the
runtime registers.

{{ comp.apiTable({
  caption: "Primary saga types (@netscript/plugin-sagas-core)",
  rows: [
    { name: "SagaState", type: "Readonly<Record<string, unknown>>", desc: "Base state shape every saga's typed state must extend. Your State type is intersected with this." },
    { name: "SagaMessage<T, P>", type: "{ type, payload, correlationKey?, correlationId?, idempotencyKey?, concurrencyKey?, occurredAt?, traceparent? }", desc: "The event or command delivered to a handler. `type` discriminates; `payload` is your typed body." },
    { name: "SagaContext<S, M>", type: "{ sagaId, instanceId, correlationKey, state, message, attempt, now, traceparent? }", desc: "Read-only handler context. `now` is the injected clock; `attempt` is the retry count; trace fields carry W3C context." },
    { name: "SagaHandler<S, M>", type: "(saga, event, context) => readonly CascadedMessage[]", desc: "A synchronous handler: it mutates saga.state and RETURNS an effect ledger. No async, no direct I/O." },
    { name: "SagaDefinition<Id, S, M>", type: "Readonly<{ id, durability, initialState, handlers, compensations, correlations, retry?, concurrency?, schedule? }>", desc: "The frozen definition build() produces. Registered into the runtime and into KV under ['saga','registry', id]." },
    { name: "SAGA_DURABILITY_TIERS", type: "readonly ['t1','t2','t3']", desc: "The durability tiers a definition may declare via .durability(tier). 't1' is the scaffolded default." }
  ]
}) }}

## The builder API

A saga is built with `defineSaga(id)` and a typestate chain: `.state()` must come before
any handler, and `.build()` requires at least one handler. These are the methods on the
returned `SagaBuilder`.

{{ comp.apiTable({
  caption: "defineSaga(id): SagaBuilder methods",
  rows: [
    { name: ".durability(tier)", type: "SagaDurabilityTier ('t1' | 't2' | 't3')", desc: "Set the persistence tier the runtime checkpoints state to. Defaults to t1. Distinct from the kv/database store backend (see below)." },
    { name: ".state<S>(initial)", type: "S extends SagaState", desc: "Declare the typed initial state, seeded once at instance creation. MUST be called before any handler (typestate-enforced)." },
    { name: ".on<T, P>(type, handler)", type: "SagaHandler", desc: "Register a forward handler for a message type. Receives (saga, event, context), mutates saga.state, returns an effect ledger." },
    { name: ".compensate<T, P>(type, handler)", type: "SagaHandler", desc: "Register a compensation (undo) handler keyed by message type. Routed when a handler returns sagaCompensate(...)." },
    { name: ".correlate(rule)", type: "SagaCorrelation<M>", desc: "Extract a correlation key from an incoming message so it routes to the right running instance." },
    { name: ".concurrency(opts)", type: "{ limit: number; key?: (m) => string }", desc: "Bound how many messages run at once, optionally per derived key. Overlapping publishes for one key are rejected." },
    { name: ".schedule(cron)", type: "string", desc: "Attach a cron expression that ticks the saga definition on a schedule." },
    { name: ".onSignal(signal, handler)", type: "SignalDefinition, handler", desc: "Register a reserved signal handler (defineSignal). Runtime dispatch is deferred." },
    { name: ".onQuery(query, handler)", type: "QueryDefinition, handler", desc: "Register a reserved synchronous read-only query handler (defineQuery). Promises are rejected at type level." },
    { name: ".build()", type: "=> SagaDefinition", desc: "Freeze the chain into a SagaDefinition. Requires at least one .on(...) handler (typestate-enforced)." }
  ]
}) }}

### Instance-key precedence

For every handled message, the native engine resolves one durable instance key in this order:

1. the value returned by the definition's `.correlate(...)` extractor;
2. the message's explicit `correlationKey` when the extractor returns `undefined`;
3. the stable default `<sagaId>:<messageType>` correlation key.

The transport-level message `id` is never an instance key. Distinct message ids can therefore
resume the same workflow, while two concurrent messages whose extractor returns different business
keys are persisted as separate saga instances.

### Keys of a published message

`POST /api/v1/sagas/publish` and `createSagaPublisher(...)` carry four keys to the engine. `send(...)`
accepts `idempotencyKey` and `concurrencyKey`.

| Key | Used for | When it is absent |
| --- | --- | --- |
| `correlationKey` | Selects the saga instance, in the order above. | The API uses `correlationId`. Without both, the engine uses the default key. |
| `correlationId` | Names the flow on spans, on events of the stream and on commands to workers. | The runtime uses `correlationKey`, then the key of the instance. |
| `concurrencyKey` | Selects the slot of a saga that declares `.concurrency({ limit, key })`. | The runtime calls `key(message)`. Without `key`, all messages of the saga share one slot. |
| `idempotencyKey` | The engine stores it with the transition it caused. A later message with the same key for the same instance starts no second run. | Each message runs. |

Publish with both correlation fields if the flow has an identifier of its own, for example the
order `order-1042` within the request `request-7f3a`:

```json
{
  "type": "PaymentCaptured",
  "payload": { "orderId": "order-1042", "paymentId": "payment-88" },
  "correlationKey": "order-1042",
  "correlationId": "request-7f3a",
  "concurrencyKey": "order-1042",
  "idempotencyKey": "payment-88-captured"
}
```

`GET /api/v1/sagas/instances/{sagaName}/{correlationId}` reads an instance by its correlation key,
here `order-1042`. A client that sends only `correlationId` uses one value for both.

### Config-time companion

`netscript.config.ts` declares each saga for the scaffolder and CLI with `defineSagaConfig`:

```ts
// netscript.config.ts (excerpt)
import { defineSagaConfig } from '@netscript/plugin-sagas-core/config';

// The config-time entry the scaffolder + CLI read. SEPARATE from the runtime
// definition that defineSaga(...).build() produces.
export const orderSagaEntry = defineSagaConfig('order-saga', './plugins/sagas/order-saga.ts')
  .name('Order saga')
  .description('Reserve, charge and fulfill with a compensation branch.')
  .topic('orders')
  .tags(['orders', 'checkout'])
  .build();
```

## Effect helpers

A handler's only side effect is the array of **cascaded messages** it returns. These helpers from
`@netscript/plugin-sagas-core` build the named effects. `CASCADED_MESSAGE_KINDS` keeps `spawn` in
the wire vocabulary so that deserialized unsupported effects fail loudly; the public `spawn()`
function returns `never` and throws before it creates an effect.

{{ comp.apiTable({
  caption: "Effect helpers: saga handler outcomes",
  rows: [
    { name: "sagaComplete(result?)", type: "=> CascadedMessage<'complete'>", desc: "Terminal success. Marks the instance finished and records the optional result payload." },
    { name: "sagaFail(reason)", type: "string | Error => CascadedMessage<'fail'>", desc: "Terminal failure. Records the reason; no further messages are applied to the instance." },
    { name: "sagaCompensate(message, reason?)", type: "=> CascadedMessage<'compensate'>", desc: "Route into the matching .compensate(type, ...) handler to undo an already-applied step." },
    { name: "send(target, payload, options)", type: "=> CascadedMessage<'send'>", desc: "Republish an internal message onto the saga bus. It does not trigger a worker job or task. options carry idempotencyKey / concurrencyKey / retry / queue." },
    { name: "schedule(message, delay)", type: "delay: Date | number | '5m' => CascadedMessage<'scheduled'>", desc: "Deliver a wrapped message after a delay (a Date, ms, or a '30s'/'5m'/'2h'/'1d' string)." },
    { name: "spawn(child, input, options)", type: "=> never", desc: "Unsupported. Calling it immediately throws SAGA_NOT_IMPLEMENTED; the runtime also rejects deserialized spawn effects defensively." }
  ]
}) }}

## createParallelQueue: fan-out and concurrent processing

Saga handlers stay synchronous and pure, so you tune concurrency in the transport layer that
carries cascaded messages and fan-out work. `createParallelQueue` from
{{ comp.xref({ key: "ref:queue", text: "@netscript/queue" }) }} wraps a base queue so one listener
processes several messages at once. Use it for independent internal messages or I/O-bound side
work, such as API calls and database writes. `concurrency: 1` is sequential; any higher value runs
messages in parallel. For CPU-bound work, use a subprocess task executor instead. The queue
reference lists every `ParallelQueueOptions` field.

```ts
// plugins/sagas/fan-out.ts: process saga side-effects concurrently
import { createParallelQueue, QueueProvider } from '@netscript/queue';

type NotifyMessage = Readonly<{ orderId: string; channel: 'email' | 'sms' }>;

// Process four messages at a time on a single listener for I/O-bound fan-out
// (notifications, webhook calls) a saga emits as it advances.
const notifications = createParallelQueue<NotifyMessage>('order-notifications', {
  concurrency: 4,
  provider: QueueProvider.Redis,
});

await notifications.listen(async (message) => {
  // These run up to 4 at a time, not serially.
  await deliverNotification(message.orderId, message.channel);
});
```

{{ comp callout { type: "note", title: "Queue concurrency and saga concurrency" } }}
<code>createParallelQueue({ concurrency })</code> sets how many <em>queue</em> messages a listener processes at once. <code>defineSaga().concurrency({ limit, key })</code> bounds how many messages run against one <em>saga instance</em> or derived key, and rejects overlapping publishes for the same key. Use the queue setting for parallel fan-out and the builder setting to serialize work on one business entity, such as one order or one tenant.
{{ /comp }}

## Choosing a durable store backend

The **durable store backend** decides where a saga's runtime state lives between messages and
across crashes. The runner defaults to `kv` when no backend is configured. Select the backend
explicitly for deployments, so durable state lands where you intend.

| Backend | Stores state in | Use it when |
| --- | --- | --- |
| `kv` | Deno KV, the orchestration store that Aspire provisions. No extra schema. | You run locally or a single service. |
| `database` | Your scaffolded relational database, through the compiled `ns_sagas` Drizzle space (`postgres`, `mysql`, `mssql`, `sqlite`, or `turso`). Writes `saga_runtime_state`, `saga_runtime_transition`, and `saga_runtime_correlation`. | You want the saga's write path beside the rest of your data, with SQL inspection of in-flight state and transition history. |

Select the backend with `NETSCRIPT_SAGA_STORE` (`kv` | `database`) or the appsettings key
`sagas.store.backend` / `Sagas.Store.Backend`; the environment variable wins. The runner uses the
host bootstrap's settings when supplied. Without a bootstrap, it reads `appsettings.json` from
`NETSCRIPT_PROJECT_ROOT` or the working directory, including the installed
`NetScript.BackgroundProcessors.sagas.Sagas` settings. Direct `sagas/runtime.ts` and packaged
runtime launches resolve the same way and keep the `kv` default when nothing is configured. Invalid
configured values (including legacy `'prisma'`) always fail startup with migration guidance.

The `database` backend needs a Drizzle `ns_sagas` store from `@netscript/plugin-sagas/database/*`
or the host bootstrap.

The shared `resolveSagaStoreBackend(...)` resolver throws when no backend is selected, unless the
caller supplies `defaultBackend`; the runner supplies `kv` for compatibility. The low-level
`createDurableSagaRuntime(...)` factory also defaults to `kv` when no backend is configured.

`createDurableSagaRuntime(...)`, from the `@netscript/plugin-sagas/runtime` subpath, resolves a
`SagaStorePort`, builds an **unstarted** native runtime over it, and returns a `dispose()` that
closes the store and the KV handle it opened. It is deprecated as a single-point composition
surface. Use the scaffolded `startSagaRunner(...)` path for registry loading, queue delivery,
delayed cascades, projection, and lifecycle ownership. If you use the low-level factory, you must
register definitions, inject a scheduler for `schedule()` cascades, and call `runtime.start()`
before publishing.

{{ comp.tabbedCode({ tabs: [
  {
    label: "kv backend",
    lang: "ts",
    code: "import { createDurableSagaRuntime } from '@netscript/plugin-sagas/runtime';\n\n// Low-level Deno KV construction. Prefer startSagaRunner() for the complete process.\nconst { runtime, store, dispose } = await createDurableSagaRuntime({ backend: 'kv' });\nawait runtime.register(definitions);\nawait runtime.start();\ntry {\n  await runtime.publish(message);\n} finally {\n  await runtime.stop('application shutdown');\n  await dispose();\n}"
  },
  {
    label: "database backend",
    lang: "ts",
    code: "import { createDurableSagaRuntime } from '@netscript/plugin-sagas/runtime';\nimport { createDrizzlePostgresSagaTransitionStore } from '@netscript/plugin-sagas/database/postgres';\n\n// Low-level Drizzle database construction. Prefer startSagaRunner() for complete delivery + lifecycle.\nconst store = createDrizzlePostgresSagaTransitionStore(db);\nconst { runtime, dispose } = await createDurableSagaRuntime({ backend: 'database', store });\nawait runtime.register(definitions);\nawait runtime.start();\n// A definition that emits schedule() also requires an injected scheduler on this low-level path.\nawait runtime.publish(message);\nawait runtime.stop('application shutdown');\nawait dispose();"
  },
  {
    label: "resolve from env / appsettings",
    lang: "ts",
    code: "import { createDurableSagaRuntime } from '@netscript/plugin-sagas/runtime';\nimport { resolveSagaStoreBackend } from '@netscript/plugin-sagas-core/stores';\n\n// Read the backend from the environment (or appsettings). Throws if unset.\nconst backend = resolveSagaStoreBackend({\n  env: Deno.env.toObject(),\n  // appsettings: loadedAppsettings, // sagas.store.backend\n});\n\nconst runtime = await createDurableSagaRuntime({\n  backend,\n  store: backend === 'database' ? drizzleStore : undefined,\n});"
  }
] }) }}

{{ comp callout { type: "important", title: "Tier and backend are different" } }}
<code>.durability('t1')</code> selects a <em>durability tier</em> (<code>SAGA_DURABILITY_TIERS</code>), a property of the saga definition. The store backend (<code>kv</code> | <code>database</code>) is a deployment choice of <em>which database</em> holds durable state, resolved by <code>NETSCRIPT_SAGA_STORE</code> or <code>sagas.store.backend</code>. A saga keeps its declared tier whichever backend you deploy against.
{{ /comp }}

The `saga_runtime_*` tables are the durable **write path** the engine checkpoints to.
`saga_instances` and `saga_execution_history` are a separate **read-model projection** into Postgres
for API queries, analytics, and debugging. The runtime persists to the first; the API lists from
the second.

## The HTTP publisher: createSagaPublisher

A message reaches a saga through a **publisher**. `createSagaPublisher` from
`@netscript/plugin-sagas/runtime` returns a `SagaPublisherPort`. Its `publish(...)` POSTs to the
sagas API publish endpoint and, by default, discovers the service URL from the Aspire environment.
The workers `create-user-settings` job uses it to emit `UserSettingsCreated` across the plugin
boundary.

The HTTP response acknowledges a durable enqueue, not the saga transition. The background saga
runner consumes that queue, persists engine state, and updates the `saga_instances` read model.
Queue or provider failures and the publish deadline return a non-2xx response; the endpoint never
treats an indefinitely pending publish as success. After the enqueue the answer is the acceptance,
even if the service cannot write the event for the
[live stream](#access-to-the-event-stream).

{{ comp.apiTable({
  caption: "createSagaPublisher(options): HttpSagaPublisherOptions",
  rows: [
    { name: "serviceName", type: "string", desc: "Aspire service name to resolve a base URL from. Defaults to the sagas service discovery name." },
    { name: "baseUrl", type: "string", desc: "Explicit base URL override; skips discovery when set." },
    { name: "publishPath", type: "string (default '/api/v1/sagas/publish')", desc: "Path the publisher POSTs each message to." },
    { name: "headers", type: "Record<string, string>", desc: "Extra headers sent with every publish (auth, tenant routing)." },
    { name: "retryableStatusCodes", type: "readonly number[] (default 408,409,425,429,5xx)", desc: "HTTP statuses treated as retryable so the receipt is marked retryable." },
    { name: "id", type: "string (default 'http-saga-publisher')", desc: "Stable publisher id surfaced in diagnostics." },
    { name: "fetcher / readEnv / listEnvKeys", type: "boundary fns", desc: "Test/injection seams for the fetch implementation, the env reader used for discovery, and the env key-name enumeration used only to diagnose a failed discovery." }
  ]
}) }}

The port returns a typed **receipt** instead of throwing. `publish(...)` resolves a
`SagaPublisherResult`: either `{ published: true, ... }` (a `SagaPublisherReceipt`) or
`{ published: false, reason, retryable }` (a `SagaPublisherRejected`). `publishMany(...)` takes
`mode: 'sequential' | 'parallel'`, so a batch can fan out.

The publisher resolves its endpoint from these sources, in order:

1. `options.baseUrl`
2. `services__<serviceName>__https__0`
3. `services__<serviceName>__http__0`
4. `SAGAS_API_URL`
5. `NETSCRIPT_SAGAS_URL`

There is no fallback port. When no source resolves, the receipt is non-retryable with
`reason: 'no-endpoint'` and a `diagnostic` that names each source tried. The diagnostic also says
whether a `services__*` key or the `NETSCRIPT_ASPIRE` marker proved an Aspire environment, and
whether env enumeration was denied. It carries key names only, never values.
`publishSagaOrThrow(...)` renders that diagnostic into the `SagasError` it raises.

{{ comp.tabbedCode({ tabs: [
  {
    label: "The job that publishes (workers)",
    lang: "ts",
    code: "import { createSagaPublisher } from '@netscript/plugin-sagas/runtime';\nimport { createFailureResult, createSuccessResult, defineJobHandler } from '@netscript/plugin-workers-core';\nimport { z } from 'zod';\n\ntype UserRegistrationMessage = {\n  type: 'UserSettingsCreated';\n  payload: { userId: string };\n};\n\nconst CreateUserSettingsPayloadSchema = z.object({\n  userId: z.string().min(1, 'userId is required'),\n});\n\nconst sagaPublisher = createSagaPublisher<UserRegistrationMessage>();\n\nconst handler = defineJobHandler(CreateUserSettingsPayloadSchema, async (ctx) => {\n  const { userId } = ctx.payload;\n  console.info('Creating scaffold sample settings', { userId });\n\n  const publishResult = await sagaPublisher.publish({\n    type: 'UserSettingsCreated',\n    payload: { userId },\n  });\n  if (!publishResult.published) {\n    return createFailureResult(\n      `Saga publish rejected: ${publishResult.reason}`,\n      { userId, retryable: publishResult.retryable },\n    );\n  }\n\n  return createSuccessResult({\n    userId,\n    settingsCreated: true,\n    source: 'scaffold-sample',\n  });\n});\n\nexport default Object.assign(handler, { id: 'create-user-settings' as const });"
  },
  {
    label: "The saga that consumes (sagas)",
    lang: "ts",
    code: "// plugins/sagas/user-settings-saga.ts\nimport { defineSaga, sagaComplete } from '@netscript/plugin-sagas-core';\n\ntype State = Readonly<{ status: string; processedAt?: string }>;\n\nexport const userSettingsSaga = defineSaga('user-settings-saga')\n  .durability('t1')\n  .state<State>({ status: 'pending' })\n  .on<'UserSettingsCreated', { userId: string }>(\n    'UserSettingsCreated',\n    (saga, event, context) => {\n      saga.state = { ...saga.state, status: 'completed', processedAt: context.now.toISOString() };\n      return [sagaComplete({ userId: event.payload.userId, processedAt: context.now.toISOString() })];\n    },\n  )\n  .build();"
  }
] }) }}

## Extension points

The scaffold uses curated defaults, and the core package exposes the seams the plugin is built
from. Each seam is a subpath of `@netscript/plugin-sagas-core`, documented under
{{ comp.xref({ key: "ref:sagas" }) }}, for example `reference/sagas/presets` and
`reference/sagas/transports`.

{{ comp.apiTable({
  caption: "Saga extension seams (@netscript/plugin-sagas-core subpaths)",
  rows: [
    { name: "/presets", type: "startSagas(), startSagaHandlers()", desc: "Composition helpers that build a runtime from explicit definitions and return a { runtime, bus, sagaCount, shutdown } bundle. startSagaHandlers is the distributed-handler alias." },
    { name: "/middleware", type: "createSagaMiddleware(), createSSEEventsMiddleware()", desc: "Hono middleware that injects saga helpers into request context, plus SSE event emission with optional durable history (SagaHistoryWriter)." },
    { name: "/transports", type: "createGarnetListTransport(), createNetScriptRedisTransport()", desc: "At-least-once delivery adapters: a Garnet/Redis LIST transport and a Redis Streams transport, both with immediate + delayed publish and ack/nack." },
    { name: "/agent", type: "agent surface", desc: "Agent integration seam for the plugin's agent-facing surface (beta)." },
    { name: "/integration/publisher", type: "SagaPublisherPort", desc: "The publisher boundary createSagaPublisher implements: publish() / publishMany() with typed receipts." },
    { name: "/integration/workers", type: "workers bridge", desc: "The seam that lets a workers job emit and consume saga messages across the plugin boundary." }
  ]
}) }}

{{ comp callout { type: "tip", title: "Default transport or Redis and Garnet" } }}
The scaffolded sagas service runs over the in-process native runtime and Deno KV, which covers local and single-service apps. Use the <code>/transports</code> adapters (<code>createGarnetListTransport</code>, <code>createNetScriptRedisTransport</code>) only when saga handlers run as separate processes and need at-least-once delivery with consumer groups, delayed messages, and dead-letter handling.
{{ /comp }}

## Endpoints and ports

The sagas plugin runs an oRPC API service on its assigned port. It lists registered sagas and
inspects running instances; a Deno KV registry backs the list. The live scaffold serves these
routes; {{ comp.xref({ key: "ref:sagas" }) }} has the full generated surface.

{{ comp.apiTable({
  caption: "Sagas plugin: runtime endpoints (on its assigned port)",
  rows: [
    { name: "GET /health/live", type: "liveness", desc: "Liveness probe for the sagas API service." },
    { name: "GET /api/v1/sagas/sagas", type: "registry", desc: "List the saga definitions registered into KV (id, name, topic, handled message types, enabled)." },
    { name: "GET /api/v1/sagas/instances", type: "instances", desc: "List running and completed saga instances. Inspect one with /instances/{sagaName}/{correlationId}." },
    { name: "POST /api/v1/sagas/publish", type: "publish", desc: "Durably enqueue a saga message for the background runner, with its correlation, concurrency and idempotency keys. Returns non-2xx when enqueue fails or exceeds the publish deadline." },
    { name: "GET /api/v1/sagas/subscribe", type: "stream (SSE)", desc: "Retained API publish notifications with stable event ids and Last-Event-ID replay, backed by fixed-key KV watch." }
  ]
}) }}

## Access to the event stream

`GET /api/v1/sagas/subscribe` sends the metadata of each event: `type`, `timestamp`, `sagaName`,
`correlationId`, `correlationKey` and `data.messageType`. Payloads and headers stay in the service.
Pass a `streamAuthorizer` to
[`startSagasService`](/services-sdk/how-to/host-plugin-services/#decide-who-reads-the-saga-event-stream)
to choose who subscribes, which events each subscriber receives and what they contain.

The service calls `authorize({ principal, sagaName, event, signal })` once before the stream opens,
without an `event`, and again for each event, including replayed ones. The hook has 5 seconds for
each decision. `signal` ends when that time is over or the subscriber disconnects; pass it to the
I/O of the hook.

| Decision | Before the stream opens | For an event |
| --- | --- | --- |
| `{ allow: true }` | The stream opens. | The event is sent without payload and headers. |
| `{ allow: true, event }` | The stream opens. | The returned event is sent as it is. |
| `{ allow: false, reason }` | 401 without a principal, 403 with one. `data.reason` carries the reason. | The event is withheld and the stream continues. |
| `authorize` throws, exceeds 5 seconds or returns another value | 503 with `data.reason` set to `unavailable`. | The stream ends with `SERVICE_UNAVAILABLE`. The event is not sent. |

`principal` is the caller that the authentication policy verified when the connection started. An app
that takes rights away during a connection checks that inside `authorize()`. With or without a hook,
the stream ends with `UNAUTHORIZED` at the first event after `principal.claims.exp`.

A withheld event counts toward the 256 events that the journal retains. After every 64 events that
the hook withholds or `sagaName` filters out, the service sends a heartbeat with the current id and no
data, so the subscriber can resume from there.

## Resuming the API event feed

The subscribe endpoint delivers the API's publish notifications. Its default writer emits
`saga:message_received`; the feed does not introduce additional runtime lifecycle publishers.
Each client has its own cursor, so a slow client does not consume another client's history.
Successful journal commits define publish order across API instances. Each data event has a stable
`epoch:sequence` id; treat it as an opaque cursor.

Without `Last-Event-ID`, the subscription starts live after its readiness barrier. The first heartbeat
of a live subscription carries the id at which it starts, unless the journal is empty. Reconnect with
the last received id in that header, from an event or a heartbeat, to replay every later retained
matching event, then follow new events. The first heartbeat of a replay has no id. The backend retains the latest **256 events** in a fixed ring plus one head key, for
**at most 257 journal keys**. There is no time-based expiry or background pruning; per-event size
limits and durability follow the configured KV. Idle readers watch the fixed head and never scan
the keyspace. The `sagaName` filter advances over the same global history, rather than reserving a
separate retention window per filter.

A cursor can resume from the predecessor of the oldest retained event through the latest event.
Older cursors, a different epoch, a reset store or an overwritten required slot produce an explicit
gap. A reader overtaken by retention receives that same error instead of silently skipping events.
Handle the native oRPC terminal SSE error frame:

| Code | Status in the error frame | Meaning and recovery |
| --- | --- | --- |
| `BAD_REQUEST` | 400 | Malformed cursor or a position ahead of the journal. Correct or clear the cursor. |
| `UNAUTHORIZED` | 401 | The principal expired. `data.reason` is `expired-token`. Sign in again and reconnect from the last received id. |
| `CONFLICT` | 409 | `data.reason` is `history-lost`; known bounds are `oldestId` and `latestId`. Refresh application state, clear the old cursor and reconnect live. |
| `SERVICE_UNAVAILABLE` | 503 | Backend/watch failure, corrupt history or exhausted write contention. Recover the backend and retry from the last received id. |

The streaming HTTP response may already be 200 when an error frame arrives. An SSE or oRPC client
must handle that frame and close the failed iterator, in addition to handling network errors.
A heartbeat without an id does not replace the cursor. A client that has never received an id has no
replay position and reconnects live. Cancellation closes only that subscription; the application
continues to own KV.

The queue that accepts a message and the journal that holds its event are separate stores, so the
two writes are separate commits. The API enqueues first and appends the event second, both within
the publish deadline of 5 seconds. If the append fails, the caller still receives the acceptance and the
event is missing from the stream. The service logs `was accepted, but its stream event was not
written` with the cause, and adds the span event `event.write_failed` with `error.type` to the span
of the request. The saga runs in both cases.

If a request ends without an answer, retry it with the same `idempotencyKey`. The runner stores the
key in the same commit as the state of the saga, on KV and on a database, so the retry starts no
second run. It can append a second event. Stable event ids let clients deduplicate replay across
reconnects. KV persistence governs history across API restarts.

The journal uses the versioned `['saga', 'event-feed', 'v1']` prefix. During upgrade, drain old API
instances and clear saved legacy numeric cursors before subscribing again. The old random-key
history cannot be reconstructed into publish order and is not migrated, scanned or extended by the
new feed. Remove obsolete legacy keys separately through your host's KV maintenance path if
needed. The 257-key bound covers the new journal, excluding those legacy keys.

## Worker and saga message flow {#the-continuous-app-choreography}

The workers plugin's `create-user-settings` job publishes `UserSettingsCreated` through a saga
publisher, and the saga's `.on('UserSettingsCreated', ...)` handler consumes it and returns
`sagaComplete(...)`. Both halves type-check against the same message type. To watch the message
cross the plugin boundary:

1. Run both plugins under Aspire.
2. Trigger the workers job with `POST /api/v1/workers/jobs/create-user-settings/trigger` on the
   workers API port.
3. Read `GET /api/v1/sagas/instances` on the sagas API port. The new instance records the
   completion.

The instance lives in Deno KV or in your `saga_runtime_*` tables, depending on the
`NETSCRIPT_SAGA_STORE` choice above.

## Production notes

{{ comp callout { type: "warning", title: "Start Aspire first" } }}
Start the database or KV backend selected for your sagas service before it can persist and list instances. Run <code>cd aspire &amp;&amp; aspire start</code> (dashboard at the URL Aspire prints) before any <code>netscript db</code> command, and before you expect <code>/api/v1/sagas/instances</code> to return durable state. Both backends depend on it: <code>kv</code> needs Redis/KV, and <code>database</code> needs Postgres with the <code>ns_sagas</code> <code>saga_runtime_*</code> tables migrated.
{{ /comp }}

{{ comp callout { type: "important", title: "Handlers are synchronous and pure" } }}
A <code>SagaHandler</code> returns <code>readonly CascadedMessage[]</code>. It is <strong>synchronous</strong> and does no direct I/O; the runtime applies every side effect, so the handler is replayable and crash-safe. Do not <code>await</code> a network call inside a handler. Emit <code>send(...)</code> for another saga message, and use the workers integration helpers or the triggers API <code>enqueueJob(...)</code> path for worker work. Compensation follows the same rule: its undo runs in the <code>.compensate()</code> handler as more effects.
{{ /comp }}

## When to use a saga

- **Use a saga** for a multi-step process whose steps can fail independently and whose state
  between steps must survive a crash: onboarding, checkout, provisioning. Pick `database` as the
  store backend when you also want that in-flight state queryable in your relational database.
- **Use a [background job](/background-processing/workers/)** for a single idempotent unit with
  no state between steps.
- **Use a database transaction** for atomic work inside one handler. A saga does not replace it.

## Reading instance state and migrating consumers

The instance API keeps your state under `response.state` and runtime metadata in
sibling fields. For example, a checkout can return
`{ "state": { "status": "payment_pending" }, "status": "running" }`.
The nested status is your workflow's business value; the sibling status is the
runtime lifecycle. The same separation applies to lists and single-instance reads,
for both KV and database projections. Your state's `metadata`, identifiers, dates,
and other properties also remain unchanged.

If you read runtime fields from `response.state` in an earlier release, move those
reads to the top-level response fields: `response.status`, `response.instanceId`,
`response.version`, `response.createdAt`, and `response.updatedAt`. Your business
fields stay under `response.state`. Database JSON projections use
`projectionVersion: 2`; direct database consumers read the nested `state` property
for business data. The API and stream startup reconciliation handle the persisted
version for you.

Legacy projection rows remain in their earlier shape until the next committed
transition or retention cleanup. Fields already overwritten by the old projection
cannot be reconstructed from that projection; use canonical state or an
application-controlled replay to refresh them.

`GET /instances/{sagaName}/{correlationId}` resolves the correlation index and loads
the canonical instance when the projection is KV or disabled. An existing instance
on KV takes exactly two reads, independent of the number of instances. A database
projection uses one indexed query. Direct canonical reads may omit optional
`lastMessageType`, and a missing canonical instance returns `NOT_FOUND` even if an
old query projection is still present. Disabling projections keeps list results
empty while direct reads continue to work.

## Next steps

Build the checkout saga, with a compensation branch, in the
[storefront tutorial](/tutorials/storefront/04-checkout-saga/). The full API is in the
{{ comp.xref({ key: "ref:sagas", text: "sagas reference" }) }}.
