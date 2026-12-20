---
type: guide
title: Coordinate workflows, streams and triggers
status: shipped
task: Keep an order moving when a payment or a subscriber is late
when: A workflow spans requests and clients can disconnect
touches:
  - { path: plugins/sagas/orders.ts, ownership: yours }
  - { path: services/orders/shipment-events.ts, ownership: yours }
commands:
  - netscript generate plugins
symbols:
  - '@netscript/plugin-sagas-core#defineSaga'
  - '@netscript/plugin-sagas-core#schedule'
  - '@netscript/plugin-sagas-core/agent#defineAgent'
  - '@netscript/queue#createTypedQueue'
  - '@netscript/plugin-streams-core#createDurableStream'
---

<!-- role: title -->

# Coordinate workflows, streams and triggers

<!-- role: lede -->

Give a paid order a shipping deadline. Store the decision in a saga and publish changes to a durable
stream so a phone can catch up after a disconnect.

<!-- role: meta -->

[Explore streams](/explore/?scale=map&node=plugin-streams)

<!-- role: step -->

## Start with a verified event

<!-- role: body -->

Install the triggers, workers, sagas and streams plugins in the workspace. Set the payment webhook
verifier to `hmac-sha256` and supply the signing secret on the server. Verify the raw request body
before accepting a payment. Use the provider event ID to deduplicate retries and the order ID to
correlate saga messages.

A scheduled trigger can reconcile missing events. Set its `timezone` to an IANA name such as
`Europe/Paris` for local business days with `@netscript/cron`. For file imports, use a file-watch
trigger backed by `@netscript/watchers`. Wait for a complete file before enqueueing work.

<!-- role: step -->

## Set a shipping deadline

<!-- role: body -->

Register this definition in the sagas plugin. Publish `Paid` and `Shipped` to the same instance. The
timer sends `Late` back to the workflow. The compensation handler records that the order needs a
refund.

<!-- role: code -->

<!-- file: plugins/sagas/orders.ts -->

```ts
import {
  defineSaga,
  sagaCompensate,
  sagaComplete,
  sagaFail,
  schedule,
} from '@netscript/plugin-sagas-core';

type Order = { orderId: string };

export default defineSaga('ship-order')
  .durability('t1')
  .state({ refundDue: false })
  .on<'Paid', Order>('Paid', (_, event) => [
    schedule({ type: 'Late', payload: event.payload }, '1d'),
  ])
  .on<'Shipped', Order>('Shipped', (_, event) => [
    sagaComplete(event.payload),
  ])
  .on<'Late', Order>('Late', (_, event) => [
    sagaCompensate({ type: 'Late', payload: event.payload }, 'Shipping deadline'),
  ])
  .compensate<'Late', Order>('Late', (saga, event) => {
    saga.state = { refundDue: true };
    return [sagaFail('Refund due for ' + event.payload.orderId)];
  })
  .build();
```

<!-- role: body -->

Regenerate the registry with `netscript generate plugins` and start the saga runner with a durable
store. If you construct the runtime yourself, inject a scheduler for `schedule` effects. For agent
workflows, `defineAgent` from `@netscript/plugin-sagas-core/agent` returns the same saga builder.

<!-- role: callout -->

**Compensation records a decision.** A worker still has to issue the refund. Give the refund a
stable payment key and check the provider receipt before repeating a charge reversal.

<!-- role: step -->

## Validate each shipment

<!-- role: body -->

Validate at both ends of the queue. This example selects PostgreSQL explicitly. The queue adapters
under `@netscript/queue/adapters/` are `postgres`, `deno-kv`, `redis` and `amqp` for RabbitMQ.

<!-- role: code -->

<!-- file: services/orders/shipment-events.ts -->

```ts
import { createTypedQueue, QueueProvider } from '@netscript/queue';
import { z } from 'zod';

export const shipments = createTypedQueue(
  'shipment-events',
  z.object({
    orderId: z.string().min(1),
    shipmentId: z.string().min(1),
  }),
  {
    provider: QueueProvider.Postgres,
    validateOnEnqueue: true,
    validateOnDequeue: true,
    onValidationError: 'dlq',
  },
);
```

<!-- role: body -->

A bad enqueue throws `QueueValidationError`. A bad delivery gets a negative acknowledgement without
requeue. Configure the backend dead letter queue (DLQ) and inspect `validation_failed` before
replay. Acknowledge a valid delivery after recording the shipment.

For related KV state, use `@netscript/kv/kvdex` for typed collections, `./singleflight` to share a
concurrent lookup and `./quota` to limit requests per tenant.

<!-- role: step -->

## Deliver an outbound webhook

<!-- role: body -->

Set `records.outbox` to `'required'` on the shipment command. Write the shipment and its outgoing
event in the same transaction. Have a relay enqueue a [delivery job](/guides/jobs/run-a-job/) only
from committed outbox rows. Sign the body, send the event ID as an idempotency key and record the
response before acknowledging delivery.

<!-- role: step -->

## Replay changes on a phone

<!-- role: body -->

Use `createDurableStream` from `@netscript/plugin-streams-core` with a schema for shipment changes.
Set `retention: { kind: 'ttl', ttlSeconds: 604800 }` at creation for a seven-day lifetime. Omitting
retention leaves the log unbounded. Keep stream credentials on the server. Authorize the order at
the proxy and recheck access during live delivery.

Read history over HTTP, then follow server-sent events (SSE) from the last applied offset. Reserve
`@netscript/plugin-streams-core/tcp-sse` for an internal Deno loopback listener using plain HTTP.
Reload a fresh snapshot if the stream has expired.

In Expo, give `createStreamCollectionV1` from `@netscript/sdk/streams/collections` a streaming
fetch, entity parser and key selector. Subscribe with `useStreamLiveQueryV1` from
`@netscript/sdk/streams/react`. Dispose the TanStack DB binding when the screen closes.

<!-- role: step -->

## Verify recovery

<!-- role: body -->

Disconnect the phone after payment, ship the order and reconnect. Check that the saved offset
advances and the collection shows one shipment. On a second order, let the timer fire without
shipping. Check the failed saga for `refundDue` and verify one refund receipt.

<!-- role: next -->

- [Build a durable AI chat](/guides/ai/build-a-durable-chat/)
