/**
 * Shared transactional replace-set engine.
 *
 * Mechanism:
 * 1. Pre-flight path containment via `createPathContainment` on every target, staging, backup,
 *    and config path before the first mutation, plus crash recovery of any stranded family backup.
 * 2. Deterministic staging under `.netscript/generated/.staging/<family>-<txid>/`.
 * 3. `deno check --unstable-kv` on `<stagingDir>/<checkFileName>` against a scratch lock copy.
 * 4. Byte-identical comparison against live `targetDir`: skip swap and preserve mtimes when equal.
 * 5. Two-rename directory swap via `Deno.rename` with backup rollback on swap errors and
 *    start-of-transaction crash recovery if a prior run died between the two renames.
 *
 * @module
 */

import { dirname } from '@std/path';
import {
  type ContainedPath,
  createPathContainment,
  type PathContainment,
  resolveLexicalContainedPath,
} from '../../../../kernel/application/paths/path-containment.ts';
import { PathContainmentError } from '../../../../kernel/domain/errors/path-containment-error.ts';
import { DenoProcess } from '../../../../kernel/adapters/runtime/process/deno-process.ts';
import { createDefaultReplaceSetCheckRunner } from './check-runner.ts';
import {
  type ReplaceSetFileOps,
  ReplaceSetSwapError,
  ReplaceSetTypeCheckError,
  type TransactionalFile,
  type TransactionalReplaceSetDependencies,
  type TransactionalReplaceSetHooks,
  type TransactionalReplaceSetRequest,
  type TransactionalReplaceSetResult,
} from './contracts.ts';
import {
  cleanupReplaceSetStaging,
  compareCodeUnits,
  DENO_REPLACE_SET_FILE_OPS,
  isReplaceSetByteIdentical,
  type PlannedReplaceSetFile,
  pruneDirectoryIfEmpty,
  recoverReplaceSetFromCrash,
} from './replace-set-fs.ts';

export { createDefaultReplaceSetCheckRunner };

const DEFAULT_STAGING_PARENT = '.netscript/generated/.staging';
const FAMILY_PATTERN = /^[a-z][a-z0-9-]*$/;

/**
 * Execute one L12 transactional replace-set emission.
 *
 * Every path (target directory, staging parent, staging directory, backup directory, every file in
 * the replace-set, and any existing target entries or project `deno.json`) is proven contained
 * inside `request.projectRoot` before the first filesystem mutation.
 */
