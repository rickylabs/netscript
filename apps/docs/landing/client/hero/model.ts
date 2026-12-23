/**
 * The system on the first screen, as data. One solid body is one process. It divides from one app
 * into services, workers and copies, and the signals take the routes that NetScript runs.
 */

export type PartId =
  | 'web'
  | 'ai'
  | 'web2'
  | 'web3'
  | 'hooks'
  | 'cron'
  | 'sagas'
  | 'worker'
  | 'worker2'
  | 'worker3'
  | 'streams'
  | 'svc'
  | 'svc2'
  | 'auth'
  | 'pg'
  | 'redis';
/** The outside has four places: two browsers, the sender of a webhook and an email service. */
export type OutsideId = 'in' | 'in2' | 'hook' | 'mail';
export type NodeId = PartId | OutsideId;

export interface Part {
  readonly label: string;
  /** The first stage that shows the part. */
  readonly from: number;
  /** The body that it divides from. */
  readonly parent?: PartId;
  /** It is one more copy of this part. */
  readonly copyOf?: PartId;
  /** Something that NetScript uses, but does not run. */
  readonly infra?: true;
}

// Callers come first. A body covers the arms that reach it with a gap, and that gap is the border
// of a process.
export const PARTS: Record<PartId, Part> = {
  web: { label: 'Web app', from: 0 },
  ai: { label: 'AI agents', from: 0 },
  web2: { label: 'Web app', from: 3, parent: 'web', copyOf: 'web' },
  web3: { label: 'Web app', from: 3, parent: 'web', copyOf: 'web' },
  hooks: { label: 'Webhooks', from: 2, parent: 'svc' },
  cron: { label: 'Scheduler', from: 2, parent: 'worker' },
  sagas: { label: 'Sagas', from: 2, parent: 'worker' },
  worker: { label: 'Worker', from: 2, parent: 'svc' },
  worker2: { label: 'Worker', from: 3, parent: 'worker', copyOf: 'worker' },
  worker3: { label: 'Worker', from: 3, parent: 'worker', copyOf: 'worker' },
  streams: { label: 'Streams', from: 2, parent: 'web' },
  svc: { label: 'Services', from: 0 },
  svc2: { label: 'Services', from: 3, parent: 'svc', copyOf: 'svc' },
  auth: { label: 'Auth', from: 1, parent: 'svc' },
  pg: { label: 'PostgreSQL', from: 0, infra: true },
  redis: { label: 'Redis', from: 2, infra: true },
};

export const PART_IDS = Object.keys(PARTS) as PartId[];
export const OUTSIDE: readonly OutsideId[] = ['in', 'in2', 'hook', 'mail'];

/**
 * A division takes its turn inside a stage: the worker leaves the services first, then the
 * schedule and the sagas leave the worker. The database makes room before that.
 */
export const TURNS: Partial<Record<PartId, readonly [start: number, end: number]>> = {
  pg: [0, .62],
  auth: [0, .6],
  worker: [.02, .7],
  streams: [.24, .86],
  hooks: [.2, .84],
  cron: [.42, 1],
  sagas: [.36, .96],
  redis: [.42, .84],
};

/** How far an arm bends on a wide and on a narrow field. Without a number the field has no arm. */
type Bend = number | null;

/** Who opens the connection, and to whom. No arm crosses another one. */
export const LINKS: readonly (readonly [from: NodeId, to: NodeId, wide: Bend, narrow: Bend])[] = [
  ['in', 'web', -.03, .02],
  ['in2', 'web', .05, .04],
  ['hook', 'hooks', null, 0],
  ['web', 'svc', .04, -.12],
  ['ai', 'svc', -.1, -.1],
  ['web', 'auth', 0, 0],
  ['svc', 'auth', 0, .04],
  ['web', 'streams', 0, .06],
  ['svc', 'streams', -.06, -.225],
  ['svc', 'pg', -.08, 0],
  ['svc', 'redis', .08, .05],
  ['worker', 'redis', 0, 0],
  ['worker', 'pg', -.33, .12],
  ['worker', 'mail', .06, .08],
  ['cron', 'redis', .06, .1],
  ['hooks', 'redis', 0, 0],
  ['sagas', 'pg', .06, .08],
  ['sagas', 'redis', 0, .08],
  ['in', 'web2', -.2, 0],
  ['in2', 'web3', 0, 0],
  ['web2', 'svc', 0, -.06],
  ['web2', 'svc2', 0, 0],
  ['svc2', 'redis', .12, -.3],
  ['web3', 'streams', 0, 0],
  ['worker2', 'redis', .07, .06],
  ['worker3', 'redis', 0, .06],
];

