import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import {
  contentHash,
  parseCleanupRecord,
  PRISMA_CLEANUP_FILE,
  type RecordedFile,
} from './cleanup.ts';
import { readPrismaConfigPath } from './config.ts';

/** One file with its text. */
export interface PrismaSourceFile {
  /** Path relative to the project root, with `/` between its parts. */
  readonly file: string;
  /** Path of the entry on disk. */
  readonly path: string;
  /** Text of the file. */
  readonly content: string;
}

/** Reason why a Prisma schema cannot be read in full. */
export interface PrismaSourceProblem {
  /** File relative to the project root. */
  readonly file: string;
  /** What cannot be read, and what to do. */
  readonly message: string;
}

/** Files that a stopped run of `netscript db adopt` still has to remove. */
export interface PrismaCleanup {
  /** Record of the stopped run. */
  readonly record: PrismaSourceFile;
  /** Converted files that are still there. */
  readonly files: readonly PrismaSourceFile[];
  /** Files with another text than the converted one. */
  readonly changed: readonly PrismaSourceFile[];
}

/** The files of one Prisma schema. */
export interface PrismaSource {
  /** Schema file or folder relative to the project root. */
  readonly location?: string;
  /** Files of the schema: one file, or every `.prisma` file of a folder at any depth. */
  readonly files: readonly PrismaSourceFile[];
  /**
   * `.prisma` files that Prisma would not read, so that their models would be missing. Copies in
   * `node_modules`, `.git` and `.generated` outside the schema are left out.
   */
  readonly unread: readonly PrismaSourceFile[];
  /** Files that decide where the schema is. */
  readonly settings: readonly PrismaSourceFile[];
  /** Present after a run that stopped while it removed the converted files. */
  readonly cleanup?: PrismaCleanup;
  /** Reasons why the schema cannot be read in full. Empty when every file was read. */
  readonly problems: readonly PrismaSourceProblem[];
}

const CONFIG_EXTENSIONS = ['js', 'ts', 'mjs', 'cjs', 'mts', 'cts'] as const;
const CONFIG_NAMES = ['prisma.config', '.config/prisma'] as const;
/** Folders outside the schema that hold copies or tool output. Below the schema, none is skipped. */
const FOREIGN_FOLDERS: ReadonlySet<string> = new Set(['node_modules', '.git', '.generated']);

const hasCode = (error: unknown, ...codes: readonly string[]): boolean =>
  codes.includes((error as { readonly code?: string }).code ?? '');

/** Run a file operation. A path that does not exist gives `undefined`. */
async function ifExists<T>(work: Promise<T>): Promise<T | undefined> {
  try {
    return await work;
  } catch (error) {
    if (hasCode(error, 'ENOENT', 'ENOTDIR')) return undefined;
    throw error;
  }
}

/** Reads the files of one project, and collects what stops the reading. */
class SourceReader {
  readonly problems: PrismaSourceProblem[] = [];
  readonly settings: PrismaSourceFile[] = [];

  constructor(readonly root: string) {}

  display(path: string): string {
    return relative(this.root, path).split(sep).join('/');
  }

  report(path: string, message: string): void {
    this.problems.push({ file: this.display(path) || '.', message });
  }

  async read(path: string): Promise<PrismaSourceFile> {
    return { file: this.display(path), path, content: await readFile(path, 'utf8') };
  }

  async readIfExists(path: string): Promise<PrismaSourceFile | undefined> {
    return await ifExists(this.read(path));
  }

  /** List the `.prisma` files at a path. Links are followed once, as Prisma does. */
  async list(root: string, skip: ReadonlySet<string> = new Set()): Promise<readonly string[]> {
    const files: string[] = [];
    const visited = new Set<string>();
    const visit = async (path: string): Promise<void> => {
      const info = await ifExists(stat(path));
      if (info?.isFile() && path.endsWith('.prisma')) files.push(path);
      if (!info?.isDirectory()) return;
      const real = await realpath(path);
      if (visited.has(real)) return;
      visited.add(real);
      let names: string[];
      try {
        names = await readdir(path);
      } catch (error) {
        if (!hasCode(error, 'EACCES', 'EPERM')) throw error;
        this.report(path, 'The command cannot read this folder, which can have `.prisma` files.');
        return;
      }
      for (const name of names.sort()) if (!skip.has(name)) await visit(join(path, name));
    };
    await visit(root);
    return files;
  }
}

/** Schema path that the settings name. `null` when they do not say it in a readable way. */
async function configuredPath(
  reader: SourceReader,
  directories: readonly string[],
): Promise<string | null | undefined> {
  for (const directory of directories) {
    for (const name of CONFIG_NAMES) {
      for (const extension of CONFIG_EXTENSIONS) {
        const config = await reader.readIfExists(join(directory, `${name}.${extension}`));
        if (!config) continue;
        reader.settings.push(config);
        const found = readPrismaConfigPath(config.content, config.path);
        if (found.kind === 'path') return found.path;
        // A config file without a schema path still marks the Prisma project.
        if (found.kind === 'none') return undefined;
        reader.report(config.path, found.message);
        return null;
      }
    }
    const manifest = await reader.readIfExists(join(directory, 'package.json'));
    if (!manifest) continue;
    reader.settings.push(manifest);
    try {
      const { prisma } = JSON.parse(manifest.content) as { prisma?: { schema?: unknown } };
      if (prisma?.schema === undefined) continue;
      if (typeof prisma.schema === 'string') return resolve(directory, prisma.schema);
      reader.report(manifest.path, 'The value of `prisma.schema` is not text.');
    } catch {
      reader.report(manifest.path, 'The file is not valid JSON.');
    }
    return null;
  }
  return undefined;
}

