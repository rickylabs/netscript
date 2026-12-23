import { join, resolve, SEPARATOR } from '@std/path';
import { browserAuthReconciliationPaths } from '../../../../kernel/adapters/plugin/browser-auth-reconciler.ts';

import { validateResourceName } from '../../../../kernel/adapters/scaffold/workspace-writer.ts';
import { ConfigError } from '../../../../kernel/domain/errors/cli-exit-error.ts';
import type { FileSystemPort } from '../../../../kernel/ports/file-system-port.ts';
import { resolvePluginPackageSpec } from '../install/plugin-package-resolver.ts';

/** Install-owned root configuration state used for a safe three-way reversal. */
export interface PluginInstallState {
  readonly databaseSpaces?: readonly { readonly engine: string; readonly spaceId: string }[];
  readonly managedFilesAfter?: Readonly<Record<string, string | null>>;
  readonly managedFilesBefore?: Readonly<Record<string, string | null>>;
  readonly rootDenoJsonAfter?: string;
  readonly rootDenoJsonBefore?: string;
  readonly spaceIds?: readonly string[];
}

/** Fully validated, read-only plan for one plugin removal. */
export interface PluginRemovalPlan {
  readonly generatedDirs: readonly string[];
  readonly installState?: PluginInstallState;
  readonly packageSpecifier: string;
  readonly pluginDir: string;
  readonly pluginName: string;
  readonly projectRoot: string;
  readonly schemaDirs: readonly string[];
  readonly snapshotPaths: readonly string[];
}

/** Resolve every package and path needed by removal before project mutation begins. */
export async function planPluginRemoval(
  projectRoot: string,
  pluginName: string,
  explicitPackage: string | undefined,
  fs: FileSystemPort,
): Promise<PluginRemovalPlan> {
  validateResourceName(pluginName, 'plugin');
  const installed = await resolveInstalledPlugin(projectRoot, pluginName, fs);
  const packageSpecifier = resolveRemovalPackageSpecifier(
    explicitPackage ?? installed.packageSpecifier,
    pluginName,
  );
  const generatedDirs = [
    join(projectRoot, '.netscript', 'generated', pluginName),
    join(projectRoot, '.netscript', 'generated', `plugin-${pluginName}`),
  ];
  const schemaDirs = await discoverPluginSchemaDirs(
    projectRoot,
    pluginName,
    installed.installState,
    fs,
  );
  const spaceRegistryFiles = await discoverSpaceRegistryFiles(projectRoot, fs);
  const snapshotPaths = [
    join(projectRoot, 'appsettings.json'),
    join(projectRoot, 'netscript.config.ts'),
    join(projectRoot, 'deno.json'),
    join(projectRoot, 'aspire'),
    join(projectRoot, '.netscript', 'generated', 'app'),
    join(projectRoot, '.netscript', 'generated', 'devtools'),
    join(projectRoot, '.netscript', 'generated', 'frontend.handshake.json'),
    ...await browserAuthReconciliationPaths(projectRoot, fs),
    installed.pluginDir,
    ...generatedDirs,
    ...schemaDirs,
    ...spaceRegistryFiles,
  ];
  return {
    generatedDirs,
    installState: installed.installState,
    packageSpecifier,
    pluginDir: installed.pluginDir,
    pluginName,
    projectRoot,
    schemaDirs,
    snapshotPaths,
  };
}

interface InstalledPluginIdentity {
  readonly installState?: PluginInstallState;
  readonly packageSpecifier: string;
  readonly pluginDir: string;
}

async function resolveInstalledPlugin(
  projectRoot: string,
  pluginName: string,
  fs: FileSystemPort,
): Promise<InstalledPluginIdentity> {
  const candidates = [
    join(projectRoot, pluginName),
    join(projectRoot, 'plugins', pluginName),
  ];
  for (const pluginDir of candidates) {
    const manifestPath = join(pluginDir, 'scaffold.plugin.json');
    if (!await fs.exists(manifestPath)) continue;
    let value: unknown;
    try {
      value = JSON.parse(await fs.readFile(manifestPath));
    } catch (error) {
      throw removalConfigError(
        pluginName,
        `installed metadata is invalid at ${manifestPath}`,
        error,
      );
    }
    if (!isRecord(value) || typeof value.name !== 'string') {
      throw removalConfigError(
        pluginName,
        `installed metadata has no package name at ${manifestPath}`,
      );
    }
    return {
      packageSpecifier: value.name,
      pluginDir,
      installState: readInstallState(value.netscriptInstall),
    };
  }
  throw removalConfigError(
    pluginName,
    'installed scaffold.plugin.json metadata was not found; no project state was changed',
  );
}

function resolveRemovalPackageSpecifier(value: string, pluginName: string): string {
  const requested = value.trim();
  try {
    if (/^(?:jsr:)?@[^/]+\/[^/@]+(?:@[^/]+)?$/.test(requested)) {
      return requested.startsWith('jsr:') ? requested.slice('jsr:'.length) : requested;
    }
    return resolvePluginPackageSpec(requested).packageSpecifier;
  } catch (error) {
    throw removalConfigError(pluginName, `package specifier "${requested}" is invalid`, error);
  }
}

const SAFE_DATABASE_SEGMENT = /^[a-z0-9][a-z0-9_-]*$/i;
const RESERVED_PLUGIN_SPACE_IDS = new Set(['app', 'public']);

function isSafePluginSpaceSegment(segment: string): boolean {
  return SAFE_DATABASE_SEGMENT.test(segment);
}

