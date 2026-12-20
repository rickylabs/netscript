/**
 * Build and validate the documentation coverage map at `docs/content/_data/coverage.json`.
 *
 * Usage:
 *   deno task docs:coverage                  validate every row against the baseline commit
 *   deno task docs:coverage --group <n>      also require every row of group <n> to have a target
 *   deno task docs:coverage --init           write the initial coverage map from the baseline commit
 *   deno task docs:coverage --json           print the validation report as JSON
 *   deno task docs:coverage --help           print usage
 *
 * Exit codes: 0 = valid; 1 = validation error; 2 = wrong usage.
 */
import { fromFileUrl, join, relative, resolve } from 'jsr:@std/path@^1';

/** Baseline commit of `next` from `docs/site/_plan/16-docs-engine-plan.md`. */
export const BASELINE_COMMIT = '3b6381ac211b96cfc1038aa81820c6c781ef00d2';

/** Expected counts at the baseline commit. */
export const BASELINE_COUNTS = {
  files: 243,
  markdown: 234,
  vento: 4,
  pageTs: 5,
  headings: 1555,
  rows: 1798,
} as const;

export type CoverageTargetKind = 'page' | 'reference' | 'merged' | 'dropped';

/** A row of the coverage map: where the facts of a current page or section go. */
export interface CoverageRow {
  /** Path under `docs/site/` at the baseline, with `#anchor` for a heading. */
  readonly source: string;
  /** Number of the group that owns the row (0 to 13). */
  readonly group: number;
  readonly to?: CoverageTargetKind;
  /** Address of the new page or the reference module. Not for `dropped`. */
  readonly target?: string;
  /** Required for `dropped`. */
  readonly reason?: string;
}

export interface CoverageProblem {
  readonly file: string;
  readonly line: number;
  readonly message: string;
}

export interface BaselineInventory {
  readonly commit: string;
  readonly files: readonly string[];
  readonly markdown: number;
  readonly vento: number;
  readonly pageTs: number;
  readonly headings: number;
  readonly sources: readonly string[];
}

export interface CoverageValidationResult {
  readonly ok: boolean;
  readonly commit: string;
  readonly rowCount: number;
  readonly baselineCount: number;
  readonly group?: number;
  readonly mappedCount: number;
  readonly problems: readonly CoverageProblem[];
}

const VALID_KINDS = new Set<string>(['page', 'reference', 'merged', 'dropped']);
const MAX_GROUP = 13;

/** Planned page addresses from the 14 groups in `docs/site/_plan/16-docs-engine-plan.md`. */
export const PLANNED_PAGE_ADDRESSES: readonly string[] = [
  // Group 0
  '/',
  '/start/create-a-project/',
  '/starters/shop/',
  '/guides/ui/change-the-theme/',
  '/guides/apis/define-a-contract/',
  '/guides/apis/handle-a-missing-record/',
  '/guides/jobs/run-a-job/',
  '/concepts/durability/',
  '/compare/',
  // Group 1
  '/start/project-structure/',
  '/guides/jobs/',
  '/guides/jobs/run-a-python-task/',
  '/guides/jobs/receive-a-webhook/',
  '/guides/jobs/run-on-a-schedule/',
  '/concepts/process-isolation/',
  '/guides/time-and-locale/',
  // Group 2
  '/guides/workflows/',
  '/guides/workflows/coordinate-steps/',
  '/guides/workflows/undo-and-time-out/',
  '/guides/live-data/',
  '/guides/live-data/publish-changes/',
  '/guides/live-data/show-live-rows/',
  '/guides/data/keep-short-lived-state/',
  // Group 3
  '/guides/notifications/',
  '/guides/notifications/define-a-notification/',
  '/guides/notifications/send-email-and-sms/',
  '/guides/notifications/send-push/',
  '/guides/ui/',
  '/guides/ui/add-a-component/',
  '/guides/ui/change-a-component/',
  '/guides/ui/make-your-own-theme/',
  // Group 4
  '/guides/ops/',
  '/guides/ops/start-the-workspace/',
  '/guides/ops/follow-a-trace/',
  '/guides/ops/tune-throughput/',
  '/guides/ops/deploy-with-containers/',
  '/guides/ops/deploy-to-deno/',
  '/concepts/observability/',
  '/concepts/ownership/',
  // Group 5
  '/guides/ai/',
  '/guides/ai/define-a-tool/',
  '/guides/ai/run-an-agent/',
  '/guides/ai/cite-your-documents/',
  '/guides/ai/build-a-chat/',
  '/guides/ai/render-generated-ui/',
  // Group 6
  '/guides/pages/',
  '/guides/pages/build-a-page/',
  '/guides/pages/add-an-island/',
  '/guides/pages/defer-a-slow-region/',
  '/guides/pages/submit-a-form/',
  '/guides/pages/open-a-desktop-window/',
  // Group 7
  '/guides/apis/',
  '/guides/apis/inspect-a-contract/',
  '/guides/apis/call-a-service/',
  '/guides/apis/share-cached-reads/',
  '/concepts/contracts/',
  // Group 8
  '/guides/auth/',
  '/guides/auth/sign-in-users/',
  '/guides/auth/protect-an-operation/',
  '/guides/auth/check-a-directory-group/',
  // Group 9
  '/guides/data/',
  '/guides/data/add-a-model/',
  '/guides/data/migrate-a-database/',
  '/guides/data/use-a-second-database/',
  '/guides/external-stores/',
  '/guides/apis/accept-retries-safely/',
  // Group 10
  '/guides/plugins/',
  '/guides/plugins/install-a-plugin/',
  '/guides/plugins/author-a-plugin/',
  '/concepts/plugins/',
  // Group 11
  '/learn/members/01/',
  '/learn/members/02/',
  '/learn/members/03/',
  '/learn/members/04/',
  // Group 12
  '/agents/',
  '/concepts/mcp/',
  '/learn/with-an-agent/01/',
  '/learn/with-an-agent/02/',
  '/learn/with-an-agent/03/',
  // Group 13
  '/why/',
  '/compare/methodology/',
  '/status/',
  '/upgrade/',
  '/glossary/',
  '/concepts/portability/',
  // Interactive builder and reference indexes
  '/create/',
  '/reference/',
  '/reference/cli/',
  '/design-system/components/',
];

