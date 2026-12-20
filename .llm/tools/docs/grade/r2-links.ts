/**
 * R2 Links: verify every page key, relative link, and heading anchor using the shared
 * `apps/docs/content/` parser, heading ID generator, and link resolver.
 */
import { dirname, join, relative } from 'jsr:@std/path@^1';
import { pageKey, resolveLinks } from '../../../../apps/docs/content/links.ts';
import {
  headingId,
  lineOf,
  type Page,
  parseBody,
  visit,
} from '../../../../apps/docs/content/page.ts';
import { Problems } from '../../../../apps/docs/content/problems.ts';
import type { GradeFinding, GradeRuleResult } from './types.ts';

export interface R2Options {
  readonly file: string;
  readonly source: string;
  readonly contentDir: string;
  readonly repoRoot: string;
}

/** Collect all heading anchor IDs of a Markdown document using `apps/docs/content/page.ts`. */
export function headingAnchorsOf(markdown: string): Set<string> {
  const root = parseBody(markdown);
  const anchors = new Set<string>();
  visit(root.children, (node) => {
    if (node.type !== 'heading') return;
    const id = headingId(node);
    if (id) anchors.add(id);
  });
  return anchors;
}

async function listContentPages(
  contentDir: string,
  directory = contentDir,
): Promise<Map<string, string>> {
  const pages = new Map<string, string>();
  try {
    for await (const entry of Deno.readDir(directory)) {
      if (entry.name.startsWith('_')) continue;
      const full = join(directory, entry.name);
      if (entry.isDirectory) {
        for (const [k, v] of await listContentPages(contentDir, full)) pages.set(k, v);
      } else if (entry.isFile && entry.name.endsWith('.md')) {
        const key = pageKey(relative(contentDir, full).replaceAll('\\', '/'));
        pages.set(key, full);
      }
    }
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
  return pages;
}

async function resolveFallbackMarkdownPath(
  repoRoot: string,
  plannedTarget: string,
): Promise<string | undefined> {
  const clean = plannedTarget.replace(/^\/|\/$/g, '');
  if (!clean) return undefined;
  const candidates = [
    join(repoRoot, 'docs/site', `${clean}.md`),
    join(repoRoot, 'docs/site', clean, 'index.md'),
  ];
  for (const candidate of candidates) {
    try {
      if ((await Deno.stat(candidate)).isFile) return candidate;
    } catch {
      // Try next candidate.
    }
  }
  return undefined;
}

/** Grade one Markdown page against R2 (Links) using the shared build parser and link resolver. */
export async function checkR2Links(options: R2Options): Promise<GradeRuleResult> {
  const { file, source, contentDir, repoRoot } = options;
  const findings: GradeFinding[] = [];
  const absContentDir = join(repoRoot, contentDir);
  const absFile = join(repoRoot, file);
  const currentKey = file.startsWith(`${contentDir}/`)
    ? pageKey(file.slice(contentDir.length + 1))
    : pageKey(file);

  const plannedPath = join(absContentDir, '_data/planned-pages.json');
  const plannedRel = `${contentDir}/_data/planned-pages.json`;
  let planned: Record<string, string> = {};
  let plannedRaw = '';
  try {
    plannedRaw = await Deno.readTextFile(plannedPath);
    planned = JSON.parse(plannedRaw) as Record<string, string>;
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }

  const pagesMap = await listContentPages(absContentDir);
  pagesMap.set(currentKey, absFile);

  const root = parseBody(source);
  const anchorCache = new Map<string, Set<string>>();
  const ownAnchors = new Set<string>();
  visit(root.children, (node) => {
    if (node.type === 'heading') {
      const id = headingId(node);
      if (id) ownAnchors.add(id);
    }
  });
  anchorCache.set(currentKey, ownAnchors);

  // Record raw internal links before resolveLinks rewrites node.url.
  interface RawLink {
    readonly url: string;
    readonly line: number;
  }
  const rawLinks: RawLink[] = [];
  visit(root.children, (node) => {
    if (node.type !== 'link') return;
    if (/^(?:https?:|mailto:|tel:)/i.test(node.url)) return;
    rawLinks.push({ url: node.url, line: lineOf(node) });
  });

  // Run the exact shared `resolveLinks` pass from `apps/docs/content/links.ts`.
  const dummyFrontMatter = {
    type: 'guide' as const,
    title: 'page',
    status: 'shipped' as const,
    task: 'task',
    when: 'when',
    commands: [],
    symbols: [],
    touches: [{ path: 'file', ownership: 'yours' as const }],
  };
  const pageList: Page[] = [
    {
      key: currentKey,
      file,
      frontMatter: dummyFrontMatter,
      blocks: [{ role: 'body', notes: {}, nodes: root.children }],
      replaces: [],
    },
  ];
  for (const [key, fullPath] of pagesMap) {
    if (key === currentKey) continue;
    pageList.push({
      key,
      file: relative(repoRoot, fullPath).replaceAll('\\', '/'),
      frontMatter: dummyFrontMatter,
      blocks: [],
      replaces: [],
    });
  }

  const linkProblems = new Problems();
  resolveLinks(pageList, {
    baseUrl: 'https://rickylabs.github.io/netscript/next/preview/',
    contentDir,
    currentSiteUrl: 'https://rickylabs.github.io/netscript/next/',
    coverage: [],
    planned,
    plannedFile: plannedRel,
    plannedLine: (key) => plannedRaw.split('\n').findIndex((l) => l.includes(`"${key}":`)) + 1 || 1,
    problems: linkProblems,
  });

  for (const problem of linkProblems.all()) {
    // Only surface planned-page collision if it concerns the current page, plus all link errors on this page.
    if (problem.file === file || problem.message.includes(`"${currentKey}"`)) {
      findings.push({ file: problem.file, line: problem.line, message: problem.message });
    }
  }

  async function anchorsForKey(key: string): Promise<Set<string>> {
    const cached = anchorCache.get(key);
    if (cached) return cached;
    const targetPath = pagesMap.get(key);
    if (!targetPath) return new Set();
    const text = await Deno.readTextFile(targetPath);
    const anchors = headingAnchorsOf(text);
    anchorCache.set(key, anchors);
    return anchors;
  }

  // Verify #anchor fragments on same-file, target written pages, and available planned fallbacks.
  for (const { url, line } of rawLinks) {
    const hashIdx = url.indexOf('#');
    if (hashIdx < 0) continue;
    const target = url.slice(0, hashIdx);
    const anchor = url.slice(hashIdx + 1);
    if (!anchor) continue;

    if (target === '') {
      if (!ownAnchors.has(anchor)) {
        findings.push({
          file,
          line,
          message: `The anchor "#${anchor}" does not match any heading on this page. ` +
            'Correct the fragment or add the heading.',
        });
      }
      continue;
    }

    const relFromContent = file.startsWith(`${contentDir}/`)
      ? file.slice(contentDir.length + 1)
      : file;
    const key = target.endsWith('.md') && !target.startsWith('/')
      ? pageKey(join(dirname(relFromContent), target).replaceAll('\\', '/'))
      : pageKey(target);

    if (pagesMap.has(key)) {
      const targetAnchors = await anchorsForKey(key);
      if (!targetAnchors.has(anchor)) {
        findings.push({
          file,
          line,
          message: `The anchor "#${anchor}" in "${url}" does not match any heading on "${key}". ` +
            'Correct the fragment or add the heading.',
        });
      }
      continue;
    }

    if (Object.hasOwn(planned, key)) {
      const fallbackPath = await resolveFallbackMarkdownPath(repoRoot, planned[key]!);
      if (fallbackPath) {
        const fallbackAnchors = headingAnchorsOf(await Deno.readTextFile(fallbackPath));
        if (!fallbackAnchors.has(anchor)) {
          findings.push({
            file,
            line,
            message: `The anchor "#${anchor}" in "${url}" does not match any heading on the ` +
              `planned fallback "${planned[key]}". Correct the fragment or update ${plannedRel}.`,
          });
        }
      }
    }
  }

  return {
    rule: 'R2',
    name: 'Links',
    status: findings.length > 0 ? 'FAIL' : 'PASS',
    summary: findings.length > 0
      ? `${findings.length} unresolved link or anchor error${
        findings.length === 1 ? '' : 's'
      } across ${rawLinks.length} links`
      : `${rawLinks.length} internal link${rawLinks.length === 1 ? '' : 's'} resolved`,
    findings,
  };
}
