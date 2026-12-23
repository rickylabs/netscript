// deno-fmt-ignore-file The line breaks of the region belong to the page.
import { baseContract } from '@netscript/contracts';
import { createBearerSdkClientContribution } from '@netscript/plugin-auth-core/sdk';
import { createServiceClient } from '@netscript/sdk/client';
import { createInProcessTransport } from '@netscript/sdk/in-process';
import { z } from 'zod';
import type { Session } from './session.ts';

const Name = z.object({ name: z.string() });
const Invitation = z.object({ id: z.uuid(), email: z.email() });
const contract = {
  invite: baseContract
    .input(z.object({ email: z.email() }))
    .errors({ ALREADY_MEMBER: { status: 409, data: Name } })
    .output(Invitation),
};
const userSession = createBearerSdkClientContribution<Session>({
  context: { accessToken: 'required' },
  resolveCredential: ({ context }) => context.accessToken,
  responseCache: { mode: 'direct-only' },
});
declare const app: Extract<Parameters<typeof createInProcessTransport>[0], { app: unknown }>['app'];

// #region sample
export const members = createServiceClient({
  contract,
  serviceName: 'members',
  contributions: [userSession],
  transport: createInProcessTransport({ app }), //@in
});
// #endregion
