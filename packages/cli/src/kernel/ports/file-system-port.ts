/**
 * Filesystem port shared by CLI application services.
 */

import type { DirEntry, FileInfo, LinkInfo, WalkEntry } from '../domain/core-types.ts';

/**
 * Abstraction over filesystem operations.
 */
export interface FileSystemPort {
  /** Read a file as UTF-8 text. */
  readFile(path: string): Promise<string>;

  /** Write UTF-8 text to a file. */
  writeFile(path: string, content: string): Promise<void>;

  /**
   * Atomically create a new file (`createNew: true`) and write UTF-8 text to it, failing with
   * `AlreadyExists` if the path already exists. Prevents check-then-write races when landing
   * app-owned starter files that must never overwrite existing files.
   */
  writeFileExclusive?(path: string, content: string): Promise<void>;

  /** Check if a path exists. */
  exists(path: string): Promise<boolean>;

  /** Get file or directory metadata. */
  stat(path: string): Promise<FileInfo>;

  /** Create a directory and all parent directories. */
  createDir(path: string): Promise<void>;

  /** List directory entries. */
  readDir(path: string): Promise<DirEntry[]>;

  /** Remove a file or directory. */
  remove(path: string): Promise<void>;

  /** Copy a file. */
  copy(src: string, dest: string): Promise<void>;

  /** Walk a directory tree recursively. */
  walk(dir: string): AsyncIterable<WalkEntry>;

  /**
   * Resolve where `path` physically lands once symbolic links are followed: the real path of its
   * nearest existing ancestor joined with the segments that do not exist yet. Rejects a path that
   * passes through a dangling link rather than treating the link as a new file.
   *
   * Adapters backed by a real filesystem should implement this. Path containment checks fall back
   * to lexical resolution when it is absent, which is exact only for link-free filesystems.
   */
  physicalPath?(path: string): Promise<string>;

  /** Metadata for the path itself; a symbolic link is reported, not followed. */
  lstat?(path: string): Promise<LinkInfo>;

  /** Remove one file, link or empty directory. Never recursive: a non-empty directory fails. */
  removeEntry?(path: string): Promise<void>;
}