export async function executeTransactionalReplaceSet(
  request: TransactionalReplaceSetRequest,
  dependencies: TransactionalReplaceSetDependencies,
): Promise<TransactionalReplaceSetResult> {
  assertValidRequest(request);
  const fileOps: ReplaceSetFileOps = { ...DENO_REPLACE_SET_FILE_OPS, ...dependencies.fileOps };
  const project = await createPathContainment(request.projectRoot, { fs: dependencies.fs });
  const targetDirRel = normalizeRelativeDir(request.targetDir);
  const stagingParentRel = normalizeRelativeDir(
    request.stagingParentDir ?? DEFAULT_STAGING_PARENT,
  );
  const sortedFiles = [...request.files].sort((left, right) =>
    compareCodeUnits(left.name, right.name)
  );
  const txid = `${Date.now().toString(36).padStart(12, '0')}-${crypto.randomUUID().slice(0, 8)}`;
  const stagingDirRel = `${stagingParentRel}/${request.family}-${txid}`;
  const backupDirRel = `${stagingParentRel}/${request.family}-${txid}.backup`;

  // Phase 1: pre-flight containment on every path BEFORE any mutation.
  const containedTarget = await resolveRealDirectoryTarget(project, targetDirRel, fileOps);
  const containedStagingParent = await resolveRealDirectoryTarget(
    project,
    stagingParentRel,
    fileOps,
  );
  const containedStaging = await project.resolve(stagingDirRel);
  const containedBackup = await project.resolve(backupDirRel);
  const plannedFiles = await preflightPlannedFiles(
    project,
    containedTarget,
    containedStaging,
    targetDirRel,
    stagingDirRel,
    sortedFiles,
  );
  if (!request.dryRun) {
    await recoverReplaceSetFromCrash({
      project,
      family: request.family,
      targetPath: containedTarget.path,
      stagingParentRel,
      stagingParentPath: containedStagingParent.path,
      fileOps,
      inspectDirectory: inspectExistingTargetEntries,
    });
  }
  await inspectExistingTargetEntries(project, targetDirRel, containedTarget.path, fileOps);
  const configPath = await resolveProjectConfig(project, fileOps);

  const checkEntry = plannedFiles.find((entry) => entry.name === request.checkFileName);
  if (!checkEntry) {
    throw new Error(
      `Check file "${request.checkFileName}" is not present in the ${request.family} replace-set.`,
    );
  }

  let stagedCreated = false;
  try {
    // Phase 2: stage every file into the isolated staging directory.
    await fileOps.mkdir(containedStagingParent.path, true);
    await fileOps.mkdir(containedStaging.path, false);
    stagedCreated = true;
    for (const entry of plannedFiles) {
      const parent = dirname(entry.stagedPath);
      if (parent !== containedStaging.path) await fileOps.mkdir(parent, true);
      await fileOps.writeNewFile(entry.stagedPath, entry.content);
    }
    await dependencies.hooks?.afterStageWrite?.({
      stagingDir: containedStaging.path,
      targetDir: containedTarget.path,
      files: plannedFiles.map((entry) => entry.stagedPath),
    });

    // Phase 3: run `deno check` on the staged check module before touching live files.
    const checkRunner = dependencies.checkRunner ??
      createDefaultReplaceSetCheckRunner(dependencies.process ?? new DenoProcess());
    const checkResult = await checkRunner({
      projectRoot: project.root.physicalPath,
      stagingDir: containedStaging.path,
      checkFilePath: checkEntry.stagedPath,
      configPath,
      denoCommand: dependencies.denoCommand,
    });
    if (!checkResult.ok) {
      throw new ReplaceSetTypeCheckError(
        request.family,
        `${targetDirRel}/${request.checkFileName}`,
        checkResult.exitCode,
        checkResult.diagnostic,
      );
    }
    await dependencies.hooks?.afterCheck?.({
      stagingDir: containedStaging.path,
      checkFilePath: checkEntry.stagedPath,
    });

    const resultFiles = plannedFiles.map((entry) => `${targetDirRel}/${entry.name}`);
    const checkFile = `${targetDirRel}/${request.checkFileName}`;

    // Phase 4: byte-identical skip (preserves existing live mtimes/inodes).
    if (await isReplaceSetByteIdentical(containedTarget.path, plannedFiles, fileOps)) {
      await cleanupReplaceSetStaging(containedStaging.path, containedStagingParent.path, fileOps);
      stagedCreated = false;
      return {
        family: request.family,
        targetDir: targetDirRel,
        files: resultFiles,
        checkFile,
        outcome: 'unchanged',
      };
    }

    if (request.dryRun) {
      await cleanupReplaceSetStaging(containedStaging.path, containedStagingParent.path, fileOps);
      stagedCreated = false;
      return {
        family: request.family,
        targetDir: targetDirRel,
        files: resultFiles,
        checkFile,
        outcome: 'dry-run',
      };
    }

    // Phase 5: two-rename directory swap with backup rollback.
    await dependencies.hooks?.beforeSwap?.({
      stagingDir: containedStaging.path,
      targetDir: containedTarget.path,
      backupDir: containedBackup.path,
    });
    await swapReplaceSetDirectories({
      family: request.family,
      targetDirRel,
      targetPath: containedTarget.path,
      stagingPath: containedStaging.path,
      backupPath: containedBackup.path,
      fileOps,
      hooks: dependencies.hooks,
    });
    stagedCreated = false;
    await pruneDirectoryIfEmpty(containedStagingParent.path, fileOps);

    return {
      family: request.family,
      targetDir: targetDirRel,
      files: resultFiles,
      checkFile,
      outcome: 'written',
    };
  } catch (error) {
    if (stagedCreated) {
      await cleanupReplaceSetStaging(containedStaging.path, containedStagingParent.path, fileOps);
    }
    throw error;
  }
}

function assertValidRequest(request: TransactionalReplaceSetRequest): void {
  if (!FAMILY_PATTERN.test(request.family)) {
    throw new Error(
      `Transactional replace-set family ${
        JSON.stringify(request.family)
      } must match ${FAMILY_PATTERN}.`,
    );
  }
  if (request.files.length === 0) {
    throw new Error(
      `Transactional replace-set for "${request.family}" must contain at least one file.`,
    );
  }
  const seen = new Set<string>();
  for (const file of request.files) {
    if (seen.has(file.name)) {
      throw new Error(
        `Transactional replace-set for "${request.family}" contains duplicate file "${file.name}".`,
      );
    }
    seen.add(file.name);
  }
  if (!seen.has(request.checkFileName)) {
    throw new Error(
      `Transactional replace-set for "${request.family}" is missing check file "${request.checkFileName}".`,
    );
  }
}

function normalizeRelativeDir(path: string): string {
  return path.replaceAll('\\', '/').replace(/\/+$/, '');
}

