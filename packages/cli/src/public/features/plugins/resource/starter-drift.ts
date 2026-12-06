/**
 * Read-only app-owned starter drift scanner used by `plugin update`.
 *
 * Inspects landed files carrying `@netscript-starter` provenance headers across every contained
 * workspace application without ever writing or overwriting user-owned files.
 *
 * @module
 */

import { relative } from '@std/path';
import { inspectStarterDrift, parseStarterProvenance } from '@netscript/plugin/adapter';
import {
  createPathContainment,
  type PathContainment,
} from '../../../../kernel/application/paths/path-containment.ts';
import type { FileSystemPort } from '../../../../kernel/ports/file-system-port.ts';
import { compareCodeUnits } from '../../generate/replace-set/replace-set-fs.ts';
import type { InspectedStarterDrift } from './contracts.ts';
import { discoverWorkspaceAppRoots } from './resolve-app-target.ts';

const STARTER_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.css'] as const;
const APP_STARTER_SUBDIRS = ['routes', 'islands', 'components'] as const;
const SKIPPED_DIRS = new Set(['.git', '.netscript', '_fresh', 'node_modules', 'vendor']);

/** Options for {@link inspectPluginStarterDrift}. */
export interface InspectPluginStarterDriftOptions {
  /** Workspace root directory. */
  readonly projectRoot: string;
  /** Published package name of the plugin being updated. */
  readonly packageName: string;
  /** Optional updated package version to compare against provenance headers. */
  readonly expectedVersion?: string;
  /** Optional plugin namespace directory (for example `ai`) to scan alongside workspace apps. */
  readonly pluginNamespaceDir?: string;
  /** Filesystem port. */
  readonly fs: FileSystemPort;
}

/**
 * Scan workspace applications for app-owned starter files emitted by `packageName` and report
 * whether each file is clean or drifted. Never writes or overwrites any file.
 */
export async function inspectPluginStarterDrift(
  options: InspectPluginStarterDriftOptions,
): Promise<readonly InspectedStarterDrift[]> {
  const project = await createPathContainment(options.projectRoot, { fs: options.fs });
  const apps = await discoverWorkspaceAppRoots(project.root.path, options.fs);
  const visitedPaths = new Set<string>();
  const results: InspectedStarterDrift[] = [];

  for (const app of apps) {
    for (const subdir of APP_STARTER_SUBDIRS) {
      await scanDirectoryForStarters({
        project,
        containment: app.containment,
        relativeDir: subdir,
        packageName: options.packageName,
        expectedVersion: options.expectedVersion,
        fs: options.fs,
        visitedPaths,
        results,
      });
    }
  }

  if (options.pluginNamespaceDir && options.pluginNamespaceDir.trim().length > 0) {
    const namespaceRel = `${options.pluginNamespaceDir.trim().replaceAll('\\', '/')}/routes`;
    await scanDirectoryForStarters({
      project,
      containment: project,
      relativeDir: namespaceRel,
      packageName: options.packageName,
      expectedVersion: options.expectedVersion,
      fs: options.fs,
      visitedPaths,
      results,
    });
  }

  return results.sort((left, right) => compareCodeUnits(left.path, right.path));
}

async function scanDirectoryForStarters(options: {
  readonly project: PathContainment;
  readonly containment: PathContainment;
  readonly relativeDir: string;
  readonly packageName: string;
  readonly expectedVersion?: string;
  readonly fs: FileSystemPort;
  readonly visitedPaths: Set<string>;
  readonly results: InspectedStarterDrift[];
}): Promise<void> {
  let resolvedDir;
  try {
    resolvedDir = await options.containment.resolve(options.relativeDir);
  } catch {
    return;
  }
  if (!await options.fs.exists(resolvedDir.path)) return;
  const dirStat = await options.fs.stat(resolvedDir.path);
  if (!dirStat.isDirectory) return;

  const entries = await options.fs.readDir(resolvedDir.path);
  for (const entry of entries) {
    const childRel = `${options.relativeDir}/${entry.name}`;
    let resolvedChild;
    try {
      resolvedChild = await options.containment.resolve(childRel);
    } catch {
      continue;
    }
    const linkInfo = options.fs.lstat ? await options.fs.lstat(resolvedChild.path) : undefined;
    if (linkInfo?.isSymlink) continue;
    if (entry.isDirectory) {
      if (SKIPPED_DIRS.has(entry.name)) continue;
      await scanDirectoryForStarters({
        ...options,
        relativeDir: childRel,
      });
      continue;
    }
    if (!entry.isFile || !STARTER_EXTENSIONS.some((ext) => entry.name.endsWith(ext))) {
      continue;
    }
    if (options.visitedPaths.has(resolvedChild.physicalPath)) continue;
    options.visitedPaths.add(resolvedChild.physicalPath);

    const content = await options.fs.readFile(resolvedChild.path);
    const parsed = parseStarterProvenance(content);
    if (!parsed || parsed.provenance.plugin !== options.packageName) continue;

    const inspection = await inspectStarterDrift(content);
    const workspaceRel = relative(options.project.root.path, resolvedChild.path).replaceAll(
      '\\',
      '/',
    );
    const versionMatches = options.expectedVersion === undefined ||
      parsed.provenance.version === options.expectedVersion;

    options.results.push({
      path: workspaceRel,
      status: inspection.status,
      ...(inspection.status === 'drifted' ? { reason: inspection.reason } : {}),
      provenance: parsed.provenance,
      versionMatches,
    });
  }
}
