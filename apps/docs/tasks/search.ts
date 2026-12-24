import { resolveDocsUrl } from '../../../tools/docs-site/url-resolver.ts';
import type { DocsSiteManifest } from '../../../tools/docs-site/manifest/contract.ts';
import { close, createIndex } from 'pagefind';
import { join } from '@std/path';
import type { Reference } from '../reference/types.ts';
import type { Hit } from '../client/rank.ts';
import { HUB_INTRO, HUB_TITLE } from '../content/hub-model.ts';
import { DESCRIPTION } from '../landing/page.ts';
import { checkHub, checkStudy } from './search-study.ts';

// Vocabulary readers use for tasks whose title uses different words.
const topics: Record<string, string> = {
  'quickstart': 'install Deno Docker Aspire command not found starter project',
  'background-processing/workers': 'worker job runs twice retry idempotency delivery guarantees',
  'background-processing/how-to/tune-worker-runtime': 'backoff retry dead letters',
  'services-sdk/how-to/add-a-service': 'add service',
  'services-sdk/sdk': 'call service page typed client',
  'orchestration-runtime/cli-scaffold': 'edit generated files ownership scaffold',
  'orchestration-runtime/runtime-config': 'configuration appsettings.json environment',
  'orchestration-runtime/how-to/deploy': 'deploy workspace',
  'ai/engine': 'AI tool approval defineTool agent',
  'comparisons/backend': 'Encore',
  'comparisons/frontend': 'Next.js',
  'identity-access/auth': 'authentication sign in',
  'durable-workflows/triggers': 'webhook triggers',
  'data-persistence/kv-queues-cron': 'cron queues KV',
  'cli-reference': 'netscript deploy uninstall',
};

const LONGEST_SENTENCE = 130;

/** The first sentence of a paragraph, as plain text and no longer than a result shows. */
function openingOf(paragraph: string): string {
  const text = paragraph.replace(/<[^>]+>/g, '')
    .replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&')
    .replace(/\s+/g, ' ').trim();
  const sentence = text.match(/^.*?[.?!](?=\s|$)/)?.[0] ?? text;
  return sentence.length > LONGEST_SENTENCE
    ? sentence.slice(0, LONGEST_SENTENCE).replace(/\W*\s\S*$/, '') + ' …'
    : sentence;
}

/** The sentence that opens each section of an article, by the id of its heading. */
function openings(html: string): Map<string, string> {
  const sections = html.matchAll(
    /<h[2-6][^>]* id="([^"]+)"[^>]*>(?:(?!<\/h\d>).)*<\/h\d>\s*<p>(.*?)<\/p>/gs,
  );
  return new Map(Array.from(sections, ([, id, paragraph]) => [id, openingOf(paragraph)]));
}

export function manifestEntries(manifest: DocsSiteManifest, reference: Reference): Hit[] {
  const hits: Hit[] = [];
  const url = (path: string) => resolveDocsUrl(manifest.baseUrl, path);
  const lanes = new Map(manifest.navigation.navLanes.map((l) => [l.id, l.label]));
  // A page without a description of its own has the one of the site.
  const general = manifest.pages.find((page) => page.logicalUrl === '/')?.description;
  for (const page of manifest.pages) {
    // The landing page has replaced the article at `/`.
    if (page.indexingPolicy !== 'index' || page.logicalUrl === '/') continue;
    const key = page.logicalUrl.slice(1, -1);
    const common = {
      page: page.title,
      summary: page.description && page.description !== general
        ? page.description
        : openingOf(page.articleHtml.match(/<p[^>]*>(.*?)<\/p>/s)?.[1] ?? page.title),
      scope: lanes.get(page.lane)!,
      url: url(page.logicalUrl),
    };
    const text = page.markdownTwin!.content;
    // The steps between the area and the page.
    const steps = page.breadcrumbs.slice(1, -1).map((step) => step.label)
      .filter((label) => label !== common.scope);
    hits.push({
      ...common,
      kind: 'Title',
      name: page.title,
      keywords: topics[key],
      place: steps.join(' / ') || undefined,
    });
    if (text.includes('A task was canceled')) {
      hits.push({ ...common, kind: 'Error', name: 'A task was canceled' });
    }
    const opening = openings(page.articleHtml);
    for (const heading of page.headings) {
      if (heading.id && heading.level > 1) {
        hits.push({
          ...common,
          kind: 'Heading',
          summary: opening.get(heading.id) ?? page.title,
          name: heading.text,
          level: heading.level,
          url: url(page.logicalUrl + '#' + heading.id),
        });
      }
    }
    // A package can document several import paths on one page. Offer only names in its twin.
    if (/^reference\/[^/]+$/.test(key)) {
      const words = new Set(text.match(/[\w$]+/g));
      const names = new Set<string>();
      for (const mod of reference.modules) {
        if ('reference/' + mod.package.split('/')[1] !== key) continue;
        for (const symbol of mod.names) {
          if (names.has(symbol.name) || !words.has(symbol.name)) continue;
          names.add(symbol.name);
          const section = page.headings.find((h) => h.id && h.text.includes(symbol.name));
          hits.push({
            ...common,
            kind: 'Symbol',
            name: symbol.name,
            summary: symbol.description.slice(0, 180) || mod.specifier,
            url: section ? url(page.logicalUrl + '#' + section.id) : common.url,
            place: symbol.kind,
          });
        }
      }
    }
    if (key === 'reference/cli/commands') {
      for (const cmd of reference.commands) {
        if (text.includes(cmd.command)) {
          hits.push({ ...common, kind: 'Command', name: cmd.command, summary: cmd.description });
        }
      }
    }
  }
  for (
    const [path, title, summary = title] of [
      ['/', 'NetScript', DESCRIPTION],
      ['/docs/', HUB_TITLE, HUB_INTRO],
      ['/explore/', 'System Explorer'],
      ['/benchmarks/', 'NetScript benchmarks'],
    ]
  ) {
    hits.push({
      kind: 'Title',
      name: title,
      page: title,
      scope: lanes.get('concepts')!,
      url: url(path),
      summary,
    });
  }
  return hits;
}

export async function buildSearch(
  manifest: DocsSiteManifest,
  dist: string,
  reference: Reference,
): Promise<void> {
  const index = manifestEntries(manifest, reference);
  checkStudy(index);
  checkHub(index);
  await Deno.writeTextFile(join(dist, 'search.json'), JSON.stringify(index));
  try {
    const { index: fullText, errors } = await createIndex();
    if (!fullText) throw new Error(errors.join('\n'));
    const paths = new Set(index.filter((hit) => hit.kind === 'Title').map((hit) => hit.url));
    for (const path of paths) {
      const logical = path.slice(new URL(manifest.baseUrl).pathname.length);
      const content = await Deno.readTextFile(join(dist, logical, 'index.html'));
      const result = await fullText.addHTMLFile({ url: '/' + logical, content });
      if (result.errors.length) throw new Error(path + ' ' + result.errors.join('\n'));
    }
    console.log('Pagefind indexed', paths.size, 'pages.', index.length, 'ranked entries.');
    const output = await fullText.writeFiles({ outputPath: join(dist, 'pagefind') });
    if (output.errors.length) throw new Error(output.errors.join('\n'));
  } finally {
    await close();
  }
}
