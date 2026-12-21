import { missingRegistryItem } from './retired-charts.ts';
import { dirname, join, normalize, relative, resolve, toFileUrl } from '@std/path';
import { normalize as posixNormalize } from '@std/path/posix';

import type { FileSystemPort } from '../../ports/file-system-port.ts';
import {
  createPathContainment,
  type PathAlias,
  type PathContainment,
} from '../paths/path-containment.ts';
import { importEntryForDependency, mergeDenoJsonImports } from './registry-deno-json.ts';
import {
  prepareStylesAggregator,
  renderUiRegistryStyles,
  writeStylesAggregator,
} from './registry-styles.ts';

export type UiRegistryFile = {
  readonly source: string;
  readonly target: string;
};

export type UiRegistryCssContribution = {
  readonly layer?: 'base' | 'components' | 'utilities';
  readonly content: string;
};

export type UiRegistryItem = {
  readonly name: string;
  readonly kind?: string;
  readonly files: readonly UiRegistryFile[];
  readonly registryDependencies?: readonly string[];
  readonly dependencies?: readonly string[];
  readonly css?: readonly UiRegistryCssContribution[];
};

export type UiRegistryCollection = {
  readonly name: string;
  readonly items: readonly string[];
};

export type UiRegistryManifest = {
  readonly items: readonly UiRegistryItem[];
  readonly collections: readonly UiRegistryCollection[];
};

export type UiInstallDependencies = {
  readonly fs: FileSystemPort;
};

export type UiInstallInput = {
  readonly projectRoot: string;
  readonly registryRoot?: string;
  readonly names: readonly string[];
  readonly overwrite: boolean;
  /** Theme item that satisfies theme dependencies; defaults to the registry's official theme. */
  readonly theme?: string;
};

export type UiInstallResult = {
  readonly installedItems: readonly string[];
  readonly copiedFiles: readonly string[];
  readonly stylesPath: string;
  readonly denoJsonPath: string;
  readonly dependenciesMerged: readonly string[];
};

export type UiRegistryListEntry = UiRegistryItem & { readonly installed: boolean };
export type UiUpdateResult = {
  readonly updated: readonly string[];
  readonly drifted: readonly string[];
};

type PlannedFile = {
  readonly source: string;
  readonly target: string;
};

/** Registry target aliases; the shared resolver expands them and keeps each target inside its alias. */
const TARGET_ALIASES: readonly PathAlias[] = [
  ['@ui/', 'components/ui/'],
  ['@islands/', 'islands/ui/'],
  ['@assets/', 'assets/'],
  ['@lib/', 'lib/'],
  ['~/', ''],
];

export const DEFAULT_UI_INIT_ITEMS: readonly string[] = [
  'foundation',
  'floating-styles',
  'control-props',
];

export async function installUiRegistryItems(
  input: UiInstallInput,
  dependencies: UiInstallDependencies,
): Promise<UiInstallResult> {
  const { freshUiRegistryManifest } = await import('@netscript/fresh-ui/registry');
  const registry = input.registryRoot === undefined
    ? undefined
    : await createPathContainment(input.registryRoot, { fs: dependencies.fs });
  const registryRoot = registry?.root.path;
  const project = await createPathContainment(input.projectRoot, {
    fs: dependencies.fs,
    aliases: TARGET_ALIASES,
  });
  const manifest = registryRoot === undefined
    ? freshUiRegistryManifest
    : await loadRegistryManifest(registryRoot);
  const registryContent = registryRoot === undefined
    ? (await import('@netscript/fresh-ui/registry')).FRESH_UI_REGISTRY_CONTENT
    : undefined;
  const items = resolveRegistryItems(manifest, input.names, input.theme);
  // Every source and target, the stylesheet aggregator, its theme source and deno.json included, is
  // resolved before the first write, so one escaping path writes nothing.
  const plannedFiles = await planFiles(registry, project, items);
  const styles = await prepareStylesAggregator({
    registry,
    registryContent,
    project,
    manifest,
    items,
    fs: dependencies.fs,
  });
  const denoJson = await project.resolve('deno.json');
  const sourceToTarget = new Map(plannedFiles.map((file) => [normalize(file.source), file.target]));
  const copiedFiles: string[] = [];

  for (const file of plannedFiles) {
    if (!input.overwrite && await dependencies.fs.exists(file.target)) {
      continue;
    }
    const content = registryContent
      ? readRegistryContent(registryContent, file.source)
      : await dependencies.fs.readFile(file.source);
    const next = isTypeScriptLike(file.source)
      ? rewriteRegistryImports(content, file.source, file.target, registryRoot, sourceToTarget)
      : content;
    await dependencies.fs.writeFile(file.target, next);
    copiedFiles.push(file.target);
  }

  const stylesPath = await writeStylesAggregator(styles, items, dependencies.fs);
  const mergeResult = await mergeDenoJsonImports(denoJson, items, dependencies.fs);

  return {
    installedItems: items.map((item) => item.name),
    copiedFiles,
    stylesPath,
    denoJsonPath: mergeResult.path,
    dependenciesMerged: mergeResult.added,
  };
}