const PLANNED_PAGE_SET = new Set<string>(PLANNED_PAGE_ADDRESSES);

/** Exact file-to-group overrides where a file belongs to a different group than its folder. */
const FILE_GROUP_OVERRIDES: Readonly<Record<string, number>> = {
  // Group 0: docs home, first project, theme guide, handle missing record, run a job, durability, benchmarks
  'index.vto': 0,
  'quickstart.vto': 0,
  'web-layer/how-to/theme-your-app.md': 0,
  'background-processing/workers.md': 0,
  'explanation/durability-model.md': 0,
  'comparisons/benchmarks.page.ts': 0,
  'services-sdk/how-to/handle-sdk-errors.md': 0,

  // Group 1: project structure, jobs overview, python tasks, webhooks, schedules, process isolation
  'explanation/architecture.md': 1,
  'explanation/index.vto': 1,
  'capabilities/background-jobs.md': 1,
  'capabilities/polyglot-tasks.md': 1,
  'capabilities/triggers.md': 1,
  'durable-workflows/triggers.md': 1,
  'orchestration-runtime/how-to/outbound-webhooks.md': 1,
  'reference/workers/index.md': 1,
  'reference/plugin-workers-core/index.md': 1,
  'reference/triggers/index.md': 1,
  'reference/plugin-triggers-core/index.md': 1,
  'reference/watchers/index.md': 1,

  // Group 2: workflows, live data, short-lived state
  'capabilities/durable-sagas.md': 2,
  'capabilities/streams.md': 2,
  'capabilities/kv-queues-cron.md': 2,
  'data-persistence/kv-queues-cron.md': 2,
  'data-persistence/how-to/choose-a-queue-provider.md': 2,
  'data-persistence/how-to/queue-kv-cron.md': 2,
  'reference/sagas/index.md': 2,
  'reference/plugin-sagas-core/index.md': 2,
  'reference/streams/index.md': 2,
  'reference/plugin-streams-core/index.md': 2,
  'reference/kv/index.md': 2,
  'reference/queue/index.md': 2,
  'reference/cron/index.md': 2,

  // Group 3: notifications, components, own theme
  'capabilities/fresh-ui.md': 3,
  'web-layer/fresh-ui.md': 3,
  'web-layer/how-to/customize-fresh-ui.md': 3,
  'web-layer/how-to/upgrade-tokens-v2.md': 3,
  'assets/fonts/README.md': 3,
  'reference/fresh-ui/index.md': 3,
  'reference/fresh-ui-themes/index.md': 3,
  'reference/email/index.md': 3,
  'reference/sms/index.md': 3,
  'reference/push-fcm/index.md': 3,
  'reference/push-webpush/index.md': 3,
  'reference/plugin-notifications/index.md': 3,
  'reference/plugin-notifications-core/index.md': 3,

  // Group 4: ops, traces, deployment, file ownership
  'background-processing/how-to/tune-worker-runtime.md': 4,
  'explanation/observability.md': 4,
  'explanation/aspire.md': 4,
  'capabilities/telemetry.md': 4,
  'capabilities/runtime-config.md': 4,
  'cli-reference.md': 4,
  'how-to/index.md': 4,
  'reference/aspire/index.md': 4,
  'reference/cli/index.md': 4,
  'reference/cli/commands.md': 4,
  'reference/config/index.md': 4,
  'reference/runtime-config/index.md': 4,
  'reference/logger/index.md': 4,
  'reference/telemetry/index.md': 4,
  'reference/telemetry/convention.md': 4,
  'reference/devtools-core/index.md': 4,

  // Group 5: AI tools, agent loop, chat, generated UI
  'capabilities/ai.md': 5,
  'web-layer/how-to/customize-a2ui-and-mcp-apps.md': 5,
  'reference/ai/index.md': 5,
  'reference/ai/skills.md': 5,
  'reference/plugin-ai/index.md': 5,
  'reference/plugin-ai-core/index.md': 5,

  // Group 6: pages, islands, forms, desktop
  'capabilities/fresh-framework.md': 6,
  'reference/fresh/index.md': 6,
  'reference/fresh-runtime/index.md': 6,
  'reference/plugin-frontend-core/index.md': 6,

  // Group 7: contracts, service client, cached reads
  'capabilities/sdk.md': 7,
  'capabilities/services.md': 7,
  'explanation/contracts.md': 7,
  'reference/contracts/index.md': 7,
  'reference/sdk/index.md': 7,
  'reference/service/index.md': 7,

  // Group 8: sign-in, access rules, directory
  'capabilities/auth.md': 8,
  'explanation/auth-model.md': 8,
  'services-sdk/how-to/protect-an-anonymous-route.md': 8,
  'reference/auth-better-auth/index.md': 8,
  'reference/auth-kv-oauth/index.md': 8,
  'reference/auth-workos/index.md': 8,
  'reference/directory-ldap/index.md': 8,
  'reference/plugin-auth/index.md': 8,
  'reference/plugin-auth-core/index.md': 8,
  'reference/plugin-directory-core/index.md': 8,

  // Group 9: database, external stores, safe retries
  'capabilities/database.md': 9,
  'services-sdk/commands.md': 9,
  'services-sdk/command-compatibility.md': 9,
  'services-sdk/command-operations.md': 9,
  'services-sdk/command-relay.md': 9,
  'services-sdk/command-security.md': 9,
  'reference/database/index.md': 9,
  'reference/prisma-adapter-mysql/index.md': 9,

  // Group 10: plugins
  'explanation/plugin-system.md': 10,
  'orchestration-runtime/how-to/add-a-plugin.md': 10,
  'orchestration-runtime/how-to/author-a-plugin.md': 10,
  'services-sdk/how-to/host-plugin-services.md': 10,
  'reference/plugin/index.md': 10,

  // Group 12: agent pages and MCP
  'ai/agent-tooling.md': 12,
  'ai/mcp.md': 12,
  'how-to/deno-lsp-code-intelligence.md': 12,
  'orchestration-runtime/how-to/deno-lsp-code-intelligence.md': 12,
  'reference/mcp/index.md': 12,

  // Group 13: trade-offs, benchmark method, status, upgrade, glossary, portability
  'why.vto': 13,
  'glossary.md': 13,
  'versions.page.ts': 13,
  'capabilities/index.md': 13,
  'reference/index.md': 13,
};

