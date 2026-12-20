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
