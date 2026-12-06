/**
 * Use case for `netscript plugin resource add <plugin> <resource> --app <target>`.
 *
 * Lands app-owned frontend starter files with canonical `@netscript-starter` provenance headers,
 * enforces backend-surface integrity, validates every target path through shared containment
 * before the first write, preserves drifted files without overwriting, and rolls back created
 * files on any failure so a failed add leaves the target application byte-identical.
 *
 * @module
 */

import { dirname, relative } from '@std/path';
import {
  artifactText,
  formatStarterWithProvenance,
  inspectStarterDrift,
  parseStarterProvenance,
  type StarterDriftReason,
  type StarterProvenance,
  validateStarterProcedures,
} from '@netscript/plugin/adapter';
import type { PathContainment } from '../../../../kernel/application/paths/path-containment.ts';
import { ScaffoldValidationError } from '../../../../kernel/domain/errors.ts';
import { PathContainmentError } from '../../../../kernel/domain/errors/path-containment-error.ts';
import type { FileSystemPort } from '../../../../kernel/ports/file-system-port.ts';
import type {
  PluginResourceAddInput,
  PluginResourceAddResult,
  PluginResourceProbePort,
  StarterFileOutcome,
} from './contracts.ts';
import { resolveAppTarget } from './resolve-app-target.ts';

const FORBIDDEN_BACKEND_PREFIXES = [
  'services/',
  'database/',
  'prisma/',
  'contracts/',
  'plugins/',
  '.netscript/',
] as const;

/** Dependencies injected into {@link addPluginResource}. */
export interface AddPluginResourceDependencies {
  readonly fs: FileSystemPort;
  readonly probeResource: PluginResourceProbePort;
}

interface PlannedStarterWrite {
  readonly workspaceRelativePath: string;
  readonly targetPath: string;
  readonly status: 'created' | 'clean' | 'drifted';
  readonly reason?: StarterDriftReason;
  readonly stampedContent: string;
  readonly provenance: StarterProvenance;
}

/**
 * Land an app-owned frontend starter resource from an installed plugin into a chosen app.
 *
 * Every validation, backend-surface check, containment check, provenance stamp, and drift
 * classification completes before the first write. Existing files are never overwritten: clean
 * starters are recognised via their provenance header and skipped, while edited or unmanaged files
 * are reported as drift with their bytes preserved. Any write failure rolls back all newly
 * created files and directories so the app remains byte-identical.
 */
export async function addPluginResource(
  input: PluginResourceAddInput,
  dependencies: AddPluginResourceDependencies,
): Promise<PluginResourceAddResult> {
  const resolvedApp = await resolveAppTarget(input.projectRoot, input.app, dependencies.fs);
  const emission = await dependencies.probeResource({
    projectRoot: resolvedApp.projectContainment.root.path,
    plugin: input.plugin,
    resource: input.resource,
    target: resolvedApp.appTarget,
    args: input.args ?? [],
  });

  if (emission.resourceTarget !== 'frontend') {
    throw new ScaffoldValidationError(
      `Resource "${emission.resourceName}" on ${emission.pluginName} does not declare target: 'frontend' and cannot be added with --app.`,
    );
  }

  if (emission.artifacts.length === 0) {
    throw new ScaffoldValidationError(
      `Starter resource "${emission.resourceName}" on ${emission.pluginName} emitted no artifacts.`,
    );
  }

  const surfaceCheck = validateStarterProcedures({
    pluginName: emission.pluginName,
    pluginKind: emission.pluginKind,
    resourceName: emission.resourceName,
    requiredProcedures: emission.requiredProcedures,
    exposedProcedures: emission.exposedProcedures,
    artifacts: emission.artifacts,
  });
  if (!surfaceCheck.ok) {
    throw new ScaffoldValidationError(surfaceCheck.message, {
      plugin: emission.pluginName,
      resource: emission.resourceName,
      fabricatedProcedures: surfaceCheck.fabricatedProcedures,
      exposedProcedures: surfaceCheck.exposedProcedures,
    });
  }

  // Resolve and prove containment for EVERY emitted artifact BEFORE writing a single byte.
  const planned: PlannedStarterWrite[] = [];
  const seenTargets = new Set<string>();

  for (const artifact of emission.artifacts) {
    const appRelativePath = extractAppRelativeArtifactPath(
      artifact.path,
      resolvedApp.appTarget.app,
      resolvedApp.appRoot,
    );
    assertNoBackendSurfacePath(
      appRelativePath,
      emission.pluginName,
      emission.resourceName,
    );

    const contained = await resolvedApp.appContainment.resolve(appRelativePath);
    if (resolvedApp.appTarget.app !== '.') {
      const workspaceCandidate = `${resolvedApp.appTarget.app}/${appRelativePath}`;
      await resolvedApp.projectContainment.resolve(workspaceCandidate);
    }

    if (seenTargets.has(contained.physicalPath)) {
      throw new ScaffoldValidationError(
        `Starter resource "${emission.resourceName}" emitted duplicate target path "${artifact.path}".`,
      );
    }
    seenTargets.add(contained.physicalPath);

    const stampedContent = await formatStarterWithProvenance(artifactText(artifact), {
      plugin: emission.pluginName,
      resource: emission.resourceName,
      version: emission.pluginVersion,
    });
    const stampedParsed = parseStarterProvenance(stampedContent);
    if (!stampedParsed) {
      throw new ScaffoldValidationError('Failed to format starter provenance header.');
    }

    const workspaceRelativePath = relative(
      resolvedApp.projectContainment.root.path,
      contained.path,
    ).replaceAll('\\', '/');

    if (await dependencies.fs.exists(contained.path)) {
      const existing = await dependencies.fs.readFile(contained.path);
      const drift = await inspectStarterDrift(existing, stampedContent);
      planned.push({
        workspaceRelativePath,
        targetPath: contained.path,
        status: drift.status,
        ...(drift.status === 'drifted' ? { reason: drift.reason } : {}),
        stampedContent,
        provenance: drift.provenance ?? stampedParsed.provenance,
      });
    } else {
      planned.push({
        workspaceRelativePath,
        targetPath: contained.path,
        status: 'created',
        stampedContent,
        provenance: stampedParsed.provenance,
      });
    }
  }

  const dryRun = input.dryRun === true;
  if (!dryRun) {
    await commitPlannedStartersWithRollback(
      planned,
      resolvedApp.appContainment,
      dependencies.fs,
    );
  }

  const files: readonly StarterFileOutcome[] = planned.map((entry) => ({
    path: entry.workspaceRelativePath,
    status: entry.status,
    ...(entry.reason ? { reason: entry.reason } : {}),
    provenance: entry.provenance,
  }));

  return {
    plugin: input.plugin,
    packageName: emission.pluginName,
    version: emission.pluginVersion,
    resource: emission.resourceName,
    target: resolvedApp.appTarget,
    dryRun,
    files,
  };
}

