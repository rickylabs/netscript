import { eq } from 'drizzle-orm';
import { appSchema, db } from '@database';
import { v1 } from '@my-app/contracts';
import { jobs } from '../jobs.ts';

export const invite = v1.members.invite.handler(async ({ input, errors }) => {
  const [member] = await db.spaces.app.execute((tx) =>
    tx.select().from(appSchema.members).where(eq(appSchema.members.email, input.email)).limit(1)
  );
  if (member) {
    throw errors.ALREADY_MEMBER({
      message: `${member.name} is already a member.`,
      data: { name: member.name },
    });
  }
  const invitation = await db.spaces.app.execute(async (tx) => {
    await tx
      .insert(appSchema.invitations)
      .values({ email: input.email })
      .onConflictDoNothing({ target: appSchema.invitations.email });
    const [row] = await tx
      .select()
      .from(appSchema.invitations)
      .where(eq(appSchema.invitations.email, input.email))
      .limit(1);
    return row!;
  });
  await jobs.triggerJob({ id: 'send-invitation', payload: invitation });
  return invitation;
});
