/**
 * Measure reader walks on a built HTML documentation site.
 *
 * Reads `docs/content/_data/walks.json` and for each walk follows the listed links on a built HTML
 * site, verifies every link and answer anchor exists, and counts clicks, pages, and visible prose
 * words above the answer (excluding code).
 *
 * Usage:
 *   deno task docs:walks --site <dir> [--side old|new] [--base-path <path>] [--group <n>] [--json]
 *
 * Exit codes: 0 = all walks measured; 1 = broken walk or missing file/link/anchor; 2 = wrong usage.
 */
import { fromFileUrl, join, relative, resolve } from 'jsr:@std/path@^1';

export interface WalkPath {
  readonly start: string;
  readonly steps: readonly string[];
  readonly answerAnchor: string | null;
}

export interface WalkDefinition {
  readonly id: string;
  readonly group: number;
  readonly task: string;
  readonly kind: 'ux-study' | 'new';
  readonly old: WalkPath;
  readonly new: WalkPath | null;
}

export interface WalkMeasurement {
  readonly id: string;
  readonly group: number;
  readonly task: string;
  readonly kind: 'ux-study' | 'new';
  readonly reached: boolean;
  readonly clicks: number | null;
  readonly pages: number | null;
  readonly wordsBeforeAnswer: number | null;
  readonly finalPage: string | null;
  readonly answerAnchor: string | null;
}

export interface WalksReport {
  readonly schemaVersion: 1;
  readonly side: 'old' | 'new';
  readonly siteDir: string;
  readonly basePath: string;
  readonly totalWalks: number;
  readonly reachedWalks: number;
  readonly deadEnds: number;
  readonly walks: readonly WalkMeasurement[];
}

/** Normalize a site path to `/foo/bar/` or `/`. */
export function normalizeSitePath(path: string, basePath = '/'): string {
  const withoutHash = path.split('#', 1)[0].split('?', 1)[0].trim();
  const normalizedBase = basePath === '/' ? '/' : `/${basePath.replace(/^\/|\/$/g, '')}/`;
  let trimmed = withoutHash;
  if (normalizedBase !== '/') {
    if (trimmed === normalizedBase.slice(0, -1)) {
      trimmed = '/';
    } else if (trimmed.startsWith(normalizedBase)) {
      trimmed = `/${trimmed.slice(normalizedBase.length)}`;
    }
  }
  const clean = trimmed.replace(/^\/|\/$/g, '').replace(/(^|\/)index\.html$/, '$1').replace(
    /^\/|\/$/g,
    '',
  );
  return clean ? `/${clean}/` : '/';
}

/** Extract the main article HTML container from a built page. */
export function extractArticleHtml(html: string): string {
  const prose = /<article\b[^>]*class="[^"]*ns-prose[^"]*"[^>]*>([\s\S]*?)<\/article>/i.exec(html);
  if (prose) return prose[1];
  const article = /<article\b[^>]*>([\s\S]*?)<\/article>/i.exec(html);
  if (article) return article[1];
  const main = /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(html);
  if (main) return main[1];
  const body = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(html);
  return body ? body[1] : html;
}

