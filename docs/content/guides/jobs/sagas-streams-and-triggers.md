---
type: guide
title: Coordinate workflows, streams and triggers
status: shipped
task: Expire an invitation and replay membership changes after a disconnect
when: A workflow spans requests and clients can disconnect
touches:
  - { path: plugins/sagas/invitations.ts, ownership: yours }
  - { path: services/members/acceptances.ts, ownership: yours }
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

Give an invitation an acceptance deadline. Store the decision in a saga and publish changes to a
durable stream so a phone can catch up after a disconnect.

<!-- role: meta -->

<!-- system-path: Streams -->

[Open path in Explorer](/explore/?view=system&scenario=plugin-streams&scale=map&node=plugin-streams)

<!-- role: step -->

## Start with a verified event

<!-- role: body -->

Install the triggers, workers, sagas and streams plugins in the workspace. Set the invitation
webhook verifier to `hmac-sha256` and supply the signing secret on the server. Verify the raw
request body before recording an acceptance. Use the provider event ID to deduplicate retries and
the invitation ID to correlate saga messages.

A scheduled trigger can reconcile missing events. Set its `timezone` to an IANA name such as
`Europe/Paris` for local business days with `@netscript/cron`. For file imports, use a file-watch
trigger backed by `@netscript/watchers`. Wait for a complete file before enqueueing work.

<!-- role: step -->

## Set an acceptance deadline

<!-- role: body -->

Register this definition in the sagas plugin. Publish `Sent` and `Accepted` to the same instance.
The timer sends `Late` back to the workflow. The compensation handler records that the invitation
needs to be revoked.

<!-- role: code -->

<!-- file: plugins/sagas/invitations.ts -->

```ts
import {
  defineSaga,
  sagaCompensate,
  sagaComplete,
  sagaFail,
  schedule,
} from '@netscript/plugin-sagas-core';

type Invitation = { invitationId: string };

export default defineSaga('invite-member')
  .durability('t1')
  .state({ revocationDue: false })
  .on<'Sent', Invitation>('Sent', (_, event) => [
    schedule({ type: 'Late', payload: event.payload }, '1d'),
  ])
  .on<'Accepted', Invitation>('Accepted', (_, event) => [
    sagaComplete(event.payload),
  ])
  .on<'Late', Invitation>('Late', (_, event) => [
    sagaCompensate({ type: 'Late', payload: event.payload }, 'Acceptance deadline'),
  ])
  .compensate<'Late', Invitation>('Late', (saga, event) => {
    saga.state = { revocationDue: true };
    return [sagaFail('Revocation due for ' + event.payload.invitationId)];
  })
  .build();
```

<!-- role: body -->

Regenerate the registry with `netscript generate plugins` and start the saga runner with a durable
store. If you construct the runtime yourself, inject a scheduler for `schedule` effects. For agent
workflows, `defineAgent` from `@netscript/plugin-sagas-core/agent` returns the same saga builder.

<!-- role: callout -->

**Compensation records a decision.** A worker still has to revoke the invitation. Use the invitation
ID as the idempotency key and check that it is still pending before revoking it.

<!-- role: step -->

## Validate each acceptance

<!-- role: body -->

Validate at both ends of the queue. This example selects PostgreSQL explicitly. The queue adapters
under `@netscript/queue/adapters/` are `postgres`, `deno-kv`, `redis` and `amqp`. Set
`provider: QueueProvider.RabbitMQ` (`'rabbitmq'`) to select the `amqp` adapter.

<!-- role: code -->

<!-- file: services/members/acceptances.ts -->

```ts
import { createTypedQueue, QueueProvider } from '@netscript/queue';
import { z } from 'zod';

export const acceptances = createTypedQueue(
  'acceptances',
  z.object({
    invitationId: z.string().min(1),
    memberId: z.string().min(1),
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
replay. Acknowledge a valid delivery after recording the acceptance.

For related KV state, use `@netscript/kv/kvdex` for typed collections, `./singleflight` to share a
concurrent lookup and `./quota` to limit requests per tenant.

<!-- role: step -->

## Deliver an outbound webhook

<!-- role: body -->

Set `records.outbox` to `'required'` on the acceptance command. Write the membership and its
outgoing event in the same transaction. Have a relay enqueue a
[delivery job](/guides/jobs/run-a-job/) only from committed outbox rows. Sign the body, send the
event ID as an idempotency key and record the response before acknowledging delivery.

If the receiver was offline when retries ran out, inspect the first record in the delivery queue's
`DeadLetterStorePort` with `await store.list({ limit: 1 })`. Once the receiver recovers, run
`await store.reprocess(({ payload }) => deliveries.enqueue(payload), { limit: 1 })` on that queue's
store. Keep the original event ID in the payload and verify one receipt at the receiver.

<!-- role: step -->

## Replay changes on a phone

<!-- role: body -->

Use `createDurableStream` from `@netscript/plugin-streams-core` with a schema for membership
changes. Set `retention: { kind: 'ttl', ttlSeconds: 604800 }` at creation for a seven-day lifetime.
Omitting retention leaves the log unbounded. Keep stream credentials on the server. Authorize access
to the member list at the proxy and recheck access during live delivery.

Read history over HTTP, then follow server-sent events (SSE) from the last applied offset. Reserve
`@netscript/plugin-streams-core/tcp-sse` for an internal Deno loopback listener using plain HTTP.
Reload a fresh snapshot if the stream has expired.

In Expo, give `createStreamCollectionV1` from `@netscript/sdk/streams/collections` a streaming
fetch, entity parser and key selector. Subscribe with `useStreamLiveQueryV1` from
`@netscript/sdk/streams/react`. Dispose the TanStack DB binding when the screen closes.

<!-- role: step -->

## Verify recovery

<!-- role: body -->

Disconnect the phone, accept an invitation and reconnect. Check that the saved offset advances and
the collection shows one new member. Let a second invitation expire. In Aspire, check the saga
runner logs for the failure and verify that the worker revoked the pending invitation.

<!-- role: next -->

- [Send multi-channel notifications](/guides/notifications/send-notifications/)
