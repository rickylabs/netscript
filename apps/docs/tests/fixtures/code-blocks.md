---
type: reference
title: Code blocks
status: shipped
task: See every kind of code block on one page
when: You check the look and the keyboard of the code blocks
symbols:
  - '@netscript/sdk/client#safe'
---

<!-- role: title -->

# Code blocks

<!-- role: lede -->

Every kind of code block on one page. The tests and the pictures use it.

<!-- role: section -->

## A part of a file

<!-- role: code -->
<!-- file: contracts/versions/v1/members.contract.ts | focus: lines 4 to 9 | point at: ALREADY_MEMBER -->

```ts
invite: baseContract
  .meta(routeMeta({ method: 'POST', path: '/members/invitations' }))
  .meta(accessMeta({ authentication: 'none' }))
  .errors({
    ALREADY_MEMBER: {
      status: 409,
      data: z.object({ name: z.string() }),
    },
  })
  .input(z.object({ email: z.email() }))
  .output(z.object({ id: z.string(), email: z.email() })),
```

<!-- role: section -->

## A complete file

<!-- role: code -->
<!-- file: services/members/src/routers/invite.ts | focus: lines 8 to 11 | point at: errors.ALREADY_MEMBER -->

```ts
import { db } from '@database';
import { v1 } from '@my-app/contracts';
import { jobs } from '../jobs.ts';

export const invite = v1.members.invite.handler(async ({ input, errors }) => {
  const member = await db.client.member.findUnique({ where: { email: input.email } });
  if (member) {
    throw errors.ALREADY_MEMBER({
      message: `${member.name} is already a member.`,
      data: { name: member.name },
    });
  }
  const invitation = await db.client.invitation.upsert({
    where: { email: input.email },
    create: { email: input.email },
    update: {},
  });
  await jobs.triggerJob({ id: 'send-invitation', payload: invitation });
  return invitation;
});
```

<!-- role: section -->

## Several files

<!-- role: code -->
<!-- file: workers/jobs/send-invitation.ts | focus: line 9 -->

```ts
import { createSuccessResult, defineJobHandler } from '@netscript/plugin-workers-core';
import { z } from 'zod';
import { email } from '../email.ts';

const invitation = z.object({ id: z.string(), email: z.email() });

const sendInvitation = defineJobHandler(invitation, async ({ payload, signal }) => {
  const result = await email.send({
    idempotencyKey: `invitation-${payload.id}`,
    from: { email: 'team@acme.example' },
    to: [{ email: payload.email }],
    subject: 'Join your team on Acme',
    text: `Accept the invitation: https://acme.example/invitations/${payload.id}`,
  }, { signal });
  if (result.status !== 'provider_accepted') throw new Error(`Email: ${result.status}`);
  return createSuccessResult({ messageId: result.providerMessageId });
});

export default Object.assign(sendInvitation, {
  id: 'send-invitation',
  retry: { maxRetries: 5, backoff: 'exponential' as const, delayMs: 1_000 },
});
```

<!-- file: workers/email.ts -->

```ts
import { createEnvSecretResolver } from '@netscript/email/routing';
import { createResendEmailTransport } from '@netscript/email/resend';

const baseUrl = Deno.env.get('RESEND_BASE_URL');

export const email = createResendEmailTransport({
  apiKey: { kind: 'env', name: 'RESEND_API_KEY' },
  secrets: createEnvSecretResolver(),
  verifiedFromDomains: ['acme.example'],
  ...(baseUrl ? { baseUrl, allowLoopbackForTesting: true } : {}),
});
```

<!-- role: body -->

The service starts the job. A file that the reader chooses stays open in every block of the page.

<!-- role: code -->
<!-- file: services/members/src/jobs.ts -->

```ts
import { workersContract } from '@netscript/plugin-workers-core/contracts/v1';
import { createServiceClient } from '@netscript/sdk/client';