/** Count visible prose words in an HTML fragment, excluding code blocks, inline code, and diagrams. */
export function countVisibleWordsWithoutCode(htmlFragment: string): number {
  const cleaned = htmlFragment
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<svg\b[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<pre\b[\s\S]*?<\/pre>/gi, ' ')
    .replace(/<code\b[\s\S]*?<\/code>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&[a-z#0-9]+;/gi, ' ');
  return (cleaned.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? []).length;
}

/** Find the character offset in `articleHtml` of the tag carrying `id="<anchor>"`. */
export function findAnchorOffset(articleHtml: string, anchor: string): number {
  const escaped = anchor.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`<[^>]+\\bid=(?:"${escaped}"|'${escaped}')[^>]*>`, 'i');
  const match = pattern.exec(articleHtml);
  return match ? match.index : -1;
}

/** Find whether a page's HTML links to `targetPath`, and its offset inside `articleHtml` if present there. */
export function findLinkInPage(
  pageHtml: string,
  articleHtml: string,
  targetPath: string,
  basePath: string,
): { readonly found: boolean; readonly articleOffset: number } {
  const normalizedTarget = normalizeSitePath(targetPath, basePath);
  const hrefPattern = /<a\b[^>]*\bhref=(?:"([^"]+)"|'([^']+)')[^>]*>/gi;

  let articleOffset = -1;
  let match: RegExpExecArray | null;
  while ((match = hrefPattern.exec(articleHtml)) !== null) {
    const href = match[1] ?? match[2] ?? '';
    if (/^(?:https?:|mailto:|tel:|javascript:|#)/i.test(href)) continue;
    if (normalizeSitePath(href, basePath) === normalizedTarget) {
      articleOffset = match.index;
      break;
    }
  }
  if (articleOffset >= 0) return { found: true, articleOffset };

  hrefPattern.lastIndex = 0;
  while ((match = hrefPattern.exec(pageHtml)) !== null) {
    const href = match[1] ?? match[2] ?? '';
    if (/^(?:https?:|mailto:|tel:|javascript:|#)/i.test(href)) continue;
    if (normalizeSitePath(href, basePath) === normalizedTarget) {
      return { found: true, articleOffset: -1 };
    }
  }
  return { found: false, articleOffset: -1 };
}

async function readSitePageHtml(siteDir: string, sitePath: string): Promise<string> {
  const normalized = normalizeSitePath(sitePath, '/');
  const filePath = normalized === '/'
    ? join(siteDir, 'index.html')
    : join(siteDir, normalized.slice(1), 'index.html');
  try {
    return await Deno.readTextFile(filePath);
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) {
      throw new Error(
        `${filePath}:1 Built page for "${normalized}" does not exist. Build the site first or correct the path in walks.json.`,
      );
    }
    throw error;
  }
}

/** Detect the site base path from `index.html` if not explicitly passed. */
export async function detectSiteBasePath(siteDir: string): Promise<string> {
  const indexHtml = await readSitePageHtml(siteDir, '/');
  const match = /\bhref="(\/[^/"']+\/)(?:favicon\.svg|assets\/|quickstart\/)"/i.exec(indexHtml);
  return match ? match[1] : '/';
}

/** Measure all walks for one side (`old` or `new`) against a built HTML directory. */
export async function measureWalks(options: {
  readonly walks: readonly WalkDefinition[];
  readonly siteDir: string;
  readonly side: 'old' | 'new';
  readonly basePath?: string;
  readonly walksFile?: string;
}): Promise<WalksReport> {
  const siteDir = resolve(options.siteDir);
  const basePath = options.basePath ?? await detectSiteBasePath(siteDir);
  const walksFile = options.walksFile ?? 'docs/content/_data/walks.json';
  const measurements: WalkMeasurement[] = [];

  for (const walk of options.walks) {
    const pathSpec = options.side === 'old' ? walk.old : walk.new;
    if (!pathSpec || (pathSpec.steps.length === 0 && pathSpec.answerAnchor === null)) {
      measurements.push({
        id: walk.id,
        group: walk.group,
        task: walk.task,
        kind: walk.kind,
        reached: false,
        clicks: null,
        pages: null,
        wordsBeforeAnswer: null,
        finalPage: null,
        answerAnchor: null,
      });
      continue;
    }

    let currentPath = normalizeSitePath(pathSpec.start, '/');
    let currentHtml = await readSitePageHtml(siteDir, currentPath);
    let wordsBeforeAnswer = 0;

    for (const nextRaw of pathSpec.steps) {
      const nextPath = normalizeSitePath(nextRaw, '/');
      const articleHtml = extractArticleHtml(currentHtml);
      const link = findLinkInPage(currentHtml, articleHtml, nextPath, basePath);
      if (!link.found) {
        throw new Error(
          `${walksFile}:1 Walk "${walk.id}" expects a link from "${currentPath}" to "${nextPath}", ` +
            'but no matching href exists on the built page. Correct the walk path or add the link.',
        );
      }
      if (link.articleOffset >= 0) {
        wordsBeforeAnswer += countVisibleWordsWithoutCode(articleHtml.slice(0, link.articleOffset));
      }
      currentPath = nextPath;
      currentHtml = await readSitePageHtml(siteDir, currentPath);
    }

    if (pathSpec.answerAnchor === null) {
      throw new Error(
        `${walksFile}:1 Walk "${walk.id}" has steps but no answerAnchor. Set answerAnchor to an element id on "${currentPath}".`,
      );
    }

    const finalArticle = extractArticleHtml(currentHtml);
    const anchorOffset = findAnchorOffset(finalArticle, pathSpec.answerAnchor);
    if (anchorOffset < 0) {
      throw new Error(
        `${walksFile}:1 Walk "${walk.id}" expects anchor "#${pathSpec.answerAnchor}" on "${currentPath}", ` +
          'but that id does not exist in the article HTML. Update answerAnchor in walks.json.',
      );
    }

    wordsBeforeAnswer += countVisibleWordsWithoutCode(finalArticle.slice(0, anchorOffset));

    measurements.push({
      id: walk.id,
      group: walk.group,
      task: walk.task,
      kind: walk.kind,
      reached: true,
      clicks: pathSpec.steps.length,
      pages: pathSpec.steps.length + 1,
      wordsBeforeAnswer,
      finalPage: currentPath,
      answerAnchor: pathSpec.answerAnchor,
    });
  }

  const reachedWalks = measurements.filter((m) => m.reached).length;
  return {
    schemaVersion: 1,
    side: options.side,
    siteDir,
    basePath,
    totalWalks: measurements.length,
    reachedWalks,
    deadEnds: measurements.length - reachedWalks,
    walks: measurements,
  };
}

function printHelp(): void {
  console.log(
    [
      'Measure clicks, pages, and visible prose words above the answer for each reader walk.',
      '',
      'Usage:',
      '  deno task docs:walks --site <dir> [--side old|new] [--base-path <path>] [--group <n>] [--json]',
      '',
      'Options:',
      '  --site <dir>        Built HTML directory (for example docs/site/_site)',
      '  --side <old|new>    Walk paths to measure (default: old)',
      '  --base-path <path>  Base path mount prefix (detected from index.html when omitted)',
      '  --walks <path>      Walk definitions JSON file (default: docs/content/_data/walks.json)',
      '  --group <n>         Measure only walks in group <n> (0 to 13)',
      '  --json              Print the report as JSON',
      '  --help, -h          Print this help',
    ].join('\n'),
  );
}

const REPO_ROOT = resolve(fromFileUrl(new URL('../../..', import.meta.url)));
const DEFAULT_WALKS_FILE = 'docs/content/_data/walks.json';

async function main(args: readonly string[]): Promise<number> {
  if (args.includes('--help') || args.includes('-h')) {
    printHelp();
    return 0;
  }

  let siteDir: string | undefined;
  let side: 'old' | 'new' = 'old';
  let basePath: string | undefined;
  let walksFile = DEFAULT_WALKS_FILE;
  let group: number | undefined;
  let json = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') continue;
    if (arg === '--site') {
      siteDir = args[++i];
      if (!siteDir || siteDir.startsWith('--')) {
        console.error('Missing directory path after --site. Pass a built HTML site directory.');
        return 2;
      }
    } else if (arg === '--side') {
      const value = args[++i];
      if (value !== 'old' && value !== 'new') {
        console.error(`Invalid --side value ${JSON.stringify(value)}. Use "old" or "new".`);
        return 2;
      }
      side = value;
    } else if (arg === '--base-path') {
      basePath = args[++i];
      if (!basePath) {
        console.error('Missing value after --base-path. Pass a path such as "/netscript/".');
        return 2;
      }
    } else if (arg === '--walks') {
      walksFile = args[++i] ?? '';
      if (!walksFile || walksFile.startsWith('--')) {
        console.error('Missing path after --walks. Pass a walks JSON file.');
        return 2;
      }
    } else if (arg === '--group') {
      const value = args[++i];
      const parsed = Number(value);
      if (value === undefined || !Number.isInteger(parsed) || parsed < 0 || parsed > 13) {
        console.error(
          `Invalid --group value ${JSON.stringify(value)}. Pass an integer from 0 to 13.`,
        );
        return 2;
      }
      group = parsed;
    } else if (arg === '--json') {
      json = true;
    } else {
      console.error(`Unknown option "${arg}". Run with --help to list valid options.`);
      return 2;
    }
  }

  if (!siteDir) {
    console.error('Missing --site <dir>. Pass the built HTML site directory to measure.');
    return 2;
  }

  const resolvedWalks = resolve(REPO_ROOT, walksFile);
  const relWalks = relative(REPO_ROOT, resolvedWalks).replaceAll('\\', '/');
  const allWalks = JSON.parse(await Deno.readTextFile(resolvedWalks)) as WalkDefinition[];
  const selected = group === undefined ? allWalks : allWalks.filter((walk) => walk.group === group);

  try {
    const report = await measureWalks({
      walks: selected,
      siteDir,
      side,
      basePath,
      walksFile: relWalks,
    });
    if (json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(
        `Measured ${report.totalWalks} walks (${report.reachedWalks} reached, ${report.deadEnds} dead ends) on ${report.siteDir} [${report.side}]:`,
      );
      for (const walk of report.walks) {
        const detail = walk.reached
          ? `${walk.clicks} clicks, ${walk.pages} pages, ${walk.wordsBeforeAnswer} words -> ${walk.finalPage}#${walk.answerAnchor}`
          : 'dead end';
        console.log(`  g${String(walk.group).padStart(2, '0')} ${walk.id}: ${detail}`);
      }
    }
    return 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

if (import.meta.main) {
  Deno.exit(await main(Deno.args));
}