type Spot = readonly [x: number, y: number, r: number];
/** The place of a part in each of the four stages. */
type Spots = readonly [Spot?, Spot?, Spot?, Spot?];

export interface Field {
  readonly width: number;
  readonly height: number;
  readonly outside: Record<OutsideId, readonly [x: number, y: number]>;
  readonly parts: Record<PartId, Spots>;
}

const NONE = undefined;

export const WIDE: Field = {
  width: 1328,
  height: 400,
  outside: { in: [-90, 128], in2: [-90, 330], hook: [628, -90], mail: [1440, 206] },
  parts: {
    web: [[506, 222, 110], [404, 216, 98], [222, 220, 76], [214, 218, 68]],
    ai: [[428, 74, 57], [330, 64, 53], [144, 102, 51], [134, 116, 48]],
    svc: [[708, 170, 97], [716, 150, 84], [520, 128, 67], [504, 126, 58]],
    pg: [[1026, 206, 84], [1010, 262, 80], [678, 308, 66], [668, 312, 66]],
    auth: [NONE, [560, 312, 46], [384, 238, 38], [370, 236, 35]],
    streams: [NONE, NONE, [440, 344, 48], [426, 346, 46]],
    redis: [NONE, NONE, [836, 146, 54], [822, 152, 55]],
    worker: [NONE, NONE, [1048, 180, 74], [1096, 226, 60]],
    cron: [NONE, NONE, [966, 58, 51], [912, 50, 48]],
    hooks: [NONE, NONE, [694, 68, 52], [712, 57, 52]],
    sagas: [NONE, NONE, [864, 276, 43], [862, 278, 43]],
    web2: [NONE, NONE, NONE, [336, 46, 37]],
    web3: [NONE, NONE, NONE, [104, 342, 34]],
    svc2: [NONE, NONE, NONE, [576, 38, 33]],
    worker2: [NONE, NONE, NONE, [1070, 68, 43]],
    worker3: [NONE, NONE, NONE, [1224, 112, 43]],
  },
};

export const NARROW: Field = {
  width: 350,
  height: 420,
  outside: { in: [-40, 112], in2: [-40, 250], hook: [400, 14], mail: [392, 396] },
  parts: {
    web: [[112, 204, 74], [92, 194, 60], [66, 170, 45], [66, 184, 40]],
    ai: [[104, 86, 43], [82, 90, 40], [57, 80, 36], [58, 102, 35]],
    svc: [[244, 172, 66], [254, 156, 54], [190, 112, 39], [176, 116, 36]],
    pg: [[256, 342, 52], [262, 344, 51], [186, 370, 44], [170, 374, 42]],
    auth: [NONE, [160, 300, 34], [122, 232, 25], [119, 240, 24]],
    streams: [NONE, NONE, [92, 312, 33], [90, 320, 32]],
    redis: [NONE, NONE, [262, 224, 34], [258, 226, 34]],
    worker: [NONE, NONE, [302, 354, 42], [268, 378, 34]],
    cron: [NONE, NONE, [313, 132, 37], [318, 134, 32]],
    hooks: [NONE, NONE, [258, 44, 37], [290, 40, 35]],
    sagas: [NONE, NONE, [236, 300, 28], [222, 300, 27]],
    web2: [NONE, NONE, NONE, [32, 32, 21]],
    web3: [NONE, NONE, NONE, NONE],
    svc2: [NONE, NONE, NONE, [146, 30, 20]],
    worker2: [NONE, NONE, NONE, [330, 236, 20]],
    worker3: [NONE, NONE, NONE, [326, 306, 22]],
  },
};

/** On a narrow field this body takes a shorter way out. */
export const NARROW_PARENT: Partial<Record<PartId, PartId>> = { cron: 'svc' };

/** One step of a signal along a connection. `<` runs against the direction of the call. */
export type Step = `${NodeId}${'>' | '<'}${NodeId}`;
export type RouteName =
  | 'request'
  | 'call'
  | 'check'
  | 'job'
  | 'live'
  | 'agent'
  | 'login'
  | 'tick'
  | 'work'
  | 'event'
  | 'saga';

