/** R2 Links: verify every page key, relative link, and heading anchor resolves. */
import { dirname, join, relative } from 'jsr:@std/path@^1';
import { pageKey } from '../../../../apps/docs/content/links.ts';
import type { GradeFinding, GradeRuleResult } from './types.ts';

export interface R2Options {
  readonly file: string;
  readonly source: string;
  readonly contentDir: string;
  readonly repoRoot: string;
}

/** Compute heading anchor IDs matching `apps/docs/content/page.ts` (`nameHeadings`). */
export function headingAnchorsOf(markdown: string): Set<string> {
  const anchors = new Set<string>();
  const used = new Map<string, number>();
  let fence = '';
  let inFrontMatter = false;
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (i === 0 && line === '---') {
      inFrontMatter = true;
      continue;
    }
    if (inFrontMatter) {
      if (line === '---') inFrontMatter = false;
      continue;
    }
    if (!fence) {
      const open = /^\s*(`{3,}|~{3,})/.exec(line);
      if (open) {
        fence = open[1];
        continue;
      }
      const heading = /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
      if (!heading) continue;
      const title = heading[1]
        .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/[`*_~]/g, '');
      const name = title
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s-]/gu, '')
        .trim()
        .replace(/\s+/g, '-');
      if (!name) continue;
      const count = used.get(name) ?? 0;
      used.set(name, count + 1);
      anchors.add(count ? `${name}-${count}` : name);
      continue;
    }
    if (new RegExp(`^\\s*${fence[0]}{${fence.length},}\\s*$`).test(line)) fence = '';
  }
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

/** Grade one Markdown page against R2 (Links). */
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

  if (Object.hasOwn(planned, currentKey)) {
    const line = plannedRaw.split('\n').findIndex((l) => l.includes(`"${currentKey}":`)) + 1 || 1;
    findings.push({
      file: plannedRel,
      line,
      message: `The planned page "${currentKey}" has a Markdown file now. Remove its entry here.`,
    });
  }

  const pages = await listContentPages(absContentDir);
  pages.set(currentKey, absFile);
  const anchorCache = new Map<string, Set<string>>();
  anchorCache.set(currentKey, headingAnchorsOf(source));

  async function anchorsForKey(key: string): Promise<Set<string>> {
    const cached = anchorCache.get(key);
    if (cached) return cached;
    const path = pages.get(key);
    if (!path) return new Set();
    const text = await Deno.readTextFile(path);
    const anchors = headingAnchorsOf(text);
    anchorCache.set(key, anchors);
    return anchors;
  }

  const lines = source.replace(/\r\n/g, '\n').split('\n');
  let fence = '';
  let inFrontMatter = false;
  let checkedLinks = 0;

  // Match Markdown links [label](url) while skipping image syntax ![alt](url).
  const linkRe = /(?<!!)\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (i === 0 && line === '---') {
      inFrontMatter = true;
      continue;
    }
    if (inFrontMatter) {
      if (line === '---') inFrontMatter = false;
      continue;
    }
    if (!fence) {
      const open = /^\s*(`{3,}|~{3,})/.exec(line);
      if (open) {
        fence = open[1];
        continue;
      }
      // Blank inline code spans before scanning links on this line.
      const withoutCode = line.replace(/`[^`]*`/g, (m) => ' '.repeat(m.length));
      linkRe.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = linkRe.exec(withoutCode)) !== null) {
        const url = match[1];
        if (/^(?:https?:|mailto:|tel:)/i.test(url)) continue;
        checkedLinks++;
        const hashIdx = url.indexOf('#');
        const target = hashIdx >= 0 ? url.slice(0, hashIdx) : url;
        const anchor = hashIdx >= 0 ? url.slice(hashIdx + 1) : '';

        if (target === '') {
          if (anchor) {
            const ownAnchors = await anchorsForKey(currentKey);
            if (!ownAnchors.has(anchor)) {
              findings.push({
                file,
                line: i + 1,
                message: `The anchor "#${anchor}" does not match any heading on this page. ` +
                  'Correct the fragment or add the heading.',
              });
            }
          }
          continue;
        }

        const key = target.endsWith('.md') && !target.startsWith('/')
          ? pageKey(join(dirname(relative(contentDir, file)), target).replaceAll('\\', '/'))
          : pageKey(target);

        const existsAsPage = pages.has(key);
        const existsAsPlanned = Object.hasOwn(planned, key);
        if (!existsAsPage && !existsAsPlanned) {
          findings.push({
            file,
            line: i + 1,
            message:
              `The link "${url}" leads to no page. Correct it, or add "${key}" to ${plannedRel}.`,
          });
          continue;
        }

        if (anchor && existsAsPage) {
          const targetAnchors = await anchorsForKey(key);
          if (!targetAnchors.has(anchor)) {
            findings.push({
              file,
              line: i + 1,
              message:
                `The anchor "#${anchor}" in "${url}" does not match any heading on "${key}". ` +
                'Correct the fragment or add the heading.',
            });
          }
        }
      }
      continue;
    }
    if (new RegExp(`^\\s*${fence[0]}{${fence.length},}\\s*$`).test(line)) fence = '';
  }

  return {
    rule: 'R2',
    name: 'Links',
    status: findings.length > 0 ? 'FAIL' : 'PASS',
    summary: findings.length > 0
      ? `${findings.length} unresolved link or anchor error${
        findings.length === 1 ? '' : 's'
      } across ${checkedLinks} links`
      : `${checkedLinks} internal link${checkedLinks === 1 ? '' : 's'} resolved`,
    findings,
  };
}
