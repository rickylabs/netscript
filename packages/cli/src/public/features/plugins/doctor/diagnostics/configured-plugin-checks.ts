/**
 * Configured plugin module and service entrypoint invariant checks for `plugin doctor`.
 *
 * @module
 */

import { fromFileUrl, isAbsolute, resolve } from '@std/path';
import { probeConfiguredPluginManifest } from '../../../../../kernel/adapters/config/plugin-manifest/configured-plugin-manifest-probe.ts';
import { resolvePluginImportSpecifier } from '../../../../../kernel/application/plugin/configured-plugin-specifier.ts';
import { JsrExportMapHttpError } from '../jsr-export-map-loader-port.ts';
import type {
  PluginDoctorCheck,
  PluginDoctorDependencies,
  PluginDoctorReport,
} from '../doctor-plugin-use-case.ts';
import { aggregateStatus, check, errorMessage } from './report-helpers.ts';

/** Check id verifying a configured plugin module specifier resolves. */
export const CONFIGURED_MODULE_RESOLVES_CHECK = 'configured-module-resolves';
/** Check id verifying a configured plugin module exports a manifest. */
export const CONFIGURED_MODULE_EXPORTS_MANIFEST_CHECK = 'configured-module-exports-manifest';
/** Check id verifying an `appsettings.json` plugin service entrypoint resolves. */
export const SERVICE_ENTRYPOINT_RESOLVES_CHECK = 'service-entrypoint-resolves';

const CONFIGURED_MODULE_RESOLVES_TITLE = 'Configured module resolves';
const CONFIGURED_MODULE_EXPORTS_MANIFEST_TITLE = 'Configured module exports manifest';
const SERVICE_ENTRYPOINT_RESOLVES_TITLE = 'Service entrypoint resolves';

/** One service entrypoint check optionally attributed to its `appsettings.json` plugin key. */
export interface ServiceEntrypointCheck {
  readonly pluginKey?: string;
  readonly check: PluginDoctorCheck;
}

/** Verify one configured `netscript.config.ts` plugin module resolves and exports a manifest. */
export async function checkConfiguredModule(
  projectRoot: string,
  spec: string,
  dependencies: PluginDoctorDependencies,
): Promise<readonly PluginDoctorCheck[]> {
  const importSpecifier = resolvePluginImportSpecifier(projectRoot, spec);
  const localModule = importSpecifier.startsWith('file:');
  if (localModule) {
    const path = fromFileUrl(importSpecifier);
    if (!await dependencies.fs.exists(path)) {
      return [
        check(
          CONFIGURED_MODULE_RESOLVES_CHECK,
          CONFIGURED_MODULE_RESOLVES_TITLE,
          'error',
          `Configured plugin module "${spec}" does not exist at ${path}.`,
        ),
        check(
          CONFIGURED_MODULE_EXPORTS_MANIFEST_CHECK,
          CONFIGURED_MODULE_EXPORTS_MANIFEST_TITLE,
          'error',
          `Manifest export was not checked because configured module "${spec}" is missing.`,
        ),
      ];
    }
  }

  const probe = await probeConfiguredPluginManifest(projectRoot, spec, dependencies.process, {
    timeoutMs: dependencies.configuredModuleTimeoutMs,
  });
  const resolves = check(
    CONFIGURED_MODULE_RESOLVES_CHECK,
    CONFIGURED_MODULE_RESOLVES_TITLE,
    localModule || probe.status === 'resolved' || probe.status === 'missing' ||
      probe.status === 'ambiguous'
      ? 'healthy'
      : 'error',
    localModule || probe.status === 'resolved' || probe.status === 'missing' ||
      probe.status === 'ambiguous'
      ? spec
      : formatProbeFailure(spec, probe),
  );
  const exportsManifest = probe.status === 'resolved'
    ? check(
      CONFIGURED_MODULE_EXPORTS_MANIFEST_CHECK,
      CONFIGURED_MODULE_EXPORTS_MANIFEST_TITLE,
      'healthy',
      spec,
    )
    : check(
      CONFIGURED_MODULE_EXPORTS_MANIFEST_CHECK,
      CONFIGURED_MODULE_EXPORTS_MANIFEST_TITLE,
      'error',
      formatProbeFailure(spec, probe),
    );
  return [resolves, exportsManifest];
}

/** Verify every plugin service entrypoint declared under `appsettings.json`. */
export async function checkServiceEntrypoints(
  projectRoot: string,
  dependencies: PluginDoctorDependencies,
): Promise<readonly ServiceEntrypointCheck[]> {
  const appsettingsPath = resolve(projectRoot, 'appsettings.json');
  if (!await dependencies.fs.exists(appsettingsPath)) {
    return [{
      check: check(
        SERVICE_ENTRYPOINT_RESOLVES_CHECK,
        SERVICE_ENTRYPOINT_RESOLVES_TITLE,
        'healthy',
        'No plugin service entrypoints are configured.',
      ),
    }];
  }

  let document: unknown;
  try {
    document = JSON.parse(await dependencies.fs.readFile(appsettingsPath));
  } catch (error) {
    return [{
      check: check(
        SERVICE_ENTRYPOINT_RESOLVES_CHECK,
        SERVICE_ENTRYPOINT_RESOLVES_TITLE,
        'error',
        `Could not read appsettings plugin entrypoints: ${errorMessage(error)}`,
      ),
    }];
  }
  const entries = readPluginEntries(document);
  if (entries.length === 0) {
    return [{
      check: check(
        SERVICE_ENTRYPOINT_RESOLVES_CHECK,
        SERVICE_ENTRYPOINT_RESOLVES_TITLE,
        'healthy',
        'No plugin service entrypoints are configured.',
      ),
    }];
  }

  return await Promise.all(entries.map(async (entry): Promise<ServiceEntrypointCheck> => ({
    pluginKey: entry.key,
    check: await checkServiceEntrypoint(projectRoot, entry, dependencies),
  })));
}

