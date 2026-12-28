---
layout: layouts/base.vto
title: Relay committed command intents
description: Compose the shipped outbox relay with PostgreSQL and checked acceptance.
templateEngine: [vento, md]
order: 32
---

# Relay committed command intents

The command outbox records delivery intent in the business transaction. The relay later claims due
rows, decodes them, publishes to a registered sink and marks them published under the live claim
token. It uses `@netscript/service/commands/relay`; the shipped PostgreSQL store comes from
`@netscript/database/commands/postgres`. Neither import nor construction starts a timer, connection,
queue or background loop.

Start with the [command guide](/services-sdk/commands/). Use the
[service relay reference](/reference/service/#command-outbox-relay) for symbols and
[operations](/services-sdk/command-operations/) for recovery and retention.

## Compose one relay in your existing backend

Construct a pooled PostgreSQL command client with `createPostgresCommandClient` after applying the
outbox migration. The example delivers to the [sagas plugin](/durable-workflows/sagas/). Its HTTP
publisher finds the sagas API through Aspire or `SAGAS_API_URL`. The publisher has no deadline of
its own, so the example sets one that ends well before the lease. The checked sink verifies that
the API accepted this message type. The acceptance time is when the publisher received that answer.

```ts
import { createCommandOutboxRelay } from '@netscript/service/commands/relay';
import {
  createPostgresCommandClient,
  createPostgresCommandOutboxRelayStore,
} from '@netscript/database/commands/postgres';
import { createSagaPublisher } from '@netscript/plugin-sagas/runtime';
import { createSagaCommandOutboxSink } from '@netscript/plugin-sagas-core/integration/commands';

const DESTINATION = 'sagas';
const RETRY_DELAY_MS = 1000;
const PUBLISH_TIMEOUT_MS = 10000;
const client = createPostgresCommandClient({
  connectionString: Deno.env.get('DATABASE_URL') ?? 'postgres://postgres:postgres@127.0.0.1:5432/app',
});
const store = createPostgresCommandOutboxRelayStore(client.transactions, {
  transactionTimeoutMs: 5000,
});
const publisher = createSagaPublisher({
  fetcher: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(PUBLISH_TIMEOUT_MS) }),
});
const sink = createSagaCommandOutboxSink({ id: DESTINATION, publisher });
const relay = createCommandOutboxRelay({
  store,
  sinks: new Map([[DESTINATION, sink]]),
  clock: { now: () => new Date() },
  ids: { next: () => crypto.randomUUID() },
  batchSize: 8,
  concurrency: 2,
  leaseMs: 30000,
  maxAttempts: 5,
  maxRetryDelayMs: RETRY_DELAY_MS,
  retryAt: (_attempt, now) => new Date(now.getTime() + RETRY_DELAY_MS),
  classify: () => 'unavailable',
});

// Register these callbacks with your existing scheduler and shutdown lifecycle.
async function scheduledDrain(signal: AbortSignal): Promise<number> {
  return await relay.drainOnce(signal);
}
async function shutdown(): Promise<void> {
  await relay.stop();
  await client.close();
}
```

The example's classifier conservatively treats unknown publisher failures as `unavailable`. The
checked sink's `CommandRelayError` preserves its finite classification without calling that
fallback. Adapt classification and backoff to your documented transport contract; never persist
raw exception messages. Register the callbacks with the backend that already owns scheduling.
`defineService` does not automatically schedule a relay. Use one composed relay rather than adding
a second outbox polling loop in a worker or browser.

`destination` selects a sink by its `id`. The sagas sink sends `topic` as the message type, so the
`counter.changed` row from the command example needs a saga that handles `counter.changed` with the
payload `{ value: string }`.

## Send saga commands to the workers service

A saga with `.durableWorkerCommands()` writes its worker commands to
`netscript_command_outbox` in the schema of the sagas database space. A connection finds tables
outside its `search_path` only by schema, so pass that schema to the store. `nsSagasSpace.namespace`
from `@netscript/plugin-sagas/database/postgres` holds the name.

`createWorkerCommandOutboxSink` maps each `topic` to one registered job or task, and
`createWorkerCommandClient` connects it to a [typed workers client](/background-processing/workers/#trigger-a-job-from-a-typed-client).
This process runs the recovery relay, which owns its own loop:

```ts
import { createServiceClient } from '@netscript/sdk/client';
import {
  createPostgresCommandClient,
  createPostgresCommandOutboxRelayStore,
} from '@netscript/database/commands/postgres';
import { nsSagasSpace } from '@netscript/plugin-sagas/database/postgres';
import { workersContract } from '@netscript/plugin-workers/contracts';
import { defineJob } from '@netscript/plugin-workers-core';
import {
  createWorkerCommandClient,
  createWorkerCommandOutboxSink,
} from '@netscript/plugin-workers-core/integration/commands';
import { runCommandRelay } from '@netscript/service/commands/relay';

const sendInvoice = defineJob('send-invoice').entrypoint('./jobs/send-invoice.ts').build();

const commands = createPostgresCommandClient({
  connectionString: Deno.env.get('DATABASE_URL') ?? 'postgres://postgres:postgres@127.0.0.1:5432/app',
});
const sink = createWorkerCommandOutboxSink({
  id: 'workers',
  targets: new Map([['invoice', { kind: 'job' as const, id: sendInvoice.id }]]),
  workers: createWorkerCommandClient(
    createServiceClient({
      contract: workersContract,
      serviceName: 'workers-api',
      routerName: 'workers',
    }),
  ),
});

export async function relaySagaCommands(signal: AbortSignal): Promise<void> {
  try {
    await runCommandRelay({
      store: createPostgresCommandOutboxRelayStore(commands.transactions, {
        transactionTimeoutMs: 5000,
        schema: nsSagasSpace.namespace,
        recovery: true,
        root: commands.root,
      }),
      sinks: new Map([[sink.id, sink]]),
      signal,
    });
  } finally {
    await commands.close();
  }
}
```

The sink sends the outbox `dedupeKey` as the `idempotencyKey` of the trigger. When the relay sends a
command again, the workers service answers with the same `runId` and `acceptedAt`, and the job runs
once. The outbox row stores both as `acceptance_identity` and `accepted_at`; read the run with
[`getExecution`](/reference/workers/#trigger-procedures-rpc-routes). A key has to stay with one
payload: the workers service refuses the same key with another payload.

`netscript db migrate` adds the columns, checks and indexes for `recovery: true` to the outbox of
the sagas plugin. [Outbox migrations](/reference/sagas/#outbox-migrations) lists the locks they take.

## Follow the three boundaries

| Boundary | What is durable | What remains unproven |
| --- | --- | --- |
| Command returns `applied` or `replayed` | Business mutation, receipt (when keyed), audit and outbox intent | Sink acceptance and external effect |
| Sagas sink accepts | The message is in the sagas queue | Saga transition and its effects |
| Checked worker sink accepts | The receipt with run id and acceptance time, and the message in the worker queue | Job success and remote receiver effect |
| Relay settlement succeeds | Published marker and normalized acceptance in the same live-token write | Receiver effect; saga or job may still fail |

Publication precedes settlement. A crash after sink acceptance but before outbox settlement can
publish again after lease expiry. Keep the same outbox `id`, `dedupeKey` and correlation on redelivery.
The sagas sink sends the outbox `id` as the saga idempotency key. The worker acceptance key is
`dedupeKey`; it need not equal the outbox row ID. A generic sink may return `void` for its
documented boundary, but that carries no checked acceptance metadata. Do not use that to bypass
the workers acceptance protocol.

`drainOnce` returns the number of rows successfully settled published, not the number claimed or
the number of completed jobs. Overlapping calls queue and share the relay's concurrency bound.
`stop` prevents new work, signals publishers and awaits every queued/active drain, including a
publisher that ignores cancellation. Await it during shutdown; supply bounded publisher deadlines.

On shutdown the relay returns rows whose publication has not started. It requests a retry
one millisecond later under the live claim token, bypassing the normal backoff policy.
At most `concurrency` shutdown releases run together, independently of active publishers.
The relay checks lease expiry again immediately before dispatch. Expired rows wait for reclaim.
Here `unavailable` means the relay stopped before dispatch. The sink was never called.
A caller aborting a drain also returns untouched rows with the same one-millisecond delay.
After dispatch, cancellation leaves uncertain work leased until expiry. If a checked acceptance
arrives during stop while the lease is live, the relay tries to record it under the current token.
The settlement signal allows up to 500 ms or the remaining lease, whichever is shorter. Storage
must honor cancellation. Keep the sink idempotent across all attempts.

Each claim increments the stored count, including a claim returned during clean shutdown.
After an interruption on the last configured attempt, a replacement can still publish.
The relay allows up to three further claims, so the last eligible claim is
`maxAttempts + 3`. On a later active drain, a count above that ceiling becomes terminal
with `timeout`. This is a total claim limit. It cannot tell you how often a worker crashed
or how many calls the sink rejected. Inspect retained rows when diagnosing recovery.
Shutdown itself never applies this ceiling.

## Bound retries and retain failures

A drain claims at most `batchSize` rows. A failed delivery is released with a finite failure class
and a future `retryAt` while its attempt count is below `maxAttempts`. Otherwise it becomes terminal.
All classes use this attempt policy; the names `rejected` and `misconfigured` do not create a
separate automatic no-retry rule. Backoff must be strictly later than now and within
`maxRetryDelayMs`; an invalid classifier or backoff becomes `misconfigured`.

Expired ownership cannot settle a row. If publication settlement throws, the error reaches the
scheduler and the row remains leased for expiry/recovery: never issue a speculative release after
an uncertain commit. Claim and release errors also surface. Handle those in existing supervision,
keep alerts finite, and reconcile with [durable receipts](/services-sdk/command-operations/#reconcile-a-lost-response).

## Deliver outbound webhooks

The [outbound-webhooks recipe](/orchestration-runtime/how-to/outbound-webhooks/#source-deliveries-from-committed-command-outbox-rows)
wraps a checked worker sink to preserve the command outbox ID as `deliveryId`, select an authorized
endpoint, sign the persisted body and retain exhausted HTTP attempts in a DLQ. Use that adapter
when choosing a webhook-delivery job; the counter job mapping above is a separate payload schema.

A published outbox row records worker acceptance, not remote HTTP delivery. Webhook delivery is
**at-least-once**; receivers must atomically deduplicate the stable delivery identity with their
domain effect. [Inbound webhook verification]({{ 'tut:ingest-webhook' |> xref }}) handles requests
arriving at a service. It neither drains this outbox nor proves outbound delivery. See
[command security](/services-sdk/command-security/) for trusted actor and endpoint boundaries.
