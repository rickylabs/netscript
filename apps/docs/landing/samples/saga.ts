// deno-fmt-ignore-file The line breaks of the region belong to the page.
import {
  defineSaga,
  sagaComplete,
  type SagaCorrelationKey,
  sagaFail,
  schedule,
} from '@netscript/plugin-sagas-core';
import { workerJobEffect } from '@netscript/plugin-sagas-core/integration/workers';
import { defineJob } from '@netscript/plugin-workers-core/builders';
import { z } from 'zod';

type Invitation = { id: string; email: string };
type InvitationEvent = { type: string; payload: Invitation & { id: SagaCorrelationKey } };
const sendReminder = defineJob('send-reminder')
  .payload(z.object({ id: z.string(), email: z.string() }))
  .handler(() => ({ success: true }))
  .build();

// #region sample
export default defineSaga('invitation')
  .durableWorkerCommands()
  .correlate<InvitationEvent>(({ payload }) => payload.id) //@key
  .state({ status: 'open' })
  .on<'Sent', Invitation>('Sent', (_, { payload }) => [
    schedule({ type: 'Reminder', payload }, '3d'), //@remind
    schedule({ type: 'Expired', payload }, '7d'),
  ])
  .on<'Reminder', Invitation>('Reminder', ({ state }, { payload }) =>
    state.status === 'open'
      ? [workerJobEffect(sendReminder, payload, { //@job
        destination: 'workers',
        topic: 'send-reminder',
      })]
      : [])
  .on<'Accepted', Invitation>('Accepted', ({ state }, { payload }) => {
    state.status = 'accepted';
    return [sagaComplete(payload)]; //@accept
  })
  .on<'Expired', Invitation>('Expired', ({ state }) =>
    state.status === 'open' ? [sagaFail('expired')] : []) //@fail
  .build();
// #endregion
