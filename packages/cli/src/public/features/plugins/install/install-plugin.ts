import { assertNativeDenoAppHost } from '../../../../kernel/adapters/aspire/apphost-package-dependencies.ts';
import type { GenerateInstalledPluginRegistries } from '../../generate/plugins/generate-installed-plugin-registries.ts';
import type { GenerateContributionRegistries } from '../../generate/replace-set/emit-all-registries.ts';
import {
  compileInstalledPluginRegistries,
  withPluginInstallRollback,
} from '../host/plugin-install-transaction.ts';
import { reconcileBrowserAuth } from '../../../../kernel/adapters/plugin/browser-auth-reconciler.ts';
import {
  parsePluginManifest,
  type ScaffoldResult as PluginOwnedScaffoldResult,
} from '@netscript/plugin/protocol';
import { join, resolve } from '@std/path';
import { toFileUrl } from '@std/path/to-file-url';
import { copyPluginSchemasToRootDb } from '../../../../kernel/adapters/plugin/db-integration.ts';
import { PluginKindRegistry } from '../../../../kernel/application/registries/plugin-kind-registry.ts';
import type { PluginWorkspaceMutator } from '../../../../kernel/adapters/plugin/workspace-mutator.ts';
import { regenerateAspireHelpersWithDependencies } from '../../../../kernel/adapters/service/workspace-mutator.ts';
import { formatGeneratedFiles } from '../../../../kernel/application/scaffold/support/format-generated-files.ts';
import {
  missingPluginDependencies,
  reconcilePluginReferences,
} from '../../../../kernel/adapters/plugin/plugin-reference-reconciler.ts';
import { SCAFFOLD_DIRS } from '../../../../kernel/constants/scaffold/scaffold-dirs.ts';
import { SCAFFOLD_FILES } from '../../../../kernel/constants/scaffold/scaffold-files.ts';
import type {
  PluginInfrastructureDependency,
  PluginKindProvider,
  PluginPortRangeKey,
  ScaffoldedPluginType,
} from '../../../../kernel/domain/plugin-kind.ts';
import type { PluginScaffoldResult } from '../../../../kernel/domain/plugin-kind.ts';
import type { GeneratedSourceFormatterPort } from '../../../../kernel/ports/generated-source-formatter-port.ts';
import type { FileSystemPort } from '../../../../kernel/ports/file-system-port.ts';
import type { PromptPort } from '../../../../kernel/ports/prompt-port.ts';
import type { ProcessPort } from '../../../../kernel/ports/process-port.ts';
import type { ScaffolderPort, TemplatePort } from '../../../../kernel/ports/template-port.ts';
import type {
  InstallPluginResult,
  PluginInstallPlan,
} from '../../../domain/plugin-install-plan.ts';
import { ScaffoldValidationError } from '../../../../kernel/domain/errors.ts';
import {
  mergeUniqueReferences,
  toWorkspaceRelativePath,
} from '../../../../local/features/plugins/install/install-local-plugin-helpers.ts';
import type { InstallPluginInput } from './install-plugin-input.ts';
import type {
  JsrPluginValidatorPort,
  ValidatedPluginDescriptor,
} from './jsr-plugin-validator-port.ts';
import { planPluginInstall } from './plan-plugin-install.ts';
import { allocateScaffoldDefaultPort } from '../../../../kernel/domain/scaffold/default-port-allocation.ts';
import { type RenderPluginDependencies, renderPluginSupport } from './render-plugin.ts';
import {
  BARE_PLUGIN_PACKAGE_ALIASES,
  resolvePluginPackageSpec,
} from './plugin-package-resolver.ts';
import { confirmPluginInstall } from './confirm-plugin-install.ts';
import { buildPluginScaffoldPermissionFlags } from '../../../infra/permissions/plugin-scaffold-permissions.ts';
import {
  dispatchPluginScaffold,
  type PluginScaffoldDispatchSource,
} from '../dispatch/dispatch-plugin-verb.ts';
import {
  type JsrPackageFileFetcher,
  jsrPackageSchemaSearchPath,
} from '../../../infra/jsr/verify-jsr-package-integrity.ts';
import { selectPluginDatabaseRequirement } from './plugin-database-requirement.ts';
import {
  requiresPackageSchemaFragments,
  resolvePluginSchemaFragments,
} from './plugin-schema-fragments.ts';
import { installUiRegistryItems } from '../../../../kernel/application/ui/registry.ts';
import {
  installedJsrSpecifier,
  type PluginInstallationRecord,
} from '../../../../kernel/application/plugin/plugin-installation-record.ts';