/** Default targets for Group 0 rows. Targets of groups 1 to 13 stay empty until their group plan. */
export const GROUP_0_TARGETS: Readonly<
  Record<string, Pick<CoverageRow, 'to' | 'target' | 'reason'>>
> = {
  'index.vto': { to: 'page', target: '/' },
  'quickstart.vto': { to: 'page', target: '/start/create-a-project/' },
  'comparisons/benchmarks.page.ts': { to: 'page', target: '/compare/' },

  'web-layer/how-to/theme-your-app.md': { to: 'page', target: '/guides/ui/change-the-theme/' },
  'web-layer/how-to/theme-your-app.md#how-the-theme-reaches-every-page': {
    to: 'merged',
    target: '/guides/ui/change-the-theme/',
  },
  'web-layer/how-to/theme-your-app.md#pick-a-preset': {
    to: 'page',
    target: '/guides/ui/change-the-theme/',
  },
  'web-layer/how-to/theme-your-app.md#fine-tune-a-preset': {
    to: 'merged',
    target: '/guides/ui/change-the-theme/',
  },
  'web-layer/how-to/theme-your-app.md#registry-theme-items': {
    to: 'merged',
    target: '/guides/ui/make-your-own-theme/',
  },
  'web-layer/how-to/theme-your-app.md#add-a-page-that-inherits-the-chrome-and-theme': {
    to: 'merged',
    target: '/guides/pages/build-a-page/',
  },
  'web-layer/how-to/theme-your-app.md#sandboxed-guest-tokens-and-mcp-apps-styles': {
    to: 'merged',
    target: '/guides/ai/render-generated-ui/',
  },
  'web-layer/how-to/theme-your-app.md#upgrade-an-older-app': {
    to: 'merged',
    target: '/upgrade/',
  },
  'web-layer/how-to/theme-your-app.md#check-your-work': {
    to: 'merged',
    target: '/guides/ui/change-the-theme/',
  },
  'web-layer/how-to/theme-your-app.md#next-steps': {
    to: 'dropped',
    reason: 'Each guide writes its own next-page links.',
  },

  'background-processing/workers.md': { to: 'page', target: '/guides/jobs/run-a-job/' },
  'background-processing/workers.md#when-to-use-a-job': {
    to: 'merged',
    target: '/guides/jobs/',
  },
  'background-processing/workers.md#payloads-and-side-effects': {
    to: 'merged',
    target: '/guides/jobs/run-a-job/',
  },
  'background-processing/workers.md#minimal-example': {
    to: 'merged',
    target: '/guides/jobs/run-a-job/',
  },
  'background-processing/workers.md#handler-context-and-result': {
    to: 'reference',
    target: '/reference/plugin-workers-core/',
  },
  'background-processing/workers.md#delivery-and-idempotency': {
    to: 'merged',
    target: '/guides/jobs/run-a-job/',
  },
  'background-processing/workers.md#worker-runtime-modes-worker_runtimes': {
    to: 'merged',
    target: '/guides/ops/tune-throughput/',
  },
  'background-processing/workers.md#enqueue-from-a-trigger': {
    to: 'merged',
    target: '/guides/jobs/receive-a-webhook/',
  },
  'background-processing/workers.md#trigger-a-job-from-a-typed-client': {
    to: 'merged',
    target: '/guides/jobs/run-a-job/',
  },
  'background-processing/workers.md#observe-cancellation-and-deadlines': {
    to: 'merged',
    target: '/guides/jobs/run-a-job/',
  },
  'background-processing/workers.md#graceful-shutdown': {
    to: 'merged',
    target: '/guides/ops/tune-throughput/',
  },
  'background-processing/workers.md#workers-api-and-job-discovery': {
    to: 'reference',
    target: '/reference/plugin-workers-core/',
  },
  'background-processing/workers.md#lifecycle-logging': {
    to: 'merged',
    target: '/guides/ops/follow-a-trace/',
  },
  'background-processing/workers.md#tracing': {
    to: 'merged',
    target: '/guides/ops/follow-a-trace/',
  },
  'background-processing/workers.md#how-it-compares': {
    to: 'merged',
    target: '/guides/jobs/',
  },
  'background-processing/workers.md#production-notes': {
    to: 'merged',
    target: '/guides/ops/tune-throughput/',
  },
  'background-processing/workers.md#next-steps': {
    to: 'dropped',
    reason: 'Each guide writes its own next-page links.',
  },

  'explanation/durability-model.md': { to: 'page', target: '/concepts/durability/' },
  'explanation/durability-model.md#what-durable-means': {
    to: 'merged',
    target: '/concepts/durability/',
  },
  'explanation/durability-model.md#the-saga-builder': {
    to: 'merged',
    target: '/guides/workflows/coordinate-steps/',
  },
  'explanation/durability-model.md#durability-tiers': {
    to: 'merged',
    target: '/concepts/durability/',
  },
  'explanation/durability-model.md#the-durable-store': {
    to: 'merged',
    target: '/concepts/durability/',
  },
  'explanation/durability-model.md#compensation': {
    to: 'merged',
    target: '/guides/workflows/undo-and-time-out/',
  },
  'explanation/durability-model.md#correlation': {
    to: 'merged',
    target: '/guides/workflows/coordinate-steps/',
  },
  'explanation/durability-model.md#worked-example-user-onboarding': {
    to: 'dropped',
    reason:
      'Replaced by the members invitation workflow across group 2 and the durability concept.',
  },
  'explanation/durability-model.md#what-a-crash-preserves': {
    to: 'merged',
    target: '/concepts/durability/',
  },
  'explanation/durability-model.md#design-trade-offs': {
    to: 'merged',
    target: '/concepts/durability/',
  },

  'services-sdk/how-to/handle-sdk-errors.md': {
    to: 'page',
    target: '/guides/apis/handle-a-missing-record/',
  },
  'services-sdk/how-to/handle-sdk-errors.md#1-narrow-declared-errors-then-inspect-http-status': {
    to: 'merged',
    target: '/guides/apis/handle-a-missing-record/',
  },
  'services-sdk/how-to/handle-sdk-errors.md#2-how-the-x-netscript-rpc-protocol-readiness-signal-works':
    {
      to: 'merged',
      target: '/guides/apis/call-a-service/',
    },
  'services-sdk/how-to/handle-sdk-errors.md#3-understand-the-sdk-redirect-guard': {
    to: 'merged',
    target: '/guides/apis/call-a-service/',
  },
  'services-sdk/how-to/handle-sdk-errors.md#next-steps': {
    to: 'dropped',
    reason: 'Each guide writes its own next-page links.',
  },
};

