/** What is included: where each feature comes from in 11 frameworks, and every part with its port. */
import { TARGETS } from './deploy.ts';

/** Where a feature comes from. `vendor` is complete only on the cloud of the vendor. */
export type Origin = 'built-in' | 'first-party' | 'part' | 'vendor' | 'package' | 'own-code';

export interface RivalAnswer {
  readonly level: Origin;
  /** What the framework brings. */
  readonly gives: string;
  /** What is left to the reader. */
  readonly leaves?: string;
  /** Page that the answer was checked against. */
  readonly source: string;
  /** Name of the cloud. */
  readonly vendor?: string;
}

export interface Feature {
  readonly name: string;
  /** The features of one area follow each other. */
  readonly area: string;
  readonly question: string;
  readonly level: Origin;
  readonly answer: string;
  /** Page of the documentation. */
  readonly page: string;
  /** In the order of `frameworks`. */
  readonly rivals: readonly RivalAnswer[];
}

/** `comparison.json`. The browser loads it for the answers. */
export interface Comparison {
  /** Every framework except NetScript. */
  readonly frameworks: readonly string[];
  readonly features: readonly Feature[];
}

/** The answers that the page shows first. */
export const FIRST_ANSWER = { feature: 'SDK', framework: 'Next.js' } as const;

/** How the table marks an origin. The two sources from the team itself look the same. */
export type Level = 'full' | 'part' | 'package' | 'own-code';

const LEVELS: Readonly<Record<Origin, Level>> = {
  'built-in': 'full',
  'first-party': 'full',
  part: 'part',
  vendor: 'part',
  package: 'package',
  'own-code': 'own-code',
};

type Answer = Pick<RivalAnswer, 'level' | 'vendor'>;

export function levelOf({ level }: Answer): Level {
  return LEVELS[level];
}

/** Two words for a cell of the table. */
export function shortOrigin({ level, vendor }: Answer): string {
  return {
    'built-in': 'Built in',
    'first-party': 'First party',
    part: 'In part',
    vendor: `On ${vendor}`,
    package: 'Package',
    'own-code': 'Your code',
  }[level];
}

export function longOrigin({ level, vendor }: Answer): string {
  return {
    'built-in': 'built in',
    'first-party': 'a package of the same team',
    part: 'only in part',
    vendor: `complete only on ${vendor}`,
    package: 'a separate package',
    'own-code': 'your own code',
  }[level];
}

/** The key of the table. */
export const KEY: readonly (readonly [level: Level, text: string])[] = [
  ['full', 'Built in, or first party from the same team'],
  ['part', "Only in part, or complete only on the vendor's cloud"],
  ['package', 'A separate package'],
  ['own-code', 'Your own code'],
];

export interface Part {
  readonly name: string;
  /** Page of the documentation. */
  readonly page: string;
  readonly brings: string;
  /** What the reader writes or runs first. */
  readonly start: string;
  /** Interface for an implementation of your own. */
  readonly port?: string;
}

/** Numbers up to twelve are words in a sentence. */
const TEN = ['Eight', 'Nine', 'Ten', 'Eleven', 'Twelve'][TARGETS.length - 8];

export const PARTS: readonly Part[] = [
  {
    name: 'Services',
    page: '/services-sdk/services/',
    brings: 'Typed calls, REST, OpenAPI, Scalar, health checks, CORS and TLS',
    start: 'defineService()',
    port: 'AuthenticatorPort',
  },
  {
    name: 'SDK',
    page: '/reference/sdk/',
    brings: 'Typed clients, query cache, service discovery, live collections and traces',
    start: 'createServiceClient()',
  },
  {
    name: 'Database',
    page: '/reference/database/',
    brings: 'Prisma or Drizzle, migrations, seeds and row level security in PostgreSQL',
    start: 'netscript db init',
    port: 'TransactionPort',
  },
  {
    name: 'Commands',
    page: '/services-sdk/commands/',
    brings: 'Receipts for repeated requests, audit records and an outbox',
    start: 'defineCommand()',
    port: 'CommandStorePort',
  },
  {
    name: 'Jobs',
    page: '/background-processing/workers/',
    brings: 'Leases, retries, progress, a dead letter queue and an idempotency key',
    start: 'defineJobHandler()',
    port: 'RuntimeJobStoragePort',
  },
  {
    name: 'Tasks',
    page: '/background-processing/polyglot-tasks/',
    brings: 'Python, .NET, shell, PowerShell and other programs in the same trace',
    start: 'defineTask()',
    port: 'TaskRegistryPort',
  },
  {
    name: 'Sagas',
    page: '/durable-workflows/sagas/',
    brings: 'Stored state, timers, compensation, and jobs in the same transaction',
    start: 'defineSaga()',
    port: 'SagaStorePort',
  },
  {
    name: 'Triggers',
    page: '/durable-workflows/triggers/',
    brings: 'Schedules with a time zone, signed webhooks and file changes',
    start: 'defineWebhook()',
    port: 'WebhookVerifierPort',
  },
  {
    name: 'Streams',
    page: '/durable-workflows/streams/',
    brings: 'Replay after a lost connection, and changes from PostgreSQL',
    start: 'defineStreamSchema()',
    port: 'StreamProducerPort',
  },
  {
    name: 'Queues',
    page: '/data-persistence/kv-queues-cron/',
    brings: 'Redis, RabbitMQ, PostgreSQL and Deno KV',
    start: 'createQueue()',
    port: 'MessageQueue',
  },
  {
    name: 'Authentication',
    page: '/identity-access/auth/',
    brings: 'Better Auth, WorkOS, 14 OAuth and OpenID Connect presets, Active Directory',
    start: 'createAuthPresetRegistry()',
    port: 'AuthBackendPort',
  },
  {
    name: 'Notifications',
    page: '/reference/plugin-notifications/',
    brings: 'Inbox, Web Push, Firebase, email and SMS, with topics and preferences',
    start: 'createNotificationsClient()',
    port: 'EmailTransportPort',
  },
  {
    name: 'AI',
    page: '/reference/ai/',
    brings: 'Agents, tools, MCP client and server, approvals, stored chats, A2UI',
    start: 'defineAiTool()',
    port: 'ChatModelProviderPort',
  },
  {
    name: 'Telemetry',
    page: '/reference/telemetry/',
    brings: 'Traces, metrics and logs across services, jobs and subprocesses',
    start: 'withSpan()',
    port: 'TracerProviderPort',
  },
  {
    name: 'Charts',
    page: '/reference/charts/',
    brings: '17 kinds, rendered on the server as HTML and CSS',
    start: '<OverTime />',
  },
  {
    name: 'Plugins',
    page: '/explanation/plugin-system/',
    brings: 'Services, tables, jobs, pages and commands in one package',
    start: 'definePlugin()',
    port: 'ManifestResolverPort',
  },
  {
    name: 'Desktop',
    page: '/web-layer/how-to/build-a-desktop-frontend/',
    brings: 'An installed app on the GPU or in a web view, with signed updates',
    start: 'createNativeHost()',
  },
  {
    name: 'Command line',
    page: '/reference/cli/',
    brings: 'Commands to create, check, run, trace and deploy a project',
    start: 'netscript init',
  },
  {
    name: 'For coding agents',
    page: '/reference/mcp/',
    brings: 'MCP tools that read your docs, traces and running services',
    start: 'netscript agent mcp',
  },
  {
    name: 'Deployment',
    page: '/orchestration-runtime/how-to/deploy/',
    brings: `${TEN} targets, from one server to containers, described with Aspire`,
    start: 'netscript deploy',
    port: 'DeployTargetPort',
  },
];
