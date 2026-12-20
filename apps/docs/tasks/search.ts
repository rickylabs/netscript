import { close, createIndex } from 'pagefind';
import { join } from '@std/path';
import { pageAddress } from '../content/links.ts';
import { headingId, textOf } from '../content/page.ts';
import type { Site } from '../content/site.ts';
import type { Hit } from '../client/rank.ts';
import { checkStudy } from './search-study.ts';

export function entries(site: Site): Hit[] {
  const hits: Hit[] = [];
  for (const page of site.pages) {
    const { title, type, commands, symbols, touches, task, when } = page.frontMatter;
    const scope =
      ({ reference: 'Reference', command: 'CLI', concept: 'Concepts' } as Record<string, string>)[
        type
      ] ?? 'Guides';
    const base = pageAddress(site.baseUrl, page.key);
    let url = base;
    const add = (kind: Hit['kind'], name: string, summary = task, keywords?: string) => {
      hits.push({
        kind,
        name,
        summary,
        url,
        page: title,
        scope,
        keywords,
      });
    };
    add('Title', title, task, task + ' ' + when);
    for (const command of commands) add('Command', command);
    const file = (path: string) => {
      add('File', path);
      if (path.includes('/')) add('File', path.split('/').at(-1)!);
    };
    for (const { path } of touches ?? []) file(path);
    const headings = new Map<string, string>();
    for (const { nodes, part } of page.blocks) {
      for (const node of nodes) {
        if (node.type === 'heading' && node.depth > 1) {
          const name = textOf(node.children);
          url = base + '#' + headingId(node);
          headings.set(name, url);
          add('Heading', name);
        }
        if (node.type === 'code') {
          const block = node.data?.block;
          if (block?.type === 'cases') {
            for (const item of block.cases) {
              if (item.error) add('Error', item.error.message, item.error.cause);
            }
          }
          const path = node.data?.notes?.file?.split(' (')[0];
          if (path && /\.\w+$/.test(path)) file(path);
          if (node.lang === 'sh' || node.lang === 'bash') {
            for (const line of node.value.split('\n')) {
              if (/^(netscript|deno) /.test(line)) add('Command', line);
            }
          }
        }
      }
      if (part && 'recovery' in part) {
        add('Error', textOf(part.recovery.message), textOf(part.recovery.fix));
      }
    }
    if (type === 'reference') {
      for (const symbol of symbols) {
        const name = symbol.split('#')[1];
        url = headings.get(name) ?? base;
        add('Symbol', name);
        add('Symbol', symbol);
      }
    }
  }
  hits.sort((a, b) =>
    Number(b.scope === 'CLI' || b.scope === 'Reference') -
    Number(a.scope === 'CLI' || a.scope === 'Reference')
  );
  return hits.map((hit) => hit.kind === 'Error' ? { ...hit, scope: 'Errors' } : hit);
}

// During migration, link to the current docs for exports and topics missing from the preview.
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
function splitTableRow(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\\' && line[i + 1] === '|') {
      current += '|';
      i++;
    } else if (line[i] === '|') {
      cells.push(current.trim());
      current = '';
    } else {
      current += line[i];
    }
  }
  cells.push(current.trim());
  // Trim outer empty cells from leading and trailing pipes.
  if (cells[0] === '') cells.shift();
  if (cells.at(-1) === '') cells.pop();
  return cells;
}

function cleanMarkdownSummary(raw: string): string {
  return raw
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^[\s—–-]+(?=\S)/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220);
}

function deduplicate(hits: readonly Hit[]): Hit[] {
  const byKey = new Map<string, Hit>();
  for (const hit of hits) {
    const key = `${hit.kind}\0${hit.name}\0${hit.url}`;
    const existing = byKey.get(key);
    if (!existing || (!existing.summary && hit.summary)) {
      byKey.set(key, hit);
    }
  }
  return [...byKey.values()];
}

function stripQuotes(text: string): string {
  return text.trim().replace(/^['"]|['"]$/g, '');
}

async function currentPages(site: Site): Promise<Hit[]> {
  const hits: Hit[] = [];
  const root = new URL('../../../docs/site/', import.meta.url);
  const current = new URL(site.currentSiteUrl);
  if (current.pathname.endsWith('/preview/')) current.pathname = current.pathname.slice(0, -8);
  const address = (key: string) => new URL(key + '/', current).href;
  for (const [key, keywords] of Object.entries(topics)) {
    const source = await Deno.readTextFile(
      new URL(key + (key === 'quickstart' ? '.vto' : '.md'), root),
    );
    const page = stripQuotes(/^title: (.+)$/m.exec(source)![1]);
    const url = address(key);
    const summary = cleanMarkdownSummary(
      stripQuotes(/^description: (.+)$/m.exec(source)?.[1] ?? 'Open the current documentation.'),
    );
    hits.push({
      kind: 'Title',
      name: page,
      page,
      url,
      summary,
      keywords,
      scope: key === 'cli-reference' ? 'CLI' : 'Guides',
      current: true,
    });
    if (source.includes('A task was canceled')) {
      hits.push({
        kind: 'Error',
        name: 'A task was canceled',
        page,
        url,
        summary: 'Run the start command again.',
        scope: 'Errors',
        current: true,
      });
    }
  }
  const dirs = await Array.fromAsync(Deno.readDir(new URL('reference/', root)));
  for (const { name, isDirectory } of dirs.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!isDirectory) continue;
    const key = 'reference/' + name;
    const source = await Deno.readTextFile(new URL(key + '/index.md', root));
    const page = stripQuotes(/^title: (.+)$/m.exec(source)?.[1] ?? name);
    for (const line of source.split('\n')) {
      if (!line.startsWith('|')) continue;
      const cells = splitTableRow(line);
      if (cells.length < 3) continue;
      const symbol = /^`(\w+)`$/.exec(cells[0])?.[1];
      if (!symbol) continue;
      if (!/^(?:function|interface|type|type alias|class|const|enum)$/.test(cells[1])) continue;
      const descriptionCell = cells.at(-1) ?? '';
      const summary = cleanMarkdownSummary(
        descriptionCell === '—' ? (cells[2] === '—' ? '' : cells[2]) : descriptionCell,
      );
      hits.push({
        kind: 'Symbol',
        name: symbol,
        page,
        url: address(key),
        summary,
        scope: 'Reference',
        current: true,
      });
    }
  }
  return hits;
}

async function hasLegacySite(root: URL): Promise<boolean> {
  try {
    return (await Deno.stat(root)).isDirectory;
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return false;
    throw error;
  }
}

export async function buildSearch(site: Site, dist: string): Promise<void> {
  const isPreview = site.preview || new URL(site.baseUrl).pathname.endsWith('/preview/');
  const legacyRoot = new URL('../../../docs/site/', import.meta.url);
  const fallback = isPreview && await hasLegacySite(legacyRoot) ? await currentPages(site) : [];
  const index = deduplicate([...entries(site), ...fallback]);
  checkStudy(index);
  await Deno.writeTextFile(join(dist, 'search.json'), JSON.stringify(index));
  try {
    const { index: fullText, errors } = await createIndex();
    if (!fullText) throw new Error(errors.join('\n'));
    const pages = await fullText.addDirectory({ path: dist });
    if (pages.errors.length || !pages.page_count) {
      throw new Error('Pagefind could not index ' + dist + ' ' + pages.errors.join('\n'));
    }
    const output = await fullText.writeFiles({ outputPath: join(dist, 'pagefind') });
    if (output.errors.length) throw new Error(output.errors.join('\n'));
  } finally {
    await close();
  }
}
