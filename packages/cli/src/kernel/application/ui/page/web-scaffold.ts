import { DESIGN_GUIDANCE } from '../../../assets/design-guidance.generated.ts';
import { dirname, resolve } from '@std/path';
import { cleanUiPagePath } from './page-path.ts';
import { navigationLabel, planNavigationRegistration } from './app-navigation.ts';
import type { FileSystemPort } from '../../../ports/file-system-port.ts';
import { selectClientBinding } from '../../resource-slice/selection/client-selector.ts';
import { GENERATED_LINE_WIDTH } from './query-result-template.ts';
import {
  renderUiIsland,
  renderUiPage,
  uiPagePaths,
  type UiPageTemplateContext,
  type UiPageTemplateFiles,
} from './page-templates.ts';
export type UiGeneratedFileRole =
  | 'page'
  | 'query-loader'
  | 'island'
  | 'route-registration'
  | 'navigation-registration';
/** Roles that edit an existing app-owned module instead of creating a new file. */
export const UI_REGISTRATION_ROLES: ReadonlySet<UiGeneratedFileRole> = new Set([
  'route-registration',
  'navigation-registration',
]);
export type UiGeneratedFile = Readonly<{
  path: string;
  content: string;
  role: UiGeneratedFileRole;
}>;
/** Planned files plus the follow-up guidance the CLI prints after them. */
export type UiScaffoldResult = Readonly<{
  files: readonly UiGeneratedFile[];
  nextSteps: readonly string[];
}>;
type WriteOptions = Readonly<{ force?: boolean; dryRun?: boolean }>;
export interface UiPageScaffoldInput extends WriteOptions {
  readonly projectRoot: string;
  readonly path: string;
  readonly route?: string;
  readonly island?: boolean;
  readonly client?: string;
  /**
   * Top-bar link: a label or `true` links the page, `false` skips it, and `undefined` links
   * top-level pages only.
   */
  readonly nav?: boolean | string;
}
/** Where every scaffolded page gets its frame and theme; printed after `ui:add page`. */
const PAGE_FRAME_GUIDANCE = [
  'The page renders inside the app chrome from routes/_layout.tsx; navigation.ts lists the top-bar links, and chromelessRoutePrefixes opts a route out.',
  `Theme every page at once: switch the preset with \`netscript ui:apply --preset <id>\`, or alias roles in \`tokens/semantic.tokens.json\`, register \`"override": "tokens/semantic.tokens.json"\` in \`tokens.config.json\` when it exists, then run \`netscript tokens build\`; see MCP get_doc \`${DESIGN_GUIDANCE.themeGuideSlug}\`.`,
] as const;
export interface UiIslandScaffoldInput extends WriteOptions {
  readonly projectRoot: string;
  readonly name: string;
  readonly query?: boolean;
  readonly client?: string;
}
/** Every file `ui:add page` would write, with the context its page templates rendered from. */
export interface UiPagePlan extends UiScaffoldResult {
  readonly context: UiPageTemplateContext;
}

/** Plan a page scaffold without touching disk: resolve its binding and render every file. */
export async function planUiPage(
  input: Omit<UiPageScaffoldInput, keyof WriteOptions>,
  fs: FileSystemPort,
): Promise<UiPagePlan> {
  const segment = cleanUiPagePath(input.path);
  const routeId = cleanRouteId(input.route ?? segment.replaceAll('/', '.'));
  const lastSegment = segment.split('/').at(-1) ?? 'page';
  const title = navigationLabel(lastSegment);
  const binding = input.island
    ? await selectClientBinding(input.projectRoot, fs, input.client)
    : undefined;
  const context: UiPageTemplateContext = {
    dir: resolve(input.projectRoot, 'routes', segment),
    name: pascalCase(lastSegment),
    title,
    routeId,
    ...(binding ? { binding } : {}),
  };
  const files = uiPageFiles(context, renderUiPage(context));
  files.push(await routeRegistration(input.projectRoot, segment, routeId, fs));
  const navigation = await planNavigationRegistration(
    { projectRoot: input.projectRoot, segment, routeId, title, nav: input.nav },
    fs,
  );
  if (navigation.edit) files.push({ ...navigation.edit, role: 'navigation-registration' });
  return { context, files, nextSteps: [...PAGE_FRAME_GUIDANCE, ...navigation.nextSteps] };
}

/** Place one template generation's rendered page files at their generator-owned paths. */
export function uiPageFiles(
  context: UiPageTemplateContext,
  rendered: UiPageTemplateFiles,
): UiGeneratedFile[] {
  const paths = uiPagePaths(context);
  const files: UiGeneratedFile[] = [{ path: paths.page, content: rendered.page, role: 'page' }];
  if (rendered.loader !== undefined) {
    files.push({ path: paths.loader, content: rendered.loader, role: 'query-loader' });
  }
  if (rendered.island !== undefined) {
    files.push({ path: paths.island, content: rendered.island, role: 'island' });
  }
  return files;
}

