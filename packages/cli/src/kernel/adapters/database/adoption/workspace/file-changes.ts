/**
 * @module kernel/adapters/database/adoption/workspace/file-changes
 *
 * Checks, writes and removes the files of the workspace. The check runs before the database changes,
 * so that the command does not stop halfway on a folder it cannot write.
 */

import { basename, dirname, join, relative, SEPARATOR } from '@std/path';
import { describePlaceProblem } from '@netscript/database-drizzle/prisma-source';
import { AdoptPlanChangedError } from '../../../../application/database/adopt-prisma-database.ts';
import type {
  AdoptFileChange,
  AdoptSchemaProblem,
} from '../../../../application/database/adopt-schema-plan.ts';

/** File that the command writes. */
export interface WorkspaceFile {
  readonly path: string;
  readonly content: string;
}

/** Show a path relative to the project root, with `/` between its parts. */
export function displayPath(projectRoot: string, path: string): string {
  return relative(projectRoot, path).split(SEPARATOR).join('/');
}

async function statIfExists(path: string): Promise<Deno.FileInfo | undefined> {
  try {
    return await Deno.stat(path);
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return undefined;
    throw error;
  }
}

/** Find the folder in which the first missing folder of a path is created. */
async function existingFolder(path: string): Promise<string> {
  const folder = dirname(path);
  return await statIfExists(folder) || folder === path ? folder : await existingFolder(folder);
}

async function failure(work: () => Promise<void>): Promise<string | undefined> {
  try {
    await work();
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

async function tryFolder(folder: string): Promise<void> {
  // The mode of a folder does not say enough, for example on a read-only file system.
  await Deno.remove(await Deno.makeTempFile({ dir: folder, prefix: '.netscript-adopt-' }));
}

/**
 * Check that every file can be written and removed. No file of the project changes.
 *
 * @returns One problem for each path that cannot be changed.
 */
export async function checkFileChanges(
  projectRoot: string,
  files: readonly WorkspaceFile[],
  removals: readonly string[],
): Promise<readonly AdoptSchemaProblem[]> {
  const problems: AdoptSchemaProblem[] = [];
  const report = (path: string, message: string | undefined): void => {
    if (message !== undefined) {
      problems.push({
        file: displayPath(projectRoot, path) || '.',
        message: `The command cannot write here. ${message}`,
      });
    }
  };
  const folders = new Set<string>();
  for (const { path } of files) {
    const message = await failure(async () => {
      if (await statIfExists(path)) {
        const real = await Deno.realPath(path);
        (await Deno.open(real, { write: true })).close();
        folders.add(dirname(real));
      } else folders.add(await existingFolder(path));
    });
    report(path, message);
  }
  for (const path of removals) folders.add(dirname(path));
  for (const folder of folders) report(folder, await failure(() => tryFolder(folder)));
  return problems;
}

/** Say what happens to each file. */
export async function describeFileChanges(
  projectRoot: string,
  files: readonly WorkspaceFile[],
  removals: readonly string[],
): Promise<readonly AdoptFileChange[]> {
  const changes: AdoptFileChange[] = [];
  for (const { path } of files) {
    changes.push({
      file: displayPath(projectRoot, path),
      action: await statIfExists(path) ? 'replace' : 'create',
    });
  }
  return [
    ...changes,
    ...removals.map((path) => ({
      file: displayPath(projectRoot, path),
      action: 'remove' as const,
    })),
  ];
}

/** Write a file in one step, so that a reader never finds a part of it. */
async function writeFile({ path, content }: WorkspaceFile): Promise<void> {
  await Deno.mkdir(dirname(path), { recursive: true });
  const info = await statIfExists(path);
  // The file behind a link changes, not the link.
  const target = info ? await Deno.realPath(path) : path;
  const temporary = join(dirname(target), `.${basename(target)}.${crypto.randomUUID()}.tmp`);
  try {
    await Deno.writeTextFile(temporary, content);
    if (info?.mode != null && Deno.build.os !== 'windows') {
      await Deno.chmod(temporary, info.mode & 0o777);
    }
    await Deno.rename(temporary, target);
  } catch (error) {
    await Deno.remove(temporary).catch(() => {});
    throw error;
  }
}

/** Write the files and return their paths. */
export async function writeWorkspaceFiles(
  files: readonly WorkspaceFile[],
): Promise<readonly string[]> {
  for (const file of files) await writeFile(file);
  return files.map(({ path }) => path);
}

/**
 * Remove files that still have the given text.
 *
 * @returns Paths of the files that were removed, and of the ones that have another text now.
 * @throws AdoptPlanChangedError when a path is a link now or leads out of the project.
 */
export async function removeUnchangedFiles(
  projectRoot: string,
  files: readonly WorkspaceFile[],
): Promise<{
  readonly removed: readonly string[];
  readonly kept: readonly string[];
}> {
  const removed: string[] = [];
  const kept: string[] = [];
  for (const { path, content } of files) {
    if (await describePlaceProblem(projectRoot, path) !== undefined) {
      throw new AdoptPlanChangedError(`The file ${displayPath(projectRoot, path)}`);
    }
    if (await statIfExists(path) === undefined) continue;
    if (await Deno.readTextFile(path) === content) {
      await Deno.remove(path);
      removed.push(path);
    } else kept.push(path);
  }
  return { removed, kept };
}
