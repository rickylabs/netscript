/**
 * Containment-enforced frontend application target resolver for `plugin resource add --app`
 * and workspace-wide starter drift discovery.
 *
 * @module
 */

import { isAbsolute, relative } from '@std/path';
import type { AppTarget } from '@netscript/plugin/protocol';
import {
  createPathContainment,
  type PathContainment,
} from '../../../../kernel/application/paths/path-containment.ts';
import { SCAFFOLD_FILES } from '../../../../kernel/constants/scaffold/scaffold-files.ts';
import { ScaffoldValidationError } from '../../../../kernel/domain/errors.ts';
import { PathContainmentError } from '../../../../kernel/domain/errors/path-containment-error.ts';
import type { FileSystemPort } from '../../../../kernel/ports/file-system-port.ts';
import { compareCodeUnits, isPlainRecord } from '../../generate/replace-set/replace-set-fs.ts';
import type { ResolvedAppTarget } from './contracts.ts';

interface ConfiguredAppEntry {
  readonly name: string;
  readonly workdir: string;
}

/** One workspace application root resolved through shared path containment. */
export interface DiscoveredWorkspaceApp {
  /** Workspace-relative POSIX path (`'.'` or `'apps/<name>'`). */
  readonly app: string;
  /** Absolute lexically normalized directory path. */
  readonly path: string;
  /** Containment resolver bound to `path`. */
  readonly containment: PathContainment;
}

/**
 * Resolve `--app <target>` to a containment-verified {@link ResolvedAppTarget}.
 *
 * Accepts an enabled web application name declared in `NetScript.Apps`, a registered workspace
 * member path (such as `apps/web`), or `.` for a single-app workspace root. Rejects absolute
 * paths, `../` traversals, and symlink escapes with {@link PathContainmentError} before any
 * filesystem write occurs.
 */
export async function resolveAppTarget(
  projectRoot: string,
  appInput: string | undefined,
  fs: FileSystemPort,
): Promise<ResolvedAppTarget> {
  const projectContainment = await createPathContainment(projectRoot, { fs });
  const { appsByName, workspaceAppDirs } = await readWorkspaceAppCatalog(projectContainment, fs);

  if (appInput === undefined) {
    return await resolveDefaultAppTarget(projectContainment, appsByName, workspaceAppDirs, fs);
  }

  assertSafeRawAppInput(projectContainment.root.path, appInput);

  const normalizedInput = normalizeRelativeDir(appInput);
  if (normalizedInput === '.') {
    const allowsRoot = await rootIsAllowedAppTarget(
      projectContainment,
      appsByName,
      workspaceAppDirs,
      fs,
    );
    if (!allowsRoot) {
      throw new ScaffoldValidationError(
        `--app "." is not a web application root; select one of: ${
          formatAvailableApps(appsByName, workspaceAppDirs)
        }.`,
      );
    }
    return {
      appTarget: { app: '.', framework: 'fresh' },
      appRoot: projectContainment.root.path,
      projectContainment,
      appContainment: projectContainment,
    };
  }

  // Named enabled web app in `NetScript.Apps`.
  const configured = appsByName.get(normalizedInput);
  if (configured !== undefined) {
    return await finalizeContainedAppDir(
      projectContainment,
      configured.workdir,
      appInput,
      fs,
    );
  }

  // Always enforce path containment before workspace-membership validation so symlink escapes and
  // traversal paths report `PathContainmentError` consistently.
  const contained = await projectContainment.resolve(appInput);
  const relPath = normalizeRelativeDir(
    relative(projectContainment.root.path, contained.path),
  );
  const matchesConfiguredWorkdir = [...appsByName.values()].some((entry) =>
    entry.workdir === relPath
  );
  const matchesWorkspaceMember = workspaceAppDirs.includes(relPath);

  if (!matchesConfiguredWorkdir && !matchesWorkspaceMember) {
    throw new ScaffoldValidationError(
      `--app "${appInput}" must name an enabled web application in NetScript.Apps or a registered app workspace member. Available apps: ${
        formatAvailableApps(appsByName, workspaceAppDirs)
      }.`,
    );
  }

  if (!await directoryExists(contained.path, fs)) {
    throw new ScaffoldValidationError(
      `Target application directory "${relPath}" does not exist.`,
    );
  }

  const appContainment = await createPathContainment(contained.path, { fs });
  return {
    appTarget: { app: relPath, framework: 'fresh' },
    appRoot: contained.path,
    projectContainment,
    appContainment,
  };
}

