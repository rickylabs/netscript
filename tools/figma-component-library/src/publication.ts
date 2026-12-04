import { basename } from 'jsr:@std/path@1/basename';
import { dirname } from 'jsr:@std/path@1/dirname';
import { join } from 'jsr:@std/path@1/join';
import { resolve } from 'jsr:@std/path@1/resolve';

async function assertPinnedDirectory(path: string, expected: Deno.FileInfo): Promise<void> {
  const current = await Deno.lstat(path);
  if (current.isSymlink || !current.isDirectory || await Deno.realPath(path) !== path) {
    throw new Error('Publication destination escaped pinned directory');
  }
  if (expected.ino !== null && (current.dev !== expected.dev || current.ino !== expected.ino)) {
    throw new Error('Publication destination changed during write');
  }
}

async function rollbackPublication(
  pinnedOutput: string,
  expected: Deno.FileInfo,
  createdFiles: readonly string[],
): Promise<void> {
  await assertPinnedDirectory(pinnedOutput, expected);
  for (const name of [...createdFiles].reverse()) {
    const filePath = join(pinnedOutput, name);
    let info: Deno.FileInfo;
    try {
      info = await Deno.lstat(filePath);
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) continue;
      throw error;
    }
    if (info.isSymlink || !info.isFile) {
      throw new Error(`Refusing unsafe rollback target: ${name}`);
    }
    await Deno.remove(filePath);
  }
  await assertPinnedDirectory(pinnedOutput, expected);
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
  const createdFiles: string[] = [];
  try {
    for (const name of [...names].sort()) {
      signal.throwIfAborted();
      await assertPinnedDirectory(pinnedOutput, createdInfo);
      const target = join(pinnedOutput, name);
      const content = files[name];
      createdFiles.push(name);
      await Deno.writeTextFile(target, content, { createNew: true });
    }
  } catch (error) {
    try {
      await rollbackPublication(pinnedOutput, createdInfo, createdFiles);
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], 'Publication failed and rollback aborted');
    }
    throw error;
  }
}