/** Collapse unmatched service-entrypoint checks into one workspace doctor report. */
export function workspaceChecksReport(
  checks: readonly ServiceEntrypointCheck[],
): PluginDoctorReport {
  const flattened = checks.map((entry) => entry.check);
  return { pluginName: 'workspace', status: aggregateStatus(flattened), checks: flattened };
}

function formatProbeFailure(
  spec: string,
  probe: Awaited<ReturnType<typeof probeConfiguredPluginManifest>>,
): string {
  switch (probe.status) {
    case 'timeout':
      return `Configured plugin module "${spec}" timed out after ${probe.timeoutMs}ms.`;
    case 'non-zero':
      return `Configured plugin module "${spec}" exited non-zero (${probe.code}): ${probe.message}`;
    case 'import-failure':
      return `Configured plugin module "${spec}" failed to import: ${probe.message}`;
    case 'malformed-payload':
      return `Configured plugin module "${spec}" returned invalid manifest metadata: ${probe.message}`;
    case 'missing':
      return `Configured plugin module "${spec}" exports no manifest-shaped value.`;
    case 'ambiguous':
      return `Configured plugin module "${spec}" exports ${probe.count} named manifest-shaped values and no default manifest.`;
    case 'resolved':
      return spec;
  }
}

interface AppsettingsPluginEntrypoint {
  readonly key: string;
  readonly entrypoint: string;
  readonly workdir: string;
}

function readPluginEntries(value: unknown): readonly AppsettingsPluginEntrypoint[] {
  if (!value || typeof value !== 'object') return [];
  const netscript = Reflect.get(value, 'NetScript');
  if (!netscript || typeof netscript !== 'object') return [];
  const plugins = Reflect.get(netscript, 'Plugins');
  if (!plugins || typeof plugins !== 'object') return [];
  return Object.entries(plugins).flatMap(([key, entry]) => {
    if (!entry || typeof entry !== 'object') return [];
    const entrypoint = Reflect.get(entry, 'Entrypoint');
    const workdir = Reflect.get(entry, 'Workdir');
    return typeof entrypoint === 'string'
      ? [{ key, entrypoint, workdir: typeof workdir === 'string' ? workdir : '.' }]
      : [];
  });
}

async function checkServiceEntrypoint(
  projectRoot: string,
  entry: AppsettingsPluginEntrypoint,
  dependencies: PluginDoctorDependencies,
): Promise<PluginDoctorCheck> {
  const jsr = parseJsrEntrypoint(entry.entrypoint);
  if (jsr) {
    try {
      if (!dependencies.loadJsrExportMap) {
        throw new Error('JSR export-map loader is unavailable.');
      }
      const exports = await dependencies.loadJsrExportMap(jsr.packageSpecifier, jsr.version);
      const exists = exports.has(jsr.exportKey);
      return check(
        SERVICE_ENTRYPOINT_RESOLVES_CHECK,
        SERVICE_ENTRYPOINT_RESOLVES_TITLE,
        exists ? 'healthy' : 'error',
        exists
          ? entry.entrypoint
          : `${entry.entrypoint} is not declared in ${jsr.packageSpecifier}@${jsr.version}'s export map.`,
      );
    } catch (error) {
      if (error instanceof JsrExportMapHttpError && error.status === 404) {
        return check(
          SERVICE_ENTRYPOINT_RESOLVES_CHECK,
          SERVICE_ENTRYPOINT_RESOLVES_TITLE,
          'warning',
          `Excluded ${SERVICE_ENTRYPOINT_RESOLVES_CHECK} for ${jsr.packageSpecifier}@${jsr.version}: ` +
            'the exact pinned version is not published on JSR (HTTP 404). Rerun after publication.',
        );
      }
      return check(
        SERVICE_ENTRYPOINT_RESOLVES_CHECK,
        SERVICE_ENTRYPOINT_RESOLVES_TITLE,
        'error',
        `Could not verify ${entry.entrypoint}: ${errorMessage(error)}`,
      );
    }
  }

  const path = isAbsolute(entry.entrypoint)
    ? entry.entrypoint
    : resolve(projectRoot, entry.workdir, entry.entrypoint);
  const exists = await dependencies.fs.exists(path);
  return check(
    SERVICE_ENTRYPOINT_RESOLVES_CHECK,
    SERVICE_ENTRYPOINT_RESOLVES_TITLE,
    exists ? 'healthy' : 'error',
    exists ? entry.entrypoint : `${entry.entrypoint} does not exist at ${path}.`,
  );
}

function parseJsrEntrypoint(value: string): {
  readonly packageSpecifier: string;
  readonly version: string;
  readonly exportKey: string;
} | undefined {
  const match = /^jsr:(@[^/]+\/[^@/]+)@([^/]+)(\/.*)?$/.exec(value);
  if (!match) return undefined;
  return {
    packageSpecifier: match[1],
    version: match[2],
    exportKey: match[3] ? `.${match[3]}` : '.',
  };
}
