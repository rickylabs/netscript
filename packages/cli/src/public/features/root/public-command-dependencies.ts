import { prepareInitPreset } from '../../../kernel/application/ui/v2/presets/apply-init-preset.ts';
import { FetchUiRegistry } from '../../../kernel/adapters/ui/fetch-ui-registry.ts';
import type { UiRegistryDependencies } from '../../../kernel/application/ui/v2/registry-client.ts';
import { DenoUiRegistryPaths } from '../../../kernel/adapters/ui/deno-ui-registry-paths.ts';
import type { UiRegistryPathPort } from '../../../kernel/ports/ui-registry-port.ts';
import { createContributionExtractor } from '../../../kernel/adapters/plugin/contribution-extractor.ts';
import { DenoProjectStage } from '../../../kernel/adapters/runtime/file-system/deno-project-stage.ts';
import type { ProjectStagePort } from '../../../kernel/ports/project-stage-port.ts';
import type { GenerateRoutesCommandDependencies } from '../generate/routes/generate-routes-command.ts';
import type { InitCommandDependencies } from '../init/init-command.ts';
import { initAgent } from '../agent/init/init-agent.ts';
import { DenoAgentInitFileSystem } from '../agent/init/agent-init-file-system.ts';
import { DenoAspireAgentInitializer } from '../../adapters/agent/deno-aspire-agent-initializer.ts';
import { DenoAgentDocsGenerator } from '../../adapters/agent/deno-agent-docs-generator.ts';
import { regenerateAspireHelpersWithDependencies } from '../../../kernel/adapters/service/workspace-mutator.ts';
import { FilesystemWalker, RegistryEmitter } from '@netscript/plugin/sdk';
import { copy } from '@std/fs';
import { dirname, join } from '@std/path';

