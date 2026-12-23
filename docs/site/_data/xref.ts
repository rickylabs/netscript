/**
 * docs/site/_data/xref.ts — auto-resolving cross-reference map (OD2/OD3).
 *
 * A dedicated link-data surface, isolated from `_data.ts` (which stays nav-only).
 * Pages reference stable KEYS instead of hardcoded hrefs; the build resolves them
 * and FAILS on an unknown key, so the build doubles as a link checker.
 *
 * Locked key namespaces (OD3):
 *   cap:        Build guide             (cap:services      -> /services-sdk/services/)
 *   howto:      Build recipe            (howto:add-a-plugin)
 *   tut:        tutorial chapter/track  (tut:first-workspace)
 *   explain:    Concepts essay          (explain:architecture)
 *   compare:    framework comparison    (compare:frontend)
 *   concept:    concept / mental-model page
 *   ref:        reference unit (ref:sagas -> /reference/sagas/)
 *               and sub-paths           (ref:sagas/presets -> /reference/sagas/presets/)
 *   cli:        CLI cheat sheet         (cli:reference)
 *   glossary:   glossary                (glossary: or glossary:<anchor>)
 *
 * Each value is `{ href, label }`. `href` is the SOURCE (non-base-prefixed) url;
 * the `url` Lume filter applies the `/netscript/` base at render time, exactly as
 * nav hrefs do. Seeded with every target that exists on the current site so pages
 * can link without hardcoding paths. New pages add their key here as they land.
 *
 * Resolution + the build-failing `xref` filter / `comp.xref` component live in
 * `_config.ts` and `_components/xref.vto`; both import THIS map.
 */

export interface XrefTarget {
  /** Source (pre-base) url; the `url` filter prefixes `/netscript/` at render. */
  href: string;
  /** Default link text when a caller does not supply its own. */
  label: string;
}

/**
 * The hand-maintained reference xref units. Navigation is independently
 * folder-derived in `_data.ts`, so keep this registry aligned with the
 * directories under `docs/site/reference/`.
 */
const REFERENCE_UNITS = [
  'ai',
  'auth-better-auth',
  'auth-kv-oauth',
  'auth-workos',
  'aspire',
  'charts',
  'cli',
  'config',
  'contracts',
  'cron',
  'database',
  'database-drizzle',
  'database-drizzle-mssql',
  'database-drizzle-mysql',
  'database-drizzle-postgres',
  'database-drizzle-sqlite',
  'database-drizzle-turso',
  'devtools-core',
  'directory-ldap',
  'fresh',
  'fresh-runtime',
  'fresh-ui',
  'fresh-ui-themes',
  'kv',
  'logger',
  'mcp',
  'plugin',
  'plugin-ai',
  'plugin-ai-core',
  'plugin-auth',
  'plugin-auth-core',
  'plugin-directory-core',
  'plugin-frontend-core',
  'plugin-sagas-core',
  'plugin-streams-core',
  'plugin-triggers-core',
  'plugin-workers-core',
  'queue',
  'runtime-config',
  'sagas',
  'sdk',
  'service',
  'streams',
  'telemetry',
  'triggers',
  'watchers',
  'workers',
] as const;

function refEntries(): Record<string, XrefTarget> {
  const out: Record<string, XrefTarget> = {};
  for (const unit of REFERENCE_UNITS) {
    out[`ref:${unit}`] = { href: `/reference/${unit}/`, label: unit };
  }
  return out;
}