export const ROUTES: Record<RouteName, readonly Step[]> = {
  request: ['in>web', 'web>svc', 'svc>pg', 'svc<pg', 'web<svc', 'in<web'],
  call: ['in>web', 'web>svc', 'web<svc', 'in<web'],
  check: [
    'in>web',
    'web>svc',
    'svc>auth',
    'svc<auth',
    'svc>pg',
    'svc<pg',
    'web<svc',
    'in<web',
  ],
  job: ['svc>redis', 'worker<redis', 'worker>mail'],
  live: ['svc<pg', 'svc>streams', 'web<streams', 'in<web'],
  agent: ['ai>svc', 'svc>pg', 'svc<pg', 'ai<svc'],
  login: ['in2>web', 'web>auth', 'web<auth', 'in2<web'],
  tick: ['cron>redis', 'worker<redis'],
  work: ['svc>redis', 'worker<redis', 'worker>pg'],
  event: ['hook>hooks', 'hooks>redis', 'worker<redis', 'worker>mail'],
  saga: ['sagas>pg', 'sagas>redis', 'worker<redis'],
};

/** The usual traffic of each stage, and the seconds between two signals. */
export const TRAFFIC: readonly { readonly every: number; readonly routes: readonly RouteName[] }[] =
  [
    { every: .95, routes: ['request', 'request', 'agent'] },
    { every: .8, routes: ['check', 'login', 'agent', 'check'] },
    {
      every: .5,
      routes: ['check', 'job', 'live', 'tick', 'event', 'saga', 'agent', 'login', 'work'],
    },
    {
      every: .2,
      routes: [
        ...['check', 'job', 'live', 'job', 'request', 'event', 'saga'] as const,
        ...['tick', 'agent', 'job', 'call', 'call', 'work'] as const,
      ],
    },
  ];

/** Where the signals stand when the visitor asked for less motion. */
export const STILL: readonly (readonly `${NodeId}>${NodeId}`[])[] = [
  ['in>web', 'svc>pg'],
  ['in>web', 'web>svc', 'ai>svc'],
  ['web>svc', 'svc>redis', 'worker>redis', 'svc>streams', 'worker>mail'],
  [
    ...['in>web', 'web2>svc', 'web>svc', 'svc>redis', 'svc>streams', 'worker>redis'] as const,
    ...['worker2>redis', 'worker>mail', 'worker>pg', 'sagas>pg', 'svc>pg', 'cron>redis'] as const,
  ],
];

export const STAGES: readonly { readonly name: string; readonly text: string }[] = [
  {
    name: 'One app',
    text:
      'The web app and its services run in one process. A call between them is a function call.',
  },
  {
    name: 'Services',
    text: 'A service runs on its own server. The call goes over HTTP, and the code stays the same.',
  },
  {
    name: 'Events',
    text: 'Workers, schedules, webhooks and sagas run as their own processes, around one queue.',
  },
  {
    name: 'Cluster',
    text: 'The web app, its services and its workers each run in as many copies as they need.',
  },
];

/** What a press on a part answers, and the signal that it sends. */
export const ANSWERS: Partial<Record<PartId, readonly [route: RouteName, text: string]>> = {
  web: ['request', 'A page calls a service, and the answer streams to the browser.'],
  ai: ['agent', 'An agent calls the same services, with the session of the user.'],
  svc: ['request', 'A service checks the contract, runs your code and commits.'],
  auth: [
    'check',
    'A service asks Auth who is calling. Each way to sign in gives the same principal.',
  ],
  pg: ['live', 'A commit reaches the pages that listen, through a stream.'],
  streams: [
    'live',
    'Services publish to a stream. A page that reconnects resumes where it stopped.',
  ],
  redis: [
    'job',
    'The job service puts a job on the queue. It stays there until a worker finishes it or its ' +
    'retries run out.',
  ],
  worker: [
    'job',
    'A worker holds a job with a lease. When the worker dies, another one runs the job.',
  ],
  cron: ['tick', 'A schedule puts its job on the queue at the time you set.'],
  hooks: [
    'event',
    'An event is stored before its sender gets the 202. Then the job follows.',
  ],
  sagas: [
    'saga',
    'A saga keeps its state between messages, and wakes on its own timers after minutes or months.',
  ],
};
