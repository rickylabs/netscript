import { join } from 'node:path';
import { APP_ROUTES } from '../app-routes.ts';
import { articleDiff, type Pages } from './articles.ts';
import { filesUnder, LANDING, NEXT, PROVENANCE, route } from './files.ts';
import { crawl, logical, normalizeAgent } from './links.ts';
import { pagefindIndex, shard } from './pagefind.ts';

const additions = new Set([
  'explore/index.html',
  'benchmarks/index.html',
  'benchmarks/edition-1.json',
  'docs/index.html',
  'docs/index.md',
  'preview/index.html',
  'docs-favicon.svg',
  PROVENANCE,
  'search.json',
  'THIRD_PARTY_NOTICES.txt',
]);
const runtime =
  /^(?:assets\/[^/]+-[\w-]{8}\.js|docs-ui\/[^/]+\.css|fonts\/[^/]+\.(?:woff2|txt)|landing\/[^/]+\.(?:webp|png)|landing-files\/[^/]+\.(?:json|html|js|css)|themes\/[^/]+\.webp)$/;
const agent = (file: string) =>
  file.endsWith('.md') || ['llms.txt', 'llms-full.txt'].includes(file);

export function inventory(before: string[], after: string[]): string[] {
  const baseline = new Set(before), preview = new Set(after);
  const errors: string[] = [];
  for (const f of baseline) {
    if (!preview.has(f) && !shard.test(f)) errors.push('Missing ' + route(f));
  }
  for (const f of preview) {
    if (!baseline.has(f) && !shard.test(f) && !runtime.test(f) && !additions.has(f)) {
      errors.push('Unexpected addition ' + route(f));
    }
  }
  return errors;
}

export async function readPages(root: string): Promise<Pages> {
  const out = await Deno.makeTempFile();
  try {
    const command = new Deno.Command(Deno.execPath(), {
      args: [
        'run',
        '--frozen',
        '--allow-read',
        '--allow-write=' + out,
        '--config',
        'docs/site/deno.json',
        'docs/site/_plugins/parity-html.ts',
        root,
        out,
      ],
      stderr: 'inherit',
    });
    if (!(await command.output()).success) throw new Error('Cannot parse ' + root);
    return JSON.parse(await Deno.readTextFile(out));
  } finally {
    await Deno.remove(out);
  }
}

async function inspect(
  root: string,
  mount: string,
  errors: string[],
  elsewhere: readonly string[] = [],
) {
  const files = await filesUnder(root);
  const pages = await readPages(root);
  const links = crawl(pages, files, mount, errors, pages, elsewhere);
  const search = await pagefindIndex(root, files);
  for (const path of search.keys()) {
    if (!pages[path]) errors.push(mount + ' Pagefind destination ' + path + ' absent');
  }
  const routes = Object.keys(pages);
  const articles = routes.filter((r) => pages[r].article);
  const redirects = routes.filter((r) => pages[r].redirect);
  const components = routes.filter((r) => /^\/design-system\/components\/[^/]+\/$/.test(r));
  const blocks: string[] = [];
  const registry = JSON.parse(await Deno.readTextFile(join(root, 'r/registry.json')));
  for (const { name, type } of registry.items) {
    if (type !== 'registry:component' && type !== 'registry:block') continue;
    const path = '/design-system/components/' + name + '/';
    if (type === 'registry:block') blocks.push(path);
    if (
      !components.includes(path) || !pages[path]?.article?.some(([tag]) => tag === 'code') ||
      !files.includes(path.slice(1) + 'index.md')
    ) errors.push(mount + ' incomplete registry example ' + path);
  }
  const examples = articles.reduce(
    (n, r) => n + pages[r].article!.filter((t) => t[0] === 'code').length,
    0,
  );
  const agents = files.filter(agent);
  for (const f of ['index.html', 'llms.txt', 'llms-full.txt', 'index.md']) {
    if (!files.includes(f)) errors.push(mount + ' missing ' + f);
  }
  if (!components.length || !examples || !redirects.length) {
    errors.push(mount + ' incomplete build');
  }
  const report = {
    files,
    routes,
    articles,
    redirects,
    components,
    blocks,
    examples,
    agents,
    links,
    search: [...search.keys()].sort(),
    shards: files.filter((f) => shard.test(f)),
  };
  return { report, pages };
}

export interface SiteInventory {
  files: string[];
  routes: string[];
  articles: string[];
  redirects: string[];
  components: string[];
  blocks: string[];
  examples: number;
  agents: string[];
  links: ReturnType<typeof crawl>;
  search: string[];
  shards: string[];
}
export interface Comparison {
  baseline: SiteInventory;
  preview: SiteInventory;
  additions: string[];
  differences: string[];
  exclusions: string[];
}

export async function compare(
  baseline: string,
  fresh: string,
  baselineMount: string = NEXT,
  freshMount: string = NEXT,
): Promise<Comparison> {
  const differences: string[] = [];
  const a = await inspect(baseline, baselineMount, differences, APP_ROUTES);
  const b = await inspect(fresh, freshMount, differences);
  differences.push(...inventory(a.report.files, b.report.files));
  for (const path of a.report.search) {
    if (path !== LANDING && !b.report.search.includes(path)) {
      differences.push('Missing Pagefind destination ' + path);
    }
  }
  for (const [path, page] of Object.entries(a.pages)) {
    const target = b.pages[path];
    if (!target) continue;
    if (page.redirect || target.redirect) {
      if (
        !page.redirect || !target.redirect ||
        logical(page.redirect, baselineMount, path) !== logical(target.redirect, freshMount, path)
      ) {
        differences.push(path + ' redirect ' + page.redirect + ' vs ' + target.redirect);
      }
    } else if (path.startsWith('/assets/')) {
      const file = path.slice(1) + 'index.html';
      const source = await Deno.readTextFile(join(baseline, file));
      const frame = await Deno.readTextFile(join(fresh, file));
      const expectedFrame = baselineMount === freshMount
        ? source
        : source.replaceAll(baselineMount, freshMount);
      if (expectedFrame !== frame) {
        differences.push(path + ' changed example frame');
      }
    } else if (path !== LANDING) {
      if (!page.article?.length || !target.article?.length) {
        differences.push(path + ' missing article');
      } else {
        const diff = articleDiff(path, page.article, target.article);
        if (diff) differences.push(diff);
      }
    }
  }
  for (const f of a.report.files) {
    if (
      !b.report.files.includes(f) || f.endsWith('.html') || shard.test(f) ||
      f === 'pagefind/pagefind-entry.json'
    ) continue;
    if (agent(f)) {
      const left = normalizeAgent(await Deno.readTextFile(join(baseline, f)), baselineMount, f);
      const right = normalizeAgent(await Deno.readTextFile(join(fresh, f)), freshMount, f);
      if (left !== right) {
        const lines = right.split('\n');
        const i = left.split('\n').findIndex((l, i) => l !== lines[i]);
        differences.push(f + ' changed agent content line ' + (i + 1));
      }
    } else {
      const left = await Deno.readFile(join(baseline, f)),
        right = await Deno.readFile(join(fresh, f));
      if (left.length !== right.length || left.some((v, i) => right[i] !== v)) {
        differences.push(f + ' changed asset');
      }
    }
  }
  return {
    baseline: a.report,
    preview: b.report,
    additions: b.report.files.filter((f) => !a.report.files.includes(f)),
    differences,
    exclusions: [
      'Copy controls, heading permalinks, scripts, styles, syntax spans and layout wrappers in article text',
      'Pagefind entry and content-addressed shards checked against each build’s metadata and destinations instead of byte equality',
    ],
  };
}