/** List target-file install state, optionally including partial copies for legacy restoration. */
export async function listUiRegistryItems(
  projectRootInput: string,
  fs: FileSystemPort,
  options: { readonly includePartial?: boolean } = {},
): Promise<
  {
    readonly items: readonly UiRegistryListEntry[];
    readonly collections: readonly UiRegistryCollection[];
  }
> {
  const { freshUiRegistryManifest } = await import('@netscript/fresh-ui/registry');
  const project = await createPathContainment(projectRootInput, { fs, aliases: TARGET_ALIASES });
  const items = await Promise.all(freshUiRegistryManifest.items.map(async (item) => {
    const present = await Promise.all(
      item.files.map(async (file) => fs.exists((await project.resolve(file.target)).path)),
    );
    return {
      ...item,
      installed: item.files.length > 0 &&
        (options.includePartial ? present.some(Boolean) : present.every(Boolean)),
    };
  }));
  return { items, collections: freshUiRegistryManifest.collections };
}

/** Update missing/unchanged registry files while reporting locally edited files as drift. */
export async function updateUiRegistryItems(
  projectRootInput: string,
  names: readonly string[],
  fs: FileSystemPort,
): Promise<UiUpdateResult> {
  const { freshUiRegistryManifest, FRESH_UI_REGISTRY_CONTENT } = await import(
    '@netscript/fresh-ui/registry'
  );
  const project = await createPathContainment(projectRootInput, { fs, aliases: TARGET_ALIASES });
  const selected = names.length
    ? resolveRegistryItems(freshUiRegistryManifest, names)
    : (await listUiRegistryItems(project.root.path, fs)).items.filter((item) => item.installed);
  const updated: string[] = [];
  const drifted: string[] = [];
  const plannedFiles = await planFiles(undefined, project, selected);
  const sourceToTarget = new Map(
    plannedFiles.map((entry) => [normalize(entry.source), entry.target]),
  );
  for (const file of plannedFiles) {
    const desired = rewriteRegistryImports(
      readRegistryContent(FRESH_UI_REGISTRY_CONTENT, file.source),
      file.source,
      file.target,
      undefined,
      sourceToTarget,
    );
    if (!await fs.exists(file.target)) {
      await fs.writeFile(file.target, desired);
      updated.push(file.target);
    } else if (await fs.readFile(file.target) !== desired) drifted.push(file.target);
  }
  return { updated, drifted };
}