import {
  findProjectRoot as findDeployProjectRoot,
  loadDeployConfig,
} from '../../../kernel/adapters/config/deploy-config/deploy-config.ts';
import type { buildWindowsDeployment } from '../deploy/build/build-windows-strategy.ts';
import { loadRegisteredPlugins } from '../../../kernel/adapters/config/plugin-registry.ts';
import { createProjectConfigLoader } from '../../../kernel/adapters/config/project-config-loader.ts';
import { DenoRuntimeConfigStore } from '../../../kernel/adapters/config/runtime-config/deno-runtime-config-store.ts';
import type { RuntimeConfigStorePort } from '../../../kernel/ports/runtime-config-store-port.ts';
import { createContractScaffolder } from '../../../kernel/adapters/contracts/contract-scaffolder.ts';
import { DefaultContractTemplateRegistry } from '../../../kernel/adapters/contracts/templates/contract-template-registry.ts';
import { ContractVersionRegistry } from '../../../kernel/adapters/contracts/version-registry.ts';
import { ContractWorkspaceResolver } from '../../../kernel/adapters/contracts/workspace-resolver.ts';
import { DatabaseScaffolder } from '../../../kernel/adapters/database/scaffolder.ts';
import { DatabaseWorkspaceMutator } from '../../../kernel/adapters/database/workspace-mutator.ts';
import { resolveManifest } from '../../../kernel/adapters/deploy/commands/manifest-command.ts';
import { DenoProcess } from '../../../kernel/adapters/runtime/process/deno-process.ts';
import { DenoGeneratedSourceFormatter } from '../../../kernel/adapters/runtime/process/deno-generated-source-formatter.ts';
import { DenoFileSystem } from '../../../kernel/adapters/runtime/file-system/deno-file-system.ts';
import { FreshUiTokenEngine } from '../../../kernel/adapters/tokens/fresh-ui-token-engine.ts';
import type { TokenEnginePort } from '../../../kernel/ports/token-engine-port.ts';
import { DryRunFileSystemAdapter } from '../../../kernel/adapters/scaffold/dry-run-fs.ts';
import { CliffyPrompt } from '../../../kernel/adapters/runtime/prompt/cliffy-prompt.ts';
import { Scaffolder } from '../../../kernel/adapters/scaffold/scaffolder.ts';
import { StringTemplateAdapter } from '../../../kernel/adapters/scaffold/template-adapter.ts';
import {
  createResourceSliceTemplateRenderer,
  loadResourceSliceTemplateAssetsSync,
} from '../../../kernel/adapters/templates/scaffold-template-assets.ts';
import { PluginRegistryScaffolder } from '../../../kernel/adapters/plugin/registry-scaffolder.ts';
import { PluginScaffolder } from '../../../kernel/adapters/plugin/scaffolder.ts';
import { PluginWorkspaceMutator } from '../../../kernel/adapters/plugin/workspace-mutator.ts';
import { PortAllocator } from '../../../kernel/adapters/service/port-allocator.ts';
import { ServiceScaffolder } from '../../../kernel/adapters/service/scaffolder.ts';
import { ServiceClientScaffolder } from '../../../kernel/adapters/service/client-scaffolder.ts';
import { ServiceWorkspaceResolver } from '../../../kernel/adapters/service/workspace-resolver.ts';
import { emptyScaffoldResult } from '../../../kernel/application/scaffold/support/helpers.ts';
import { formatGeneratedFiles } from '../../../kernel/application/scaffold/support/format-generated-files.ts';
import { DbEngineRegistry } from '../../../kernel/application/registries/db-engine-registry.ts';
import { DeployTargetRegistry } from '../../../kernel/application/registries/deploy-target-registry.ts';
import { PluginKindRegistry } from '../../../kernel/application/registries/plugin-kind-registry.ts';
import { JsrImportResolver } from '../../adapters/jsr-import-resolver.ts';
import { FetchJsrPluginValidator } from '../../infra/jsr/fetch-jsr-plugin-validator.ts';
import { createOsServicePort } from '../../adapters/os-service-factory.ts';
import { detectServiceOs } from '../../../kernel/adapters/deploy/runtime-detect.ts';
import type { OsServicePort } from '../../ports/os-service-port.ts';
import type { ServiceManifest } from '../../ports/service-manifest-port.ts';
import type { GeneratePluginRegistriesCommandDependencies } from '../generate/plugins/generate-plugin-registries-command.ts';
import { createInstalledRuntimeRegistryGenerator } from '../generate/plugins/installed-runtime-registry-generator.ts';
import { createInstalledRuntimeRegistryRenderer } from '../generate/plugins/plugin-registry-renderer.ts';
import { checkPluginRegistries } from '../generate/plugins/check-plugin-registries.ts';
import {
  createContributionRegistryGenerator,
  type GenerateContributionRegistries,
} from '../generate/replace-set/mod.ts';
import type { GenerateRuntimeSchemasCommandDependencies } from '../generate/runtime-schemas/generate-runtime-schemas-command.ts';
import type { InitPipelineContext } from '../../../kernel/application/scaffold/context.ts';
import type { FileSystemPort } from '../../../kernel/ports/file-system-port.ts';
import type { ProcessPort } from '../../../kernel/ports/process-port.ts';
import type { DenoDeployTargetDefaults } from '../../../kernel/domain/deploy/deno-deploy-target.ts';
import type { DeployTargetPort } from '../../../kernel/domain/deploy/deploy-target-port.ts';
import { createPluginDispatchPort } from '../plugins/dispatch/dispatch-plugin-verb.ts';
import type { PluginDispatchPort } from '../plugins/dispatch/plugin-dispatch-port.ts';
import type { DoctorPluginCommandDependencies } from '../plugins/doctor/doctor-plugin-command.ts';
import type { JsrPluginValidatorPort } from '../plugins/install/jsr-plugin-validator-port.ts';
import type { JsrPackageFileFetcher } from '../../infra/jsr/verify-jsr-package-integrity.ts';
import { doctorPlugin } from '../plugins/doctor/doctor-plugin-use-case.ts';
import {
  type FrontendHandshakeDependencies,
  inspectFrontendHandshakes,
  prepareFrontendHandshakes,
} from '../../../kernel/application/plugin/frontend-handshake-sync.ts';
import { probeFrontendModule } from '../../../kernel/adapters/config/plugin-manifest/frontend-handshake-probe.ts';
import { resolveInstalledFrontendModule } from '../../../kernel/adapters/config/plugin-manifest/frontend-module-resolver.ts';
import { ContainedFrontendHandshakeCacheStore } from '../../../kernel/adapters/config/plugin-manifest/frontend-handshake-cache-store.ts';
import { readInstalledInstallerManifests } from '../../../kernel/adapters/plugin/installed-plugin-declarations.ts';
import { inspectPluginRuntime } from '../plugins/doctor/plugin-runtime-health.ts';
import type { RemovePluginDependencies } from '../plugins/remove/remove-plugin.ts';
import {
  createPluginResourceProbe,
  type PluginResourceCommandDependencies,
} from '../plugins/resource/mod.ts';
import type { PluginScaffoldDependencies } from '../plugins/scaffold/scaffold-plugin-use-case.ts';
import type { NewPluginDependencies } from '../plugins/new/new-plugin-use-case.ts';
import type { PublicCliHost } from './public-command-tree.ts';
import { FetchAuthSessionHttp } from '../plugins/auth/auth-session-client.ts';
import type { AuthSessionHttpPort } from '../plugins/auth/auth-types.ts';
import { generateAspire } from '../generate/aspire/generate-aspire.ts';
import { AspireAppHostDoctorInspector } from '../../../kernel/adapters/aspire/apphost-doctor-inspector.ts';
import { DockerCliTopologyInspector } from '../../../kernel/adapters/aspire/docker-topology-inspector.ts';
import { fetchJsrExportMap } from '../../infra/jsr/fetch-jsr-export-map.ts';
import { resolveUiAppRoot as resolveUiAppRootFromWorkspace } from '../../../kernel/application/ui/resolve-ui-app-root.ts';
import type { UiAppRootResolver } from '../../presentation/support.ts';
import type { GeneratedSourceFormatterPort } from '../../../kernel/ports/generated-source-formatter-port.ts';
import { selectResourceClient } from '../../../kernel/application/resource-slice/selection/client-selector.ts';
import { resolveQueryProcedure } from '../../../kernel/application/resource-slice/selection/query-procedure.ts';
import type { GenerateResourceCommandDependencies } from '../generate/resource/generate-resource-command.ts';
import type {
  ResourceSliceStager,
  ResourceSliceStageResult,
} from '../generate/resource/generate-resource.ts';

