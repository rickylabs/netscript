/**
 * Host-side `plugin doctor` orchestrator composing report families.
 *
 * Delegates each report family (browser topology, AppHost/Docker topology, runtime registries,
 * frontend handshakes, frontend/DevTools contribution states over `extraChecks`, configured module
 * invariants, and per-plugin manifest/source/permissions/adapter checks) to focused sibling
 * modules under `./diagnostics/`, `./frontend-handshake/`, and `./contributions/`.
 *
 * @module
 */

import type { NetScriptConfig } from '@netscript/config';
import type { PluginCommandContext } from '@netscript/plugin/adapter';
import type {
  PluginHealthDeclaration,
  PluginHealthObservation,
  PluginHealthSummary,
} from '@netscript/plugin/health';

import type { RegisteredPluginConfig } from '../../../../kernel/domain/resolved-config.ts';
import type { DockerTopologyInspector } from '../../../../kernel/domain/docker-topology.ts';
import type { FileSystemPort } from '../../../../kernel/ports/file-system-port.ts';
import type { ProcessPort } from '../../../../kernel/ports/process-port.ts';
import {
  getPluginServiceLookupName,
  loadRegisteredPluginMetadata,
} from '../../../../kernel/adapters/config/plugin-registry.ts';
import type { FrontendHandshakeFinding } from '../../../../kernel/application/plugin/frontend-handshake-sync.ts';
import type { GenerateInstalledPluginRegistries } from '../../generate/plugins/generate-installed-plugin-registries.ts';
import type { JsrExportMapLoader } from './jsr-export-map-loader-port.ts';
import { diagnosePluginRuntime, readPluginRuntimeDeclarations } from './plugin-runtime-health.ts';
import { checkRuntimeRegistryDrift } from './runtime-registry-drift.ts';
import { frontendHandshakeCheck } from './frontend-handshake/frontend-handshake-drift.ts';
import {
  type ContributionDoctorCheckGroup,
  diagnoseContributionGroups,
} from './contributions/mod.ts';
import { checkBrowserTopology } from './diagnostics/browser-topology-check.ts';
import {
  diagnoseAppHost,
  diagnoseDockerTopology,
  inspectAppHost,
} from './diagnostics/apphost-docker-checks.ts';
import {
  checkConfiguredModule,
  checkServiceEntrypoints,
  CONFIGURED_MODULE_EXPORTS_MANIFEST_CHECK,
  CONFIGURED_MODULE_RESOLVES_CHECK,
  SERVICE_ENTRYPOINT_RESOLVES_CHECK,
  workspaceChecksReport,
} from './diagnostics/configured-plugin-checks.ts';
import { missingPluginDependencies } from '../../../../kernel/adapters/plugin/plugin-reference-reconciler.ts';
import { diagnosePlugin } from './diagnostics/plugin-manifest-checks.ts';
import {
  aggregateStatus,
  check,
  configErrorReports,
  isPluginDoctorReport,
  workspaceErrorReport,
} from './diagnostics/report-helpers.ts';

export {
  CONFIGURED_MODULE_EXPORTS_MANIFEST_CHECK,
  CONFIGURED_MODULE_RESOLVES_CHECK,
  SERVICE_ENTRYPOINT_RESOLVES_CHECK,
};

/** Health status for one plugin doctor check. */
export type PluginDoctorCheckStatus = 'healthy' | 'degraded' | 'warning' | 'error';

/** One host-side plugin doctor check. */
export interface PluginDoctorCheck {
  /** Stable check identifier. */
  readonly id: string;
  /** Human-readable check title. */
  readonly title: string;
  /** Check outcome. */
  readonly status: PluginDoctorCheckStatus;
  /** Optional diagnostic detail. */
  readonly message?: string;
  /** Canonical runtime verdict for CLI and monitoring consumers. */
  readonly runtimeHealth?: PluginHealthSummary;
}

/** Doctor report for one installed plugin. */
export interface PluginDoctorReport {
  /** Plugin name or config key. */
  readonly pluginName: string;
  /** Aggregate plugin health status. */
  readonly status: PluginDoctorCheckStatus;
  /** Checks that produced the aggregate status. */
  readonly checks: readonly PluginDoctorCheck[];
}

/** Input passed to the plugin doctor use case. */
export interface PluginDoctorInput {
  /** Project root directory. */
  readonly projectRoot: string;
}

