import { db } from '@database';
import { notFound } from '@netscript/contracts';
import { v1 } from '@my-app/contracts';

export const getById = v1.members.getById.handler(async ({ input, errors }) => {
  const member = await db.client.member.findUnique({ where: { id: input.id } });
  if (!member) {
    notFound({ errors, resourceId: input.id, message: `Member ${input.id} not found` });
  }
  return member;
});
