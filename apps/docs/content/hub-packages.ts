/**
 * What the hub says about each package. The build stops when a package has no row, or when a row
 * leads to a page that does not exist.
 */
export interface PackageRow {
  /** The area of the documentation, as in `hub.ts`. */
  readonly area: string;
  /** The first sentence of its reference page in 76 characters at most, so it stands on one line. */
  readonly line: string;
  readonly howTo?: string;
  readonly explanation?: string;
}

export const PACKAGE_ROWS: Readonly<Record<string, PackageRow>> = {
  service: {
    area: 'services-sdk',
    line: 'Service builders, health probes and the Hono and oRPC runtime wiring.',
    howTo: '/services-sdk/how-to/configure-the-procedure-pipeline/',
    explanation: '/services-sdk/services/',
  },
  sdk: {
    area: 'services-sdk',
    line: 'Service discovery, typed oRPC clients and cache-backed query factories.',
    howTo: '/services-sdk/how-to/discover-services/',
    explanation: '/services-sdk/sdk/',
  },
  contracts: {
    area: 'services-sdk',
    line: 'The oRPC base contract, shared error data, pagination and result types.',
    howTo: '/services-sdk/how-to/add-a-service/',
    explanation: '/explanation/contracts/',
  },
  config: {
    area: 'orchestration-runtime',
    line: 'Typed project configuration: schemas, loaders and workspace discovery.',
    explanation: '/orchestration-runtime/runtime-config/',
  },
  plugin: {
    area: 'orchestration-runtime',
    line: 'The contracts for plugin manifests, validation, discovery and host context.',
    howTo: '/orchestration-runtime/how-to/author-a-plugin/',
    explanation: '/explanation/plugin-system/',
  },
  fresh: {
    area: 'web-layer',
    line: 'Page builders, typed routes, forms and query hooks for Fresh apps.',
    howTo: '/web-layer/how-to/build-a-server-validated-form/',
    explanation: '/web-layer/builders/',
  },
  'fresh-runtime': {
    area: 'web-layer',
    line: 'The Fresh 3 runtime for NetScript apps.',
    explanation: '/web-layer/server/',
  },
  'fresh-ui': {
    area: 'design-system',
    line: 'Runtime helpers, interactive primitives and the generative UI renderer.',
    howTo: '/web-layer/how-to/customize-fresh-ui/',
    explanation: '/web-layer/fresh-ui/',
  },
  'fresh-ui-themes': {
    area: 'design-system',
    line: 'Theme presets and the generated token catalog for Fresh UI.',
    howTo: '/web-layer/how-to/theme-your-app/',
    explanation: '/web-layer/fresh-ui/',
  },
  charts: {
    area: 'design-system',
    line: 'Charts for pages and islands.',
  },
  'plugin-frontend-core': {
    area: 'orchestration-runtime',
    line: 'The frontend contracts for the parts that a plugin adds to an app.',
    howTo: '/orchestration-runtime/how-to/author-a-plugin/',
    explanation: '/explanation/plugin-system/',
  },
  database: {
    area: 'data-persistence',
    line: 'Database ports that keep application code separate from the driver.',
    howTo: '/data-persistence/how-to/use-a-second-database/',
    explanation: '/data-persistence/database/',
  },
  'database-drizzle': {
    area: 'data-persistence',
    line: 'Drizzle on the server, for the tables that your application owns.',
    howTo: '/data-persistence/how-to/database-migration/',
    explanation: '/data-persistence/database/',
  },
  'database-drizzle-mssql': {
    area: 'data-persistence',
    line: 'SQL Server 2022 and later, over pure TCP and TLS with node-mssql.',
    howTo: '/data-persistence/how-to/use-a-second-database/',
    explanation: '/data-persistence/mssql-and-engines/',
  },
  'database-drizzle-mysql': {
    area: 'data-persistence',
    line: 'MySQL 8.0 and 8.4 over mysql2.',
    howTo: '/data-persistence/how-to/use-a-second-database/',
    explanation: '/data-persistence/mssql-and-engines/',
  },
  'database-drizzle-postgres': {
    area: 'data-persistence',
    line: 'PostgreSQL 18 over a pure TypeScript wire transport.',
    howTo: '/data-persistence/how-to/use-a-second-database/',
    explanation: '/data-persistence/extensions-and-views/',
  },
  'database-drizzle-sqlite': {
    area: 'data-persistence',
    line: 'Embedded SQLite through the node:sqlite driver that Deno includes.',
    howTo: '/data-persistence/how-to/use-a-second-database/',
    explanation: '/data-persistence/mssql-and-engines/',
  },
  'database-drizzle-turso': {
    area: 'data-persistence',
    line: 'Turso as a local database, an embedded replica or over HTTP.',
    howTo: '/data-persistence/how-to/use-a-second-database/',
    explanation: '/data-persistence/mssql-and-engines/',
  },
  kv: {
    area: 'data-persistence',
    line: 'One key-value API across Deno KV, Redis and memory, with atomic commits.',
    howTo: '/data-persistence/how-to/queue-kv-cron/',
    explanation: '/data-persistence/kv-queues-cron/',
  },
  queue: {
    area: 'data-persistence',
    line: 'A message queue with one interface for every provider.',
    howTo: '/data-persistence/how-to/choose-a-queue-provider/',
    explanation: '/data-persistence/kv-queues-cron/',
  },
  cron: {
    area: 'data-persistence',
    line: 'Recurring jobs from cron expressions, with one scheduler interface.',
    howTo: '/data-persistence/how-to/queue-kv-cron/',
    explanation: '/data-persistence/kv-queues-cron/',
  },
  watchers: {
    area: 'durable-workflows',
    line: 'File watching with filters and failure tracking, local or on a network.',
    explanation: '/durable-workflows/triggers/',
  },
  'plugin-workers': {
    area: 'background-processing',
    line: 'Background jobs, tasks and workflows, with their API service and CLI.',
    howTo: '/background-processing/how-to/tune-worker-runtime/',
    explanation: '/background-processing/workers/',
  },
  'plugin-workers-core': {
    area: 'background-processing',
    line: 'Job, task, workflow, config and testing primitives for workers.',
    howTo: '/background-processing/how-to/run-a-polyglot-task/',
    explanation: '/background-processing/workers/',
  },
  'plugin-sagas': {
    area: 'durable-workflows',
    line: 'The saga runtime and supervisor, the HTTP publisher and the versioned API.',
    howTo: '/services-sdk/how-to/host-plugin-services/',
    explanation: '/durable-workflows/sagas/',
  },
  'plugin-sagas-core': {
    area: 'durable-workflows',
    line: 'The saga DSL, runtime ports, stores, telemetry and testing primitives.',
    howTo: '/services-sdk/how-to/host-plugin-services/',
    explanation: '/durable-workflows/sagas/',
  },
  'plugin-streams': {
    area: 'durable-workflows',
    line: 'The durable stream service, its CLI commands and its Aspire wiring.',
    howTo: '/services-sdk/how-to/host-plugin-services/',
    explanation: '/durable-workflows/streams/',
  },
  'plugin-streams-core': {
    area: 'durable-workflows',
    line: 'Schema, producer, config, telemetry and testing primitives for streams.',
    howTo: '/durable-workflows/how-to/publish-a-durable-stream/',
    explanation: '/durable-workflows/streams/',
  },
  'plugin-triggers': {
    area: 'durable-workflows',
    line: 'Trigger ingress, schedules, file watching and the trigger runtime APIs.',
    howTo: '/services-sdk/how-to/host-plugin-services/',
    explanation: '/durable-workflows/triggers/',
  },
  'plugin-triggers-core': {
    area: 'durable-workflows',
    line: 'The trigger DSL, runtime ports, adapters and testing primitives.',
    howTo: '/services-sdk/how-to/host-plugin-services/',
    explanation: '/durable-workflows/triggers/',
  },
  'auth-better-auth': {
    area: 'identity-access',
    line: 'The Better Auth authenticator and backend adapter.',
    howTo: '/identity-access/how-to/add-authentication/',
    explanation: '/identity-access/better-auth-plugins/',
  },
  'auth-kv-oauth': {
    area: 'identity-access',
    line: 'Sign-in through OAuth 2 and OpenID Connect providers, backed by KV.',
    howTo: '/identity-access/how-to/add-authentication/',
    explanation: '/identity-access/auth/',
  },
  'auth-workos': {
    area: 'identity-access',
    line: 'The WorkOS authenticator and backend adapter.',
    howTo: '/identity-access/how-to/add-authentication/',
    explanation: '/identity-access/auth/',
  },
  'plugin-auth': {
    area: 'identity-access',
    line: 'The auth API service and the entrypoints that a workspace mounts.',
    howTo: '/identity-access/how-to/add-authentication/',
    explanation: '/identity-access/auth/',
  },
  'plugin-auth-core': {
    area: 'identity-access',
    line: 'Auth contracts, backend ports and schemas that every auth backend shares.',
    howTo: '/identity-access/how-to/add-authentication/',
    explanation: '/explanation/auth-model/',
  },
  'directory-ldap': {
    area: 'identity-access',
    line: 'Active Directory and Samba AD over strict TLS, with failover between hosts.',
    explanation: '/identity-access/directory/',
  },
  'plugin-directory-core': {
    area: 'identity-access',
    line: 'The directory port, its types and errors, and a kit that tests adapters.',
    explanation: '/identity-access/directory/',
  },
  email: {
    area: 'messages',
    line: 'Provider-neutral email transport with no npm packages at run time.',
  },
  sms: {
    area: 'messages',
    line: 'Provider-neutral SMS transport with no npm packages at run time.',
  },
  'push-fcm': {
    area: 'messages',
    line: 'Push messages through Firebase Cloud Messaging HTTP v1.',
  },
  'push-webpush': {
    area: 'messages',
    line: 'W3C Web Push with VAPID signing and encrypted messages.',
  },
  'plugin-notifications': {
    area: 'messages',
    line: 'The notification API, signed webhooks, live streams and delivery.',
  },
  'plugin-notifications-core': {
    area: 'messages',
    line: 'Notification contracts, push provider ports, quiet hours and stores.',
  },
  ai: {
    area: 'ai',
    line: 'The AI engine: a model registry and ports for chat, tools and agents.',
    howTo: '/ai/how-to/build-generative-ui/',
    explanation: '/ai/engine/',
  },
  mcp: {
    area: 'ai',
    line: 'The Model Context Protocol server for NetScript workspaces.',
    explanation: '/ai/agent-tooling/',
  },
  'plugin-ai': {
    area: 'ai',
    line: 'The manifest, connector and scaffolder for AI chat, tools and agents.',
    howTo: '/ai/how-to/build-a-durable-chat/',
    explanation: '/ai/engine/',
  },
  'plugin-ai-core': {
    area: 'ai',
    line: 'The contract of the AI routes: chat stream, models, tools and embeddings.',
    explanation: '/ai/engine/',
  },
  aspire: {
    area: 'orchestration-runtime',
    line: 'Aspire diagnostics, contribution ports and the AppHost generator.',
    howTo: '/orchestration-runtime/how-to/deploy-local-aspire/',
    explanation: '/explanation/aspire/',
  },
  cli: {
    area: 'orchestration-runtime',
    line: 'The netscript command as a library: its tree, plugin verbs and scaffolder.',
    howTo: '/orchestration-runtime/how-to/deploy/',
    explanation: '/orchestration-runtime/cli-scaffold/',
  },
  telemetry: {
    area: 'observability',
    line: 'OpenTelemetry tracing and context for jobs, queues, RPC and SSE.',
    howTo: '/observability/how-to/add-opentelemetry/',
    explanation: '/observability/telemetry/',
  },
  logger: {
    area: 'observability',
    line: 'Structured logs for packages, services, workers and jobs, on LogTape.',
    howTo: '/observability/how-to/add-opentelemetry/',
    explanation: '/observability/telemetry/',
  },
  'runtime-config': {
    area: 'orchestration-runtime',
    line: 'Overrides for jobs, sagas, triggers, flags and tasks, applied at run time.',
    howTo: '/orchestration-runtime/how-to/roll-out-runtime-overrides/',
    explanation: '/orchestration-runtime/runtime-config/',
  },
  'devtools-core': {
    area: 'orchestration-runtime',
    line: 'The shared contracts for plugin UI and for the panels in DevTools.',
    explanation: '/explanation/plugin-system/',
  },
  bench: {
    area: 'benchmarks',
    line: 'The benchmarks and their results.',
    explanation: '/comparisons/',
  },
};
