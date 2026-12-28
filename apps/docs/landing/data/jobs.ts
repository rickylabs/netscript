/** Background work: what the figures of the chapter say. */
import type { DocumentedChoice, Fact } from '../parts.tsx';

/** What happens to the job in the timeline. */
export const JOB_NEWS = {
  first:
    'Worker 1 stopped during the call. Its lease of 60 s ended, and worker 2 ran the job with the same key.',
  start: 'A job is on the queue. Worker 1 takes it and calls an external API.',
  queued: 'The job is on the queue, and the request that created it has its answer.',
  queuedWithoutApi: 'The job is on the queue. The external API refuses calls.',
  done: 'The handler returned, and the message left the queue.',
  doneAgain: 'The second worker made the same call with the same idempotency key.',
  failed:
    'The call failed in the first attempt and in three retries. The message is stored as a dead letter.',
  stopped: (worker: number): string =>
    `Worker ${worker} stopped during the call. Nobody renews the lease, so it ends 60 s after the ` +
    'last renewal.',
  idleStopped: (worker: number): string =>
    `Worker ${worker} is stopped. The other worker takes the next job.`,
  started: 'Both workers take jobs.',
  refused: 'Each call fails now. The worker retries after one second.',
  accepted: 'The external API accepts calls again.',
} as const;

export const JOB_FACTS: readonly Fact[] = [
  {
    line: 'payload',
    title: 'Payload schema',
    text: "A message that doesn't match never reaches your handler.",
  },
  {
    line: 'key',
    title: 'Idempotency key',
    text: 'A job can run twice. With this key, Resend sends the email once within 24 hours.',
  },
  {
    line: 'fail',
    title: 'Error',
    text: '3 retries, then the message goes to the dead letter queue. You can send it again from ' +
      'there.',
  },
];

/** What a command writes in one transaction, in the order of the code. */
export const RECORDS = [
  { line: 'receipt', name: 'Receipt', table: 'netscript_command_receipt' },
  { line: 'row', name: 'Your row', table: 'invitation' },
  { line: 'audit', name: 'Audit record', table: 'netscript_command_audit' },
  { line: 'outbox', name: 'Outbox', table: 'netscript_command_outbox' },
] as const;

const ID = 'c5a6ab52';
/** The object stays on one line. */
const ANSWER = `{\u00a0id:\u00a0"${ID}"\u00a0}`;

export interface CommandRequest {
  readonly label: string;
  /** What each record gets. */
  readonly writes: readonly string[];
  /** How many records the request reaches. */
  readonly reaches: number;
  readonly after: string;
}

/** The second request has the same key, so the receipt answers and nothing else is written. */
export const COMMAND_REQUESTS: readonly CommandRequest[] = [
  {
    label: 'First request',
    writes: [
      `key 5f0c9e21, answer ${ANSWER}`,
      `id ${ID}, email jonas@example.com`,
      `invited, by maya, invitation ${ID}`,
      'send-invitation, published_at null',
    ],
    reaches: 4,
    after: 'After the commit, a relay in your app publishes the outbox. When the process crashes ' +
      'in between, the message is still there.',
  },
  {
    label: 'Same request again',
    writes: [
      `key 5f0c9e21 is there, answer ${ANSWER}`,
      'nothing to write',
      'nothing to write',
      'nothing to write',
    ],
    reaches: 1,
    after: 'The caller gets the first response again, and nothing is written twice.',
  },
];

export interface WorkKind extends DocumentedChoice {
  readonly path: string;
  readonly sample: string;
  readonly facts: readonly Fact[];
}

export const WORK_KINDS: readonly WorkKind[] = [
  {
    value: 'saga',
    label: 'Saga',
    text: 'A workflow with state and timers.',
    link: 'workflow',
    page: '/durable-workflows/sagas/#the-builder-api',
    path: 'sagas/invitation.ts',
    sample: 'saga.ts',
    facts: [
      { line: 'key', title: 'Instance', text: 'One for each invitation.' },
      {
        line: 'remind',
        title: 'Timer',
        text: 'For minutes or for months. It survives a restart.',
      },
      {
        line: 'job',
        title: 'Job',
        text: 'The job and the new state go into one transaction.',
      },
      {
        line: 'accept',
        title: 'End',
        text: 'Completes the instance. A late timer then does nothing.',
      },
      {
        line: 'fail',
        title: 'Failure',
        text: 'Ends the instance with a reason. A step can also have its compensation.',
      },
    ],
  },
  {
    value: 'schedule',
    label: 'Schedule',
    text: 'Cron with a time zone.',
    link: 'Cron',
    page: '/durable-workflows/triggers/#scheduled-triggers-cron-without-a-daemon',
    path: 'triggers/nightly-export.ts',
    sample: 'trigger-cron.ts',
    facts: [
      {
        line: 'act',
        title: 'Action',
        text: 'Returns the jobs to enqueue, with their retries and dead letter queue.',
      },
      {
        line: 'slot',
        title: 'One key for each slot',
        text: 'A slot that fires twice enqueues one job.',
      },
      { line: 'zone', title: 'Time zone', text: 'Any IANA time zone.' },
    ],
  },
  {
    value: 'webhook',
    label: 'Webhook',
    text: 'Signed calls from other systems.',
    link: 'Signed calls',
    page: '/durable-workflows/triggers/#hmac-verification',
    path: 'triggers/mail-bounced.ts',
    sample: 'trigger-webhook.ts',
    facts: [
      {
        line: 'body',
        title: 'Handler',
        text: 'Runs after the response, with retries. A repeated event is dropped.',
      },
      {
        line: 'path',
        title: 'Endpoint',
        text: 'Stores the event before the sender gets its 202.',
      },
      {
        line: 'verify',
        title: 'Signature',
        text: 'Checked before anything is stored. You can write your own verifier.',
      },
    ],
  },
  {
    value: 'task',
    label: 'Task',
    text: 'A program in another language.',
    link: 'program',
    page: '/background-processing/polyglot-tasks/#minimal-example',
    path: 'workers/tasks/export-members.ts',
    sample: 'trigger-task.ts',
    facts: [
      {
        line: 'runtime',
        title: 'Runtime',
        text: 'Deno, Python, .NET, shell, PowerShell, cmd or any executable.',
      },
      {
        line: 'entry',
        title: 'Process',
        text: 'Its output lands in your logs and its spans in your trace.',
      },
      {
        line: 'limit',
        title: 'Time limit',
        text: 'The process is stopped when its time is up.',
      },
    ],
  },
];
