/** Collect valid coverage targets (pages, starters, components, modules, CLI commands) and verify rendered anchors. */
import { join, relative, toFileUrl } from 'jsr:@std/path@^1';
import type { CoverageProblem, CoverageRow, CoverageTargetKind, KnownTargets } from './types.ts';
import { findSourceLine } from './validate.ts';

interface PublicCommandTreeModule {
  readonly createPublicCommandRegistry: () => {
    readonly commandNames: () => readonly string[];
  };
}

async function readRegisteredCliCommands(repoRoot: string): Promise<Set<string>> {
  const treeUrl = toFileUrl(
    join(repoRoot, 'packages/cli/src/public/features/root/public-command-tree.ts'),
  ).href;
  const mod = await import(treeUrl) as PublicCommandTreeModule;
  return new Set(mod.createPublicCommandRegistry().commandNames());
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
 * and registered public CLI commands.
 */
export async function readKnownTargets(repoRoot: string): Promise<KnownTargets> {
  const pages = new Set<string>();
  const starters = new Set<string>();
  const components = new Set<string>();
  const modules = new Map<string, Set<string>>();
  const cliCommands = await readRegisteredCliCommands(repoRoot);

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

  return { pages, starters, components, modules, cliCommands };
}

/** Decide whether a target string resolves to a valid page, starter, component, module, or command. */
export function isValidCoverageTarget(
  target: string,
  to: CoverageTargetKind,
  known: KnownTargets,
): boolean {
  const base = target.split('#', 1)[0]!;
  if (known.pages.has(base)) return true;

  const starterMatch = /^\/starters\/([a-z0-9-]+)\/$/.exec(base);
  if (starterMatch) return known.starters.has(starterMatch[1]!);

  const componentMatch = /^\/design-system\/components\/([a-z0-9-]+)\/$/.exec(base);
  if (componentMatch) return known.components.has(componentMatch[1]!);

  const cliMatch = /^\/reference\/cli\/([a-z0-9:_-]+)\/$/.exec(base);
  if (cliMatch) {
    const cmd = cliMatch[1]!;
    return known.cliCommands.has(cmd) || (known.modules.get('cli')?.has(cmd) ?? false);
  }

  const refMatch = /^\/reference\/([a-z0-9-]+)(?:\/([a-z0-9/_-]+))?\/$/.exec(base);
  if (refMatch) {
    const pkg = refMatch[1]!;
    const subpath = refMatch[2];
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
    const htmlPath = slug
      ? join(renderedSiteDir, slug, 'index.html')
      : join(renderedSiteDir, 'index.html');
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
    const hasExplicitRendered = Boolean(row.renderedAnchors && row.renderedAnchors.length > 0);
    if (hash < 0 && !hasExplicitRendered) continue;

    const sourceFile = hash >= 0 ? row.source.slice(0, hash) : row.source;
    const fragment = hash >= 0 ? row.source.slice(hash + 1) : '';
    const ids = await idsForFile(sourceFile);
    if (!ids) continue;

    const anchorsToCheck = hasExplicitRendered ? row.renderedAnchors! : [fragment];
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
