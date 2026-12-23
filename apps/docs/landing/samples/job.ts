// deno-fmt-ignore-file The line breaks of the region belong to the page.
import { createResendEmailTransport } from '@netscript/email/resend';
import { createEnvSecretResolver } from '@netscript/email/routing';
import { createSuccessResult, defineJobHandler } from '@netscript/plugin-workers-core';
import { z } from 'zod';

const Invitation = z.object({ id: z.string(), email: z.email() });
const email = createResendEmailTransport({
  apiKey: { kind: 'env', name: 'RESEND_API_KEY' },
  secrets: createEnvSecretResolver(),
  verifiedFromDomains: ['acme.example'],
});

// #region sample
export default defineJobHandler(Invitation, async ({ payload, signal }) => { //@payload
  const result = await email.send({
    idempotencyKey: `invitation-${payload.id}`, //@key
    from: { email: 'team@acme.example' },
    to: [{ email: payload.email }],
    subject: 'Join your team on Acme',
    text: `https://acme.example/i/${payload.id}`,
  }, { signal });
  if (result.status !== 'provider_accepted') {
    throw new Error(result.status); //@fail
  }
  return createSuccessResult();
});
// #endregion