async function resolveRealDirectoryTarget(
  project: PathContainment,
  relativeDir: string,
  fileOps: ReplaceSetFileOps,
): Promise<ContainedPath> {
  const contained = await project.resolve(relativeDir);
  const segments = relativeDir.split('/').filter((segment) => segment.length > 0);
  let prefix = '';
  for (const segment of segments) {
    prefix = prefix ? `${prefix}/${segment}` : segment;
    const step = await project.resolve(prefix);
    const info = await fileOps.lstat(step.path);
    if (!info) break;
    if (info.isSymlink) {
      throw new PathContainmentError(
        'link-escape',
        project.root.path,
        relativeDir,
        `Path "${relativeDir}" traverses symbolic link "${prefix}"; generated directories must be real directories.`,
      );
    }
    if (!info.isDirectory) {
      throw new PathContainmentError(
        'invalid',
        project.root.path,
        relativeDir,
        `Path "${relativeDir}" has non-directory component "${prefix}".`,
      );
    }
  }
  return contained;
}

async function preflightPlannedFiles(
  project: PathContainment,
  containedTarget: ContainedPath,
  containedStaging: ContainedPath,
  targetDirRel: string,
  stagingDirRel: string,
  files: readonly TransactionalFile[],
): Promise<readonly PlannedReplaceSetFile[]> {
  const encoder = new TextEncoder();
  const planned: PlannedReplaceSetFile[] = [];
  for (const file of files) {
    const lexicalTarget = resolveLexicalContainedPath(containedTarget.path, file.name);
    const lexicalStaged = resolveLexicalContainedPath(containedStaging.path, file.name);
    const resolvedTarget = await project.resolve(`${targetDirRel}/${file.name}`);
    const resolvedStaged = await project.resolve(`${stagingDirRel}/${file.name}`);
    if (resolvedTarget.path !== lexicalTarget || resolvedStaged.path !== lexicalStaged) {
      throw new PathContainmentError(
        'escape',
        containedTarget.path,
        file.name,
        `File "${file.name}" resolves outside ${containedTarget.path}.`,
      );
    }
    planned.push({
      name: file.name,
      content: file.content,
      bytes: encoder.encode(file.content),
      targetPath: resolvedTarget.path,
      stagedPath: resolvedStaged.path,
    });
  }
  return planned;
}

async function inspectExistingTargetEntries(
  project: PathContainment,
  relativeDir: string,
  absoluteDir: string,
  fileOps: ReplaceSetFileOps,
): Promise<void> {
  const info = await fileOps.lstat(absoluteDir);
  if (!info) return;
  for (const entry of await fileOps.readDir(absoluteDir)) {
    const entryRel = `${relativeDir}/${entry.name}`;
    const resolved = await project.resolve(entryRel);
    if (entry.isSymlink) {
      throw new PathContainmentError(
        'link-escape',
        project.root.path,
        entryRel,
        `Existing entry "${entryRel}" inside ${absoluteDir} is a symbolic link (${resolved.physicalPath}).`,
      );
    }
    if (entry.isDirectory) {
      await inspectExistingTargetEntries(project, entryRel, resolved.path, fileOps);
    }
  }
}

async function resolveProjectConfig(
  project: PathContainment,
  fileOps: ReplaceSetFileOps,
): Promise<string | undefined> {
  for (const name of ['deno.json', 'deno.jsonc']) {
    const resolved = await project.resolve(name);
    const info = await fileOps.lstat(resolved.path);
    if (!info) continue;
    if (info.isSymlink) {
      throw new PathContainmentError(
        'link-escape',
        project.root.path,
        name,
        `Project config "${name}" is a symbolic link; refusing to check against a linked config.`,
      );
    }
    if (info.isFile) return resolved.path;
  }
  return undefined;
}

async function swapReplaceSetDirectories(options: {
  readonly family: string;
  readonly targetDirRel: string;
  readonly targetPath: string;
  readonly stagingPath: string;
  readonly backupPath: string;
  readonly fileOps: ReplaceSetFileOps;
  readonly hooks?: TransactionalReplaceSetHooks;
}): Promise<void> {
  const { family, targetDirRel, targetPath, stagingPath, backupPath, fileOps, hooks } = options;
  await fileOps.mkdir(dirname(targetPath), true);
  const existing = await fileOps.lstat(targetPath);
  if (!existing) {
    try {
      await fileOps.rename(stagingPath, targetPath);
    } catch (error) {
      throw new ReplaceSetSwapError(family, targetDirRel, true, error);
    }
    return;
  }
  try {
    await fileOps.rename(targetPath, backupPath);
  } catch (error) {
    throw new ReplaceSetSwapError(family, targetDirRel, true, error);
  }
  try {
    await hooks?.afterBackupRename?.({
      stagingDir: stagingPath,
      targetDir: targetPath,
      backupDir: backupPath,
    });
    await fileOps.rename(stagingPath, targetPath);
  } catch (swapError) {
    let rolledBack = false;
    try {
      await fileOps.rename(backupPath, targetPath);
      rolledBack = true;
    } catch {
      rolledBack = false;
    }
    throw new ReplaceSetSwapError(family, targetDirRel, rolledBack, swapError);
  }
  await fileOps.remove(backupPath, true).catch(() => undefined);
}