function extractAppRelativeArtifactPath(
  artifactPath: string,
  targetApp: string,
  appRoot: string,
): string {
  if (artifactPath.length === 0 || artifactPath.includes('\0')) {
    throw new PathContainmentError(
      'invalid',
      appRoot,
      artifactPath,
      `Starter artifact path ${JSON.stringify(artifactPath)} is invalid.`,
    );
  }
  const normalized = artifactPath.replaceAll('\\', '/');
  if (targetApp === '.') {
    return normalized;
  }
  const prefix = `${targetApp}/`;
  if (normalized.startsWith(prefix)) {
    return normalized.slice(prefix.length);
  }
  if (normalized.startsWith('apps/')) {
    throw new PathContainmentError(
      'escape',
      appRoot,
      artifactPath,
      `Starter artifact path "${artifactPath}" targets a path outside ${appRoot}.`,
    );
  }
  return normalized;
}

function assertNoBackendSurfacePath(
  appRelativePath: string,
  pluginName: string,
  resourceName: string,
): void {
  const cleaned = appRelativePath.replace(/^(?:\.\/)+/, '');
  for (const prefix of FORBIDDEN_BACKEND_PREFIXES) {
    if (cleaned.startsWith(prefix)) {
      throw new ScaffoldValidationError(
        `Frontend starter "${resourceName}" on ${pluginName} may not emit backend or generated registry path "${appRelativePath}".`,
      );
    }
  }
}

async function commitPlannedStartersWithRollback(
  planned: readonly PlannedStarterWrite[],
  appContainment: PathContainment,
  fs: FileSystemPort,
): Promise<void> {
  const createdFiles: string[] = [];
  const createdDirs: string[] = [];
  const createdDirSet = new Set<string>();

  try {
    for (const entry of planned) {
      if (entry.status !== 'created') continue;
      const missingAncestors = await collectMissingParentDirectories(
        dirname(entry.targetPath),
        appContainment.root.path,
        fs,
      );
      for (const dir of missingAncestors) {
        if (!createdDirSet.has(dir)) {
          createdDirSet.add(dir);
          createdDirs.push(dir);
        }
      }
      await fs.writeFile(entry.targetPath, entry.stampedContent);
      createdFiles.push(entry.targetPath);
    }
  } catch (error) {
    for (const file of [...createdFiles].reverse()) {
      await fs.remove(file).catch(() => undefined);
    }
    for (const dir of [...createdDirs].reverse()) {
      await removeDirectoryIfEmpty(dir, fs);
    }
    throw error;
  }
}

async function collectMissingParentDirectories(
  startDir: string,
  stopRoot: string,
  fs: FileSystemPort,
): Promise<readonly string[]> {
  const missing: string[] = [];
  let cursor = startDir;
  while (cursor !== stopRoot && cursor.length > stopRoot.length) {
    if (await fs.exists(cursor)) break;
    missing.push(cursor);
    const parent = dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
  return missing.reverse();
}

async function removeDirectoryIfEmpty(dir: string, fs: FileSystemPort): Promise<void> {
  try {
    const entries = await fs.readDir(dir);
    if (entries.length === 0) {
      await fs.remove(dir);
    }
  } catch {
    // Best-effort rollback cleanup.
  }
}
