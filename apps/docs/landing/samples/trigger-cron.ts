// deno-lint-ignore-file require-await
// deno-fmt-ignore-file The line breaks of the region belong to the page.
import { defineScheduledTrigger, enqueueJob } from '@netscript/plugin-triggers-core/builders';
import { defineJob } from '@netscript/plugin-workers-core';
import { z } from 'zod';

const exportMembers = defineJob('export-members')
  .payload(z.object({ scheduledAt: z.string() }))
  .entrypoint('workers/jobs/export-members.ts')
  .build();

// #region sample
export const nightly = defineScheduledTrigger(
  async ({ payload }) => [
    enqueueJob(exportMembers, { //@act
      payload: { scheduledAt: payload.scheduledAt }, //@slot
    }),
  ],
  {
    id: 'nightly-export',
    cron: '0 2 * * *',
    timezone: 'Europe/Zurich', //@zone
  },
);
// #endregion
