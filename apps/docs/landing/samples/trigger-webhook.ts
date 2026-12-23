// deno-lint-ignore-file require-await
// deno-fmt-ignore-file The line breaks of the region belong to the page.
import { defineWebhook, enqueueJob } from '@netscript/plugin-triggers-core/builders';
import { defineJob } from '@netscript/plugin-workers-core';
import { z } from 'zod';

const Bounce = z.object({ email: z.email() });
const recordBounce = defineJob('record-bounce')
  .payload(Bounce)
  .entrypoint('workers/jobs/record-bounce.ts')
  .build();

// #region sample
export const mailBounced = defineWebhook(
  async ({ payload }) => [
    enqueueJob(recordBounce, { payload: Bounce.parse(payload.body) }), //@body
  ],
  {
    id: 'mail-bounced',
    path: '/webhooks/mail-bounced', //@path
    verifier: 'hmac-sha256', //@verify
    secretEnv: 'MAIL_WEBHOOK_SECRET',
  },
);
// #endregion
