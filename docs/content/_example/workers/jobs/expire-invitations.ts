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
