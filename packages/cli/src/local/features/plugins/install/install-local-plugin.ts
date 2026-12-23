import { assertNativeDenoAppHost } from '../../../../kernel/adapters/aspire/apphost-package-dependencies.ts';
import { reconcileBrowserAuth } from '../../../../kernel/adapters/plugin/browser-auth-reconciler.ts';
import { join } from '@std/path';
import {
  copyPluginSchemasToRootDb,
  provisionDatabaseIfNeeded,
} from '../../../../kernel/adapters/plugin/db-integration.ts';
import type { PluginRegistryScaffolder } from '../../../../kernel/adapters/plugin/registry-scaffolder.ts';
import type { PluginScaffolder } from '../../../../kernel/adapters/plugin/scaffolder.ts';
import type { PluginWorkspaceMutator } from '../../../../kernel/adapters/plugin/workspace-mutator.ts';
import { regenerateAspireHelpersWithDependencies } from '../../../../kernel/adapters/service/workspace-mutator.ts';
import { formatGeneratedFiles } from '../../../../kernel/application/scaffold/support/format-generated-files.ts';
import { reconcilePluginReferences } from '../../../../kernel/adapters/plugin/plugin-reference-reconciler.ts';
import { installUiRegistryItems } from '../../../../kernel/application/ui/registry.ts';
import { SCAFFOLD_DIRS } from '../../../../kernel/constants/scaffold/scaffold-dirs.ts';
import { SCAFFOLD_FILES } from '../../../../kernel/constants/scaffold/scaffold-files.ts';
import type { GeneratedSourceFormatterPort } from '../../../../kernel/ports/generated-source-formatter-port.ts';
import type { FileSystemPort } from '../../../../kernel/ports/file-system-port.ts';
import type { ProcessPort } from '../../../../kernel/ports/process-port.ts';
import type { ScaffolderPort, TemplatePort } from '../../../../kernel/ports/template-port.ts';
import { PluginKindRegistry } from '../../../../kernel/application/registries/plugin-kind-registry.ts';
import type {
  InstallPluginResult,
  PluginInstallPlan,
  PluginRenderResult,
} from '../../../../public/domain/plugin-install-plan.ts';
import type { InstallPluginInput } from '../../../../public/features/plugins/install/install-plugin-input.ts';
import type { JsrPluginValidatorPort } from '../../../../public/features/plugins/install/jsr-plugin-validator-port.ts';
import type { JsrPackageFileFetcher } from '../../../../public/infra/jsr/verify-jsr-package-integrity.ts';
import {
  compileInstalledPluginRegistries,
  withPluginInstallRollback,
} from '../../../../public/features/plugins/host/plugin-install-transaction.ts';
import {
  collectInstalledDatabaseSpaces,
  createDryRunInstallResult,
  createPluginOwnedPluginResult,
  persistPluginMetadata,
  resolvePluginConfigDirectory,
  resolvePluginDescriptorBeforePlanning,
  runPluginOwnedScaffold,
} from '../../../../public/features/plugins/install/install-plugin.ts';
import {
  requiresPackageSchemaFragments,
  resolvePluginSchemaFragments,
} from '../../../../public/features/plugins/install/plugin-schema-fragments.ts';
import { planPluginInstall } from '../../../../public/features/plugins/install/plan-plugin-install.ts';
import { resolvePluginPackageSpec } from '../../../../public/features/plugins/install/plugin-package-resolver.ts';
import { renderPluginSupport } from '../../../../public/features/plugins/install/render-plugin.ts';
import {
  ensureLocalPluginImports,
  ensurePluginServiceContext,
  mergeUniqueReferences,
  toWorkspaceRelativePath,
} from './install-local-plugin-helpers.ts';
import { resolveOfficialPluginSourceRoot } from './install-local-plugin-helpers.ts';

export { resolveOfficialPluginSourceRoot } from './install-local-plugin-helpers.ts';

interface LocalPluginRenderResult extends PluginRenderResult {
  readonly workspaceMembers: readonly string[];
  readonly pluginReferences: readonly string[];
  readonly serviceReferences: readonly string[];
}

const ROOT_LOCAL_BASE = '.';
const PLUGIN_LOCAL_BASE = '../..';

