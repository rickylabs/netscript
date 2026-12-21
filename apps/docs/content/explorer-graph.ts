import { resolveDocsUrl } from '../../../tools/docs-site/url-resolver.ts';
import type { DocsSiteManifest } from '../../../tools/docs-site/manifest/contract.ts';
import { GuidanceIndex } from '../../../packages/mcp/src/domain/docs/guidance-index.ts';
import { createFindGuidanceFlow } from '../../../packages/mcp/src/application/docs/find-guidance-flow.ts';
import { parse } from 'npm:@babel/parser@7.29.9';
import { join } from '@std/path';
import { documentPackage } from '../../../.llm/tools/docs/generate-export-surface-corpus.ts';
import {
  FilesystemDocsCorpus,
  processDocsSources,
} from '../../../packages/mcp/src/infrastructure/filesystem-docs-corpus.ts';
import { indexGuidanceDocuments } from '../../../packages/mcp/src/domain/docs/guidance-parser.ts';
import { resolveGuidanceLinks } from '../../../packages/mcp/src/domain/docs/guidance-links.ts';
import { toGuidanceRecommendation } from '../../../packages/mcp/src/domain/docs/guidance-result.ts';
import type { Reference } from '../reference/types.ts';
import { readModules } from '../reference/modules.ts';
import type { Site } from './site.ts';
import { headingId, textOf } from './page.ts';
import { paths } from './explorer-paths.ts';
import {
  type Arc,
  type Corpus,
  type Entity,
  type Explorer,
  guideUrl,
  type Module,
  type Point,
  queries,
  type Relation,
} from './explorer-model.ts';

// Map rows and constellation anchors in the same 884 unit drawing space.
const rows: [number, number, number, string][] = [
  [0, 30, 592, 'config cli'],
  [0, 66, 56, 'sdk contracts service'],
  [1, 174, 56, 'plugin plugin-frontend-core plugin-workers-core plugin-sagas-core'],
  [1, 217, 56, 'plugin-streams-core plugin-triggers-core plugin-auth-core plugin-ai-core'],
  [1, 260, 56, 'plugin-directory-core plugin-notifications-core'],
  [2, 357, 56, 'database-drizzle queue plugin-workers'],
  [2, 410, 56, 'plugin-sagas plugin-streams plugin-triggers database kv cron watchers'],
  [3, 512, 56, 'ai plugin-ai mcp'],
  [4, 585, 480, 'plugin-auth directory-ldap'],
  [4, 618, 56, 'plugin-notifications email'],
  [4, 672, 56, 'auth-workos auth-better-auth auth-kv-oauth sms push-fcm push-webpush'],
  [5, 772, 56, 'fresh fresh-runtime fresh-ui fresh-ui-themes charts'],
  [6, 878, 56, 'logger runtime-config devtools-core bench aspire telemetry'],
];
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
function layout(id: string) {
  const [x, y, dx, dy] = positions[id];
  const [band, top, start, line] = rows.find((r) => r[3].split(' ').includes(id))!;
  const ids = line.split(' ');
  const widths = ids.map((name) =>
    Math.max(
      62,
      (name !== 'plugin-ai' && name.startsWith('plugin-') && !name.endsWith('-core')
            ? name.length - 4
            : name.length) * 8.3 + 42,
    )
  );
  const gap = top === 66 ? 60 : top === 357 ? 166 : top === 618 ? 75 : 12;
  const scale = Math.min(
    1.23,
    (828 - start - gap * (ids.length - 1)) / widths.reduce((a, b) => a + b, 0),
  );
  const i = ids.indexOf(id);
  const width = Math.floor(widths[i] * scale);
  const left = start + widths.slice(0, i).reduce((a, b) => a + Math.floor(b * scale) + gap, 0);
  return {
    band,
    map: [left + width / 2, top] as Point,
    width,
    orbit: [x, y] as Point,
    label: dx === undefined ? undefined : [dx, dy] as Point,
  };
}
function arc(a: Module, b: Module, kind: Relation, verb: string): Arc {
  const [x, y] = a.orbit, [u, v] = b.orbit;
  const dx = Math.round((u - x) / 3), dy = Math.round((v - y) / 3);
  const curve = `M${x} ${y}C${x + dx + dy / 2} ${y + dy - dx / 2} ${u - dx + dy / 2} ${
    v - dy - dx / 2
  } ${u} ${v}`;
  const [l, t] = a.map, [r, s] = b.map;
  const lane = a.id === 'fresh' ? 30 : a.id === 'queue' ? 44 : l + r > 850 ? 852 : 30;
  // Stop arrowheads at the near side of the plate, including its left return.
  const end = (t === s ? l : lane) < r ? r - b.width / 2 - 10 : r + b.width / 2;
  const line = t === s ? `M${l} ${t}H${end}` : `M${l} ${t}H${lane}V${s}H${end}`;
  return { from: a.id, to: b.id, kind, verb, curve, line };
}
const unscoped = (name: string) => name.split('/')[1];
const preferred =
  'createServiceClient createInProcessTransport defineService defineCommand createRuntimeHost defineTask TaskRuntimeAdapter definePlugin defineAiTool AuthBackendPort DirectoryPort memberOfAny ChartProvider definePage'
    .split(' ');