export const xref: Record<string, XrefTarget> = {
  // ─── Build guides (cap:) ───────────────────────────────────────────────────
  'cap:services': { href: '/services-sdk/services/', label: 'Services & contracts' },
  'cap:background-jobs': { href: '/background-processing/workers/', label: 'Background jobs' },
  'cap:durable-sagas': { href: '/durable-workflows/sagas/', label: 'Durable sagas' },
  'cap:triggers': { href: '/durable-workflows/triggers/', label: 'Event triggers' },
  'cap:streams': { href: '/durable-workflows/streams/', label: 'Durable streams' },
  'cap:database': { href: '/data-persistence/database/', label: 'Database & Drizzle' },
  'cap:database-engines': {
    href: '/data-persistence/mssql-and-engines/',
    label: 'MSSQL and database engines',
  },
  'cap:database-extensions-views': {
    href: '/data-persistence/extensions-and-views/',
    label: 'Extensions and views',
  },
  'cap:database-realtime-caching': {
    href: '/data-persistence/realtime-and-caching/',
    label: 'Drizzle Realtime and SDK caching',
  },
  'cap:kv-queues-cron': { href: '/data-persistence/kv-queues-cron/', label: 'KV, queues & cron' },
  'cap:telemetry': { href: '/observability/telemetry/', label: 'Telemetry & logging' },
  'cap:auth': { href: '/identity-access/auth/', label: 'Authentication' },
  'cap:directory': { href: '/identity-access/directory/', label: 'Directory queries' },
  'cap:fresh-ui': { href: '/web-layer/fresh-ui/', label: 'Fresh UI & design' },
  // v3 NEW Build guides
  'cap:fresh-framework': { href: '/web-layer/', label: 'Fresh meta-framework' },
  'cap:sdk': { href: '/services-sdk/sdk/', label: 'Typed SDK & client' },
  'cap:polyglot-tasks': { href: '/background-processing/polyglot-tasks/', label: 'Polyglot tasks' },
  'cap:runtime-config': {
    href: '/orchestration-runtime/runtime-config/',
    label: 'Runtime configuration',
  },
  'cap:agent-tooling': { href: '/ai/agent-tooling/', label: 'Agent tooling' },
  'cap:a2ui': { href: '/ai/a2ui/', label: 'A2UI declarative UI' },

  // ─── How-to recipes (howto:) ───────────────────────────────────────────────
  'howto:index': { href: '/how-to/', label: 'Build' },
  'howto:add-a-plugin': {
    href: '/orchestration-runtime/how-to/add-a-plugin/',
    label: 'Add a plugin',
  },
  'howto:add-a-service': { href: '/services-sdk/how-to/add-a-service/', label: 'Add a service' },
  'howto:add-authentication': {
    href: '/identity-access/how-to/add-authentication/',
    label: 'Add authentication',
  },
  'howto:database-migration': {
    href: '/data-persistence/how-to/database-migration/',
    label: 'Migrate the database',
  },
  'howto:queue-kv-cron': {
    href: '/data-persistence/how-to/queue-kv-cron/',
    label: 'Use KV, queues, and cron',
  },
  'howto:add-opentelemetry': {
    href: '/observability/how-to/add-opentelemetry/',
    label: 'Add OpenTelemetry',
  },
  'howto:theme-your-app': {
    href: '/web-layer/how-to/theme-your-app/',
    label: 'Theme your app',
  },
  'concept:design-system': {
    href: '/design-system/',
    label: 'Design system gallery',
  },
  'howto:customize-fresh-ui': {
    href: '/web-layer/how-to/customize-fresh-ui/',
    label: 'Customize Fresh UI',
  },
  'howto:build-a-desktop-frontend': {
    href: '/web-layer/how-to/build-a-desktop-frontend/',
    label: 'Build a desktop frontend',
  },
  'howto:deploy': { href: '/orchestration-runtime/how-to/deploy/', label: 'Deploy a workspace' },
  'howto:author-a-plugin': {
    href: '/orchestration-runtime/how-to/author-a-plugin/',
    label: 'Author a plugin',
  },
  // v3 NEW how-to recipes
  'howto:run-a-polyglot-task': {
    href: '/background-processing/how-to/run-a-polyglot-task/',
    label: 'Run a polyglot task',
  },
  'howto:choose-a-queue-provider': {
    href: '/data-persistence/how-to/choose-a-queue-provider/',
    label: 'Choose a queue provider',
  },
  'howto:use-a-second-database': {
    href: '/data-persistence/how-to/use-a-second-database/',
    label: 'Use a second database',
  },
  'howto:discover-services': {
    href: '/services-sdk/how-to/discover-services/',
    label: 'Discover services',
  },
  'howto:expose-openapi-scalar': {
    href: '/services-sdk/how-to/expose-openapi-scalar/',
    label: 'Expose OpenAPI & Scalar',
  },
  'howto:graceful-shutdown': {
    href: '/orchestration-runtime/how-to/graceful-shutdown/',
    label: 'Graceful shutdown',
  },
  'howto:tune-worker-runtime': {
    href: '/background-processing/how-to/tune-worker-runtime/',
    label: 'Tune the worker runtime',
  },
  'howto:deploy-local-aspire': {
    href: '/orchestration-runtime/how-to/deploy-local-aspire/',
    label: 'Deploy locally with Aspire',
  },
  'howto:detached-start-agents-ci': {
    href: '/orchestration-runtime/how-to/detached-start-agents-ci/',
    label: 'Detached start for agents and CI',
  },
  'howto:roll-out-runtime-overrides': {
    href: '/orchestration-runtime/how-to/roll-out-runtime-overrides/',
    label: 'Roll out runtime overrides',
  },
  'howto:outbound-webhooks': {
    href: '/orchestration-runtime/how-to/outbound-webhooks/',
    label: 'Deliver outbound webhooks',
  },
  'howto:add-a-task-runtime-adapter': {
    href: '/background-processing/how-to/add-a-task-runtime-adapter/',
    label: 'Add a task runtime adapter',
  },
  'howto:build-a-server-validated-form': {
    href: '/web-layer/how-to/build-a-server-validated-form/',
    label: 'Build a server-validated form',
  },
  'howto:bound-stream-retention': {
    href: '/durable-workflows/how-to/bound-stream-retention/',
    label: 'Bound stream retention',
  },
  'howto:protect-an-anonymous-route': {
    href: '/services-sdk/how-to/protect-an-anonymous-route/',
    label: 'Protect an anonymous service route',
  },
  'howto:call-internal-procedures': {
    href: '/services-sdk/how-to/call-internal-procedures/',
    label: 'Call internal procedures from a service or worker',
  },
  'howto:build-a-durable-chat': {
    href: '/ai/how-to/build-a-durable-chat/',
    label: 'Build a durable chat',
  },
  'howto:deploy-deno-deploy': {
    href: '/orchestration-runtime/how-to/deploy-deno-deploy/',
    label: 'Deploy to Deno Deploy',
  },
  'howto:build-a-validated-ingestion-queue': {
    href: '/durable-workflows/how-to/build-a-validated-ingestion-queue/',
    label: 'Build a validated ingestion queue',
  },
  'howto:publish-a-durable-stream': {
    href: '/durable-workflows/how-to/publish-a-durable-stream/',
    label: 'Publish a durable stream',
  },
  'howto:restrict-worker-task-permissions': {
    href: '/background-processing/how-to/restrict-worker-task-permissions/',
    label: 'Restrict worker task permissions',
  },
  'howto:call-services-in-process': {
    href: '/services-sdk/how-to/call-services-in-process/',
    label: 'Call services in process',
  },
  'howto:configure-the-procedure-pipeline': {
    href: '/services-sdk/how-to/configure-the-procedure-pipeline/',
    label: 'Configure the procedure pipeline',
  },
  'howto:handle-sdk-errors': {
    href: '/services-sdk/how-to/handle-sdk-errors/',
    label: 'Handle SDK errors with oRPC v2',
  },
  'howto:authorize-a-durable-stream': {
    href: '/durable-workflows/how-to/authorize-a-durable-stream/',
    label: 'Authorize and revoke a durable stream',
  },
  'howto:upgrade-aspire-17': {
    href: '/orchestration-runtime/how-to/upgrade-aspire-17/',
    label: 'Upgrade to Aspire 17',
  },

  // ─── Tutorials (tut:) ──────────────────────────────────────────────────────
  'tut:index': { href: '/tutorials/', label: 'Tutorials' },
  'tut:first-workspace': { href: '/tutorials/storefront/', label: 'Build the Storefront' },
  'tut:build-a-service': {
    href: '/tutorials/storefront/02-catalog-service/',
    label: 'Build a service',
  },
  'tut:background-jobs': { href: '/tutorials/erp-sync/', label: 'ERP Sync — background jobs' },
  'tut:durable-workflow': {
    href: '/tutorials/storefront/04-checkout-saga/',
    label: 'A durable checkout saga',
  },
  'tut:ingest-webhook': {
    href: '/tutorials/storefront/05-shipping-webhook/',
    label: 'Ingest a webhook',
  },
  // v3 tutorial tracks (D1/D2) + chapters
  'tut:storefront': { href: '/tutorials/storefront/', label: 'Storefront' },
  'tut:storefront/01': {
    href: '/tutorials/storefront/01-scaffold/',
    label: 'Storefront - Scaffold',
  },
  'tut:storefront/02': {
    href: '/tutorials/storefront/02-catalog-service/',
    label: 'Storefront - Catalog Service',
  },
  'tut:storefront/03': {
    href: '/tutorials/storefront/03-cart-contracts/',
    label: 'Storefront - Cart Contracts',
  },
  'tut:storefront/04': {
    href: '/tutorials/storefront/04-checkout-saga/',
    label: 'Storefront - Checkout Saga',
  },
  'tut:storefront/05': {
    href: '/tutorials/storefront/05-shipping-webhook/',
    label: 'Storefront - Shipping Webhook',
  },
  'tut:storefront/06': {
    href: '/tutorials/storefront/06-storefront-ui/',
    label: 'Storefront - Storefront UI',
  },
  'tut:storefront/07': { href: '/tutorials/storefront/07-deploy/', label: 'Storefront - Deploy' },
  'tut:workspace': { href: '/tutorials/workspace/', label: 'Team Workspace' },
  'tut:workspace/01': {
    href: '/tutorials/workspace/01-scaffold/',
    label: 'Team Workspace - Scaffold',
  },
  'tut:workspace/02': { href: '/tutorials/workspace/02-auth/', label: 'Team Workspace - Auth' },
  'tut:workspace/03': {
    href: '/tutorials/workspace/03-workspace-data/',
    label: 'Team Workspace - Workspace Data',
  },
  'tut:workspace/04': {
    href: '/tutorials/workspace/04-provision-job/',
    label: 'Team Workspace - Provision Job',
  },
  'tut:workspace/05': {
    href: '/tutorials/workspace/05-route-authz/',
    label: 'Team Workspace - Route Authz',
  },
  'tut:workspace/06': { href: '/tutorials/workspace/06-deploy/', label: 'Team Workspace - Deploy' },
  'tut:erp-sync': { href: '/tutorials/erp-sync/', label: 'ERP Sync' },
  'tut:erp-sync/01': { href: '/tutorials/erp-sync/01-scaffold/', label: 'ERP Sync - Scaffold' },
  'tut:erp-sync/02': { href: '/tutorials/erp-sync/02-import-job/', label: 'ERP Sync - Import Job' },
  'tut:erp-sync/03': {
    href: '/tutorials/erp-sync/03-polyglot-transform/',
    label: 'ERP Sync - Polyglot Transform',
  },
  'tut:erp-sync/04': {
    href: '/tutorials/erp-sync/04-queue-and-cron/',
    label: 'ERP Sync - Queue And Cron',
  },
  'tut:erp-sync/05': { href: '/tutorials/erp-sync/05-deploy/', label: 'ERP Sync - Deploy' },
  'tut:live-dashboard': { href: '/tutorials/live-dashboard/', label: 'Live Dashboard' },
  'tut:live-dashboard/01': {
    href: '/tutorials/live-dashboard/01-scaffold/',
    label: 'Live Dashboard - Scaffold',
  },
  'tut:live-dashboard/02': {
    href: '/tutorials/live-dashboard/02-contract-to-service/',
    label: 'Live Dashboard - Contract To Service',
  },
  'tut:live-dashboard/03': {
    href: '/tutorials/live-dashboard/03-sdk-cache-first-query/',
    label: 'Live Dashboard - Sdk Cache First Query',
  },
  'tut:live-dashboard/04': {
    href: '/tutorials/live-dashboard/04-definePage-QueryIsland/',
    label: 'Live Dashboard - Definepage Queryisland',
  },
  'tut:live-dashboard/05': {
    href: '/tutorials/live-dashboard/05-live-stream/',
    label: 'Live Dashboard - Live Stream',
  },
  'tut:live-dashboard/06': {
    href: '/tutorials/live-dashboard/06-deploy/',
    label: 'Live Dashboard - Deploy',
  },
  'tut:chat': { href: '/tutorials/chat/', label: 'AI Chat' },
  'tut:chat/01': { href: '/tutorials/chat/01-scaffold/', label: 'AI Chat - Scaffold' },
  'tut:chat/02': {
    href: '/tutorials/chat/02-durable-chat-route/',
    label: 'AI Chat - Durable Chat Route',
  },
  'tut:chat/03': { href: '/tutorials/chat/03-chat-ui/', label: 'AI Chat - Chat UI' },
  'tut:chat/04': { href: '/tutorials/chat/04-tool-call/', label: 'AI Chat - Tool Call' },
  'tut:chat/05': { href: '/tutorials/chat/05-mcp/', label: 'AI Chat - MCP Tools & Widgets' },
  'tut:chat/06': { href: '/tutorials/chat/06-live-streaming/', label: 'AI Chat - Live Streaming' },

  // ─── Explanation essays (explain:) ─────────────────────────────────────────
  'explain:index': { href: '/explanation/', label: 'Concepts' },
  'explain:architecture': { href: '/explanation/architecture/', label: 'Architecture' },
  'explain:contracts': { href: '/explanation/contracts/', label: 'Contracts & type flow' },
  'explain:plugin-model': { href: '/explanation/plugin-system/', label: 'Plugin system' },
  'explain:auth-model': { href: '/explanation/auth-model/', label: 'Auth model' },
  'explain:auth-session-lifecycles': {
    href: '/identity-access/session-lifecycles/',
    label: 'Session lifecycles',
  },
  'explain:durable-workflows': {
    href: '/explanation/durability-model/',
    label: 'Durability model',
  },
  'explain:observability': { href: '/explanation/observability/', label: 'Observability model' },
  'explain:aspire': { href: '/explanation/aspire/', label: 'Orchestration with Aspire' },
  'explain:compared': { href: '/comparisons/', label: 'How NetScript compares' },
  // v3 NEW / renamed explanation essays
  'explain:plugin-system': { href: '/explanation/plugin-system/', label: 'Plugin system' },
  'explain:durability-model': {
    href: '/explanation/durability-model/',
    label: 'Durability model',
  },

  // ─── Comparisons (compare:) ───────────────────────────────────────────────
  'compare:index': { href: '/comparisons/', label: 'Comparisons' },
  'compare:frontend': { href: '/comparisons/frontend/', label: 'NetScript vs frontend frameworks' },
  'compare:backend': { href: '/comparisons/backend/', label: 'NetScript vs backend frameworks' },
  'compare:benchmarks': { href: '/comparisons/benchmarks/', label: 'Production benchmarks' },

  // ─── Concept / mental-model pages (concept:) ───────────────────────────────
  'concept:contracts': { href: '/explanation/contracts/', label: 'Contracts-first' },

  // ─── Front door (start-here surfaces, reachable as concepts) ───────────────
  'concept:quickstart': { href: '/quickstart/', label: 'Quickstart' },
  'concept:upgrade': { href: '/upgrade/', label: 'Upgrade' },
  'concept:why': { href: '/why/', label: 'Why NetScript' },
  'concept:home': { href: '/', label: 'Home' },
  'concept:concepts': { href: '/explanation/', label: 'Concepts' },

  // ─── CLI + glossary (cli: / glossary:) ─────────────────────────────────────
  'cli:reference': { href: '/cli-reference/', label: 'CLI cheat sheet' },
  'glossary:': { href: '/glossary/', label: 'Glossary' },

  // ─── Reference index + the registered units (ref:) ─────────────────────────
  'ref:index': { href: '/reference/', label: 'Reference index' },
  ...refEntries(),
};

/**
 * Resolve an xref key to its target. Throws on an unknown key so the Lume build
 * exits non-zero — the build is the link checker (OD2). Used by both the `xref`
 * Vento filter and the `comp.xref` component.
 */
export function resolveXref(key: string): XrefTarget {
  const target = xref[key];
  if (!target) {
    const known = Object.keys(xref).length;
    throw new Error(
      `xref: unknown key "${key}". No target registered in docs/site/_data/xref.ts ` +
        `(${known} keys known). Add the key or fix the reference — the build is the link checker.`,
    );
  }
  return target;
}

export default xref;
