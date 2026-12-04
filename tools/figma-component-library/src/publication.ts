import { basename } from 'jsr:@std/path@1/basename';
import { dirname } from 'jsr:@std/path@1/dirname';
import { join } from 'jsr:@std/path@1/join';
import { resolve } from 'jsr:@std/path@1/resolve';

/** Prefix of the private staging directory created beside the publication target. */
export const PUBLICATION_STAGING_PREFIX = '.figma-publish-';

interface StagedFile {
  readonly name: string;
  readonly size: number;
  readonly dev: number | null;
  readonly ino: number | null;
}

async function assertPinnedDirectory(
  path: string,
  expected: Deno.FileInfo,
  label: string,
): Promise<void> {
  const current = await Deno.lstat(path);
  if (current.isSymlink || !current.isDirectory || await Deno.realPath(path) !== path) {
    throw new Error(`${label} escaped its pinned directory`);
  }
  if (expected.ino !== null && (current.dev !== expected.dev || current.ino !== expected.ino)) {
    throw new Error(`${label} changed during publication`);
  }
}

async function assertAbsent(path: string): Promise<void> {
  try {
    await Deno.lstat(path);
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return;
    throw error;
  }
  throw new Deno.errors.AlreadyExists(`Publication destination already exists: ${path}`);
}

async function verifyStagedFiles(stagingDir: string, staged: readonly StagedFile[]): Promise<void> {
  const expected = new Set(staged.map((entry) => entry.name));
  for await (const entry of Deno.readDir(stagingDir)) {
    if (!expected.has(entry.name)) {
      throw new Error(`Unexpected entry in publication staging directory: ${entry.name}`);
    }
  }
  for (const entry of staged) {
    const info = await Deno.lstat(join(stagingDir, entry.name));
    if (
      info.isSymlink || !info.isFile || info.size !== entry.size ||
      (entry.ino !== null && (info.dev !== entry.dev || info.ino !== entry.ino))
    ) {
      throw new Error(`Staged publication file failed verification: ${entry.name}`);
    }
  }
}

async function discardStaging(
  parent: string,
  parentInfo: Deno.FileInfo,
  stagingDir: string,
  stagingInfo: Deno.FileInfo | undefined,
): Promise<void> {
  if (!stagingInfo) throw new Error('Refusing to remove an unpinned staging directory');
  await assertPinnedDirectory(parent, parentInfo, 'Publication parent');
  await assertPinnedDirectory(stagingDir, stagingInfo, 'Publication staging directory');
  // Recursive removal never follows symlinks; it only ever targets the private staging tree.
  await Deno.remove(stagingDir, { recursive: true });
}

/**
 * Publish an already fully validated flat output set atomically.
 *
 * Files are written and verified inside a private staging directory created in the pinned
 * parent, then the staging directory is renamed onto the absent target in a single
 * `rename`. Any failure before that rename removes only the staging directory, so the live
 * target is never partially created, overwritten or subject to cleanup.
 */
export async function writePublication(
  output: string,
  files: Readonly<Record<string, string>>,
  signal: AbortSignal,
): Promise<void> {
  signal.throwIfAborted();
  const names = Object.keys(files);
  if (
    !names.length ||
    names.some((name) => !/^[a-z][a-z0-9.-]*\.(?:json|ts)$/.test(name) || name.includes('..'))
  ) {
    throw new Error('Invalid publication filenames');
  }
  const resolved = resolve(output);
  const parent = dirname(resolved);
  const leaf = basename(resolved);
  if (!leaf || leaf === '.' || leaf === '..' || parent === resolved) {
    throw new Error('Invalid publication directory');
  }
  // Stable Deno lacks openat/renameat2 dirfds, so the parent is pinned by (dev, ino) and realPath.
  const parentInfo = await Deno.lstat(parent);
  if (parentInfo.isSymlink || !parentInfo.isDirectory || await Deno.realPath(parent) !== parent) {
    throw new Error('Refusing symlinked publication ancestor');
  }
  const pinnedOutput = join(parent, leaf);
  // Fail before any effect if the target exists as anything (file, directory or dangling link).
  await assertAbsent(pinnedOutput);
  signal.throwIfAborted();
  const stagingDir = await Deno.makeTempDir({ dir: parent, prefix: PUBLICATION_STAGING_PREFIX });
  let stagingInfo: Deno.FileInfo | undefined;
  try {
    if (dirname(stagingDir) !== parent) {
      throw new Error('Publication staging directory escaped its pinned parent');
    }
    stagingInfo = await Deno.lstat(stagingDir);
    await assertPinnedDirectory(stagingDir, stagingInfo, 'Publication staging directory');
    const encoder = new TextEncoder();
    const staged: StagedFile[] = [];
    for (const name of [...names].sort()) {
      signal.throwIfAborted();
      const bytes = encoder.encode(files[name]);
      await assertPinnedDirectory(parent, parentInfo, 'Publication parent');
      await assertPinnedDirectory(stagingDir, stagingInfo, 'Publication staging directory');
      const handle = await Deno.open(join(stagingDir, name), { write: true, createNew: true });
      try {
        const stat = await handle.stat();
        let offset = 0;
        while (offset < bytes.length) {
          offset += await handle.write(bytes.subarray(offset));
        }
        staged.push({ name, size: bytes.length, dev: stat.dev, ino: stat.ino });
      } finally {
        handle.close();
      }
    }
    await verifyStagedFiles(stagingDir, staged);
    signal.throwIfAborted();
    await assertPinnedDirectory(parent, parentInfo, 'Publication parent');
    await assertPinnedDirectory(stagingDir, stagingInfo, 'Publication staging directory');
    await assertAbsent(pinnedOutput);
    // A directory rename only succeeds onto an absent name or an empty directory; it never
    // replaces a file, a symlink or a populated directory, and the rename itself is atomic.
    await Deno.rename(stagingDir, pinnedOutput);
  } catch (error) {
    try {
      await discardStaging(parent, parentInfo, stagingDir, stagingInfo);
    } catch (cleanupError) {
      throw new AggregateError(
        [error, cleanupError],
        'Publication failed and staging cleanup aborted',
      );
    }
    throw error;
  }
  // Post-publication confirmation only reports; it never removes or rewrites the live target.
  const published = await Deno.lstat(pinnedOutput);
  if (
    published.isSymlink || !published.isDirectory ||
    (stagingInfo.ino !== null &&
      (published.dev !== stagingInfo.dev || published.ino !== stagingInfo.ino))
  ) {
    throw new Error('Publication destination changed after atomic publish');
  }
}
