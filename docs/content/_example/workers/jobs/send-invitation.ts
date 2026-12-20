import { createSuccessResult, defineJobHandler } from '@netscript/plugin-workers-core';
import { z } from 'zod';
import { email } from '../email.ts';

const invitation = z.object({ id: z.string(), email: z.email() });

const sendInvitation = defineJobHandler(invitation, async ({ payload, signal }) => {
  const result = await email.send({
    idempotencyKey: `invitation-${payload.id}`,
    from: { email: 'team@acme.example' },
    to: [{ email: payload.email }],
    subject: 'Join your team on Acme',
    text: `Accept the invitation: https://acme.example/invitations/${payload.id}`,
  }, { signal });
  if (result.status !== 'provider_accepted') throw new Error(`Email: ${result.status}`);
  return createSuccessResult({ messageId: result.providerMessageId });
});

export default Object.assign(sendInvitation, {
  id: 'send-invitation',
  retry: { maxRetries: 5, backoff: 'exponential' as const, delayMs: 1_000 },
});
