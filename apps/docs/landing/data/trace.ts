/** One recorded trace: a request that invites a person, and the job that sends the email. */

export type ProcessId = 'web' | 'members' | 'workers-api' | 'worker';

/** A span: its name, its start and its length in milliseconds, its detail and its short name. */
export type Span = readonly [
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
    ['POST', 0, 7.376, 'POST http://localhost:46505/members/invite 200'],
    ['rpc.client', 0.471, 6.793, '', 'rpc.client'],
    ['POST', 0.536, 6.714, 'POST http://localhost:46501/api/rpc/v1/members/invite 200'],
  ],
  members: [
    ['POST', 0.791, 6.284, 'POST http://localhost:46501/api/rpc/v1/members/invite 200'],
    ['POST /api/rpc/*', 0.986, 6.067, 'POST http://localhost:46501/api/rpc/v1/members/invite 200'],
    ['orpc.v1/members/invite', 1.701, 5.008],
    ['find_procedure', 1.71, 0.007],
    ['decode_input', 1.725, 0.037],
    ['parse_standard_body', 1.731, 0.025],
    ['call_procedure', 1.773, 4.919],
    ['middleware.decorated', 1.801, 4.879],
    ['validate_input', 1.826, 0.012, '', 'validate_input'],
    ['handler', 1.841, 4.813, '', 'handler'],
    ['prisma:client:operation', 1.904, 0.712],
    ['prisma:client:serialize', 1.925, 0.023],
    [
      'prisma:client:db_query',
      2.076,
      0.513,
      'SELECT "Member"."id", "Member"."name", "Member"."email" FROM "Member" WHERE ("Member"."email" = $1 AND 1=1) LIMIT $2 OFFSET $3',
      'SELECT Member',
    ],
    ['prisma:client:operation', 2.648, 1.594],
    ['prisma:client:serialize', 2.662, 0.015],
    ['prisma:client:start_transaction', 2.724, 0.19],
    [
      'prisma:client:db_query',
      2.948,
      0.208,
      'SELECT "Invitation"."id" FROM "Invitation" WHERE ("Invitation"."email" = $1 AND 1=1) OFFSET $2',
    ],
    [
      'prisma:client:db_query',
      3.191,
      0.219,
      'INSERT INTO "Invitation" ("id","email") VALUES ($1,$2) RETURNING "Invitation"."id"',
      'INSERT Invitation',
    ],
    [
      'prisma:client:db_query',
      3.441,
      0.18,
      'SELECT "Invitation"."id", "Invitation"."email" FROM "Invitation" WHERE "Invitation"."id" = $1 LIMIT $2 OFFSET $3',
    ],
    ['prisma:client:commit_transaction', 3.648, 0.575],
    ['prisma:client:db_query', 3.667, 0.509, 'COMMIT', 'COMMIT'],
    ['orpc.triggerJob', 4.301, 2.348, '', 'triggerJob'],
    ['encode_request', 4.319, 0.057],
    ['send_request', 4.384, 2.194],
    ['rpc.client', 4.485, 2.088],
    ['POST', 4.531, 2.034, 'POST http://localhost:46500/api/rpc/v1/workers/triggerJob 200'],
    ['decode_response', 6.584, 0.062],
    ['parse_standard_body', 6.597, 0.042],
    ['validate_output', 6.66, 0.015, '', 'validate_output'],
  ],
  'workers-api': [
    ['POST', 4.723, 1.724, 'POST http://localhost:46500/api/rpc/v1/workers/triggerJob 200'],
    [
      'POST /api/rpc/*',
      4.896,
      1.53,
      'POST http://localhost:46500/api/rpc/v1/workers/triggerJob 200',
    ],
    ['orpc.v1/workers/triggerJob', 5.213, 0.877],
    ['find_procedure', 5.225, 0.011],
    ['decode_input', 5.245, 0.041],
    ['parse_standard_body', 5.25, 0.028],
    ['call_procedure', 5.296, 0.774],
    ['middleware.decorated', 5.325, 0.737],
    ['validate_input', 5.34, 0.026, '', 'validate_input'],
    ['handler', 5.37, 0.662, '', 'handler'],
    ['queue.enqueue', 5.73, 0.297, 'publish on jobs, redis', 'queue.enqueue'],
    ['validate_output', 6.04, 0.016],
  ],
  worker: [
    ['queue.dequeue', 52.322, 46.149, 'receive on jobs, redis'],
    ['job.execute', 53.722, 44.729, 'send-invitation', 'job.execute'],
    ['POST', 54.244, 41.771, 'POST http://localhost:46504/emails 200', 'POST /emails'],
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
    to: 7.4,
    ticks: [0, 2, 4, 6],
    processes: [
      { id: 'web', name: 'Web app', operation: 'POST /members/invite' },
      { id: 'members', name: 'Members service', operation: 'members.invite' },
      { id: 'workers-api', name: 'Job service', operation: 'workers.triggerJob' },
    ],
  },
  {
    title: 'Job, 45 ms after the response',
    from: 52,
    to: 99,
    ticks: [60, 70, 80, 90],
    processes: [{ id: 'worker', name: 'Worker', operation: 'send-invitation' }],
  },
];

/** What is open at first. */
export const OPEN_PROCESS: ProcessId = 'members';
export const OPEN_SPAN = 'SELECT Member';
