/**
 * @module infrastructure/db/prisma-inputs
 *
 * Finds the files that decide what `netscript db adopt` does in a workspace.
 */

import type { PrismaSourceFile } from '@netscript/database-drizzle/prisma-source';
import { join } from '@std/path';
import { sha256Hex } from '../../domain/db/command-approval.ts';
import { ConfinedPullError } from './confined-pull-stager.ts';

/** Workspace that `netscript db adopt` converts. */
const WORKSPACE = 'database/postgres';
/** Files of a converted workspace that decide which migration counts as applied. */
const RECORDED_FILES = ['spaces/public/migrations.generated.ts', 'spaces/public/snapshot.json'];
/** Folders that hold copies or tool output, never the source of a schema. */
const FOREIGN_FOLDERS = new Set(['node_modules', '.git', '.generated']);

async function readTextIfExists(path: string): Promise<string | undefined> {
  try {
    return await Deno.readTextFile(path);
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return undefined;
    throw error;
  }
}

/** Visit the files below a folder. Links are followed once. */
async function* walkFiles(folder: string): AsyncGenerator<string> {
  const visited = new Set<string>();
  const pending = [folder];
  for (let path = pending.pop(); path !== undefined; path = pending.pop()) {
    let names: string[];
    try {
      const { isFile, isDirectory } = await Deno.stat(path);
      if (isFile) yield path;
      if (!isDirectory) continue;
      const real = await Deno.realPath(path);
      if (visited.has(real)) continue;
      visited.add(real);
      names = await Array.fromAsync(Deno.readDir(path), ({ name }) => name);
    } catch (error) {
      // The data folder of a local database can belong to another user.
      if (
        error instanceof Deno.errors.NotFound || error instanceof Deno.errors.PermissionDenied
      ) continue;
      throw error;
    }
    for (const name of names) {
      if (!FOREIGN_FOLDERS.has(name)) pending.push(join(path, name));
    }
  }
}

/** Whether a database workspace has a Prisma schema. */
export async function hasPrismaFiles(workspaceDir: string): Promise<boolean> {
  for await (const path of walkFiles(workspaceDir)) {
    if (path.endsWith('.prisma')) return true;
  }
  return false;
}

/**
 * Hash what `netscript db adopt` converts, writes to the journal and removes.
 *
 * The files come from the function that the command itself uses, so an approval covers exactly them.
 *
 * @throws ConfinedPullError when the files of the Prisma schema are not known.
 */
export async function hashAdoptInputs(projectRoot: string): Promise<string> {
  const { readPrismaSource } = await import('@netscript/database-drizzle/prisma-source');
  const source = await readPrismaSource(projectRoot, WORKSPACE);
  const [problem] = source.problems;
  if (problem) {
    throw new ConfinedPullError(
      'prisma_source_unreadable',
      `The files that this command converts are not known. ${problem.file}: ${problem.message}`,
    );
  }
  const texts = (files: readonly PrismaSourceFile[]): readonly (readonly [string, string])[] =>
    files.map(({ file, content }) => [file, content] as const);
  const { cleanup } = source;
  const recorded: (string | null)[] = [];
  for (const name of RECORDED_FILES) {
    recorded.push(await readTextIfExists(join(projectRoot, WORKSPACE, name)) ?? null);
  }
  return await sha256Hex(JSON.stringify([
    source.location ?? null,
    texts(source.files),
    texts(source.unread),
    texts(source.settings),
    cleanup
      ? [cleanup.record, ...cleanup.files, ...cleanup.changed].map(({ content }) => content)
      : null,
    recorded,
  ]));
}
