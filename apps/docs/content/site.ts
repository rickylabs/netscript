import type { ManifestSlice } from './manifest-loader.ts';
import { join, relative } from '@std/path';
import { benchmarkSource } from './benchmarks.ts';
import { type CodeCheck, prepareCode } from './code/pass.ts';
import { type ContentsFile, type ContentsSection, readContents } from './contents.ts';
import { readDrawings } from './drawings.ts';
import { prepareFigures } from './figures.ts';
import { pageKey, resolveLinks } from './links.ts';
import { type Page, parsePage } from './page.ts';
import { readParts } from './parts.ts';
import { Problems } from './problems.ts';
import { type CoverageRow, listReplacedPages } from './replaces.ts';
import { checkRoles } from './roles.ts';
import { replaceTokens, type VersionTokens } from './tokens.ts';

export interface SiteOptions {
  /** Root of the repository. Messages name files relative to it. */
  readonly repoRoot: string;
  readonly generatedKeys?: ReadonlySet<string>;
  /** Address of the built site, with a slash at its end. */
  readonly baseUrl: string;
  readonly channel?: 'stable' | 'canary' | 'next';
  readonly preview: boolean;
  readonly tokens: VersionTokens;
  /** Another folder with pages, relative to the repository. The browser tests have one. */
  readonly testPages?: string;
  /** Compiles the code blocks. Without it, the pages have no types. */
  readonly codeCheck?: CodeCheck;
}

/** Everything that the server needs to render the pages. */
export interface Site {
  readonly manifest?: ManifestSlice;
  readonly baseUrl: string;
  /** Address of the site that the preview will replace. */
  readonly currentSiteUrl: string;
  readonly channel?: 'stable' | 'canary' | 'next';
  readonly preview: boolean;
  readonly version: string;
  readonly contents: readonly ContentsSection[];
  readonly pages: readonly Page[];
  /** The styles that stand in a page, by its key. `tasks/page-styles.ts` reads them. */
  readonly styles?: Readonly<Record<string, string>>;
}

export interface PassContext {
  readonly repoRoot: string;
  readonly generatedKeys?: ReadonlySet<string>;
  readonly version: string;
  readonly codeCheck?: CodeCheck;
  readonly baseUrl: string;
  /** Folder of the Markdown files, as messages name it. */
  readonly contentDir: string;
  /** The contents list, its file and the line of a page in it. */
  readonly contents: {
    readonly file: string;
    readonly value: ContentsFile;
    readonly lineOf: (key: string) => number;
  };
  readonly currentSiteUrl: string;
  readonly coverage: readonly CoverageRow[];
  /** Address on the current site for the key of each page that is not written yet. */
  readonly planned: Readonly<Record<string, string>>;
  readonly plannedFile: string;
  /** Line of a planned page in its file. */
  readonly plannedLine: (key: string) => number;
  readonly problems: Problems;
}

/** One step of the build. It gets the pages of the step before and returns them with its result. */
export type Pass = (
  pages: readonly Page[],
  context: PassContext,
) => readonly Page[] | Promise<readonly Page[]>;

/**
 * The passes after the front matter and the tokens, in order. The diagrams, the Markdown copies and
 * the search index each become an entry.
 */
const PASSES: readonly Pass[] = [
  checkRoles,
  resolveLinks,
  readDrawings,
  prepareFigures,
  prepareCode,
  readParts,
  listReplacedPages,
];

const CONTENT_DIR = 'docs/content';
const CONTENTS_FILE = `${CONTENT_DIR}/_data/contents.json`;
const PLANNED_FILE = `${CONTENT_DIR}/_data/planned-pages.json`;
const COVERAGE_FILE = `${CONTENT_DIR}/_data/coverage.json`;

/** Read `docs/content/` and run every pass. An error names the file and the line. */
export async function readSite(options: SiteOptions): Promise<Site> {
  const { repoRoot, baseUrl, preview, tokens, testPages, codeCheck } = options;
  const read = (path: string) => Deno.readTextFile(join(repoRoot, path));
  const contents = await read(CONTENTS_FILE);
  const planned = await read(PLANNED_FILE);
  const context: PassContext = {
    repoRoot,
    generatedKeys: options.generatedKeys,
    version: tokens.version,
    codeCheck,
    baseUrl,
    contentDir: CONTENT_DIR,
    contents: {
      file: CONTENTS_FILE,
      value: JSON.parse(contents),
      lineOf: (key) => lineWith(contents, `"${key}"`),
    },
    // The preview lies one level below the site that it will replace.
    currentSiteUrl: new URL(preview ? '../' : './', baseUrl).href,
    coverage: JSON.parse(await read(COVERAGE_FILE)),
    planned: JSON.parse(planned),
    plannedFile: PLANNED_FILE,
    plannedLine: (key) => lineWith(planned, `"${key}":`),
    problems: new Problems(),
  };
  const folders = [CONTENT_DIR, ...(testPages ? [testPages] : [])];
  let pages: readonly Page[] = (await Promise.all(
    folders.map((folder) => readPages(repoRoot, folder, tokens, context.problems)),
  )).flat();
  context.problems.stopIfAny();
  for (const pass of PASSES) {
    pages = await pass(pages, context);
    context.problems.stopIfAny();
  }
  // The pages of the tests stay out of the contents list.
  const listed = pages.filter(({ file }) => !testPages || !file.startsWith(testPages));
  const sections = readContents(listed, context);
  context.problems.stopIfAny();
  return {
    baseUrl,
    currentSiteUrl: context.currentSiteUrl,
    preview,
    channel: options.channel,
    version: tokens.version,
    contents: sections,
    pages,
  };
}

/** Number of the last line with this text, which is the second entry of a doubled one. */
function lineWith(source: string, text: string): number {
  return source.split('\n').findLastIndex((line) => line.includes(text)) + 1 || 1;
}

async function readPages(
  repoRoot: string,
  folder: string,
  tokens: VersionTokens,
  problems: Problems,
): Promise<readonly Page[]> {
  const contentDir = join(repoRoot, folder);
  const pages: Page[] = [];
  for (const path of await findMarkdown(contentDir)) {
    const file = relative(repoRoot, path).replaceAll('\\', '/');
    const key = pageKey(relative(contentDir, path).replaceAll('\\', '/'));
    const source = (await Deno.readTextFile(path)).replaceAll('\r\n', '\n');
    const page = parsePage(
      replaceTokens(
        key === 'benchmarks' ? benchmarkSource(source) : source,
        tokens,
        file,
        problems,
      ),
      key,
      file,
      problems,
    );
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
