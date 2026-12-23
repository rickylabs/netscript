import { createSuccessResult, defineJobHandler } from '@netscript/plugin-workers-core';
import { mailBounce } from '../invitation-jobs.ts';

export default defineJobHandler(mailBounce, async ({ payload }) => {
  const { appSchema, db } = await import('../../database/mod.ts');
  const { and, eq, invitations, isNull } = appSchema;
  const { invitationId, email, reason } = payload;
  const updated = await db.spaces.app.execute((tx) =>
    tx
      .update(invitations)
      .set({ bounceReason: reason })
      .where(
        and(
          eq(invitations.id, invitationId),
          eq(invitations.email, email),
          isNull(invitations.bounceReason),
        ),
      )
      .returning({ id: invitations.id })
  );
  return createSuccessResult({ recorded: updated.length });
});
