import { createEnvSecretResolver } from '@netscript/email/routing';
import { createResendEmailTransport } from '@netscript/email/resend';

const baseUrl = Deno.env.get('RESEND_BASE_URL');

export const email = createResendEmailTransport({
  apiKey: { kind: 'env', name: 'RESEND_API_KEY' },
  secrets: createEnvSecretResolver(),
  verifiedFromDomains: ['acme.example'],
  ...(baseUrl ? { baseUrl, allowLoopbackForTesting: true } : {}),
});