/** Assign the owning group (0 to 13) for a baseline file under `docs/site/`. */
export function groupForSource(source: string): number {
  const file = source.split('#', 1)[0];
  if (Object.hasOwn(FILE_GROUP_OVERRIDES, file)) return FILE_GROUP_OVERRIDES[file];
  if (file.startsWith('background-processing/')) return 1;
  if (file.startsWith('durable-workflows/')) return 2;
  if (file.startsWith('design-system/')) return 3;
  if (file.startsWith('observability/') || file.startsWith('orchestration-runtime/')) return 4;
  if (file.startsWith('ai/') || file.startsWith('tutorials/chat/')) return 5;
  if (file.startsWith('web-layer/')) return 6;
  if (file.startsWith('services-sdk/')) return 7;
  if (file.startsWith('identity-access/')) return 8;
  if (file.startsWith('data-persistence/')) return 9;
  if (file.startsWith('tutorials/')) return 11;
  if (file.startsWith('comparisons/')) return 13;
  throw new Error(
    `docs/site/${file}:1 No group rule matches "${file}". Add an entry to FILE_GROUP_OVERRIDES in .llm/tools/docs/coverage.ts.`,
  );
}

/** Match Lume's `markdown-it-anchor` slugify function in `docs/site/_config.ts`. */
export function slugifyBaselineHeading(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .replace(/\s+/g, '-');
}