/**
 * Discover every contained application root in a workspace for read-only starter drift checks.
 */
export async function discoverWorkspaceAppRoots(
  projectRoot: string,
  fs: FileSystemPort,
): Promise<readonly DiscoveredWorkspaceApp[]> {
  const projectContainment = await createPathContainment(projectRoot, { fs });
  const { appsByName, workspaceAppDirs } = await readWorkspaceAppCatalog(projectContainment, fs);
  const candidateRelPaths = new Set<string>();

  for (const entry of appsByName.values()) {
    candidateRelPaths.add(entry.workdir);
  }
  for (const member of workspaceAppDirs) {
    candidateRelPaths.add(member);
  }
  if (
    await rootHasFrontendDirs(projectContainment, fs) ||
    candidateRelPaths.size === 0
  ) {
    candidateRelPaths.add('.');
  }

  const discovered: DiscoveredWorkspaceApp[] = [];
  for (const rel of [...candidateRelPaths].sort(compareCodeUnits)) {
    if (rel === '.') {
      discovered.push({
        app: '.',
        path: projectContainment.root.path,
        containment: projectContainment,
      });
      continue;
    }
    const contained = await projectContainment.resolve(rel);
    if (!await directoryExists(contained.path, fs)) continue;
    discovered.push({
      app: rel,
      path: contained.path,
      containment: await createPathContainment(contained.path, { fs }),
    });
  }
  return discovered;
}

async function resolveDefaultAppTarget(
  projectContainment: PathContainment,
  appsByName: ReadonlyMap<string, ConfiguredAppEntry>,
  workspaceAppDirs: readonly string[],
  fs: FileSystemPort,
): Promise<ResolvedAppTarget> {
  const distinctDirs = new Set<string>();
  for (const entry of appsByName.values()) distinctDirs.add(entry.workdir);
  for (const member of workspaceAppDirs) distinctDirs.add(member);

  const sorted = [...distinctDirs].sort(compareCodeUnits);
  if (sorted.length === 1) {
    return await finalizeContainedAppDir(projectContainment, sorted[0], sorted[0], fs);
  }
  if (sorted.length > 1) {
    throw new ScaffoldValidationError(
      `Multiple web applications were found (${
        formatAvailableApps(appsByName, workspaceAppDirs)
      }). Select one with --app <name-or-path>.`,
    );
  }
  if (await rootHasFrontendDirs(projectContainment, fs)) {
    return {
      appTarget: { app: '.', framework: 'fresh' },
      appRoot: projectContainment.root.path,
      projectContainment,
      appContainment: projectContainment,
    };
  }
  throw new ScaffoldValidationError(
    'No web application target was found in NetScript.Apps or workspace members. Pass --app <name-or-path>.',
  );
}

async function finalizeContainedAppDir(
  projectContainment: PathContainment,
  workdir: string,
  originalInput: string,
  fs: FileSystemPort,
): Promise<ResolvedAppTarget> {
  if (workdir === '.') {
    return {
      appTarget: { app: '.', framework: 'fresh' },
      appRoot: projectContainment.root.path,
      projectContainment,
      appContainment: projectContainment,
    };
  }
  const contained = await projectContainment.resolve(workdir);
  if (!await directoryExists(contained.path, fs)) {
    throw new ScaffoldValidationError(
      `Target application "${originalInput}" directory "${workdir}" does not exist.`,
    );
  }
  const appContainment = await createPathContainment(contained.path, { fs });
  return {
    appTarget: { app: workdir, framework: 'fresh' },
    appRoot: contained.path,
    projectContainment,
    appContainment,
  };
}

