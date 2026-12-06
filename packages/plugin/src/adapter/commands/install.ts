import type { FileSystemPort } from '../../ports/mod.ts';
import type { AppTarget, ScaffolderContext, ScaffoldResult } from '../../protocol/mod.ts';
import type { InstallStarterResource, NetScriptPlugin, PluginCommandContext } from '../contract.ts';
import { artifactText, type ScaffoldArtifact } from '../item/artifact.ts';
import type { ItemScaffoldContext } from '../item/item-scaffolder.ts';
import { resolveWorkspacePath } from '../defaults.ts';
import { formatStarterWithProvenance, inspectStarterDrift } from '../starter/provenance.ts';
import { validateStarterProcedures } from '../starter/surface.ts';

/** Input consumed by the mandatory install command. */
export interface RunInstallCommandOptions {
  /** Plugin contract supplying install seams. */
  readonly plugin: NetScriptPlugin;
  /** Shared command context. */
  readonly context: PluginCommandContext;
}

interface PlannedInstallArtifact {
  readonly artifact: ScaffoldArtifact;
  readonly frontendStarter: boolean;
  readonly resourceName: string;
}

/**
 * Run the core-owned plugin install algorithm.
 *
 * Frontend starter resources (`target: 'frontend'`) are validated against the plugin's exposed
 * procedures before any write, stamped with a `@netscript-starter` provenance header, and
 * preserved without overwriting when local edits or upstream drift are detected.
 *
 * @param options Plugin contract and command context.
 * @returns Scaffold result describing planned or applied artifacts.
 *
 * @example
 * ```ts
 * import type { NetScriptPlugin, PluginCommandContext } from '@netscript/plugin/adapter';
 *
 * declare const plugin: NetScriptPlugin;
 * declare const context: PluginCommandContext;
 *
 * const result = await runInstallCommand({ plugin, context });
 * console.log(result.status);
 * ```
 */
export async function runInstallCommand(
  options: RunInstallCommandOptions,
): Promise<ScaffoldResult> {
  const planned = collectPlannedInstallArtifacts(
    options.plugin,
    options.context.options.includeSamples !== false,
    options.context.target,
  );
  return await writeArtifacts({
    plugin: options.plugin,
    planned,
    context: options.context,
    fileSystem: options.context.fileSystem,
    uiRegistryItems: options.plugin.install.uiRegistryItems,
  });
}

/**
 * Create a scaffolder protocol entrypoint from the install command.
 *
 * @param plugin Plugin contract supplying install seams.
 * @param fileSystem File-system port used to write artifacts.
 * @returns Protocol scaffold entrypoint.
 *
 * @example
 * ```ts
 * import type { FileSystemPort, NetScriptPlugin } from '@netscript/plugin/adapter';
 *
 * declare const plugin: NetScriptPlugin;
 * declare const fileSystem: FileSystemPort;
 *
 * const entrypoint = createInstallScaffoldEntrypoint(plugin, fileSystem);
 * console.log(typeof entrypoint);
 * ```
 */
export function createInstallScaffoldEntrypoint(
  plugin: NetScriptPlugin,
  fileSystem: FileSystemPort,
): (context: ScaffolderContext) => Promise<ScaffoldResult> {
  return async (context: ScaffolderContext): Promise<ScaffoldResult> => {
    return await runInstallCommand({
      plugin,
      context: {
        workspaceRoot: context.workspaceRoot,
        options: context.options,
        config: {},
        dryRun: context.dryRun,
        fileSystem,
        ...(context.target ? { target: context.target } : {}),
      },
    });
  };
}

/**
 * Emit starter artifacts from the plugin's install seams.
 *
 * @param plugin Plugin contract supplying starter resources.
 * @param includeSamples Whether sample starters should be emitted.
 * @param target Optional target frontend application for app-targeted starters.
 * @returns Artifacts emitted by every starter resource.
 *
 * @example
 * ```ts
 * import type { NetScriptPlugin } from '@netscript/plugin/adapter';
 *
 * declare const plugin: NetScriptPlugin;
 *
 * const artifacts = collectInstallArtifacts(plugin);
 * console.log(artifacts.length);
 * ```
 */
export function collectInstallArtifacts(
  plugin: NetScriptPlugin,
  includeSamples = true,
  target?: AppTarget,
): readonly ScaffoldArtifact[] {
  const scaffoldContext: ItemScaffoldContext | undefined = target ? { target } : undefined;
  return plugin.install.starterResources.flatMap((starter) =>
    emitStarterArtifacts(starter, includeSamples, scaffoldContext)
  );
}

