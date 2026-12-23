// deno-fmt-ignore-file The line breaks of the region belong to the page.
import { baseContract } from '@netscript/contracts';
import { definePage } from '@netscript/fresh/builders';
import type { RuntimeFormState } from '@netscript/fresh/form';
import { createBearerSdkClientContribution } from '@netscript/plugin-auth-core/sdk';
import { createServiceClient } from '@netscript/sdk/client';
import type { JSX } from 'preact';
import { z } from 'zod';
import { type Session, sessionOf } from './session.ts';

const userSession = createBearerSdkClientContribution<Session>({
  context: { accessToken: 'required' },
  resolveCredential: ({ context }) => context.accessToken,
  responseCache: { mode: 'direct-only' },
});
const invitation = z.object({ id: z.uuid(), email: z.email() });
const members = createServiceClient({
  contract: { invite: baseContract.input(z.object({ email: z.email() })).output(invitation) },
  serviceName: 'members',
  contributions: [userSession],
});
declare function InviteForm(props: RuntimeFormState<{ email: string }>): JSX.Element;

// #region sample
export const { handler, default: page } = definePage()
  .withForm('invite', InviteForm, {
    schema: z.object({ email: z.email() }),
    mutate: (values, { req }) =>
      members.invite(values, { context: sessionOf(req) }),
  })
  .build();
// #endregion

export { page as default };
