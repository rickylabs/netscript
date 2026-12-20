import { defineWebhook, enqueueJob } from '@netscript/plugin-triggers-core/builders';
import { mailBounce, recordMailBounce } from '../workers/invitation-jobs.ts';

export const mailBounced: ReturnType<typeof defineWebhook<'mail-bounced'>> = defineWebhook(
  async (event) => {
    const payload = await mailBounce.parseAsync(event.payload.body);
    return [enqueueJob(recordMailBounce, { payload, idempotencyKey: event.idempotencyKey })];
  },
  {
    id: 'mail-bounced',
    path: '/api/v1/webhooks/mail-bounced',
    verifier: 'hmac-sha256',
    secretEnv: 'MAIL_WEBHOOK_SECRET',
  },
);
