import { dirname, resolve } from '@std/path';
import { cleanUiPagePath } from './page-path.ts';
import type { GeneratedSourceFormatterPort } from '../../../ports/generated-source-formatter-port.ts';
import type { FileSystemPort } from '../../../ports/file-system-port.ts';
import { removeScaffoldedAppRoute } from '../../resource-slice/reconcile/reconcile-app-routes.ts';
import { APP_NAVIGATION_FILE, removeNavigationEntry } from './app-navigation.ts';
import { LEGACY_UI_PAGE_GENERATIONS } from './legacy-page-templates.ts';
import {
  planUiPage,
  UI_REGISTRATION_ROLES,
  type UiGeneratedFile,
  uiPageFiles,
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

/** Validate all scaffold files before deleting, then reconstruct derived routes. */
export async function removeUiPage(
  input: RemoveUiPageInput,
  fs: FileSystemPort,
  writeManifest: (appRoot: string) => Promise<unknown>,
  formatter: Pick<GeneratedSourceFormatterPort, 'formatContents'>,
): Promise<RemoveUiPageResult> {
  const segment = cleanUiPagePath(input.path);
  const router = resolve(input.projectRoot, 'router.ts');
  if (!await fs.exists(router)) {
    throw new Error('Cannot remove page: router.ts is missing from the selected app.');
  }
  const page = resolve(input.projectRoot, 'routes', segment, 'index.tsx');
  if (!await fs.exists(page)) {
    // A missing page alone does not establish ownership of orphaned files.
    const routerSource = await fs.readFile(
      resolve(input.projectRoot, 'router.ts'),
    );
    if (new RegExp(`createRouteReference\\(\\s*(['"])/${segment}\\1\\s*[,)]`).test(routerSource)) {
      throw new Error(
        'Refusing removal: page is missing but its registration remains.',
      );
    }
    if (!input.dryRun) await writeManifest(input.projectRoot);
    return { status: 'absent', files: [], routerChanged: false, navigationChanged: false };
  }
  const source = await fs.readFile(page);
  const route = source.match(/\.withRoute\(\s*appRoutes\[\s*['"]([\w.-]+)['"]\s*\]\s*,?\s*\)/)?.[1];
  if (!route) throw new Error('Refusing removal: page binding has diverged.');
  const island = /from\s+['"]\.\/\(_islands\)\//.test(source);
  const plan = await planUiPage({
    projectRoot: input.projectRoot,
    path: segment,
    route,
    island,
    client: input.client,
  }, fs);
  const files = plan.files.filter((file) => !UI_REGISTRATION_ROLES.has(file.role));
  // Pages written by an earlier release stay removable: accept a page only when every file matches
  // one complete generation, so mixed or edited output is never deleted.
  const generations = [
    files,
    ...LEGACY_UI_PAGE_GENERATIONS.map((generation) =>
      uiPageFiles(plan.context, generation.render(plan.context))
    ),
  ];
  await assertUnchangedGeneration(files, generations, fs, formatter);
  const routerSource = await fs.readFile(router);
  const reconciled = removeScaffoldedAppRoute(
    routerSource,
    segment,
    route,
  );
  const navigation = resolve(input.projectRoot, APP_NAVIGATION_FILE);
  const navigationSource = await fs.exists(navigation) ? await fs.readFile(navigation) : '';
  const unlinked = removeNavigationEntry(navigationSource, route);
  const result: RemoveUiPageResult = {
    status: 'removed',
    files: files.map((file) => file.path),
    routerChanged: reconciled !== routerSource,
    navigationChanged: unlinked !== navigationSource,
  };
  if (input.dryRun) return result;
  if (result.routerChanged) await fs.writeFile(router, reconciled);
  if (result.navigationChanged) await fs.writeFile(navigation, unlinked);
  for (const file of files) await fs.remove(file.path);
  // Never recursively delete a route directory: authored siblings remain intact.
  const dir = resolve(input.projectRoot, 'routes', segment);
  for (const group of ['(_shared)', '(_islands)']) {
    const path = resolve(dir, group);
    if (await fs.exists(path) && !(await fs.readDir(path)).length) {
      await fs.remove(path);
    }
  }
  const routesRoot = resolve(input.projectRoot, 'routes');
  let empty = dir;
  while (empty !== routesRoot && await fs.exists(empty) && !(await fs.readDir(empty)).length) {
    await fs.remove(empty);
    empty = dirname(empty);
  }
  await writeManifest(input.projectRoot);
  return result;
}

/**
 * Refuse removal unless the files on disk match one generation exactly, or after `deno fmt`
 * normalization. Mismatches are normalized in one bounded batch; app files on disk are never
 * formatted. Every generation shares the same paths, so `owned` lists what must exist.
 */
async function assertUnchangedGeneration(
  owned: readonly UiGeneratedFile[],
  generations: readonly (readonly UiGeneratedFile[])[],
  fs: FileSystemPort,
  formatter: Pick<GeneratedSourceFormatterPort, 'formatContents'>,
): Promise<void> {
  const current = new Map<string, string>();
  for (const file of owned) {
    if (!await fs.exists(file.path) || !(await fs.stat(file.path)).isFile) {
      throw divergedFile(file.path);
    }
    const read = await fs.readFile(file.path);
    current.set(file.path, file.role === 'page' ? withoutGeneratedRouteBinding(read) : read);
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
  const diverged = generations[0].find((file) => !equivalent(file)) ?? generations[0][0];
  throw divergedFile(diverged.path);
}

function divergedFile(path: string): Error {
  return new Error(`Refusing removal: scaffold file is missing or has diverged: ${path}`);
}

/**
 * Drop the binding the Fresh route generator adds to every page on `generate routes` / Vite
 * dev/build (`import { routes } …/.generated/routes.ts` + `.withRoute(routes.<key>.$route)`), so
 * a page counts as unchanged when only the generator touched it.
 */
function withoutGeneratedRouteBinding(source: string): string {
  return source
    .replace(/^import \{ routes \} from '[^'\n]*\.generated\/routes\.ts';\r?\n/m, '')
    .replace(/^[ \t]*\.withRoute\(routes(?:\.[\w$]+|\[(['"])[^'"\n]+\1\])*\.\$route\)\r?\n/m, '');
}
