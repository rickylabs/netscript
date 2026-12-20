---
type: guide
title: Receive a signed webhook
status: shipped
task: Verify a mail provider’s signature and record the first bounce for an invitation
when: Your mail provider retries webhook deliveries
replaces:
  - background-processing/workers.md#enqueue-from-a-trigger
  - durable-workflows/triggers.md#minimal-example-a-verified-payment-webhook
  - durable-workflows/triggers.md#the-webhook-definition
  - durable-workflows/triggers.md#hmac-verification
  - durable-workflows/triggers.md#endpoints
  - durable-workflows/triggers.md#author-and-call-a-trigger
  - durable-workflows/triggers.md#how-it-wires-to-the-rest-of-the-app
  - durable-workflows/triggers.md#production-notes
  - orchestration-runtime/how-to/outbound-webhooks.md
  - orchestration-runtime/how-to/outbound-webhooks.md#signing-and-receiver-deduplication
  - orchestration-runtime/how-to/outbound-webhooks.md#non-goals
  - orchestration-runtime/how-to/outbound-webhooks.md#next-steps
  - reference/plugin-triggers-core/index.md#receive-a-github-webhook-and-verify-its-signature
touches:
  - { path: workers/invitation-jobs.ts, ownership: yours }
  - { path: triggers/mail-bounced.ts, ownership: yours }
  - { path: database/sqlite/schema/schema.prisma, ownership: yours }
  - { path: workers/jobs/record-mail-bounce.ts, ownership: yours }
commands:
  - netscript generate plugins
symbols:
  - '@netscript/plugin-workers-core#createSuccessResult'
  - '@netscript/plugin-workers-core#defineJobHandler'
  - '@netscript/plugin-workers-core#defineJob'
  - '@netscript/plugin-workers-core#JobDefinition'
  - '@netscript/plugin-triggers-core/builders#enqueueJob'
  - '@netscript/plugin-triggers-core/builders#defineWebhook'
  - '@netscript/plugin-triggers-core/adapters#HmacSha256WebhookVerifier'
---

<!-- role: title -->

# Receive a signed webhook

<!-- role: lede -->

Record a bounced invitation email once, even when the mail provider repeats the webhook. The
triggers API verifies the HMAC-SHA256 signature over the raw request body. A worker saves the bounce
reason against the matching invitation.

<!-- role: meta -->

Use a [project with workers, streams and triggers](/start/project-structure/). Set
`MAIL_WEBHOOK_SECRET` to the shared signing secret in the environment of `triggers-api`.

<!-- role: step -->

## Define the bounce payload

<!-- role: body -->

Create the shared job definition in `workers/invitation-jobs.ts`. The provider sends the invitation
UUID, recipient address and reason.

<!-- role: code -->
<!-- file: workers/invitation-jobs.ts (excerpt) -->

```ts
import { defineJob, type JobDefinition } from '@netscript/plugin-workers-core';
import { z } from 'zod';

export const mailBounce: z.ZodType<{ invitationId: string; email: string; reason: string }> = z
  .object({
    invitationId: z.uuid(),
    email: z.email(),
    reason: z.string().trim().min(1),
  });

export const recordMailBounce: JobDefinition<'record-mail-bounce', z.infer<typeof mailBounce>> =
  defineJob('record-mail-bounce')
    .payload(mailBounce)
    .entrypoint('workers/jobs/record-mail-bounce.ts')
    .build();
```

<!-- role: step -->

## Verify the delivery and queue the job

<!-- role: code -->
<!-- file: triggers/mail-bounced.ts -->

```ts
import { defineWebhook, enqueueJob } from '@netscript/plugin-triggers-core/builders';
import { mailBounce, recordMailBounce } from '../workers/invitation-jobs.ts';

export const mailBounced: ReturnType<typeof defineWebhook<'mail-bounced'>> = defineWebhook(
  async (event) => {
    const payload = await mailBounce.parseAsync(event.payload.body);
    return [enqueueJob(recordMailBounce, { payload, idempotencyKey: event.idempotencyKey })];
  },
  {
    id: 'mail-bounced',
    path: '/api/v1/webhooks/mail-bounced',
    verifier: 'hmac-sha256',
    secretEnv: 'MAIL_WEBHOOK_SECRET',
  },
);
```

<!-- role: body -->

Configure the provider to POST JSON to `/api/v1/webhooks/mail-bounced` on `triggers-api`. Send
`sha256=` followed by the hexadecimal digest in `X-Hub-Signature-256`. Set `X-Idempotency-Key` to
the provider’s delivery ID and reuse that ID on retries.

<!-- role: step -->

## Save the first bounce reason

<!-- role: body -->

Add `bounceReason String?` to the `Invitation` model in `database/sqlite/schema/schema.prisma`.
Apply the schema change to your database and regenerate the client. The job updates a row only while
the reason is null.

<!-- role: code -->
<!-- file: workers/jobs/record-mail-bounce.ts -->

```ts
import { createSuccessResult, defineJobHandler } from '@netscript/plugin-workers-core';
import { mailBounce } from '../invitation-jobs.ts';

export default defineJobHandler(mailBounce, async ({ payload }) => {
  const { db } = await import('../../database/mod.ts');
  const { invitationId, email, reason } = payload;
  const { count } = await db.client.invitation.updateMany({
    where: { id: invitationId, email, bounceReason: null },
    data: { bounceReason: reason },
  });
  return createSuccessResult({ recorded: count });
});
```

<!-- role: body -->

Run `netscript generate plugins` and restart the trigger and worker processes.

<!-- role: section -->

## Check the signature

<!-- role: body -->

Test the verifier locally with a temporary key. Change the body after signing to check that even a
trailing space invalidates the signature.

<!-- role: code -->
<!-- file: Terminal -->

```bash
deno eval '
import { createHmac, randomBytes } from "node:crypto";
import { HmacSha256WebhookVerifier } from "@netscript/plugin-triggers-core/adapters";
const secret = randomBytes(32).toString("hex");
const body = JSON.stringify({
  invitationId: crypto.randomUUID(), email: "ada@acme.example", reason: "Unknown mailbox"
});
const digest = createHmac("sha256", secret).update(body).digest("hex");
const signatureHeader = "X-Hub-Signature-256";
const headers = new Headers({ [signatureHeader]: "sha256=" + digest });
const verifier = new HmacSha256WebhookVerifier({ signatureHeader });
for (const text of [body, body + " "]) {
  const bytes = new TextEncoder().encode(text);
  console.log(await verifier.verify({ headers, secret, body: bytes }));
}'
```

<!-- role: result -->

```text
{ ok: true, idempotencyKey: undefined }
{ ok: false, reason: "invalid-signature" }
```

<!-- role: recovery -->

**Symptom:** The provider receives HTTP 401. **Cause:** Verification failed before the trigger ran.
**Fix:** Check the signing secret and header name. Preserve the request bytes through the proxy.

<!-- role: body -->

Send a test delivery for an existing invitation twice. HTTP 202 confirms acceptance. Check that
`bounceReason` holds the first reason. A second execution of the job returns `recorded: 0`.

<!-- role: section -->

## Limits of signature verification

<!-- role: body -->

The signature covers the body. A valid signature alone cannot distinguish a replay. The database
condition protects the write even if a sender changes the idempotency key.

<!-- role: body -->

The handler validates the payload after acceptance. A malformed email can therefore fail processing
after HTTP 202. Check the trigger event before asking the provider to resend.

<!-- role: next -->

- [Run a job on a schedule](/guides/jobs/run-on-a-schedule/)
- [Background jobs and crash recovery](/concepts/durability/)
