/**
 * @module kernel/adapters/database/adoption/prisma/schema-source
 *
 * Reads the `.prisma` files of a workspace as Prisma does: a single file, or every `.prisma` file
 * of a folder at any depth. A `.prisma` file in the database workspace that Prisma would not read is
 * listed on its own, because its models would be missing.
 */

import { dirname, extname, join, relative, resolve, SEPARATOR } from '@std/path';
import type { AdoptSchemaProblem } from '../../../../application/database/adopt-schema-plan.ts';
import { locatePrismaSchema } from './schema-location.ts';

/** One `.prisma` file that belongs to the schema. */
export interface PrismaSourceFile {
  /** Path relative to the project root, with `/` between its parts. */
  readonly file: string;
  /** Path of the entry on disk. */
  readonly path: string;
  readonly content: string;
}

/** The files of one Prisma schema. */
export interface PrismaSchemaSource {
  /** Schema file or folder relative to the project root. */
  readonly location?: string;
  readonly files: readonly PrismaSourceFile[];
  readonly problems: readonly AdoptSchemaProblem[];
  /** `.prisma` files of the workspace that are not part of the schema. */
  readonly unread: readonly PrismaSourceFile[];
}

/** Folders that hold copies or tool output, never the source of a schema. */
const FOREIGN_FOLDERS = new Set(['node_modules', '.git', '.generated', 'spaces']);

async function statIfExists(path: string): Promise<Deno.FileInfo | undefined> {
  try {
    return await Deno.stat(path);
  } catch (error) {
    if (error instanceof Deno.errors.NotFound || error instanceof Deno.errors.NotADirectory) {
      return undefined;
    }
    throw error;
  }
}

/** List `.prisma` files below a path. Links are followed once, as Prisma does. */
async function listPrismaFiles(
  root: string,
  skip: ReadonlySet<string> = new Set(),
): Promise<readonly string[]> {
  const files: string[] = [];
  const visited = new Set<string>();
  const visit = async (path: string): Promise<void> => {
    const stat = await statIfExists(path);
    if (stat?.isFile && extname(path) === '.prisma') files.push(path);
    if (!stat?.isDirectory) return;
    const real = await Deno.realPath(path);
    if (visited.has(real)) return;
    visited.add(real);
    const names = await Array.fromAsync(Deno.readDir(path), (entry) => entry.name);
    for (const name of names.sort()) {
      if (!skip.has(name)) await visit(join(path, name));
    }
  };
  await visit(root);
  return files;
}

/**
 * Read the Prisma schema of a database workspace.
 *
 * @param projectRoot Root folder of the project.
 * @param workspaceDir Database workspace, such as `database/postgres`.
 * @returns The files with their text, and the reasons why the schema cannot be read in full.
 */
export async function readPrismaSchemaSource(
  projectRoot: string,
  workspaceDir: string,
): Promise<PrismaSchemaSource> {
  const root = resolve(projectRoot);
  const display = (path: string): string => relative(root, path).split(SEPARATOR).join('/');
  const problems: AdoptSchemaProblem[] = [];
  const location = await locatePrismaSchema([workspaceDir, root]);

  let schemaPath: string | undefined;
  let paths: readonly string[] = [];
  if (location.kind === 'unknown') {
    problems.push({ file: display(location.source), message: location.message });
  } else if (location.kind === 'configured') {
    schemaPath = location.path;
    if (await statIfExists(schemaPath)) paths = await listPrismaFiles(schemaPath);
  } else {
    for (const candidate of location.candidates) {
      paths = await listPrismaFiles(candidate);
      if (paths.length > 0) {
        schemaPath = candidate;
        break;
      }
    }
  }

  const readFiles = (list: readonly string[]): Promise<readonly PrismaSourceFile[]> =>
    Promise.all(list.map(async (path) => ({
      file: display(path),
      path,
      content: await Deno.readTextFile(path),
    })));
  const realRoot = await Deno.realPath(root);
  const read = new Set<string>();
  for (const path of paths) {
    read.add(await Deno.realPath(path));
    // The command removes these files, so their folder must belong to the project.
    const folder = await Deno.realPath(dirname(path));
    if (folder !== realRoot && !folder.startsWith(realRoot + SEPARATOR)) {
      problems.push({
        file: display(path),
        message: 'This file is in a folder outside the project. Copy the folder into the project.',
      });
    }
  }
  const unread: string[] = [];
  if (location.kind !== 'unknown') {
    for (const path of await listPrismaFiles(workspaceDir, FOREIGN_FOLDERS)) {
      if (!read.has(await Deno.realPath(path))) unread.push(path);
    }
  }
  return {
    ...(schemaPath === undefined ? {} : { location: display(schemaPath) }),
    files: await readFiles(paths),
    problems,
    unread: await readFiles(unread),
  };
}