/** Dependencies used by the local contributor plugin-install flow. */
export interface InstallLocalPluginDependencies {
  /** Manifest-driven registry producer shared with the public install flow. */
  readonly generateRegistries?:
    import('../../../../public/features/generate/plugins/generate-installed-plugin-registries.ts').GenerateInstalledPluginRegistries;
  /** Transactional frontend and DevTools contribution registry emitter (L12). */
  readonly generateFrontendRegistries?:
    import('../../../../public/features/generate/replace-set/emit-all-registries.ts').GenerateContributionRegistries;
  /** Filesystem used for validation and workspace mutation. */
  readonly fs: FileSystemPort;
  /** Scaffold writer used by starter and DB flows. */
  readonly scaffolder: ScaffolderPort;
  /** Template renderer used by starter and DB flows. */
  readonly templateAdapter: TemplatePort;
  /** Injected canonical formatter for shared Aspire outputs. */
  readonly formatter: GeneratedSourceFormatterPort;
  /** Plugin kind registry. */
  readonly registry?: PluginKindRegistry;
  /** Starter plugin scaffolder. */
  readonly pluginScaffolder: PluginScaffolder;
  /** Empty plugin registry scaffolder. */
  readonly registryScaffolder: PluginRegistryScaffolder;
  /** Workspace config mutator for root project updates. */
  readonly workspaceMutator: PluginWorkspaceMutator;
  /** Static JSR validator used when local mode is explicitly pointed at JSR. */
  readonly pluginValidator?: JsrPluginValidatorPort;
  /** Process runner reserved for plugin-owned scaffold execution. */
  readonly processRunner?: ProcessPort;
  /** Environment accessor supplied by the command edge. */
  readonly readEnvironment?: (key: string) => string | undefined;
  /** JSR file fetcher used for plugin-owned scaffold integrity checks. */
  readonly packageFileFetcher?: JsrPackageFileFetcher;
  /** Discover a first-party plugin source checkout. */
  readonly findSourceRoot?: (startDir?: string) => Promise<string | null>;
  /** Starting directory used to discover the contributor source checkout. */
  readonly sourceRootStartDir?: string;
  /** Helper regeneration override for tests. */
  readonly regenerateHelpers?: (
    projectRoot: string,
    fs: FileSystemPort,
    scaffolder: ScaffolderPort,
    templateAdapter: TemplatePort,
    options: { readonly formatter: GeneratedSourceFormatterPort },
  ) => Promise<readonly string[]>;
}