/** Find the schema files, and every other place that could hold a part of the schema. */
async function findSchema(
  reader: SourceReader,
  workspaceDir: string,
): Promise<{
  readonly location?: string;
  readonly files: readonly string[];
  readonly others: readonly string[];
}> {
  const directories = [workspaceDir, reader.root];
  const configured = await configuredPath(reader, directories);
  const others = [...await reader.list(workspaceDir, FOREIGN_FOLDERS)];
  if (configured === null) return { files: [], others };
  if (configured !== undefined) {
    return { location: configured, files: await reader.list(configured), others };
  }
  const places = directories.flatMap((directory) => [
    join(directory, 'schema'),
    join(directory, 'schema.prisma'),
    join(directory, 'prisma', 'schema.prisma'),
    join(directory, 'prisma'),
  ]);
  for (const [index, location] of places.entries()) {
    const files = await reader.list(location);
    if (files.length === 0) continue;
    for (const place of places.slice(index + 1)) {
      others.push(...await reader.list(place, FOREIGN_FOLDERS));
    }
    return { location, files, others };
  }
  return { files: [], others };
}

/**
 * Say why a file cannot be removed together with its text: it is a link, or a folder of its path
 * leads out of the project.
 *
 * @param projectRoot Root folder of the project.
 * @param path Path of the file on disk.
 * @returns The reason, or `undefined` for a file inside the project and for a path that is gone.
 */
export async function describePlaceProblem(
  projectRoot: string,
  path: string,
): Promise<string | undefined> {
  const info = await ifExists(lstat(path));
  if (!info) return undefined;
  const [root, folder] = await Promise.all([realpath(projectRoot), realpath(dirname(path))]);
  if (folder !== root && !folder.startsWith(root + sep)) {
    return 'This file is in a folder outside the project. Copy the folder into the project.';
  }
  return info.isSymbolicLink() ? 'This file is a link. Put the file itself here.' : undefined;
}

/** Report the files that the command cannot remove together with their text. */
async function checkPlaces(
  reader: SourceReader,
  paths: Iterable<string>,
): Promise<ReadonlySet<string>> {
  const refused = new Set<string>();
  for (const path of new Set(paths)) {
    const problem = await describePlaceProblem(reader.root, path);
    if (problem === undefined) continue;
    refused.add(path);
    reader.report(path, problem);
  }
  return refused;
}

/** Split the files that are left after a stopped run into unchanged and changed ones. */
async function readCleanup(
  reader: SourceReader,
  record: PrismaSourceFile,
  paths: readonly (RecordedFile & { readonly path: string })[],
  refused: ReadonlySet<string>,
): Promise<PrismaCleanup> {
  const files: PrismaSourceFile[] = [];
  const changed: PrismaSourceFile[] = [];
  for (const { path, sha256 } of paths) {
    const left = refused.has(path) ? undefined : await reader.readIfExists(path);
    if (left) (contentHash(left.content) === sha256 ? files : changed).push(left);
  }
  return { record, files, changed };
}

/**
 * Read the Prisma schema of a database workspace as Prisma does.
 *
 * The schema path comes from the Prisma config file, `package.json` or the default places. The
 * config file is parsed and never runs, because it can open connections and read secrets. A path
 * that only the running file knows is a problem.
 *
 * `netscript db adopt` converts and removes exactly the `files` of the result.
 *
 * @example
 * ```ts
 * import { readPrismaSource } from '@netscript/database-drizzle/prisma-source';
 * const { files, problems } = await readPrismaSource('.', 'database/postgres');
 * ```
 * @param projectRoot Root folder of the project.
 * @param workspace Database workspace relative to the project root, such as `database/postgres`.
 * @returns The files with their text, and the reasons why the schema cannot be read in full.
 */
export async function readPrismaSource(
  projectRoot: string,
  workspace: string,
): Promise<PrismaSource> {
  const reader = new SourceReader(resolve(projectRoot));
  const { location, files, others } = await findSchema(reader, join(reader.root, workspace));
  const record = await reader.readIfExists(join(reader.root, workspace, PRISMA_CLEANUP_FILE));
  const recorded = (record && parseCleanupRecord(record.content))
    ?.map((entry) => ({ ...entry, path: join(reader.root, entry.file) }));
  if (record && !recorded) {
    reader.report(record.path, 'This is not a record of `netscript db adopt`. Rename the file.');
  }
  const refused = await checkPlaces(reader, [
    ...files,
    ...record && recorded ? [record.path, ...recorded.map(({ path }) => path)] : [],
  ]);

  const known = new Set<string>();
  const addAll = async (paths: readonly string[]): Promise<PrismaSourceFile[]> => {
    const added: PrismaSourceFile[] = [];
    for (const path of paths) {
      const real = await realpath(path);
      if (known.has(real)) continue;
      known.add(real);
      added.push(await reader.read(path));
    }
    return added;
  };

  const cleanup = record && recorded && await readCleanup(reader, record, recorded, refused);
  for (const { path } of [...cleanup?.files ?? [], ...cleanup?.changed ?? []]) {
    known.add(await realpath(path));
  }
  // The schema is converted already, so a file that the record does not have is not a part of it.
  const converts = cleanup === undefined;
  const unread = converts ? others : [...files, ...others].filter((path) => !refused.has(path));
  return {
    ...(location !== undefined && converts ? { location: reader.display(location) } : {}),
    files: converts ? await addAll(files) : [],
    unread: await addAll(unread),
    settings: reader.settings,
    ...(cleanup && { cleanup }),
    problems: reader.problems,
  };
}
