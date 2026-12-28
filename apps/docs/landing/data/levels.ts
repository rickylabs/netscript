/** The four levels of NetScript, and what a service has on each of them. */

export type LevelNumber = 0 | 1 | 2 | 3;

export interface Level {
  readonly level: LevelNumber;
  readonly name: string;
  readonly text: string;
  readonly description: string;
}

/** From the most convenient level down to the ground. */
export const LEVELS: readonly Level[] = [
  {
    level: 3,
    name: 'Function',
    text: 'Convenient, with strong defaults',
    description: 'In just a few lines, the service has all of this. Authentication is required, ' +
      'and a public service has to say so.',
  },
  {
    level: 2,
    name: 'Builder',
    text: 'Fluent, you compose freely',
    description: 'Should you find you fall short with defineService(), just use the level below. ' +
      'createService() is a fluent builder for your own business needs.',
  },
  {
    level: 1,
    name: 'Factories',
    text: 'Your own patterns on our primitives',
    description: 'And if that is not enough, use the factories directly. This server is a plain ' +
      'Hono app.',
  },
  {
    level: 0,
    name: 'Ports',
    text: 'Your own edge cases, from the ground up',
    description: 'Reach for the ports to build or extend anything you might need. The rest of ' +
      'the service stays as it is.',
  },
];

/** Something that a service has. The name is also the name of its line in the code. */
export interface Feature {
  readonly line: string;
  readonly title: string;
  readonly detail: string;
  /** Where it differs from `detail`. */
  readonly on?: Partial<Record<LevelNumber, string>>;
  /** What adds it on a level where the code does not have it. */
  readonly from?: string;
}

const NAMED_ORIGINS = 'only the origins you name';

export const FEATURES: readonly Feature[] = [
  { line: 'trace', title: 'Traces', detail: 'OpenTelemetry' },
  { line: 'rpc', title: 'Typed calls', detail: '/api/rpc' },
  { line: 'rest', title: 'REST routes', detail: '/api', from: 'createOpenAPIHandler' },
  { line: 'spec', title: 'OpenAPI document', detail: '/api/openapi.json' },
  { line: 'docs', title: 'API reference', detail: '/api/docs' },
  { line: 'health', title: 'Health checks', detail: '/health' },
  {
    line: 'cors',
    title: 'CORS',
    detail: 'open to this origin only',
    on: { 3: NAMED_ORIGINS, 0: NAMED_ORIGINS },
    from: 'hono/cors',
  },
  { line: 'log', title: 'Logs', detail: 'one line for each request' },
  {
    line: 'authn',
    title: 'Authentication',
    detail: '401',
    on: { 1: 'your middleware', 0: 'your own port' },
  },
  { line: 'authz', title: 'Authorization', detail: '403', on: { 1: 'your middleware' } },
  { line: 'db', title: 'Database', detail: 'context.db' },
];

export function detailOn({ on, detail }: Feature, level: LevelNumber): string {
  return on?.[level] ?? detail;
}
