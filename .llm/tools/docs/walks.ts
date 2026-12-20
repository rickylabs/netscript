/**
 * Measure reader walks on a built HTML documentation site using shortest-path search over visible links.
 *
 * Reads `docs/content/_data/walks.json`. Each walk names the start page, the pages the task needs
 * in order, and the exact answer anchor + evidence (or a site-wide dead-end search proof).
 * On both sides, the tool discovers the shortest path over all visible links (header, navigation,
 * menus, and article text alike), breaking ties by fewest visible words, then alphabetical path.
 *
 * Usage:
 *   deno task docs:walks --site <dir> [--side old|new] [--base-path <path>] [--group <n>] [--json]
 *
 * Exit codes: 0 = all walks measured; 1 = broken walk, missing anchor/evidence, or disproved dead end; 2 = wrong usage.
 */
import { fromFileUrl, join, relative, resolve } from 'jsr:@std/path@^1';
import {
  type DocFact,
  factMatches,
  formatReportPath,
} from '../../../packages/mcp/benchmarks/agent-eval.ts';

export interface DeadEndSearch {
  /** Evidence strings that a reachable page answering the task would contain (all must match). */
  readonly requiredTerms: readonly string[];
  /** Optional site-path substrings excluded from the search (e.g. unrelated upgrade pages). */
  readonly excludePaths?: readonly string[];
  /** Human-readable description of what the dead-end proof searches for. */
  readonly description: string;
}

export interface WalkPath {
  readonly start: string;
  /** Pages the task requires visiting in order (empty for a dead end). */
  readonly requiredPages: readonly string[];
  /** Exact case-sensitive HTML id of the answer element on the final required page (null for dead end). */
  readonly answerAnchor: string | null;
  /**
   * Required evidence in the section at `answerAnchor` (same `DocFact` format as benchmark
   * questions): at least two facts, at least one of them code, a command, or a setting.
   */
  readonly answerEvidence?: readonly DocFact[];
  /** Required when `answerAnchor === null`: site-wide search proving no reachable page answers the task. */
  readonly deadEndSearch?: DeadEndSearch;
}

export interface WalkDefinition {
  readonly id: string;
  readonly group: number;
  readonly task: string;
  readonly kind: 'ux-study' | 'new';
  readonly old: WalkPath;
  readonly new: WalkPath | null;
}

export interface DeadEndEvidence {
  readonly reachablePagesChecked: number;
  readonly matchingPages: readonly string[];
  readonly searchDescription: string;
  readonly requiredTerms: readonly string[];
}

export interface WalkMeasurement {
  readonly id: string;
  readonly group: number;
  readonly task: string;
  readonly kind: 'ux-study' | 'new';
  readonly reached: boolean;
  readonly navigationMethod: 'shortest-visible-link-path';
  readonly path: readonly string[];
  readonly clicks: number | null;
  readonly pages: number | null;
  readonly wordsBeforeAnswer: number | null;
  readonly finalPage: string | null;
  readonly answerAnchor: string | null;
  readonly deadEndEvidence?: DeadEndEvidence;
}

export interface WalksReport {
  readonly schemaVersion: 2;
  readonly side: 'old' | 'new';
  readonly siteDir: string;
  readonly basePath: string;
  readonly navigationMethod: 'shortest-visible-link-path';
  readonly totalWalks: number;
  readonly reachedWalks: number;
  readonly deadEnds: number;
  readonly walks: readonly WalkMeasurement[];
}

const DUMMY_ORIGIN = 'https://docs.local';
const VOID_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);
const ALWAYS_HIDDEN_TAGS = new Set(['script', 'style', 'template', 'noscript', 'svg']);

/** Strip HTML comments completely. */
export function stripHtmlComments(html: string): string {
  return html.replace(/<!--[\s\S]*?-->/g, '');
}

