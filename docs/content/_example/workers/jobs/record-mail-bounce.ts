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
