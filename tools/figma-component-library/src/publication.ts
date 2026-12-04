import { basename } from 'jsr:@std/path@1/basename';
import { dirname } from 'jsr:@std/path@1/dirname';
import { join } from 'jsr:@std/path@1/join';
import { resolve } from 'jsr:@std/path@1/resolve';

/** Prefix of the private staging directory created beside the publication target. */
export const PUBLICATION_STAGING_PREFIX = '.figma-publish-';

/**
 * A publication failure whose staging cleanup was refused or failed.
 *
 * `errors[0]` is the primary failure and the remaining entries are cleanup failures. The staging
 * directory named by `stagingDir` was deliberately left in place for manual review.
 */
export class PublicationCleanupError extends AggregateError {
  /** Absolute path of the staging directory that was left behind. */
  readonly stagingDir: string;

  constructor(errors: readonly unknown[], stagingDir: string) {
    super(
      errors,
      `Publication failed and staging cleanup aborted; staging directory left in place: ${stagingDir}`,
    );
    this.name = 'PublicationCleanupError';
    this.stagingDir = stagingDir;
  }
}

/** A file this run created inside its staging directory, pinned by inode identity. */
interface CreatedFile {
  readonly name: string;
  readonly dev: number | null;
  readonly ino: number | null;
}

/** A fully written staged file, verified again immediately before publication. */
interface StagedFile extends CreatedFile {
  readonly size: number;
}

const POSIX = Deno.build.os !== 'windows';
const GROUP_OR_WORLD_WRITABLE = 0o022;
const STICKY = 0o1000;

/**
 * Refuse a publication parent that another account could rearrange.
 *
 * On POSIX the parent must be owned by the current user or root, and must not be group- or
 * world-writable unless the sticky bit stops other accounts renaming or deleting our entries.
 */
function assertTrustedParent(path: string, info: Deno.FileInfo): void {
  if (!POSIX) return;
  const uid = Deno.uid();
  if (uid !== null && info.uid !== null && info.uid !== uid && info.uid !== 0) {
    throw new Error(
      `Refusing untrusted publication parent owned by uid ${info.uid} (current uid ${uid}): ${path}`,
    );
  }
  if (
    info.mode !== null && (info.mode & GROUP_OR_WORLD_WRITABLE) !== 0 && (info.mode & STICKY) === 0
  ) {
    throw new Error(
      `Refusing untrusted publication parent writable by other accounts without the sticky bit: ${path}`,
    );
  }
}

/** The private staging directory must be ours and closed to other accounts. */
function assertPrivateStaging(path: string, info: Deno.FileInfo): void {
  if (!POSIX) return;
  const uid = Deno.uid();
  if (uid !== null && info.uid !== null && info.uid !== uid) {
    throw new Error(`Publication staging directory is not owned by the current user: ${path}`);
  }
  if (info.mode !== null && (info.mode & 0o077) !== 0) {
    throw new Error(`Publication staging directory is accessible to other accounts: ${path}`);
  }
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

function sameFile(info: Deno.FileInfo, entry: CreatedFile): boolean {
  return !info.isSymlink && info.isFile &&
    (entry.ino === null || (info.dev === entry.dev && info.ino === entry.ino));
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
    if (!sameFile(info, entry) || info.size !== entry.size) {
      throw new Error(`Staged publication file failed verification: ${entry.name}`);
    }
  }
}

/**
 * Remove only what this run created inside its staging directory, one entry at a time.
 *
 * The parent and staging directories are re-verified against their pinned `(dev, ino)` and
 * `realPath` before every removal. Each tracked file is removed only while it is still the same
 * regular file this run created. The staging directory itself is removed without `recursive`, so a
 * foreign entry makes the final removal fail rather than deleting it. Any refusal leaves the
 * staging directory in place and names its exact path. The target output path is never touched.
 */
