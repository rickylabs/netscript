/**
 * @module infra/scaffold/dry-run-fs
 *
 * Dry-run filesystem adapter that records write operations without performing
 * them. Read operations delegate to a wrapped {@link FileSystemPort} so
 * templates and existing files can still be read during a preview run.
 *
 * Collected operations are exposed via {@link DryRunFileSystemAdapter.operations}
 * and {@link DryRunFileSystemAdapter.getOperations} for rendering dry-run
 * output to the user. Reads first consult recorded writes so later scaffold
 * phases can list and patch files created earlier in the same dry-run.
 */

import { isAbsolute, relative, resolve, SEPARATOR_PATTERN } from '@std/path';

import type { DirEntry, DryRunOperation, FileInfo, WalkEntry } from '../../domain/core-types.ts';
import type { FileSystemPort } from '../../ports/file-system-port.ts';

/**
 * Filesystem adapter that records mutating operations without executing them.
 *
 * All read operations (`readFile`, `exists`, `stat`, `readDir`, `walk`)
 * delegate to the inner adapter so that template resolution and existence
 * checks work correctly during a dry-run scaffold. All of them except `walk`
 * also show what the dry run recorded.
 *
 * All write operations (`writeFile`, `createDir`, `remove`, `copy`) are
 * captured as {@link DryRunOperation} entries and can be inspected after the
 * scaffold completes.
 *
 * @example
 * ```typescript
 * const real = new DenoFileSystem();
 * const dryRun = new DryRunFileSystemAdapter(real);
 *
 * await scaffolder.scaffold(options); // uses dryRun as its FS
 *
 * for (const op of dryRun.getOperations()) {
 *   outputText(`${op.type}: ${op.path}`);
 * }
 * ```
 */
export class DryRunFileSystemAdapter implements FileSystemPort {
  /** Ordered list of mutating operations that would have been performed. */
  readonly operations: DryRunOperation[] = [];

  /** The real filesystem adapter used for read delegation. */
  readonly #inner: FileSystemPort;

  /**
   * Create a new dry-run adapter wrapping an inner filesystem.
   *
   * @param inner - The real filesystem adapter to delegate reads to.
   */
  constructor(inner: FileSystemPort) {
    this.#inner = inner;
  }

  /**
   * Read a file as UTF-8 text.
   *
   * Returns recorded write content when a previous dry-run phase created or
   * patched the file, then delegates to the inner adapter for source templates.
   *
   * @param path - Absolute path to the file.
   * @returns The file content as a string.
   * @throws If the file does not exist in the inner adapter.
   */
  async readFile(path: string): Promise<string> {
    for (let i = this.operations.length - 1; i >= 0; i--) {
      const op = this.operations[i];
      if (op.path !== path) continue;
      if (op.type === 'write' && op.content !== undefined) return op.content;
      if (op.type === 'remove') break;
    }
    return await this.#inner.readFile(path);
  }

  /**
   * Record a file write without performing it.
   *
   * Pushes a `write` operation to {@link operations}.
   *
   * @param path - Absolute path where the file would be written.
   * @param content - The content that would be written.
   */
  async writeFile(path: string, content: string): Promise<void> {
    this.operations.push({ type: 'write', path, content });
    await Promise.resolve();
  }

  /**
   * Check if a path exists.
   *
   * First checks whether any recorded `write` or `mkdir` operation targets
   * the given path (so that files "created" during dry-run are visible to
   * later scaffold phases). Falls back to the inner adapter.
   *
   * @param path - Absolute path to check.
   * @returns `true` if the path exists or was recorded during dry-run.
   */
  async exists(path: string): Promise<boolean> {
    if (this.#hasRecordedPath(path)) {
      return true;
    }
    return await this.#inner.exists(path);
  }

  /**
   * Get file or directory metadata.
   *
   * If the path was recorded as a `write` operation during dry-run, returns
   * file metadata. If recorded as `mkdir`, returns directory metadata.
   * Otherwise delegates to the inner adapter.
   *
   * @param path - Absolute path to stat.
   * @returns File metadata with `isFile` and `isDirectory` flags.
   * @throws If the path does not exist in either recorded ops or inner adapter.
   */
  async stat(path: string): Promise<FileInfo> {
    for (const op of this.operations) {
      if (op.path === path) {
        if (op.type === 'write') {
          return { isFile: true, isDirectory: false };
        }
        if (op.type === 'mkdir') {
          return { isFile: false, isDirectory: true };
        }
      }
    }
    return await this.#inner.stat(path);
  }

  /**
   * Record a directory creation without performing it.
   *
   * Pushes a `mkdir` operation to {@link operations}.
   *
   * @param path - Absolute path of the directory that would be created.
   */
  async createDir(path: string): Promise<void> {
    this.operations.push({ type: 'mkdir', path });
    await Promise.resolve();
  }

