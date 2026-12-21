import { createSuccessResult, defineJobHandler } from '@netscript/plugin-workers-core';
import { z } from 'zod';

const member = z.object({ id: z.string() });

export default Object.assign(
  defineJobHandler(member, ({ payload }) => Promise.resolve(createSuccessResult(payload))),
  { id: 'send-welcome' },
);
