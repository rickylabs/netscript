/**
 * Transactional rollback and post-install registry compilation helpers for plugin installation.
 *
 * Captures pre-install snapshots of install-owned project paths and restores them byte-identically
 * if scaffolding, persistence, registry compilation, or helper regeneration fails.
 *
 * @module
 */

import { join } from '@std/path';
import { browserAuthReconciliationPaths } from '../../../../kernel/adapters/plugin/browser-auth-reconciler.ts';
import { SCAFFOLD_DIRS } from '../../../../kernel/constants/scaffold/scaffold-dirs.ts';
import { SCAFFOLD_FILES } from '../../../../kernel/constants/scaffold/scaffold-files.ts';
import { IoError } from '../../../../kernel/domain/errors/cli-exit-error.ts';
import type { FileSystemPort } from '../../../../kernel/ports/file-system-port.ts';
import type { ProcessPort } from '../../../../kernel/ports/process-port.ts';
import type { GenerateInstalledPluginRegistries } from '../../generate/plugins/generate-installed-plugin-registries.ts';
import { createInstalledRuntimeRegistryGenerator } from '../../generate/plugins/installed-runtime-registry-generator.ts';
import type { GenerateContributionRegistries } from '../../generate/replace-set/emit-all-registries.ts';
import type { ResolvedPluginBeforePlanning } from '../install/install-plugin.ts';
import { captureProjectPaths, restoreProjectPaths } from '../remove/project-path-snapshot.ts';

/**
 * Execute an install mutation sequence inside a project-path snapshot transaction.
 *
 * On failure, every captured project path is restored byte-identically to its pre-install state
 * and the original error is rethrown unchanged. When `enabled` is `false` (for example `--dry-run`),
 * the callback executes directly without snapshotting.
 */
export async function withPluginInstallRollback<T>(
  projectRoot: string,
  pluginName: string,
  fs: FileSystemPort,
  enabled: boolean,
  run: () => Promise<T>,
): Promise<T> {
  if (!enabled) return await run();
  const snapshotPaths = await collectPluginInstallSnapshotPaths(projectRoot, pluginName, fs);
  const snapshots = await captureProjectPaths(snapshotPaths, fs);
  try {
    return await run();
  } catch (error) {
    try {
      await restoreProjectPaths(snapshots, fs);
    } catch (rollbackError) {
      throw new IoError(
        1,
        `Unable to install plugin "${pluginName}" and rollback failed.`,
        { cause: rollbackError, context: { installError: error } },
      );
    }
    throw error;
  }
}

/** Compile declared installed registries after workspace imports and manifests are available. */
export async function compileInstalledPluginRegistries(
  projectRoot: string,
  resolvedPlugin: ResolvedPluginBeforePlanning | undefined,
  dependencies: {
    readonly fs: FileSystemPort;
    readonly processRunner?: ProcessPort;
    readonly generateRegistries?: GenerateInstalledPluginRegistries;
    readonly generateFrontendRegistries?: GenerateContributionRegistries;
  },
): Promise<readonly string[]> {
  if (resolvedPlugin) {
    const declaresRuntime = resolvedPlugin.source.kind === 'local-path'
      ? await dependencies.fs.exists(join(resolvedPlugin.source.path, 'scaffold.runtime.json'))
      : Object.keys(resolvedPlugin.descriptor.versionMetadata.files).some((path) =>
        path.replace(/^\//, '') === 'scaffold.runtime.json'
      );
    if (declaresRuntime) {
      const generate = dependencies.generateRegistries ??
        (dependencies.processRunner
          ? createInstalledRuntimeRegistryGenerator({
            fs: dependencies.fs,
            process: dependencies.processRunner,
            fetchManifest: (url) => fetch(url, { headers: { Accept: 'application/json' } }),
          })
          : undefined);
      await generate?.({ projectRoot, dryRun: false });
    }
  }
  const contributions = await dependencies.generateFrontendRegistries?.({
    projectRoot,
    dryRun: false,
    mode: 'lifecycle',
  });
  return contributions?.warnings ?? [];
}

async function collectPluginInstallSnapshotPaths(
  projectRoot: string,
  pluginName: string,
  fs: FileSystemPort,
): Promise<readonly string[]> {
  const paths: string[] = [
    join(projectRoot, SCAFFOLD_FILES.APPSETTINGS),
    join(projectRoot, 'netscript.config.ts'),
    join(projectRoot, SCAFFOLD_FILES.DENO_JSON),
    join(projectRoot, 'deno.jsonc'),
    join(projectRoot, 'deno.lock'),
    join(projectRoot, 'aspire'),
    join(projectRoot, pluginName),
    ...await browserAuthReconciliationPaths(projectRoot, fs),
  ];

  const pluginsDir = join(projectRoot, SCAFFOLD_DIRS.PLUGINS);
  if (!await fs.exists(pluginsDir)) {
    paths.push(pluginsDir);
  } else {
    paths.push(
      join(pluginsDir, SCAFFOLD_FILES.DENO_JSON),
      join(pluginsDir, SCAFFOLD_FILES.MOD),
      join(pluginsDir, pluginName),
    );
  }

  const servicesDir = join(projectRoot, 'services');
  if (!await fs.exists(servicesDir)) {
    paths.push(servicesDir);
  } else {
    paths.push(join(servicesDir, '_shared'));
  }

  const databaseDir = join(projectRoot, 'database');
  if (!await fs.exists(databaseDir)) {
    paths.push(databaseDir);
  } else {
    for (const entry of await fs.readDir(databaseDir)) {
      if (!entry.isDirectory) continue;
      const schemaPluginsDir = join(databaseDir, entry.name, 'schema', 'plugins');
      if (!await fs.exists(schemaPluginsDir)) {
        paths.push(schemaPluginsDir);
      } else {
        paths.push(join(schemaPluginsDir, pluginName));
      }
    }
  }

  const netscriptDir = join(projectRoot, '.netscript');
  if (!await fs.exists(netscriptDir)) {
    paths.push(netscriptDir);
  } else {
    paths.push(join(netscriptDir, 'generated'));
  }

  return paths;
}
