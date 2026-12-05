import { join, normalize, resolve, SEPARATOR } from '@std/path';
import { toFileUrl } from '@std/path/to-file-url';
import { parse as parseJsonc } from '@std/jsonc';
import type { DeclaredFrontendPointer } from '../../../application/plugin/frontend-handshake.ts';
import type { FrontendModuleTarget } from '../../../application/plugin/frontend-handshake-sync.ts';
import { installationSource } from '../../../application/plugin/plugin-installation-record.ts';
import { frontendReadPermissionIssue } from './frontend-handshake-probe.ts';

const PACKAGE_CONFIG_FILES = ['deno.json', 'deno.jsonc'] as const;
const MOVE_PACKAGE = 'Move the package to a path without a comma and reinstall the plugin.';

/**
 * Resolve a declared frontend pointer through its host installation record, never through the
 * project import map.
 *
 * - A JSR installation resolves to `jsr:<package>@<exact version>/<export>`, so Deno applies the
 *   installed package's own export map.
 * - A local installation resolves the export through the package's `deno.json` `exports` map. The
 *   recorded root must still be its own real path and must not contain a comma (Deno permission
 *   lists split on commas), the config must be a regular file in that root, and the export's real
 *   path must be a regular file inside the root. The module may then read only that root.
 *
 * These checks run before the probe starts. They do not stop a link inside the root that is
 * swapped afterwards, and a static import of a file outside the root needs no read permission:
 * a local package is code the user chose to install, and is trusted to that extent.
 */
export async function resolveInstalledFrontendModule(
  _projectRoot: string,
  declared: DeclaredFrontendPointer,
): Promise<FrontendModuleTarget | { readonly error: string }> {
  const source = installationSource(declared.installation);
  if ('issue' in source) return { error: source.issue };
  if (source.kind === 'jsr') {
    return { specifier: `${source.specifier}/${declared.pointer.export.slice(2)}` };
  }
  return await resolveLocalExport(source.root, declared.pointer.export);
}

async function resolveLocalExport(
  recordedRoot: string,
  exportPath: string,
): Promise<FrontendModuleTarget | { readonly error: string }> {
  const unlistable = frontendReadPermissionIssue(recordedRoot);
  if (unlistable) return { error: `${unlistable} ${MOVE_PACKAGE}` };
  let root: string;
  try {
    root = await Deno.realPath(recordedRoot);
  } catch (error) {
    return {
      error: `The recorded local package root ${recordedRoot} cannot be read: ${describe(error)}`,
    };
  }
  if (root !== normalize(recordedRoot)) {
    return {
      error: `The recorded local package root ${recordedRoot} now resolves to ${root}; reinstall ` +
        'the plugin to record its current location.',
    };
  }
  const unlistableRoot = frontendReadPermissionIssue(root);
  if (unlistableRoot) return { error: `${unlistableRoot} ${MOVE_PACKAGE}` };
  for (const name of PACKAGE_CONFIG_FILES) {
    const configPath = join(root, name);
    const info = await lstatOrUndefined(configPath);
    if (!info) continue;
    if (!info.isFile) return { error: `${configPath} is not a regular file.` };
    let config: unknown;
    try {
      config = parseJsonc(await Deno.readTextFile(configPath));
    } catch (error) {
      return { error: `${configPath} is not valid JSON: ${describe(error)}` };
    }
    const target = exportTarget(config, exportPath);
    if (target === undefined) {
      return { error: `The local package at ${root} does not export ${exportPath} in ${name}.` };
    }
    if (!target.startsWith('./')) {
      return {
        error: `Export ${exportPath} in ${configPath} must be a relative path in the package.`,
      };
    }
    let modulePath: string;
    try {
      modulePath = await Deno.realPath(resolve(root, target));
    } catch (error) {
      return { error: `Export ${exportPath} (${target}) cannot be read: ${describe(error)}` };
    }
    if (!modulePath.startsWith(`${root}${SEPARATOR}`)) {
      return {
        error:
          `Export ${exportPath} resolves to ${modulePath}, outside the installed package root ` +
          `${root}.`,
      };
    }
    // A directory, FIFO, socket, or device would stall or confuse the module loader.
    const moduleInfo = await lstatOrUndefined(modulePath);
    if (!moduleInfo) {
      return { error: `Export ${exportPath} resolves to ${modulePath}, which no longer exists.` };
    }
    if (!moduleInfo.isFile) {
      return {
        error: `Export ${exportPath} resolves to ${modulePath}, which is not a regular file.`,
      };
    }
    return { specifier: toFileUrl(modulePath).href, configPath, readRoot: root };
  }
  return { error: `The local package at ${root} has no deno.json declaring its exports.` };
}

function exportTarget(config: unknown, exportPath: string): string | undefined {
  if (config === null || typeof config !== 'object' || Array.isArray(config)) return undefined;
  const exports = Reflect.get(config, 'exports');
  if (typeof exports === 'string') return exportPath === '.' ? exports : undefined;
  if (exports === null || typeof exports !== 'object' || Array.isArray(exports)) return undefined;
  if (!Object.hasOwn(exports, exportPath)) return undefined;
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
