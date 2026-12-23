/**
 * @module infra/plugin/scaffolder
 *
 * Plugin workspace scaffolding.
 */

import { dirname, join } from '@std/path';
import {
  PLUGIN_CONFIG_SECTION_MAP,
  type PluginScaffoldOptions,
  type PluginScaffoldResult,
} from '../../domain/plugin-kind.ts';
import type { PluginKindRegistry } from '../../application/registries/plugin-kind-registry.ts';
import { DEFAULT_TEMPLATE_REGISTRY } from '../../application/registries/template-registry.ts';
import { USER_PORT_RANGE } from '../../constants/port-ranges.ts';
import { SCAFFOLD_DIRS } from '../../constants/scaffold/scaffold-dirs.ts';
import { SCAFFOLD_FILES } from '../../constants/scaffold/scaffold-files.ts';
import { ScaffoldValidationError } from '../../domain/errors.ts';
import type { FileSystemPort } from '../../ports/file-system-port.ts';
import type { ScaffolderPort } from '../../ports/template-port.ts';
import type { ScaffoldResult } from '../../domain/core-types.ts';
import {
  generatePluginContracts,
  generatePluginDbSchema,
  generatePluginDbSchemaFile,
  generatePluginDenoJson,
  generatePluginMod,
  generatePluginProcessorEntrypoint,
  generatePluginRouter,
  generatePluginSampleFiles,
  generatePluginService,
} from '../../templates/plugins/plugin-generators.ts';
import { allocateScaffoldDefaultPort } from '../../domain/scaffold/default-port-allocation.ts';

/** Either spelling of a pinned host port in a raw `appsettings.json` entry. */
interface AppsettingsPortEntry {
  readonly HostPort?: unknown;
  readonly Port?: unknown;
}

interface AppsettingsPortShape {
  readonly NetScript?: {
    readonly Services?: Record<string, AppsettingsPortEntry>;
    readonly Plugins?: Record<string, AppsettingsPortEntry>;
    readonly BackgroundProcessors?: Record<string, AppsettingsPortEntry>;
    readonly Apps?: Record<string, AppsettingsPortEntry>;
  };
}

/** Creates a complete plugin workspace under `plugins/<name>/`. */
export class PluginScaffolder {
  /** Create a plugin scaffolder with injected filesystem adapters. */
  constructor(
    private readonly scaffolder: ScaffolderPort,
    private readonly _fs: FileSystemPort,
    private readonly registry: PluginKindRegistry,
  ) {}

  /** Scaffold the plugin workspace. */
  async scaffold(options: PluginScaffoldOptions): Promise<PluginScaffoldResult> {
    // Unlike the database/service scaffolders, this adapter renders entirely via
    // sync generators (`generatePlugin*`) with no awaited template read to trigger
    // hydration, so it must hydrate the registry itself before rendering.
    await DEFAULT_TEMPLATE_REGISTRY.hydrate();
    const start = performance.now();
    const filesCreated: string[] = [];
    const directoriesCreated: string[] = [];
    const filesSkipped: string[] = [];
    const provider = this.registry.get(options.kind);
    const usedPorts = await this.getUsedPorts(options.targetPath);
    const port = options.port !== undefined
      ? this.validateRequestedPort(options.port, usedPorts)
      : allocateScaffoldDefaultPort(
        options.projectName,
        `plugin:${options.pluginName}:${provider.category}`,
        usedPorts,
      );
    usedPorts.add(port);
    const servicePort = provider.category === 'plugin' ? port : allocateScaffoldDefaultPort(
      options.projectName,
      `plugin:${options.pluginName}:api`,
      usedPorts,
    );
    const serviceEntrypoint = provider.defaultServiceEntrypoint;
    const requiresDb = options.requiresDb ?? provider.defaultRequiresDb;
    const includeSamples = options.includeSamples ?? true;

    if (!serviceEntrypoint) {
      throw new ScaffoldValidationError(
        `Plugin kind "${provider.kind}" does not define a service entrypoint.`,
        { kind: provider.kind },
      );
    }

    const pluginDir = join(
      options.targetPath,
      SCAFFOLD_DIRS.PLUGINS,
      options.pluginName,
    );
    const serviceEntryDir = join(pluginDir, dirname(serviceEntrypoint));
    const contractsDir = join(pluginDir, SCAFFOLD_DIRS.CONTRACTS);
    const contractsV1Dir = join(contractsDir, SCAFFOLD_DIRS.V1);
    const databaseDir = join(pluginDir, SCAFFOLD_DIRS.DATABASE);

    await this.createDir(pluginDir, directoriesCreated);
    await this.createDir(serviceEntryDir, directoriesCreated);
    await this.createDir(contractsDir, directoriesCreated);
    await this.createDir(contractsV1Dir, directoriesCreated);
    if (requiresDb) {
      await this.createDir(databaseDir, directoriesCreated);
    }

    if (provider.category === 'background-processor') {
      await this.createDir(join(pluginDir, 'bin'), directoriesCreated);
    }

    const templateOptions = {
      pluginName: options.pluginName,
      projectName: options.projectName,
      importMode: options.importMode,
      localBase: options.localBase,
      port,
      servicePort,
      kind: options.kind,
      requiresDb,
      includeSamples,
    } as const;

    await this.writeGenerated(
      join(pluginDir, SCAFFOLD_FILES.DENO_JSON),
      generatePluginDenoJson(provider, templateOptions),
      options.force,
      filesCreated,
      filesSkipped,
    );
    await this.writeGenerated(
      join(pluginDir, SCAFFOLD_FILES.MOD),
      generatePluginMod(provider, templateOptions),
      options.force,
      filesCreated,
      filesSkipped,
    );
    await this.writeGenerated(
      join(pluginDir, serviceEntrypoint),
      generatePluginService(provider, templateOptions),
      options.force,
      filesCreated,
      filesSkipped,
    );
    await this.writeGenerated(
      join(serviceEntryDir, 'router.ts'),
      generatePluginRouter(provider, templateOptions),
      options.force,
      filesCreated,
      filesSkipped,
    );
    await this.writeGenerated(
      join(contractsV1Dir, SCAFFOLD_FILES.MOD),
      generatePluginContracts(provider, templateOptions),
      options.force,
      filesCreated,
      filesSkipped,
    );
    if (requiresDb) {
      const dbSchemaOptions = {
        pluginName: options.pluginName,
        engine: options.dbEngine,
      };
      await this.writeGenerated(
        join(databaseDir, 'schema.ts'),
        generatePluginDbSchemaFile(dbSchemaOptions),
        options.force,
        filesCreated,
        filesSkipped,
      );
      await this.writeGenerated(
        join(databaseDir, 'space.ts'),
        generatePluginDbSchema(dbSchemaOptions),
        options.force,
        filesCreated,
        filesSkipped,
      );
    }

    if (provider.category === 'background-processor') {
      await this.writeGenerated(
        join(pluginDir, provider.defaultEntrypoint),
        generatePluginProcessorEntrypoint(provider, templateOptions),
        options.force,
        filesCreated,
        filesSkipped,
      );
    }

    if (includeSamples) {
      for (const sample of generatePluginSampleFiles(provider, templateOptions)) {
        await this.writeGenerated(
          join(pluginDir, sample.path),
          sample.content,
          options.force,
          filesCreated,
          filesSkipped,
        );
      }
    }

    const scaffoldResult: ScaffoldResult = {
      filesCreated,
      directoriesCreated,
      filesSkipped,
      totalOperations: filesCreated.length + directoriesCreated.length,
      durationMs: performance.now() - start,
    };

    return {
      scaffoldResult,
      pluginDir,
      kind: options.kind,
      port,
      servicePort,
      hostPort: options.port,
      configSection: PLUGIN_CONFIG_SECTION_MAP[provider.category],
      configKey: options.pluginName,
      serviceConfigKey: provider.category === 'plugin'
        ? options.pluginName
        : `${options.pluginName}-api`,
    };
  }