function isHiddenTag(tagName: string, attrs: string): boolean {
  if (ALWAYS_HIDDEN_TAGS.has(tagName)) return true;
  if (/(?:^|\s)hidden(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s/>]+))?(?=$|\s|\/)/i.test(attrs)) {
    return true;
  }
  if (/(?:^|\s)aria-hidden\s*=\s*(?:"true"|'true'|true)(?=$|\s|\/)/i.test(attrs)) {
    return true;
  }
  if (
    /(?:^|\s)style\s*=\s*(?:"[^"]*(?:display\s*:\s*none|visibility\s*:\s*hidden)[^"]*"|'[^']*(?:display\s*:\s*none|visibility\s*:\s*hidden)[^']*')/i
      .test(attrs)
  ) {
    return true;
  }
  if (
    /(?:^|\s)class\s*=\s*(?:"[^"]*\b(?:sr-only|visually-hidden|hidden)\b[^"]*"|'[^']*\b(?:sr-only|visually-hidden|hidden)\b[^']*')/i
      .test(attrs)
  ) {
    return true;
  }
  return false;
}

/**
 * Strip HTML comments and hidden subtrees (`script`, `style`, `svg`, `template`, `noscript`,
 * `hidden`, `aria-hidden="true"`, `display:none`, `visibility:hidden`, `.sr-only`, `.hidden`).
 */
