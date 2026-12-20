/**
 * Build and validate the documentation coverage map at `docs/content/_data/coverage.json`.
 *
 * Normal validation compares `coverage.json` against the counts and canonical checksums stored in
 * `docs/content/_data/baseline.json`, requiring no Git history (shallow-clone safe).
 * `--init` and `--verify-git` read the pinned baseline commit from Git.
 *
 * Usage:
 *   deno task docs:coverage [--group <n>] [--file <path>] [--json]
 *   deno task docs:coverage --verify-git [--commit <sha>] [--rendered-site <dir>]
 *   deno task docs:coverage --init [--out <path>] [--force]
 *
 * Exit codes: 0 = valid; 1 = validation or Git error; 2 = wrong usage.
 */
import { fromFileUrl, join, relative, resolve } from 'jsr:@std/path@^1';

/** Baseline commit of `next` from `docs/site/_plan/16-docs-engine-plan.md`. */
export const BASELINE_COMMIT = '3b6381ac211b96cfc1038aa81820c6c781ef00d2';

/** Expected counts at the baseline commit. */
export const BASELINE_COUNTS = {
  files: 243,
  markdown: 234,
  vento: 4,
  pageTs: 5,
  headings: 1555,
  rows: 1798,
} as const;

export type CoverageTargetKind = 'page' | 'reference' | 'merged' | 'dropped';

/** A row of the coverage map: where the facts of a current page or section go. */
export interface CoverageRow {
  /** Path under `docs/site/` at the baseline, with `#anchor` for a heading. */
  readonly source: string;
  /** Number of the group that owns the row (0 to 13). */
  readonly group: number;
  readonly to?: CoverageTargetKind;
  /** Address of the new page or the reference module. Not for `dropped`. */
  readonly target?: string;
  /** Required for `dropped`. */
  readonly reason?: string;
  /** Optional one-to-many rendered anchor aliases (e.g. Vento loop headings). */
  readonly renderedAnchors?: readonly string[];
}

export interface CoverageProblem {
  readonly file: string;
  readonly line: number;
  readonly message: string;
}

export interface BaselineInventory {
  readonly commit: string;
  readonly files: readonly string[];
  readonly markdown: number;
  readonly vento: number;
  readonly pageTs: number;
  readonly headings: number;
  readonly sources: readonly string[];
}

export interface CoverageBaselineManifest {
  readonly commit: string;
  readonly files: number;
  readonly markdown: number;
  readonly vento: number;
  readonly pageTs: number;
  readonly headings: number;
  readonly rows: number;
  readonly sourcesSha256: string;
  readonly sourceGroupSha256: string;
}

export interface KnownTargets {
  readonly pages: ReadonlySet<string>;
  readonly starters: ReadonlySet<string>;
  readonly components: ReadonlySet<string>;
  readonly modules: ReadonlyMap<string, ReadonlySet<string>>;
  readonly cliCommands: ReadonlySet<string>;
}

export interface CoverageValidationResult {
  readonly ok: boolean;
  readonly commit: string;
  readonly rowCount: number;
  readonly baselineCount: number;
  readonly group?: number;
  readonly mappedCount: number;
  readonly sourcesSha256: string;
  readonly sourceGroupSha256: string;
  readonly problems: readonly CoverageProblem[];
}

const VALID_KINDS = new Set<string>(['page', 'reference', 'merged', 'dropped']);
const MAX_GROUP = 13;

/** Known one-to-many rendered anchor aliases for template-expanded headings in the baseline build. */
export const TEMPLATE_RENDERED_ANCHORS: Readonly<Record<string, readonly string[]>> = {
  'how-to/index.md#-areadatatitle-areadataurl-': [
    'web-layer',
    'services-sdk',
    'background-processing',
    'durable-workflows',
    'ai',
    'data-persistence',
    'identity-access',
    'orchestration-runtime',
    'observability',
  ],
};

