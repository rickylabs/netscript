/** The words of "Background jobs", and the small objects that stand in its sentences. */
import { env, flap, mark, type Page, slip } from './page.ts';
import { line, type Pt, shape } from './shape.ts';

const ink = (d: string) => `<g class="v"><path class="f" d="${d}"/></g>`;
const icon = (d: string) => `<path class="i" style="stroke-width:1.6" d="${d}"/>`;

export const page: Page = {
  id: 'jobs',
  title: 'Background jobs',
  lead:
    'The members service queues a job and answers the form. The worker sends the email afterwards.',
  h: [290, 408],
  hc: 232,
  hint: 'Send an invitation {order} to queue its email job.',
  steps: [
    {
      name: 'Queue',
      text:
        '<p>Sending an invitation {order} adds a job to the queue before the request returns. A worker {worker} takes the oldest job {run} and sends the email {mail}. The message {held} stays in the queue, leased to that worker, until the worker acknowledges it {done}.</p><p>A worker runs one job at a time by default. Set WORKERS_CONCURRENCY to change it.</p>',
      goals: ['Send three invitations {order}', 'Queue a job while another is running {run}'],
    },
    {
      name: 'Retries',
      text:
        '<p>The worker retries a failed attempt {fail} after a wait {again}. This job sets exponential backoff: it waits 1, 2 and 4 seconds. After four failed attempts the worker moves it to the dead letter queue {dead}.</p><p>The default policy is three retries with a fixed delay of 1 second.</p>',
      goals: [
        'Stop the mail server and see an attempt fail {fail}',
        'Start the mail server and see the retry succeed {done}',
      ],
    },
    {
      name: 'Recovery',
      text:
        '<p>When a worker crashes during a job {lost}, the message stays in the queue {held} until its visibility timeout of 60 seconds expires. Then a worker can take it again {order}, and the job runs from the beginning.</p><p>A running worker renews the lease every 20 seconds, so a job can run longer than 60 seconds. On a normal shutdown the worker has 19 seconds to finish the running job.</p>',
      goals: [
        'Crash the worker after it sends the email {mail}',
        'Start the worker and see a duplicate email {twice}',
      ],
    },
    {
      name: 'Idempotency',
      text:
        '<p>Delivery is at least once, so a job can send the same email twice {twice}. Pass the invitation number to the mail service as an idempotency key {key}. The service skips an email it has already sent {mail}.</p><p>For database writes, use a unique constraint on the same key.</p>',
      goals: [
        'Add the idempotency key {key}',
        'Repeat the crash and see one email for the invitation {mail}',
      ],
    },
  ],
  controls: [['mail', 'Stop mail', 1], ['worker', 'Crash worker', 2], ['long', 'Long job', 2], [
    'key',
    'Add key',
    3,
  ]],
  hot: [['order', 'Send invitation', [0, 38, 84, 88], [0, 24, 84, 88]]],
  counts: ['Invitations {order}', 'Attempts {run}', 'Emails {mail}', 'Duplicate emails {twice}'],
  // Four buttons in one row on a phone: each gets the width of its words, and they share the rest.
  css: '@container(max-width:599px){#jobs .bar .pl{flex-basis:auto}}',
  symbols: {
    order: mark('wait', slip),
    run: mark('run', slip, { more: ink(line([[0, 3], [11, 14], [0, 14]] as Pt[])) }),
    held: mark('held', slip, { t: 0, x: 3.5, y: 2.5 }),
    fail: mark('fail', slip, { more: icon('M4.5 5.5l5 5M9.5 5.5l-5 5') }),
    dead: mark('dead', slip, {
      more: '<path class="i" style="stroke-width:1.1" d="M3 4h8v8h-8zM5.5 6.5l3 3M8.5 6.5l-3 3"/>',
    }),
    again: mark('again', slip, { more: icon('M10.5 4v4h-4M10.5 8L8 5.5H4v5.5h6.5') }),
    done: mark('done', slip, { more: icon('M3.8 7.5l2.4 2.4l4.4-4.8') }),
    lost: mark('lost', [[0, 0], [13, 13], [0, 13]], { t: 2, x: 3.5, y: 4 }) +
      mark('lost', [[0, 0], [9, 0], [13, 4], [13, 13]], { t: 2, x: 7.5, y: 0 }),
    mail: mark('mail', env, { t: 2, x: 4, y: 3, more: flap }),
    twice: mark('mail', env, { t: 2, x: 3, y: 5.5, more: flap }) +
      mark('mail bad', env, { t: 2, x: 6, y: 1.5, more: flap }),
    worker: mark('worker', shape(17, 13, 0, 3), {
      x: 4,
      y: 2,
      more: '<path class="wf" d="M2.5 2.5h7v8h-7z"/>',
    }),
    key:
      '<path class="i" style="stroke-width:1.8" d="M3 6h6v7H3zM9 9.5h9.5M14.5 9.5v4M18.5 9.5v3.5"/>',
  },
};