async function readWorkspaceAppCatalog(
  projectContainment: PathContainment,
  fs: FileSystemPort,
): Promise<{
  readonly appsByName: ReadonlyMap<string, ConfiguredAppEntry>;
  readonly workspaceAppDirs: readonly string[];
}> {
  const appsByName = new Map<string, ConfiguredAppEntry>();
  const appsettings = await projectContainment.resolve(SCAFFOLD_FILES.APPSETTINGS);
  if (await fs.exists(appsettings.path)) {
    const parsed: unknown = JSON.parse(await fs.readFile(appsettings.path));
    const netScript = isPlainRecord(parsed) ? parsed.NetScript : undefined;
    const rawApps = isPlainRecord(netScript) ? netScript.Apps : undefined;
    if (isPlainRecord(rawApps)) {
      for (const [name, value] of Object.entries(rawApps)) {
        if (!isPlainRecord(value)) continue;
        if (value.Enabled === false) continue;
        const type = typeof value.Type === 'string' ? value.Type : 'app';
        if (type !== 'app') continue;
        const rawWorkdir = typeof value.Workdir === 'string' && value.Workdir.trim().length > 0
          ? value.Workdir.trim()
          : `apps/${name}`;
        appsByName.set(name, {
          name,
          workdir: normalizeRelativeDir(rawWorkdir),
        });
      }
    }
  }

  const workspaceAppDirs: string[] = [];
  const denoJson = await projectContainment.resolve(SCAFFOLD_FILES.DENO_JSON);
  if (await fs.exists(denoJson.path)) {
    const parsed: unknown = JSON.parse(await fs.readFile(denoJson.path));
    const workspace = isPlainRecord(parsed) ? parsed.workspace : undefined;
    if (Array.isArray(workspace)) {
      for (const member of workspace) {
        if (typeof member !== 'string') continue;
        const normalized = normalizeRelativeDir(member);
        if (/^apps\/[^/*]+$/.test(normalized)) {
          workspaceAppDirs.push(normalized);
        }
      }
    }
  }

  return {
    appsByName,
    workspaceAppDirs: [...new Set(workspaceAppDirs)].sort(compareCodeUnits),
  };
}

async function rootIsAllowedAppTarget(
  projectContainment: PathContainment,
  appsByName: ReadonlyMap<string, ConfiguredAppEntry>,
  workspaceAppDirs: readonly string[],
  fs: FileSystemPort,
): Promise<boolean> {
  for (const entry of appsByName.values()) {
    if (entry.workdir === '.') return true;
  }
  if (await rootHasFrontendDirs(projectContainment, fs)) return true;
  return appsByName.size === 0 && workspaceAppDirs.length === 0;
}

async function rootHasFrontendDirs(
  projectContainment: PathContainment,
  fs: FileSystemPort,
): Promise<boolean> {
  for (const dir of ['routes', 'islands']) {
    const resolved = await projectContainment.resolve(dir);
    if (await directoryExists(resolved.path, fs)) return true;
  }
  return false;
}

async function directoryExists(path: string, fs: FileSystemPort): Promise<boolean> {
  if (!await fs.exists(path)) return false;
  return (await fs.stat(path)).isDirectory;
}

function assertSafeRawAppInput(projectRoot: string, raw: string): void {
  if (raw.length === 0 || raw.trim().length === 0 || raw.includes('\0')) {
    throw new PathContainmentError(
      'invalid',
      projectRoot,
      raw,
      `Target app ${JSON.stringify(raw)} is not a usable path under ${projectRoot}.`,
    );
  }
  const slashNormalized = raw.replaceAll('\\', '/');
  if (isAbsolute(raw) || slashNormalized.startsWith('/') || /^[A-Za-z]:\//.test(slashNormalized)) {
    throw new PathContainmentError(
      'absolute',
      projectRoot,
      raw,
      `Target app "${raw}" is absolute; target apps must stay inside ${projectRoot}.`,
    );
  }
  const segments = slashNormalized.split('/');
  if (segments.includes('..')) {
    throw new PathContainmentError(
      'escape',
      projectRoot,
      raw,
      `Target app "${raw}" resolves outside ${projectRoot}; target apps must stay inside it.`,
    );
  }
}

function normalizeRelativeDir(raw: string): string {
  const slashNormalized = raw.replaceAll('\\', '/').trim();
  const stripped = slashNormalized.replace(/^(?:\.\/)+/, '').replace(/\/+$/, '');
  return stripped.length === 0 || stripped === '.' ? '.' : stripped;
}

function formatAvailableApps(
  appsByName: ReadonlyMap<string, ConfiguredAppEntry>,
  workspaceAppDirs: readonly string[],
): string {
  const names = new Set<string>([...appsByName.keys(), ...workspaceAppDirs]);
  return names.size > 0 ? [...names].sort(compareCodeUnits).join(', ') : '(none)';
}

/** Narrow helper verifying an `AppTarget` value. */
export function isAppTargetValue(value: unknown): value is AppTarget {
  return isPlainRecord(value) &&
    typeof value.app === 'string' &&
    value.app.length > 0 &&
    value.framework === 'fresh';
}
