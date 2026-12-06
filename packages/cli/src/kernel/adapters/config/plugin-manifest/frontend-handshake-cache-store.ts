import { join } from '@std/path';
import {
  FRONTEND_HANDSHAKE_CACHE_PATH,
  type FrontendHandshakeCacheRead,
  type FrontendHandshakeCacheStore,
  FrontendHandshakeCacheUnsafeError,
} from '../../../application/plugin/frontend-handshake.ts';
import {
  readInspectionFile,
  rejectInspectionLinks,
} from '../../service/generated-surface-reader.ts';

const CACHE_DIRECTORIES = ['.netscript', '.netscript/generated'] as const;

/**
 * Frontend handshake cache confined to the physical project root.
 *
 * The project root is resolved with `Deno.realPath`, every component below it must be a real
 * directory (never a link), and the cache must be a regular file. Writes go to a temporary file in
 * the cache directory and are published with one rename; removal deletes only a regular file and
 * never recurses.
 */
export class ContainedFrontendHandshakeCacheStore implements FrontendHandshakeCacheStore {
  /** Read the cache, reporting a linked or non-regular path as unsafe. */
  async read(projectRoot: string): Promise<FrontendHandshakeCacheRead> {
    const root = await physicalRoot(projectRoot);
    try {
      const bytes = await readInspectionFile(root, FRONTEND_HANDSHAKE_CACHE_PATH);
      return bytes === undefined
        ? { status: 'absent' }
        : { status: 'present', text: new TextDecoder().decode(bytes) };
    } catch (error) {
      return { status: 'unsafe', reason: describe(error) };
    }
  }

  /** Publish new cache content atomically inside the contained cache directory. */
  async write(projectRoot: string, content: string): Promise<void> {
    const root = await physicalRoot(projectRoot);
    for (const directory of CACHE_DIRECTORIES) await ensureRealDirectory(root, directory);
    const target = join(root, FRONTEND_HANDSHAKE_CACHE_PATH);
    await assertRegularOrAbsent(root, target);
    const temporary = join(
      root,
      CACHE_DIRECTORIES[1],
      `.frontend.handshake.${crypto.randomUUID()}.tmp`,
    );
    try {
      await Deno.writeTextFile(temporary, content, { createNew: true });
      // rename(2) replaces the destination entry itself and never follows a link there.
      await Deno.rename(temporary, target);
    } catch (error) {
      await Deno.remove(temporary).catch(() => undefined);
      throw unsafe(`could not publish the cache: ${describe(error)}`);
    }
  }

  /** Remove the cache when it is a regular file; never removes a directory. */
  async remove(projectRoot: string): Promise<'removed' | 'absent'> {
    const root = await physicalRoot(projectRoot);
    const target = join(root, FRONTEND_HANDSHAKE_CACHE_PATH);
    if (!await assertRegularOrAbsent(root, target)) return 'absent';
    await Deno.remove(target);
    return 'removed';
  }
}

async function physicalRoot(projectRoot: string): Promise<string> {
  try {
    return await Deno.realPath(projectRoot);
  } catch (error) {
    throw unsafe(`the project root cannot be resolved: ${describe(error)}`);
  }
}

async function ensureRealDirectory(root: string, relativePath: string): Promise<void> {
  await guardLinks(root, relativePath);
  const path = join(root, relativePath);
  try {
    const info = await Deno.lstat(path);
    if (info.isSymlink || !info.isDirectory) {
      throw unsafe(`${relativePath} is not a real directory`);
    }
    return;
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
  await Deno.mkdir(path);
  const created = await Deno.lstat(path);
  if (created.isSymlink || !created.isDirectory) {
    throw unsafe(`${relativePath} is not a real directory`);
  }
}

/** Return whether a regular file exists at `target`; throw when anything else is there. */
async function assertRegularOrAbsent(root: string, target: string): Promise<boolean> {
  await guardLinks(root, FRONTEND_HANDSHAKE_CACHE_PATH);
  try {
    const info = await Deno.lstat(target);
    if (info.isSymlink || !info.isFile) {
      throw unsafe(`${FRONTEND_HANDSHAKE_CACHE_PATH} is not a regular file`);
    }
    return true;
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return false;
    throw error;
  }
}

async function guardLinks(root: string, relativePath: string): Promise<void> {
  try {
    await rejectInspectionLinks(root, relativePath);
  } catch (error) {
    throw unsafe(`${relativePath} passes through a filesystem link (${describe(error)})`);
  }
}

function unsafe(reason: string): FrontendHandshakeCacheUnsafeError {
  return new FrontendHandshakeCacheUnsafeError(FRONTEND_HANDSHAKE_CACHE_PATH, reason);
}

function describe(error: unknown): string {
  if (error instanceof FrontendHandshakeCacheUnsafeError) return error.reason;
  return error instanceof Error ? error.message : String(error);
}
