/**
 * Strictly contained, read-only reader for installed `scaffold.plugin.json` manifests.
 *
 * Verifies every configured and conventional plugin directory and manifest file through shared
 * path containment (`createPathContainment`) and `lstat` symlink inspection before reading, so a
 * symlink or parent traversal reports a containment violation and never reads outside the project.
 *
 * @module
 */

import { basename, dirname, relative } from '@std/path';
import {
  createPathContainment,
  type PathContainment,
} from '../../../../../kernel/application/paths/path-containment.ts';
import { PathContainmentError } from '../../../../../kernel/domain/errors/path-containment-error.ts';
import { SCAFFOLD_DIRS } from '../../../../../kernel/constants/scaffold/scaffold-dirs.ts';
import { SCAFFOLD_FILES } from '../../../../../kernel/constants/scaffold/scaffold-files.ts';
import type { FileSystemPort } from '../../../../../kernel/ports/file-system-port.ts';
import type { InstalledInstallerManifest } from '../../../../../kernel/application/plugin/frontend-handshake.ts';
import { extractPluginSpecifiers } from '../../../../../kernel/adapters/plugin/netscript-config-plugin.ts';
import {
  compareCodeUnits,
  DENO_REPLACE_SET_FILE_OPS,
  isPlainRecord,
} from '../../../generate/replace-set/replace-set-fs.ts';
import { type ContainmentFinding, CONTRIBUTION_WORKSPACE_SUBJECT } from './contracts.ts';

const SCAFFOLD_PLUGIN_MANIFEST = 'scaffold.plugin.json';

/** Result of reading installed manifests under shared path containment. */
export interface ContainedManifestReadResult {
  readonly manifests: readonly InstalledInstallerManifest[];
  readonly containmentViolations: readonly ContainmentFinding[];
}

/**
 * Read every installed `scaffold.plugin.json` copy strictly inside `projectRoot`.
 *
 * Any symlink escape or `../` traversal in `netscript.config.ts`, `plugins/`, a plugin directory,
 * or a manifest file is recorded in `containmentViolations` and never read.
 */
export async function readContainedInstalledManifests(
  projectRoot: string,
  fs: FileSystemPort,
): Promise<ContainedManifestReadResult> {
  const project = await createPathContainment(projectRoot, { fs });
  const containmentViolations: ContainmentFinding[] = [];
  const candidateRelDirs = new Set<string>();

  await collectConfiguredRelativeDirs(project, fs, candidateRelDirs, containmentViolations);
  await collectDirectoryChildren(project, '.', fs, candidateRelDirs, containmentViolations);
  await collectDirectoryChildren(
    project,
    SCAFFOLD_DIRS.PLUGINS,
    fs,
    candidateRelDirs,
    containmentViolations,
  );

  const seenPaths = new Set<string>();
  const manifests: InstalledInstallerManifest[] = [];
  for (const relDir of [...candidateRelDirs].sort(compareCodeUnits)) {
    const manifestRel = `${relDir}/${SCAFFOLD_PLUGIN_MANIFEST}`;
    const installation = basename(relDir);
    let resolved;
    try {
      resolved = await project.resolve(manifestRel);
    } catch (error) {
      if (error instanceof PathContainmentError) {
        containmentViolations.push({
          subject: installation,
          target: manifestRel,
          message: error.message,
        });
        continue;
      }
      throw error;
    }

    if (seenPaths.has(resolved.path)) continue;
    const linkIssue = await checkSymlinkOnRealFs(resolved.path, fs);
    if (linkIssue) {
      containmentViolations.push({
        subject: installation,
        target: manifestRel,
        message: linkIssue,
      });
      continue;
    }
    if (!await fs.exists(resolved.path)) continue;
    seenPaths.add(resolved.path);

    let value: unknown;
    try {
      value = JSON.parse(await fs.readFile(resolved.path));
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      manifests.push({ path: resolved.path, installation, parseError: error.message });
      continue;
    }

    if (isPlainRecord(value)) {
      const { netscriptInstall, ...installerManifest } = value;
      const installationRecord = isPlainRecord(netscriptInstall)
        ? netscriptInstall.installation
        : undefined;
      manifests.push({
        path: resolved.path,
        installation,
        value: installerManifest,
        ...(installationRecord === undefined ? {} : { installationRecord }),
      });
    } else {
      manifests.push({ path: resolved.path, installation, value });
    }
  }

  return { manifests, containmentViolations };
}

