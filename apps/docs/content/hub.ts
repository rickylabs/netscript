/**
 * The words and the links of the documentation hub at `/docs/`.
 *
 * A page is named once on the hub, by the name that the site gives it, so the names come from the
 * manifest. Every address goes through `pageUrl()`. A page that is missing, a page that stands
 * twice, and a package without a row stop the build.
 */
import { pageUrl } from '../landing/links.ts';
import { site } from '../site.ts';
import {
  HUB_INTRO,
  HUB_TITLE,
  type HubArea,
  type HubGroup,
  type HubLink,
  type HubModel,
  type HubPackage,
  type HubPath,
  SUGGESTIONS,
} from './hub-model.ts';
import { PACKAGE_ROWS } from './hub-packages.ts';
import { type Kind, kindOf, kindTitle, logicalPath } from './page-kind.ts';

export { kindOf };

export type HubEntry = HubLink & { readonly line: string };
type Entry = readonly [path: string, line: string];
/** A step that leads to a section has its own name. A page brings its name. */
type Step = readonly [path: string, line: string, name?: string];

/** From the first service to the web and to durable work. */
const PATHS: readonly (readonly [title: string, steps: readonly Step[]])[] = [
  ['First workspace and service', [
    ['/quickstart/', 'From an empty directory to a running workspace'],
    ['/services-sdk/how-to/add-a-service/', 'A second typed service in the workspace'],
    ['/services-sdk/how-to/discover-services/', 'A typed client that finds it through Aspire'],
  ]],
  ['Design system and themes', [
    ['/create/', 'Fonts, colors and shapes as one theme code'],
    ['/web-layer/how-to/theme-your-app/', 'One preset for every page'],
    ['/web-layer/how-to/customize-fresh-ui/', 'Restyle a component, add an island'],
  ]],
  ['Durable workers, sagas and streams', [
    ['/orchestration-runtime/how-to/add-a-plugin/', 'Install workers, sagas, triggers or streams'],
    ['/background-processing/how-to/tune-worker-runtime/', 'Concurrency, retries and dead letters'],
    ['/durable-workflows/how-to/publish-a-durable-stream/', 'Live entity state for browsers'],
  ]],
  // TODO(sunset-post-prisma-migration): transitional pre-1.0 migration reading path — remove once all downstream consumers are confirmed migrated off Prisma
  ['From Prisma to Drizzle ORM\u00a0v1', [
    [
      '/upgrade/#1-adopt-an-existing-00x-postgresql-prisma-workspace',
      'One command converts models and history',
      'Adopt an existing PostgreSQL workspace',
    ],
    [
      '/upgrade/#2-update-schema-dto-and-type-imports',
      'Generated types, decimals, filters and ports',
      'Update schema, DTO, and type imports',
    ],
    [
      '/upgrade/#3-update-command-stores-sagas-plugins-and-aspire-scripts',
      'SQL client, saga storage, Aspire scripts',
      'Update command stores, sagas, and plugins',
    ],
    ['/data-persistence/how-to/database-migration/', 'Generate, apply, verify and seed'],
  ]],
];

interface KindWords {
  readonly when: string;
  readonly line: string;
  readonly all: readonly [path: string, name: string];
  readonly pages: readonly Entry[];
}

const KIND_WORDS: Readonly<Record<Kind, KindWords>> = {
  Tutorials: {
    when: 'Practice, while you learn',
    line: 'Build one complete application, from an empty directory to a running system.',
    all: ['/tutorials/', 'All tutorials'],
    pages: [
      ['/tutorials/storefront/', 'Contracts, services and a durable checkout'],
      ['/tutorials/workspace/', 'Sign-in, sessions and access control'],
      ['/tutorials/erp-sync/', 'Import jobs, polyglot tasks and schedules'],
      ['/tutorials/live-dashboard/', 'Typed Fresh pages with live data'],
      ['/tutorials/chat/', 'A durable chat that calls tools'],
    ],
  },
  'How-to': {
    when: 'Practice, while you work',
    line: 'Complete one task in a workspace that you already have.',
    all: ['/how-to/', 'All how-to guides'],
    pages: [
      [
        '/data-persistence/how-to/use-a-second-database/',
        'A second PostgreSQL, or another SQL engine',
      ],
      [
        '/web-layer/how-to/build-a-server-validated-form/',
        'State, checks and mutation in one page definition',
      ],
      [
        '/identity-access/how-to/add-authentication/',
        'The auth plugin, one backend and sign-in routes',
      ],
      ['/orchestration-runtime/how-to/deploy/', 'A container host, a VM or a cloud target'],
      ['/upgrade/', 'Fresh 3, oRPC v2, Hono 5, KV and Redis'],
    ],
  },
  Reference: {
    when: 'Knowledge, while you work',
    line: 'Look up a symbol, a command, a component or a term.',
    all: ['/reference/', 'All packages'],
    pages: [
      ['/reference/cli/commands/', 'Every command, subcommand and flag'],
      ['/cli-reference/', 'Everyday commands, grouped by task'],
      ['/design-system/components/', 'Preview, source and tokens'],
      ['/reference/config/', 'Project configuration: schemas, loaders, defaults'],
      ['/glossary/', 'Each term with its symbol or command'],
    ],
  },
  Explanation: {
    when: 'Knowledge, while you learn',
    line: 'Understand how a part works and why it is built that way.',
    all: ['/explanation/', 'Concept essays'],
    pages: [
      ['/why/', 'When a TypeScript app has become a system'],
      ['/explanation/architecture/', 'The layers, and what runs where'],
      ['/explanation/contracts/', 'One definition for server and callers'],
      ['/explanation/durability-model/', 'Where workflow state lives'],
      ['/explanation/plugin-system/', 'Core packages, manifests and registries'],
    ],
  },
};