export interface PluginOwnedScaffoldDependencies {
  /** Process runner used for plugin-owned scaffold and post-script dispatch. */
  readonly processRunner?: ProcessPort;

  /** Environment accessor supplied by the command edge. */
  readonly readEnvironment?: (key: string) => string | undefined;

  /** JSR package file fetcher used for integrity verification. */
  readonly packageFileFetcher?: JsrPackageFileFetcher;
}

export interface ResolvedPluginBeforePlanning {
  readonly descriptor: ValidatedPluginDescriptor;
  readonly planningKind?: string;
  readonly source: PluginScaffoldDispatchSource;
  readonly configuration?: Readonly<Record<string, string>>;
}

/** Dependencies used by the public install-plugin flow. */
export interface InstallPluginDependencies
  extends RenderPluginDependencies, PluginOwnedScaffoldDependencies {
  /** Installed manifest-driven registry producer; tests may inject a recording producer. */
  readonly generateRegistries?: GenerateInstalledPluginRegistries;

  /** Transactional frontend and DevTools contribution registry emitter (L12). */
  readonly generateFrontendRegistries?: GenerateContributionRegistries;

  /** Plugin kind registry. */
  readonly registry?: PluginKindRegistry;

  /** Static JSR validator used to resolve package specs before planning. */
  readonly pluginValidator?: JsrPluginValidatorPort;

  /** Prompt adapter used for third-party package confirmation. */
  readonly prompt?: PromptPort;

  /** Workspace config mutator for root project updates. */
  readonly workspaceMutator: PluginWorkspaceMutator;

  /** Filesystem used by AppHost helper regeneration. */
  readonly fs: FileSystemPort;

  /** Scaffold writer used by AppHost helper regeneration. */
  readonly scaffolder: ScaffolderPort;

  /** Template renderer used by AppHost helper regeneration. */
  readonly templateAdapter: TemplatePort;
  /** Injected canonical formatter for shared Aspire outputs. */
  readonly formatter: GeneratedSourceFormatterPort;

  /** Helper regeneration override for tests. */
  readonly regenerateHelpers?: (
    projectRoot: string,
    fs: FileSystemPort,
    scaffolder: ScaffolderPort,
    templateAdapter: TemplatePort,
    options: { readonly formatter: GeneratedSourceFormatterPort },
  ) => Promise<readonly string[]>;
}

