import { eq } from 'drizzle-orm';
import { appSchema, db } from '@database';
import { notFound } from '@netscript/contracts';
import { v1 } from '@my-app/contracts';

export const getById = v1.members.getById.handler(async ({ input, errors }) => {
  const [member] = await db.spaces.app.execute((d) =>
    d.select().from(appSchema.members).where(eq(appSchema.members.id, input.id)).limit(1)
  );
  if (!member) {
    notFound({
      errors,
      resourceId: input.id,
      message: `Member ${input.id} not found`,
    });
  }
  return member;
});
