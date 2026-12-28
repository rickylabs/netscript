---
type: guide
title: Run a background job
status: shipped
task: Run work after the response and retry it when it fails
when: The work takes longer than the request, or calls a system that can fail
touches:
  - { path: workers/jobs/send-invitation.ts, ownership: yours }
  - { path: services/members/src/jobs.ts, ownership: yours }
commands:
  - netscript generate plugins
symbols:
  - '@netscript/plugin-workers-core#defineJobHandler'
  - '@netscript/plugin-workers-core#createSuccessResult'
  - '@netscript/sdk/client#createServiceClient'
---

<!-- role: title -->
# Run a background job

<!-- role: lede -->
Queue an email when someone is invited and return at once. The worker sends the email outside the request, and tries again if the mail server fails.

<!-- role: meta -->
You need a project with the workers and streams plugins. You add two files and a test mail server.

<!-- role: body -->
A job is a TypeScript function that a worker process runs from a queue. Delivery is at least once, so the function can run twice for one invitation.

<!-- role: section -->
## Write the job

<!-- role: code -->
<!-- file: workers/jobs/send-invitation.ts | focus: lines 9 and 21 | point at: payload -->
```ts
import { createSuccessResult, defineJobHandler } from '@netscript/plugin-workers-core';
import { z } from 'zod';

const invitation = z.object({ id: z.string(), email: z.email() });

const send = defineJobHandler(invitation, async ({ payload, signal }) => {
  const response = await fetch('http://localhost:8025/send', {
    method: 'POST',
    headers: { 'Idempotency-Key': `invitation-${payload.id}` },
    body: JSON.stringify({ to: payload.email, subject: 'Join your team on Acme' }),
    signal,
  });
  if (!response.ok) {
    throw new Error(`Mail server returned ${response.status}`);
  }
  return createSuccessResult({ invitationId: payload.id });
});

export default Object.assign(send, {
  id: 'send-invitation',
  retry: { maxRetries: 5, backoff: 'exponential' as const, delayMs: 1_000, maxDelayMs: 30_000 },
});
```

<!-- role: margin-note -->
A thrown error starts a retry. `signal` aborts the request at the timeout and during shutdown.

<!-- role: body -->
Register the file. Run this again when you add, rename or remove a job.

<!-- role: code -->
<!-- file: Terminal | focus: line 1 | point at: generate plugins -->
```bash
netscript generate plugins
```

<!-- role: result -->
```text
Plugin registry generation complete: 3 written.
```

<!-- role: recovery -->
**Message:** `Error: Worker job module workers/jobs/send-invitation.ts must export a schema-backed handler as default or handler.`
**Cause:** The file exports something else, such as the result of a builder.
**Fix:** Export the function that `defineJobHandler` returns.

<!-- role: section -->
## Queue it from a service

<!-- role: code -->
<!-- file: services/members/src/jobs.ts | focus: line 11 | point at: triggerJob -->
```ts
import { createServiceClient } from '@netscript/sdk/client';
import { workersContract } from '@netscript/plugin-workers-core/contracts/v1';

const jobs = createServiceClient({
  contract: workersContract,
  serviceName: 'workers-api',
  routerName: 'workers',
});

export function queueInvitation(id: string, email: string) {
  return jobs.triggerJob({ id: 'send-invitation', payload: { id, email } });
}
```

<!-- role: margin-note -->
The response means that the queue has the message. Its `runId` is the ID of the run: `getExecution` returns the run once a worker takes the message.

<!-- role: section -->
## Check the retries

<!-- role: body -->
Save this test mail server as `mail.ts` and run it with `deno run --allow-net mail.ts`. It refuses the first two requests.

<!-- role: code -->
<!-- file: mail.ts | focus: lines 7 to 10 | point at: 503 -->
```ts
const delivered = new Set<string>();
let failures = 2;

Deno.serve({ port: 8025 }, (request) => {
  const time = new Date().toISOString().slice(11, 23);
  const key = request.headers.get('idempotency-key') ?? 'no key';
  if (failures-- > 0) {
    console.log(time, key, '503');
    return new Response(null, { status: 503 });
  }
  const duplicate = delivered.has(key);
  delivered.add(key);
  const result = duplicate ? '200 already delivered' : '200 delivered';
  console.log(time, key, result);
  return Response.json({ duplicate });
});
```

<!-- role: body -->
Copy the address of `workers-api` from the Aspire dashboard and run this command twice.

<!-- role: code -->
<!-- file: Terminal | focus: lines 2 to 4 | point at: send-invitation/trigger -->
```bash
WORKERS=http://localhost:46400   # your port differs
curl -X POST $WORKERS/api/v1/workers/jobs/send-invitation/trigger \
  -H 'content-type: application/json' \
  -d '{"payload":{"id":"inv-37","email":"lucas@example.com"}}'
```

<!-- role: result -->
```text
{"jobId":"send-invitation","triggered":true}
```

<!-- role: result -->
```text
15:12:14.774 invitation-inv-37 503
15:12:15.778 invitation-inv-37 503
15:12:17.779 invitation-inv-37 200 delivered
15:12:19.769 invitation-inv-37 200 already delivered
```

<!-- role: section -->
## Failure behaviour

<!-- role: table -->
| Event | Result |
| --- | --- |
| The handler throws | Five retries after 1, 2, 4, 8 and 16 seconds, then a dead letter |
| The attempt exceeds its timeout, 300 seconds by default | A dead letter without another attempt |
| The payload fails the schema | 422 `VALIDATION_ERROR` for the caller, or the same five retries and a dead letter |
| No job has the ID, here `send-welcome` | 404 `Worker with ID send-welcome not found` |
| The worker dies | The job starts again about 61 seconds later |
| The queue is down | The trigger call fails or waits. It may still have queued the job. |

<!-- role: callout -->
**Validate before you queue.** The jobs API checks the payload against the job's schema only until it restarts. After a restart it accepted a number as the ID and answered `triggered: true`. The worker then retried five times and stored a dead letter with this error:

<!-- role: result -->
```text
Invalid payload for job "send-invitation": Invalid input: expected string, received number; Invalid email address
```

<!-- role: section -->
## Access

<!-- role: body -->
`workers-api` accepts requests without a session. Each caller that can reach its port can start a job with any payload. Keep it on a private network and check permissions in your service before you call `triggerJob`.

<!-- role: section -->
## Operation

<!-- role: body -->
Ask for recent runs with their status, duration, error and payload:

<!-- role: code -->
<!-- file: Terminal | focus: lines 1 to 3 | point at: executions/query -->
```bash
curl -X POST $WORKERS/api/v1/workers/executions/query \
  -H 'content-type: application/json' \
  -d '{"jobId":"send-invitation","limit":5}'
```

<!-- role: margin-note -->
NetScript keeps the payload with the run for three days and returns it here. Queue an ID and load personal data in the job.

<!-- role: body -->
Alert when `deadLetters.depth` in the worker's `/health` response rises above zero.

<!-- role: section -->
## Alternatives

<!-- role: body -->
If the caller needs the result, use a service operation. For several steps with a deadline or an undo, use a saga. For Python, .NET or CPU-bound work, use a task.

<!-- role: next -->
- [Background jobs and crash recovery](/concepts/durability/)
- [Define a contract operation](/guides/apis/define-a-contract/)
