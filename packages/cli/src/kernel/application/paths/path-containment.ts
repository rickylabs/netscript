/**
 * The shared path-containment resolver (RFC 0005 §9 INV-1).
 *
 * Every filesystem location derived from a contributed path — a registry item target, a runtime
 * manifest `dir` or `registryPath`, a generator permission grant — is resolved here and nowhere
 * else, so containment is enforced by one implementation instead of a call-site convention.
 */

import { isAbsolute, relative, resolve } from '@std/path';

import { PathContainmentError } from '../../domain/errors/path-containment-error.ts';
import type { FileSystemPort } from '../../ports/file-system-port.ts';

/** A target prefix that expands to a root-relative directory, for example `['@ui/', 'components/ui/']`. */
export type PathAlias = readonly [prefix: string, directory: string];

/** A location proven to lie strictly inside its containment root. */
export interface ContainedPath {
  /** Absolute, lexically normalized path; callers read and write through this one. */
  readonly path: string;
  /** Where `path` physically lands once symbolic links are followed. */
  readonly physicalPath: string;
}

/** Options for {@link createPathContainment}. */
export interface PathContainmentOptions {
  /**
   * Alias prefixes expanded before containment is checked. A target written through an alias must
   * stay inside that alias's directory, so `@ui/../x` is refused even though it stays in the root.
   */
  readonly aliases?: readonly PathAlias[];
  /**
   * Physical resolution. Without `physicalPath` only lexical containment is enforced, which is
   * exact for link-free filesystems such as in-memory test adapters.
   */
  readonly fs?: Pick<FileSystemPort, 'physicalPath'>;
}

/** A resolver bound to one containment root. */
export interface PathContainment {
  /** The root itself: its absolute path and its physical location. */
  readonly root: ContainedPath;
  /**
   * Resolve `target` against the root and prove that it lands strictly inside it, both lexically
   * and physically.
   *
   * @throws {PathContainmentError} when the target is absolute, escapes lexically, escapes through
   * a symbolic link, or cannot be resolved physically. Nothing is written before it throws.
   */
  resolve(target: string): Promise<ContainedPath>;
}

/**
 * Bind the shared resolver to `root`, resolving the root's physical location once.
 *
 * @example
 * ```ts ignore
 * const project = await createPathContainment(projectRoot, { fs, aliases: [['@ui/', 'components/ui/']] });
 * const { path } = await project.resolve('@ui/button.tsx');
 * ```
 */
export async function createPathContainment(
  root: string,
  options: PathContainmentOptions = {},
): Promise<PathContainment> {
  const rootPath = resolve(root);
  const physical = (path: string, target: string): Promise<string> =>
    physicalLocation(options.fs, rootPath, path, target);
  const rootLocation: ContainedPath = {
    path: rootPath,
    physicalPath: await physical(rootPath, root),
  };
  const aliases = options.aliases ?? [];

  return {
    root: rootLocation,
    async resolve(target: string): Promise<ContainedPath> {
      const path = resolveLexicalContainedPath(rootPath, target, aliases);
      const physicalPath = await physical(path, target);
      if (!isStrictlyInside(rootLocation.physicalPath, physicalPath)) {
        throw new PathContainmentError(
          'link-escape',
          rootPath,
          target,
          `Path "${target}" escapes ${rootPath} through a symbolic link: it lands at ${physicalPath}.`,
        );
      }
      return { path, physicalPath };
    },
  };
}

/**
 * Resolve one `target` against `root` with the shared resolver.
 *
 * Equivalent to `(await createPathContainment(root, options)).resolve(target)`; prefer
 * {@link createPathContainment} when resolving several targets under one root.
 *
 * @throws {PathContainmentError} when `target` does not resolve strictly inside `root`.
 */
export async function resolveContainedPath(
  root: string,
  target: string,
  options: PathContainmentOptions = {},
): Promise<ContainedPath> {
  return await (await createPathContainment(root, options)).resolve(target);
}

/**
 * The lexical half of the shared resolver, for planning code that must stay synchronous.
 *
 * It applies the same alias expansion and the same `invalid`, `absolute` and `escape` rules as
 * {@link PathContainment.resolve}, which calls it, but does not follow symbolic links. Every
 * filesystem read or write must still go through {@link PathContainment.resolve}.
 *
 * @returns The absolute, lexically normalized path.
 * @throws {PathContainmentError} when `target` is not a usable path strictly inside `root`.
 */
export function resolveLexicalContainedPath(
  root: string,
  target: string,
  aliases: readonly PathAlias[] = [],
): string {
  const rootPath = resolve(root);
  if (target.length === 0 || target.includes('\0')) {
    throw new PathContainmentError(
      'invalid',
      rootPath,
      target,
      `Path ${JSON.stringify(target)} is not a usable path under ${rootPath}.`,
    );
  }
  const alias = matchPathAlias(target, aliases);
  const base = alias ? resolve(rootPath, alias[1]) : rootPath;
  const rest = alias ? target.slice(alias[0].length) : target;
  if (isAbsolute(rest)) {
    throw new PathContainmentError(
      'absolute',
      rootPath,
      target,
      `Path "${target}" is absolute; contributed paths must be relative to ${rootPath}.`,
    );
  }
  const path = resolve(base, rest);
  for (const boundary of new Set([base, rootPath])) {
    if (!isStrictlyInside(boundary, path)) {
      throw new PathContainmentError(
        'escape',
        boundary,
        target,
        path === boundary
          ? `Path "${target}" resolves to ${boundary} itself; contributed paths must name an entry inside it.`
          : `Path "${target}" resolves outside ${boundary}; contributed paths must stay inside it.`,
      );
    }
  }
  return path;
}

/** The alias whose prefix starts `target`, preferring the longest prefix. */
export function matchPathAlias(
  target: string,
  aliases: readonly PathAlias[],
): PathAlias | undefined {
  let match: PathAlias | undefined;
  for (const alias of aliases) {
    if (target.startsWith(alias[0]) && alias[0].length > (match?.[0].length ?? -1)) match = alias;
  }
  return match;
}

async function physicalLocation(
  fs: PathContainmentOptions['fs'],
  root: string,
  path: string,
  target: string,
): Promise<string> {
  if (!fs?.physicalPath) return path;
  try {
    return await fs.physicalPath(path);
  } catch (error) {
    throw new PathContainmentError(
      'unresolved',
      root,
      target,
      `Path "${target}" has no resolvable physical location under ${root}: ${
        error instanceof Error ? error.message : String(error)
      }`,
      error,
    );
  }
}

function isStrictlyInside(parent: string, child: string): boolean {
  const inside = relative(parent, child);
  return inside.length > 0 && !isAbsolute(inside) && inside.split(/[\\/]/)[0] !== '..';
}