/** Install a plugin workspace into a local contributor project using local imports. */
export async function installLocalPlugin(
  request: InstallPluginInput,
  dependencies: InstallLocalPluginDependencies,
): Promise<InstallPluginResult> {
  await assertNativeDenoAppHost(dependencies.fs, request.projectRoot);
  const registry = dependencies.registry ?? new PluginKindRegistry();
  const descriptorRequest = await withDefaultLocalPath(request, dependencies);
  const resolvedPlugin = await resolvePluginDescriptorBeforePlanning(
    descriptorRequest,
    registry,
    dependencies.pluginValidator,
    dependencies.fs,
    dependencies.readEnvironment,
  );
  const planningRequest = resolvedPlugin?.planningKind === undefined
    ? descriptorRequest
    : { ...descriptorRequest, kind: resolvedPlugin.planningKind };
  const plan = await planPluginInstall(planningRequest, {
    fs: dependencies.fs,
    appConsumers: resolvedPlugin?.descriptor.manifest.linking?.consumers.apps,
    serviceConsumers: resolvedPlugin?.descriptor.manifest.linking?.consumers.services,
    registry,
  });
  return await withPluginInstallRollback(
    plan.projectRoot,
    plan.pluginName,
    dependencies.fs,
    request.dryRun !== true,
    async () => {
      const pluginOwned = resolvedPlugin === undefined || dependencies.processRunner === undefined
        ? undefined
        : await runPluginOwnedScaffold(plan, resolvedPlugin, descriptorRequest, dependencies);
      if (request.dryRun === true && pluginOwned !== undefined && resolvedPlugin !== undefined) {
        return createDryRunInstallResult(plan, resolvedPlugin.descriptor, pluginOwned);
      }
      const pluginConfigDirectory = pluginOwned === undefined
        ? undefined
        : await resolvePluginConfigDirectory(plan, dependencies.fs);
      if (
        pluginOwned?.uiRegistryItems && pluginOwned.uiRegistryItems.length > 0 &&
        pluginConfigDirectory !== undefined
      ) {
        await installUiRegistryItems({
          projectRoot: pluginConfigDirectory,
          names: pluginOwned.uiRegistryItems,
          overwrite: plan.overwrite,
        }, { fs: dependencies.fs });
      }
      const rendered = pluginOwned === undefined || resolvedPlugin === undefined
        ? await renderLocalPlugin(plan, dependencies)
        : {
          ...await renderPluginSupport(plan, dependencies, {
            importMode: 'local',
            localBase: ROOT_LOCAL_BASE,
          }),
          plugin: await createPluginOwnedPluginResult(
            plan,
            resolvedPlugin.descriptor,
            pluginOwned,
            dependencies.fs,
          ),
          workspaceMembers: [],
          pluginReferences: mergeUniqueReferences(
            plan.pluginReferences,
            resolvedPlugin.descriptor.manifest.officialSource?.pluginReferences ?? [],
          ),
          serviceReferences: plan.serviceReferences,
        };

      const contributesSchemas = resolvedPlugin === undefined ||
        resolvedPlugin.descriptor.manifest.capabilities.hasDatabaseMigrations === true;
      const packageFragments = resolvedPlugin && plan.dbDetection.requiresDb &&
          plan.dbDetection.targetEngine && contributesSchemas
        ? await resolvePluginSchemaFragments(
          resolvedPlugin,
          plan.dbDetection.targetEngine,
          dependencies.fs,
          dependencies.packageFileFetcher,
        )
        : [];
      const schemaCopies = !contributesSchemas ? [] : await copyPluginSchemasToRootDb(
        plan.projectRoot,
        plan.pluginName,
        plan.dbDetection,
        { fs: dependencies.fs, scaffolder: dependencies.scaffolder },
        {
          overwrite: plan.overwrite,
          packageFragments,
          schemaDeclared: resolvedPlugin !== undefined &&
            requiresPackageSchemaFragments(resolvedPlugin),
        },
      );
      const installedDatabaseSpaces = collectInstalledDatabaseSpaces(schemaCopies);
      await dependencies.workspaceMutator.ensureRootImportsForPluginKind(
        plan.projectRoot,
        plan.kind,
      );
      const localServiceEntrypoint =
        resolvedPlugin?.source.kind === 'local-path' && request.dryRun !== true
          ? await ensureLocalPluginImports(
            plan.projectRoot,
            resolvedPlugin.source.path,
            resolvedPlugin.descriptor.manifest.name,
            dependencies.fs,
          )
          : undefined;
      const runtimeProvider = localServiceEntrypoint
        ? { ...plan.provider, defaultServiceEntrypoint: localServiceEntrypoint }
        : plan.provider;
      await dependencies.workspaceMutator.updateAppsettings(
        plan.projectRoot,
        rendered.plugin,
        runtimeProvider,
        {
          serviceReferences: mergeUniqueReferences(
            plan.serviceReferences,
            rendered.serviceReferences,
          ),
          pluginReferences: mergeUniqueReferences(plan.pluginReferences, rendered.pluginReferences),
          requiresDb: plan.dbDetection.requiresDb,
          environment: resolvedPlugin?.configuration,
          sagaStoreBackend: plan.sagaStoreBackend,
        },
      );
      await dependencies.workspaceMutator.ensureNetScriptConfigPlugin(
        plan.projectRoot,
        plan.pluginName,
        pluginOwned === undefined ? rendered.plugin.pluginDir : pluginConfigDirectory,
        pluginOwned === undefined ? 'mod.ts' : 'plugin.ts',
      );
      const provisionedCache = plan.provider.defaultRequiresKv
        ? await dependencies.workspaceMutator.ensureSharedCache(plan.projectRoot)
        : false;

      const pluginWorkspaceMembers = pluginConfigDirectory !== undefined &&
          await dependencies.fs.exists(join(pluginConfigDirectory, SCAFFOLD_FILES.DENO_JSON))
        ? mergeUniqueReferences(rendered.workspaceMembers, [
          toWorkspaceRelativePath(plan.projectRoot, pluginConfigDirectory),
        ])
        : rendered.workspaceMembers;
      await dependencies.workspaceMutator.ensureWorkspaceMember(
        plan.projectRoot,
        pluginWorkspaceMembers,
      );

      if (pluginOwned !== undefined && resolvedPlugin !== undefined) {
        await persistPluginMetadata(plan, resolvedPlugin, pluginOwned, dependencies.fs, {
          plugin: rendered.plugin,
          databaseSpaces: installedDatabaseSpaces,
        });
      }
      const contributionWarnings = request.dryRun !== true
        ? await compileInstalledPluginRegistries(plan.projectRoot, resolvedPlugin, dependencies)
        : [];
      await reconcilePluginReferences(plan.projectRoot, dependencies.fs, {
        [rendered.plugin.serviceConfigKey ?? rendered.plugin.configKey]:
          plan.previousServiceConsumers ?? [],
      });
      const { written: browserAuthFiles, report: browserAuthReport } = await reconcileBrowserAuth(
        plan.projectRoot,
        dependencies.fs,
        dependencies.formatter,
      );
      const regenerateHelpers = dependencies.regenerateHelpers ??
        regenerateAspireHelpersWithDependencies;
      const aspireFiles = await regenerateHelpers(
        plan.projectRoot,
        dependencies.fs,
        dependencies.scaffolder,
        dependencies.templateAdapter,
        { formatter: dependencies.formatter },
      );
      const helperFiles = [...browserAuthFiles, ...aspireFiles];
      if (dependencies.processRunner) {
        await formatGeneratedFiles(dependencies.processRunner, plan.projectRoot, [
          join(plan.projectRoot, 'netscript.config.ts'),
        ], (path) => dependencies.fs.exists(path));
      }
      return {
        ...rendered,
        ...(pluginOwned ? { pluginOwnedScaffold: pluginOwned } : {}),
        provisionedCache,
        schemaCopies,
        helperFiles,
        browserAuthReport,
        ...(contributionWarnings.length > 0 ? { contributionWarnings } : {}),
      };
    },
  );
}