export const jobs = createServiceClient({
  contract: workersContract,
  serviceName: 'workers-api',
  routerName: 'workers',
});
```

<!-- file: workers/email.ts | focus: lines 6 to 11 -->

```ts
import { createEnvSecretResolver } from '@netscript/email/routing';
import { createResendEmailTransport } from '@netscript/email/resend';

const baseUrl = Deno.env.get('RESEND_BASE_URL');

export const email = createResendEmailTransport({
  apiKey: { kind: 'env', name: 'RESEND_API_KEY' },
  secrets: createEnvSecretResolver(),
  verifiedFromDomains: ['acme.example'],
  ...(baseUrl ? { baseUrl, allowLoopbackForTesting: true } : {}),
});
```

<!-- role: section -->

## Two versions

<!-- role: code -->
<!-- file: services/members/src/main.ts | version: Stable -->

```ts no-check: The page shows the file of an older version.
import { defineService } from '@netscript/service';

await defineService(router, {
  name: 'members',
  version: '1.0.0',
  port: parseInt(Deno.env.get('PORT') || '3001'),
  db: database,
});
```

<!-- file: services/members/src/main.ts | version: Next -->

```ts no-check: The page leaves the imports of router and database out.
import { env } from 'node:process';
import { createServicePreset } from '@netscript/service';

export const routerName = 'members';
export const serviceBuilder = createServicePreset(router, {
  name: 'members',
  version: '1.0.0',
  port: parseInt(env.PORT || '3001'),
  db: database,
});

if (import.meta.main) await serviceBuilder.serve();
```

<!-- role: section -->

## An error

<!-- role: code -->
<!-- file: apps/my-app-web/lib/invite-member.ts | focus: lines 9 to 11 -->

```ts
import { createServiceClient, safe } from '@netscript/sdk/client';
import { MembersContractV1 } from '@my-app/contracts';

const members = createServiceClient({ contract: MembersContractV1, serviceName: 'members' });

export async function inviteMember(email: string) {
  const result = await safe(members.invite({ email }));
  if (result.isSuccess) return `Invitation stored for ${result.data.email}`;
  if (result.isDefined && result.error.code === 'ALREADY_MEMBER') {
    return `${result.error.data.name} can already sign in.`;
  }
  throw result.error;
}
```

<!-- role: code -->
<!-- file: apps/my-app-web/lib/invite-member.ts | case: With an email -->

```ts
export async function inviteMember(email: string) {
  const result = await safe(members.invite({ email }));
  if (result.isSuccess) return `Invitation stored for ${result.data.email}`;
```

<!-- file: apps/my-app-web/lib/invite-member.ts | case: Without | error: TS2345 | cause: The contract requires an email address. -->

```ts
export async function inviteMember(email: string) {
  const result = await safe(members.invite({}));
  if (result.isSuccess) return `Invitation stored for ${result.data.email}`;
```

<!-- role: section -->

## A command

<!-- role: code -->
<!-- file: Terminal | focus: lines 2 to 3 -->

```bash
MEMBERS=http://localhost:58804   # your port differs
curl -X POST $MEMBERS/api/members/invitations \
  -H 'content-type: application/json' -d '{"email":"maya@acme.example"}'
```

<!-- role: result -->

```json
{
  "defined": true,
  "code": "ALREADY_MEMBER",
  "status": 409,
  "message": "Maya Rossi is already a member.",
  "data": { "name": "Maya Rossi" }
}
```

<!-- role: code -->
<!-- file: Terminal -->

```bash
netscript generate plugins
```

<!-- role: result -->

```text
Plugin registry generation complete: 3 written.
```

<!-- role: section -->

## A signature

<!-- role: code -->
<!-- file: Signature | focus: line 1 -->

```ts
async function safe<TOutput, TError = Error>(
  promise: Promise<TOutput> & { __error?: { type: TError } },
): Promise<SafeResult<TOutput, TError>>;
```