/** Install a starter plugin workspace into an existing NetScript project. */
export async function installPlugin(
  request: InstallPluginInput,
  dependencies: InstallPluginDependencies,
): Promise<InstallPluginResult> {
  await assertNativeDenoAppHost(dependencies.fs, request.projectRoot);
  const rootDenoJsonBefore = await readOptionalRootDenoJson(request.projectRoot, dependencies.fs);
  const managedFilesBefore = await readManagedInstallFiles(request.projectRoot, dependencies.fs);
  const registry = dependencies.registry ?? new PluginKindRegistry();
  const resolvedPlugin = await resolvePluginDescriptorBeforePlanning(
    request,
    registry,
    dependencies.pluginValidator,
    dependencies.fs,
    dependencies.readEnvironment,
  );
  if (resolvedPlugin !== undefined) {
    await confirmPluginInstall({
      descriptor: resolvedPlugin.descriptor,
      prompt: dependencies.prompt,
      skipConfirmation: request.skipConfirmation,
      ci: request.ci,
    });
  }
  const capabilityRequest = resolvedPlugin === undefined ? request : {
    ...request,
    mcp: request.mcp === true &&
      resolvedPlugin.descriptor.manifest.capabilities.supportsMcpScaffold === true,
  };
  const planningRequest = resolvedPlugin?.planningKind === undefined
    ? capabilityRequest
    : { ...capabilityRequest, kind: resolvedPlugin.planningKind };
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
        : await runPluginOwnedScaffold(plan, resolvedPlugin, request, dependencies);
      if (request.dryRun === true && pluginOwned !== undefined && resolvedPlugin !== undefined) {
        return createDryRunInstallResult(plan, resolvedPlugin.descriptor, pluginOwned);
      }
      if (pluginOwned === undefined || resolvedPlugin === undefined) {
        throw new ScaffoldValidationError(
          'Plugin installation requires a resolvable plugin package and a process runner to ' +
            'dispatch the plugin-owned scaffolder. Provide --jsr-url or --local-path for a plugin ' +
            'whose package exposes a scaffolder, and ensure a process runner is configured.',
          { package: request.jsrUrl ?? request.localPath ?? request.kind },
        );
      }
      const pluginConfigDirectory = await resolvePluginConfigDirectory(plan, dependencies.fs);
      if (pluginOwned.uiRegistryItems && pluginOwned.uiRegistryItems.length > 0) {
        await installUiRegistryItems({
          projectRoot: pluginConfigDirectory,
          names: pluginOwned.uiRegistryItems,
          overwrite: plan.overwrite,
        }, { fs: dependencies.fs });
      }
      const rendered = {
        ...await renderPluginSupport(plan, dependencies, { importMode: 'jsr' }),
        plugin: await createPluginOwnedPluginResult(
          plan,
          resolvedPlugin.descriptor,
          pluginOwned,
          dependencies.fs,
        ),
      };
      const appsettingsProvider = plan.provider;
      const pluginReferences = resolvedPlugin === undefined
        ? plan.pluginReferences
        : mergeUniqueReferences(
          plan.pluginReferences,
          resolvedPlugin.descriptor.manifest.officialSource?.pluginReferences ?? [],
        );

      const contributesSchemas =
        resolvedPlugin.descriptor.manifest.capabilities.hasDatabaseMigrations === true;
      const packageSchemaFragments = plan.dbDetection.requiresDb &&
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
          packageFragments: packageSchemaFragments,
          schemaDeclared: requiresPackageSchemaFragments(resolvedPlugin),
          packageSearchPath: resolvedPlugin.source.kind === 'jsr' && plan.dbDetection.targetEngine
            ? jsrPackageSchemaSearchPath(resolvedPlugin.descriptor, plan.dbDetection.targetEngine)
            : undefined,
        },
      );
      const installedDatabaseSpaces = collectInstalledDatabaseSpaces(schemaCopies);
      await dependencies.workspaceMutator.updateAppsettings(
        plan.projectRoot,
        rendered.plugin,
        appsettingsProvider,
        {
          serviceReferences: plan.serviceReferences,
          pluginReferences,
          requiresDb: plan.dbDetection.requiresDb,
          environment: resolvedPlugin.configuration,
          sagaStoreBackend: plan.sagaStoreBackend,
          packageSpecifier: resolvedPlugin.descriptor.package.packageSpecifier,
          packageVersion: resolvedPlugin.descriptor.version,
        },
      );
      await dependencies.workspaceMutator.ensureNetScriptConfigPlugin(
        plan.projectRoot,
        plan.pluginName,
        pluginConfigDirectory,
        'plugin.ts',
      );
      await dependencies.workspaceMutator.ensureRootImportsForPluginKind(
        plan.projectRoot,
        plan.kind,
        {
          packageSpecifier: resolvedPlugin.descriptor.package.packageSpecifier,
          version: resolvedPlugin.descriptor.version,
        },
      );
      const provisionedCache = plan.provider.defaultRequiresKv
        ? await dependencies.workspaceMutator.ensureSharedCache(plan.projectRoot)
        : false;

      const extraWorkspaceMembers = await dependencies.fs.exists(
          join(pluginConfigDirectory, SCAFFOLD_FILES.DENO_JSON),
        )
        ? [toWorkspaceRelativePath(plan.projectRoot, pluginConfigDirectory)]
        : [];
      await dependencies.workspaceMutator.ensureWorkspaceMember(
        plan.projectRoot,
        extraWorkspaceMembers,
      );

      await persistPluginMetadata(plan, resolvedPlugin, pluginOwned, dependencies.fs, {
        managedFilesBefore,
        rootDenoJsonBefore,
        plugin: rendered.plugin,
        databaseSpaces: installedDatabaseSpaces,
      });
      const contributionWarnings = await compileInstalledPluginRegistries(
        plan.projectRoot,
        resolvedPlugin,
        dependencies,
      );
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
        resolvedPlugin: resolvedPlugin?.descriptor,
        pluginOwnedScaffold: pluginOwned,
        provisionedCache,
        schemaCopies,
        helperFiles,
        browserAuthReport,
        ...(contributionWarnings.length > 0 ? { contributionWarnings } : {}),
      };
    },
  );
}