/** Dependencies for host-side plugin diagnostics. */
export interface PluginDoctorDependencies {
  /** Filesystem adapter for workspace checks. */
  readonly fs: FileSystemPort;
  /** Load `netscript.config.ts`. */
  readonly loadConfig: (options: { cwd: string }) => Promise<NetScriptConfig>;
  /** Load registered plugin manifests from config. */
  readonly loadRegisteredPlugins?: (
    projectRoot: string,
    config?: NetScriptConfig,
  ) => Promise<Record<string, RegisteredPluginConfig>>;
  /** Execute configured modules in a bounded child process. */
  readonly process: ProcessPort;
  /** Override the configured-module probe timeout in contract tests. */
  readonly configuredModuleTimeoutMs?: number;
  /** Load the declared exports for one exact JSR package version. */
  readonly loadJsrExportMap?: JsrExportMapLoader;
  /** Inspect the running Aspire AppHost for configured resource truth. */
  readonly inspectAppHost?: AppHostInspector;
  /** Inspect the Docker daemon topology the AppHost provisions containers on. */
  readonly inspectDockerTopology?: DockerTopologyInspector;
  /** Inspect manifest-declared runtime registries without regenerating them. */
  readonly inspectRuntimeRegistries?: GenerateInstalledPluginRegistries;
  /** Compare installed frontend modules' handshakes with the generated handshake cache. */
  readonly inspectFrontendHandshakes?: (
    projectRoot: string,
  ) => Promise<readonly FrontendHandshakeFinding[]>;
  /** Collect read-only frontend and DevTools contribution checks executed through `extraChecks`. */
  readonly resolveContributionExtraChecks?: (
    context: PluginCommandContext,
  ) => Promise<readonly ContributionDoctorCheckGroup[]>;
}

/** One named resource observed from a running AppHost. */
export interface AppHostResourceState extends PluginHealthObservation {
  readonly name: string;
  /** Unique per-AppHost instance name (`aspire describe` `name`); DCP names containers with it. */
  readonly instanceName?: string;
  /** Aspire resource type, e.g. `Container` or `Executable`. */
  readonly resourceType?: string;
  readonly state?: string;
  readonly healthStatus?: string;
  /** Raw Aspire readiness reports; an empty set cannot substantiate `Healthy`. */
  readonly healthReports?: readonly unknown[] | Readonly<Record<string, unknown>>;
}

/** Explicit AppHost lifecycle and resource snapshot. */
export type AppHostInspection =
  | { readonly status: 'not-running' }
  | { readonly status: 'unavailable'; readonly reason: string }
  | { readonly status: 'running'; readonly resources: readonly AppHostResourceState[] };

/** Runtime observation port used by plugin doctor. */
export interface AppHostInspector {
  inspect(projectRoot: string, childResources?: readonly string[]): Promise<AppHostInspection>;
}

const CONTRIBUTION_OWNED_HANDSHAKE_KINDS: ReadonlySet<FrontendHandshakeFinding['kind']> = new Set([
  'invalid-manifest',
  'invalid-pointer',
  'invalid-installation',
  'probe-failed',
  'invalid-envelope',
]);

/** Run host-side health checks for configured plugins. */
export async function doctorPlugin(
  input: PluginDoctorInput,
  dependencies: PluginDoctorDependencies,
): Promise<readonly PluginDoctorReport[]> {
  let config: NetScriptConfig;
  try {
    config = await dependencies.loadConfig({ cwd: input.projectRoot });
  } catch (error) {
    return configErrorReports(error);
  }

  const pluginSpecs = config.plugins;
  const configuredModuleChecks = await Promise.all(
    pluginSpecs.map((spec) => checkConfiguredModule(input.projectRoot, spec, dependencies)),
  );
  const browserTopologyReport = await diagnoseBrowserTopology(input.projectRoot, dependencies.fs);
  const dependencyReport = await diagnoseDependencies(input.projectRoot, dependencies.fs);
  const serviceChecks = await checkServiceEntrypoints(input.projectRoot, dependencies);
  const runtimeRegistryReport = await diagnoseRuntimeRegistries(input.projectRoot, dependencies);
  const frontendHandshakeReport = await diagnoseFrontendHandshakes(input.projectRoot, dependencies);
  const contributionReports = await diagnoseContributionGroups(
    input.projectRoot,
    dependencies.fs,
    dependencies.resolveContributionExtraChecks,
  );

  let runtimeDeclarations: readonly PluginHealthDeclaration[] = [];
  let runtimeDeclarationError: PluginDoctorReport | undefined;
  let runtimeDeclarationWarnings: readonly PluginDoctorReport[] = [];
  if (dependencies.inspectAppHost) {
    try {
      const discovery = await readPluginRuntimeDeclarations(input.projectRoot, dependencies.fs);
      runtimeDeclarations = discovery.declarations;
      runtimeDeclarationWarnings = discovery.warnings;
    } catch (error) {
      runtimeDeclarationError = workspaceErrorReport(
        'runtime-health:declarations',
        'Could not read plugin runtime declarations.',
        error,
      );
    }
  }
  const appHostSnapshot = dependencies.inspectAppHost
    ? await inspectAppHost(
      input.projectRoot,
      dependencies.inspectAppHost,
      runtimeDeclarations.flatMap((entry) => entry.childResources),
    )
    : undefined;
  const appHostReport = appHostSnapshot ? diagnoseAppHost(config, appHostSnapshot) : undefined;
  const runtimeReports = appHostSnapshot && appHostSnapshot.status !== 'failed'
    ? diagnosePluginRuntime(runtimeDeclarations, appHostSnapshot)
    : [];
  const dockerReport = dependencies.inspectDockerTopology
    ? await diagnoseDockerTopology(appHostSnapshot, dependencies.inspectDockerTopology)
    : undefined;

  if (pluginSpecs.length === 0) {
    const serviceReport = serviceChecks.some((entry) => entry.check.status === 'error')
      ? workspaceChecksReport(serviceChecks)
      : undefined;
    return [
      browserTopologyReport,
      dependencyReport,
      appHostReport,
      dockerReport,
      runtimeRegistryReport,
      frontendHandshakeReport,
      ...contributionReports,
      runtimeDeclarationError,
      ...runtimeDeclarationWarnings,
      ...runtimeReports,
      serviceReport,
    ].filter(isPluginDoctorReport);
  }

  let plugins: Record<string, RegisteredPluginConfig>;
  try {
    plugins = dependencies.loadRegisteredPlugins
      ? await dependencies.loadRegisteredPlugins(input.projectRoot, config)
      : await loadRegisteredPluginMetadata(input.projectRoot, config);
  } catch (error) {
    return [
      workspaceErrorReport('manifest-resolution', 'Could not resolve plugin manifests.', error),
    ];
  }

  const pluginEntries = Object.entries(plugins);
  const pluginKeys = new Set(pluginEntries.map(([key]) => key));
  const unmatchedServiceChecks = serviceChecks.filter((entry) =>
    entry.pluginKey !== undefined && !pluginKeys.has(getPluginServiceLookupName(entry.pluginKey))
  );
  const reports = await Promise.all(
    pluginEntries.map(([key, plugin], index) =>
      diagnosePlugin(input.projectRoot, plugin, dependencies, [
        ...(configuredModuleChecks[index] ?? []),
        ...serviceChecks.filter((entry) =>
          entry.pluginKey === undefined || getPluginServiceLookupName(entry.pluginKey) === key
        ).map((entry) => entry.check),
      ])
    ),
  );
  const unmatchedServiceReport = unmatchedServiceChecks.length > 0
    ? workspaceChecksReport(unmatchedServiceChecks)
    : undefined;
  return [
    browserTopologyReport,
    dependencyReport,
    appHostReport,
    dockerReport,
    runtimeRegistryReport,
    frontendHandshakeReport,
    ...contributionReports,
    runtimeDeclarationError,
    ...runtimeDeclarationWarnings,
    ...runtimeReports,
    ...reports,
    unmatchedServiceReport,
  ].filter(isPluginDoctorReport);
}

