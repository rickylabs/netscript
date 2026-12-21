/** Writes the Markdown copies, `llms.txt` and the page list beside the HTML of a build. */
import { dirname, join } from '@std/path';
import { writeLlmsIndex, writePageList } from '../content/agent-files.ts';
import { compareCopy } from '../content/compare-copies.ts';
import { writeCopy } from '../content/copies.ts';
import { GENERATED_KEYS, pageAddress } from '../content/links.ts';
import type { Page } from '../content/page.ts';
import { Problems } from '../content/problems.ts';
import type { Site } from '../content/site.ts';
import { checkUses } from '../reference/check-uses.ts';
import { referencePages } from '../reference/pages.ts';
import { readReference, type ReferenceResult } from '../reference/read-reference.ts';
import { reportPackages } from '../reference/report.ts';
import type { Reference } from '../reference/types.ts';
import { APP_ROOT } from './app.ts';
import { REPO_ROOT, sourceAddress } from './options.ts';

/** Records of the packages and the CLI, kept between builds. */
const CACHE_DIR = join(APP_ROOT, '.generated', 'reference');

export function readRecords(): Promise<ReferenceResult> {
  return readReference(REPO_ROOT, CACHE_DIR);
}

/** Stop when the front matter of a page names a symbol or a command that does not exist. */
export function assertUses(pages: readonly Page[], reference: Reference): void {
  const problems = new Problems();
  checkUses(
    pages,
    reference,
    ({ file }, text) => {
      const lines = Deno.readTextFileSync(join(REPO_ROOT, file)).split('\n');
      return lines.findIndex((line) => line.includes(text)) + 1 || 1;
    },
    problems,
  );
  problems.stopIfAny();
}

/** The generated pages; records sharing a written address move to `/exports` or `/generated` so no export is hidden. */
export function generatedPages(
  site: Site,
  reference: ReferenceResult,
  reserved: readonly string[] = [],
): readonly Page[] {
  const written = new Set([...site.pages.map(({ key }) => key), ...reserved]);
  return referencePages(reference, {
    baseUrl: site.baseUrl,
    sourceUrl: sourceAddress(site.version),
    pages: site.pages,
    separateWritten: true,
  }).map((page): Page => {
    if (!written.has(page.key)) return page;
    const isCommand = page.frontMatter.type === 'command';
    const suffix = isCommand ? 'generated' : 'exports';
    const label = isCommand ? ' (generated)' : ' (all exports)';
    return {
      ...page,
      key: `${page.key}/${suffix}`,
      frontMatter: {
        ...page.frontMatter,
        title: `${page.frontMatter.title}${label}`,
      },
    };
  });
}

/** Write the files into `directory`, which already has the HTML. Returns a summary for the log. */
export async function writeAgentFiles(
  site: Site,
  directory: string,
  reference: ReferenceResult,
  generated: readonly Page[],
): Promise<string> {
  const started = performance.now();
  const copies = new Map<string, string>();
  const write = async (file: string, text: string) => {
    const path = join(directory, file);
    await Deno.mkdir(dirname(path), { recursive: true });
    await Deno.writeTextFile(path, text);
  };
  for (const page of site.pages) {
    const copy = writeCopy(page, site.baseUrl);
    copies.set(page.key, copy);
    await write(join(page.key, 'index.md'), copy);
  }
  const differences: string[] = [];
  for (const { key } of site.pages) {
    const html = await Deno.readTextFile(join(directory, key, 'index.html'));
    const address = new URL(pageAddress(site.baseUrl, key), site.baseUrl).href;
    differences.push(...compareCopy(html, copies.get(key)!, address));
  }
  const records = new Set(generated.map(({ key }) => key));
  const generatedPages = site.pages.filter(({ key }) =>
    records.has(key) || GENERATED_KEYS.has(key)
  );
  const missingDestinations = await checkGeneratedLinks(
    generatedPages,
    copies,
    site.baseUrl,
    directory,
  );
  differences.push(...missingDestinations);
  if (differences.length) {
    throw new Error(
      `The HTML and the Markdown copy differ or a generated link has no destination. Correct ` +
        `apps/docs/content/copies.ts, apps/docs/reference/pages.ts, or the component, and build ` +
        `again.\n${differences.join('\n')}`,
    );
  }
  const index = writeLlmsIndex({
    baseUrl: site.baseUrl,
    currentSiteUrl: site.preview ? site.currentSiteUrl : undefined,
    version: site.version,
    pages: site.pages.filter(({ key }) => !records.has(key)),
    reference: generated,
  });
  await write('llms.txt', index);
  await write('pages.json', writePageList(copies));
  const reports = reportPackages(reference.modules);
  const missing = reports.reduce((sum, report) => sum + report.withoutDescription.length, 0);
  const size = (new TextEncoder().encode(index).length / 1000).toFixed(1);
  return `  Agent files: ${copies.size} Markdown copies and ${size} KB of llms.txt in ` +
    `${((performance.now() - started) / 1000).toFixed(1)} s\n` +
    `  Reference: ${reference.modules.length} modules and ${reference.commands.length} commands, ` +
    `${missing} names without a description, ${reference.refreshed} packages read again`;
}

const MARKDOWN_LINK = /(?<!!)\[[^\]]+\]\(([^)\s]+)\)/g;

/** Verify every internal site link inside generated Markdown copies resolves to a written file. */
async function checkGeneratedLinks(
  generated: readonly Page[],
  copies: ReadonlyMap<string, string>,
  baseUrl: string,
  directory: string,
): Promise<string[]> {
  const base = new URL(baseUrl);
  const errors: string[] = [];
  const checked = new Map<string, boolean>();
  const exists = async (file: string): Promise<boolean> => {
    const known = checked.get(file);
    if (known !== undefined) return known;
    try {
      const stat = await Deno.stat(file);
      checked.set(file, stat.isFile);
      return stat.isFile;
    } catch {
      checked.set(file, false);
      return false;
    }
  };
  for (const page of generated) {
    const copy = copies.get(page.key) ?? '';
    for (const [, raw] of copy.matchAll(MARKDOWN_LINK)) {
      let target: URL;
      try {
        target = new URL(raw, base);
      } catch {
        continue;
      }
      if (target.origin !== base.origin || !target.pathname.startsWith(base.pathname)) continue;
      const rel = target.pathname.slice(base.pathname.length).replace(/^\/+/, '');
      const dest = rel === '' || rel.endsWith('/')
        ? join(directory, rel, 'index.html')
        : join(directory, rel);
      if (!await exists(dest)) {
        errors.push(
          `Generated page ${page.key}/index.md links to ${raw}, but ${dest} was not written.`,
        );
      }
    }
  }
  return errors;
}