export async function scaffoldUiPage(
  input: UiPageScaffoldInput,
  fs: FileSystemPort,
): Promise<UiScaffoldResult> {
  const { files, nextSteps } = await planUiPage(input, fs);
  await applyPlan(files, input, fs);
  return { files, nextSteps };
}
export async function scaffoldUiIsland(
  input: UiIslandScaffoldInput,
  fs: FileSystemPort,
): Promise<UiScaffoldResult> {
  const name = pascalCase(input.name);
  const binding = input.query
    ? await selectClientBinding(input.projectRoot, fs, input.client)
    : undefined;
  const path = resolve(input.projectRoot, 'routes', '(_islands)', `${name}.tsx`);
  const content = renderUiIsland(path, name, binding);
  const files: UiGeneratedFile[] = [{ path, content, role: 'island' }];
  await applyPlan(files, input, fs);
  return { files, nextSteps: [] };
}
async function applyPlan(
  files: readonly UiGeneratedFile[],
  options: WriteOptions,
  fs: FileSystemPort,
): Promise<void> {
  if (!options.force) {
    for (const file of files) {
      if (!UI_REGISTRATION_ROLES.has(file.role) && await fs.exists(file.path)) {
        throw new Error(`Refusing to overwrite existing file: ${file.path}`);
      }
    }
  }
  if (options.dryRun) return;
  for (const file of files) {
    await fs.createDir(dirname(file.path));
    await fs.writeFile(file.path, file.content);
  }
}
async function routeRegistration(
  root: string,
  segment: string,
  routeId: string,
  fs: FileSystemPort,
): Promise<UiGeneratedFile> {
  const path = resolve(root, 'router.ts');
  if (!await fs.exists(path)) {
    throw new Error(`Cannot register page route: missing ${path}`);
  }
  const source = await fs.readFile(path);
  const start = source.indexOf('export const appRoutes = {');
  const end = source.indexOf('\n} as const;', start);
  if (start < 0 || end < 0 || !source.includes('createRouteReference')) {
    throw new Error(
      `Cannot register page route in ${path}: unsupported appRoutes declaration`,
    );
  }
  const block = source.slice(start, end);
  const escapedRoute = routeId.replaceAll('.', '\\.');
  const exact = new RegExp(
    `createRouteReference\\(\\s*(['"])/${segment}\\1\\s*,\\s*\\{\\s*id\\s*:\\s*(['"])${escapedRoute}\\2\\s*[,}]`,
  ).test(block);
  const existingKey = new RegExp(`(?:['"]${escapedRoute}['"]|\\b${escapedRoute})\\s*:`);
  const existingPath = new RegExp(`createRouteReference\\(\\s*(['"])/${segment}\\1\\s*[,)]`);
  if (!exact && (existingKey.test(block) || existingPath.test(block))) {
    throw new Error(
      `Cannot register '${routeId}' in ${path}: route id or path already exists`,
    );
  }
  const entry = routeEntry(segment, routeId);
  const content = exact ? source : source.slice(0, end) + '\n' + entry + source.slice(end + 1);
  return { path, content, role: 'route-registration' };
}
/**
 * One `appRoutes` entry, laid out the way the generated workspace's `deno fmt` lays it out, so a
 * long page name never fails its `fmt --check`.
 */
function routeEntry(segment: string, routeId: string): string {
  const key = `  '${routeId}':`;
  const path = `'/${segment}'`;
  const options = `{ id: '${routeId}', kind: 'page' }`;
  const single = `${key} createRouteReference(${path}, ${options}),`;
  if (single.length <= GENERATED_LINE_WIDTH) return `${single}\n`;
  const hanging = `${key} createRouteReference(${path}, {`;
  if (hanging.length <= GENERATED_LINE_WIDTH) {
    return `${hanging}\n    id: '${routeId}',\n    kind: 'page',\n  }),\n`;
  }
  // One argument per line; the value moves below its key when even the call opening overflows.
  const inline = `${key} createRouteReference(`.length <= GENERATED_LINE_WIDTH;
  const indent = inline ? '  ' : '    ';
  const opening = inline
    ? `${key} createRouteReference(`
    : `${key}\n${indent}createRouteReference(`;
  const argument = `${indent}  `;
  const object = `${argument}${options},`;
  const objectArgument = object.length <= GENERATED_LINE_WIDTH
    ? `${object}\n`
    : `${argument}{\n${argument}  id: '${routeId}',\n${argument}  kind: 'page',\n${argument}},\n`;
  return `${opening}\n${argument}${path},\n${objectArgument}${indent}),\n`;
}
function cleanRouteId(id: string): string {
  if (!/^[\w][\w.-]*$/.test(id)) throw new Error(`Invalid route id: ${id}`);
  return id;
}
function pascalCase(value: string): string {
  const result = value.replace(
    /(^|[-_\s/]+)([\w])/g,
    (_m, _s, c: string) => c.toUpperCase(),
  )
    .replace(/[^a-zA-Z0-9]/g, '');
  if (!result) throw new Error(`Invalid generated name: ${value}`);
  return /^\d/.test(result) ? `Ui${result}` : result;
}