async function discardStaging(
  parent: string,
  parentInfo: Deno.FileInfo,
  stagingDir: string,
  stagingInfo: Deno.FileInfo | undefined,
  created: readonly CreatedFile[],
): Promise<void> {
  const refuse = (reason: string, cause?: unknown): Error =>
    new Error(`Refusing staging cleanup (${reason}); left in place: ${stagingDir}`, { cause });
  if (!stagingInfo) throw refuse('staging directory was never pinned');
  const verifyPins = async (): Promise<void> => {
    try {
      const current = await Deno.lstat(parent);
      assertTrustedParent(parent, current);
      await assertPinnedDirectory(parent, parentInfo, 'Publication parent');
      await assertPinnedDirectory(stagingDir, stagingInfo, 'Publication staging directory');
    } catch (error) {
      throw refuse('parent or staging directory changed', error);
    }
  };
  await verifyPins();
  for (const entry of created) {
    const filePath = join(stagingDir, entry.name);
    let info: Deno.FileInfo;
    try {
      info = await Deno.lstat(filePath);
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) continue;
      throw refuse(`cannot inspect ${entry.name}`, error);
    }
    if (!sameFile(info, entry)) {
      throw refuse(`${entry.name} is no longer the file this run created`);
    }
    await verifyPins();
    try {
      await Deno.remove(filePath);
    } catch (error) {
      throw refuse(`cannot remove ${entry.name}`, error);
    }
  }
  await verifyPins();
  try {
    // Non-recursive: refuses a directory that still holds any entry this run did not create.
    await Deno.remove(stagingDir);
  } catch (error) {
    throw refuse('staging directory is not empty or cannot be removed', error);
  }
}

/**
 * Publish an already fully validated flat output set atomically.
 *
 * Files are written and verified inside a private staging directory created in the pinned parent,
 * then the staging directory is renamed onto the absent target in a single `Deno.rename`.
 *
 * The parent must be trusted: on POSIX it must be owned by the current user or root and must not
 * be group- or world-writable without the sticky bit. Reading the current user requires
 * `--allow-sys=uid`. Abort is honored up to and including the final check immediately before the
 * rename.
 *
 * Any failure before the rename cleans up only the staging directory, never the target output
 * path. Cleanup removes each file this run created individually and then removes the empty staging
 * directory without `recursive`. If the parent or staging directory changed, or a tracked file was
 * replaced, cleanup is refused and a {@link PublicationCleanupError} names the staging directory
 * left in place.
 *
 * POSIX caveat: `rename(2)` of a directory refuses an existing file, symlink or non-empty
 * directory, but it does replace an empty directory. Stable Deno does not expose
 * `renameat2(RENAME_NOREPLACE)`, so an empty directory created at the target by a concurrent
 * process between the final absence check and the rename can still be replaced.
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
  assertTrustedParent(parent, parentInfo);
  const pinnedOutput = join(parent, leaf);
  // Fail before any effect if the target exists as anything (file, directory or dangling link).
  await assertAbsent(pinnedOutput);
  signal.throwIfAborted();
  const stagingDir = await Deno.makeTempDir({ dir: parent, prefix: PUBLICATION_STAGING_PREFIX });
  let stagingInfo: Deno.FileInfo | undefined;
  const created: CreatedFile[] = [];
  try {
    if (dirname(stagingDir) !== parent) {
      throw new Error('Publication staging directory escaped its pinned parent');
    }
    const pinned = await Deno.lstat(stagingDir);
    await assertPinnedDirectory(stagingDir, pinned, 'Publication staging directory');
    stagingInfo = pinned;
    assertPrivateStaging(stagingDir, pinned);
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
        // Track the file before writing so a failed write still cleans up exactly this inode.
        const file = { name, dev: stat.dev, ino: stat.ino };
        created.push(file);
        let offset = 0;
        while (offset < bytes.length) {
          offset += await handle.write(bytes.subarray(offset));
        }
        staged.push({ ...file, size: bytes.length });
      } finally {
        handle.close();
      }
    }
    await verifyStagedFiles(stagingDir, staged);
    signal.throwIfAborted();
    await assertPinnedDirectory(parent, parentInfo, 'Publication parent');
    await assertPinnedDirectory(stagingDir, stagingInfo, 'Publication staging directory');
    await assertAbsent(pinnedOutput);
    // Last cancellation point: nothing is published once the rename starts.
    signal.throwIfAborted();
    await Deno.rename(stagingDir, pinnedOutput);
  } catch (error) {
    try {
      await discardStaging(parent, parentInfo, stagingDir, stagingInfo, created);
    } catch (cleanupError) {
      throw new PublicationCleanupError([error, cleanupError], stagingDir);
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
