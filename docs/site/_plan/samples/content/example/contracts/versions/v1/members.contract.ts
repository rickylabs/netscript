// Two operations. `netscript service add --name members` writes the rest of this file.
import { baseContract } from '@netscript/contracts';
import { z } from 'zod';

export const MembersContractV1 = {
  invite: baseContract
    .route({ method: 'POST', path: '/members/invitations' })
    .meta({ access: { authentication: 'required', authorization: { roles: ['admin'] } } })
    .errors({ ALREADY_MEMBER: { status: 409, data: z.object({ name: z.string() }) } })
    .input(z.object({ email: z.email() }))
    .output(z.object({ id: z.string(), email: z.email() })),
  getById: baseContract
    .route({ method: 'GET', path: '/members/{id}' })
    .meta({ access: { authentication: 'none' } })
    .input(z.object({ id: z.uuid() }))
    .output(z.object({ id: z.string(), name: z.string(), email: z.string() })),
};