/** Extract `## ` heading anchors outside fenced code blocks in source order. */
export function extractSecondLevelAnchors(markdown: string): string[] {
  const anchors: string[] = [];
  const counts = new Map<string, number>();
  let fence = '';
  for (const line of markdown.split(/\r?\n/)) {
    if (!fence) {
      const open = /^\s*(`{3,}|~{3,})/.exec(line);
      if (open) {
        fence = open[1];
        continue;
      }
      if (line.startsWith('## ')) {
        const base = slugifyBaselineHeading(line.slice(3));
        if (!base) continue;
        const count = counts.get(base) ?? 0;
        counts.set(base, count + 1);
        anchors.push(count === 0 ? base : `${base}-${count}`);
      }
      continue;
    }
    const close = new RegExp(`^\\s*${fence[0]}{${fence.length},}\\s*$`);
    if (close.test(line)) fence = '';
  }
  return anchors;
}

/** Decide whether a path relative to `docs/site/` is a baseline page source. */
export function isBaselinePageSource(relativePath: string): boolean {
  const segments = relativePath.split('/');
  if (segments.some((segment) => segment.startsWith('_'))) return false;
  return relativePath.endsWith('.md') || relativePath.endsWith('.vto') ||
    relativePath.endsWith('.page.ts');
}

async function runGit(repoRoot: string, args: readonly string[]): Promise<string> {
  const output = await new Deno.Command('git', {
    args: [...args],
    cwd: repoRoot,
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  if (!output.success) {
    const stderr = new TextDecoder().decode(output.stderr).trim();
    throw new Error(
      `git ${args.join(' ')} failed with exit code ${output.code}: ${stderr || 'no output'}. ` +
        'Fetch the baseline commit before running docs:coverage.',
    );
  }
  return new TextDecoder().decode(output.stdout);
}

/** Read all baseline page sources and second-level headings from Git at `commit`. */
export async function readBaselineInventory(
  repoRoot: string,
  commit: string = BASELINE_COMMIT,
): Promise<BaselineInventory> {
  const tree = await runGit(repoRoot, ['ls-tree', '-r', '--name-only', commit, '--', 'docs/site/']);
  const files = tree
    .split('\n')
    .filter((line) => line.startsWith('docs/site/'))
    .map((line) => line.slice('docs/site/'.length))
    .filter(isBaselinePageSource)
    .sort();

  let markdown = 0;
  let vento = 0;
  let pageTs = 0;
  let headings = 0;
  const sources: string[] = [];

  for (const file of files) {
    sources.push(file);
    if (file.endsWith('.md')) {
      markdown++;
      const text = await runGit(repoRoot, ['show', `${commit}:docs/site/${file}`]);
      const anchors = extractSecondLevelAnchors(text);
      headings += anchors.length;
      for (const anchor of anchors) sources.push(`${file}#${anchor}`);
    } else if (file.endsWith('.vto')) {
      vento++;
    } else if (file.endsWith('.page.ts')) {
      pageTs++;
    }
  }

  return { commit, files, markdown, vento, pageTs, headings, sources };
}

/** Build the initial coverage rows from the baseline inventory. */
export function buildInitialCoverageRows(
  sources: readonly string[],
  includeGroup0Targets = true,
): CoverageRow[] {
  return sources.map((source) => {
    const group = groupForSource(source);
    const preset = includeGroup0Targets && group === 0 ? GROUP_0_TARGETS[source] : undefined;
    if (!preset) return { source, group };
    return {
      source,
      group,
      ...(preset.to ? { to: preset.to } : {}),
      ...(preset.target ? { target: preset.target } : {}),
      ...(preset.reason ? { reason: preset.reason } : {}),
    };
  });
}

/** Collect workspace package and plugin short names for reference target validation. */
export async function readWorkspaceModules(repoRoot: string): Promise<ReadonlySet<string>> {
  const names = new Set<string>(['cli']);
  for (const folder of ['packages', 'plugins']) {
    const dir = join(repoRoot, folder);
    try {
      for await (const entry of Deno.readDir(dir)) {
        if (!entry.isDirectory || entry.name.startsWith('.')) continue;
        names.add(entry.name);
        if (folder === 'plugins') names.add(`plugin-${entry.name}`);
      }
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    }
  }
  return names;
}

/** Collect written page addresses from `docs/content/` and planned pages from `planned-pages.json`. */
export async function readKnownPageAddresses(repoRoot: string): Promise<ReadonlySet<string>> {
  const addresses = new Set<string>(PLANNED_PAGE_SET);
  const contentDir = join(repoRoot, 'docs/content');
  const plannedPath = join(contentDir, '_data/planned-pages.json');
  try {
    const planned = JSON.parse(await Deno.readTextFile(plannedPath)) as Record<string, string>;
    for (const key of Object.keys(planned)) {
      addresses.add(key ? `/${key.replace(/^\/|\/$/g, '')}/` : '/');
    }
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
  await walkContentAddresses(contentDir, contentDir, addresses);
  return addresses;
}

async function walkContentAddresses(
  root: string,
  directory: string,
  addresses: Set<string>,
): Promise<void> {
  try {
    for await (const entry of Deno.readDir(directory)) {
      if (entry.name.startsWith('_')) continue;
      const path = join(directory, entry.name);
      if (entry.isDirectory) {
        await walkContentAddresses(root, path, addresses);
      } else if (entry.isFile && entry.name.endsWith('.md')) {
        const key = relative(root, path)
          .replaceAll('\\', '/')
          .replace(/\.md$/, '')
          .replace(/(^|\/)index$/, '');
        addresses.add(key ? `/${key}/` : '/');
      }
    }
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
}

/** Decide whether a target string is a known planned page or workspace reference module. */
export function isValidCoverageTarget(
  target: string,
  to: CoverageTargetKind,
  knownPages: ReadonlySet<string>,
  knownModules: ReadonlySet<string>,
): boolean {
  const base = target.split('#', 1)[0];
  if (knownPages.has(base)) return true;

  const refPath = /^\/reference\/([a-z0-9-]+)(?:\/[a-z0-9/_-]+)?\/$/.exec(base);
  if (refPath) {
    return knownModules.has(refPath[1]);
  }
  if (/^\/design-system\/components\/[a-z0-9-]+\/$/.test(base)) return true;
  if (/^\/starters\/[a-z0-9-]+\/$/.test(base)) return true;

  if (to === 'reference') {
    const moduleMatch = /^@netscript\/([a-z0-9-]+)(?:\/[a-z0-9/_-]+)?$/.exec(base);
    if (moduleMatch) return knownModules.has(moduleMatch[1]);
  }
  return false;
}

/** Find the 1-based line number of a `"source": "<value>"` field in a JSON file. */
export function findSourceLine(rawJson: string, source: string): number {
  const needle = `"source": ${JSON.stringify(source)}`;
  const lines = rawJson.split('\n');
  const index = lines.findIndex((line) => line.includes(needle));
  return index >= 0 ? index + 1 : 1;
}

/** Validate parsed coverage rows against the baseline sources, known targets, and optional group. */
export function validateCoverageRows(options: {
  readonly rows: readonly unknown[];
  readonly rawJson: string;
  readonly file: string;
  readonly baselineSources: readonly string[];
  readonly knownPages: ReadonlySet<string>;
  readonly knownModules: ReadonlySet<string>;
  readonly group?: number;
  readonly commit?: string;
}): CoverageValidationResult {
  const {
    rows,
    rawJson,
    file,
    baselineSources,
    knownPages,
    knownModules,
    group,
    commit = BASELINE_COMMIT,
  } = options;
  const problems: CoverageProblem[] = [];
  const baselineSet = new Set(baselineSources);
  const seenSources = new Set<string>();
  let mappedCount = 0;

  for (let i = 0; i < rows.length; i++) {
    const raw = rows[i];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      problems.push({
        file,
        line: 1,
        message: `Row ${i} has value ${
          JSON.stringify(raw)
        }. Write an object with "source" and "group".`,
      });
      continue;
    }
    const row = raw as Record<string, unknown>;
    const source = typeof row.source === 'string' ? row.source : '';
    const line = source ? findSourceLine(rawJson, source) : 1;

    if (!source) {
      problems.push({
        file,
        line,
        message: `Row ${i} has source ${
          JSON.stringify(row.source)
        }. Set "source" to a baseline path under docs/site/.`,
      });
      continue;
    }
    if (seenSources.has(source)) {
      problems.push({
        file,
        line,
        message: `The source "${source}" appears more than once. Remove the duplicate row.`,
      });
      continue;
    }
    seenSources.add(source);

    if (!baselineSet.has(source)) {
      problems.push({
        file,
        line,
        message:
          `The source "${source}" is not in docs/site/ at baseline commit ${commit}. Remove this row or regenerate with "deno task docs:coverage --init".`,
      });
    }

    if (
      typeof row.group !== 'number' || !Number.isInteger(row.group) || row.group < 0 ||
      row.group > MAX_GROUP
    ) {
      problems.push({
        file,
        line,
        message: `The row "${source}" has group ${
          JSON.stringify(row.group)
        }. Use an integer from 0 to ${MAX_GROUP}.`,
      });
    }

    const to = row.to;
    if (to !== undefined) {
      if (typeof to !== 'string' || !VALID_KINDS.has(to)) {
        problems.push({
          file,
          line,
          message: `The row "${source}" has "to" set to ${
            JSON.stringify(to)
          }. Use "page", "reference", "merged" or "dropped".`,
        });
      } else {
        mappedCount++;
        const kind = to as CoverageTargetKind;
        if (kind === 'dropped') {
          if (row.target !== undefined) {
            problems.push({
              file,
              line,
              message: `The dropped row "${source}" has target ${
                JSON.stringify(row.target)
              }. Remove "target" when "to" is "dropped".`,
            });
          }
          if (typeof row.reason !== 'string' || !row.reason.trim()) {
            problems.push({
              file,
              line,
              message: `The dropped row "${source}" has reason ${
                JSON.stringify(row.reason)
              }. Add a non-empty "reason" explaining why the content is dropped.`,
            });
          }
        } else {
          if (typeof row.target !== 'string' || !row.target.trim()) {
            problems.push({
              file,
              line,
              message: `The row "${source}" has "to" set to "${kind}" with target ${
                JSON.stringify(row.target)
              }. Set "target" to a planned page address or reference module.`,
            });
          } else if (!isValidCoverageTarget(row.target, kind, knownPages, knownModules)) {
            problems.push({
              file,
              line,
              message: `The row "${source}" points to unknown target "${row.target}". ` +
                'Use a planned page address from docs/site/_plan/16-docs-engine-plan.md or a workspace reference module.',
            });
          }
        }
      }
    } else {
      if (row.target !== undefined || row.reason !== undefined) {
        problems.push({
          file,
          line,
          message:
            `The row "${source}" sets "target" or "reason" without "to". Add "to" ("page", "reference", "merged" or "dropped") or remove the extra field.`,
        });
      }
      if (group !== undefined && row.group === group) {
        problems.push({
          file,
          line,
          message: `The group ${group} row "${source}" has no "to" mapping. ` +
            'Assign "to" and "target" (or "dropped" with a "reason") before closing the group.',
        });
      }
    }
  }

  for (const source of baselineSources) {
    if (!seenSources.has(source)) {
      problems.push({
        file,
        line: 1,
        message: `The baseline source "${source}" is missing from ${file}. ` +
          'Add the row or run "deno task docs:coverage --init".',
      });
    }
  }

  return {
    ok: problems.length === 0,
    commit,
    rowCount: rows.length,
    baselineCount: baselineSources.length,
    ...(group !== undefined ? { group } : {}),
    mappedCount,
    problems,
  };
}

function printHelp(): void {
  console.log(
    [
      'Check or initialize docs/content/_data/coverage.json against the baseline docs/site/ commit.',
      '',
      'Usage:',
      '  deno task docs:coverage [--group <n>] [--file <path>] [--json]',
      '  deno task docs:coverage --init [--out <path>]',
      '',
      'Options:',
      '  --init           Write the coverage map from the baseline commit',
      '  --group <n>      Fail when any row in group <n> (0 to 13) has no "to" field',
      '  --file <path>    Coverage JSON file to validate (default: docs/content/_data/coverage.json)',
      '  --out <path>     Output path for --init (default: docs/content/_data/coverage.json)',
      '  --commit <sha>   Baseline commit hash (default: pinned baseline commit)',
      '  --json           Print the result as JSON',
      '  --help, -h       Print this help',
    ].join('\n'),
  );
}

const REPO_ROOT = resolve(fromFileUrl(new URL('../../..', import.meta.url)));
const DEFAULT_FILE = 'docs/content/_data/coverage.json';

async function main(args: readonly string[]): Promise<number> {
  if (args.includes('--help') || args.includes('-h')) {
    printHelp();
    return 0;
  }

  let init = false;
  let json = false;
  let group: number | undefined;
  let fileArg = DEFAULT_FILE;
  let outArg = DEFAULT_FILE;
  let commit = BASELINE_COMMIT;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--init') {
      init = true;
    } else if (arg === '--json') {
      json = true;
    } else if (arg === '--group') {
      const value = args[++i];
      const parsed = Number(value);
      if (value === undefined || !Number.isInteger(parsed) || parsed < 0 || parsed > MAX_GROUP) {
        console.error(
          `Invalid --group value ${JSON.stringify(value)}. Pass an integer from 0 to ${MAX_GROUP}.`,
        );
        return 2;
      }
      group = parsed;
    } else if (arg === '--file') {
      const value = args[++i];
      if (!value) {
        console.error('Missing path after --file. Pass a path to a coverage JSON file.');
        return 2;
      }
      fileArg = value;
    } else if (arg === '--out') {
      const value = args[++i];
      if (!value) {
        console.error('Missing path after --out. Pass an output file path.');
        return 2;
      }
      outArg = value;
    } else if (arg === '--commit') {
      const value = args[++i];
      if (!value) {
        console.error('Missing commit hash after --commit. Pass a Git commit hash.');
        return 2;
      }
      commit = value;
    } else {
      console.error(`Unknown option "${arg}". Run with --help to list valid options.`);
      return 2;
    }
  }

  const inventory = await readBaselineInventory(REPO_ROOT, commit);

  if (init) {
    const rows = buildInitialCoverageRows(inventory.sources, true);
    const outPath = resolve(REPO_ROOT, outArg);
    await Deno.writeTextFile(outPath, JSON.stringify(rows, null, 2) + '\n');
    if (json) {
      console.log(
        JSON.stringify(
          {
            ok: true,
            file: relative(REPO_ROOT, outPath).replaceAll('\\', '/'),
            commit: inventory.commit,
            files: inventory.files.length,
            markdown: inventory.markdown,
            vento: inventory.vento,
            pageTs: inventory.pageTs,
            headings: inventory.headings,
            rows: rows.length,
          },
          null,
          2,
        ),
      );
    } else {
      console.log(
        `Wrote ${rows.length} coverage rows (${inventory.files.length} files: ${inventory.markdown} md, ` +
          `${inventory.vento} vto, ${inventory.pageTs} page.ts; ${inventory.headings} headings) to ${outArg}.`,
      );
    }
    return 0;
  }

  const filePath = resolve(REPO_ROOT, fileArg);
  const relFile = relative(REPO_ROOT, filePath).replaceAll('\\', '/');
  let rawJson: string;
  try {
    rawJson = await Deno.readTextFile(filePath);
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) {
      console.error(
        `${relFile}:1 File not found. Generate it with "deno task docs:coverage --init".`,
      );
      return 1;
    }
    throw error;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.error(
      `${relFile}:1 Invalid JSON: ${reason}. Fix the syntax or regenerate with --init.`,
    );
    return 1;
  }

  if (!Array.isArray(parsed)) {
    console.error(
      `${relFile}:1 Expected a JSON array of coverage rows. Regenerate with "deno task docs:coverage --init".`,
    );
    return 1;
  }

  const [knownPages, knownModules] = await Promise.all([
    readKnownPageAddresses(REPO_ROOT),
    readWorkspaceModules(REPO_ROOT),
  ]);

  const result = validateCoverageRows({
    rows: parsed,
    rawJson,
    file: relFile,
    baselineSources: inventory.sources,
    knownPages,
    knownModules,
    group,
    commit,
  });

  if (json) {
    console.log(JSON.stringify(result, null, 2));
  } else if (result.ok) {
    const scope = group !== undefined ? ` (group ${group} complete)` : '';
    console.log(
      `PASS: ${result.rowCount} coverage rows match baseline ${commit.slice(0, 9)}` +
        `, ${result.mappedCount} mapped${scope}.`,
    );
  } else {
    for (const problem of result.problems.slice(0, 50)) {
      console.error(`${problem.file}:${problem.line} ${problem.message}`);
    }
    if (result.problems.length > 50) {
      console.error(`... and ${result.problems.length - 50} more errors.`);
    }
    console.error(
      `FAIL: ${result.problems.length} coverage errors across ${result.rowCount} rows.`,
    );
  }
  return result.ok ? 0 : 1;
}

if (import.meta.main) {
  Deno.exit(await main(Deno.args));
}