function isContainedUnder(candidatePath: string, rootPath: string): boolean {
  const normalizedRoot = resolve(rootPath);
  const normalizedCandidate = resolve(candidatePath);
  return normalizedCandidate.startsWith(`${normalizedRoot}${SEPARATOR}`);
}

async function discoverPluginSchemaDirs(
  projectRoot: string,
  pluginName: string,
  installState: PluginInstallState | undefined,
  fs: FileSystemPort,
): Promise<readonly string[]> {
  const databaseRoot = join(projectRoot, 'database');
  if (!await fs.exists(databaseRoot)) return [];
  const paths = new Set<string>();
  const declaredSpaceIds = new Set<string>();
  for (const spaceId of installState?.spaceIds ?? []) {
    if (isSafePluginSpaceSegment(spaceId) && !RESERVED_PLUGIN_SPACE_IDS.has(spaceId)) {
      declaredSpaceIds.add(spaceId);
    }
  }
  for (const entry of installState?.databaseSpaces ?? []) {
    if (
      !isSafePluginSpaceSegment(entry.engine) ||
      !isSafePluginSpaceSegment(entry.spaceId) ||
      RESERVED_PLUGIN_SPACE_IDS.has(entry.spaceId)
    ) {
      continue;
    }
    declaredSpaceIds.add(entry.spaceId);
    const exact = join(databaseRoot, entry.engine, 'spaces', entry.spaceId);
    if (isContainedUnder(exact, databaseRoot) && await fs.exists(exact)) {
      paths.add(exact);
    }
  }
  for (const engine of await fs.readDir(databaseRoot)) {
    if (!engine.isDirectory || !isSafePluginSpaceSegment(engine.name)) continue;
    const legacy = join(databaseRoot, engine.name, 'schema', 'plugins', pluginName);
    if (isContainedUnder(legacy, databaseRoot) && await fs.exists(legacy)) paths.add(legacy);
    const spacesRoot = join(databaseRoot, engine.name, 'spaces');
    if (!await fs.exists(spacesRoot)) continue;
    for (const spaceEntry of await fs.readDir(spacesRoot)) {
      if (
        !spaceEntry.isDirectory ||
        !isSafePluginSpaceSegment(spaceEntry.name) ||
        RESERVED_PLUGIN_SPACE_IDS.has(spaceEntry.name)
      ) {
        continue;
      }
      const spaceDir = join(spacesRoot, spaceEntry.name);
      if (!isContainedUnder(spaceDir, databaseRoot)) continue;
      if (declaredSpaceIds.has(spaceEntry.name)) {
        paths.add(spaceDir);
        continue;
      }
      const ownerPath = join(spaceDir, '.owner.json');
      if (await fs.exists(ownerPath)) {
        try {
          const owner = JSON.parse(await fs.readFile(ownerPath)) as unknown;
          if (isRecord(owner) && owner.pluginName === pluginName) {
            paths.add(spaceDir);
          }
        } catch {
          // Ignore malformed ownership marker.
        }
      }
    }
  }
  return [...paths].sort();
}

async function discoverSpaceRegistryFiles(
  projectRoot: string,
  fs: FileSystemPort,
): Promise<readonly string[]> {
  const databaseRoot = join(projectRoot, 'database');
  if (!await fs.exists(databaseRoot)) return [];
  const files: string[] = [];
  for (const engine of await fs.readDir(databaseRoot)) {
    if (!engine.isDirectory) continue;
    const registryPath = join(databaseRoot, engine.name, 'spaces', 'registry.generated.ts');
    if (await fs.exists(registryPath)) files.push(registryPath);
  }
  return files;
}

function readInstallState(value: unknown): PluginInstallState | undefined {
  if (!isRecord(value)) return undefined;
  const before = typeof value.rootDenoJsonBefore === 'string'
    ? value.rootDenoJsonBefore
    : undefined;
  const after = typeof value.rootDenoJsonAfter === 'string' ? value.rootDenoJsonAfter : undefined;
  const managedFilesBefore = readNullableStringRecord(value.managedFilesBefore);
  const managedFilesAfter = readNullableStringRecord(value.managedFilesAfter);
  const spaceIds = Array.isArray(value.spaceIds) &&
      value.spaceIds.every((item) => typeof item === 'string')
    ? [...value.spaceIds] as string[]
    : undefined;
  const databaseSpaces = Array.isArray(value.databaseSpaces) &&
      value.databaseSpaces.every(
        (item) =>
          isRecord(item) && typeof item.engine === 'string' && typeof item.spaceId === 'string',
      )
    ? value.databaseSpaces.map((item) => ({
      engine: String((item as Record<string, unknown>).engine),
      spaceId: String((item as Record<string, unknown>).spaceId),
    }))
    : undefined;
  return before === undefined && after === undefined && managedFilesBefore === undefined &&
      managedFilesAfter === undefined && spaceIds === undefined && databaseSpaces === undefined
    ? undefined
    : {
      databaseSpaces,
      managedFilesAfter,
      managedFilesBefore,
      rootDenoJsonBefore: before,
      rootDenoJsonAfter: after,
      spaceIds,
    };
}

function readNullableStringRecord(
  value: unknown,
): Readonly<Record<string, string | null>> | undefined {
  if (!isRecord(value)) return undefined;
  const entries = Object.entries(value);
  if (!entries.every(([, item]) => typeof item === 'string' || item === null)) return undefined;
  return Object.fromEntries(entries) as Record<string, string | null>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function removalConfigError(pluginName: string, detail: string, cause?: unknown): ConfigError {
  return new ConfigError(1, `Unable to remove plugin "${pluginName}": ${detail}.`, { cause });
}
