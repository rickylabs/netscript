/** Reads the hub from the sources of the documentation, so its tests do not wait for a build. */
import { join, relative } from '@std/path';
import { parse } from 'yaml';
import type { DocsSiteManifest, ManifestPage } from '../../../tools/docs-site/manifest/contract.ts';
import { freshUiRegistryManifest } from '../../../packages/fresh-ui/registry.manifest.ts';
import type { Hit } from '../client/rank.ts';
import { buildExplorer } from '../content/explorer-graph.ts';
import type { Reference } from '../reference/types.ts';
import { manifestEntries } from '../tasks/search.ts';

const SOURCES = join(import.meta.dirname!, '../../../docs/site');
const BASE_URL = 'https://example.com/netscript/next/';

/** Pages that a program writes. The hub names them by the titles that they have there. */
const GENERATED: Readonly<Record<string, string>> = {
  '/comparisons/benchmarks/': 'PostgreSQL 18 throughput comparison',
  '/create/': 'Theme builder',
  '/design-system/': 'Design system',
  '/design-system/components/': 'Components',
  '/reference/cli/commands/': 'CLI command reference',
};

/** The identifier that the documentation gives to a heading. */
const slug = (text: string) =>
  text.trim().toLowerCase().replace(/[^\w\s-]/g, '').replace(/\s+/g, '-');

const page = (logicalUrl: string, title: string, values: Partial<ManifestPage> = {}) => ({
  logicalUrl,
  title,
  navTitle: title,
  description: '',
  lane: 'concepts',
  indexingPolicy: 'index',
  articleHtml: `<h1>${title}</h1>`,
  headings: [],
  breadcrumbs: [],
  markdownTwin: { content: `# ${title}\n\nA page.` },
  ...values,
} as unknown as ManifestPage);

function readPage(file: string): ManifestPage | undefined {
  const source = Deno.readTextFileSync(join(SOURCES, file));
  const [, head = '', text = ''] = source.match(/^---\n(.*?)\n---\n(.*)$/s) ?? [];
  const data = parse(head) ?? {};
  if (!data.title || data.redirect || data.internal) return undefined;
  const path = '/' + file.replace(/(?:index)?\.(?:md|vto)$/, '').replace(/([^/])$/, '$1/');
  const prose = text.replace(/^```.*?^```/gms, '');
  const headings = Array.from(prose.matchAll(/^(#{1,4}) (.+)$/gm), ([, marks, words]) => {
    const plain = words.replace(/`/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
    return { level: marks.length, id: slug(plain), text: plain };
  });
  const links = Array.from(text.matchAll(/(?:\]\(|href[=:]\s*["'])(\/[^)"'\s]+)/g), ([, to]) => to);
  return page(path, data.title, {
    navTitle: data.nav_title ?? data.title,
    description: data.description ?? '',
    articleHtml: `<h1>${headings.find(({ level }) => level === 1)?.text ?? data.title}</h1>` +
      links.map((to) => `<a href="${to}"></a>`).join(''),
    headings,
    markdownTwin: { content: text } as ManifestPage['markdownTwin'],
  });
}

function* filesOf(folder: string): Generator<string> {
  for (const { name, isDirectory } of Deno.readDirSync(folder)) {
    if (/^[_.]/.test(name)) continue;
    const path = join(folder, name);
    if (isDirectory) yield* filesOf(path);
    else if (/\.(?:md|vto)$/.test(name)) yield relative(SOURCES, path).replaceAll('\\', '/');
  }
}

function readManifest(): DocsSiteManifest {
  const pages = new Map<string, ManifestPage>();
  for (const file of filesOf(SOURCES)) {
    const found = readPage(file);
    if (found) pages.set(found.logicalUrl, found);
  }
  for (const [path, title] of Object.entries(GENERATED)) pages.set(path, page(path, title));
  for (const { name } of freshUiRegistryManifest.items) {
    const path = `/design-system/components/${name}/`;
    const title = name.replace(/(?:^|-)(\w)/g, (_, letter: string) => letter.toUpperCase());
    pages.set(path, page(path, title));
  }
  return {
    baseUrl: BASE_URL,
    // The compiler writes the pages in the order of their addresses.
    pages: [...pages.keys()].sort().map((path) => pages.get(path)!),
    navigation: { navLanes: [{ id: 'concepts', label: 'Concepts' }] },
  } as unknown as DocsSiteManifest;
}

export interface HubSources {
  readonly manifest: DocsSiteManifest;
  /** Pages, headings and one symbol. */
  readonly index: Hit[];
  readonly hub: typeof import('../content/hub.ts');
}

/** The hub as the build writes it. A page that is missing or named twice is an error here too. */
export async function readHub(): Promise<HubSources> {
  const manifest = readManifest();
  const file = await Deno.makeTempFile({ suffix: '.json' });
  const before = Deno.env.get('DOCS_SITE_FILE');
  try {
    const graph = buildExplorer(manifest);
    await Deno.writeTextFile(file, JSON.stringify({ ...manifest, graph }));
    Deno.env.set('DOCS_SITE_FILE', file);
    const hub = await import('../content/hub.ts');
    // One symbol stands for all of them. The build checks the searches again with the real ones.
    const names = [{ name: 'definePage', kind: 'function', description: 'Defines a page.' }];
    const modules = [{
      package: '@netscript/fresh',
      specifier: '@netscript/fresh/builders',
      names,
    }];
    const reference = { modules, commands: [] } as unknown as Reference;
    return { manifest, hub, index: manifestEntries(manifest, reference) };
  } finally {
    if (before === undefined) Deno.env.delete('DOCS_SITE_FILE');
    else Deno.env.set('DOCS_SITE_FILE', before);
    await Deno.remove(file);
  }
}
