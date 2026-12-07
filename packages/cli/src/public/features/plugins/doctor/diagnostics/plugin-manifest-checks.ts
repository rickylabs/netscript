/**
 * Per-plugin manifest, source, permissions, auth-backend, and plugin-adapter `extraChecks`
 * report family for `plugin doctor`.
 *
 * @module
 */

import { resolve } from '@std/path';
import { toFileUrl } from '@std/path/to-file-url';
import type { NetScriptPlugin, PluginCommandContext } from '@netscript/plugin/adapter';
import type { RegisteredPluginConfig } from '../../../../../kernel/domain/resolved-config.ts';
import type { FileSystemPort } from '../../../../../kernel/ports/file-system-port.ts';
import { getPluginServiceLookupName } from '../../../../../kernel/adapters/config/plugin-registry.ts';
import { resolveEffectivePluginPermissions } from '../../../../../kernel/adapters/config/deploy-config/deploy-config-resolvers.ts';
import { showAuthBackend } from '../../auth/auth-config.ts';
import { DOCTOR_READ_ONLY_ERROR, runExtraDoctorChecks } from '../contributions/mod.ts';
import type {
  PluginDoctorCheck,
  PluginDoctorDependencies,
  PluginDoctorReport,
} from '../doctor-plugin-use-case.ts';
import { aggregateStatus, pluginLocalName } from './report-helpers.ts';

/** Diagnose one registered plugin entry and aggregate its checks. */
export async function diagnosePlugin(
  projectRoot: string,
  plugin: RegisteredPluginConfig,
  dependencies: PluginDoctorDependencies,
  invariantChecks: readonly PluginDoctorCheck[],
): Promise<PluginDoctorReport> {
  if (plugin.manifestError) {
    const checks: PluginDoctorCheck[] = [...invariantChecks, {
      id: 'manifest-resolution',
      title: 'Manifest resolved',
      status: 'error',
      message: `${plugin.manifestError} Run: netscript plugin sync`,
    }];
    return { pluginName: plugin.name, status: 'error', checks };
  }

  const checks: PluginDoctorCheck[] = [
    ...invariantChecks,
    {
      id: 'manifest',
      title: 'Manifest resolved',
      status: 'healthy',
      message: plugin.displayName ?? plugin.name,
    },
    ...await checkPluginSource(projectRoot, plugin, dependencies.fs),
    await checkPermissions(projectRoot, plugin, dependencies.fs),
    ...await checkAuthBackend(projectRoot, plugin, dependencies.fs),
    ...await checkPluginDoctor(projectRoot, plugin, dependencies.fs),
  ];

  return {
    pluginName: plugin.name,
    status: aggregateStatus(checks),
    checks,
  };
}

async function checkAuthBackend(
  projectRoot: string,
  plugin: RegisteredPluginConfig,
  fs: FileSystemPort,
): Promise<readonly PluginDoctorCheck[]> {
  if (!plugin.cli?.doctorChecks?.includes('auth-backend')) return [];
  try {
    const backend = await showAuthBackend(projectRoot, fs);
    return [{
      id: 'auth-backend',
      title: 'Active auth backend',
      status: 'healthy',
      message: backend,
    }];
  } catch (error) {
    return [{
      id: 'auth-backend',
      title: 'Active auth backend',
      status: 'error',
      message: error instanceof Error ? error.message : String(error),
    }];
  }
}

async function checkPluginSource(
  projectRoot: string,
  plugin: RegisteredPluginConfig,
  fs: FileSystemPort,
): Promise<readonly PluginDoctorCheck[]> {
  if (plugin.source.kind === 'package') {
    return [{
      id: 'source',
      title: 'Installation source',
      status: 'healthy',
      message: `Package-backed (${plugin.source.configuredSpecifier}); no local workdir required`,
    }];
  }
  const workdir = resolve(projectRoot, plugin.source.workdir);
  const exists = await fs.exists(workdir);
  return [{
    id: 'workdir',
    title: 'Workspace directory',
    status: exists ? 'healthy' : 'warning',
    message: exists ? plugin.source.workdir : `${plugin.source.workdir} does not exist`,
  }];
}

