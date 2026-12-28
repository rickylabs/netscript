// deno-fmt-ignore-file The line breaks of the region belong to the page.
import { accessMeta, baseContract, routeMeta } from '@netscript/contracts';
import { defineDbSpace } from '@netscript/database-drizzle';
import { defineAppDatabase, fromAspire, postgres } from '@netscript/database-drizzle-postgres';
import { workersContract } from '@netscript/plugin-workers-core/contracts/v1';
import { createServiceClient } from '@netscript/sdk/client';
import { implement } from '@orpc/server';
import { eq } from 'drizzle-orm';
import { pgSchema, text, uuid } from 'drizzle-orm/pg-core';
import { z } from 'zod';

const Name = z.object({ name: z.string() });
const Invitation = z.object({ id: z.uuid(), email: z.email() });
const contract = {
  members: {
    invite: baseContract
      .meta(routeMeta({ method: 'POST', path: '/members/invitations' }))
      .meta(accessMeta({ authentication: 'required', authorization: { roles: ['admin'] } }))
      .input(z.object({ email: z.email() }))
      .errors({ ALREADY_MEMBER: { status: 409, data: Name } })
      .output(Invitation),
  },
};
const v1 = implement(contract);
const own = pgSchema('app');
const members = own.table('members', {
  id: uuid().primaryKey(),
  name: text().notNull(),
  email: text().notNull(),
});
const invitations = own.table('invitations', {
  id: uuid().defaultRandom().primaryKey(),
  email: text().notNull(),
});
const database = defineAppDatabase({
  target: postgres({ connection: fromAspire('main') }),
  space: defineDbSpace('app', { schema: { members, invitations } }),
});
const { spaces: { app } } = await database.connect();
const jobs = createServiceClient({
  contract: workersContract,
  serviceName: 'workers-api',
  routerName: 'workers',
});

export const router = {
// #region sample
invite: v1.members.invite.handler(async ({ input, errors }) => {
  const { email } = input;
  const [member] = await app.execute((db) =>
    db.select().from(members)
      .where(eq(members.email, email))
  );
  if (member) { //@fold
    const { name } = member;
    throw errors.ALREADY_MEMBER({ data: { name } }); //@a409
  }
  const [invitation] = await app.execute((db) =>
    db.insert(invitations).values({ email }).returning()
  );
  await jobs.triggerJob({
    id: 'send-invitation',
    payload: invitation,
  });
  return invitation; //@a200
}),
// #endregion
};
