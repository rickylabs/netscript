/**
 * Strictly contained, read-only filesystem inspector for generated frontend and DevTools
 * replace-sets and staging residue.
 *
 * @module
 */

import type { PathContainment } from '../../../../../kernel/application/paths/path-containment.ts';
import { PathContainmentError } from '../../../../../kernel/domain/errors/path-containment-error.ts';
import type { FileSystemPort } from '../../../../../kernel/ports/file-system-port.ts';
import type { TransactionalFile } from '../../../generate/replace-set/contracts.ts';
import {
  compareCodeUnits,
  DENO_REPLACE_SET_FILE_OPS,
} from '../../../generate/replace-set/replace-set-fs.ts';
import {
  type ContainmentFinding,
  CONTRIBUTION_WORKSPACE_SUBJECT,
  type ContributionFamily,
  type PersistedDiagnosisDocument,
} from './contracts.ts';
import { extractRegistryMountIds, parseDiagnosisDocument } from './diagnosis-document-parser.ts';

const ENCODER = new TextEncoder();

/** Read-only snapshot of one generated projection directory on disk. */
export interface GeneratedProjectionSnapshot {
  readonly family: ContributionFamily;
  readonly targetDir: string;
  readonly exists: boolean;
  readonly presentFiles: ReadonlyMap<string, string>;
  readonly orphanFiles: readonly string[];
  readonly missingFiles: readonly string[];
  readonly recordedMountIds: readonly string[];
  readonly diagnosisDocument?: PersistedDiagnosisDocument;
  readonly invalidDiagnosisFile?: string;
  readonly containmentViolations: readonly ContainmentFinding[];
}

/** Read-only snapshot of leftover `.netscript/generated/.staging/` entries. */
export interface StagingResidueSnapshot {
  readonly appResidue: readonly string[];
  readonly devtoolsResidue: readonly string[];
  readonly containmentViolations: readonly ContainmentFinding[];
}

