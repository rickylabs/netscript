/** Read baseline documentation sources, ownership rules, and manifest digests. */
import { fromFileUrl, join, resolve } from 'jsr:@std/path@^1';
import {
  BASELINE_COMMIT,
  type BaselineInventory,
  type CoverageBaselineManifest,
  type CoverageOwnersConfig,
  type CoverageRow,
} from './types.ts';

const REPO_ROOT = resolve(fromFileUrl(new URL('../../../..', import.meta.url)));
const DEFAULT_OWNERS_PATH = join(REPO_ROOT, 'docs/content/_data/coverage-owners.json');

let cachedDefaultOwners: CoverageOwnersConfig | undefined;

/** Load source ownership and rendered anchor rules from `docs/content/_data/coverage-owners.json`. */
export function loadCoverageOwnersSync(
  ownersPath: string = DEFAULT_OWNERS_PATH,
): CoverageOwnersConfig {
  if (ownersPath === DEFAULT_OWNERS_PATH && cachedDefaultOwners) return cachedDefaultOwners;
  const parsed = JSON.parse(Deno.readTextFileSync(ownersPath)) as CoverageOwnersConfig;
  if (ownersPath === DEFAULT_OWNERS_PATH) cachedDefaultOwners = parsed;
  return parsed;
}

/** Known rendered anchor aliases from `docs/content/_data/coverage-owners.json`. */
export const TEMPLATE_RENDERED_ANCHORS: Readonly<Record<string, readonly string[]>> =
  loadCoverageOwnersSync().renderedAnchors;

/** Assign the initial owning group (0 to 13) for a baseline file under `docs/site/`. */
export function groupForSource(
  source: string,
  owners: CoverageOwnersConfig = loadCoverageOwnersSync(),
): number {
  const file = source.split('#', 1)[0]!;
  if (Object.hasOwn(owners.fileGroups, file)) return owners.fileGroups[file]!;
  for (const rule of owners.prefixGroups) {
    if (file.startsWith(rule.prefix)) return rule.group;
  }
  throw new Error(
    `docs/site/${file}:1 No group rule matches "${file}". Add an entry to docs/content/_data/coverage-owners.json.`,
  );
}

/** Match Lume's `markdown-it-anchor` slugify function in `docs/site/_config.ts`. */
export function slugifyBaselineHeading(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .replace(/\s+/g, '-');
}

/**
 * Extract `## ` heading anchors outside fenced code blocks in source order, matching
 * `markdown-it-anchor` (`level: [1, 2, 3, 4]`) with one shared collision set across heading levels
 * and honoring explicit `{#id}` attributes.
 */