  /**
   * List directory entries.
   *
   * Replays the recorded operations over the entries of the inner adapter, so a
   * directory that only this dry run created can be listed like a real one.
   *
   * @param path - Absolute path to the directory.
   * @returns Array of directory entries.
   * @throws If the path is a file, or neither the inner adapter nor the recording has it.
   */
  async readDir(path: string): Promise<DirEntry[]> {
    const recorded = new Map<string, DirEntry | undefined>();
    let created = false;
    let gone: 'NotFound' | 'NotADirectory' | undefined;
    for (const op of this.operations) {
      // A removal or a file at this path, or above it, ends the directory that was there.
      if (op.type !== 'mkdir' && containedPath(op.path, path) !== undefined) {
        recorded.clear();
        created = false;
        gone = op.type === 'remove' ? 'NotFound' : 'NotADirectory';
        continue;
      }
      const segments = containedPath(path, op.path);
      if (!segments) continue;
      const [name, ...rest] = segments;
      if (op.type === 'remove') {
        if (rest.length === 0) recorded.set(name, undefined);
        continue;
      }
      created = true;
      if (name === undefined) continue;
      const isDirectory = rest.length > 0 || op.type === 'mkdir';
      recorded.set(name, { name, isFile: !isDirectory, isDirectory });
    }
    if (gone && !created) throw new Deno.errors[gone](`readdir '${path}'`);
    const onDisk = !gone && (!created || await this.#inner.exists(path))
      ? await this.#inner.readDir(path)
      : [];
    const entries = new Map(onDisk.map((entry) => [entry.name, entry]));
    for (const [name, entry] of recorded) {
      if (entry) entries.set(name, entry);
      else entries.delete(name);
    }
    return [...entries.values()];
  }

  /**
   * Record a file or directory removal without performing it.
   *
   * Pushes a `remove` operation to {@link operations}.
   *
   * @param path - Absolute path that would be removed.
   */
  async remove(path: string): Promise<void> {
    this.operations.push({ type: 'remove', path });
    await Promise.resolve();
  }

  /**
   * Record a file copy without performing it.
   *
   * Pushes a `copy` operation to {@link operations}. The source path is
   * stored in `content` so callers can trace the origin.
   *
   * @param src - Absolute path of the source file.
   * @param dest - Absolute path of the destination file.
   */
  async copy(src: string, dest: string): Promise<void> {
    this.operations.push({ type: 'copy', path: dest, content: src });
    await Promise.resolve();
  }

  /**
   * Walk a directory tree recursively.
   *
   * Delegates to the inner adapter. Dry-run recorded entries are not
   * synthesised because `walk` is used for template source traversal.
   *
   * @param dir - Absolute path of the directory to walk.
   * @yields Walk entries in depth-first order.
   */
  async *walk(dir: string): AsyncIterable<WalkEntry> {
    yield* this.#inner.walk(dir);
  }

  /**
   * Resolve where a path physically lands, delegating to the inner adapter.
   *
   * Recorded operations never create links, so the inner filesystem decides. An inner adapter
   * without physical resolution yields the absolute path unchanged.
   *
   * @param path - Path to resolve.
   * @returns The physical location of `path`.
   */
  async physicalPath(path: string): Promise<string> {
    return this.#inner.physicalPath ? await this.#inner.physicalPath(path) : resolve(path);
  }

  /**
   * Get a read-only snapshot of all recorded operations.
   *
   * @returns Frozen array of dry-run operations in recording order.
   */
  getOperations(): readonly DryRunOperation[] {
    return [...this.operations];
  }

  /**
   * Check whether any recorded operation makes the given path appear to exist.
   *
   * A path is considered to exist if the most recent relevant operation on it
   * was a `write`, `mkdir`, or `copy` (destination). A subsequent `remove`
   * operation cancels earlier writes/mkdirs — the path is treated as absent.
   *
   * @param path - Absolute path to check.
   * @returns `true` if the path would exist after replaying recorded operations.
   */
  #hasRecordedPath(path: string): boolean {
    // Walk operations in reverse order; the most recent op on this path wins.
    for (let i = this.operations.length - 1; i >= 0; i--) {
      const op = this.operations[i];
      if (op.path !== path) continue;
      // copy records the destination in `path` — treat it as an existing file.
      if (op.type === 'write' || op.type === 'mkdir' || op.type === 'copy') {
        return true;
      }
      // remove means the path was explicitly deleted — treat as absent.
      if (op.type === 'remove') {
        return false;
      }
    }
    return false;
  }
}

/** Path segments from `parent` to `path`, or `undefined` when `path` lies outside `parent`. */
function containedPath(parent: string, path: string): string[] | undefined {
  const local = relative(parent, path);
  if (isAbsolute(local)) return undefined;
  const segments = local.split(SEPARATOR_PATTERN).filter(Boolean);
  return segments[0] === '..' ? undefined : segments;
}
