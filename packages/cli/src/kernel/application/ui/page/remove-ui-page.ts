import { dirname, relative, resolve, SEPARATOR } from '@std/path';
import { cleanUiPagePath } from './page-path.ts';
import type { GeneratedSourceFormatterPort } from '../../../ports/generated-source-formatter-port.ts';
import type { FileSystemPort } from '../../../ports/file-system-port.ts';
import type { LinkInfo } from '../../../domain/core-types.ts';
import { removeScaffoldedAppRoute } from '../../resource-slice/reconcile/reconcile-app-routes.ts';
import { APP_NAVIGATION_FILE, removeNavigationEntry } from './app-navigation.ts';
import { LEGACY_UI_PAGE_GENERATIONS } from './legacy-page-templates.ts';
import {
  planUiPage,
  UI_REGISTRATION_ROLES,
  type UiGeneratedFile,
  uiPageFiles,
  uiPageOwnedPaths,
} from './web-scaffold.ts';

/** Safe removal options for an unchanged `ui:add page` scaffold. */
export interface RemoveUiPageInput {
  /** Selected Fresh application root. */
  readonly projectRoot: string;
  /** Page path relative to routes, as passed to `ui:add page`. */
  readonly path: string;
  /** Client selector for data-bound pages when selection is ambiguous. */
  readonly client?: string;
  /** Validate and report without modifying files or derived modules. */
  readonly dryRun?: boolean;
}

/** Validated removal plan, excluding unrelated authored files. */
export interface RemoveUiPageResult {
  /** Distinguish a removed page from an absent page or idempotent rerun. */
  readonly status: 'removed' | 'absent';
  /** Existing unchanged scaffold files to remove. */
  readonly files: readonly string[];
  /** Whether the page registration needs reconciliation. */
  readonly routerChanged: boolean;
  /** Whether the page's top-bar link in `navigation.ts` needs removal. */
  readonly navigationChanged: boolean;
}

type RemovalFileSystem = FileSystemPort & Required<Pick<FileSystemPort, 'lstat' | 'removeEntry'>>;

/**
 * Validate every file and plan every deletion before the first mutation. Leaf files go first,
 * then the navigation link and route registration, so an interrupted run never reads as absent.
 */
