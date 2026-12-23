import { createSuccessResult, defineJobHandler } from '@netscript/plugin-workers-core';
import { expiry } from '../invitation-jobs.ts';

export default defineJobHandler(expiry, async ({ payload }) => {
  const { appSchema, db } = await import('../../database/mod.ts');
  const { and, invitations, isNull, lte } = appSchema;
  const scheduledAt = new Date(payload.scheduledAt);
  const cutoff = new Date(scheduledAt);
  cutoff.setUTCDate(cutoff.getUTCDate() - 7);
  const expired = await db.spaces.app.execute((tx) =>
    tx
      .update(invitations)
      .set({ expiredAt: scheduledAt })
      .where(and(lte(invitations.createdAt, cutoff), isNull(invitations.expiredAt)))
      .returning({ id: invitations.id })
  );
  return createSuccessResult({ expired: expired.length });
});