async function checkPermissions(
  projectRoot: string,
  plugin: RegisteredPluginConfig,
  fs: FileSystemPort,
): Promise<PluginDoctorCheck> {
  const appsettings = await readPermissionSettings(projectRoot, fs);
  const localName = pluginLocalName(plugin.name);
  const configured = appsettings.plugins.get(localName) ??
    [...appsettings.plugins.entries()].find(([name]) =>
      getPluginServiceLookupName(name) === localName
    )?.[1] ?? appsettings.background.get(localName);
  const permissions = resolveEffectivePluginPermissions(
    configured,
    plugin.service?.permissions,
    plugin.permissions,
    appsettings.defaults,
  );
  const published = resolveEffectivePluginPermissions(
    undefined,
    plugin.service?.permissions,
    plugin.permissions,
    appsettings.defaults,
  );
  if (configured && !samePermissions(permissions, published)) {
    return {
      id: 'permissions',
      title: 'Permission metadata',
      status: 'warning',
      message: `${permissions.join(' ')} (explicit override differs from published default: ${
        published.join(' ')
      })`,
    };
  }
  return {
    id: 'permissions',
    title: 'Permission metadata',
    status: permissions.length > 0 ? 'healthy' : 'warning',
    message: permissions.length > 0 ? permissions.join(' ') : 'No plugin permissions declared',
  };
}

interface PermissionSettings {
  readonly defaults: readonly string[];
  readonly plugins: ReadonlyMap<string, readonly string[]>;
  readonly background: ReadonlyMap<string, readonly string[]>;
}

async function readPermissionSettings(
  projectRoot: string,
  fs: FileSystemPort,
): Promise<PermissionSettings> {
  const empty: PermissionSettings = { defaults: [], plugins: new Map(), background: new Map() };
  const path = resolve(projectRoot, 'appsettings.json');
  if (!await fs.exists(path)) return empty;
  try {
    const document: unknown = JSON.parse(await fs.readFile(path));
    if (!isRecord(document) || !isRecord(document.NetScript)) return empty;
    const defaults = isRecord(document.NetScript.Defaults) &&
        isRecord(document.NetScript.Defaults.Deno)
      ? stringArray(document.NetScript.Defaults.Deno.Permissions) ?? []
      : [];
    return {
      defaults,
      plugins: permissionEntries(document.NetScript.Plugins),
      background: permissionEntries(document.NetScript.BackgroundProcessors),
    };
  } catch {
    return empty;
  }
}

function permissionEntries(value: unknown): ReadonlyMap<string, readonly string[]> {
  if (!isRecord(value)) return new Map();
  return new Map(
    Object.entries(value).flatMap(([name, entry]) => {
      if (!isRecord(entry)) return [];
      const permissions = stringArray(entry.Permissions);
      return permissions ? [[name, permissions] as const] : [];
    }),
  );
}

function stringArray(value: unknown): readonly string[] | undefined {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string')
    ? value
    : undefined;
}

function samePermissions(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length &&
    left.every((permission, index) => permission === right[index]);
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

async function checkPluginDoctor(
  projectRoot: string,
  plugin: RegisteredPluginConfig,
  fs: FileSystemPort,
): Promise<readonly PluginDoctorCheck[]> {
  if (!plugin.doctor) return [];
  try {
    const moduleUrl = isModuleSpecifier(plugin.doctor) || plugin.source.kind === 'package'
      ? plugin.doctor
      : toFileUrl(resolve(plugin.source.rootDir, plugin.doctor)).href;
    const module = await import(moduleUrl) as Record<string, unknown>;
    const adapter = Object.values(module).find((value): value is NetScriptPlugin =>
      isNetScriptPlugin(value) && pluginLocalName(value.name) === pluginLocalName(plugin.name)
    );
    if (!adapter) {
      throw new Error(`Doctor module ${plugin.doctor} exports no matching NetScriptPlugin.`);
    }

    const context: PluginCommandContext = {
      workspaceRoot: projectRoot,
      options: {},
      config: {},
      dryRun: true,
      fileSystem: {
        readText: (path) => fs.readFile(resolve(projectRoot, path)),
        writeText: () => Promise.reject(new Error(DOCTOR_READ_ONLY_ERROR)),
        exists: (path) => fs.exists(resolve(projectRoot, path)),
      },
    };
    return await runExtraDoctorChecks(adapter.doctor?.extraChecks ?? [], context, 'plugin');
  } catch (error) {
    return [{
      id: 'plugin-doctor-import',
      title: 'Plugin doctor contribution',
      status: 'error',
      message: `${
        error instanceof Error ? error.message : String(error)
      } Run: netscript plugin sync`,
    }];
  }
}

function isModuleSpecifier(value: string): boolean {
  return /^(?:file|jsr|https?):/.test(value);
}

function isNetScriptPlugin(value: unknown): value is NetScriptPlugin {
  if (!value || typeof value !== 'object') return false;
  return typeof Reflect.get(value, 'name') === 'string' &&
    typeof Reflect.get(value, 'kind') === 'string' &&
    typeof Reflect.get(value, 'displayName') === 'string';
}