async function collectConfiguredRelativeDirs(
  project: PathContainment,
  fs: FileSystemPort,
  candidateRelDirs: Set<string>,
  violations: ContainmentFinding[],
): Promise<void> {
  const configRel = SCAFFOLD_FILES.NETSCRIPT_CONFIG;
  let configPath;
  try {
    configPath = await project.resolve(configRel);
  } catch (error) {
    if (error instanceof PathContainmentError) {
      violations.push({
        subject: CONTRIBUTION_WORKSPACE_SUBJECT,
        target: configRel,
        message: error.message,
      });
      return;
    }
    throw error;
  }
  const configLinkIssue = await checkSymlinkOnRealFs(configPath.path, fs);
  if (configLinkIssue) {
    violations.push({
      subject: CONTRIBUTION_WORKSPACE_SUBJECT,
      target: configRel,
      message: configLinkIssue,
    });
    return;
  }
  if (!await fs.exists(configPath.path)) return;

  const specifiers = extractPluginSpecifiers(await fs.readFile(configPath.path));
  for (const specifier of specifiers) {
    if (!specifier.startsWith('.') && !specifier.startsWith('/')) continue;
    const target = specifier.endsWith('.ts') ? dirname(specifier) : specifier;
    try {
      const resolved = await project.resolve(target);
      const rel = relative(project.root.path, resolved.path).replaceAll('\\', '/');
      if (rel.length > 0) candidateRelDirs.add(rel);
    } catch (error) {
      if (error instanceof PathContainmentError) {
        violations.push({
          subject: CONTRIBUTION_WORKSPACE_SUBJECT,
          target: specifier,
          message: error.message,
        });
        continue;
      }
      throw error;
    }
  }
}

async function collectDirectoryChildren(
  project: PathContainment,
  relParent: string,
  fs: FileSystemPort,
  candidateRelDirs: Set<string>,
  violations: ContainmentFinding[],
): Promise<void> {
  let parentPath: string;
  if (relParent === '.') {
    parentPath = project.root.path;
  } else {
    try {
      const resolved = await project.resolve(relParent);
      const linkIssue = await checkSymlinkOnRealFs(resolved.path, fs);
      if (linkIssue) {
        violations.push({
          subject: CONTRIBUTION_WORKSPACE_SUBJECT,
          target: relParent,
          message: linkIssue,
        });
        return;
      }
      parentPath = resolved.path;
    } catch (error) {
      if (error instanceof PathContainmentError) {
        violations.push({
          subject: CONTRIBUTION_WORKSPACE_SUBJECT,
          target: relParent,
          message: error.message,
        });
        return;
      }
      throw error;
    }
  }
  if (!await fs.exists(parentPath)) return;
  const parentStat = await fs.stat(parentPath);
  if (!parentStat.isDirectory) return;

  for (const entry of await fs.readDir(parentPath)) {
    const childRel = relParent === '.' ? entry.name : `${relParent}/${entry.name}`;
    if (relParent === '.' && (entry.name.startsWith('.') || entry.name === 'node_modules')) {
      continue;
    }
    let resolved;
    try {
      resolved = await project.resolve(childRel);
    } catch (error) {
      if (error instanceof PathContainmentError) {
        if (relParent !== '.') {
          violations.push({ subject: entry.name, target: childRel, message: error.message });
        }
        continue;
      }
      throw error;
    }
    const linkIssue = await checkSymlinkOnRealFs(resolved.path, fs);
    if (linkIssue) {
      if (relParent !== '.') {
        violations.push({ subject: entry.name, target: childRel, message: linkIssue });
      }
      continue;
    }
    if (entry.isDirectory) candidateRelDirs.add(childRel);
  }
}

async function checkSymlinkOnRealFs(
  absolutePath: string,
  fs: FileSystemPort,
): Promise<string | undefined> {
  if (!fs.physicalPath) return undefined;
  const info = await DENO_REPLACE_SET_FILE_OPS.lstat(absolutePath);
  if (info?.isSymlink) {
    return `Path "${absolutePath}" is a symbolic link; refusing read outside contained regular files.`;
  }
  return undefined;
}
