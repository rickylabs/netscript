---
type: guide
title: Send multi-channel notifications
status: shipped
task: Deliver an order update to an inbox and subscribed devices
when: Users choose where and when they receive order updates
touches:
  - { path: notifications/contract.ts, ownership: yours }
  - { path: notifications/dispatch.ts, ownership: yours }
symbols:
  - '@netscript/plugin-notifications-core/contract#defineNotificationKind'
  - '@netscript/plugin-notifications-core/contract#defineNotificationContract'
  - '@netscript/plugin-notifications-core/contracts/v1#DispatchOutputSchema'
  - '@netscript/plugin-notifications/processor#createNotificationsProcessorRuntime'
---

<!-- role: title -->

# Send multi-channel notifications

<!-- role: lede -->

Send an order approval to a customer's inbox and push devices. Use the same order event for retries
and check delivery separately from acceptance.

<!-- role: meta -->

[Explore notifications](/explore/?scale=map&node=plugin-notifications)

<!-- role: step -->

## Define the order event

<!-- role: body -->

Install `@netscript/plugin-notifications`. The connector in `plugins/notifications` exposes 36 oRPC
procedures. The contract adds the required `describe` procedure to 35 HTTP paths. A separate SSE
proxy streams inbox changes. Share the contract between the service and the processor child.

<!-- role: code -->

<!-- file: notifications/contract.ts -->

```ts
import {
  defineNotificationContract,
  defineNotificationKind,
} from '@netscript/plugin-notifications-core/contract';
import { z } from 'zod';

export const contract = defineNotificationContract({
  version: 1,
  categories: {
    updates: { label: 'Updates', defaultChannels: ['in_app', 'push'] },
  },
  kinds: [
    defineNotificationKind({
      kind: 'order.approved',
      category: 'updates',
      severity: 'info',
      payload: z.object({ orderId: z.string() }),
    }),
  ],
});
```

<!-- role: body -->

Use `defineNotificationProjections` to render an `inApp` title from `orderId` and a `push` preview
that omits order details. Enable email and SMS only after adding their projections and verified
recipient addresses.

<!-- role: step -->

## Connect delivery channels

<!-- role: table -->

| Channel | Processor setup                                                                                                                                                                                     |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Email   | Pass a transport from `@netscript/email/smtp`, `./resend` or `./bird` to `createEmailChannelAdapter`. Resolve verified addresses with `./verification` and check provider events with `./webhooks`. |
| SMS     | Choose `@netscript/sms/bird` or `./twilio`. Use `@netscript/sms/webhooks` for signed delivery events.                                                                                               |
| Push    | Use `@netscript/push-fcm` for FCM HTTP v1 device tokens and `@netscript/push-webpush` for Web Push subscriptions.                                                                                   |

<!-- role: body -->

Give the API and `createNotificationsProcessorRuntime` the same durable stores. Start the processor
with channel adapters and recipient authority checks. Mount the signature-verified provider callback
at `/webhooks/notifications/:provider` outside the internal API. Correlate each receipt with its
provider message ID.

<!-- role: step -->

## Dispatch from the order service

<!-- role: body -->

Use a server credential authorized for the order's tenant. Reuse the idempotency key when retrying
the same approval. Pass a distinct event ID for a later approval of the same order.

<!-- role: code -->

<!-- file: notifications/dispatch.ts -->

```ts
import { DispatchOutputSchema } from '@netscript/plugin-notifications-core/contracts/v1';

export async function notify(origin: string, token: string, eventId: string) {
  const url = new URL('/api/v1/notifications/dispatch', origin);
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + token,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      kind: 'order.approved',
      idempotencyKey: eventId,
      recipient: { type: 'principal', principalId: 'user-1' },
      payload: { orderId: 'ord-42' },
      ttlSeconds: 1800,
    }),
  });
  if (!response.ok) throw new Error('Dispatch failed ' + response.status);
  return DispatchOutputSchema.parse(await response.json());
}
```

<!-- role: step -->

## Verify preferences and delivery

<!-- role: body -->

Dispatch twice with one event ID. Look for one inbox item and check the SSE update. A `committed`
result records acceptance. Inspect the processor outcome in the DevTools console or MCP App
Inspector to confirm provider delivery.

Mute push for the updates category and dispatch a new event. Confirm the inbox still receives it.
Then enable push and set quiet hours in the recipient's time zone. Compare the next eligible
delivery time with the event expiry. If no delivery window remains, check for `quiet_hours`
suppression.

<!-- role: next -->

- [Operate, compile and deploy](/guides/operations/deploy-and-operate/)
