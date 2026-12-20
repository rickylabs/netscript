---
type: overview
title: Move work to a background job
status: shipped
task: Choose how to start work after a request
when: You need to send mail, run a script or respond to an external event
replaces:
  - background-processing/how-to/index.md
  - background-processing/how-to/restrict-worker-task-permissions.md#next-steps
  - background-processing/index.md
  - background-processing/polyglot-tasks.md#next-steps
  - background-processing/workers.md#when-to-use-a-job
  - background-processing/workers.md#how-it-compares
  - capabilities/triggers.md
  - durable-workflows/triggers.md
  - durable-workflows/triggers.md#what-it-is
  - durable-workflows/triggers.md#next-steps
  - orchestration-runtime/how-to/outbound-webhooks.md#retry-budget-outcome-and-dead-letters
symbols:
  - '@netscript/plugin-workers-core/contracts/v1#workersContract'
  - '@netscript/sdk/client#createServiceClient'
---

<!-- role: title -->

# Move work to a background job

<!-- role: lede -->

A job is a TypeScript function that a worker runs from a queue. The members service can return as
soon as the queue accepts an invitation email. The worker can retry delivery while the person who
sent the invitation continues using the app.

<!-- role: section -->

## When to use a job or a task

<!-- role: table -->

| What starts the work                          | What to use                                     |
| --------------------------------------------- | ----------------------------------------------- |
| A member invites a colleague                  | Queue a job from the service.                   |
| A member requests an export that needs Python | Run the script as a task in a separate process. |
| The mail provider reports a bounce            | Verify the signed webhook and queue a job.      |
| Invitations expire each morning               | Use a scheduled trigger to queue a job.         |

<!-- role: body -->

A trigger decides when to queue work. For a bounce, the job records the reason in the database. Keep
the operation in the service if the caller needs the result before continuing.

<!-- role: section -->

## Queue an invitation

<!-- role: body -->

Once the [invitation job](/guides/jobs/run-a-job/) is registered, call the workers API from the
members service.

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

<!-- role: body -->

Pass the invitation ID and email address to the job with
`await jobs.triggerJob({ id: 'send-invitation', payload: { id, email } })`. The reply confirms that
the queue accepted the message. Check the run record for the outcome.

<!-- role: body -->

If the mail provider accepts the email and the worker crashes before acknowledging the message,
another worker can send the email again. Use the invitation ID as the provider’s idempotency key.
After the last failed attempt, inspect the dead letter queue before you repeat the delivery.

<!-- role: next -->

- [Run a background job](/guides/jobs/run-a-job/)
- [Run a Python task](/guides/jobs/run-a-python-task/)
- [Receive a signed webhook](/guides/jobs/receive-a-webhook/)
- [Run a job on a schedule](/guides/jobs/run-on-a-schedule/)
- [Set the time zone and locale](/guides/time-and-locale/)
- [Background jobs and crash recovery](/concepts/durability/)