async function withDefaultLocalPath(
  request: InstallPluginInput,
  dependencies: InstallLocalPluginDependencies,
): Promise<InstallPluginInput> {
  if (request.localPath !== undefined || request.jsrUrl !== undefined) {
    return request;
  }

  const sourceRoot = await resolveOfficialPluginSourceRoot(request.projectRoot, dependencies);
  if (sourceRoot === null) {
    return request;
  }

  return {
    ...request,
    localPath: resolveDefaultLocalPluginPath(sourceRoot, request.kind),
  };
}

function resolveDefaultLocalPluginPath(sourceRoot: string, kind: string): string {
  try {
    const resolved = resolvePluginPackageSpec(kind);
    if (resolved.scope === 'netscript' && resolved.packageName.startsWith('plugin-')) {
      return join(sourceRoot, SCAFFOLD_DIRS.PLUGINS, resolved.packageName.slice('plugin-'.length));
    }
  } catch {
    // Non-package local kinds fall back to the raw plugin directory name.
  }
  return join(sourceRoot, SCAFFOLD_DIRS.PLUGINS, kind);
}

async function renderLocalPlugin(
  plan: PluginInstallPlan,
  dependencies: InstallLocalPluginDependencies,
): Promise<LocalPluginRenderResult> {
  const provisionedDatabase = await provisionDatabaseIfNeeded(
    plan.projectRoot,
    plan.dbDetection,
    {
      projectName: plan.projectName,
      importMode: 'local',
      localBase: ROOT_LOCAL_BASE,
      overwrite: plan.overwrite,
    },
    {
      fs: dependencies.fs,
      scaffolder: dependencies.scaffolder,
      templateAdapter: dependencies.templateAdapter,
      formatter: dependencies.formatter,
    },
  );
  const wroteServiceContext = await ensurePluginServiceContext(
    plan.projectRoot,
    dependencies.scaffolder,
    plan.overwrite,
  );
  const registryFilesCreated = await ensurePluginRegistry(plan, dependencies);

  const plugin = await dependencies.pluginScaffolder.scaffold({
    projectName: plan.projectName,
    targetPath: plan.projectRoot,
    kind: plan.kind,
    pluginName: plan.pluginName,
    importMode: 'local',
    localBase: PLUGIN_LOCAL_BASE,
    port: plan.port,
    serviceReferences: plan.serviceReferences,
    pluginReferences: plan.pluginReferences,
    requiresDb: plan.dbDetection.requiresDb,
    dbEngine: plan.dbDetection.targetEngine ?? undefined,
    includeSamples: plan.includeSamples,
    force: plan.overwrite,
  });

  return {
    plugin,
    registryFilesCreated,
    wroteServiceContext,
    provisionedDatabase,
    workspaceMembers: [],
    pluginReferences: [],
    serviceReferences: [],
  };
}

async function ensurePluginRegistry(
  plan: PluginInstallPlan,
  dependencies: InstallLocalPluginDependencies,
): Promise<number> {
  if (!await needsRegistryBootstrap(plan.projectRoot, dependencies.fs)) {
    return 0;
  }

  const registryResult = await dependencies.registryScaffolder.scaffold({
    projectName: plan.projectName,
    targetPath: plan.projectRoot,
    importMode: 'local',
    localBase: ROOT_LOCAL_BASE,
    force: false,
  });
  return registryResult.filesCreated.length;
}

async function needsRegistryBootstrap(
  projectRoot: string,
  fs: FileSystemPort,
): Promise<boolean> {
  const pluginsRoot = join(projectRoot, SCAFFOLD_DIRS.PLUGINS);
  const requiredFiles = [
    join(pluginsRoot, SCAFFOLD_FILES.DENO_JSON),
    join(pluginsRoot, SCAFFOLD_FILES.MOD),
  ];

  if (!await fs.exists(pluginsRoot)) {
    return true;
  }

  for (const path of requiredFiles) {
    if (!await fs.exists(path)) {
      return true;
    }
  }

  return false;
}