/** Remove an installed registry item and prune dependency imports it contributed. */
export async function removeUiRegistryItem(
  projectRootInput: string,
  name: string,
  fs: FileSystemPort,
): Promise<readonly string[]> {
  const { freshUiRegistryManifest } = await import('@netscript/fresh-ui/registry');
  const project = await createPathContainment(projectRootInput, { fs, aliases: TARGET_ALIASES });
  const projectRoot = project.root.path;
  const item = freshUiRegistryManifest.items.find((candidate) => candidate.name === name);
  if (!item) throw new Error(`Unknown Fresh UI registry item: ${name}`);
  // Locate every copy up front: a target that escapes the project refuses the removal outright.
  const located = await Promise.all(freshUiRegistryManifest.items.map(async (entry) => ({
    name: entry.name,
    registryDependencies: entry.registryDependencies,
    files: await Promise.all(
      entry.files.map(async (file) => (await project.resolve(file.target)).path),
    ),
  })));
  // Without a lock, the copies on disk are the only record of declared composition seams. A
  // partially copied dependent still imports this item, so any surviving file it owns blocks.
  const dependents = await survivingRegistryDependents(
    located,
    name,
    (path) => path,
    (path) => fs.exists(path),
  );
  if (dependents.length) {
    throw new Error(`Registry item is still required by: ${dependents.join(', ')}`);
  }
  // The stylesheet and deno.json are resolved with the copies, before the first delete.
  const stylesPath = (await project.resolve('@assets/styles.css')).path;
  const denoJsonPath = (await project.resolve('deno.json')).path;
  const removed: string[] = [];
  for (const target of located.find((entry) => entry.name === name)?.files ?? []) {
    if (await fs.exists(target)) {
      await fs.remove(target);
      removed.push(target);
    }
  }
  // Drop the stylesheet imports this item registered, unless a surviving item still uses them.
  const imports = (entry: UiRegistryItem) =>
    entry.css?.map((css) => css.content.trim()).filter((css) => css.startsWith('@import ')) ?? [];
  if (imports(item).length && await fs.exists(stylesPath)) {
    const surviving = (await listUiRegistryItems(projectRoot, fs, { includePartial: true })).items
      .filter((candidate) => candidate.name !== name && candidate.installed);
    const kept = new Set(surviving.flatMap(imports));
    const dropped = imports(item).filter((line) => !kept.has(line));
    if (dropped.length) {
      await fs.writeFile(
        stylesPath,
        renderUiRegistryStyles(await fs.readFile(stylesPath), [], dropped),
      );
    }
  }
  if (await fs.exists(denoJsonPath)) {
    const config = JSON.parse(await fs.readFile(denoJsonPath)) as {
      imports?: Record<string, string>;
    };
    const installed = (await listUiRegistryItems(projectRoot, fs)).items;
    for (const dependency of item.dependencies ?? []) {
      // Prune by the entry `ui:add` actually wrote, not by the raw specifier: two items may
      // depend on two subpaths of one package and share a single package-root import.
      const entry = importEntryForDependency(dependency);
      if (!entry) continue;
      const stillRequired = installed.some((candidate) =>
        candidate.name !== name && candidate.installed &&
        candidate.dependencies?.some((other) => importEntryForDependency(other)?.key === entry.key)
      );
      if (stillRequired) continue;
      if (config.imports?.[entry.key] === entry.value) delete config.imports[entry.key];
    }
    await fs.writeFile(denoJsonPath, `${JSON.stringify(config, null, 2)}\n`);
  }
  return removed;
}

/**
 * Registry items that declare `name` as a dependency and still have a copy on disk of a file they
 * alone own. A partial copy counts, because its surviving files may import `name`; a file shared
 * with another item cannot attribute the import, so it never counts.
 */
export async function survivingRegistryDependents<File>(
  items: readonly {
    readonly name: string;
    readonly registryDependencies?: readonly string[];
    readonly files?: readonly File[];
  }[],
  name: string,
  locate: (file: File) => string,
  exists: (path: string) => Promise<boolean>,
  include: (dependent: string) => boolean = () => true,
): Promise<string[]> {
  const owners = new Map<string, number>();
  for (const item of items) {
    for (const path of new Set((item.files ?? []).map(locate))) {
      owners.set(path, (owners.get(path) ?? 0) + 1);
    }
  }
  const dependents: string[] = [];
  for (const item of items) {
    if (item.name === name || !include(item.name)) continue;
    if (!item.registryDependencies?.includes(name)) continue;
    for (const file of item.files ?? []) {
      const path = locate(file);
      if (owners.get(path) === 1 && await exists(path)) {
        dependents.push(item.name);
        break;
      }
    }
  }
  return dependents;
}

export async function loadRegistryManifest(registryRoot: string): Promise<UiRegistryManifest> {
  const manifestUrl = registryManifestModuleUrl(registryRoot);
  const module = await import(manifestUrl) as { freshUiRegistryManifest?: UiRegistryManifest };
  if (!module.freshUiRegistryManifest) {
    throw new Error(`Fresh UI registry manifest not found at ${manifestUrl}`);
  }
  return module.freshUiRegistryManifest;
}

export function registryManifestModuleUrl(registryRoot: string): string {
  return toFileUrl(join(registryRoot, 'registry.manifest.ts')).href;
}