function collectPlannedInstallArtifacts(
  plugin: NetScriptPlugin,
  includeSamples: boolean,
  target?: AppTarget,
): readonly PlannedInstallArtifact[] {
  const scaffoldContext: ItemScaffoldContext | undefined = target ? { target } : undefined;
  const planned: PlannedInstallArtifact[] = [];

  for (const starter of plugin.install.starterResources) {
    const artifacts = emitStarterArtifacts(starter, includeSamples, scaffoldContext);
    if (starter.target === 'frontend' && artifacts.length > 0) {
      const surface = validateStarterProcedures({
        pluginName: plugin.name,
        pluginKind: plugin.kind,
        resourceName: starter.scaffolder.name,
        requiredProcedures: starter.requiredProcedures,
        exposedProcedures: plugin.exposedProcedures ?? [],
        artifacts,
      });
      if (!surface.ok) {
        throw new Error(surface.message);
      }
    }
    for (const artifact of artifacts) {
      planned.push({
        artifact,
        frontendStarter: starter.target === 'frontend',
        resourceName: starter.scaffolder.name,
      });
    }
  }

  return planned;
}

function emitStarterArtifacts(
  starter: InstallStarterResource,
  includeSamples: boolean,
  scaffoldContext?: ItemScaffoldContext,
): readonly ScaffoldArtifact[] {
  if (includeSamples || starter.samples === undefined) {
    return starter.scaffolder.emit(starter.input, scaffoldContext);
  }
  if (starter.samples.kind === 'omit') {
    return [];
  }
  return starter.samples.scaffolder.emit(starter.samples.input, scaffoldContext);
}

interface WriteArtifactsOptions {
  readonly plugin: NetScriptPlugin;
  readonly planned: readonly PlannedInstallArtifact[];
  readonly context: PluginCommandContext;
  readonly fileSystem: FileSystemPort;
  readonly uiRegistryItems?: readonly string[];
}

async function writeArtifacts(options: WriteArtifactsOptions): Promise<ScaffoldResult> {
  const createdFiles: string[] = [];
  const modifiedFiles: string[] = [];
  const driftedFiles: string[] = [];
  const pluginVersion = resolvePluginVersion(options.plugin);

  for (const entry of options.planned) {
    const { artifact, frontendStarter, resourceName } = entry;
    const targetPath = resolveWorkspacePath(options.context.workspaceRoot, artifact.path);
    const exists = await options.fileSystem.exists(targetPath);
    const current = exists ? await options.fileSystem.readText(targetPath) : undefined;
    const rawBody = artifactText(artifact);
    const next = frontendStarter
      ? await formatStarterWithProvenance(rawBody, {
        plugin: options.plugin.name,
        resource: resourceName,
        version: pluginVersion,
      })
      : rawBody;

    if (frontendStarter && current !== undefined) {
      const drift = await inspectStarterDrift(current, next);
      if (drift.status === 'drifted') {
        driftedFiles.push(artifact.path);
      }
      // App-owned starters are never overwritten once landed.
      continue;
    }

    if (current === next) {
      continue;
    }

    if (exists) {
      modifiedFiles.push(artifact.path);
    } else {
      createdFiles.push(artifact.path);
    }

    if (!options.context.dryRun) {
      await options.fileSystem.writeText(targetPath, next);
    }
  }

  const changed = createdFiles.length > 0 || modifiedFiles.length > 0;
  const status = options.context.dryRun && changed ? 'planned' : changed ? 'applied' : 'skipped';

  return {
    status,
    createdFiles,
    modifiedFiles,
    databaseMigrationsAdded: options.planned.some(({ artifact }) =>
      artifact.databaseMigration === true
    ),
    ...(options.uiRegistryItems && options.uiRegistryItems.length > 0
      ? { uiRegistryItems: options.uiRegistryItems }
      : {}),
    ...(driftedFiles.length > 0 ? { driftedFiles } : {}),
  };
}

function resolvePluginVersion(plugin: NetScriptPlugin): string {
  if (plugin.info?.version && plugin.info.version.trim().length > 0) {
    return plugin.info.version.trim();
  }
  const specifier = plugin.install.dependencySpecifier;
  const atIndex = specifier.lastIndexOf('@');
  if (atIndex > 0) {
    const candidate = specifier.slice(atIndex + 1).replace(/^[~^]/, '').trim();
    if (candidate.length > 0 && !candidate.includes('/')) {
      return candidate;
    }
  }
  return '0.0.0';
}
