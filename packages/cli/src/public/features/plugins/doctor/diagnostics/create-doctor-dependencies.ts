/**
 * Composition helper assembling `pluginDoctorDependencies` for the public CLI root.
 *
 * Shares a single per-invocation probe memo across frontend handshake cache comparison and
 * contribution-state diagnostics so each installed frontend module is probed at most once per
 * `plugin doctor` run under the aligned generator budget.
 *
 * @module
 */

import type { NetScriptConfig } from '@netscript/config';
import type { FileSystemPort } from '../../../../../kernel/ports/file-system-port.ts';
import type { ProcessPort } from '../../../../../kernel/ports/process-port.ts';
import type { FrontendModuleProbeResult } from '../../../../../kernel/adapters/config/plugin-manifest/frontend-handshake-probe.ts';
import { probeFrontendModule } from '../../../../../kernel/adapters/config/plugin-manifest/frontend-handshake-probe.ts';
import { DockerCliTopologyInspector } from '../../../../../kernel/adapters/aspire/docker-topology-inspector.ts';
import {
  type FrontendHandshakeDependencies,
  type FrontendModuleTarget,
  inspectFrontendHandshakes,
} from '../../../../../kernel/application/plugin/frontend-handshake-sync.ts';
import { fetchJsrExportMap } from '../../../../infra/jsr/fetch-jsr-export-map.ts';
import type { GenerateInstalledPluginRegistries } from '../../../generate/plugins/generate-installed-plugin-registries.ts';
import {
  ENVELOPE_PROBE_MAX_OUTPUT_BYTES,
  ENVELOPE_PROBE_TIMEOUT_MS,
} from '../../../generate/replace-set/envelope-loader.ts';
import {
  collectContributionDoctorCheckGroups,
  createReadOnlyFileSystemPort,
} from '../contributions/mod.ts';
import {
  type AppHostInspector,
  doctorPlugin,
  type PluginDoctorInput,
  type PluginDoctorReport,
} from '../doctor-plugin-use-case.ts';
import { inspectPluginRuntime } from '../plugin-runtime-health.ts';

/** Inputs required to construct the public CLI's plugin doctor dependency bundle. */
export interface CreatePluginDoctorDependenciesInput {
  readonly fs: FileSystemPort;
  readonly process: ProcessPort;
  readonly loadConfig: (options: { cwd: string }) => Promise<NetScriptConfig>;
  readonly appHostInspector: AppHostInspector;
  readonly generatePluginRegistries: GenerateInstalledPluginRegistries;
  readonly frontendHandshakeDependencies: FrontendHandshakeDependencies;
  /** Optional probe override for unit tests asserting single-probe reuse. */
  readonly probeModule?: (
    projectRoot: string,
    target: FrontendModuleTarget,
  ) => Promise<FrontendModuleProbeResult>;
}

/** Public CLI plugin doctor dependency bundle consumed by commands and MCP tools. */
export interface PluginDoctorCommandBundle {
  readonly runtimeDoctor: (input: PluginDoctorInput) => Promise<readonly PluginDoctorReport[]>;
  readonly doctor: (input: PluginDoctorInput) => Promise<readonly PluginDoctorReport[]>;
}

/** Build the public CLI's `pluginDoctorDependencies` with per-invocation single-probe sharing. */
export function createPluginDoctorDependencies(
  input: CreatePluginDoctorDependenciesInput,
): PluginDoctorCommandBundle {
  const {
    fs,
    process,
    loadConfig,
    appHostInspector,
    generatePluginRegistries,
    frontendHandshakeDependencies,
  } = input;

  const defaultProbe = input.probeModule ??
    ((projectRoot: string, target: FrontendModuleTarget) =>
      probeFrontendModule(projectRoot, target, process, {
        resolution: 'cached-only',
        timeoutMs: ENVELOPE_PROBE_TIMEOUT_MS,
        maxOutputBytes: ENVELOPE_PROBE_MAX_OUTPUT_BYTES,
      }));

  return {
    runtimeDoctor: async ({ projectRoot }) =>
      await inspectPluginRuntime(projectRoot, fs, appHostInspector),
    doctor: async (doctorInput) => {
      const readOnlyFs = createReadOnlyFileSystemPort(fs);
      const probeMemo = new Map<string, Promise<FrontendModuleProbeResult>>();
      const cachedProbe = (
        projectRoot: string,
        target: FrontendModuleTarget,
      ): Promise<FrontendModuleProbeResult> => {
        const key = `${projectRoot}\0${target.specifier}`;
        const existing = probeMemo.get(key);
        if (existing) return existing;
        const pending = defaultProbe(projectRoot, target);
        probeMemo.set(key, pending);
        return pending;
      };
      const sharedHandshakeDeps: FrontendHandshakeDependencies = {
        ...frontendHandshakeDependencies,
        probe: (projectRoot, target) => cachedProbe(projectRoot, target),
      };
      return await doctorPlugin(doctorInput, {
        fs,
        loadConfig,
        process,
        loadJsrExportMap: fetchJsrExportMap,
        inspectAppHost: appHostInspector,
        inspectDockerTopology: new DockerCliTopologyInspector(process),
        inspectRuntimeRegistries: generatePluginRegistries,
        inspectFrontendHandshakes: (projectRoot) =>
          inspectFrontendHandshakes(projectRoot, sharedHandshakeDeps),
        resolveContributionExtraChecks: (context) =>
          collectContributionDoctorCheckGroups(context, {
            fs: readOnlyFs,
            process,
            probeModule: cachedProbe,
          }),
      });
    },
  };
}