export function stripHiddenElements(html: string): string {
  const noComments = stripHtmlComments(html);
  const tagRe = /<(\/?)([a-z][a-z0-9-]*)((?:\s+(?:[^>"']|"[^"]*"|'[^']*')*)?)\s*(\/?)>/gi;
  let out = '';
  let lastIndex = 0;
  let hiddenTag: string | null = null;
  let hiddenDepth = 0;

  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(noComments)) !== null) {
    const isClosing = match[1] === '/';
    const tagName = match[2]!.toLowerCase();
    const attrs = match[3] ?? '';
    const isSelfClosing = match[4] === '/' || VOID_TAGS.has(tagName);

    if (hiddenTag !== null) {
      if (tagName === hiddenTag) {
        if (isClosing) {
          hiddenDepth--;
          if (hiddenDepth === 0) {
            hiddenTag = null;
            lastIndex = tagRe.lastIndex;
          }
        } else if (!isSelfClosing) {
          hiddenDepth++;
        }
      }
      continue;
    }

    if (!isClosing && isHiddenTag(tagName, attrs)) {
      out += noComments.slice(lastIndex, match.index) + ' ';
      if (isSelfClosing) {
        lastIndex = tagRe.lastIndex;
      } else {
        hiddenTag = tagName;
        hiddenDepth = 1;
      }
    }
  }

  if (hiddenTag === null) {
    out += noComments.slice(lastIndex);
  }
  return out;
}

/** Normalize a site path to `/foo/bar/` or `/`. */
export function normalizeSitePath(path: string, basePath = '/'): string {
  const withoutHash = path.split('#', 1)[0]!.split('?', 1)[0]!.trim();
  const normalizedBase = basePath === '/' ? '/' : `/${basePath.replace(/^\/|\/$/g, '')}/`;
  let trimmed = withoutHash;
  if (normalizedBase !== '/') {
    if (trimmed === normalizedBase.slice(0, -1)) {
      trimmed = '/';
    } else if (trimmed.startsWith(normalizedBase)) {
      trimmed = `/${trimmed.slice(normalizedBase.length)}`;
    }
  }
  const clean = trimmed
    .replace(/^\/|\/$/g, '')
    .replace(/(^|\/)index\.html$/, '$1')
    .replace(/^\/|\/$/g, '');
  return clean ? `/${clean}/` : '/';
}

/** Resolve an anchor `href` relative to `currentSitePath` and deployment `basePath`. */
export function resolveVisibleLinkHref(
  href: string,
  currentSitePath: string,
  basePath: string,
): string | null {
  const trimmed = href.trim();
  if (!trimmed || trimmed.startsWith('#')) return null;
  if (/^(?:mailto:|tel:|javascript:|data:)/i.test(trimmed)) return null;

  const normalizedBase = basePath === '/' ? '/' : `/${basePath.replace(/^\/|\/$/g, '')}/`;
  const currentUrlPath = currentSitePath === '/'
    ? normalizedBase
    : `${normalizedBase}${currentSitePath.replace(/^\//, '')}`;
  let resolved: URL;
  try {
    resolved = new URL(trimmed, `${DUMMY_ORIGIN}${currentUrlPath}`);
  } catch {
    return null;
  }
  if (resolved.origin !== DUMMY_ORIGIN) return null;

  const pathname = resolved.pathname;
  if (normalizedBase !== '/') {
    if (pathname !== normalizedBase.slice(0, -1) && !pathname.startsWith(normalizedBase)) {
      return null;
    }
  }
  return normalizeSitePath(pathname, normalizedBase);
}

/** Extract the main article HTML container from a built page (comments stripped). */
export function extractArticleHtml(html: string): string {
  const clean = stripHtmlComments(html);
  const prose = /<article\b[^>]*class="[^"]*ns-prose[^"]*"[^>]*>([\s\S]*?)<\/article>/i.exec(clean);
  if (prose) return prose[1]!;
  const article = /<article\b[^>]*>([\s\S]*?)<\/article>/i.exec(clean);
  if (article) return article[1]!;
  const main = /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(clean);
  if (main) return main[1]!;
  const body = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(clean);
  return body ? body[1]! : clean;
}

/** Extract visible plain text from an HTML fragment (excluding hidden elements and tags). */
function extractVisibleText(htmlFragment: string, stripCode: boolean): string {
  let cleaned = stripHiddenElements(htmlFragment);
  if (stripCode) {
    cleaned = cleaned
      .replace(/<pre\b[\s\S]*?<\/pre>/gi, ' ')
      .replace(/<code\b[\s\S]*?<\/code>/gi, ' ');
  }
  return cleaned
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&[a-z#0-9]+;/gi, ' ');
}

/** Count visible prose words in an HTML fragment, excluding hidden content, code blocks, inline code, and diagrams. */
export function countVisibleWordsWithoutCode(htmlFragment: string): number {
  const text = extractVisibleText(htmlFragment, true);
  return (text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? []).length;
}

/**
 * Find the character offset in `articleHtml` of an element carrying the EXACT case-sensitive
 * `id="<anchor>"` attribute (ignoring comments and never matching `data-id`).
 */
export function findAnchorOffset(articleHtml: string, anchor: string): number {
  const clean = stripHtmlComments(articleHtml);
  const escaped = anchor.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(
    `<[a-zA-Z][a-zA-Z0-9-]*\\b[^>]*?(?<=\\s)id\\s*=\\s*(?:"${escaped}"|'${escaped}')[^>]*>`,
  );
  const match = pattern.exec(clean);
  return match ? match.index : -1;
}

/**
 * Extract the visible text of the section starting at `anchorOffset` in `articleHtml`:
 * - On a heading `<hN id="...">` or an element nested inside `<hN>...</hN>`, stops at the next
 *   heading of level `<= N`.
 * - On `<section id="...">`, stops at the matching `</section>`.
 * - On any other element, stops at the next heading of any level (`<h1>` to `<h6>`).
 */
export function extractSectionTextAtAnchor(articleHtml: string, anchorOffset: number): string {
  const clean = stripHtmlComments(articleHtml);
  const slice = clean.slice(anchorOffset);
  const headMatch = /^<h([1-6])\b/i.exec(slice);
  if (headMatch) {
    const level = Number(headMatch[1]);
    const rest = slice.slice(headMatch[0].length);
    const nextHeading = new RegExp(`<h[1-${level}]\\b`, 'i').exec(rest);
    const endOffset = nextHeading ? headMatch[0].length + nextHeading.index : slice.length;
    return extractVisibleText(slice.slice(0, endOffset), false);
  }

  // Check whether `anchorOffset` sits inside an open heading element (e.g. `<h2><a id="..."></a>`).
  const before = clean.slice(0, anchorOffset);
  const headingTagRe = /<(\/?)h([1-6])\b[^>]*>/gi;
  let openHeading: { level: number; start: number; openTagEnd: number } | null = null;
  let tagMatch: RegExpExecArray | null;
  while ((tagMatch = headingTagRe.exec(before)) !== null) {
    const isClosing = tagMatch[1] === '/';
    const level = Number(tagMatch[2]);
    if (!isClosing) {
      openHeading = { level, start: tagMatch.index, openTagEnd: headingTagRe.lastIndex };
    } else if (openHeading && openHeading.level === level) {
      openHeading = null;
    }
  }
  if (openHeading) {
    const sectionSlice = clean.slice(openHeading.start);
    const afterOpenTag = openHeading.openTagEnd - openHeading.start;
    const nextHeading = new RegExp(`<h[1-${openHeading.level}]\\b`, 'i').exec(
      sectionSlice.slice(afterOpenTag),
    );
    const endOffset = nextHeading ? afterOpenTag + nextHeading.index : sectionSlice.length;
    return extractVisibleText(sectionSlice.slice(0, endOffset), false);
  }

  if (/^<section\b/i.test(slice)) {
    const secRe = /<(\/?)section\b[^>]*>/gi;
    let depth = 0;
    let secMatch: RegExpExecArray | null;
    let endOffset = slice.length;
    while ((secMatch = secRe.exec(slice)) !== null) {
      if (secMatch[1] === '/') {
        depth--;
        if (depth <= 0) {
          endOffset = secRe.lastIndex;
          break;
        }
      } else {
        depth++;
      }
    }
    return extractVisibleText(slice.slice(0, endOffset), false);
  }

  // Neither a heading, inside a heading, nor a `<section>`: stop at the next heading of any level.
  const nextAnyHeading = /<h[1-6]\b/i.exec(slice);
  const endOffset = nextAnyHeading ? nextAnyHeading.index : slice.length;
  return extractVisibleText(slice.slice(0, endOffset), false);
}

/**
 * Return true when `fact` is an exact string representing code, a command, a flag, a path,
 * a symbol, or a configuration setting (never a prose-alternative array or plain English word).
 */
export function isCodeCommandOrSettingFact(fact: DocFact): boolean {
  if (typeof fact !== 'string') return false;
  const trimmed = fact.trim();
  if (!trimmed) return false;
  // Explicit code, flag, path, bracket, assignment, or delimiter syntax.
  if (/[()[\]{}.:/=@$_<>`'"\\]|--[a-z0-9]/i.test(trimmed)) return true;
  // CLI commands.
  if (/^(?:netscript|aspire|deno|docker|curl|git)\s+\S/.test(trimmed)) return true;
  // camelCase or PascalCase identifier (e.g. maxRetries, defineAiTool, QueryIsland, NetScript).
  if (/[a-z][A-Z]/.test(trimmed)) return true;
  // ALL_CAPS env var / protocol token (e.g. PORT, OTLP, KV).
  if (/^[A-Z][A-Z0-9_]{1,}$/.test(trimmed)) return true;
  return false;
}

/** Validate `answerEvidence` on a non-dead-end walk: >= 2 valid facts, >= 1 code/command/setting. */
export function validateWalkAnswerEvidence(
  evidence: readonly DocFact[] | undefined,
  walkId: string,
  side: 'old' | 'new',
  file: string,
  line: number,
): readonly DocFact[] {
  if (!Array.isArray(evidence) || evidence.length < 2) {
    throw new Error(
      `${file}:${line} Walk "${walkId}" (${side}) must list at least two facts in answerEvidence, ` +
        'with at least one code, command, or setting fact.',
    );
  }
  for (let i = 0; i < evidence.length; i++) {
    const entry = evidence[i];
    if (typeof entry === 'string') {
      if (!entry.trim()) {
        throw new Error(
          `${file}:${line} Walk "${walkId}" (${side}) answerEvidence[${i}] is blank. Write a non-empty fact.`,
        );
      }
    } else if (Array.isArray(entry)) {
      if (
        entry.length === 0 ||
        !entry.every((alt) => typeof alt === 'string' && alt.trim().length > 0)
      ) {
        throw new Error(
          `${file}:${line} Walk "${walkId}" (${side}) answerEvidence[${i}] must be a non-empty list of non-blank prose alternatives.`,
        );
      }
    } else {
      throw new Error(
        `${file}:${line} Walk "${walkId}" (${side}) answerEvidence[${i}] must be a string or string array.`,
      );
    }
  }
  if (!evidence.some((entry) => isCodeCommandOrSettingFact(entry))) {
    throw new Error(
      `${file}:${line} Walk "${walkId}" (${side}) answerEvidence must contain at least one exact ` +
        'string fact naming code, a command, or a setting.',
    );
  }
  return evidence;
}

/**
 * Extract all visible internal `<a href="...">` links from a page, returning the minimum visible
 * article word cost to reach each target page (0 if linked from header/nav/menu chrome).
 */
export function extractVisibleLinks(
  pageHtml: string,
  articleHtml: string,
  currentSitePath: string,
  basePath: string,
): ReadonlyMap<string, number> {
  const edges = new Map<string, number>();
  const visiblePage = stripHiddenElements(pageHtml);
  const visibleArticle = stripHiddenElements(articleHtml);

  const anchorTagRe = /<a\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
  const hrefAttrRe = /(?<=^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)')/i;

  // Record article links with their words-before-link cost.
  const articleMinWords = new Map<string, number>();
  let match: RegExpExecArray | null;
  while ((match = anchorTagRe.exec(visibleArticle)) !== null) {
    const attrs = match[1] ?? '';
    const hrefMatch = hrefAttrRe.exec(attrs);
    if (!hrefMatch) continue;
    const target = resolveVisibleLinkHref(
      hrefMatch[1] ?? hrefMatch[2] ?? '',
      currentSitePath,
      basePath,
    );
    if (!target || target === currentSitePath) continue;
    if (!articleMinWords.has(target)) {
      articleMinWords.set(
        target,
        countVisibleWordsWithoutCode(visibleArticle.slice(0, match.index)),
      );
    }
  }

  // Record all visible links across the full page; links outside the article (header/nav/menu) cost 0 article words.
  const outsideArticleHtml = visiblePage.replace(
    /<article\b[^>]*>[\s\S]*?<\/article>/gi,
    ' ',
  );
  anchorTagRe.lastIndex = 0;
  while ((match = anchorTagRe.exec(outsideArticleHtml)) !== null) {
    const attrs = match[1] ?? '';
    const hrefMatch = hrefAttrRe.exec(attrs);
    if (!hrefMatch) continue;
    const target = resolveVisibleLinkHref(
      hrefMatch[1] ?? hrefMatch[2] ?? '',
      currentSitePath,
      basePath,
    );
    if (!target || target === currentSitePath) continue;
    edges.set(target, 0);
  }

  // Add article-only links with their article word cost.
  for (const [target, words] of articleMinWords) {
    if (!edges.has(target)) {
      edges.set(target, words);
    }
  }

  return edges;
}

async function readSitePageHtml(siteDir: string, sitePath: string): Promise<string | null> {
  const normalized = normalizeSitePath(sitePath, '/');
  const filePath = normalized === '/'
    ? join(siteDir, 'index.html')
    : join(siteDir, normalized.slice(1), 'index.html');
  try {
    return await Deno.readTextFile(filePath);
  } catch (error) {
    if (
      error instanceof Deno.errors.NotFound ||
      (error instanceof Error && /Not a directory|ENOTDIR/i.test(error.message))
    ) {
      return null;
    }
    throw error;
  }
}

/** Detect the site base path from `index.html` if not explicitly passed. */
export async function detectSiteBasePath(siteDir: string): Promise<string> {
  const indexHtml = await readSitePageHtml(siteDir, '/');
  if (!indexHtml) {
    throw new Error(`${join(siteDir, 'index.html')}:1 Site home index.html does not exist.`);
  }
  const match = /\bhref="(\/[^/"']+\/)(?:favicon\.svg|assets\/|quickstart\/)"/i.exec(indexHtml);
  return match ? match[1]! : '/';
}

interface CrawledPage {
  readonly sitePath: string;
  readonly html: string;
  readonly articleHtml: string;
  readonly edges: ReadonlyMap<string, number>;
}

/** Crawl every HTML page reachable from `seeds` over visible links once per run. */
async function crawlVisibleSiteGraph(
  siteDir: string,
  basePath: string,
  seeds: readonly string[],
): Promise<Map<string, CrawledPage>> {
  const graph = new Map<string, CrawledPage>();
  const queue: string[] = [];
  const enqueued = new Set<string>();

  for (const seed of seeds) {
    const norm = normalizeSitePath(seed, '/');
    if (!enqueued.has(norm)) {
      enqueued.add(norm);
      queue.push(norm);
    }
  }

  while (queue.length > 0) {
    const current = queue.shift()!;
    const html = await readSitePageHtml(siteDir, current);
    if (html === null) continue;
    const articleHtml = extractArticleHtml(html);
    const rawEdges = extractVisibleLinks(html, articleHtml, current, basePath);
    const validEdges = new Map<string, number>();

    for (const [target, words] of rawEdges) {
      // Only traverse targets that exist as built HTML pages in siteDir.
      if (graph.has(target)) {
        validEdges.set(target, words);
        continue;
      }
      const targetHtml = await readSitePageHtml(siteDir, target);
      if (targetHtml !== null) {
        validEdges.set(target, words);
        if (!enqueued.has(target)) {
          enqueued.add(target);
          queue.push(target);
        }
      }
    }

    graph.set(current, { sitePath: current, html, articleHtml, edges: validEdges });
  }

  return graph;
}

interface PathCost {
  readonly clicks: number;
  readonly words: number;
  readonly path: readonly string[];
  readonly pathKey: string;
}

function comparePathCost(a: PathCost, b: PathCost): number {
  if (a.clicks !== b.clicks) return a.clicks - b.clicks;
  if (a.words !== b.words) return a.words - b.words;
  return a.pathKey < b.pathKey ? -1 : a.pathKey > b.pathKey ? 1 : 0;
}

/**
 * Deterministic shortest-path search between `from` and `to` over visible links:
 * 1. Fewest clicks, 2. Fewest visible words, 3. Alphabetical path order.
 */
export function findShortestVisiblePath(
  graph: ReadonlyMap<string, CrawledPage>,
  from: string,
  to: string,
): PathCost | null {
  if (from === to) {
    return { clicks: 0, words: 0, path: [from], pathKey: from };
  }
  if (!graph.has(from) || !graph.has(to)) return null;

  const best = new Map<string, PathCost>();
  const startCost: PathCost = { clicks: 0, words: 0, path: [from], pathKey: from };
  best.set(from, startCost);
  const visited = new Set<string>();

  while (true) {
    let currentKey: string | null = null;
    let currentCost: PathCost | null = null;
    for (const [node, cost] of best) {
      if (visited.has(node)) continue;
      if (!currentCost || comparePathCost(cost, currentCost) < 0) {
        currentKey = node;
        currentCost = cost;
      }
    }
    if (currentKey === null || currentCost === null) break;
    if (currentKey === to) return currentCost;
    visited.add(currentKey);

    const page = graph.get(currentKey);
    if (!page) continue;
    for (const [next, edgeWords] of page.edges) {
      if (visited.has(next)) continue;
      const nextPath = [...currentCost.path, next];
      const candidate: PathCost = {
        clicks: currentCost.clicks + 1,
        words: currentCost.words + edgeWords,
        path: nextPath,
        pathKey: nextPath.join('\0'),
      };
      const prev = best.get(next);
      if (!prev || comparePathCost(candidate, prev) < 0) {
        best.set(next, candidate);
      }
    }
  }

  return null;
}

/** Find the 1-based line number of a walk `id` in `walks.json`. */
function findWalkLine(rawJson: string, id: string): number {
  const needle = `"id": ${JSON.stringify(id)}`;
  const idx = rawJson.split('\n').findIndex((l) => l.includes(needle));
  return idx >= 0 ? idx + 1 : 1;
}

/** Measure all walks for one side (`old` or `new`) against a built HTML directory. */
export async function measureWalks(options: {
  readonly walks: readonly WalkDefinition[];
  readonly siteDir: string;
  readonly side: 'old' | 'new';
  readonly basePath?: string;
  readonly walksFile?: string;
  readonly rawWalksJson?: string;
}): Promise<WalksReport> {
  const siteDir = resolve(options.siteDir);
  const basePath = options.basePath ?? await detectSiteBasePath(siteDir);
  const walksFile = options.walksFile ?? 'docs/content/_data/walks.json';
  const rawJson = options.rawWalksJson ?? '';

  const seeds = new Set<string>(['/']);
  for (const walk of options.walks) {
    const spec = options.side === 'old' ? walk.old : walk.new;
    if (spec) seeds.add(normalizeSitePath(spec.start, '/'));
  }

  const graph = await crawlVisibleSiteGraph(siteDir, basePath, [...seeds]);
  const measurements: WalkMeasurement[] = [];

  for (const walk of options.walks) {
    const line = rawJson ? findWalkLine(rawJson, walk.id) : 1;
    const spec = options.side === 'old' ? walk.old : walk.new;

    if (!spec) {
      throw new Error(
        `${walksFile}:${line} Walk "${walk.id}" has no specification for side "${options.side}". ` +
          'Add requiredPages/answerAnchor or a deadEndSearch proof.',
      );
    }

    const startPath = normalizeSitePath(spec.start, '/');
    if (!graph.has(startPath)) {
      throw new Error(
        `${walksFile}:${line} Walk "${walk.id}" start page "${startPath}" does not exist in ${siteDir}.`,
      );
    }

    // Dead-end walk: MUST prove no reachable page answers the task via deadEndSearch!
    if (spec.answerAnchor === null) {
      if (!spec.deadEndSearch || spec.deadEndSearch.requiredTerms.length === 0) {
        throw new Error(
          `${walksFile}:${line} Walk "${walk.id}" declares a dead end (answerAnchor: null) ` +
            'without a deadEndSearch proof. Add deadEndSearch.requiredTerms and description.',
        );
      }
      const { requiredTerms, excludePaths = [], description } = spec.deadEndSearch;
      const matchingPages: string[] = [];
      for (const [pagePath, page] of graph) {
        if (excludePaths.some((excl) => pagePath.includes(excl))) continue;
        const text = extractVisibleText(page.articleHtml, false).toLowerCase();
        if (requiredTerms.every((term) => text.includes(term.toLowerCase()))) {
          matchingPages.push(pagePath);
        }
      }
      if (matchingPages.length > 0) {
        throw new Error(
          `${walksFile}:${line} Walk "${walk.id}" claimed a dead end, but reachable page(s) ` +
            `${matchingPages.sort().join(', ')} matched deadEndSearch (${description}). ` +
            'Either point the walk at the answering page or tighten the search criteria.',
        );
      }
      measurements.push({
        id: walk.id,
        group: walk.group,
        task: walk.task,
        kind: walk.kind,
        reached: false,
        navigationMethod: 'shortest-visible-link-path',
        path: [startPath],
        clicks: null,
        pages: null,
        wordsBeforeAnswer: null,
        finalPage: null,
        answerAnchor: null,
        deadEndEvidence: {
          reachablePagesChecked: graph.size,
          matchingPages: [],
          searchDescription: description,
          requiredTerms,
        },
      });
      continue;
    }

    if (spec.requiredPages.length === 0) {
      throw new Error(
        `${walksFile}:${line} Walk "${walk.id}" has answerAnchor "${spec.answerAnchor}" ` +
          'but requiredPages is empty. Name the required page(s) in order.',
      );
    }

    const fullPath: string[] = [startPath];
    let totalClicks = 0;
    let totalWords = 0;
    let current = startPath;

    for (const rawMilestone of spec.requiredPages) {
      const milestone = normalizeSitePath(rawMilestone, '/');
      const segment = findShortestVisiblePath(graph, current, milestone);
      if (!segment) {
        throw new Error(
          `${walksFile}:${line} Walk "${walk.id}" cannot reach required page "${milestone}" ` +
            `from "${current}" over visible links in ${siteDir}.`,
        );
      }
      totalClicks += segment.clicks;
      totalWords += segment.words;
      fullPath.push(...segment.path.slice(1));
      current = milestone;
    }

    const finalPage = graph.get(current)!;
    const anchorOffset = findAnchorOffset(finalPage.articleHtml, spec.answerAnchor);
    if (anchorOffset < 0) {
      throw new Error(
        `${walksFile}:${line} Walk "${walk.id}" expects exact id="${spec.answerAnchor}" on ` +
          `"${current}", but no matching case-sensitive id exists in the article HTML.`,
      );
    }

    // Require at least two facts (including at least one code/command/setting fact) inside the
    // anchored section up to the next heading of the same or higher level.
    const requiredEvidence = validateWalkAnswerEvidence(
      spec.answerEvidence,
      walk.id,
      options.side,
      walksFile,
      line,
    );
    const sectionText = extractSectionTextAtAnchor(finalPage.articleHtml, anchorOffset);
    const missing = requiredEvidence.filter((fact) => !factMatches(sectionText, fact));
    if (missing.length > 0) {
      throw new Error(
        `${walksFile}:${line} Walk "${walk.id}" endpoint "${current}#${spec.answerAnchor}" ` +
          `is missing expected answer evidence: ${
            missing.map((f) => JSON.stringify(f)).join(', ')
          }. ` +
          'Point the walk to the section that actually answers the task.',
      );
    }

    totalWords += countVisibleWordsWithoutCode(finalPage.articleHtml.slice(0, anchorOffset));

    measurements.push({
      id: walk.id,
      group: walk.group,
      task: walk.task,
      kind: walk.kind,
      reached: true,
      navigationMethod: 'shortest-visible-link-path',
      path: fullPath,
      clicks: totalClicks,
      pages: fullPath.length,
      wordsBeforeAnswer: totalWords,
      finalPage: current,
      answerAnchor: spec.answerAnchor,
    });
  }

  const reachedWalks = measurements.filter((m) => m.reached).length;
  return {
    schemaVersion: 2,
    side: options.side,
    siteDir: formatReportPath(siteDir),
    basePath,
    navigationMethod: 'shortest-visible-link-path',
    totalWalks: measurements.length,
    reachedWalks,
    deadEnds: measurements.length - reachedWalks,
    walks: measurements,
  };
}

function printHelp(): void {
  console.log(
    [
      'Measure clicks, pages, shortest visible-link paths, and visible words above the answer for each reader walk.',
      '',
      'Usage:',
      '  deno task docs:walks --site <dir> [--side old|new] [--base-path <path>] [--group <n>] [--json]',
      '',
      'Options:',
      '  --site <dir>        Built HTML directory (for example docs/site/_site)',
      '  --side <old|new>    Walk definitions to measure (default: old)',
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
  const rawWalksJson = await Deno.readTextFile(resolvedWalks);
  const allWalks = JSON.parse(rawWalksJson) as WalkDefinition[];
  const selected = group === undefined ? allWalks : allWalks.filter((walk) => walk.group === group);

  try {
    const report = await measureWalks({
      walks: selected,
      siteDir,
      side,
      basePath,
      walksFile: relWalks,
      rawWalksJson,
    });
    if (json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(
        `Measured ${report.totalWalks} walks (${report.reachedWalks} reached, ${report.deadEnds} dead ends) on ${report.siteDir} [${report.side}]:`,
      );
      for (const walk of report.walks) {
        const detail = walk.reached
          ? `${walk.clicks} clicks, ${walk.pages} pages, ${walk.wordsBeforeAnswer} words | ${
            walk.path.join(' -> ')
          }#${walk.answerAnchor}`
          : `dead end (${walk.deadEndEvidence?.reachablePagesChecked ?? 0} pages checked)`;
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