/** Dependencies shared by public command groups. */
export interface PublicCommandDependencies {
  /** Physical containment guard for registry source and destination paths. */
  readonly uiRegistryPaths: UiRegistryPathPort;
  /** Isolated project staging for validated plugin updates. */
  readonly projectStage: ProjectStagePort;
  /** Filesystem adapter used by scaffold and config flows. */
  readonly fs: DenoFileSystem;
  /** Lazily load the public Fresh UI token builder for token commands. */
  readonly tokenEngine: TokenEnginePort;
  /** Process adapter used by init and deployment flows. */
  readonly process: DenoProcess;
  /** Template renderer used by scaffold flows. */
  readonly templateAdapter: StringTemplateAdapter;
  /** Scaffold writer used by scaffold flows. */
  readonly scaffolder: Scaffolder;
  /** Plugin kind registry. */
  readonly pluginRegistry: PluginKindRegistry;
  /** Database engine registry. */
  readonly dbRegistry: DbEngineRegistry;
  /** Load project config under the project's own Deno config. */
  readonly loadConfig: ReturnType<typeof createProjectConfigLoader>;
  /** Versioned runtime override store. */
  readonly runtimeConfigStore: RuntimeConfigStorePort;
  /** Resolve a project root from an optional flag. */
  readonly resolveProjectRoot: (
    projectRoot?: string,
  ) => Promise<string | undefined>;
  /** Resolve a UI command to one Fresh application root. */
  readonly resolveUiAppRoot: UiAppRootResolver;
  /** Dependencies for public init. */
  readonly initCommandDependencies: InitCommandDependencies;
  /** Dependencies for Fresh UI registry installation commands. */
  readonly uiInstallDependencies: UiRegistryDependencies;
  /** Canonical source formatting shared by page-removal validation. */
  readonly uiPageFormatter: GeneratedSourceFormatterPort;
  /** Dependencies for DB lifecycle commands. */
  readonly dbOperationDependencies: {
    readonly cwd: () => string;
  };
  /** Dependencies for DB add. */
  readonly dbAddDependencies: {
    readonly fs: DenoFileSystem;
    readonly registry: DbEngineRegistry;
    readonly databaseScaffolder: DatabaseScaffolder;
    readonly workspaceMutator: DatabaseWorkspaceMutator;
  };
  /** Dependencies for service add and alias commands. */
  readonly serviceAddDependencies: {
    readonly fs: DenoFileSystem;
    readonly scaffolder: Scaffolder;
    readonly templateAdapter: StringTemplateAdapter;
    readonly portAllocator: PortAllocator;
    readonly serviceResolver: ServiceWorkspaceResolver;
    readonly contractScaffolder: ReturnType<typeof createContractScaffolder>;
    readonly serviceScaffolder: ServiceScaffolder;
    readonly clientScaffolder: ServiceClientScaffolder;
    readonly formatter: GeneratedSourceFormatterPort;
  };
  /** Dependencies for plugin install. */
  readonly pluginInstallDependencies: {
    readonly generateRegistries?: GeneratePluginRegistriesCommandDependencies['generate'];
    readonly generateFrontendRegistries?: GenerateContributionRegistries;
    readonly formatter: GeneratedSourceFormatterPort;
    readonly fs: DenoFileSystem;
    readonly scaffolder: Scaffolder;
    readonly templateAdapter: StringTemplateAdapter;
    readonly registry: PluginKindRegistry;
    readonly pluginScaffolder: PluginScaffolder;
    readonly registryScaffolder: PluginRegistryScaffolder;
    readonly workspaceMutator: PluginWorkspaceMutator;
    readonly pluginValidator?: JsrPluginValidatorPort;
    readonly prompt: CliffyPrompt;
    readonly processRunner?: ProcessPort;
    readonly packageFileFetcher?: JsrPackageFileFetcher;
  };
  /** Dependencies for host-side plugin loading. */
  readonly pluginHostDependencies: {
    readonly resolveProjectRoot: (
      projectRoot?: string,
    ) => Promise<string | undefined>;
    readonly generate: GeneratePluginRegistriesCommandDependencies['generate'];
  };
  /** Dependencies for plugin CLI dispatch. */
  readonly pluginDispatchDependencies: {
    readonly dispatchPort: PluginDispatchPort;
  };
  /** Dependencies for host-side plugin removal. */
  readonly pluginRemoveDependencies: RemovePluginDependencies;
  /** Dependencies for app-owned plugin starter resource commands. */
  readonly pluginResourceDependencies: PluginResourceCommandDependencies;
  /** Dependencies for host-side plugin diagnostics. */
  readonly pluginDoctorDependencies:
    & Pick<
      DoctorPluginCommandDependencies,
      'doctor'
    >
    & {
      /** Inspect declared runtime health without static plugin validation. */
      readonly runtimeDoctor?: DoctorPluginCommandDependencies['doctor'];
    };
  /** HTTP adapter used by auth session projection and revocation commands. */
  readonly authSessionHttp: AuthSessionHttpPort;
  /** Regenerate Aspire helpers after auth configuration changes. */
  readonly authRegenerateAspire: (projectRoot: string) => Promise<void>;
  /** Dependencies for plugin package scaffolding. */
  readonly pluginScaffoldDependencies: PluginScaffoldDependencies;
  /** Dependencies for greenfield dual-tier plugin generation. */
  readonly newPluginDependencies: NewPluginDependencies;
  /** Dependencies for runtime config schema generation. */
  readonly generateRuntimeSchemasCommandDependencies: GenerateRuntimeSchemasCommandDependencies;
  /** Dependencies for plugin registry generation. */
  readonly generatePluginRegistriesCommandDependencies: GeneratePluginRegistriesCommandDependencies;
  /** Dependencies for Fresh route manifest generation. */
  readonly generateRoutesCommandDependencies: GenerateRoutesCommandDependencies;
  /** Dependencies for canonical Fresh resource generation. */
  readonly generateResourceCommandDependencies: GenerateResourceCommandDependencies;
  /** Dependencies for deploy build. */
  readonly deployBuildDependencies: {
    readonly loadConfig: typeof loadDeployConfig;
    readonly buildWindowsDeployment?: typeof buildWindowsDeployment;
  };
  /** Optional Deno Deploy target factory override, used by parser-level tests. */
  readonly denoDeployTargetFactory?: (
    defaults: DenoDeployTargetDefaults,
  ) => DeployTargetPort;
  /** Resolve deployment manifests for install/uninstall. */
  readonly manifestPort: {
    readonly resolve: (
      options: { installDir?: string; deployDir?: string },
    ) => Promise<
      { manifest: ServiceManifest; manifestDir: string; installDir: string }
    >;
  };
  /** OS service adapter for deployment lifecycle commands (servy/systemd). */
  readonly osServices: OsServicePort;
  /**
   * Deploy target registry (named extension axis, A11). Ships the seed
   * `windows-service` target plus the Aspire-driven `compose`/`docker` cloud
   * adapters; resolved by the thin `deploy <target>` router (R-DEPLOY-2).
   */
  readonly deployTargets: DeployTargetRegistry;
}