async function diagnoseDependencies(
  projectRoot: string,
  fs: FileSystemPort,
): Promise<PluginDoctorReport | undefined> {
  try {
    const missing = await missingPluginDependencies(projectRoot, fs);
    if (!missing.length) return undefined;
    const checks = missing.map((message, index) =>
      check('plugin-dependency:' + index, 'Required plugin', 'error', message)
    );
    return { pluginName: 'workspace', status: aggregateStatus(checks), checks };
  } catch (error) {
    return workspaceErrorReport('plugin-dependency', 'Could not read plugin dependencies.', error);
  }
}

async function diagnoseBrowserTopology(
  projectRoot: string,
  fs: FileSystemPort,
): Promise<PluginDoctorReport | undefined> {
  try {
    const checks = await checkBrowserTopology(projectRoot, fs);
    return checks.length
      ? { pluginName: 'workspace', status: aggregateStatus(checks), checks }
      : undefined;
  } catch (error) {
    return workspaceErrorReport('browser-topology', 'Could not read browser auth topology.', error);
  }
}

async function diagnoseRuntimeRegistries(
  projectRoot: string,
  dependencies: PluginDoctorDependencies,
): Promise<PluginDoctorReport | undefined> {
  if (!dependencies.inspectRuntimeRegistries) return undefined;
  try {
    const registries = await dependencies.inspectRuntimeRegistries({
      dryRun: true,
      projectRoot,
    });
    const checks = await checkRuntimeRegistryDrift({
      fs: dependencies.fs,
      projectRoot,
      registries,
    });
    return { pluginName: 'workspace', status: aggregateStatus(checks), checks };
  } catch (error) {
    return workspaceErrorReport(
      'runtime-registry:inspection',
      'Runtime registry inspection',
      error,
    );
  }
}

async function diagnoseFrontendHandshakes(
  projectRoot: string,
  dependencies: PluginDoctorDependencies,
): Promise<PluginDoctorReport | undefined> {
  if (!dependencies.inspectFrontendHandshakes) return undefined;
  try {
    const rawFindings = await dependencies.inspectFrontendHandshakes(projectRoot);
    const findings = dependencies.resolveContributionExtraChecks
      ? rawFindings.filter((finding) => !CONTRIBUTION_OWNED_HANDSHAKE_KINDS.has(finding.kind))
      : rawFindings;
    if (findings.length === 0) return undefined;
    const checks = findings.map(frontendHandshakeCheck);
    return { pluginName: 'frontend', status: aggregateStatus(checks), checks };
  } catch (error) {
    return workspaceErrorReport(
      'frontend-handshake:inspection',
      'Frontend handshake inspection',
      error,
    );
  }
}