/** Exact file-to-group overrides used by `--init` where a file differs from its folder group. */
const FILE_GROUP_OVERRIDES: Readonly<Record<string, number>> = {
  'index.vto': 0,
  'quickstart.vto': 0,
  'web-layer/how-to/theme-your-app.md': 0,
  'background-processing/workers.md': 0,
  'explanation/durability-model.md': 0,
  'comparisons/benchmarks.page.ts': 0,
  'services-sdk/how-to/handle-sdk-errors.md': 0,
  'explanation/architecture.md': 1,
  'explanation/index.vto': 1,
  'capabilities/background-jobs.md': 1,
  'capabilities/polyglot-tasks.md': 1,
  'capabilities/triggers.md': 1,
  'durable-workflows/triggers.md': 1,
  'orchestration-runtime/how-to/outbound-webhooks.md': 1,
  'reference/workers/index.md': 1,
  'reference/plugin-workers-core/index.md': 1,
  'reference/triggers/index.md': 1,
  'reference/plugin-triggers-core/index.md': 1,
  'reference/watchers/index.md': 1,
  'capabilities/durable-sagas.md': 2,
  'capabilities/streams.md': 2,
  'capabilities/kv-queues-cron.md': 2,
  'data-persistence/kv-queues-cron.md': 2,
  'data-persistence/how-to/choose-a-queue-provider.md': 2,
  'data-persistence/how-to/queue-kv-cron.md': 2,
  'reference/sagas/index.md': 2,
  'reference/plugin-sagas-core/index.md': 2,
  'reference/streams/index.md': 2,
  'reference/plugin-streams-core/index.md': 2,
  'reference/kv/index.md': 2,
  'reference/queue/index.md': 2,
  'reference/cron/index.md': 2,
  'capabilities/fresh-ui.md': 3,
  'web-layer/fresh-ui.md': 3,
  'web-layer/how-to/customize-fresh-ui.md': 3,
  'web-layer/how-to/upgrade-tokens-v2.md': 3,
  'assets/fonts/README.md': 3,
  'reference/fresh-ui/index.md': 3,
  'reference/fresh-ui-themes/index.md': 3,
  'reference/email/index.md': 3,
  'reference/sms/index.md': 3,
  'reference/push-fcm/index.md': 3,
  'reference/push-webpush/index.md': 3,
  'reference/plugin-notifications/index.md': 3,
  'reference/plugin-notifications-core/index.md': 3,
  'background-processing/how-to/tune-worker-runtime.md': 4,
  'explanation/observability.md': 4,
  'explanation/aspire.md': 4,
  'capabilities/telemetry.md': 4,
  'capabilities/runtime-config.md': 4,
  'cli-reference.md': 4,
  'how-to/index.md': 4,
  'reference/aspire/index.md': 4,
  'reference/cli/index.md': 4,
  'reference/cli/commands.md': 4,
  'reference/config/index.md': 4,
  'reference/runtime-config/index.md': 4,
  'reference/logger/index.md': 4,
  'reference/telemetry/index.md': 4,
  'reference/telemetry/convention.md': 4,
  'reference/devtools-core/index.md': 4,
  'capabilities/ai.md': 5,
  'web-layer/how-to/customize-a2ui-and-mcp-apps.md': 5,
  'reference/ai/index.md': 5,
  'reference/ai/skills.md': 5,
  'reference/plugin-ai/index.md': 5,
  'reference/plugin-ai-core/index.md': 5,
  'capabilities/fresh-framework.md': 6,
  'reference/fresh/index.md': 6,
  'reference/fresh-runtime/index.md': 6,
  'reference/plugin-frontend-core/index.md': 6,
  'capabilities/sdk.md': 7,
  'capabilities/services.md': 7,
  'explanation/contracts.md': 7,
  'reference/contracts/index.md': 7,
  'reference/sdk/index.md': 7,
  'reference/service/index.md': 7,
  'capabilities/auth.md': 8,
  'explanation/auth-model.md': 8,
  'services-sdk/how-to/protect-an-anonymous-route.md': 8,
  'reference/auth-better-auth/index.md': 8,
  'reference/auth-kv-oauth/index.md': 8,
  'reference/auth-workos/index.md': 8,
  'reference/directory-ldap/index.md': 8,
  'reference/plugin-auth/index.md': 8,
  'reference/plugin-auth-core/index.md': 8,
  'reference/plugin-directory-core/index.md': 8,
  'capabilities/database.md': 9,
  'services-sdk/commands.md': 9,
  'services-sdk/command-compatibility.md': 9,
  'services-sdk/command-operations.md': 9,
  'services-sdk/command-relay.md': 9,
  'services-sdk/command-security.md': 9,
  'reference/database/index.md': 9,
  'reference/prisma-adapter-mysql/index.md': 9,
  'explanation/plugin-system.md': 10,
  'orchestration-runtime/how-to/add-a-plugin.md': 10,
  'orchestration-runtime/how-to/author-a-plugin.md': 10,
  'services-sdk/how-to/host-plugin-services.md': 10,
  'reference/plugin/index.md': 10,
  'ai/agent-tooling.md': 12,
  'ai/mcp.md': 12,
  'how-to/deno-lsp-code-intelligence.md': 12,
  'orchestration-runtime/how-to/deno-lsp-code-intelligence.md': 12,
  'reference/mcp/index.md': 12,
  'why.vto': 13,
  'glossary.md': 13,
  'versions.page.ts': 13,
  'capabilities/index.md': 13,
  'reference/index.md': 13,
};