/** Build the public command dependency graph for one CLI invocation. */
export function createPublicCommandDependencies(
  host: PublicCliHost,
): PublicCommandDependencies {
  const fs = new DenoFileSystem();
  const process = new DenoProcess();
  const appHostInspector = new AspireAppHostDoctorInspector(process);
  const generatedSourceFormatter = new DenoGeneratedSourceFormatter(process);
  const prompt = new CliffyPrompt();
  const templateAdapter = new StringTemplateAdapter(fs);
  const scaffolder = new Scaffolder(templateAdapter, fs);
  const pluginRegistry = new PluginKindRegistry();
  const dbRegistry = new DbEngineRegistry();
  const loadConfig = createProjectConfigLoader({ process });
  const runtimeConfigStore = DenoRuntimeConfigStore.fromEnvironment(host.cwd());
  const resolveProjectRoot = async (projectRoot?: string) =>
    projectRoot ? host.resolvePath(projectRoot) : await findDeployProjectRoot(host.cwd()) ??
      undefined;
  const resolveUiAppRoot: UiAppRootResolver = (input) =>
    resolveUiAppRootFromWorkspace(input, {
      fs,
      cwd: host.cwd,
      resolvePath: (path) => host.resolvePath(path),
      resolveWorkspaceRoot: findDeployProjectRoot,
    });
  const registryDependencies = {
    fetchManifest: (url: string) => fetch(url, { headers: { Accept: 'application/json' } }),
    fs,
    process,
  };
  const generatePluginRegistries = createInstalledRuntimeRegistryGenerator(registryDependencies);
  const generateFrontendRegistries = createContributionRegistryGenerator({ fs, process });
  const frontendHandshakeDependencies: FrontendHandshakeDependencies = {
    cache: new ContainedFrontendHandshakeCacheStore(),
    readInstalledManifests: (projectRoot) => readInstalledInstallerManifests(projectRoot, fs),
    resolveModule: resolveInstalledFrontendModule,
    probe: (projectRoot, target, resolution) =>
      probeFrontendModule(projectRoot, target, process, { resolution }),
  };
  const renderPluginRegistries = createInstalledRuntimeRegistryRenderer(registryDependencies);
  const serviceAddDependencies = {
    fs,
    scaffolder,
    templateAdapter,
    portAllocator: new PortAllocator(fs),
    serviceResolver: new ServiceWorkspaceResolver(fs),
    contractScaffolder: createContractScaffolder({
      scaffolder,
      templateAdapter,
      templateRegistry: new DefaultContractTemplateRegistry(),
      versionRegistry: new ContractVersionRegistry(
        fs,
        generatedSourceFormatter,
      ),
      workspaceResolver: new ContractWorkspaceResolver(fs),
      formatter: generatedSourceFormatter,
    }),
    serviceScaffolder: new ServiceScaffolder(
      scaffolder,
      fs,
      templateAdapter,
      generatedSourceFormatter,
    ),
    clientScaffolder: new ServiceClientScaffolder(
      scaffolder,
      fs,
      generatedSourceFormatter,
    ),
    formatter: generatedSourceFormatter,
  };
  const createInitContext = (initFs: FileSystemPort): InitPipelineContext => {
    const initTemplateAdapter = new StringTemplateAdapter(initFs);
    const initScaffolder = new Scaffolder(initTemplateAdapter, initFs);
    return {
      scaffolder: initScaffolder,
      fs: initFs,
      templateAdapter: initTemplateAdapter,
      formatter: generatedSourceFormatter,
      process,
      jsrResolver: new JsrImportResolver(),
      cwd: host.cwd,
      resolveModeFields: () => ({}),
      packagesAsWorkspaceMembers: () => false,
      scaffoldWorkspacePackages: () => Promise.resolve(emptyScaffoldResult()),
    };
  };
  const initContext = createInitContext(fs);
  const databaseWorkspaceMutator = new DatabaseWorkspaceMutator(
    fs,
    scaffolder,
    templateAdapter,
    generatedSourceFormatter,
  );

  const uiRegistryPaths = new DenoUiRegistryPaths();
  const tokenEngine = new FreshUiTokenEngine();
  const uiInstallDependencies = {
    fs,
    transport: new FetchUiRegistry(),
    paths: uiRegistryPaths,
    tokenEngine,
  };
  return {
    uiRegistryPaths,
    fs,
    process,
    templateAdapter,
    scaffolder,
    pluginRegistry,
    dbRegistry,
    loadConfig,
    runtimeConfigStore,
    tokenEngine,
    resolveProjectRoot,
    resolveUiAppRoot,
    initCommandDependencies: {
      preparePreset: (preset) => prepareInitPreset(preset, uiInstallDependencies),
      initAgent: (input) =>
        initAgent(input, {
          fs: new DenoAgentInitFileSystem(),
          aspireAgentInitializer: new DenoAspireAgentInitializer(),
          docsGenerator: new DenoAgentDocsGenerator(),
          environment: Deno.env.toObject(),
        }),
      defaultProjectName: () => host.cwd().split(/[/\\]/).pop() ?? 'my-app',
      prompt,
      initContext,
      createInitContext: ({ dryRun }) =>
        dryRun ? createInitContext(new DryRunFileSystemAdapter(fs)) : initContext,
    },
    uiPageFormatter: generatedSourceFormatter,
    uiInstallDependencies,
    dbOperationDependencies: {
      cwd: host.cwd,
    },
    dbAddDependencies: {
      fs,
      registry: dbRegistry,
      databaseScaffolder: new DatabaseScaffolder(
        scaffolder,
        fs,
        templateAdapter,
        dbRegistry,
      ),
      workspaceMutator: databaseWorkspaceMutator,
    },
    serviceAddDependencies,
    pluginInstallDependencies: {
      generateRegistries: generatePluginRegistries,
      generateFrontendRegistries,
      formatter: generatedSourceFormatter,
      fs,
      scaffolder,
      templateAdapter,
      registry: pluginRegistry,
      pluginScaffolder: new PluginScaffolder(scaffolder, fs, pluginRegistry),
      registryScaffolder: new PluginRegistryScaffolder(scaffolder),
      workspaceMutator: new PluginWorkspaceMutator(fs),
      pluginValidator: new FetchJsrPluginValidator(),
      prompt,
      processRunner: process,
    },
    pluginHostDependencies: {
      resolveProjectRoot,
      generate: generatePluginRegistries,
    },
    pluginDispatchDependencies: {
      dispatchPort: createPluginDispatchPort(process),
    },
    pluginRemoveDependencies: {
      formatter: generatedSourceFormatter,
      fs,
      scaffolder,
      templateAdapter,
      workspaceMutator: new PluginWorkspaceMutator(fs),
      dispatchPort: createPluginDispatchPort(process),
      processRunner: process,
      generateFrontendRegistries,
    },
    pluginResourceDependencies: {
      fs,
      resolveProjectRoot,
      probeResource: createPluginResourceProbe({ fs, process }),
    },
    pluginDoctorDependencies: {
      runtimeDoctor: async ({ projectRoot }) =>
        await inspectPluginRuntime(projectRoot, fs, appHostInspector),
      doctor: async (input) =>
        await doctorPlugin(input, {
          fs,
          loadConfig,
          process,
          loadJsrExportMap: fetchJsrExportMap,
          inspectAppHost: appHostInspector,
          inspectDockerTopology: new DockerCliTopologyInspector(process),
          inspectRuntimeRegistries: generatePluginRegistries,
          inspectFrontendHandshakes: (projectRoot) =>
            inspectFrontendHandshakes(projectRoot, frontendHandshakeDependencies),
        }),
    },
    authSessionHttp: new FetchAuthSessionHttp(),
    authRegenerateAspire: async (projectRoot) => {
      const result = await generateAspire({ projectRoot }, {
        regenerateHelpers: regenerateAspireHelpersWithDependencies,
        formatter: generatedSourceFormatter,
        fs,
        scaffolder,
        templateAdapter,
      });
      await formatGeneratedFiles(
        process,
        projectRoot,
        result.helperFiles,
        (path) => fs.exists(path),
      );
    },
    pluginScaffoldDependencies: {
      fs,
    },
    newPluginDependencies: {
      fs,
      formatter: generatedSourceFormatter,
    },
    generateRuntimeSchemasCommandDependencies: {
      resolveProjectRoot,
      generateConfigSchemaDependencies: { fs },
      createRequest: async (projectRoot) => {
        const config = await loadConfig({ cwd: projectRoot });
        const registered = await loadRegisteredPlugins(projectRoot, config);
        return {
          plugins: Object.values(registered).map((plugin) => ({
            pluginName: plugin.name,
            schemas: plugin.runtimeConfig?.schemas ?? [],
          })),
          runtimeConfigPaths: config.runtimeConfig?.paths ?? {},
        };
      },
    },
    projectStage: new DenoProjectStage(),
    generatePluginRegistriesCommandDependencies: {
      resolveProjectRoot,
      walker: new FilesystemWalker(),
      extractor: createContributionExtractor(),
      emitter: new RegistryEmitter(),
      fs,
      generate: generatePluginRegistries,
      generateFrontendRegistries,
      prepareFrontendHandshakes: (projectRoot) =>
        prepareFrontendHandshakes(projectRoot, frontendHandshakeDependencies),
      check: (projectRoot) =>
        checkPluginRegistries(
          projectRoot,
          renderPluginRegistries,
          new DenoGeneratedSourceFormatter(process),
        ),
    },
    generateRoutesCommandDependencies: {
      resolveUiAppRoot,
      writeManifest: async (appRoot) => {
        const { writeFreshRouteManifestSync } = await import(
          '../../../kernel/adapters/scaffold/fresh-route-manifest.ts'
        );
        return writeFreshRouteManifestSync(appRoot).result;
      },
    },
    generateResourceCommandDependencies: {
      generateResourceDependencies: {
        fs,
        templateRenderer: createResourceSliceTemplateRenderer(
          templateAdapter,
          generatedSourceFormatter,
        ),
        templates: loadResourceSliceTemplateAssetsSync(),
        resolveAppRoot: resolveUiAppRoot,
        resolveClient: (appRoot, client) => selectResourceClient(appRoot, fs, client),
        resolveProcedure: (input) =>
          resolveQueryProcedure(input, { process, executable: Deno.execPath() }),
        stage: createResourceSliceStager(),
      },
    },
    deployBuildDependencies: {
      loadConfig: (options) => loadDeployConfig({ ...options, loadNetScriptConfig: loadConfig }),
    },
    manifestPort: {
      async resolve(options) {
        const resolved = await resolveManifest(options);
        return {
          ...resolved,
          manifest: resolved.manifest as unknown as ServiceManifest, // quality-allow: #1276 — service manifest loader resolves a runtime module whose structural service contract is wider than the public loader port
        };
      },
    },
    osServices: createOsServicePort(detectServiceOs(), { process }),
    deployTargets: new DeployTargetRegistry(),
  };
}

