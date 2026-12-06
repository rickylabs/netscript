/**
 * Containment-enforced plugin subpath specifier resolver shared by `app` and `devtools` emitters.
 *
 * Resolves package-relative (`./frontend/...`) or package-prefixed (`@scope/pkg/...`) exports
 * through the host-owned installation record and `#2841`'s `createPathContainment`, rejecting any
 * traversal or symlink escape with `PathContainmentError` before any staged write occurs.
 *
 * @module
 */

import { normalize } from '@std/path';
import { toFileUrl } from '@std/path/to-file-url';
import { parse as parseJsonc } from '@std/jsonc';
import type { FileSystemPort } from '../../../../kernel/ports/file-system-port.ts';
import { createPathContainment } from '../../../../kernel/application/paths/path-containment.ts';
import { PathContainmentError } from '../../../../kernel/domain/errors/path-containment-error.ts';
import type { DeclaredFrontendPointer } from '../../../../kernel/application/plugin/frontend-handshake.ts';
import { installationSource } from '../../../../kernel/application/plugin/plugin-installation-record.ts';

const FORBIDDEN_SUBPATH_CHAR = /[^\x21-\x7e]|[%?#\\:'"`]/;

/**
 * Resolve one plugin-owned module subpath through its host installation record and package export
 * map, enforcing `#2841` path containment on every local file.
 *
 * @throws {PathContainmentError} when `moduleRef` or the local package's `exports` target escapes
 * the package root lexically or through a symbolic link.
 */
export async function resolvePluginSubpathSpecifier(
  declared: DeclaredFrontendPointer,
  moduleRef: string,
  fs: FileSystemPort,
): Promise<
  { readonly ok: true; readonly specifier: string; readonly exportKey: string } | {
    readonly ok: false;
    readonly message: string;
  }
> {
  const exportKey = normalizeExportKey(declared.packageName, moduleRef);
  if (typeof exportKey !== 'string') {
    return { ok: false, message: exportKey.error };
  }
  const source = installationSource(declared.installation);
  if ('issue' in source) return { ok: false, message: source.issue };

  if (source.kind === 'jsr') {
    const suffix = exportKey === '.' ? '' : `/${exportKey.slice(2)}`;
    return { ok: true, specifier: `${source.specifier}${suffix}`, exportKey };
  }

  const packageContainment = await createPathContainment(source.root, { fs });
  const recordedNormalized = normalize(source.root);
  if (packageContainment.root.physicalPath !== recordedNormalized) {
    return {
      ok: false,
      message:
        `The recorded local package root ${source.root} now resolves to ${packageContainment.root.physicalPath}; reinstall the plugin.`,
    };
  }
  const config = await readContainedPackageConfig(packageContainment.root.path, fs);
  if (!config.ok) return config;

  const target = readExportTarget(config.value, exportKey);
  if (target === undefined) {
    return {
      ok: false,
      message:
        `Package "${declared.packageName}" does not declare export "${exportKey}" in ${config.fileName}; add "${exportKey}" to deno.json exports and re-run \`netscript generate plugins\`.`,
    };
  }
  // Every local export target MUST stay strictly inside the installed package root.
  const resolved = await packageContainment.resolve(target);
  const info = await lstatOrUndefined(resolved.physicalPath);
  if (!info) {
    return {
      ok: false,
      message: `Export "${exportKey}" (${target}) in "${declared.packageName}" does not exist.`,
    };
  }
  if (!info.isFile) {
    return {
      ok: false,
      message:
        `Export "${exportKey}" (${target}) in "${declared.packageName}" is not a regular file.`,
    };
  }
  return { ok: true, specifier: toFileUrl(resolved.physicalPath).href, exportKey };
}

function normalizeExportKey(
  packageName: string,
  moduleRef: string,
): string | { readonly error: string } {
  if (moduleRef.length === 0 || moduleRef.includes('\0')) {
    throw new PathContainmentError(
      'invalid',
      packageName,
      moduleRef,
      `Module reference ${JSON.stringify(moduleRef)} is empty or contains a NUL byte.`,
    );
  }
  if (moduleRef.startsWith('/') || /^[A-Za-z]:[\\/]/.test(moduleRef)) {
    throw new PathContainmentError(
      'absolute',
      packageName,
      moduleRef,
      `Module reference "${moduleRef}" must be package-relative, not an absolute path.`,
    );
  }
  let candidate = moduleRef;
  if (candidate.startsWith(`${packageName}/`)) {
    candidate = `./${candidate.slice(packageName.length + 1)}`;
  } else if (candidate === packageName) {
    candidate = '.';
  }
  if (candidate === '.') return '.';
  if (!candidate.startsWith('./')) {
    if (candidate.startsWith('../') || candidate === '..' || candidate.includes('/../')) {
      throw new PathContainmentError(
        'escape',
        packageName,
        moduleRef,
        `Module reference "${moduleRef}" escapes package "${packageName}".`,
      );
    }
    return {
      error:
        `Module reference "${moduleRef}" must be package-relative ("./...") or owned by "${packageName}".`,
    };
  }
  if (FORBIDDEN_SUBPATH_CHAR.test(candidate)) {
    throw new PathContainmentError(
      'invalid',
      packageName,
      moduleRef,
      `Module reference "${moduleRef}" contains forbidden path characters.`,
    );
  }
  const segments = candidate.slice(2).split('/');
  if (segments.some((segment) => segment === '..' || segment === '.')) {
    throw new PathContainmentError(
      'escape',
      packageName,
      moduleRef,
      `Module reference "${moduleRef}" contains path traversal segments.`,
    );
  }
  if (segments.some((segment) => segment.length === 0 || segment.endsWith('.'))) {
    return {
      error: `Module reference "${moduleRef}" has an empty or invalid path segment.`,
    };
  }
  return candidate;
}

async function readContainedPackageConfig(
  packageRoot: string,
  fs: FileSystemPort,
): Promise<
  { readonly ok: true; readonly fileName: string; readonly value: unknown } | {
    readonly ok: false;
    readonly message: string;
  }
> {
  const containment = await createPathContainment(packageRoot, { fs });
  for (const fileName of ['deno.json', 'deno.jsonc']) {
    const resolved = await containment.resolve(fileName);
    const info = await lstatOrUndefined(resolved.path);
    if (!info) continue;
    if (info.isSymlink || !info.isFile) {
      throw new PathContainmentError(
        'link-escape',
        packageRoot,
        fileName,
        `${resolved.path} is not a regular file inside ${packageRoot}.`,
      );
    }
    try {
      return { ok: true, fileName, value: parseJsonc(await fs.readFile(resolved.path)) };
    } catch (error) {
      return {
        ok: false,
        message: `${resolved.path} is not valid JSON: ${describe(error)}`,
      };
    }
  }
  return {
    ok: false,
    message: `The local package at ${packageRoot} has no deno.json declaring its exports.`,
  };
}

function readExportTarget(config: unknown, exportPath: string): string | undefined {
  if (!isRecord(config)) return undefined;
  const exports = Reflect.get(config, 'exports');
  if (typeof exports === 'string') return exportPath === '.' ? exports : undefined;
  if (!isRecord(exports) || !Object.hasOwn(exports, exportPath)) return undefined;
  const target = Reflect.get(exports, exportPath);
  return typeof target === 'string' ? target : undefined;
}

async function lstatOrUndefined(path: string): Promise<Deno.FileInfo | undefined> {
  try {
    return await Deno.lstat(path);
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return undefined;
    throw error;
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