const byCommand: Record<string, string[]> = {
  service: ['service', 'sdk', 'contracts'],
  plugin: ['plugin'],
  workers: ['plugin-workers', 'plugin-workers-core'],
  compile: ['fresh', 'fresh-runtime'],
  init: ['fresh', 'service'],
  db: ['database'],
  config: ['config', 'runtime-config'],
  deploy: ['fresh-runtime', 'aspire'],
  tokens: ['fresh-ui-themes'],
  ui: ['fresh-ui'],
  agent: ['mcp'],
  contracts: ['contracts'],
};
async function* sources(dir: string): AsyncGenerator<string> {
  for (const file of Deno.readDirSync(dir)) {
    if (/^(tests?|fixtures|examples|node_modules|dist|\.)/.test(file.name)) continue;
    const path = join(dir, file.name);
    if (file.isDirectory) yield* sources(path);
    else if (/\.tsx?$/.test(path) && !/_test\.tsx?$/.test(path)) yield path;
  }
}
async function imports(dir: string, id: string, used: Map<string, Set<string>>, names: string[]) {
  for await (const path of sources(dir)) {
    const source = await Deno.readTextFile(path);
    if (!source.includes('@netscript/')) continue;
    const tree = parse(source, {
      sourceType: 'module',
      plugins: [
        'typescript',
        'decorators-legacy',
        ...(path.endsWith('.tsx') ? ['jsx' as const] : []),
      ],
    });
    for (const entry of tree.program.body) {
      if (
        entry.type !== 'ImportDeclaration' && entry.type !== 'ExportNamedDeclaration' &&
        entry.type !== 'ExportAllDeclaration'
      ) continue;
      const spec = entry.source?.value;
      if (!spec?.startsWith('@netscript/')) continue;
      names.push(spec);
      if (entry.type !== 'ImportDeclaration') continue;
      for (const s of entry.specifiers) {
        if (s.type !== 'ImportSpecifier' || s.imported.type !== 'Identifier') continue;
        const key = spec + '#' + s.imported.name;
        if (!used.has(key)) used.set(key, new Set());
        used.get(key)!.add(id);
      }
    }
  }
}
function contributions(source: string, owner: string, href: string): Entity[] {
  const items: Entity[] = [];
  for (
    const match of source.matchAll(
      /^\s*\.with(Service|BackgroundProcessor|StreamTopics|RuntimeConfigTopics|Aspire|Frontend|Mcp\w*|SdkClients|Hooks|Doctor|Telemetry)\(([\s\S]*?)(?=\n\s*\.\w+\()/gm,
    )
  ) {
    const [, kind, body] = match;
    const names = Array.from(body.matchAll(/(?:name|export):\s*['"]?([.\w/-]+)/g), (m) => m[1]);
    for (const topic of body.matchAll(/defineStreamTopic(?:<[^>]+>)?\(\s*'([^']+)'/g)) {
      names.push(topic[1]);
    }
    const title = kind.replace(/([a-z])([A-Z])/g, '$1 $2') +
      (names.length ? ' / ' + names.join(', ') : '');
    items.push({
      kind: 'Contribution',
      title,
      owner,
      href: href + '#L' + source.slice(0, match.index).split('\n').length,
    });
  }
  return items;
}

export async function buildExplorer(
  root: string,
  site: Site,
  reference: Reference,
  sourceUrl: string,
  channel: string,
  manifest?: DocsSiteManifest,
): Promise<{ graph: Explorer; guidance: Corpus; entities: Entity[] }> {
  const address = (key: string) => resolveDocsUrl(site.baseUrl, key + '/');
  const base = address('');
  const modules: Module[] = [], entities: Entity[] = [], arcs: Arc[] = [];
  const used = new Map<string, Set<string>>();
  const pages = new Map(site.pages.map((p) => [p.key, p]));
  const records = [...reference.modules];
  const referenceOnly: string[] = [];
  for (const folder of ['packages', 'plugins']) {
    for (
      const f of [...Deno.readDirSync(join(root, folder))].sort((a, b) =>
        a.name.localeCompare(b.name)
      )
    ) {
      if (!f.isDirectory) continue;
      const dir = join(root, folder, f.name);
      const manifest = JSON.parse(await Deno.readTextFile(join(dir, 'deno.json')));
      const name: string = manifest.name, id = unscoped(name);

      if (id === 'prisma-adapter-mysql') {
        referenceOnly.push(name);
        continue;
      }
      if (!positions[id]) throw new Error('Place ' + name + ' on the System map');
      const plugin = folder === 'plugins';
      const href = sourceUrl + folder + '/' + f.name + '/';
      if (manifest.publish === false) {
        const files = Object.entries<string>(manifest.exports).map(([subpath, file]) => ({
          subpath,
          packageName: name,
          packageVersion: manifest.version,
          entrypoint: join(dir, file),
        }));
        records.push(...readModules(files, await documentPackage(root, files), root, () => ''));
      }
      const names = Object.keys(manifest.imports ?? {});
      await imports(dir, id, used, names);
      if (plugin) {
        entities.push(
          ...contributions(
            await Deno.readTextFile(join(dir, 'src/public/mod.ts')),
            id,
            href + 'src/public/mod.ts',
          ),
        );
      }
      modules.push({
        name,
        id,
        plugin,
        ...layout(id),
        href: pages.has('reference/' + id) ? address('reference/' + id) : href + 'mod.ts',
        imports: [
          ...new Set(
            names.filter((s) => s.startsWith('@netscript/')).map(unscoped).filter((key) =>
              key !== id && positions[key]
            ),
          ),
        ].sort(),
        highlights: [],
      });
    }
  }
  const lookup = Object.fromEntries(modules.map((m) => [m.id, m]));
  const add = (a: string, b: string, kind: Relation, verb: string) => {
    if (
      a === b || !lookup[a] || !lookup[b] ||
      arcs.some((e) => e.from === a && e.to === b && kind === e.kind)
    ) return;
    arcs.push(arc(lookup[a], lookup[b], kind, verb));
  };
  for (const m of modules) {
    for (const dep of m.imports) add(m.id, dep, 'Package imports', 'imports');
    if (m.plugin) {
      add(m.id, m.id + '-core', 'Plugin contributions', 'implements');
      for (const item of entities.filter((e) => e.owner === m.id)) {
        const target: Record<string, string> = {
          Service: 'service',
          Background: 'plugin-workers-core',
          Stream: 'plugin-streams-core',
          Runtime: 'runtime-config',
          Aspire: 'aspire',
          Frontend: 'plugin-frontend-core',
          Telemetry: 'telemetry',
          Sdk: 'sdk',
          Doctor: 'cli',
        };
        const host = target[item.title.split(' ')[0]] ?? 'plugin';
        if (lookup[host]) item.consumers = [host];
        add(m.id, host, 'Plugin contributions', 'contributes');
      }
    }
  }
  for (const p of paths) {
    for (const edge of p.edges) {
      const owner = (id: string) => p.nodes.find((n) => n.id === id)!.owner;
      add(owner(edge.from), owner(edge.to), 'Runtime calls', edge.verb);
    }
  }
  // Cross-package steps in the examples that sit outside the focused diagram.
  for (
    const [from, to, verb] of [
      ['fresh', 'sdk', 'uses'],
      ['sdk', 'contracts', 'uses'],
      ['queue', 'plugin-notifications', 'delivers'],
      ['plugin-notifications', 'email', 'sends'],
      ['email', 'telemetry', 'traces'],
      ['telemetry', 'aspire', 'reports'],
      ['plugin-ai', 'plugin-streams', 'publishes'],
      ['plugin-streams', 'plugin-sagas', 'resumes'],
      ['plugin-sagas', 'charts', 'projects'],
      ['charts', 'fresh-ui', 'renders'],
      ['fresh-ui', 'telemetry', 'traces'],
      ['plugin-workers', 'telemetry', 'traces'],
      ['plugin-auth', 'plugin-auth-core', 'uses'],
      ['plugin-directory-core', 'directory-ldap', 'adapts'],
    ]
  ) add(from, to, 'Runtime calls', verb);
  for (const record of records) {
    const owner = unscoped(record.package);
    if (!lookup[owner]) continue;
    const page = pages.get(record.key + '/exports') ?? pages.get(record.key);
    const href = page ? address(page.key) : sourceUrl + record.source.file;
    const subpath = record.specifier.slice(record.package.length);
    if (subpath.startsWith('/mcp') && lookup[owner].plugin) {
      entities.push({
        kind: 'Contribution',
        title: 'MCP / ' + subpath.slice(1),
        owner,
        href,
        consumers: ['mcp'],
      });
      add(owner, 'mcp', 'Plugin contributions', 'contributes');
    }
    if (subpath) entities.push({ kind: 'Subpath', title: record.specifier, owner, href });
    const ids = new Map(
      page?.blocks.flatMap((b) =>
        b.nodes.flatMap((n) =>
          n.type === 'heading' ? [[textOf(n.children), headingId(n)] as const] : []
        )
      ),
    );
    for (const n of record.names) {
      const consumers = [...(used.get(record.specifier + '#' + n.name) ?? [])].filter((id) =>
        id !== owner
      ).sort();
      const link = ids.get(n.name)
        ? href + '#' + ids.get(n.name)
        : sourceUrl + n.source.file + '#L' + n.source.line;
      const methods = n.forms.flatMap((f) =>
        f.members.filter((m) => m.name.endsWith('()')).map((m) =>
          n.name + '.' + m.name.slice(0, -2)
        )
      );
      for (const title of [n.name, ...new Set(methods)]) {
        entities.push({
          kind: 'Method / Symbol',
          title,
          owner,
          href: link,
          subpath: subpath ? '.' + subpath : 'root',
          ...(consumers.length && !title.includes('.') ? { consumers } : {}),
        });
      }
    }
  }
  for (const c of reference.commands) {
    const key = pages.has(c.key + '/generated') ? c.key + '/generated' : c.key;
    const group = c.command.split(' ')[1].split(':')[0];
    const targets = [
      ...(byCommand[group] ?? []),
      ...(group === 'plugin' ? modules.filter((m) => m.plugin).map((m) => m.id) : []),
    ];
    entities.push({
      kind: 'CLI command',
      title: c.command,
      href: address(key),
      owner: 'cli',
      consumers: targets,
    });
  }
  const corpus = new FilesystemDocsCorpus({ root: join(root, 'docs/site') });
  const documents = manifest ? compiledDocuments(manifest) : await corpus.snapshot();
  const guidanceIndex = manifest && new GuidanceIndex(documents);
  const articles = new Map(manifest?.pages.map((p) => [p.logicalUrl.slice(1, -1) || 'index', p]));
  const slice = new Set(site.manifest?.pages.map((p) => p.logicalUrl));
  const indexed = indexGuidanceDocuments(documents), links = resolveGuidanceLinks(indexed);
  const indices = new Map(indexed.map((s, i) => [s.id, i]));
  const sections = indexed.map((s) => {
    const { slug, section, heading, excerpt } = toGuidanceRecommendation(s, []);
    // MCP section names are search keys. Only link to IDs that appear in the rendered article.
    const page = articles.get(slug);
    const existing = page && !slice.has(page.logicalUrl) && pages.get(slug);
    const headings = existing
      ? existing.blocks.flatMap((b) =>
        b.nodes.flatMap((n) =>
          n.type === 'heading' && n.depth > 1
            ? [{ text: textOf(n.children), id: headingId(n) }]
            : []
        )
      )
      : page?.headings;
    const anchor = headings
      ? headings.find((h) => h.id === section || h.text === heading)?.id ?? ''
      : undefined;
    return { slug, section, heading, anchor, excerpt: excerpt.slice(0, 260) };
  });
  const examples: Corpus['examples'] = [];
  const find = createFindGuidanceFlow(
    guidanceIndex
      ? {
        findGuidance: (intent) => Promise.resolve(guidanceIndex.find(intent)),
      }
      : corpus,
  );
  for (const intent of queries) {
    const result = await find({ intent });
    if (!result.ok) throw new Error(result.error.message);
    examples.push(result.value as Corpus['examples'][number]);
  }
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify(documents.map((d) => [d.slug, d.content]))),
  );
  const revision = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join(
    '',
  );
  const guidance: Corpus = {
    revision,
    examples,
    sections,
    links: indexed.map((s) => (links.get(s.id) ?? []).map((l) => indices.get(l.target.id)!)),
    sizes: Object.fromEntries(documents.map((d) => [d.slug, d.content.length])),
    reading: [
      [
        'background-processing/workers',
        'background-processing/how-to/run-a-polyglot-task',
        'observability/telemetry#one-trace-across-processes',
      ],
      [
        'services-sdk/services',
        'services-sdk/how-to/call-services-in-process',
        'services-sdk/how-to/discover-services',
      ],
      ['ai/engine', 'ai/durable-chat', 'ai/a2ui'],
      ['identity-access/auth', 'identity-access/directory', 'identity-access/session-lifecycles'],
    ].map((group) =>
      group.map((slug) => {
        const i = sections.findIndex((s) => slug === s.slug || slug === s.slug + '#' + s.section);
        if (i < 0) throw new Error('Missing guidance section ' + slug);
        return i;
      })
    ),
  };
  const guide = (title: string, href: string, content: string, related: string[] = []) => {
    const ids = [
      ...new Set(
        Array.from(content.matchAll(/@netscript\/([\w-]+)/g), (m) => m[1]).filter((id) =>
          lookup[id]
        ),
      ),
    ];
    const owner = ids.shift() ??
      (href.includes('/design-system/') || href.endsWith('/create/') ? 'fresh-ui' : undefined) ??
      paths.find((p) => href.endsWith('/' + p.guide + '/'))?.primary ??
      (content.includes('netscript ') ? 'cli' : undefined);
    if (!owner) return;
    const words = new Set(content.match(/[A-Za-z]\w+/g));
    const symbols = entities.filter((e) =>
      e.kind === 'Method / Symbol' && words.has(e.title.split('.').at(-1)!) &&
      [owner, ...ids].includes(e.owner) && /[A-Z]/.test(e.title)
    ).map((e) => e.title);
    entities.push({
      kind: 'Guide',
      title,
      href,
      owner,
      consumers: ids,
      related: [
        ...new Set([
          ...related,
          ...symbols,
          ...reference.commands.filter((c) => content.includes(c.command)).map((c) => c.command),
        ]),
      ],
    });
    for (const id of ids) add(owner, id, 'Doc links', 'documents');
  };
  for (
    const p of site.pages.filter((p) =>
      p.file.startsWith('docs/content/') && p.key && p.key !== 'explore'
    )
  ) {
    guide(p.frontMatter.title, address(p.key), await Deno.readTextFile(join(root, p.file)));
  }
  const legacy = manifest ? site.baseUrl : new URL('../', site.baseUrl).href;
  for (const d of documents.filter((d) => !d.slug.startsWith('reference/'))) {
    const related = indexed.filter((s) => s.slug === d.slug).flatMap((s) =>
      (links.get(s.id) ?? []).map((l) => l.target.title)
    );
    guide(d.title, guideUrl(legacy, d.slug), d.content, related);
  }
  for (const m of modules) {
    const symbols = entities.filter((e) => e.owner === m.id && e.kind === 'Method / Symbol');
    const picks = preferred.flatMap((n) => symbols.filter((e) => e.title === n).slice(0, 1));
    m.highlights = [...picks, ...symbols.filter((e) => !picks.some((p) => p.title === e.title))]
      .slice(0, 4);
  }
  const shortcuts = entities.filter((e) =>
    (e.kind === 'Guide' && paths.some((p) => e.href.endsWith('/' + p.guide + '/'))) ||
    (e.kind === 'CLI command' &&
      [
        'netscript service add',
        'netscript plugin new',
        'netscript plugin doctor',
        'netscript compile',
      ].includes(e.title)) ||
    e.kind === 'Contribution'
  ).map((e) => ({ ...e, related: undefined }));
  // A scenario can branch (a worker takes input from a queue and emits a trace).
  // Select actual typed relationships once, leaving the browser only visibility and selection.
  const routes: Record<string, string[]> = {
    'service-placement': [
      'fresh-sdk',
      'sdk-contracts',
      'contracts-service',
      'service-plugin-workers',
      'plugin-workers-queue',
      'queue-plugin-notifications',
      'plugin-notifications-email',
      'email-telemetry',
      'telemetry-aspire',
    ],
    'polyglot-task': [
      'plugin-workers-core-plugin-workers',
      'queue-plugin-workers',
      'plugin-workers-telemetry',
      'telemetry-aspire',
    ],
    'durable-ai-chat': [
      'fresh-ai',
      'plugin-ai-ai',
      'plugin-ai-plugin-streams',
      'plugin-streams-plugin-sagas',
      'plugin-sagas-charts',
      'charts-fresh-ui',
      'fresh-ui-telemetry',
      'telemetry-aspire',
    ],
    'plugin-contributions': [
      'plugin-workers-plugin',
      'plugin-workers-core-plugin',
      'plugin-cli',
      'plugin-service',
      'plugin-workers-aspire',
    ],
    'auth-directory': [
      'auth-workos-plugin-auth',
      'plugin-auth-core-plugin-auth',
      'plugin-auth-plugin-directory-core',
      'plugin-directory-core-directory-ldap',
    ],
  };
  for (const path of paths) {
    for (const key of routes[path.id]) {
      const edge = arcs.find((a) =>
        a.from + '-' + a.to === key &&
        a.kind === (key === 'plugin-workers-aspire' ? 'Plugin contributions' : 'Runtime calls')
      );
      if (!edge) throw new Error('Missing relationship ' + key);
      (edge.scenarios ??= []).push(path.id);
    }
  }
  const graph: Explorer = {
    base,
    legacy,
    channel,
    modules,
    total: modules.length + referenceOnly.length,
    referenceOnly,
    arcs,
    paths,
    shortcuts,
  };
  for (const p of paths) {
    if (!documents.some((d) => d.slug === p.guide)) throw new Error('Missing guide for ' + p.title);
    for (const id of [...p.route, ...p.nodes.map((n) => n.owner)]) {
      if (!lookup[id]) throw new Error('Unknown module ' + id);
    }
  }
  return { graph, guidance, entities };
}

export function compactIndex(items: Entity[]): import('./explorer-model.ts').SearchIndex {
  const entities = items.filter((e) => e.kind !== 'Method / Symbol');
  const groups = Object.groupBy(
    items.filter((e) => e.kind === 'Method / Symbol'),
    (e) => e.owner + ' ' + e.subpath + ' ' + e.href.split('#')[0],
  );
  return {
    entities,
    entries: Object.values(groups).map((group) => {
      const { owner, subpath, href } = group![0];
      const prefix = href.split('#')[0];
      return [
        owner,
        subpath!,
        prefix,
        group!.map((e) =>
          e.consumers
            ? [e.title, e.href.slice(prefix.length), e.consumers]
            : [e.title, e.href.slice(prefix.length)]
        ),
      ];
    }),
  };
}

/** Feed Explorer exactly the Lume twins, including generated references and Vento templates. */
function compiledDocuments(manifest: DocsSiteManifest) {
  const sources = manifest.pages.flatMap((p) =>
    p.markdownTwin
      ? [{
        slug: p.markdownTwin.outputRelativePath,
        source: p.markdownTwin.content,
      }]
      : []
  );
  const { documents, rejected } = processDocsSources(sources);
  if (rejected.size || documents.size !== sources.length) {
    throw new Error('Incomplete Explorer corpus');
  }
  return [...documents.values()];
}