export function extractSecondLevelAnchors(
  markdown: string,
  onHeading?: (anchor: string, line: number) => void,
): string[] {
  const anchors: string[] = [];
  const used = new Set<string>();
  let fence = '';

  for (const [index, line] of markdown.split(/\r?\n/).entries()) {
    if (!fence) {
      const open = /^\s*(`{3,}|~{3,})/.exec(line);
      if (open) {
        fence = open[1]!;
        continue;
      }
      const heading = /^(#{1,4})\s+(.+?)\s*$/.exec(line);
      if (!heading) continue;
      const level = heading[1]!.length;
      const rawText = heading[2]!;
      const explicit = /\s*\{#([A-Za-z0-9_-]+)\}\s*$/.exec(rawText);
      let id: string;
      if (explicit) {
        id = explicit[1]!;
      } else {
        const base = slugifyBaselineHeading(rawText);
        if (!base) continue;
        id = base;
        let suffix = 1;
        while (used.has(id)) {
          id = `${base}-${suffix++}`;
        }
      }
      used.add(id);
      if (level === 2) {
        anchors.push(id);
        onHeading?.(id, index + 1);
      }
      continue;
    }
    const close = new RegExp(`^\\s*${fence[0]}{${fence.length},}\\s*$`);
    if (close.test(line)) fence = '';
  }

  return anchors;
}

/** Decide whether a path relative to `docs/site/` is a baseline page source. */
export function isBaselinePageSource(relativePath: string): boolean {
  const segments = relativePath.split('/');
  if (segments.some((segment) => segment.startsWith('_'))) return false;
  return relativePath.endsWith('.md') || relativePath.endsWith('.vto') ||
    relativePath.endsWith('.page.ts');
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Canonical SHA-256 of the sorted baseline source list. */
export function computeSourcesSha256(sources: readonly string[]): Promise<string> {
  const canonical = [...sources].sort().join('\n') + '\n';
  return sha256Hex(canonical);
}

/** Canonical SHA-256 of all `(source, group)` ownership pairs sorted by `source`. */
export function computeSourceGroupSha256(
  rows: ReadonlyArray<{ readonly source: string; readonly group: number }>,
): Promise<string> {
  const canonical = [...rows]
    .sort((a, b) => (a.source < b.source ? -1 : a.source > b.source ? 1 : 0))
    .map((r) => `${r.source}\t${r.group}`)
    .join('\n') + '\n';
  return sha256Hex(canonical);
}

async function runGit(repoRoot: string, args: readonly string[], commit: string): Promise<string> {
  const output = await new Deno.Command('git', {
    args: [...args],
    cwd: repoRoot,
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  if (!output.success) {
    const stderr = new TextDecoder().decode(output.stderr).trim();
    throw new Error(
      `git ${args.join(' ')} failed (${stderr || `exit ${output.code}`}). ` +
        `Fetch the baseline commit first: git fetch --depth=1 origin ${commit}`,
    );
  }
  return new TextDecoder().decode(output.stdout);
}

/** Read one frozen Markdown source without checking out the old tree. */
export function readBaselinePage(
  repoRoot: string,
  file: string,
  commit: string = BASELINE_COMMIT,
): Promise<string> {
  return runGit(repoRoot, ['show', `${commit}:docs/site/${file}`], commit);
}

/** Read all baseline page sources and second-level headings from Git at `commit`. */
export async function readBaselineInventory(
  repoRoot: string,
  commit: string = BASELINE_COMMIT,
): Promise<BaselineInventory> {
  const tree = await runGit(
    repoRoot,
    ['ls-tree', '-r', '--name-only', commit, '--', 'docs/site/'],
    commit,
  );
  const files = tree
    .split('\n')
    .filter((line) => line.startsWith('docs/site/'))
    .map((line) => line.slice('docs/site/'.length))
    .filter(isBaselinePageSource)
    .sort();

  let markdown = 0;
  let vento = 0;
  let pageTs = 0;
  let headings = 0;
  const sources: string[] = [];

  for (const file of files) {
    sources.push(file);
    if (file.endsWith('.md')) {
      markdown++;
      const text = await readBaselinePage(repoRoot, file, commit);
      const anchors = extractSecondLevelAnchors(text);
      headings += anchors.length;
      for (const anchor of anchors) sources.push(`${file}#${anchor}`);
    } else if (file.endsWith('.vto')) {
      vento++;
    } else if (file.endsWith('.page.ts')) {
      pageTs++;
    }
  }

  return { commit, files, markdown, vento, pageTs, headings, sources };
}

/** Build unmapped initial coverage rows from the baseline inventory. */
export function buildInitialCoverageRows(
  sources: readonly string[],
  owners: CoverageOwnersConfig = loadCoverageOwnersSync(),
): CoverageRow[] {
  return sources.map((source) => {
    const group = groupForSource(source, owners);
    const aliases = owners.renderedAnchors[source];
    return aliases ? { source, group, renderedAnchors: aliases } : { source, group };
  });
}

/** Read the coverage manifest embedded in `docs/content/_data/baseline.json`. */
export async function readBaselineCoverageManifest(
  repoRoot: string,
): Promise<CoverageBaselineManifest> {
  const path = join(repoRoot, 'docs/content/_data/baseline.json');
  const parsed = JSON.parse(await Deno.readTextFile(path)) as {
    coverage?: CoverageBaselineManifest;
  };
  if (!parsed.coverage?.sourcesSha256 || !parsed.coverage?.sourceGroupSha256) {
    throw new Error(
      'docs/content/_data/baseline.json:1 Missing "coverage" counts and digests. ' +
        'Run "deno task docs:coverage --verify-git" and update baseline.json.',
    );
  }
  return parsed.coverage;
}
