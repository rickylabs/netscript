import { join, relative } from '@std/path';
import {
  TOKEN_ASSET_DIR,
  TOKEN_CONFIG_FILE,
  TOKEN_PRESET_FILE,
  TOKEN_PREVIEW_PREFIX,
  TOKEN_RESOLVER_FILE,
  TOKEN_STATIC_DIR,
  TokenConfigSchema,
} from '../../domain/tokens/token-config.ts';
import type { FileSystemPort } from '../../ports/file-system-port.ts';
import type { TokenEnginePort } from '../../ports/token-engine-port.ts';
import {
  createPathContainment,
  type PathContainment,
  resolveLexicalContainedPath,
} from '../paths/path-containment.ts';

/** Collaborators shared by the app token operations. */
export interface AppTokenDependencies {
  readonly fs: FileSystemPort;
  readonly tokenEngine: TokenEnginePort;
}

/** Preview CSS uses Fresh static files; core artifacts remain app imports. */
export function tokenOutputFile(name: string): string {
  return join(name.startsWith(TOKEN_PREVIEW_PREFIX) ? TOKEN_STATIC_DIR : TOKEN_ASSET_DIR, name);
}

/** Bound configurable input paths lexically to the selected application. */
export function appTokenPath(root: string, path: string): string {
  return resolveLexicalContainedPath(root, path);
}

/** Bind the shared physical path-containment resolver to the selected Fresh application. */
export async function createTokenContainment(
  root: string,
  fs: FileSystemPort,
): Promise<PathContainment> {
  return await createPathContainment(root, { fs });
}

/** Explicit project roots must also identify an app, not a multi-app workspace. */
export async function assertTokenApp(
  root: string,
  fs: FileSystemPort,
  project?: PathContainment,
): Promise<void> {
  const containment = project ?? await createTokenContainment(root, fs);
  const denoJson = (await containment.resolve('deno.json')).path;
  const routes = (await containment.resolve('routes')).path;
  if (
    !await fs.exists(denoJson) || !await fs.exists(routes) ||
    !(await fs.stat(routes)).isDirectory
  ) throw new Error('Token commands require a Fresh app with deno.json and routes; select --app');
}

/** Missing configuration uses bundled sources; declared configuration is validated strictly. */
export async function readTokenConfig(
  root: string,
  fs: FileSystemPort,
  project?: PathContainment,
) {
  const containment = project ?? await createTokenContainment(root, fs);
  const { path } = await containment.resolve(TOKEN_CONFIG_FILE);
  return await fs.exists(path)
    ? TokenConfigSchema.parse(JSON.parse(await fs.readFile(path)))
    : undefined;
}

/**
 * Resolve the app's recorded token preset from `tokens.config.json` and `<assets>/theme-preset.json`.
 * Fails closed when both files exist and disagree; returns `undefined` when neither is present so
 * callers fall back strictly to the generated block's own preset identity.
 */
export async function resolveRecordedAppPreset(
  root: string,
  fs: FileSystemPort,
  project: PathContainment,
  assetsAlias = TOKEN_ASSET_DIR,
): Promise<string | undefined> {
  const config = await readTokenConfig(root, fs, project);
  const configPreset = config?.preset;
  const presetRelPath = `${assetsAlias}/${TOKEN_PRESET_FILE}`;
  const presetContained = await project.resolve(presetRelPath);
  let generatedPreset: string | undefined;
  if (await fs.exists(presetContained.path)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(await fs.readFile(presetContained.path));
    } catch {
      throw new Error(
        `Invalid generated ${presetRelPath}. Run netscript tokens build --preset <id> to rebuild it.`,
      );
    }
    const id = (parsed as { readonly id?: unknown } | null)?.id;
    if (typeof id !== 'string' || !id.trim()) {
      throw new Error(
        `Invalid generated ${presetRelPath}. Run netscript tokens build --preset <id> to rebuild it.`,
      );
    }
    generatedPreset = id;
  }
  if (configPreset && generatedPreset && configPreset !== generatedPreset) {
    throw new Error(
      `Preset configuration mismatch: ${TOKEN_CONFIG_FILE} specifies "${configPreset}" while ${presetRelPath} specifies "${generatedPreset}". Run \`netscript tokens build\` or \`netscript ui:apply --preset ${configPreset}\` to reconcile them.`,
    );
  }
  return configPreset ?? generatedPreset;
}

/** Load caller-owned documents; every source path is proven contained before reading. */
export async function readTokenSources(
  root: string,
  sourceRoot: string,
  fs: FileSystemPort,
  project?: PathContainment,
): Promise<Readonly<Record<string, string>>> {
  const containment = project ?? await createTokenContainment(root, fs);
  const directory = (await containment.resolve(sourceRoot)).path;
  const resolverTarget = `${
    sourceRoot.replaceAll('\\', '/').replace(/\/+$/, '')
  }/${TOKEN_RESOLVER_FILE}`;
  const resolverPath = (await containment.resolve(resolverTarget)).path;
  const documents: Record<string, string> = {
    [TOKEN_RESOLVER_FILE]: await fs.readFile(resolverPath),
  };
  for await (const entry of fs.walk(directory)) {
    if (entry.isDirectory) continue;
    const isSymlinkEntry = !entry.isFile && !entry.isDirectory;
    if (!isSymlinkEntry && !entry.path.endsWith('.json')) continue;
    const entryRelative = relative(containment.root.path, entry.path).replaceAll('\\', '/');
    const contained = await containment.resolve(entryRelative);
    if (!entry.path.endsWith('.json')) continue;
    if (isSymlinkEntry && !(await fs.stat(contained.path)).isFile) continue;
    const name = relative(directory, contained.path).replaceAll('\\', '/');
    if (name !== TOKEN_RESOLVER_FILE) documents[name] = await fs.readFile(contained.path);
  }
  return documents;
}

/** Read an explicit override even when absent, proving containment before reading. */
export async function readTokenOverride(
  root: string,
  path: string | undefined,
  fs: FileSystemPort,
  project?: PathContainment,
): Promise<string | undefined> {
  if (path === undefined) return undefined;
  const containment = project ?? await createTokenContainment(root, fs);
  return await fs.readFile((await containment.resolve(path)).path);
}
