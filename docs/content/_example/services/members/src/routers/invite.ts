import { db } from '@database';
import { v1 } from '@my-app/contracts';
import { jobs } from '../jobs.ts';

export const invite = v1.members.invite.handler(async ({ input, errors }) => {
  const member = await db.client.member.findUnique({ where: { email: input.email } });
  if (member) {
    throw errors.ALREADY_MEMBER({
      message: `${member.name} is already a member.`,
      data: { name: member.name },
    });
  }
  const invitation = await db.client.invitation.upsert({
    where: { email: input.email },
    create: { email: input.email },
    update: {},
  });
  await jobs.triggerJob({ id: 'send-invitation', payload: invitation });
  return invitation;
});