interface AreaWords {
  readonly id: string;
  readonly name: string;
  /** Whether the area has a page of its own, at `/<id>/`. */
  readonly hasPage?: boolean;
  readonly pages: readonly string[];
}

/** From services and data over the web and durable work to the operation of the system. */
const AREAS: readonly AreaWords[] = [
  {
    id: 'services-sdk',
    name: 'Services & SDK',
    hasPage: true,
    pages: [
      '/services-sdk/services/',
      '/services-sdk/sdk/',
      '/services-sdk/commands/',
      '/services-sdk/service-layout/',
    ],
  },
  {
    id: 'data-persistence',
    name: 'Data & persistence',
    hasPage: true,
    pages: [
      '/data-persistence/database/',
      '/data-persistence/mssql-and-engines/',
      '/data-persistence/extensions-and-views/',
      '/data-persistence/realtime-and-caching/',
      '/data-persistence/kv-queues-cron/',
    ],
  },
  {
    id: 'web-layer',
    name: 'Web layer',
    hasPage: true,
    pages: [
      '/web-layer/server/',
      '/web-layer/builders/',
      '/web-layer/route/',
      '/web-layer/layers/',
      '/web-layer/resources/',
      '/web-layer/form/',
      '/web-layer/query/',
      '/web-layer/interactive/',
    ],
  },
  {
    id: 'design-system',
    name: 'Design system',
    hasPage: true,
    pages: ['/web-layer/fresh-ui/', '/reference/charts/', '/reference/fresh-ui-themes/'],
  },
  {
    id: 'desktop',
    name: 'Desktop',
    pages: [
      '/web-layer/how-to/build-a-desktop-frontend/',
      '/design-system/components/desktop-window-chrome/',
    ],
  },
  {
    id: 'durable-workflows',
    name: 'Durable workflows',
    hasPage: true,
    pages: [
      '/durable-workflows/sagas/',
      '/durable-workflows/triggers/',
      '/durable-workflows/streams/',
      '/durable-workflows/expo-streams/',
    ],
  },
  {
    id: 'background-processing',
    name: 'Background processing',
    hasPage: true,
    pages: [
      '/background-processing/workers/',
      '/background-processing/polyglot-tasks/',
      '/reference/queue/',
      '/reference/cron/',
    ],
  },
  {
    id: 'identity-access',
    name: 'Identity & access',
    hasPage: true,
    pages: [
      '/identity-access/auth/',
      '/explanation/auth-model/',
      '/identity-access/session-lifecycles/',
      '/identity-access/better-auth-plugins/',
      '/identity-access/directory/',
    ],
  },
  {
    id: 'messages',
    name: 'Messages',
    pages: [
      '/reference/plugin-notifications/',
      '/reference/plugin-notifications-core/',
      '/reference/email/',
      '/reference/sms/',
      '/reference/push-fcm/',
      '/reference/push-webpush/',
      '/design-system/components/notification-inbox/',
    ],
  },
  {
    id: 'ai',
    name: 'AI',
    hasPage: true,
    pages: ['/ai/engine/', '/ai/durable-chat/', '/ai/chat-ui/', '/ai/a2ui/', '/ai/mcp/'],
  },
  {
    id: 'orchestration-runtime',
    name: 'Orchestration & runtime',
    hasPage: true,
    pages: [
      '/orchestration-runtime/cli-scaffold/',
      '/explanation/aspire/',
      '/orchestration-runtime/runtime-config/',
      '/orchestration-runtime/child-health/',
    ],
  },
  {
    id: 'observability',
    name: 'Observability',
    hasPage: true,
    pages: [
      '/observability/telemetry/',
      '/explanation/observability/',
      '/observability/how-to/add-opentelemetry/',
    ],
  },
  {
    id: 'benchmarks',
    name: 'Benchmarks & comparisons',
    pages: ['/benchmarks/', '/comparisons/', '/comparisons/backend/', '/comparisons/frontend/'],
  },
];

