import { join, relative } from '@std/path';
import { resolveLinks } from './links.ts';
import { type Page, parsePage } from './page.ts';
import { Problems } from './problems.ts';
import { type CoverageRow, listReplacedPages } from './replaces.ts';
import { replaceTokens, type VersionTokens } from './tokens.ts';

export interface SiteOptions {
  /** Root of the repository. Messages name files relative to it. */
  readonly repoRoot: string;
  /** Address of the built site, with a slash at its end. */
  readonly baseUrl: string;
  readonly preview: boolean;
  readonly tokens: VersionTokens;
}

/** Everything that the server needs to render the pages. */
export interface Site {
  readonly baseUrl: string;
  /** Address of the site that the preview will replace. */
  readonly currentSiteUrl: string;
  readonly preview: boolean;
  readonly version: string;
  /** Numbers of the page groups with at least one page. */
  readonly groups: readonly number[];
  readonly pages: readonly Page[];
}

export interface PassContext {
  readonly baseUrl: string;
  readonly currentSiteUrl: string;
  readonly coverage: readonly CoverageRow[];
  /** Address on the current site for the key of each page that is not written yet. */
  readonly planned: Readonly<Record<string, string>>;
  readonly plannedFile: string;
  readonly problems: Problems;
}

/** One step of the build. It gets the pages of the step before and returns them with its result. */
export type Pass = (
  pages: readonly Page[],
  context: PassContext,
) => readonly Page[] | Promise<readonly Page[]>;

/**
 * The passes after the front matter and the tokens, in order. The type check of the code blocks,
 * the diagrams, the Markdown copies and the search index each become an entry.
 */
const PASSES: readonly Pass[] = [resolveLinks, listReplacedPages];

const CONTENT_DIR = 'docs/content';
const PLANNED_FILE = `${CONTENT_DIR}/_data/planned-pages.json`;
const COVERAGE_FILE = `${CONTENT_DIR}/_data/coverage.json`;

/** Read `docs/content/` and run every pass. An error names the file and the line. */
export async function readSite(options: SiteOptions): Promise<Site> {
  const { repoRoot, baseUrl, preview, tokens } = options;
  const json = async (path: string) => JSON.parse(await Deno.readTextFile(join(repoRoot, path)));
  const context: PassContext = {
    baseUrl,
    // The preview lies one level below the site that it will replace.
    currentSiteUrl: new URL('../', baseUrl).href,
    coverage: await json(COVERAGE_FILE),
    planned: await json(PLANNED_FILE),
    plannedFile: PLANNED_FILE,
    problems: new Problems(),
  };
  let pages = await readPages(repoRoot, tokens, context.problems);
  context.problems.stopIfAny();
  for (const pass of PASSES) {
    pages = await pass(pages, context);
    context.problems.stopIfAny();
  }
  const addresses = new Set(pages.map((page) => page.key ? `/${page.key}/` : '/'));
  const groups = context.coverage.filter((row) => row.target && addresses.has(row.target));
  return {
    baseUrl,
    currentSiteUrl: context.currentSiteUrl,
    preview,
    version: tokens.version,
    groups: [...new Set(groups.map((row) => row.group))].sort((a, b) => a - b),
    pages,
  };
}

async function readPages(
  repoRoot: string,
  tokens: VersionTokens,
  problems: Problems,
): Promise<readonly Page[]> {
  const contentDir = join(repoRoot, CONTENT_DIR);
  const pages: Page[] = [];
  for (const path of await findMarkdown(contentDir)) {
    const file = relative(repoRoot, path).replaceAll('\\', '/');
    const key = relative(contentDir, path).replaceAll('\\', '/')
      .replace(/\.md$/, '').replace(/(^|\/)index$/, '');
    const source = (await Deno.readTextFile(path)).replaceAll('\r\n', '\n');
    const page = parsePage(replaceTokens(source, tokens, file, problems), key, file, problems);
    if (page) pages.push(page);
  }
  return pages;
}

/** Markdown files in a stable order, without the folders whose name starts with `_`. */
async function findMarkdown(directory: string): Promise<string[]> {
  const files: string[] = [];
  for await (const entry of Deno.readDir(directory)) {
    const path = join(directory, entry.name);
    if (entry.isDirectory && !entry.name.startsWith('_')) files.push(...await findMarkdown(path));
    else if (entry.isFile && entry.name.endsWith('.md')) files.push(path);
  }
  return files.sort();
}
