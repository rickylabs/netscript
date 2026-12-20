---
type: guide
title: Run a job on a schedule
status: shipped
task: Expire invitations seven days after creation at the next daily run
when: A delayed run must use the original cutoff
replaces:
  - durable-workflows/triggers.md#scheduled-triggers-cron-without-a-daemon
touches:
  - { path: workers/invitation-jobs.ts, ownership: yours }
  - { path: triggers/expire-invitations.ts, ownership: yours }
  - { path: workers/jobs/expire-invitations.ts, ownership: yours }
  - { path: database/sqlite/schema/schema.prisma, ownership: yours }
commands:
  - netscript generate plugins
symbols:
  - '@netscript/plugin-workers-core#createSuccessResult'
  - '@netscript/plugin-workers-core#defineJobHandler'
  - '@netscript/plugin-workers-core#defineJob'
  - '@netscript/plugin-workers-core#JobDefinition'
  - '@netscript/plugin-triggers-core/builders#enqueueJob'
  - '@netscript/plugin-triggers-core/builders#defineScheduledTrigger'
---

<!-- role: title -->

# Run a job on a schedule

<!-- role: lede -->

Schedule invitation expiry for 02:00 UTC each day. The trigger passes the scheduled minute to a job.
The job uses that timestamp to find invitations at least seven days old, even if the worker starts
late.

<!-- role: meta -->

Use a [project with workers, streams and triggers](/start/project-structure/) and the SQLite
invitation model.

<!-- role: step -->

## Define the expiry job

<!-- role: body -->

Add the definition below to `workers/invitation-jobs.ts`. If you already have the
[mail bounce job](/guides/jobs/receive-a-webhook/), keep the existing imports.

<!-- role: code -->
<!-- file: workers/invitation-jobs.ts (excerpt) -->

```ts
import { defineJob, type JobDefinition } from '@netscript/plugin-workers-core';
import { z } from 'zod';
```

<!-- role: code -->
<!-- file: workers/invitation-jobs.ts (excerpt) -->

```ts
export const expiry: z.ZodType<{ scheduledAt: string }> = z.object({
  scheduledAt: z.iso.datetime(),
});

export const expireInvitations: JobDefinition<'expire-invitations', z.infer<typeof expiry>> =
  defineJob('expire-invitations')
    .payload(expiry)
    .entrypoint('workers/jobs/expire-invitations.ts')
    .build();
```

<!-- role: step -->

## Schedule the daily run

<!-- role: code -->
<!-- file: triggers/expire-invitations.ts -->

```ts
import { defineScheduledTrigger, enqueueJob } from '@netscript/plugin-triggers-core/builders';
import { expireInvitations } from '../workers/invitation-jobs.ts';

export const dailyExpiry: ReturnType<typeof defineScheduledTrigger<'expire-invitations'>> =
  defineScheduledTrigger(
    (event) =>
      Promise.resolve([
        enqueueJob(expireInvitations, {
          payload: { scheduledAt: event.payload.scheduledAt },
          idempotencyKey: event.idempotencyKey,
        }),
      ]),
    { id: 'expire-invitations', cron: '0 2 * * *', timezone: 'UTC' },
  );
```

<!-- role: body -->

The trigger adapter passes the cron expression and `timezone` to `@netscript/cron`. The first field
sets the minute and the second sets the hour. Keep the schedule in UTC and
[format local times for readers](/guides/time-and-locale/).

<!-- role: step -->

## Update invitations at the cutoff

<!-- role: body -->

Add `expiredAt DateTime?` to `Invitation` in `database/sqlite/schema/schema.prisma`. Apply the
change and regenerate the client. Keep the original creation time in `createdAt`.

<!-- role: code -->
<!-- file: workers/jobs/expire-invitations.ts -->

```ts
import { createSuccessResult, defineJobHandler } from '@netscript/plugin-workers-core';
import { expiry } from '../invitation-jobs.ts';

export default defineJobHandler(expiry, async ({ payload }) => {
  const { db } = await import('../../database/mod.ts');
  const scheduledAt = new Date(payload.scheduledAt);
  const cutoff = new Date(scheduledAt);
  cutoff.setUTCDate(cutoff.getUTCDate() - 7);
  const { count } = await db.client.invitation.updateMany({
    where: { createdAt: { lte: cutoff }, expiredAt: null },
    data: { expiredAt: scheduledAt },
  });
  return createSuccessResult({ expired: count });
});
```

<!-- role: body -->

Run `netscript generate plugins` and restart the trigger and worker processes. The trigger uses the
trigger ID and scheduled minute as the idempotency key. The database filter also excludes
invitations that a previous execution expired.

<!-- role: section -->

## Check a delayed run

<!-- role: body -->

Call the trigger handler with a delay of five minutes. Inspect the job payload before sending
anything to the queue.

<!-- role: code -->
<!-- file: Terminal -->

```bash
deno eval '
import { dailyExpiry } from "./triggers/expire-invitations.ts";
const scheduledAt = "2026-01-08T02:00:00.000Z";
const firedAt = "2026-01-08T02:05:00.000Z";
const [action] = await dailyExpiry.handler({
  triggerId: dailyExpiry.id, kind: "scheduled", idempotencyKey: "expiry-test",
  payload: { scheduledAt, firedAt, cron: dailyExpiry.cron, timezone: dailyExpiry.timezone }
}, { triggerId: dailyExpiry.id, now: () => new Date(firedAt) });
console.log(action.jobId, action.options.payload.scheduledAt);
'
```

<!-- role: result -->

```text
expire-invitations 2026-01-08T02:00:00.000Z
```

<!-- role: recovery -->

**Symptom:** The payload shows 02:05 UTC. **Cause:** The trigger copied `firedAt` into the job.
**Fix:** Copy `event.payload.scheduledAt` and repeat the check.

<!-- role: body -->

An invitation created at 02:00 UTC on 1 January qualifies. An invitation created one second later
stays open. Running the job again with the same payload leaves the original expiry time intact.

<!-- role: section -->

## Limits of the schedule

<!-- role: body -->

Check that the triggers process has `Deno.cron` available. Without it, `@netscript/cron` falls back
to an interval of 24 hours from registration. That interval can start at any hour.

<!-- role: body -->

The scheduler keeps registrations in memory. A stopped scheduler can miss a run. The next run
includes older invitations whose `expiredAt` is still null.

<!-- role: next -->

- [Set the time zone and locale](/guides/time-and-locale/)
- [Background jobs and crash recovery](/concepts/durability/)
