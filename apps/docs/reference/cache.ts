/**
 * Keeps the records of a package until its sources change.
 *
 * The key is a hash of the files of the package, of every workspace package that it imports, of
 * `deno.lock`, of the Deno version and of the code that reads the records.
 */
import { dirname, fromFileUrl, join, relative } from '@std/path';

const IMPORT = /['"](@netscript\/[\w-]+)(?:\/[^'"]*)?['"]/g;
const SKIPPED_FOLDERS = new Set(['node_modules', 'tests', 'e2e', 'dist', 'benchmarks']);

/** The hash of each workspace package by its name. */
export class SourceHashes {
  readonly #folders: ReadonlyMap<string, string>;
  readonly #packages = new Map<string, Promise<PackageSources>>();
  readonly #base: Promise<string>;

  private constructor(folders: ReadonlyMap<string, string>, base: Promise<string>) {
    this.#folders = folders;
    this.#base = base;
  }

  static async open(repoRoot: string): Promise<SourceHashes> {
    const folders = new Map<string, string>();
    for (const collection of ['packages', 'plugins']) {
      for await (const { isDirectory, name } of Deno.readDir(join(repoRoot, collection))) {
        if (!isDirectory) continue;
        const folder = join(repoRoot, collection, name);
        const manifestPath = join(folder, 'deno.json');
        let manifest: string | undefined;
        try {
          manifest = await Deno.readTextFile(manifestPath);
        } catch (error) {
          if (!(error instanceof Deno.errors.NotFound)) {
            throw new Error(`Failed to read package manifest ${manifestPath}: ${error}`, {
              cause: error,
            });
          }
        }
        if (manifest) folders.set(JSON.parse(manifest).name, folder);
      }
    }
    return new SourceHashes(folders, hashOfTools(repoRoot));
  }

  /** The hash for the records of one package. */
  async of(packageName: string): Promise<string> {
    const seen = new Set<string>();
    const queue = [packageName];
    for (const name of queue) {
      if (seen.has(name) || !this.#folders.has(name)) continue;
      seen.add(name);
      queue.push(...(await this.#read(name)).imports);
    }
    const parts = [await this.#base];
    for (const name of [...seen].sort()) parts.push(`${name} ${(await this.#read(name)).hash}`);
    return await sha256(parts.join('\n'));
  }

  #read(name: string): Promise<PackageSources> {
    const known = this.#packages.get(name);
    if (known) return known;
    const sources = readSources(this.#folders.get(name)!);
    this.#packages.set(name, sources);
    return sources;
  }
}

interface PackageSources {
  readonly hash: string;
  readonly imports: readonly string[];
}

/** Return the stored value for this hash, or compute and store it. */
export async function cached<T>(
  directory: string,
  name: string,
  hash: string,
  compute: () => Promise<T>,
): Promise<{ readonly value: T; readonly hit: boolean }> {
  const file = join(directory, `${name.replaceAll(/[^\w.-]/g, '_')}.json`);
  let stored: { hash?: string; value?: T } | undefined;
  try {
    stored = JSON.parse(await Deno.readTextFile(file)) as { hash?: string; value?: T };
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound) && !(error instanceof SyntaxError)) {
      throw new Error(`Failed to read reference cache ${file}: ${error}`, { cause: error });
    }
  }
  // One file for each package, so an old version never stays in the folder.
  if (stored?.hash === hash && stored.value !== undefined) {
    return { value: stored.value, hit: true };
  }
  const value = await compute();
  await Deno.mkdir(dirname(file), { recursive: true });
  // Another build can read the folder, so the file appears complete.
  const part = `${file}.${crypto.randomUUID()}`;
  await Deno.writeTextFile(part, JSON.stringify({ hash, value }));
  await Deno.rename(part, file);
  return { value, hit: false };
}

async function readSources(folder: string): Promise<PackageSources> {
  const imports = new Set<string>();
  const parts: string[] = [];
  for (const path of await listSources(folder)) {
    const source = await Deno.readTextFile(path);
    for (const [, name] of source.matchAll(IMPORT)) imports.add(name);
    parts.push(`${relative(folder, path)} ${await sha256(source)}`);
  }
  return { hash: await sha256(parts.join('\n')), imports: [...imports] };
}

async function listSources(folder: string): Promise<string[]> {
  const files: string[] = [];
  for await (const entry of Deno.readDir(folder)) {
    const path = join(folder, entry.name);
    if (entry.isDirectory) {
      const skipped = entry.name.startsWith('.') || SKIPPED_FOLDERS.has(entry.name);
      if (!skipped) files.push(...await listSources(path));
    } else if (/\.(?:tsx?|mts|json)$/.test(entry.name) && !/[._]test\.tsx?$/.test(entry.name)) {
      files.push(path);
    }
  }
  return files.sort();
}

async function hashOfTools(repoRoot: string): Promise<string> {
  const here = dirname(fromFileUrl(import.meta.url));
  const readers = [
    ...['cache', 'commands', 'modules', 'render-type', 'types'].map((name) =>
      join(here, `${name}.ts`)
    ),
    ...['cli-command-tree', 'export-corpus-doc-command', 'generate-export-surface-corpus']
      .map((name) => join(repoRoot, '.llm/tools/docs', `${name}.ts`)),
    join(repoRoot, 'deno.lock'),
  ];
  const texts = await Promise.all(readers.map((path) => Deno.readTextFile(path)));
  return await sha256([Deno.version.deno, ...texts].join('\n'));
}

async function sha256(source: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source));
  return new Uint8Array(digest).toHex();
}