export async function removeUiPage(
  input: RemoveUiPageInput,
  fs: FileSystemPort,
  writeManifest: (appRoot: string) => Promise<unknown>,
  formatter: Pick<GeneratedSourceFormatterPort, 'formatContents'>,
): Promise<RemoveUiPageResult> {
  if (!hasLinkOperations(fs)) {
    throw new Error('Page removal requires a file system that reports symbolic links.');
  }
  const segment = cleanUiPagePath(input.path);
  const root = input.projectRoot;
  const router = resolve(root, 'router.ts');
  const navigation = resolve(root, APP_NAVIGATION_FILE);
  const owned = uiPageOwnedPaths(root, segment);
  await assertNoSymbolicLinks(
    root,
    [router, navigation, owned.page, owned.loader, owned.island],
    fs,
  );
  if (!await isFile(router, fs)) {
    throw new Error('Cannot remove page: router.ts is missing from the selected app.');
  }
  if (!await isFile(owned.page, fs)) {
    // A missing page alone does not establish ownership of orphaned files.
    const routerSource = await fs.readFile(router);
    if (new RegExp(`createRouteReference\\(\\s*(['"])/${segment}\\1\\s*[,)]`).test(routerSource)) {
      throw new Error('Refusing removal: page is missing but its registration remains.');
    }
    for (const path of [owned.page, owned.loader, owned.island]) {
      if (await linkInfo(path, fs)) {
        throw new Error(`Refusing removal: page is missing but a scaffold file remains: ${path}`);
      }
    }
    if (!input.dryRun) await writeManifest(root);
    return { status: 'absent', files: [], routerChanged: false, navigationChanged: false };
  }
  const source = await fs.readFile(owned.page);
  const route = source.match(/\.withRoute\(\s*appRoutes\[\s*['"]([\w.-]+)['"]\s*\]\s*,?\s*\)/)?.[1];
  if (!route) throw new Error('Refusing removal: page binding has diverged.');
  const island = /from\s+['"]\.\/\(_islands\)\//.test(source);
  const plan = await planUiPage(
    {
      projectRoot: root,
      path: segment,
      route,
      island,
      client: input.client,
    },
    fs,
    formatter,
  );
  const files = plan.files.filter((file) => !UI_REGISTRATION_ROLES.has(file.role));
  await assertNoSymbolicLinks(root, files.map((file) => file.path), fs);
  // Pages written by an earlier release stay removable: accept a page only when every file matches
  // one complete generation, so mixed or edited output is never deleted.
  const generations = [
    files,
    ...LEGACY_UI_PAGE_GENERATIONS.map((generation) =>
      uiPageFiles(plan.context, generation.render(plan.context))
    ),
  ];
  await assertUnchangedGeneration(files, generations, segment, fs, formatter);
  const routerSource = await fs.readFile(router);
  const reconciled = removeScaffoldedAppRoute(routerSource, segment, route);
  const navigationSource = await isFile(navigation, fs) ? await fs.readFile(navigation) : '';
  const unlinked = removeNavigationEntry(navigationSource, route);
  // Plan the page file first: once it is gone the route no longer resolves, while the remaining
  // files still make a rerun refuse instead of reporting the page absent.
  const deletions = [...files].sort((left, right) => rank(left) - rank(right))
    .map((file) => file.path);
  const directories = await emptiedDirectories(root, owned.dir, deletions, fs);
  const result: RemoveUiPageResult = {
    status: 'removed',
    files: files.map((file) => file.path),
    routerChanged: reconciled !== routerSource,
    navigationChanged: unlinked !== navigationSource,
  };
  if (input.dryRun) return result;
  // Never recursive: every entry was validated above, and authored siblings remain intact.
  for (const path of [...deletions, ...directories]) await fs.removeEntry(path);
  if (result.navigationChanged) await fs.writeFile(navigation, unlinked);
  if (result.routerChanged) await fs.writeFile(router, reconciled);
  await writeManifest(root);
  return result;
}

function hasLinkOperations(fs: FileSystemPort): fs is RemovalFileSystem {
  return typeof fs.lstat === 'function' && typeof fs.removeEntry === 'function';
}

function rank(file: UiGeneratedFile): number {
  return file.role === 'page' ? 0 : file.role === 'query-loader' ? 1 : 2;
}

/** The path's own metadata, or `undefined` when nothing (not even a dangling link) is there. */
async function linkInfo(path: string, fs: RemovalFileSystem): Promise<LinkInfo | undefined> {
  try {
    return await fs.lstat(path);
  } catch (error) {
    const absent = error instanceof Deno.errors.NotFound ||
      error instanceof Deno.errors.NotADirectory || /\bENOENT\b/.test(String(error));
    if (absent) return undefined;
    throw error;
  }
}

async function isFile(path: string, fs: RemovalFileSystem): Promise<boolean> {
  const info = await linkInfo(path, fs);
  return info?.isFile === true && !info.isSymlink;
}

/**
 * Refuse when any component of a project-relative path is a symbolic link, so validation and
 * deletion never follow a link outside the page's own directory.
 */
async function assertNoSymbolicLinks(
  root: string,
  paths: readonly string[],
  fs: RemovalFileSystem,
): Promise<void> {
  const checked = new Set<string>();
  for (const path of paths) {
    const parts = relative(root, path).split(SEPARATOR);
    if (parts[0] === '..' || parts.length === 0) {
      throw new Error(`Refusing removal: ${path} is outside the selected app.`);
    }
    let current = root;
    for (const part of parts) {
      current = resolve(current, part);
      if (checked.has(current)) continue;
      checked.add(current);
      const info = await linkInfo(current, fs);
      if (!info) break;
      if (info.isSymlink) {
        throw new Error(`Refusing removal: ${current} is a symbolic link.`);
      }
    }
  }
}

/** Directories left with no entries once `deletions` are gone, deepest first; never `routes/`. */
async function emptiedDirectories(
  root: string,
  pageDir: string,
  deletions: readonly string[],
  fs: RemovalFileSystem,
): Promise<string[]> {
  const removed = new Set(deletions);
  const directories: string[] = [];
  const empties = async (dir: string): Promise<boolean> => {
    const info = await linkInfo(dir, fs);
    if (!info?.isDirectory || info.isSymlink) return false;
    return (await fs.readDir(dir)).every((entry) => removed.has(resolve(dir, entry.name)));
  };
  for (const group of ['(_shared)', '(_islands)']) {
    const dir = resolve(pageDir, group);
    if (await empties(dir)) {
      directories.push(dir);
      removed.add(dir);
    }
  }
  const routesRoot = resolve(root, 'routes');
  for (let dir = pageDir; dir !== routesRoot && await empties(dir); dir = dirname(dir)) {
    directories.push(dir);
    removed.add(dir);
  }
  return directories;
}

/**
 * Refuse removal unless the files on disk match one generation exactly, or after `deno fmt`
 * normalization. Mismatches are normalized in one bounded batch; app files on disk are never
 * formatted. Every generation shares the same paths, so `owned` lists what must exist.
 */
async function assertUnchangedGeneration(
  owned: readonly UiGeneratedFile[],
  generations: readonly (readonly UiGeneratedFile[])[],
  segment: string,
  fs: RemovalFileSystem,
  formatter: Pick<GeneratedSourceFormatterPort, 'formatContents'>,
): Promise<void> {
  const current = new Map<string, string>();
  for (const file of owned) {
    if (!await isFile(file.path, fs)) throw divergedFile(file.path);
    const read = await fs.readFile(file.path);
    current.set(
      file.path,
      file.role === 'page' ? withoutGeneratedRouteBinding(read, segment) : read,
    );
  }
  const matches = (file: UiGeneratedFile) => current.get(file.path) === file.content;
  if (generations.some((files) => files.every(matches))) return;
  const pending = new Map<string, { readonly targetPath: string; readonly content: string }>();
  const key = (path: string, content: string) => `${path}\0${content}`;
  for (const file of generations.flat().filter((candidate) => !matches(candidate))) {
    pending.set(key(file.path, file.content), { targetPath: file.path, content: file.content });
    const read = current.get(file.path) ?? '';
    pending.set(key(file.path, read), { targetPath: file.path, content: read });
  }
  const entries = [...pending];
  const formatted = await formatter.formatContents(entries.map(([, entry]) => entry));
  const normalized = new Map(entries.map(([id], index) => [id, formatted[index]]));
  const equivalent = (file: UiGeneratedFile) =>
    matches(file) ||
    normalized.get(key(file.path, file.content)) ===
      normalized.get(key(file.path, current.get(file.path) ?? ''));
  if (generations.some((files) => files.every(equivalent))) return;
  // Name the file that differs from the closest generation, not merely from the current one.
  const score = (files: readonly UiGeneratedFile[]) => files.filter(equivalent).length;
  const closest = generations.reduce((best, files) => score(files) > score(best) ? files : best);
  throw divergedFile((closest.find((file) => !equivalent(file)) ?? closest[0]).path);
}

function divergedFile(path: string): Error {
  return new Error(`Refusing removal: scaffold file is missing or has diverged: ${path}`);
}

/**
 * Undo only the exact binding the Fresh route generator writes into an unbound page for this
 * route (`.withRoute(routes.<key>.$route)` right after `definePage()`, plus its `routes` import
 * after the last import). Any other binding stays, so the page reads as edited and is kept.
 */
function withoutGeneratedRouteBinding(source: string, segment: string): string {
  const key = [...segment.split('/').filter((part) => part !== 'index').map(routeKey), '$route'];
  const binding = `definePage()\n  .withRoute(routes.${key.join('.')})`;
  const at = source.indexOf(binding);
  const imports = [
    ...source.matchAll(/^import \{ routes \} from '[^'\n]*\.generated\/routes\.ts';\n/gm),
  ];
  if (at < 0 || source.indexOf(binding, at + 1) >= 0 || imports.length !== 1) return source;
  const line = imports[0];
  const before = source.slice(0, line.index);
  const after = source.slice(line.index + line[0].length);
  if (!/(?:^|\n)import [^\n]*;\n$/.test(before) || /^import\b/m.test(after)) return source;
  return (before + after).replace(binding, 'definePage()');
}

/** The Fresh route generator's key for one static path segment (`toCamelCase`). */
function routeKey(segment: string): string {
  const [first = '', ...rest] = segment.split(/[^A-Za-z0-9]+/).filter(Boolean);
  const value = [
    first.toLowerCase(),
    ...rest.map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1).toLowerCase()}`),
  ].join('');
  return !value ? '_' : /^[A-Za-z_$]/.test(value) ? value : `_${value}`;
}