/**
 * Persist the static doctor descriptor after plugin-owned scaffold completes.
 *
 * @example
 * ```ts
 * await persistPluginMetadata(plan, resolvedPlugin, scaffold, fs);
 * ```
 */
export async function persistPluginMetadata(
  plan: PluginInstallPlan,
  resolvedPlugin: ResolvedPluginBeforePlanning,
  _scaffold: PluginOwnedScaffoldResult,
  fs: FileSystemPort,
  installState: {
    readonly managedFilesBefore?: Readonly<Record<string, string | null>>;
    readonly rootDenoJsonBefore?: string;
    readonly plugin?: PluginScaffoldResult;
    readonly databaseSpaces?: readonly { readonly engine: string; readonly spaceId: string }[];
  } = {},
): Promise<void> {
  const doctorEntrypoint = resolvedPlugin.descriptor.manifest.officialSource?.doctorEntrypoint ??
    (resolvedPlugin.source.kind === 'local-path'
      ? readDoctorEntrypoint(
        JSON.parse(await fs.readFile(join(resolvedPlugin.source.path, 'scaffold.plugin.json'))),
      )
      : undefined);
  const doctorSpecifier = doctorEntrypoint
    ? (resolvedPlugin.source.kind === 'local-path'
      ? toFileUrl(resolve(resolvedPlugin.source.path, doctorEntrypoint)).href
      : `${versionedJsrSpecifier(resolvedPlugin.descriptor)}/doctor`)
    : undefined;
  const officialSource = resolvedPlugin.descriptor.manifest.officialSource;
  const metadata = {
    ...resolvedPlugin.descriptor.manifest,
    ...(installState.plugin
      ? {
        linking: {
          canonicalName: resolvedPlugin.descriptor.manifest.linking?.canonicalName ??
            resolvedPlugin.descriptor.manifest.officialSource?.canonicalName ?? plan.pluginName,
          resourceConfigKey: installState.plugin.serviceConfigKey ?? installState.plugin.configKey,
          ...(plan.provider.category === 'background-processor'
            ? { backgroundConfigKey: installState.plugin.configKey }
            : {}),
          dependencies: resolvedPlugin.descriptor.manifest.linking?.dependencies ??
            officialSource?.dependencies ?? [],
          pluginReferences: mergeUniqueReferences(
            resolvedPlugin.descriptor.manifest.linking?.pluginReferences ??
              officialSource?.pluginReferences ?? [],
            plan.pluginReferences,
          ),
          consumers: {
            ...resolvedPlugin.descriptor.manifest.linking?.consumers,
            apps: plan.appReferences,
            services: plan.serviceConsumers,
          },
        },
      }
      : {}),
    netscriptInstall: {
      installation: await createInstallationRecord(plan, resolvedPlugin),
      managedFilesBefore: installState.managedFilesBefore,
      managedFilesAfter: await readManagedInstallFiles(plan.projectRoot, fs),
      rootDenoJsonBefore: installState.rootDenoJsonBefore,
      rootDenoJsonAfter: await readOptionalRootDenoJson(plan.projectRoot, fs),
      ...(installState.databaseSpaces && installState.databaseSpaces.length > 0
        ? {
          databaseSpaces: installState.databaseSpaces,
          spaceIds: [...new Set(installState.databaseSpaces.map((entry) => entry.spaceId))],
        }
        : {}),
    },
    ...(officialSource || doctorSpecifier
      ? {
        officialSource: {
          ...officialSource,
          pluginReferences: mergeUniqueReferences(
            officialSource?.pluginReferences ?? [],
            plan.pluginReferences,
          ),
          ...(doctorSpecifier ? { doctorEntrypoint: doctorSpecifier } : {}),
        },
      }
      : {}),
  };
  const pluginDir = await resolvePluginConfigDirectory(plan, fs);
  await fs.writeFile(
    join(pluginDir, 'scaffold.plugin.json'),
    `${JSON.stringify(metadata, null, 2)}\n`,
  );
}