/** Inspect one generated projection directory (`.netscript/generated/app` or `devtools`). */
export async function inspectGeneratedProjection(options: {
  readonly project: PathContainment;
  readonly fs: FileSystemPort;
  readonly family: ContributionFamily;
  readonly targetDir: string;
  readonly expectedFilenames: readonly string[];
  readonly diagnosisFilename: string;
  readonly registryFilename: string;
}): Promise<GeneratedProjectionSnapshot> {
  const { project, fs, family, targetDir, expectedFilenames, diagnosisFilename, registryFilename } =
    options;
  const containmentViolations: ContainmentFinding[] = [];
  const presentFiles = new Map<string, string>();
  const emptyBase = {
    family,
    targetDir,
    presentFiles,
    orphanFiles: [] as readonly string[],
    missingFiles: [] as readonly string[],
    recordedMountIds: [] as readonly string[],
    containmentViolations,
  };

  let targetResolved;
  try {
    targetResolved = await project.resolve(targetDir);
  } catch (error) {
    if (error instanceof PathContainmentError) {
      containmentViolations.push({
        subject: CONTRIBUTION_WORKSPACE_SUBJECT,
        target: targetDir,
        message: error.message,
      });
      return { ...emptyBase, exists: false };
    }
    throw error;
  }

  const dirLinkIssue = await checkSymlinkAncestors(project, targetDir, fs);
  if (dirLinkIssue) {
    containmentViolations.push({
      subject: CONTRIBUTION_WORKSPACE_SUBJECT,
      target: targetDir,
      message: dirLinkIssue,
    });
    return { ...emptyBase, exists: false };
  }

  if (!await fs.exists(targetResolved.path)) {
    return { ...emptyBase, exists: false };
  }
  const targetStat = await fs.stat(targetResolved.path);
  if (!targetStat.isDirectory) {
    containmentViolations.push({
      subject: CONTRIBUTION_WORKSPACE_SUBJECT,
      target: targetDir,
      message: `Generated target "${targetDir}" is not a directory.`,
    });
    return { ...emptyBase, exists: true };
  }

  const diskRelFiles: string[] = [];
  await walkContainedDirectory(
    project,
    fs,
    targetDir,
    targetResolved.path,
    '',
    diskRelFiles,
    containmentViolations,
  );
  diskRelFiles.sort(compareCodeUnits);

  const expectedSet = new Set(expectedFilenames);
  const diskSet = new Set(diskRelFiles);
  const orphanFiles = diskRelFiles.filter((name) => !expectedSet.has(name));
  const missingFiles = expectedFilenames
    .filter((name) => !diskSet.has(name))
    .sort(compareCodeUnits);

  for (const name of diskRelFiles) {
    if (!expectedSet.has(name)) continue;
    const relPath = `${targetDir}/${name}`;
    try {
      const resolved = await project.resolve(relPath);
      const linkIssue = await checkSymlinkOnRealFs(resolved.path, fs);
      if (linkIssue) {
        containmentViolations.push({
          subject: CONTRIBUTION_WORKSPACE_SUBJECT,
          target: relPath,
          message: linkIssue,
        });
        continue;
      }
      presentFiles.set(name, await fs.readFile(resolved.path));
    } catch (error) {
      if (error instanceof PathContainmentError) {
        containmentViolations.push({
          subject: CONTRIBUTION_WORKSPACE_SUBJECT,
          target: relPath,
          message: error.message,
        });
        continue;
      }
      throw error;
    }
  }

  let diagnosisDocument: PersistedDiagnosisDocument | undefined;
  let invalidDiagnosisFile: string | undefined;
  const rawDiagnosis = presentFiles.get(diagnosisFilename);
  if (rawDiagnosis !== undefined) {
    const parsed = parseDiagnosisDocument(rawDiagnosis, family);
    if ('error' in parsed) {
      invalidDiagnosisFile = `${targetDir}/${diagnosisFilename}: ${parsed.error}`;
    } else {
      diagnosisDocument = parsed;
    }
  }

  const mountIds = new Set<string>();
  for (const entry of diagnosisDocument?.diagnoses ?? []) {
    if (entry.mountId) mountIds.add(entry.mountId);
  }
  const rawRegistry = presentFiles.get(registryFilename);
  if (rawRegistry !== undefined) {
    for (const id of extractRegistryMountIds(rawRegistry)) {
      mountIds.add(id);
    }
  }

  return {
    family,
    targetDir,
    exists: true,
    presentFiles,
    orphanFiles,
    missingFiles,
    recordedMountIds: [...mountIds].sort(compareCodeUnits),
    ...(diagnosisDocument ? { diagnosisDocument } : {}),
    ...(invalidDiagnosisFile ? { invalidDiagnosisFile } : {}),
    containmentViolations,
  };
}

/** Compare expected rendered replace-set files against bytes currently on disk. */
export function findStaleReplaceSetFiles(
  snapshot: GeneratedProjectionSnapshot,
  rendered: readonly TransactionalFile[],
): readonly string[] {
  const stale: string[] = [];
  for (const file of rendered) {
    const onDisk = snapshot.presentFiles.get(file.name);
    if (onDisk === undefined) continue;
    if (!bytesEqual(ENCODER.encode(onDisk), ENCODER.encode(file.content))) {
      stale.push(file.name);
    }
  }
  return stale.sort(compareCodeUnits);
}

