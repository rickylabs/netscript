import { basename } from 'jsr:@std/path@1/basename';
import { dirname } from 'jsr:@std/path@1/dirname';
import { join } from 'jsr:@std/path@1/join';
import { resolve } from 'jsr:@std/path@1/resolve';

interface PinnedFile {
  readonly name: string;
  readonly dev: number | null;
  readonly ino: number | null;
}

async function assertPinnedDirectory(path: string, expected: Deno.FileInfo): Promise<void> {
  const current = await Deno.lstat(path);
  if (current.isSymlink || !current.isDirectory || await Deno.realPath(path) !== path) {
    throw new Error('Publication destination escaped pinned directory');
  }
  if (expected.ino !== null && (current.dev !== expected.dev || current.ino !== expected.ino)) {
    throw new Error('Publication destination changed during write');
  }
}

async function assertPinnedPaths(
  parent: string,
  expectedParent: Deno.FileInfo,
  pinnedOutput: string,
  expectedOutput: Deno.FileInfo,
): Promise<void> {
  await assertPinnedDirectory(parent, expectedParent);
  await assertPinnedDirectory(pinnedOutput, expectedOutput);
}

async function rollbackPublication(
  parent: string,
  expectedParent: Deno.FileInfo,
  pinnedOutput: string,
  expectedOutput: Deno.FileInfo,
  createdFiles: readonly PinnedFile[],
): Promise<void> {
  await assertPinnedPaths(parent, expectedParent, pinnedOutput, expectedOutput);
  for (const entry of [...createdFiles].reverse()) {
    await assertPinnedPaths(parent, expectedParent, pinnedOutput, expectedOutput);
    const filePath = join(pinnedOutput, entry.name);
    let info: Deno.FileInfo;
    try {
      info = await Deno.lstat(filePath);
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) continue;
      throw error;
    }
    if (
      info.isSymlink || !info.isFile ||
      (entry.ino !== null && (info.dev !== entry.dev || info.ino !== entry.ino))
    ) {
      throw new Error(`Refusing unsafe rollback target: ${entry.name}`);
    }
    await Deno.remove(filePath);
  }
  await assertPinnedPaths(parent, expectedParent, pinnedOutput, expectedOutput);
  // Non-recursive removal refuses to delete any unexpected foreign files.
  await Deno.remove(pinnedOutput);
}

/** Write an already fully validated flat output set, pinning ancestors and rolling back only created files. */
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
  // Stable Deno lacks openat/unlinkat dirfds, so we pin parent+output (dev, ino), realPath, and created file inodes.
  const parentInfo = await Deno.lstat(parent);
  if (parentInfo.isSymlink || !parentInfo.isDirectory || await Deno.realPath(parent) !== parent) {
    throw new Error('Refusing symlinked publication ancestor');
  }
  const pinnedOutput = join(parent, leaf);
  // Nonrecursive mkdir fails atomically on an existing file/directory/link; never overwrite it.
  await Deno.mkdir(pinnedOutput);
  const createdInfo = await Deno.lstat(pinnedOutput);
  if (
    createdInfo.isSymlink || !createdInfo.isDirectory ||
    await Deno.realPath(pinnedOutput) !== pinnedOutput
  ) {
    throw new Error('Publication destination escaped pinned directory');
  }
  const encoder = new TextEncoder();
  const createdFiles: PinnedFile[] = [];
  try {
    for (const name of [...names].sort()) {
      signal.throwIfAborted();
      const content = files[name];
      await assertPinnedPaths(parent, parentInfo, pinnedOutput, createdInfo);
      const target = join(pinnedOutput, name);
      const handle = await Deno.open(target, { write: true, createNew: true });
      try {
        const stat = await handle.stat();
        createdFiles.push({ name, dev: stat.dev, ino: stat.ino });
        const bytes = encoder.encode(content);
        let offset = 0;
        while (offset < bytes.length) {
          offset += await handle.write(bytes.subarray(offset));
        }
      } finally {
        handle.close();
      }
    }
  } catch (error) {
    try {
      await rollbackPublication(parent, parentInfo, pinnedOutput, createdInfo, createdFiles);
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], 'Publication failed and rollback aborted');
    }
    throw error;
  }
}
