/**
 * @module infrastructure/db/prisma-inputs
 *
 * Finds the files that decide what `netscript db adopt` converts: every `.prisma` file, nested ones
 * too, and the settings that can name another schema folder.
 */

import { join, relative } from '@std/path';
import { sha256Hex } from '../../domain/db/command-approval.ts';

/** Folders that hold copies or tool output, never the source of a schema. */
const FOREIGN_FOLDERS = new Set(['node_modules', '.git', '.generated']);
const SETTINGS =
  /(?:^|[\\/])(?:prisma\.config\.[cm]?[jt]s|\.config[\\/]prisma\.[cm]?[jt]s|package\.json)$/;

const isSchema = (path: string): boolean => path.endsWith('.prisma');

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
    if (isSchema(path)) return true;
  }
  return false;
}

/** Hash the path and the text of each file that decides what `db adopt` converts. */
export async function hashPrismaInputs(projectRoot: string): Promise<string> {
  const inputs: (readonly [path: string, text: string])[] = [];
  for await (const path of walkFiles(projectRoot)) {
    if (isSchema(path) || SETTINGS.test(path)) {
      inputs.push([relative(projectRoot, path), await Deno.readTextFile(path)]);
    }
  }
  inputs.sort(([left], [right]) => left < right ? -1 : 1);
  return await sha256Hex(JSON.stringify(inputs));
}
