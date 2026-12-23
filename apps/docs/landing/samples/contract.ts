// deno-fmt-ignore-file The line breaks of the region belong to the page.
import { accessMeta, baseContract, routeMeta } from '@netscript/contracts';
import { z } from 'zod';

const Name = z.object({ name: z.string() });
const Invitation = z.object({ id: z.uuid(), email: z.email() });

export const members = {
// #region sample
invite: baseContract
  .meta(routeMeta({
    method: 'POST',
    path: '/members/invitations', //@route
  }))
  .meta(accessMeta({
    authentication: 'required', //@a401
    authorization: { roles: ['admin'] }, //@a403
  }))
  .input(z.object({ email: z.email() })) //@a400
  .errors({
    ALREADY_MEMBER: { status: 409, data: Name },
  })
  .output(Invitation),
// #endregion
};
