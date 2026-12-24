/** One recorded trace: a request that invites a person, and the job that sends the email. */

export type ProcessId = 'web' | 'members' | 'workers-api' | 'worker';

/** A span: its name, its start and its length in milliseconds, its detail and its short name. */
export type Span = readonly [
  /** Without the number that oRPC adds to a validation, as in `validate_input.0`. */
  name: string,
  start: number,
  length: number,
  detail?: string,
  /** Only the main spans have one. The others show when the reader asks for all. */
  label?: string,
];

/** The first span of a process is the process itself. */
export const SPANS: Readonly<Record<ProcessId, readonly Span[]>> = {
  web: [
    ['POST', 0, 9.843, 'POST http://localhost:46505/members/invite 200'],
    ['rpc.client', 0.504, 9.195, '', 'rpc.client'],
    ['POST', 0.632, 9.052, 'POST http://localhost:46501/api/rpc/v1/members/invite 200'],
  ],
  members: [
    ['POST', 1.341, 8.128, 'POST http://localhost:46501/api/rpc/v1/members/invite 200'],
    ['POST /api/*', 1.498, 7.938, 'POST http://localhost:46501/api/rpc/v1/members/invite 200'],
    ['orpc.v1/members/invite', 2.33, 6.68],
    ['find_procedure', 2.379, 0.025],
    ['decode_input', 2.421, 0.066],
    ['call_procedure', 2.504, 6.475],
    ['middleware.policy', 2.565, 6.393],
    ['validate_input', 2.619, 0.023, '', 'validate_input'],
    ['handler', 2.648, 6.256, '', 'handler'],
    [
      'SELECT members',
      2.891,
      0.96,
      'select "id", "name", "email" from "app"."members" where "app"."members"."email" = $1',
      'SELECT members',
    ],
    [
      'INSERT invitations',
      4.175,
      1.082,
      'insert into "app"."invitations" ("id", "email") values (default, $1) returning "id", "email"',
      'INSERT invitations',
    ],
    ['orpc.triggerJob', 5.461, 3.434, '', 'triggerJob'],
    ['encode_input', 5.51, 0.068],
    ['send_request', 5.605, 3.155],
    ['rpc.client', 5.666, 3.081],
    ['POST', 5.785, 2.951, 'POST http://localhost:46500/api/rpc/v1/workers/triggerJob 200'],
    ['decode_response', 8.772, 0.116],
    ['validate_output', 8.914, 0.033, '', 'validate_output'],
  ],
  'workers-api': [
    ['POST', 6.121, 2.394, 'POST http://localhost:46500/api/rpc/v1/workers/triggerJob 200'],
    ['POST /api/*', 6.249, 2.229, 'POST http://localhost:46500/api/rpc/v1/workers/triggerJob 200'],
    ['orpc.v1/workers/triggerJob', 6.775, 1.398],
    ['find_procedure', 6.835, 0.031],
    ['decode_input', 6.893, 0.079],
    ['call_procedure', 6.997, 1.149],
    ['middleware.policy', 7.114, 1.018],
    ['validate_input', 7.147, 0.053, '', 'validate_input'],
    ['handler', 7.211, 0.885, '', 'handler'],
    ['queue.enqueue', 7.809, 0.28, 'publish on jobs, redis', 'queue.enqueue'],
    ['validate_output', 8.104, 0.02],
  ],
  worker: [
    ['queue.dequeue', 37.191, 47.373, 'receive on jobs, redis'],
    ['job.execute', 38.942, 45.595, 'send-invitation', 'job.execute'],
    ['POST', 39.697, 42.15, 'POST http://localhost:46504/emails 200', 'POST /emails'],
  ],
};

export const SPAN_COUNT: number = Object.values(SPANS).flat().length;

export interface TracePart {
  readonly title: string;
  /** The time that the width shows, in milliseconds. */
  readonly from: number;
  readonly to: number;
  readonly ticks: readonly number[];
  readonly processes: readonly {
    readonly id: ProcessId;
    readonly name: string;
    readonly operation: string;
  }[];
}

export const TRACE: readonly TracePart[] = [
  {
    title: 'Request',
    from: 0,
    to: 9.9,
    ticks: [0, 2, 4, 6, 8],
    processes: [
      { id: 'web', name: 'Web app', operation: 'POST /members/invite' },
      { id: 'members', name: 'Members service', operation: 'members.invite' },
      { id: 'workers-api', name: 'Job service', operation: 'workers.triggerJob' },
    ],
  },
  {
    title: 'Job, 27 ms after the response',
    from: 37,
    to: 88,
    ticks: [40, 50, 60, 70, 80],
    processes: [{ id: 'worker', name: 'Worker', operation: 'send-invitation' }],
  },
];

/** What is open at first. */
export const OPEN_PROCESS: ProcessId = 'members';
export const OPEN_SPAN = 'SELECT members';