/**
 * Host-owned installation record: the install `--name` as installation and mount id, and the exact
 * source the host installed (a version-bound JSR specifier or the real local package root).
 */
async function createInstallationRecord(
  plan: PluginInstallPlan,
  resolvedPlugin: ResolvedPluginBeforePlanning,
): Promise<PluginInstallationRecord> {
  const packageName = resolvedPlugin.descriptor.package.packageSpecifier;
  const version = resolvedPlugin.descriptor.version;
  return {
    installationId: plan.pluginName,
    mountId: plan.pluginName,
    packageName,
    version,
    source: resolvedPlugin.source.kind === 'jsr'
      ? installedJsrSpecifier(packageName, version)
      : await Deno.realPath(resolve(resolvedPlugin.source.path)),
  };
}

/** Extract unique installed Drizzle space references from schema copy results. */
export function collectInstalledDatabaseSpaces(
  schemaCopies: readonly { readonly spaceId?: string; readonly engine?: string }[],
): readonly { readonly engine: string; readonly spaceId: string }[] {
  const seen = new Set<string>();
  const spaces: { readonly engine: string; readonly spaceId: string }[] = [];
  for (const copy of schemaCopies) {
    if (!copy.spaceId || !copy.engine) continue;
    const key = `${copy.engine}:${copy.spaceId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    spaces.push({ engine: copy.engine, spaceId: copy.spaceId });
  }
  return spaces;
}

async function readOptionalRootDenoJson(
  projectRoot: string,
  fs: FileSystemPort,
): Promise<string | undefined> {
  const path = join(projectRoot, 'deno.json');
  return await fs.exists(path) ? await fs.readFile(path) : undefined;
}

const MANAGED_INSTALL_FILES = [
  'plugins/deno.json',
  'plugins/mod.ts',
  'services/_shared/plugin-service-context.ts',
] as const;

async function readManagedInstallFiles(
  projectRoot: string,
  fs: FileSystemPort,
): Promise<Readonly<Record<string, string | null>>> {
  const files: Record<string, string | null> = {};
  for (const relativePath of MANAGED_INSTALL_FILES) {
    const path = join(projectRoot, relativePath);
    files[relativePath] = await fs.exists(path) ? await fs.readFile(path) : null;
  }
  return files;
}

/** Resolve static metadata and specialize its declared database selector before planning. */
export async function resolvePluginDescriptorBeforePlanning(
  request: InstallPluginInput,
  registry: PluginKindRegistry,
  validator: JsrPluginValidatorPort | undefined,
  fs: FileSystemPort,
  readEnvironment?: (key: string) => string | undefined,
): Promise<ResolvedPluginBeforePlanning | undefined> {
  const resolved = await resolveUnconfiguredPluginDescriptor(request, registry, validator, fs);
  if (resolved === undefined) return undefined;
  const selected = await selectPluginDatabaseRequirement(
    resolved.descriptor.manifest,
    request.projectRoot,
    fs,
    readEnvironment,
  );
  if (
    request.noDb && selected.manifest.provider?.defaultRequiresDb &&
    selected.manifest.databaseRequirement !== undefined
  ) {
    throw new ScaffoldValidationError(
      'The selected plugin backend requires a database; remove --no-db.',
    );
  }
  const { linking, officialSource } = selected.manifest;
  const missing = await missingPluginDependencies(request.projectRoot, fs, {
    canonicalName: linking?.canonicalName ?? officialSource?.canonicalName ?? request.pluginName,
    dependencies: linking?.dependencies ?? officialSource?.dependencies ?? [],
  });
  if (missing.length) throw new ScaffoldValidationError(missing.join(' '));
  const provider = normalizeManifestProvider(selected.manifest.provider);
  if (provider !== undefined) registry.register(provider.kind, provider);
  return {
    ...resolved,
    configuration: selected.configuration,
    descriptor: { ...resolved.descriptor, manifest: selected.manifest },
  };
}

async function resolveUnconfiguredPluginDescriptor(
  request: InstallPluginInput,
  registry: PluginKindRegistry,
  validator: JsrPluginValidatorPort | undefined,
  fs: FileSystemPort,
): Promise<ResolvedPluginBeforePlanning | undefined> {
  if (request.localPath !== undefined) {
    return await resolveLocalPluginDescriptor(request.localPath, registry, fs);
  }

  const spec = request.jsrUrl ?? request.kind;
  const alias = BARE_PLUGIN_PACKAGE_ALIASES[spec.trim().toLowerCase()];
  const shouldResolvePackage = alias !== undefined || spec.trim().startsWith('@') ||
    spec.trim().startsWith('jsr:');
  if (!shouldResolvePackage) {
    return undefined;
  }
  if (validator === undefined) {
    return undefined;
  }

  const resolvedPackage = resolvePluginPackageSpec(spec);
  const validation = await validator.validate(resolvedPackage);
  if (!validation.ok) {
    throw new ScaffoldValidationError(validation.error.message, {
      code: validation.error.code,
      package: resolvedPackage.packageSpecifier,
    });
  }

  const provider = normalizeManifestProvider(validation.descriptor.manifest.provider);
  if (provider !== undefined) {
    registry.register(provider.kind, provider);
  }
  return {
    descriptor: validation.descriptor,
    planningKind: provider?.kind,
    source: { kind: 'jsr', specifier: versionedJsrSpecifier(validation.descriptor) },
  };
}

function versionedJsrSpecifier(descriptor: ValidatedPluginDescriptor): string {
  return installedJsrSpecifier(descriptor.package.packageSpecifier, descriptor.version);
}

export async function resolveLocalPluginDescriptor(
  localPath: string,
  registry: PluginKindRegistry,
  fs: FileSystemPort,
): Promise<ResolvedPluginBeforePlanning> {
  const manifestJson = JSON.parse(await fs.readFile(join(localPath, 'scaffold.plugin.json')));
  const parsed = parsePluginManifest(manifestJson);
  if (!parsed.ok) {
    throw new ScaffoldValidationError(parsed.error.message, {
      code: 'invalid-manifest',
      package: localPath,
    });
  }
  const provider = normalizeManifestProvider(parsed.manifest.provider);
  if (provider !== undefined) {
    registry.register(provider.kind, provider);
  }
  const resolvedPackage = resolvePluginPackageSpec(parsed.manifest.name);
  const doctorEntrypoint = readDoctorEntrypoint(manifestJson);
  const manifest = doctorEntrypoint && parsed.manifest.officialSource
    ? {
      ...parsed.manifest,
      officialSource: {
        ...parsed.manifest.officialSource,
        doctorEntrypoint,
      },
    }
    : parsed.manifest;
  return {
    descriptor: {
      package: resolvedPackage,
      version: parsed.manifest.version,
      manifest,
      packageMetadata: { latest: parsed.manifest.version, isYanked: false },
      versionMetadata: {
        exports: { [parsed.manifest.scaffolder.export]: parsed.manifest.scaffolder.export },
        files: {},
      },
      details: { description: parsed.manifest.description },
    },
    planningKind: provider?.kind,
    source: { kind: 'local-path', path: localPath },
  };
}

function readDoctorEntrypoint(value: unknown): string | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const officialSource = Reflect.get(value, 'officialSource');
  if (!officialSource || typeof officialSource !== 'object') return undefined;
  const doctorEntrypoint = Reflect.get(officialSource, 'doctorEntrypoint');
  return typeof doctorEntrypoint === 'string' && doctorEntrypoint.length > 0
    ? doctorEntrypoint
    : undefined;
}

export async function runPluginOwnedScaffold(
  plan: PluginInstallPlan,
  resolvedPlugin: ResolvedPluginBeforePlanning,
  request: InstallPluginInput,
  dependencies: PluginOwnedScaffoldDependencies,
): Promise<PluginOwnedScaffoldResult> {
  const processRunner = dependencies.processRunner;
  if (processRunner === undefined) {
    throw new ScaffoldValidationError('Plugin-owned scaffolding requires a process runner.');
  }
  const permissionFlags = buildPluginScaffoldPermissionFlags({
    descriptor: resolvedPlugin.descriptor,
    projectRoot: plan.projectRoot,
    pluginName: plan.pluginName,
    allowFreshFirstPartyDependency: true,
  });
  return await dispatchPluginScaffold({
    descriptor: resolvedPlugin.descriptor,
    source: resolvedPlugin.source,
    projectRoot: plan.projectRoot,
    pluginName: plan.pluginName,
    dryRun: request.dryRun === true,
    includeSamples: plan.includeSamples,
    configuration: resolvedPlugin.configuration,
    scaffoldArgs: request.mcp === true ? ['--mcp'] : [],
    permissionFlags,
    processRunner,
    fileFetcher: dependencies.packageFileFetcher,
  });
}

export function createDryRunInstallResult(
  plan: PluginInstallPlan,
  descriptor: ValidatedPluginDescriptor,
  scaffold: PluginOwnedScaffoldResult,
): InstallPluginResult {
  const filesCreated = scaffold.createdFiles.map((path) => join(plan.projectRoot, path));
  const pluginDir = resolvePluginRuntimeDirectory(plan);
  return {
    resolvedPlugin: descriptor,
    pluginOwnedScaffold: scaffold,
    plugin: {
      scaffoldResult: {
        filesCreated,
        directoriesCreated: [],
        filesSkipped: scaffold.modifiedFiles.map((path) => join(plan.projectRoot, path)),
        totalOperations: scaffold.createdFiles.length + scaffold.modifiedFiles.length,
        durationMs: 0,
      },
      pluginDir,
      kind: plan.kind,
      port: plan.port ?? plan.provider.defaultConcurrency ?? 0,
      servicePort: plan.port ?? 0,
      configSection: plan.provider.category === 'plugin' ? 'Plugins' : 'BackgroundProcessors',
      configKey: plan.pluginName,
      serviceConfigKey: `${plan.pluginName}-api`,
      serviceWorkdir: toWorkspaceRelativePath(plan.projectRoot, pluginDir),
    },
    registryFilesCreated: 0,
    wroteServiceContext: false,
    provisionedDatabase: null,
    provisionedCache: false,
    schemaCopies: [],
    helperFiles: [],
  };
}

/** Convert a plugin-owned scaffold result into the host appsettings plugin shape. */
export async function createPluginOwnedPluginResult(
  plan: PluginInstallPlan,
  descriptor: ValidatedPluginDescriptor,
  scaffold: PluginOwnedScaffoldResult,
  fs: FileSystemPort,
): Promise<PluginScaffoldResult> {
  const officialSource = descriptor.manifest.officialSource;
  const linking = descriptor.manifest.linking;
  const pluginDir = resolvePluginRuntimeDirectory(plan);
  const serviceConfigKey = plan.provider.category === 'plugin'
    ? linking?.resourceConfigKey ?? plan.pluginName
    : linking?.resourceConfigKey ?? officialSource?.serviceConfigKey ?? `${plan.pluginName}-api`;
  const backgroundConfigKey = linking?.backgroundConfigKey ?? plan.pluginName;
  const usedPorts = new Set(plan.configuredListenerPorts ?? []);
  const servicePort = plan.port ?? allocateScaffoldDefaultPort(
    plan.projectName,
    `plugin:${serviceConfigKey}`,
    usedPorts,
  );
  usedPorts.add(servicePort);
  const backgroundPort = plan.port ?? allocateScaffoldDefaultPort(
    plan.projectName,
    `plugin:${backgroundConfigKey}:background`,
    usedPorts,
  );
  const serviceWorkdir = await pluginEntrypointExists(
      fs,
      plan.projectRoot,
      plan.pluginName,
      plan.provider.defaultServiceEntrypoint,
    )
    ? toWorkspaceRelativePath(plan.projectRoot, pluginDir)
    : undefined;
  const backgroundWorkdir = await pluginEntrypointExists(
      fs,
      plan.projectRoot,
      plan.pluginName,
      plan.provider.defaultEntrypoint,
    )
    ? toWorkspaceRelativePath(plan.projectRoot, pluginDir)
    : undefined;

  return {
    scaffoldResult: {
      filesCreated: scaffold.createdFiles.map((path) => join(plan.projectRoot, path)),
      directoriesCreated: [],
      filesSkipped: scaffold.modifiedFiles.map((path) => join(plan.projectRoot, path)),
      totalOperations: scaffold.createdFiles.length + scaffold.modifiedFiles.length,
      durationMs: 0,
    },
    pluginDir,
    kind: plan.kind,
    port: backgroundPort,
    servicePort,
    hostPort: plan.port,
    configSection: plan.provider.category === 'plugin' ? 'Plugins' : 'BackgroundProcessors',
    configKey: plan.provider.category === 'plugin' ? serviceConfigKey : backgroundConfigKey,
    serviceConfigKey,
    backgroundWorkdir,
    serviceWorkdir,
  };
}

async function pluginEntrypointExists(
  fs: FileSystemPort,
  projectRoot: string,
  pluginName: string,
  entrypoint: string | null | undefined,
): Promise<boolean> {
  if (!entrypoint) return false;
  const expected = join(
    projectRoot,
    SCAFFOLD_DIRS.PLUGINS,
    pluginName,
    normalizePath(entrypoint),
  );
  return await fs.exists(expected);
}

export async function resolvePluginConfigDirectory(
  plan: PluginInstallPlan,
  fs: FileSystemPort,
): Promise<string> {
  const generatedControlPlaneModule = join(plan.projectRoot, plan.pluginName, 'plugin.ts');
  const pluginDir = await fs.exists(generatedControlPlaneModule)
    ? plan.pluginName
    : join(SCAFFOLD_DIRS.PLUGINS, plan.pluginName);
  return join(plan.projectRoot, pluginDir);
}

function resolvePluginRuntimeDirectory(
  plan: PluginInstallPlan,
): string {
  const pluginDir = join(SCAFFOLD_DIRS.PLUGINS, plan.pluginName);
  return join(plan.projectRoot, pluginDir);
}

function normalizePath(path: string): string {
  return path.replace(/\\/g, '/');
}

function normalizeManifestProvider(provider: ValidatedPluginDescriptor['manifest']['provider']):
  | PluginKindProvider
  | undefined {
  if (provider === undefined) {
    return undefined;
  }
  const portRangeKey = parsePortRangeKey(provider.portRangeKey);
  const watchFlag = parseWatchFlag(provider.watchFlag);
  const pluginType = parseScaffoldedPluginType(provider.pluginType);
  const infrastructureRequires = parseInfrastructureDependencies(provider.infrastructureRequires);
  const infrastructureOptionalDeps = parseInfrastructureDependencies(
    provider.infrastructureOptionalDeps,
  );
  if (
    portRangeKey === undefined || watchFlag === undefined || pluginType === undefined ||
    infrastructureRequires === undefined || infrastructureOptionalDeps === undefined
  ) {
    return undefined;
  }

  return {
    kind: provider.kind,
    displayName: provider.displayName,
    category: provider.category,
    portRangeKey,
    defaultPermissions: provider.defaultPermissions,
    watchFlag,
    defaultEntrypoint: provider.defaultEntrypoint,
    defaultServiceEntrypoint: provider.defaultServiceEntrypoint ?? null,
    defaultRequiresDb: provider.defaultRequiresDb,
    defaultRequiresKv: provider.defaultRequiresKv,
    pluginType,
    supportsConcurrency: provider.supportsConcurrency,
    concurrencyEnvVar: provider.concurrencyEnvVar,
    defaultConcurrency: provider.defaultConcurrency,
    defaultTelemetry: provider.defaultTelemetry,
    infrastructureRequires,
    infrastructureOptionalDeps,
  };
}

function parsePortRangeKey(value: string): PluginPortRangeKey | undefined {
  if (value === 'PLUGIN_API' || value === 'INFRA_PLUGIN') {
    return value;
  }
  return undefined;
}

function parseWatchFlag(value: string | undefined): '--watch' | '--watch-hmr' | undefined {
  if (value === undefined || value === '--watch') {
    return '--watch';
  }
  if (value === '--watch-hmr') {
    return value;
  }
  return undefined;
}

function parseScaffoldedPluginType(value: string): ScaffoldedPluginType | undefined {
  if (value === 'background-processor' || value === 'utility') {
    return value;
  }
  return undefined;
}

function parseInfrastructureDependencies(
  values: readonly string[],
): readonly PluginInfrastructureDependency[] | undefined {
  const parsed: PluginInfrastructureDependency[] = [];
  for (const value of values) {
    if (value !== 'kv' && value !== 'db' && value !== 'cache') {
      return undefined;
    }
    parsed.push(value);
  }
  return parsed;
}

export { compileInstalledPluginRegistries };
