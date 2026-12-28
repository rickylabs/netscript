---
layout: layouts/base.vto
title: '@netscript/plugin-workers-core'
---

# `@netscript/plugin-workers-core`

Job, task, workflow, runtime, config and testing primitives for NetScript workers. `defineJob`,
`defineTask` and `defineWorkflow` are typestate-gated builders: `build()` exists only once an
entrypoint or handler is set, so an incomplete definition is a compile error rather than a runtime
surprise.

The runtime composes from injected registry, worker and storage ports with memory-backed
defaults, so the same definitions run in production and in permission-free tests. The deployable
[`@netscript/plugin-workers`](/reference/workers/) plugin binds this core to a NetScript host; use
the core directly for custom hosts, libraries and tests.

## Sub-path exports

| Export | Entrypoint | Purpose |
| --- | --- | --- |
| `@netscript/plugin-workers-core` | `./mod.ts` | The authoring surface: the three typestate builders, handler results and tools, schedule and permission presets, inspection, and the runtime entry points. See [details](#root-surface-netscriptplugin-workers-core). |
| `@netscript/plugin-workers-core/integration/commands` | `./commands.ts` | Thin checked command sink and its supplied worker boundary. See [details](#checked-command-sink). |
| `@netscript/plugin-workers-core/builders` | `./src/builders/mod.ts` | The builder layer behind the DSL, including the builder-state types tooling needs. |
| `@netscript/plugin-workers-core/runtime` | `./src/runtime/mod.ts` | The full runtime: `createWorkersRuntime`, the in-process dispatcher and runner, execution records, and `resolveWorkerIdempotencyKey`. |
| `@netscript/plugin-workers-core/presets` | `./src/presets/mod.ts` | `startWorkers` and the runtime port shapes its default composition fills in. |
| `@netscript/plugin-workers-core/executor` | `./src/executor/mod.ts` | The multi-runtime task executor and its per-runtime adapters (Deno, .NET, `cmd`, generic executable) plus `runProcess`. |
| `@netscript/plugin-workers-core/workflow` | `./src/workflow/mod.ts` | The workflow builder, workflow events, workflow clock, and an in-memory workflow state store. |
| `@netscript/plugin-workers-core/registry` | `./src/registry/mod.ts` | KV-backed job and task registries with their filter and selector types. |
| `@netscript/plugin-workers-core/state` | `./src/state/mod.ts` | Execution state: records, statuses, trigger types, and the KV execution state store. |
| `@netscript/plugin-workers-core/stores` | `./src/stores/mod.ts` | The KV-backed worker idempotency store, its trigger receipts and its atomic KV primitives. |
| `@netscript/plugin-workers-core/streams` | `./src/streams/mod.ts` | Durable stream projection of executions and jobs (`workersStreamSchema`, `createWorkersStreamProducer`, the mutation hook). |
| `@netscript/plugin-workers-core/shutdown` | `./src/shutdown/mod.ts` | `ShutdownManager` and the resource/report types behind graceful drain. |
| `@netscript/plugin-workers-core/schemas` | `./src/domain/public-schema.ts` | Public structural schemas for worker definitions. |
| `@netscript/plugin-workers-core/contracts/v1` | `./src/contracts/v1/mod.ts` | Version 1 workers API schemas and contract route types (`workersContract`, `workersContractV1`). |
| `@netscript/plugin-workers-core/config` | `./src/config/mod.ts` | `defineWorkers`, `defineJobs`, and the queue-provider configuration schemas. |
| `@netscript/plugin-workers-core/telemetry` | `./src/telemetry/mod.ts` | Worker instrumentation abstractions and `applyWorkerInstrumentations`. |
| `@netscript/plugin-workers-core/abstracts` | `./src/abstracts/mod.ts` | Abstract runtime contracts and reserved extension-point base classes. |
| `@netscript/plugin-workers-core/testing` | `./src/testing/mod.ts` | `createTestWorkersRuntime` plus job, result, and execution-record fixtures. |
| `@netscript/plugin-workers-core/discovery` | `./src/builders/discovery.ts` | [Contribution-builder discovery metadata](#discovery-metadata). |

## Root surface (`@netscript/plugin-workers-core`)

### Definition builders

Each builder is typestate-gated: `build()` becomes available only after the definition is complete.

| Symbol               | Kind       | Description                                                           |
| -------------------- | ---------- | --------------------------------------------------------------------- |
| `defineJob`          | function   | Start a worker job definition chain.                                  |
| `JobBuilder`         | interface  | Root-surface job builder typestate API.                               |
| `JobDefinition`      | type alias | Root-surface job definition derived from the thin public schema.      |
| `defineJobHandler`   | function   | Define a worker job handler.                                          |
| `JobHandlerContext`  | type alias | Context passed to root-surface job handlers.                          |
| `JobResult`          | type alias | Result returned by worker job handlers.                               |
| `JobId`              | type alias | Branded worker job identifier.                                        |
| `defineTask`         | function   | Start a worker task definition chain.                                 |
| `TaskBuilder`        | interface  | Root-surface task builder typestate API.                              |
| `TaskDefinition`     | type alias | Root-surface task definition derived from the thin public schema.     |
| `TaskId`             | type alias | Branded worker task identifier.                                       |
| `defineWorkflow`     | function   | Start a worker workflow definition chain.                             |
| `WorkflowBuilder`    | interface  | Root-surface workflow builder typestate API.                          |
| `WorkflowDefinition` | type alias | Root-surface workflow definition derived from the thin public schema. |

Jobs and tasks both accept either an in-process handler or a runtime-specific entrypoint; workflows
sequence their definitions. The three builders share the same typestate discipline.

### Handler results and tools

| Symbol                | Kind       | Description                                                         |
| --------------------- | ---------- | ------------------------------------------------------------------- |
| `createSuccessResult` | function   | Create a successful job result.                                     |
| `createFailureResult` | function   | Create a failed job result.                                         |
| `createJobTools`      | function   | Create handler tools backed by the active worker telemetry context. |
| `JobTools`            | type alias | Runtime tools exposed to worker job handlers.                       |
| `JobToolSpan`         | type alias | Span operations exposed to worker job handlers.                     |

`JobTools` gives a handler telemetry without importing an SDK: its span operations are bound to the
active worker instrumentation context.

### Schedules and permissions

| Symbol | Kind | Description |
| --- | --- | --- |
| `cron` | const | Cron schedule helpers for worker jobs. |
| `CronHelpers` | type alias | Cron schedule helper surface for worker jobs. |
| `permissions` | const | Permission presets for worker jobs and tasks. |
| `PermissionPresets` | type alias | Worker permission preset surface for common job execution modes. |

### Runtime

| Symbol                 | Kind     | Description                                                                  |
| ---------------------- | -------- | ---------------------------------------------------------------------------- |
| `startWorkers`         | function | Create and start a workers runtime using default composition.                |
| `createWorkersRuntime` | function | Create an unstarted workers runtime with the root surface's minimal options. |

Two entry styles for one runtime: root `startWorkers()` creates and starts the memory-backed preset,
while root `createWorkersRuntime()` creates the same runtime without starting it. Import
`createWorkersRuntime` from `/runtime` when registries, executors, storage, or other runtime ports
must be injected explicitly.

### Inspection

| Symbol            | Kind     | Description                                               |
| ----------------- | -------- | --------------------------------------------------------- |
| `inspectJob`      | function | Inspect a job definition without starting a runtime.      |
| `inspectTask`     | function | Inspect a task definition without starting a runtime.     |
| `inspectWorkflow` | function | Inspect a workflow definition without starting a runtime. |

CLI listings and doctor checks call these: they read a definition and report on it without starting
a runtime or touching storage.

### Idempotency

| Symbol                    | Kind       | Description                                                                                      |
| ------------------------- | ---------- | ------------------------------------------------------------------------------------------------ |
| `WorkerIdempotencyPort`   | interface  | At-least-once applied-key guard window; downstream persistence must be independently idempotent. |
| `WorkerIdempotencyInput`  | type alias | Input used to resolve and claim an applied key for one worker delivery.                          |
| `WorkerIdempotencyClaim`  | type alias | Result returned when a worker delivery attempts to claim an applied key.                         |
| `WorkerIdempotencySource` | type alias | How a worker delivery idempotency key was resolved.                                              |
| `resolveAppliedTtlMs`     | function   | Lifetime of an applied marker that keeps the outcome until `keepUntil`.                          |

Delivery is at-least-once with an applied-key guard window. A crash after an external effect and
before marking it applied can repeat that effect; one effective application requires independently
idempotent downstream persistence. A key is resolved from a caller-supplied key, the message id, or
a payload hash (`WorkerIdempotencySource` records which), then claimed against the port before the
effect runs.

`markApplied` receives `keepUntil` in its metadata when the outcome has to be known longer than the
given lifetime. An implementation of `WorkerIdempotencyPort` passes both to
`resolveAppliedTtlMs(ttlMs, metadata, now)` from `@netscript/plugin-workers-core/runtime` and stores
the marker for the result.

#### Settlement after a successful handler

After a handler succeeds, the worker marks the key applied and then completes the execution row.
The KV idempotency store handles each partial failure without running the handler again:

| Failure                                                         | Worker behavior                                                                                                                                                                                                                        |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Applied mark durable, row update fails                          | Hands the delivery back without charging an attempt. Redelivery completes the linked row.                                                                                                                                              |
| Applied mark durable, execution row removed before it completes | Records the delivery's queue receipt as settled, so it never runs again, and leaves the key open for new work. Emits a `worker.settlement.execution_missing` warning and the `netscript.worker.settlement.executions_missing` counter. |
| Applied mark unconfirmed                                        | Writes a durable quarantine record with reason `post_effect_mark_applied_unconfirmed` and marks the row `quarantined`.                                                                                                                 |
| Applied mark and quarantine record both fail                    | Keeps the queue receipt and blocks same-process redelivery from running the effect. A background pass retries settlement until the store recovers.                                                                                     |
| Execution row of a latched delivery deleted before recovery     | Writes a durable quarantine record with reason `post_effect_execution_missing` instead of recording the delivery as settled.                                                                                                           |

While a delivery is latched, `worker.healthStatus.settlement` counts the latched deliveries,
the worker reports `degraded`, and `worker.settlement.*` log events record the incident. When
recovery completes a delivery's row (on its redelivery, through another delivery that reuses the
key, or in the background pass), its queue receipt keeps a settled-receipt record for
`NETSCRIPT_WORKERS_IDEMPOTENCY_RECEIPT_TTL_MS` (default seven days, never shorter than the applied or
active TTL). That receipt is not run again if it is redelivered within that window. A pending
guard whose execution row has since been removed, by retention or by deletion, is retired with a
settled-receipt record for the message that applied the effect. That message never runs again, and
later work on the key proceeds. The execution store cannot tell a row that completed before
retention removed it from a running row that was deleted, so a deleted running row stays deleted
and the `execution_missing` warning and counter are the only record of it.

> [!IMPORTANT]
> **Workers that share an idempotency namespace must share its execution store and settings.**
> Settlement recovery reads and completes execution rows through the worker's execution-state store,
> and each worker writes settled-receipt records with its own TTL settings. Workers that use the
> same KV store and key prefix for idempotency must use the same execution-state store and the same
> `activeTtlMs`, `appliedTtlMs` and `receiptTtlMs`. The default worker runtime builds both stores
> over one KV store. Key prefix parts must be well-formed strings without `:`, so that every KV
> adapter addresses the same keys; the store keeps its own copy of the prefix.

> [!WARNING]
> **A quarantine covers the whole idempotency key.** Later deliveries that reuse a quarantined key
> are acknowledged and skipped with a `worker.settlement.quarantined_skip` log event until an operator
> removes the quarantine record. With `NETSCRIPT_WORKERS_IDEMPOTENCY_APPLIED_TTL_MS=0`, keys are
> reused immediately, so this can skip new work that reuses the key. Inspect quarantined keys with
> `listQuarantined()` on `KvWorkerIdempotencyStore` and resolve each one before reusing its key.

## Job context cancellation

`JobHandlerContext` on the root surface and `JobContext` on the runtime surface carry a required
`signal: AbortSignal` and optional `deadlineAt: number` (epoch milliseconds). `JobDispatchContext`
accepts an optional caller signal; the `InProcessJobRunner` supplies a separate owned signal to the
handler.

| Input or event                       | In-process runner behavior                                                                                       |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `job.timeout`                        | Deadline is runner clock time at dispatch plus timeout in milliseconds.                                          |
| Caller `deadlineAt`                  | Uses the earlier of this deadline and the job timeout deadline; absent when neither exists.                      |
| Deadline elapsed                     | Aborts with a `DOMException` named `TimeoutError`.                                                               |
| `runner.stop()`                      | Stops admission, aborts active handlers with `ShutdownError`, and awaits bounded drain.                          |
| Caller signal abort                  | Preserves an Error named `TimeoutError`, `ShutdownError`, or `AbortError`; otherwise normalizes to `AbortError`. |
| Later abort                          | Does not replace the first abort reason.                                                                         |
| Cleanup exceeds `abortGracePeriodMs` | Dispatch rejects with the abort reason; default budget 1,000 ms, without physical JavaScript termination.        |

Pass the signal into downstream abort-aware APIs and check it at yielding checkpoints. Cleanup
belongs in `finally`. See
[handler guidance](/background-processing/workers/#observe-cancellation-and-deadlines) and
[cleanup tuning](/background-processing/how-to/tune-worker-runtime/#abort-cleanup-budget). The
Workers API runs router does not expose an operator cancel operation; caller signal cancellation
here describes custom in-process dispatch, not an HTTP cancel endpoint. Other execution modes
require their own propagation verification.

### Trigger receipts

`KvWorkerIdempotencyStore.acceptTrigger(input, enqueue, { delayMs })` from
`@netscript/plugin-workers-core/stores` gives one trigger its `WorkerTriggerReceipt`: the
`executionId` of the run and the `acceptedAt` time. The workers API calls it for `triggerJob` and
`triggerTask`.

- Without an `idempotencyKey` every call is a new run.
- With a key, the store saves the receipt before it calls `enqueue`. A later call with the same job
  or task, key and payload returns that receipt. It calls `enqueue` again only when the first call
  did not confirm that the message reached the queue. Both messages carry one execution id, so the
  worker runs one of them.
- The same key with another payload returns `null`. The order of object keys does not matter.
- A key belongs to one job or task. The same key for another target is another run.
- The receipt stays for `NETSCRIPT_WORKERS_IDEMPOTENCY_RECEIPT_TTL_MS` (default seven days) plus
  `delayMs`. After that the key starts a new run.
- A key whose run failed still returns the first receipt. Use a new key to run the work again.
- `findTrigger(input)` looks a key up and starts nothing. Its `WorkerTriggerLookup` has the status
  `unknown`, `accepted` with the receipt, or `conflict` for another payload. The workers API asks it
  before it reads the job or task, so a repeated key also finds its run after the job was removed.

The worker saves the execution under the `executionId` of the message, and that run has one outcome:

- A repeated message neither starts a finished run again nor changes its execution. This holds for as
  long as the key returns the receipt, for completed and for failed runs.
- A run that did not finish, for example because the worker stopped, continues with the next message.
- A worker that refuses the message, for example because the job is disabled, saves a `failed`
  execution with the reason.
- When the worker cannot read a registry or a store, the message goes back to the queue.
- A replay from the dead letters is a new run with a new id.

The execution of a finished run stays readable for `retention.kvRetentionDays` (default 3). Later
`getExecution` answers `NOT_FOUND`, while the key still returns the receipt.

## Checked command sink

Register branded job/task targets with `createWorkerCommandOutboxSink`; delivery topic selects the
copied allowlist entry. The existing supplied trigger receives the stable dedupe key, correlation
and W3C. A receipt is checked for the selected kind/id, nonempty run identity and valid acceptance
time before normalization. Missing, malformed, mismatched and bare status responses cannot settle.
No queue or progress protocol is added. Cancellation is cooperative. The relay publication-to-mark
window and worker effect-to-applied-marker window both permit redelivery; downstream work must be
independently idempotent. Construction needs no permissions; supplied clients own theirs.

`createWorkerCommandClient(client)` turns a typed service client of the workers contract into the
`workers` option of the sink. It sends the dedupe key as `idempotencyKey`, passes the abort signal in
the call context, and returns `acceptedAt` as a `Date`. The payload of a worker command is an object
or `null`; the client refuses other payloads with `CommandRelayError('rejected')`. It accepts only a
receipt with `triggered: true` and a valid time, and turns every error into a failure class of the
relay without its text.
[Send saga commands to the workers service](/services-sdk/command-relay/#send-saga-commands-to-the-workers-service)
shows it in a relay.

| Symbol                          | Kind       | Description                                                               |
| ------------------------------- | ---------- | ------------------------------------------------------------------------- |
| `createWorkerCommandOutboxSink` | function   | Compose a checked existing-worker boundary sink.                          |
| `createWorkerCommandClient`     | function   | Connect a typed workers service client to the sink.                       |
| `WorkerTriggerClient`           | interface  | `triggerJob` and `triggerTask` of a typed workers service client.         |
| `WorkerTriggerRequest`          | type alias | Trigger input that the client sends.                                      |
| `WorkerTriggerCallOptions`      | type alias | Call context with the abort signal.                                       |
| `WorkerCommandTarget`           | type alias | Registered branded job/task target.                                       |
| `WorkerCommandMetadata`         | type alias | Stable dedupe, correlation and W3C propagation.                           |
| `WorkerJobCommandRequest`       | type alias | Selected branded job and decoded payload.                                 |
| `WorkerTaskCommandRequest`      | type alias | Selected branded task and decoded payload.                                |
| `WorkerCommandClientPort`       | interface  | Existing explicit trigger boundary returning raw acceptance for checking. |
| `WorkerCommandSinkOptions`      | type alias | Copied topic target registry and supplied client.                         |
| `CommandJson`                   | type alias | Service-owned canonical decoded data.                                     |
| `CommandTraceContext`           | type alias | Service-owned validated W3C fields.                                       |
| `CommandOutboxDelivery`         | type alias | Service-owned decoded delivery.                                           |
| `CommandOutboxSink`             | interface  | Service-owned documented acceptance boundary.                             |
| `CommandOutboxAcceptance`       | type alias | Service-owned normalized checked identity/time.                           |

### Runtime-schema tasks

`defineTask(id).payload(selectedSchema).handler(...).build()` preserves the selected schema's
payload type and validates input before the task handler. The legacy `.payload<T>()` overload keeps
ordinary task compatibility but provides no runtime schema; durable saga worker-task effects refuse
it. These task effects use the same selected-definition payload validation as job effects.

## KV retention

Each job's `retention.kvRetentionDays` (default 3) bounds terminal execution records under
`workers/executions`. The execution state store and the registry execution-write port both set KV
`expireIn` from `completedAt`; rewriting a result or progress record does not extend that deadline.
Pending, queued, and running executions remain durable while they are open. An explicit
`archiveToDb: false` never causes a database archive in these KV write or cleanup paths.

`DELETE /cleanup` deletes expired terminal execution records. It inspects at most 1000 entries per call and advances to the next page on later calls.
Atomic version checks prevent it from deleting a record updated after inspection. Fresh terminal
records and open executions are preserved. This endpoint also removes legacy execution records
written without TTL; normal new-record expiry is performed by the KV backend and needs no app
session. Job/task definitions remain configuration rather than expiring execution history.

## Watch executions

`KvExecutionState.watchExecutions()` reports each stored execution that is created, changed or
removed, whichever process writes it. The promise resolves once the watch is active, so records that
you read after it leave no gap to the changes:

```ts
import { getKv } from '@netscript/kv';
import { KvExecutionState } from '@netscript/plugin-workers-core/state';

const state = new KvExecutionState({ kv: await getKv() });
const changes = await state.watchExecutions();

for (const execution of await state.listAll({ limit: 20 })) {
  console.log(execution.jobId, execution.status);
}
for await (const change of changes) {
  if (change.type === 'updated') console.log(change.execution.jobId, change.execution.status);
  else console.log('removed', change.executionId);
}
```

| Type | Fields |
| --- | --- |
| `ExecutionChange` | `type: 'updated'` with `executionId` and the `execution` as it is stored at the delivery, or `type: 'deleted'` with `executionId`. |
| `WatchExecutionsOptions` | `signal` ends the watch. `pollInterval` sets the time between two scans of a store that polls (default 500 ms). |

A change never holds an older state than the change before. States that follow each other quickly can
arrive as one change. Redis and Garnet push each write, and Deno KV is scanned at the poll interval.

A custom `RegistryKvStore` needs `watchPrefix`. If its stream has no `ready` promise, a write during
the start of the watch can be missed.

## Discovery metadata

The `@netscript/plugin-workers-core/discovery` entrypoint (`./src/builders/discovery.ts`) exports
`NETSCRIPT_CONTRIBUTION_BUILDERS`. Pass these immutable patterns through the plugin SDK
`additionalBuilders` option. The CLI composes first-party metadata before walking the project, so
single-plugin updates succeed regardless of workers/streams order.

## Next steps

- [`@netscript/plugin-workers`](/reference/workers/): the deployable plugin that binds this core to
  a NetScript host.
- [`@netscript/plugin-triggers-core`](/reference/plugin-triggers-core/): trigger handlers enqueue
  these jobs through `enqueueJob`.
- [`@netscript/plugin-sagas-core`](/reference/plugin-sagas-core/): its `integration/workers`
  helpers dispatch jobs and tasks from saga cascades.
- [`@netscript/plugin-streams-core`](/reference/plugin-streams-core/): the producer behind the
  projected execution stream.