/** Inspect `.netscript/generated/.staging` for leftover `app-*` or `devtools-*` entries. */
export async function inspectStagingResidue(
  project: PathContainment,
  fs: FileSystemPort,
  stagingParentDir: string,
): Promise<StagingResidueSnapshot> {
  const containmentViolations: ContainmentFinding[] = [];
  const appResidue: string[] = [];
  const devtoolsResidue: string[] = [];

  let resolved;
  try {
    resolved = await project.resolve(stagingParentDir);
  } catch (error) {
    if (error instanceof PathContainmentError) {
      containmentViolations.push({
        subject: CONTRIBUTION_WORKSPACE_SUBJECT,
        target: stagingParentDir,
        message: error.message,
      });
      return { appResidue, devtoolsResidue, containmentViolations };
    }
    throw error;
  }

  const linkIssue = await checkSymlinkAncestors(project, stagingParentDir, fs);
  if (linkIssue) {
    containmentViolations.push({
      subject: CONTRIBUTION_WORKSPACE_SUBJECT,
      target: stagingParentDir,
      message: linkIssue,
    });
    return { appResidue, devtoolsResidue, containmentViolations };
  }
  if (!await fs.exists(resolved.path)) {
    return { appResidue, devtoolsResidue, containmentViolations };
  }
  const stat = await fs.stat(resolved.path);
  if (!stat.isDirectory) {
    return { appResidue, devtoolsResidue, containmentViolations };
  }

  for (const entry of await fs.readDir(resolved.path)) {
    const rel = `${stagingParentDir}/${entry.name}`;
    try {
      const child = await project.resolve(rel);
      const childLink = await checkSymlinkOnRealFs(child.path, fs);
      if (childLink) {
        containmentViolations.push({
          subject: CONTRIBUTION_WORKSPACE_SUBJECT,
          target: rel,
          message: childLink,
        });
        continue;
      }
    } catch (error) {
      if (error instanceof PathContainmentError) {
        containmentViolations.push({
          subject: CONTRIBUTION_WORKSPACE_SUBJECT,
          target: rel,
          message: error.message,
        });
        continue;
      }
      throw error;
    }
    if (entry.name.startsWith('app-')) appResidue.push(rel);
    else if (entry.name.startsWith('devtools-')) devtoolsResidue.push(rel);
  }

  return {
    appResidue: appResidue.sort(compareCodeUnits),
    devtoolsResidue: devtoolsResidue.sort(compareCodeUnits),
    containmentViolations,
  };
}

async function walkContainedDirectory(
  project: PathContainment,
  fs: FileSystemPort,
  rootRel: string,
  absoluteDir: string,
  prefix: string,
  outFiles: string[],
  violations: ContainmentFinding[],
): Promise<void> {
  for (const entry of await fs.readDir(absoluteDir)) {
    const childName = prefix ? `${prefix}/${entry.name}` : entry.name;
    const childRel = `${rootRel}/${childName}`;
    let resolved;
    try {
      resolved = await project.resolve(childRel);
    } catch (error) {
      if (error instanceof PathContainmentError) {
        violations.push({
          subject: CONTRIBUTION_WORKSPACE_SUBJECT,
          target: childRel,
          message: error.message,
        });
        continue;
      }
      throw error;
    }
    const linkIssue = await checkSymlinkOnRealFs(resolved.path, fs);
    if (linkIssue) {
      violations.push({
        subject: CONTRIBUTION_WORKSPACE_SUBJECT,
        target: childRel,
        message: linkIssue,
      });
      continue;
    }
    if (entry.isDirectory) {
      await walkContainedDirectory(
        project,
        fs,
        rootRel,
        resolved.path,
        childName,
        outFiles,
        violations,
      );
    } else {
      outFiles.push(childName);
    }
  }
}

async function checkSymlinkAncestors(
  project: PathContainment,
  relPath: string,
  fs: FileSystemPort,
): Promise<string | undefined> {
  if (!fs.physicalPath) return undefined;
  const segments = relPath.split('/').filter((segment) => segment.length > 0 && segment !== '.');
  let cursor = '';
  for (const segment of segments) {
    cursor = cursor ? `${cursor}/${segment}` : segment;
    const resolved = await project.resolve(cursor);
    const issue = await checkSymlinkOnRealFs(resolved.path, fs);
    if (issue) return issue;
  }
  return undefined;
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

function bytesEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index++) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}
