/**
 * Contracts for `netscript plugin resource add` and app-owned starter drift reporting.
 *
 * @module
 */

import type {
  AppTarget,
  ScaffoldArtifact,
  StarterDriftReason,
  StarterProvenance,
} from '@netscript/plugin/adapter';
import type { PathContainment } from '../../../../kernel/application/paths/path-containment.ts';

/** Input accepted by `addPluginResource`. */
export interface PluginResourceAddInput {
  /** Absolute workspace root. */
  readonly projectRoot: string;
  /** Installed plugin identifier (installation id, package name, or plugin kind). */
  readonly plugin: string;
  /** Resource name declared by the plugin's adapter. */
  readonly resource: string;
  /** Optional target application name or workspace-relative path (`--app`). */
  readonly app?: string;
  /** Optional extra positional arguments forwarded to the resource's `parseInput`. */
  readonly args?: readonly string[];
  /** Preview planned starter files and drift without writing anything. */
  readonly dryRun?: boolean;
}

/** Classification of one starter file processed by `addPluginResource`. */
export type StarterFileStatus = 'created' | 'clean' | 'drifted';

/** Per-file outcome reported by `addPluginResource`. */
export interface StarterFileOutcome {
  /** Workspace-relative POSIX path of the starter file. */
  readonly path: string;
  /** Whether the file was created (or planned), recognised as clean, or preserved due to drift. */
  readonly status: StarterFileStatus;
  /** Specific drift reason when `status === 'drifted'`. */
  readonly reason?: StarterDriftReason;
  /** Provenance header metadata associated with the file. */
  readonly provenance: StarterProvenance;
}

/** Result returned by `addPluginResource`. */
export interface PluginResourceAddResult {
  /** Installed plugin identifier used to invoke the resource. */
  readonly plugin: string;
  /** Published package name of the plugin. */
  readonly packageName: string;
  /** Installed version of the plugin. */
  readonly version: string;
  /** Name of the added starter resource. */
  readonly resource: string;
  /** Resolved frontend application target. */
  readonly target: AppTarget;
  /** Whether the operation ran in dry-run mode. */
  readonly dryRun: boolean;
  /** Per-file outcomes in deterministic emission order. */
  readonly files: readonly StarterFileOutcome[];
}

/** Resolved and containment-verified frontend application target. */
export interface ResolvedAppTarget {
  /** Protocol `AppTarget` passed to the plugin's scaffolder. */
  readonly appTarget: AppTarget;
  /** Absolute lexically-normalized application root directory. */
  readonly appRoot: string;
  /** Containment resolver bound to the workspace root. */
  readonly projectContainment: PathContainment;
  /** Containment resolver bound to `appRoot`. */
  readonly appContainment: PathContainment;
}

/** Request passed to the scoped read-only plugin resource probe. */
export interface ProbePluginResourceRequest {
  /** Absolute workspace root. */
  readonly projectRoot: string;
  /** Installed plugin identifier. */
  readonly plugin: string;
  /** Resource name to emit. */
  readonly resource: string;
  /** Target frontend application passed to the scaffolder. */
  readonly target: AppTarget;
  /** Extra positional arguments forwarded to `parseInput`. */
  readonly args: readonly string[];
}

/** Data returned by the scoped read-only plugin resource probe. */
export interface ProbedPluginResourceEmission {
  /** Published plugin package name. */
  readonly pluginName: string;
  /** Short plugin kind. */
  readonly pluginKind: string;
  /** Installed plugin version. */
  readonly pluginVersion: string;
  /** Matched resource name. */
  readonly resourceName: string;
  /** Target surface declared on the matched `PluginResource`. */
  readonly resourceTarget?: 'frontend';
  /** Backend procedures required by the matched `PluginResource`. */
  readonly requiredProcedures: readonly string[];
  /** Backend procedures exposed by the plugin's contract surface. */
  readonly exposedProcedures: readonly string[];
  /** Artifacts emitted in memory by the plugin's `ItemScaffolder`. */
  readonly artifacts: readonly ScaffoldArtifact[];
}

/** Port for invoking an installed plugin's resource generator out of process. */
export type PluginResourceProbePort = (
  request: ProbePluginResourceRequest,
) => Promise<ProbedPluginResourceEmission>;

/** Request passed to the read-only frontend starter inventory probe used by `plugin update`. */
export interface ProbePluginFrontendStartersRequest {
  /** Absolute workspace root. */
  readonly projectRoot: string;
  /** Installed plugin identifier (installation id, package name, or plugin kind). */
  readonly plugin: string;
  /** Target frontend application passed to each frontend starter scaffolder. */
  readonly target: AppTarget;
}

/** Port for probing every `target: 'frontend'` starter resource declared by an installed plugin. */
export type PluginFrontendStartersProbePort = (
  request: ProbePluginFrontendStartersRequest,
) => Promise<readonly ProbedPluginResourceEmission[]>;

/** One discovered app-owned starter file inspected for drift during plugin updates. */
export interface InspectedStarterDrift {
  /** Workspace-relative POSIX path of the starter file. */
  readonly path: string;
  /** Published plugin package name owning the starter. */
  readonly plugin: string;
  /** Resource name of the starter. */
  readonly resource: string;
  /** Whether the starter is unedited (`clean`) or modified (`drifted`). */
  readonly status: 'clean' | 'drifted';
  /** Specific drift reason when `status === 'drifted'`. */
  readonly reason?: StarterDriftReason;
  /** Parsed provenance metadata from the file's header, when present. */
  readonly provenance?: StarterProvenance;
  /** Whether `provenance.version` matches the plugin's updated version when known. */
  readonly versionMatches: boolean;
  /** Current installed/updated plugin version when known. */
  readonly expectedVersion?: string;
}