  private async createDir(path: string, directoriesCreated: string[]): Promise<void> {
    await this.scaffolder.createDir(path);
    directoriesCreated.push(path);
  }

  private async writeGenerated(
    path: string,
    content: string,
    force: boolean,
    filesCreated: string[],
    filesSkipped: string[],
  ): Promise<void> {
    if (await this.scaffolder.writeFile(path, content, force)) {
      filesCreated.push(path);
    } else {
      filesSkipped.push(path);
    }
  }

  private async getUsedPorts(targetPath: string): Promise<Set<number>> {
    const configPath = join(targetPath, SCAFFOLD_FILES.APPSETTINGS);
    const usedPorts = new Set<number>();

    if (await this._fs.exists(configPath)) {
      const parsed = JSON.parse(await this._fs.readFile(configPath)) as AppsettingsPortShape;
      const netScript = parsed.NetScript;

      this.collectPorts(netScript?.Services, usedPorts);
      this.collectPorts(netScript?.Plugins, usedPorts);
      this.collectPorts(netScript?.BackgroundProcessors, usedPorts);
      this.collectPorts(netScript?.Apps, usedPorts);
    }

    await this.collectManifestPorts(targetPath, usedPorts);

    return usedPorts;
  }

  private collectPorts(
    section: Record<string, AppsettingsPortEntry> | undefined,
    usedPorts: Set<number>,
  ): void {
    if (!section) return;
    for (const entry of Object.values(section)) {
      // Both spellings count as taken: `HostPort` is the current name and
      // `Port` is the deprecated alias existing workspaces still carry.
      for (const value of [entry.HostPort, entry.Port]) {
        if (typeof value === 'number') {
          usedPorts.add(value);
        }
      }
    }
  }

  private async collectManifestPorts(targetPath: string, usedPorts: Set<number>): Promise<void> {
    const pluginsRoot = join(targetPath, SCAFFOLD_DIRS.PLUGINS);
    if (!await this._fs.exists(pluginsRoot)) {
      return;
    }

    for (const entry of await this._fs.readDir(pluginsRoot)) {
      if (!entry.isDirectory) {
        continue;
      }

      const manifestPath = join(pluginsRoot, entry.name, SCAFFOLD_FILES.MOD);
      if (!await this._fs.exists(manifestPath)) {
        continue;
      }

      const manifest = await this._fs.readFile(manifestPath);
      const match = /infrastructure:\s*{[\s\S]*?\bport:\s*(\d+)/.exec(manifest) ??
        /service:\s*{[\s\S]*?\bport:\s*(\d+)/.exec(manifest);

      if (!match) {
        continue;
      }

      const port = Number(match[1]);
      if (Number.isInteger(port)) {
        usedPorts.add(port);
      }
    }
  }

  private validateRequestedPort(
    port: number,
    usedPorts: Set<number>,
  ): number {
    const range = USER_PORT_RANGE;

    if (!Number.isInteger(port) || port < range.start || port > range.end) {
      throw new ScaffoldValidationError(
        `Port ${port} is outside the user port range (${range.start}-${range.end}).`,
        { port, start: range.start, end: range.end },
      );
    }

    if (usedPorts.has(port)) {
      throw new ScaffoldValidationError(
        `Port ${port} is already allocated in appsettings.json.`,
        { port },
      );
    }

    return port;
  }
}