/** The entrances for coding agents. A file has its address, and a command is copied. */
export const AGENTS = {
  files: [
    ['llms.txt', 'The index of all pages with a task router'],
    ['llms-full.txt', 'All pages in one file'],
  ],
  twin: ['index.md', 'Add it to the address of a documentation page to read it as Markdown'],
  commands: [
    ['netscript agent init', 'Writes the skills and the MCP configuration for your agent'],
    ['netscript agent mcp', 'Starts the MCP server of the current project'],
  ],
  toolCount: 35,
  tools: ['find_guidance', 'search_docs', 'get_doc', 'doctor', 'get_app_status'],
  guide: '/ai/agent-tooling/',
} as const;

const pages = new Map(site.pages.map((page) => [page.logicalUrl, page]));
const mount = new URL(site.baseUrl).pathname;

/** The comparisons stand in one row, so the first of them is known by its heading. */
const BY_HEADING = new Set(['/comparisons/']);

/** The name of a page: its label in the menu, or its title where the menu says "Overview". */
export function nameOf(path: string): string {
  // The benchmarks are a page of this app, so the manifest does not know them.
  if (path === '/benchmarks/') return 'Benchmarks';
  const page = pages.get(path);
  if (!page) throw new Error(`The hub names ${path}, which does not exist.`);
  if (BY_HEADING.has(path)) {
    const heading = page.articleHtml.match(/<h1[^>]*>(.*?)<\/h1>/s)?.[1];
    if (heading) return heading.replace(/<[^>]+>/g, '').replaceAll('&amp;', '&').trim();
  }
  const name = page.navTitle && page.navTitle !== 'Overview' ? page.navTitle : page.title;
  return name.replace(/^@netscript\//, '');
}

function link(path: string, name = nameOf(path)): HubLink {
  // A package and a component have the name that they have in the code.
  const isCode = /^\/reference\/[^/]+\/$|\/components\/[^/]+\/$/.test(path);
  return { name, href: pageUrl(path), ...(isCode && { isCode }) };
}
const entry = ([path, line]: Entry): HubEntry => ({ ...link(path), line });

const paths: readonly HubPath[] = PATHS.map(([title, steps]) => ({
  title,
  steps: steps.map(([path, line, name]) => ({ ...link(path, name), line })),
}));

export interface HubKind {
  readonly title: string;
  readonly when: string;
  readonly line: string;
  readonly all: HubLink;
  readonly pages: readonly HubEntry[];
}

export const HUB_KINDS: readonly HubKind[] = (Object.entries(KIND_WORDS) as [Kind, KindWords][])
  .map(([kind, { when, line, all: [path, name], pages }]) => ({
    title: kindTitle(kind),
    when,
    line,
    all: link(path, name),
    pages: pages.map(entry),
  }));

/** An area with its main pages. One without a page of its own has no address. */
export interface HubAreaRow {
  readonly id: string;
  readonly name: string;
  readonly href?: string;
  readonly pages: readonly HubLink[];
}

export const HUB_AREAS: readonly HubAreaRow[] = AREAS.map(({ id, name, hasPage, pages }) => ({
  id,
  name,
  href: hasPage ? pageUrl(`/${id}/`) : undefined,
  pages: pages.map((path) => link(path)),
}));

const groups: readonly HubGroup[] = site.graph.map(({ name, packages }) => ({
  name,
  packages: packages.map(({ id, reference, uses }): HubPackage => {
    const row = PACKAGE_ROWS[id];
    if (!row) throw new Error(`content/hub-packages.ts has no row for ${id}.`);
    if (!AREAS.some((area) => area.id === row.area)) {
      throw new Error(`The row of ${id} names the area ${row.area}, which the hub does not have.`);
    }
    return {
      id,
      area: row.area,
      line: row.line,
      // The benchmarks are the page of their package.
      reference: id === 'bench' ? pageUrl('/benchmarks/') : reference,
      howTo: row.howTo ? link(row.howTo) : undefined,
      explanation: row.explanation ? link(row.explanation) : undefined,
      uses,
    };
  }),
}));

/** The tutorials and the essays that the page of an area leads to belong to the area too. */
function linkedPages(path: string): string[] {
  const links = pages.get(path)!.articleHtml.matchAll(/href="([^"#]+)/g);
  return Array.from(links, ([, href]) => logicalPath(href, mount))
    .filter((to) => pages.has(to) && /^\/(?:tutorials|explanation)\/[^/]+\//.test(to));
}

/** The areas that hold packages, so a package can open its area. */
const areas: readonly HubArea[] = AREAS.flatMap(({ id, name, hasPage, pages: named }) => {
  const folder = hasPage ? `/${id}/` : undefined;
  const own = groups.flatMap(({ packages }) => packages).filter(({ area }) => area === id);
  if (!own.length) return [];
  const pathOf = ({ href }: HubLink) => logicalPath(href, mount);
  // The packages follow the pages that explain them.
  const place = ({ explanation }: HubPackage) =>
    explanation ? named.indexOf(pathOf(explanation)) >>> 0 : named.length;
  const guides = own.flatMap(({ howTo }) => howTo ? [pathOf(howTo)] : [])
    .filter((path) => folder && path.startsWith(folder));
  const references = own.toSorted((a, b) => place(a) - place(b))
    .map(({ reference }) => logicalPath(reference, mount));
  return [{
    id,
    name,
    folder,
    pages: [...new Set([...guides, ...named, ...references, ...folder ? linkedPages(folder) : []])],
  }];
});

/** The pages that the fixed parts of the hub name, with the place of each. */
export function namedPages(): readonly (readonly [path: string, place: string])[] {
  return [
    ...PATHS.flatMap(([title, steps]) => steps.map(([path]) => [path, title] as const)),
    ...Object.entries(KIND_WORDS).flatMap(([kind, { all, pages }]) =>
      [all[0], ...pages.map(([path]) => path)].map((path) => [path, kind] as const)
    ),
    ...AREAS.flatMap(({ id, name, hasPage, pages }) =>
      [...hasPage ? [`/${id}/`] : [], ...pages].map((path) => [path, name] as const)
    ),
    [AGENTS.guide, 'For coding agents'],
  ];
}

const places = new Map<string, string>();
for (const [path, place] of namedPages()) {
  if (places.has(path)) {
    throw new Error(`The hub names ${path} twice: in ${places.get(path)} and in ${place}.`);
  }
  places.set(path, place);
}

export const HUB: HubModel = { mount, paths, groups, areas, suggestions: SUGGESTIONS };

/** The hub as plain Markdown, for agents. */
export function hubMarkdown(): string {
  const absolute = (href: string) => new URL(href, site.baseUrl).href;
  const line = ({ name, href, isCode }: HubLink, text?: string) =>
    `[${isCode ? `\`${name}\`` : name}](${absolute(href)})${text ? `: ${text}` : ''}`;
  const list = (rows: readonly string[]) => rows.map((row) => `- ${row}`).join('\n');
  const packages = groups.flatMap((group) => group.packages);
  return [
    `# ${HUB_TITLE}`,
    HUB_INTRO,
    '## Starting paths',
    ...paths.flatMap(({ title, steps }) => [
      `### ${title}`,
      steps.map((step, i) => `${i + 1}. ${line(step, step.line)}`).join('\n'),
    ]),
    '## Four kinds of page',
    ...HUB_KINDS.flatMap(({ title, line: text, all, pages }) => [
      `### ${title}`,
      text,
      list([...pages.map((page) => line(page, page.line)), line(all)]),
    ]),
    '## What the docs cover',
    ...HUB_AREAS.flatMap(({ name, href, pages }) => [
      `### ${href ? `[${name}](${absolute(href)})` : name}`,
      list(pages.map((page) => line(page))),
    ]),
    '## Packages',
    list(
      packages.map(({ id, reference, line: text, uses }) =>
        line({ name: `@netscript/${id}`, href: reference, isCode: true }, text) +
        (uses.length ? ` Uses ${uses.map((name) => `\`${name}\``).join(', ')}.` : '')
      ),
    ),
    '## For coding agents',
    list([
      ...AGENTS.files.map(([file, text]) => `[${file}](${new URL(file, site.baseUrl)}): ${text}`),
      `\`${AGENTS.twin[0]}\`: ${AGENTS.twin[1]}`,
      ...AGENTS.commands.map(([command, text]) => `\`${command}\`: ${text}`),
      line(link(AGENTS.guide)),
    ]),
  ].join('\n\n') + '\n';
}