/** Assign the initial owning group (0 to 13) for a baseline file under `docs/site/`. */
export function groupForSource(source: string): number {
  const file = source.split('#', 1)[0];
  if (Object.hasOwn(FILE_GROUP_OVERRIDES, file)) return FILE_GROUP_OVERRIDES[file];
  if (file.startsWith('background-processing/')) return 1;
  if (file.startsWith('durable-workflows/')) return 2;
  if (file.startsWith('design-system/')) return 3;
  if (file.startsWith('observability/') || file.startsWith('orchestration-runtime/')) return 4;
  if (file.startsWith('ai/') || file.startsWith('tutorials/chat/')) return 5;
  if (file.startsWith('web-layer/')) return 6;
  if (file.startsWith('services-sdk/')) return 7;
  if (file.startsWith('identity-access/')) return 8;
  if (file.startsWith('data-persistence/')) return 9;
  if (file.startsWith('tutorials/')) return 11;
  if (file.startsWith('comparisons/')) return 13;
  throw new Error(
    `docs/site/${file}:1 No group rule matches "${file}". Add an entry to FILE_GROUP_OVERRIDES in .llm/tools/docs/coverage.ts.`,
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
export function extractSecondLevelAnchors(markdown: string): string[] {
  const anchors: string[] = [];
  const used = new Set<string>();
  let fence = '';

  for (const line of markdown.split(/\r?\n/)) {
    if (!fence) {
      const open = /^\s*(`{3,}|~{3,})/.exec(line);
      if (open) {
        fence = open[1];
        continue;
      }
      const heading = /^(#{1,4})\s+(.+?)\s*$/.exec(line);
      if (!heading) continue;
      const level = heading[1].length;
      const rawText = heading[2];
      const explicit = /\s*\{#([A-Za-z0-9_-]+)\}\s*$/.exec(rawText);
      let id: string;
      if (explicit) {
        id = explicit[1];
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
      if (level === 2) anchors.push(id);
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
      const text = await runGit(repoRoot, ['show', `${commit}:docs/site/${file}`], commit);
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
export function buildInitialCoverageRows(sources: readonly string[]): CoverageRow[] {
  return sources.map((source) => {
    const group = groupForSource(source);
    const aliases = TEMPLATE_RENDERED_ANCHORS[source];
    return aliases ? { source, group, renderedAnchors: aliases } : { source, group };
  });
}

async function walkContentAddresses(
  root: string,
  directory: string,
  addresses: Set<string>,
): Promise<void> {
  try {
    for await (const entry of Deno.readDir(directory)) {
      if (entry.name.startsWith('_')) continue;
      const path = join(directory, entry.name);
      if (entry.isDirectory) {
        await walkContentAddresses(root, path, addresses);
      } else if (entry.isFile && entry.name.endsWith('.md')) {
        const key = relative(root, path)
          .replaceAll('\\', '/')
          .replace(/\.md$/, '')
          .replace(/(^|\/)index$/, '');
        addresses.add(key ? `/${key}/` : '/');
      }
    }
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
}

/**
 * Collect every valid target in the repository: written pages, `planned-pages.json`,
 * `planned-routes.json`, starters, Fresh UI registry items, exported package/plugin modules,
 * and CLI commands.
 */
export async function readKnownTargets(repoRoot: string): Promise<KnownTargets> {
  const pages = new Set<string>();
  const starters = new Set<string>();
  const components = new Set<string>();
  const modules = new Map<string, Set<string>>();
  const cliCommands = new Set<string>(['commands', 'plugin']);

  const contentDir = join(repoRoot, 'docs/content');

  // 1. Plan manifest: docs/content/_data/planned-routes.json
  try {
    const raw = JSON.parse(
      await Deno.readTextFile(join(contentDir, '_data/planned-routes.json')),
    ) as { routes?: string[]; starters?: string[] };
    for (const route of raw.routes ?? []) pages.add(route);
    for (const starter of raw.starters ?? []) starters.add(starter);
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }

  // 2. Planned fallback pages: docs/content/_data/planned-pages.json
  try {
    const planned = JSON.parse(
      await Deno.readTextFile(join(contentDir, '_data/planned-pages.json')),
    ) as Record<string, string>;
    for (const key of Object.keys(planned)) {
      pages.add(key ? `/${key.replace(/^\/|\/$/g, '')}/` : '/');
    }
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }

  // 3. Written Markdown pages under docs/content/
  await walkContentAddresses(contentDir, contentDir, pages);

  // 4. Fresh UI registry items (packages/fresh-ui/registry.json)
  try {
    const registry = JSON.parse(
      await Deno.readTextFile(join(repoRoot, 'packages/fresh-ui/registry.json')),
    ) as { items?: Array<{ name?: string }> };
    for (const item of registry.items ?? []) {
      if (typeof item.name === 'string' && item.name.length > 0) components.add(item.name);
    }
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }

  // 5. Workspace packages and plugins + their exported subpaths from deno.json
  for (const folder of ['packages', 'plugins']) {
    const dir = join(repoRoot, folder);
    try {
      for await (const entry of Deno.readDir(dir)) {
        if (!entry.isDirectory || entry.name.startsWith('.')) continue;
        const pkgDir = join(dir, entry.name);
        const subpaths = new Set<string>();
        let shortName = entry.name;
        try {
          const pkgJson = JSON.parse(
            await Deno.readTextFile(join(pkgDir, 'deno.json')),
          ) as { name?: string; exports?: string | Record<string, string> };
          if (typeof pkgJson.name === 'string' && pkgJson.name.startsWith('@netscript/')) {
            shortName = pkgJson.name.slice('@netscript/'.length);
          }
          if (pkgJson.exports && typeof pkgJson.exports === 'object') {
            for (const key of Object.keys(pkgJson.exports)) {
              const normalized = key.replace(/^\.\/?/, '');
              if (normalized) subpaths.add(normalized);
            }
          }
        } catch (error) {
          if (!(error instanceof Deno.errors.NotFound)) throw error;
        }
        modules.set(shortName, subpaths);
        if (shortName !== entry.name) modules.set(entry.name, subpaths);
        if (folder === 'plugins' && !shortName.startsWith('plugin-')) {
          modules.set(`plugin-${entry.name}`, subpaths);
        }
      }
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    }
  }

  // 6. CLI top-level commands from packages/cli/src/public/features/
  try {
    for await (const entry of Deno.readDir(join(repoRoot, 'packages/cli/src/public/features'))) {
      if (entry.isDirectory && !entry.name.startsWith('.')) cliCommands.add(entry.name);
    }
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }

  return { pages, starters, components, modules, cliCommands };
}

/** Decide whether a target string resolves to a valid page, starter, component, module, or command. */
export function isValidCoverageTarget(
  target: string,
  to: CoverageTargetKind,
  known: KnownTargets,
): boolean {
  const base = target.split('#', 1)[0];
  if (known.pages.has(base)) return true;

  const starterMatch = /^\/starters\/([a-z0-9-]+)\/$/.exec(base);
  if (starterMatch) return known.starters.has(starterMatch[1]!);

  const componentMatch = /^\/design-system\/components\/([a-z0-9-]+)\/$/.exec(base);
  if (componentMatch) return known.components.has(componentMatch[1]!);

  const refMatch = /^\/reference\/([a-z0-9-]+)(?:\/([a-z0-9/_-]+))?\/$/.exec(base);
  if (refMatch) {
    const pkg = refMatch[1]!;
    const subpath = refMatch[2];
    if (pkg === 'cli') {
      if (!subpath) return known.modules.has('cli');
      return known.cliCommands.has(subpath) || (known.modules.get('cli')?.has(subpath) ?? false);
    }
    const subpaths = known.modules.get(pkg);
    if (!subpaths) return false;
    return subpath === undefined ? true : subpaths.has(subpath);
  }

  if (to === 'reference') {
    const modMatch = /^@netscript\/([a-z0-9-]+)(?:\/([a-z0-9/_-]+))?$/.exec(base);
    if (modMatch) {
      const pkg = modMatch[1]!;
      const subpath = modMatch[2];
      const subpaths = known.modules.get(pkg);
      if (!subpaths) return false;
      return subpath === undefined ? true : subpaths.has(subpath);
    }
  }

  return false;
}

/** Find the 1-based line number of a `"source": "<value>"` field in a JSON file. */
export function findSourceLine(rawJson: string, source: string): number {
  const needle = `"source": ${JSON.stringify(source)}`;
  const lines = rawJson.split('\n');
  const index = lines.findIndex((line) => line.includes(needle));
  return index >= 0 ? index + 1 : 1;
}

/** Find the 1-based line number of the Nth top-level object element in a JSON array. */
function findRowLine(rawJson: string, rowIndex: number): number {
  const lines = rawJson.split('\n');
  let seen = -1;
  for (let i = 0; i < lines.length; i++) {
    if (/^\s{2}\{/.test(lines[i]!)) {
      seen++;
      if (seen === rowIndex) return i + 1;
    }
  }
  return 1;
}

/** Verify rendered anchor IDs of coverage rows against a built baseline HTML directory. */
export async function verifyRenderedAnchors(
  rows: readonly CoverageRow[],
  renderedSiteDir: string,
  file: string,
  rawJson: string,
): Promise<CoverageProblem[]> {
  const problems: CoverageProblem[] = [];
  const idCache = new Map<string, ReadonlySet<string> | null>();

  async function idsForFile(sourceFile: string): Promise<ReadonlySet<string> | null> {
    const slug = sourceFile.replace(/\.(?:md|vto|page\.ts)$/, '').replace(/(^|\/)index$/, '');
    const htmlPath = slug ? join(renderedSiteDir, slug, 'index.html') : join(
      renderedSiteDir,
      'index.html',
    );
    if (idCache.has(htmlPath)) return idCache.get(htmlPath)!;
    try {
      const html = await Deno.readTextFile(htmlPath);
      const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]!));
      idCache.set(htmlPath, ids);
      return ids;
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) {
        idCache.set(htmlPath, null);
        return null;
      }
      throw error;
    }
  }

  for (const row of rows) {
    const hash = row.source.indexOf('#');
    if (hash < 0) continue;
    const sourceFile = row.source.slice(0, hash);
    const fragment = row.source.slice(hash + 1);
    const ids = await idsForFile(sourceFile);
    if (!ids) continue;

    const anchorsToCheck = row.renderedAnchors && row.renderedAnchors.length > 0
      ? row.renderedAnchors
      : [fragment];
    for (const anchor of anchorsToCheck) {
      if (!ids.has(anchor)) {
        problems.push({
          file,
          line: findSourceLine(rawJson, row.source),
          message:
            `Rendered anchor "#${anchor}" for "${row.source}" was not found in built HTML. ` +
            'Update the anchor or add renderedAnchors matching the pinned build.',
        });
      }
    }
  }

  return problems;
}

/** Validate parsed coverage rows against baseline manifest (or Git sources), known targets, and group. */
export async function validateCoverageRows(options: {
  readonly rows: readonly unknown[];
  readonly rawJson: string;
  readonly file: string;
  readonly knownTargets: KnownTargets;
  readonly baselineSources?: readonly string[];
  readonly baselineManifest?: CoverageBaselineManifest;
  readonly group?: number;
  readonly commit?: string;
}): Promise<CoverageValidationResult> {
  const {
    rows,
    rawJson,
    file,
    knownTargets,
    baselineSources,
    baselineManifest,
    group,
    commit = baselineManifest?.commit ?? BASELINE_COMMIT,
  } = options;
  const problems: CoverageProblem[] = [];
  const baselineSet = baselineSources ? new Set(baselineSources) : undefined;
  const seenSources = new Set<string>();
  const validPairs: Array<{ source: string; group: number }> = [];
  let mappedCount = 0;

  for (let i = 0; i < rows.length; i++) {
    const raw = rows[i];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      problems.push({
        file,
        line: findRowLine(rawJson, i),
        message: `Row ${i} has value ${
          JSON.stringify(raw)
        }. Write an object with "source" and "group".`,
      });
      continue;
    }
    const row = raw as Record<string, unknown>;
    const source = typeof row.source === 'string' ? row.source : '';
    const line = source ? findSourceLine(rawJson, source) : findRowLine(rawJson, i);

    if (!source) {
      problems.push({
        file,
        line,
        message: `Row ${i} has source ${
          JSON.stringify(row.source)
        }. Set "source" to a baseline path under docs/site/.`,
      });
      continue;
    }
    if (seenSources.has(source)) {
      problems.push({
        file,
        line,
        message: `The source "${source}" appears more than once. Remove the duplicate row.`,
      });
      continue;
    }
    seenSources.add(source);

    if (baselineSet && !baselineSet.has(source)) {
      problems.push({
        file,
        line,
        message:
          `The source "${source}" is not in docs/site/ at baseline commit ${commit}. Remove this row or restore it from Git.`,
      });
    }

    const validGroup = typeof row.group === 'number' && Number.isInteger(row.group) &&
      row.group >= 0 && row.group <= MAX_GROUP;
    if (!validGroup) {
      problems.push({
        file,
        line,
        message: `The row "${source}" has group ${
          JSON.stringify(row.group)
        }. Use an integer from 0 to ${MAX_GROUP}.`,
      });
    } else {
      validPairs.push({ source, group: row.group as number });
    }

    if (row.renderedAnchors !== undefined) {
      if (
        !Array.isArray(row.renderedAnchors) ||
        row.renderedAnchors.length === 0 ||
        !row.renderedAnchors.every((a) => typeof a === 'string' && a.trim().length > 0)
      ) {
        problems.push({
          file,
          line,
          message:
            `The row "${source}" has invalid "renderedAnchors". Provide a non-empty list of anchor IDs.`,
        });
      }
    }

    const to = row.to;
    if (to !== undefined) {
      if (typeof to !== 'string' || !VALID_KINDS.has(to)) {
        problems.push({
          file,
          line,
          message: `The row "${source}" has "to" set to ${
            JSON.stringify(to)
          }. Use "page", "reference", "merged" or "dropped".`,
        });
      } else {
        mappedCount++;
        const kind = to as CoverageTargetKind;
        if (kind === 'dropped') {
          if (row.target !== undefined) {
            problems.push({
              file,
              line,
              message: `The dropped row "${source}" has target ${
                JSON.stringify(row.target)
              }. Remove "target" when "to" is "dropped".`,
            });
          }
          if (typeof row.reason !== 'string' || !row.reason.trim()) {
            problems.push({
              file,
              line,
              message: `The dropped row "${source}" has reason ${
                JSON.stringify(row.reason)
              }. Add a non-empty "reason" explaining why the content is dropped.`,
            });
          }
        } else {
          if (typeof row.target !== 'string' || !row.target.trim()) {
            problems.push({
              file,
              line,
              message: `The row "${source}" has "to" set to "${kind}" with target ${
                JSON.stringify(row.target)
              }. Set "target" to a planned page address or exported reference module.`,
            });
          } else if (!isValidCoverageTarget(row.target, kind, knownTargets)) {
            problems.push({
              file,
              line,
              message: `The row "${source}" points to unknown target "${row.target}". ` +
                'Use a written or planned route, a real starter or registry component, or an exported workspace module or CLI command.',
            });
          }
        }
      }
    } else {
      if (row.target !== undefined || row.reason !== undefined) {
        problems.push({
          file,
          line,
          message:
            `The row "${source}" sets "target" or "reason" without "to". Add "to" ("page", "reference", "merged" or "dropped") or remove the extra field.`,
        });
      }
      if (group !== undefined && row.group === group) {
        problems.push({
          file,
          line,
          message: `The group ${group} row "${source}" has no "to" mapping. ` +
            'Assign "to" and "target" (or "dropped" with a "reason") before closing the group.',
        });
      }
    }
  }

  if (baselineSources) {
    for (const source of baselineSources) {
      if (!seenSources.has(source)) {
        problems.push({
          file,
          line: 1,
          message: `The baseline source "${source}" is missing from ${file}. ` +
            'Restore the missing row without overwriting existing mappings.',
        });
      }
    }
  }

  const sourcesSha256 = await computeSourcesSha256([...seenSources]);
  const sourceGroupSha256 = await computeSourceGroupSha256(validPairs);

  if (baselineManifest) {
    if (seenSources.size !== baselineManifest.rows) {
      problems.push({
        file,
        line: 1,
        message:
          `Found ${seenSources.size} unique coverage sources, expected ${baselineManifest.rows} ` +
          `from docs/content/_data/baseline.json. Restore missing or remove extra rows without overwriting approved mappings.`,
      });
    }
    if (sourcesSha256 !== baselineManifest.sourcesSha256) {
      problems.push({
        file,
        line: 1,
        message: `Coverage source inventory digest "${sourcesSha256}" differs from baseline.json ` +
          `"${baselineManifest.sourcesSha256}". Run "deno task docs:coverage --verify-git" to pinpoint changed sources.`,
      });
    }
    if (sourceGroupSha256 !== baselineManifest.sourceGroupSha256) {
      problems.push({
        file,
        line: 1,
        message: `Coverage (source, group) ownership digest "${sourceGroupSha256}" differs from ` +
          `baseline.json "${baselineManifest.sourceGroupSha256}". Reassigning a row to another group requires updating the reviewed checksum in docs/content/_data/baseline.json.`,
      });
    }
  }

  return {
    ok: problems.length === 0,
    commit,
    rowCount: rows.length,
    baselineCount: baselineSources?.length ?? baselineManifest?.rows ?? rows.length,
    ...(group !== undefined ? { group } : {}),
    mappedCount,
    sourcesSha256,
    sourceGroupSha256,
    problems,
  };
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

function printHelp(): void {
  console.log(
    [
      'Check or initialize docs/content/_data/coverage.json.',
      '',
      'Usage:',
      '  deno task docs:coverage [--group <n>] [--file <path>] [--json]',
      '  deno task docs:coverage --verify-git [--commit <sha>] [--rendered-site <dir>]',
      '  deno task docs:coverage --init [--out <path>] [--force]',
      '',
      'Options:',
      '  --group <n>            Fail when any row in group <n> (0 to 13) has no "to" field',
      '  --file <path>          Coverage JSON file to validate (default: docs/content/_data/coverage.json)',
      '  --verify-git           Re-read docs/site/ from the pinned baseline Git commit',
      '  --rendered-site <dir>  Verify every row anchor exists in the built baseline HTML',
      '  --init                 Write an initial unmapped coverage map from the baseline commit',
      '  --out <path>           Output path for --init (default: docs/content/_data/coverage.json)',
      '  --force                Allow --init to overwrite an existing file',
      '  --commit <sha>         Baseline commit hash for --init / --verify-git',
      '  --json                 Print the result as JSON',
      '  --help, -h             Print this help',
    ].join('\n'),
  );
}

const REPO_ROOT = resolve(fromFileUrl(new URL('../../..', import.meta.url)));
const DEFAULT_FILE = 'docs/content/_data/coverage.json';

async function main(args: readonly string[]): Promise<number> {
  if (args.includes('--help') || args.includes('-h')) {
    printHelp();
    return 0;
  }

  let init = false;
  let force = false;
  let verifyGit = false;
  let json = false;
  let group: number | undefined;
  let fileArg = DEFAULT_FILE;
  let outArg = DEFAULT_FILE;
  let renderedSite: string | undefined;
  let commit = BASELINE_COMMIT;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') continue;
    if (arg === '--init') {
      init = true;
    } else if (arg === '--force') {
      force = true;
    } else if (arg === '--verify-git') {
      verifyGit = true;
    } else if (arg === '--json') {
      json = true;
    } else if (arg === '--group') {
      const value = args[++i];
      const parsed = Number(value);
      if (value === undefined || !Number.isInteger(parsed) || parsed < 0 || parsed > MAX_GROUP) {
        console.error(
          `Invalid --group value ${JSON.stringify(value)}. Pass an integer from 0 to ${MAX_GROUP}.`,
        );
        return 2;
      }
      group = parsed;
    } else if (arg === '--file') {
      const value = args[++i];
      if (!value) {
        console.error('Missing path after --file. Pass a path to a coverage JSON file.');
        return 2;
      }
      fileArg = value;
    } else if (arg === '--out') {
      const value = args[++i];
      if (!value) {
        console.error('Missing path after --out. Pass an output file path.');
        return 2;
      }
      outArg = value;
    } else if (arg === '--rendered-site') {
      const value = args[++i];
      if (!value) {
        console.error(
          'Missing directory path after --rendered-site. Pass the built baseline directory.',
        );
        return 2;
      }
      renderedSite = value;
    } else if (arg === '--commit') {
      const value = args[++i];
      if (!value) {
        console.error('Missing commit hash after --commit. Pass a Git commit hash.');
        return 2;
      }
      commit = value;
    } else {
      console.error(`Unknown option "${arg}". Run with --help to list valid options.`);
      return 2;
    }
  }

  if (init) {
    const outPath = resolve(REPO_ROOT, outArg);
    if (!force) {
      try {
        await Deno.stat(outPath);
        console.error(
          `${outArg}:1 File already exists and may contain approved group mappings. ` +
            'Pass --force to overwrite it, or write to a temporary path with --out.',
        );
        return 1;
      } catch (error) {
        if (!(error instanceof Deno.errors.NotFound)) throw error;
      }
    }
    const inventory = await readBaselineInventory(REPO_ROOT, commit);
    const rows = buildInitialCoverageRows(inventory.sources);
    await Deno.writeTextFile(outPath, JSON.stringify(rows, null, 2) + '\n');
    const [sourcesSha256, sourceGroupSha256] = await Promise.all([
      computeSourcesSha256(inventory.sources),
      computeSourceGroupSha256(rows),
    ]);
    if (json) {
      console.log(
        JSON.stringify(
          {
            ok: true,
            file: relative(REPO_ROOT, outPath).replaceAll('\\', '/'),
            commit: inventory.commit,
            files: inventory.files.length,
            markdown: inventory.markdown,
            vento: inventory.vento,
            pageTs: inventory.pageTs,
            headings: inventory.headings,
            rows: rows.length,
            sourcesSha256,
            sourceGroupSha256,
          },
          null,
          2,
        ),
      );
    } else {
      console.log(
        `Wrote ${rows.length} coverage rows (${inventory.files.length} files: ${inventory.markdown} md, ` +
          `${inventory.vento} vto, ${inventory.pageTs} page.ts; ${inventory.headings} headings) to ${outArg}.`,
      );
    }
    return 0;
  }

  const filePath = resolve(REPO_ROOT, fileArg);
  const relFile = relative(REPO_ROOT, filePath).replaceAll('\\', '/');
  let rawJson: string;
  try {
    rawJson = await Deno.readTextFile(filePath);
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) {
      console.error(
        `${relFile}:1 File not found. Restore ${relFile} from Git or initialize a new file with --init.`,
      );
      return 1;
    }
    throw error;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.error(`${relFile}:1 Invalid JSON: ${reason}. Correct the syntax and run again.`);
    return 1;
  }

  if (!Array.isArray(parsed)) {
    console.error(
      `${relFile}:1 Expected a JSON array of coverage rows. Restore the array structure.`,
    );
    return 1;
  }

  const knownTargets = await readKnownTargets(REPO_ROOT);
  let baselineSources: readonly string[] | undefined;
  let baselineManifest: CoverageBaselineManifest | undefined;

  if (verifyGit) {
    const inventory = await readBaselineInventory(REPO_ROOT, commit);
    baselineSources = inventory.sources;
  }
  baselineManifest = await readBaselineCoverageManifest(REPO_ROOT);

  const result = await validateCoverageRows({
    rows: parsed,
    rawJson,
    file: relFile,
    knownTargets,
    baselineSources,
    baselineManifest,
    group,
    commit,
  });

  const extraProblems: CoverageProblem[] = [];
  if (renderedSite) {
    extraProblems.push(
      ...await verifyRenderedAnchors(
        parsed as CoverageRow[],
        resolve(REPO_ROOT, renderedSite),
        relFile,
        rawJson,
      ),
    );
  }

  const allProblems = [...result.problems, ...extraProblems];
  const finalResult: CoverageValidationResult = {
    ...result,
    ok: allProblems.length === 0,
    problems: allProblems,
  };

  if (json) {
    console.log(JSON.stringify(finalResult, null, 2));
  } else if (finalResult.ok) {
    const scope = group !== undefined ? ` (group ${group} complete)` : '';
    const gitNote = verifyGit ? ' [verified against Git]' : '';
    console.log(
      `PASS: ${finalResult.rowCount} coverage rows match baseline ${commit.slice(0, 9)}` +
        `, ${finalResult.mappedCount} mapped${scope}${gitNote}.`,
    );
  } else {
    for (const problem of finalResult.problems.slice(0, 50)) {
      console.error(`${problem.file}:${problem.line} ${problem.message}`);
    }
    if (finalResult.problems.length > 50) {
      console.error(`... and ${finalResult.problems.length - 50} more errors.`);
    }
    console.error(
      `FAIL: ${finalResult.problems.length} coverage errors across ${finalResult.rowCount} rows.`,
    );
  }
  return finalResult.ok ? 0 : 1;
}

if (import.meta.main) {
  Deno.exit(await main(Deno.args));
}
