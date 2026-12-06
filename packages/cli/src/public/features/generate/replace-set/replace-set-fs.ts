/**
 * Default filesystem operations, byte-identical comparison, and staging cleanup for L12
 * transactional replace-sets.
 *
 * @module
 */

import { join } from '@std/path';
import type { ReplaceSetFileOps } from './contracts.ts';

/** Planned file in a transactional replace-set after pre-flight containment checks. */
export interface PlannedReplaceSetFile {
  readonly name: string;
  readonly content: string;
  readonly bytes: Uint8Array;
  readonly targetPath: string;
  readonly stagedPath: string;
}

/** Default `Deno.*` filesystem implementation for transactional replace-sets. */
export const DENO_REPLACE_SET_FILE_OPS: ReplaceSetFileOps = {
  mkdir: async (path, recursive) => {
    await Deno.mkdir(path, { recursive });
  },
  writeNewFile: async (path, content) => {
    await Deno.writeTextFile(path, content, { createNew: true });
  },
  readBytes: (path) => Deno.readFile(path),
  readDir: async (path) => {
    const entries: {
      readonly name: string;
      readonly isFile: boolean;
      readonly isDirectory: boolean;
      readonly isSymlink: boolean;
    }[] = [];
    for await (const entry of Deno.readDir(path)) {
      entries.push({
        name: entry.name,
        isFile: entry.isFile,
        isDirectory: entry.isDirectory,
        isSymlink: entry.isSymlink,
      });
    }
    return entries;
  },
  lstat: async (path) => {
    try {
      const info = await Deno.lstat(path);
      return {
        isFile: info.isFile,
        isDirectory: info.isDirectory,
        isSymlink: info.isSymlink,
      };
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) return undefined;
      throw error;
    }
  },
  rename: (oldPath, newPath) => Deno.rename(oldPath, newPath),
  remove: async (path, recursive) => {
    try {
      await Deno.remove(path, { recursive });
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    }
  },
};

/** Return `true` iff live `targetPath` contains the exact same files with identical bytes. */
export async function isReplaceSetByteIdentical(
  targetPath: string,
  planned: readonly PlannedReplaceSetFile[],
  fileOps: ReplaceSetFileOps,
): Promise<boolean> {
  const info = await fileOps.lstat(targetPath);
  if (!info || !info.isDirectory) return false;
  const existingNames = await collectRelativeFileNames(targetPath, '', fileOps);
  if (existingNames === undefined || existingNames.length !== planned.length) return false;
  for (let index = 0; index < planned.length; index++) {
    const expected = planned[index]!;
    if (existingNames[index] !== expected.name) return false;
    let currentBytes: Uint8Array;
    try {
      currentBytes = await fileOps.readBytes(expected.targetPath);
    } catch {
      return false;
    }
    if (!bytesEqual(currentBytes, expected.bytes)) return false;
  }
  return true;
}

/** Remove one staging directory and prune its staging parent when empty. */
export async function cleanupReplaceSetStaging(
  stagingPath: string,
  stagingParentPath: string,
  fileOps: ReplaceSetFileOps,
): Promise<void> {
  await fileOps.remove(stagingPath, true).catch(() => undefined);
  await pruneDirectoryIfEmpty(stagingParentPath, fileOps);
}

/** Best-effort removal of an empty directory (used for `.netscript/generated/.staging`). */
export async function pruneDirectoryIfEmpty(
  directory: string,
  fileOps: ReplaceSetFileOps,
): Promise<void> {
  try {
    const entries = await fileOps.readDir(directory);
    if (entries.length === 0) await fileOps.remove(directory, false);
  } catch {
    // Best-effort cleanup of empty staging parent.
  }
}

/** Compare two strings by UTF-16 code units, never locale collation. */
export function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

async function collectRelativeFileNames(
  directory: string,
  prefix: string,
  fileOps: ReplaceSetFileOps,
): Promise<readonly string[] | undefined> {
  const names: string[] = [];
  for (const entry of await fileOps.readDir(directory)) {
    if (entry.isSymlink) return undefined;
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory) {
      const nested = await collectRelativeFileNames(join(directory, entry.name), rel, fileOps);
      if (nested === undefined) return undefined;
      names.push(...nested);
    } else if (entry.isFile) {
      names.push(rel);
    } else {
      return undefined;
    }
  }
  return names.sort(compareCodeUnits);
}

function bytesEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index++) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}