export function resolveRegistryItems(
  manifest: UiRegistryManifest,
  names: readonly string[],
  theme?: string,
): readonly UiRegistryItem[] {
  const byName = new Map(manifest.items.map((item) => [item.name, item]));
  const collections = new Map(manifest.collections.map((collection) => [
    collection.name,
    collection.items,
  ]));
  const themeOverride = theme === undefined ? undefined : requireThemeItem(manifest, theme);
  const resolved: UiRegistryItem[] = [];
  const visiting = new Set<string>();
  const visited = new Set<string>();

  const visitItem = (name: string): void => {
    const direct = byName.get(name);
    if (!direct) {
      throw missingRegistryItem(name, `Unknown Fresh UI registry item or collection: ${name}`);
    }
    // Theme dependencies name the official theme; an override satisfies them instead.
    const item = themeOverride !== undefined && direct.kind === 'theme' ? themeOverride : direct;
    if (visited.has(item.name)) return;
    if (visiting.has(item.name)) {
      throw new Error(`Cycle detected in Fresh UI registry dependencies at "${item.name}".`);
    }
    visiting.add(item.name);
    for (const dependency of item.registryDependencies ?? []) visitItem(dependency);
    visiting.delete(item.name);
    visited.add(item.name);
    resolved.push(item);
  };

  for (const name of names) {
    const collectionItems = collections.get(name);
    if (collectionItems) {
      for (const item of collectionItems) visitItem(item);
      continue;
    }
    visitItem(name);
  }

  return resolved;
}

async function planFiles(
  registry: PathContainment | undefined,
  project: PathContainment,
  items: readonly UiRegistryItem[],
): Promise<readonly PlannedFile[]> {
  const files = new Map<string, PlannedFile>();
  for (const item of items) {
    for (const file of item.files) {
      // Built-in sources are keys into the bundled registry content, not filesystem paths.
      const source = registry === undefined
        ? file.source
        : (await registry.resolve(file.source)).path;
      const target = (await project.resolve(file.target)).path;
      files.set(normalize(source), { source, target });
    }
  }
  return [...files.values()];
}

function isTypeScriptLike(path: string): boolean {
  return path.endsWith('.ts') || path.endsWith('.tsx');
}

/** Rewrite imports to the actual destination of each copied registry source. */
export function rewriteRegistryImports(
  content: string,
  sourceFile: string,
  targetFile: string,
  registryRoot: string | undefined,
  sourceToTarget: ReadonlyMap<string, string>,
): string {
  const rewrite = (specifier: string): string => {
    const source = resolveSpecifierSource(sourceFile, registryRoot, specifier);
    if (!source) return specifier;
    const candidates = [
      source,
      ...['.ts', '.tsx', '.js', '.jsx', '/index.ts', '/index.tsx'].map((extension) =>
        source + extension
      ),
    ];
    const mapped = candidates.map((candidate) => sourceToTarget.get(normalize(candidate))).find((
      target,
    ) => target !== undefined);
    if (!mapped) return specifier;
    return toImportSpecifier(relative(dirname(targetFile), mapped));
  };

  return content
    .replace(
      /(\bfrom\s+['"])([^'"]+)(['"])/g,
      (_match, open: string, specifier: string, close: string) =>
        open + rewrite(specifier) +
        close,
    )
    .replace(
      /(\bimport\s+['"])([^'"]+)(['"])/g,
      (_match, open: string, specifier: string, close: string) =>
        open + rewrite(specifier) +
        close,
    )
    .replace(
      /(\bimport\s*\(\s*['"])([^'"]+)(['"])/g,
      (_match, open: string, specifier: string, close: string) => open + rewrite(specifier) + close,
    );
}

function resolveSpecifierSource(
  sourceFile: string,
  registryRoot: string | undefined,
  specifier: string,
): string | undefined {
  if (specifier.startsWith('./') || specifier.startsWith('../')) {
    return registryRoot === undefined
      ? normalize(join(dirname(sourceFile), specifier))
      : resolve(dirname(sourceFile), specifier);
  }
  const packagePrefix = '@netscript/fresh-ui/';
  if (specifier.startsWith(packagePrefix)) {
    const source = specifier.slice(packagePrefix.length);
    return registryRoot === undefined ? normalize(source) : resolve(registryRoot, source);
  }
  return undefined;
}

function readRegistryContent(
  registryContent: Readonly<Record<string, string>>,
  source: string,
): string {
  const content = registryContent[posixNormalize(source)];
  if (content === undefined) {
    throw new Error(`Fresh UI registry content is missing: ${source}`);
  }
  return content;
}

function toImportSpecifier(path: string): string {
  const normalized = path.replaceAll('\\', '/');
  return normalized.startsWith('.') ? normalized : `./${normalized}`;
}

function requireThemeItem(manifest: UiRegistryManifest, name: string): UiRegistryItem {
  const item = manifest.items.find((candidate) => candidate.name === name);
  if (!item) {
    throw new Error(`Unknown Fresh UI theme: ${name}`);
  }
  if (item.kind !== 'theme') {
    throw new Error(`Fresh UI registry item "${name}" is not a theme (kind: ${item.kind}).`);
  }
  return item;
}
