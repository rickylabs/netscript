import type { DocsSiteManifest } from '../../../tools/docs-site/manifest/contract.ts';
import { resolveDocsUrl } from '../../../tools/docs-site/url-resolver.ts';
import type { Explorer, ModuleNode } from './explorer-model.ts';

// Coordinates of the package clusters in the original neuronal diagram.
const positions: Record<string, number[]> = {
  sdk: [304, 304, -6, 36],
  contracts: [377, 248, -10, -28],
  service: [461, 295, 18, -44],
  config: [342, 368],
  cli: [406, 386],
  plugin: [517, 81, 43, -23],
  'plugin-triggers-core': [399, 94],
  'plugin-ai-core': [496, 163],
  'plugin-auth-core': [361, 130],
  'plugin-workers-core': [533, 144],
  'plugin-sagas-core': [462, 47],
  'plugin-streams-core': [413, 54],
  'plugin-frontend-core': [379, 79],
  'plugin-directory-core': [489, 58],
  'plugin-notifications-core': [488, 90],
  'plugin-workers': [746, 190, 29, -31],
  'plugin-sagas': [699, 320, 48, 17],
  'plugin-streams': [613, 190, 12, -27],
  'plugin-triggers': [765, 236],
  database: [569, 325, 7, 36],
  'database-drizzle': [610, 279],
  'database-drizzle-postgres': [648, 304],
  'database-drizzle-mysql': [638, 336],
  'database-drizzle-mssql': [668, 332],
  'database-drizzle-sqlite': [626, 362],
  'database-drizzle-turso': [656, 362],
  kv: [682, 130, -30, -17],
  queue: [811, 252, 0, 30],
  cron: [770, 296],
  watchers: [730, 255],
  ai: [250, 144, 0, -57],
  'plugin-ai': [444, 120, 0, 35],
  mcp: [118, 143, -34, -24],
  'plugin-auth': [355, 509, -35, -30],
  'directory-ldap': [375, 468],
  'plugin-notifications': [452, 516, 10, -32],
  email: [464, 579, 18, 30],
  'auth-workos': [318, 540],
  'auth-better-auth': [331, 566],
  'auth-kv-oauth': [370, 591],
  sms: [425, 604],
  'push-fcm': [407, 564],
  'push-webpush': [479, 541],
  fresh: [131, 326, -34, -28],
  'fresh-runtime': [76, 403],
  'fresh-ui': [210, 435, -10, 40],
  'fresh-ui-themes': [141, 463],
  charts: [221, 354, -14, 29],
  logger: [702, 465, -55, -18],
  'runtime-config': [739, 603],
  'devtools-core': [783, 554],
  bench: [671, 612],
  aspire: [760, 490, 18, -34],
  telemetry: [628, 550, -9, 44],
};

// Prefer an introduction when the package's most frequent mention is in a narrow example.
// Resolve titles and URLs from this build, including pages written with Vento.
const introductions: Record<string, string> = {
  contracts: '/explanation/contracts/',
  cli: '/cli-reference/',
  plugin: '/explanation/plugin-system/',
  'plugin-frontend-core': '/orchestration-runtime/how-to/author-a-plugin/',
  'devtools-core': '/explanation/plugin-system/',
  'plugin-notifications-core': '/design-system/components/notification-feed/',
  'plugin-notifications': '/design-system/components/notification-inbox/',
  'fresh-ui-themes': '/web-layer/how-to/theme-your-app/',
  'fresh-ui': '/web-layer/fresh-ui/',
  fresh: '/web-layer/builders/',
  'fresh-runtime': '/web-layer/server/',
  ai: '/ai/engine/',
  'plugin-workers': '/background-processing/workers/',
  'plugin-triggers': '/durable-workflows/triggers/',
  logger: '/observability/telemetry/',
};
for (const transport of ['sms', 'email', 'push-webpush', 'push-fcm']) {
  introductions[transport] = '/reference/plugin-notifications/';
}

/** Each node has a real reference. Edges connect packages mentioned in the same article. */
export function buildExplorer(manifest: DocsSiteManifest): Explorer {
  const pages = manifest.pages.filter((p) => p.markdownTwin);
  const url = (path: string) => resolveDocsUrl(manifest.baseUrl, path);
  const corpus = pages.map((page) => {
    const text = page.markdownTwin!.content;
    const names = [...text.matchAll(/@netscript\/([a-z0-9-]+)/g)].map((m) => m[1]);
    return { page, text, names };
  });
  const nodes: ModuleNode[] = [];
  for (const [name, [x, y, dx, dy]] of Object.entries(positions)) {
    const id = name.replace(/^plugin-(sagas|workers|triggers|streams)$/, '$1');
    const ref = corpus.find((item) =>
      item.page.logicalUrl ===
        (id === 'bench' ? '/comparisons/benchmarks/' : '/reference/' + id + '/')
    );
    if (!ref) throw new Error('Missing Explorer reference for ' + id);
    const introduction = introductions[name];
    const guide = introduction
      ? pages.find((page) => page.logicalUrl === introduction)
      : corpus.filter((item) => item.page.lane !== 'reference' && item.names.includes(name))
        .sort((a, b) =>
          b.names.filter((n) => n === name).length - a.names.filter((n) => n === name).length
        )[0]?.page;
    if (introduction && !guide) throw new Error('Missing Explorer guide ' + introduction);
    const summary = ref.text.split(/\n\s*\n/).slice(1).find((p) =>
      /^[A-Za-z]/.test(p)
    )?.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[*`]/g, '').replace(/\s+/g, ' ').split(
      /(?<=\.) /,
    )[0] || ref.page.description;
    nodes.push({
      id: name,
      x,
      y,
      label: dx === undefined ? undefined : [dx, dy],
      summary,
      reference: url(ref.page.logicalUrl),
      guide: name === 'bench'
        ? { title: 'Interactive benchmarks', href: url('/benchmarks/') }
        : guide && { title: guide.title, href: url(guide.logicalUrl) },
    });
  }
  const edges: [number, number][] = [];
  for (const { names } of corpus) {
    const ids = [
      ...new Set(names.map((n) => nodes.findIndex((node) => node.id === n)).filter((i) => i >= 0)),
    ].sort((a, b) => a - b);
    // Index pages listing every package would draw a complete graph.
    if (ids.length > 8) continue;
    for (const from of ids) {
      for (const to of ids) {
        if (from < to && !edges.some(([a, b]) => a === from && b === to)) edges.push([from, to]);
      }
    }
  }
  return { nodes, edges };
}