function createResourceSliceStager(): ResourceSliceStager {
  return async (
    { appRoot, leaves, route },
  ): Promise<ResourceSliceStageResult> => {
    const stagingRoot = await Deno.makeTempDir({
      prefix: 'netscript-resource-stage-',
    });
    try {
      await copy(join(appRoot, 'routes'), join(stagingRoot, 'routes'), {
        overwrite: false,
      });
      for (const leaf of leaves) {
        const target = join(stagingRoot, leaf.path);
        await Deno.mkdir(dirname(target), { recursive: true });
        await Deno.writeTextFile(target, leaf.content);
      }
      const { writeFreshRouteManifestSync } = await import(
        '../../../kernel/adapters/scaffold/fresh-route-manifest.ts'
      );
      const derived = writeFreshRouteManifestSync(stagingRoot);
      const matches = derived.discoveredRoutes.filter((candidate) =>
        candidate.routePattern === route
      );
      if (matches.length !== 1) {
        throw new Error(
          `Fresh staging resolved ${matches.length} routes for '${route}'; expected exactly one.`,
        );
      }
      const [routeRoot, ...routeRest] = matches[0].routeKeyPath;
      if (!routeRoot) {
        throw new Error(`Fresh staging returned an empty route key for '${route}'.`);
      }
      return {
        routeKeyPath: [routeRoot, ...routeRest],
        shared: [
          {
            path: '.generated/manifest.ts',
            content: derived.manifestSource,
            role: 'fresh-derived',
          },
          {
            path: '.generated/routes.ts',
            content: derived.routesSource,
            role: 'fresh-derived',
          },
        ],
      };
    } finally {
      await Deno.remove(stagingRoot, { recursive: true });
    }
  };
}
