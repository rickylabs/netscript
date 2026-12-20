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

export const expiry: z.ZodType<{ scheduledAt: string }> = z.object({
  scheduledAt: z.iso.datetime(),
});

export const expireInvitations: JobDefinition<'expire-invitations', z.infer<typeof expiry>> =
  defineJob('expire-invitations')
    .payload(expiry)
    .entrypoint('workers/jobs/expire-invitations.ts')
    .build();
