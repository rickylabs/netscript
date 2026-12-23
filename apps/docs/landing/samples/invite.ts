// deno-fmt-ignore-file The line breaks of the region belong to the page.
import { accessMeta, baseContract, routeMeta } from '@netscript/contracts';
import { workersContract } from '@netscript/plugin-workers-core/contracts/v1';
import { createServiceClient } from '@netscript/sdk/client';
import { implement } from 'npm:@orpc/server@2.0.0-beta.55';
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
declare const db: {
  member: { findUnique(query: { where: { email: string } }): Promise<{ name: string } | null> };
  invitation: {
    create(query: { data: { email: string } }): Promise<{ id: string; email: string }>;
  };
};
const jobs = createServiceClient({
  contract: workersContract,
  serviceName: 'workers-api',
  routerName: 'workers',
});

export const members = {
// #region sample
invite: v1.members.invite.handler(async ({ input, errors }) => {
  const { email } = input;
  const member = await db.member.findUnique({
    where: { email },
  });
  if (member) { //@fold
    const { name } = member;
    throw errors.ALREADY_MEMBER({ data: { name } }); //@a409
  }
  const invitation = await db.invitation.create({ data: { email } });
  await jobs.triggerJob({
    id: 'send-invitation',
    payload: invitation,
  });
  return invitation; //@a200
}),
// #endregion
};
