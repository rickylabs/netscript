/**
 * Contracts for unified frontend and DevTools contribution diagnostics in `plugin doctor`.
 *
 * All checks run read-only through the shipped `DoctorCheckSpec` (`extraChecks`) seam and key
 * every installation finding by host-assigned `mountId`.
 *
 * @module
 */

import type { ContributionDiagnosisState } from '@netscript/devtools-core';
import type { DoctorCheckSpec } from '@netscript/plugin/adapter';
import type { FileSystemPort } from '../../../../../kernel/ports/file-system-port.ts';
import type { ProcessPort } from '../../../../../kernel/ports/process-port.ts';
import type { InstalledInstallerManifest } from '../../../../../kernel/application/plugin/frontend-handshake.ts';
import type {
  FrontendModuleTarget,
  ResolveFrontendModule,
} from '../../../../../kernel/application/plugin/frontend-handshake-sync.ts';
import type { FrontendModuleProbeResult } from '../../../../../kernel/adapters/config/plugin-manifest/frontend-handshake-probe.ts';
import type {
  AppFrontendHostConfig,
  AttributedContributionDiagnosis,
} from '../../../generate/frontend/contracts.ts';
import type {
  AttributedDevToolsDiagnosis,
  DevToolsEmitterHostConfig,
} from '../../../generate/devtools/contracts.ts';

/** Contribution payload family diagnosed by `plugin doctor`. */
export type ContributionFamily = 'app' | 'devtools';

/**
 * Non-mountId-shaped workspace subject for project-level contribution checks.
 *
 * Contains a colon, which `isContributionId` forbids in `mountId`, so it can never collide with an
 * installed plugin mounted under any valid `mountId` (such as `"contributions"`).
 */
export const CONTRIBUTION_WORKSPACE_SUBJECT = 'workspace:contributions';

/**
 * Read-only `DoctorCheckSpec` carrying optional warning severity for non-fatal hygiene checks
 * (such as leftover `.staging/` residue).
 */
export interface ContributionDoctorCheckSpec extends DoctorCheckSpec {
  /** Optional severity override when `DoctorCheck.ok` is `false`. */
  readonly severity?: 'warning';
}

/**
 * Verbatim display labels for every contribution diagnosis state.
 *
 * Exhaustively covers all six states from `@netscript/devtools-core`: the five upstream labels
 * (`unknown zone`, `known-but-unmounted`, `capacity-rejected`, `window-mismatch quarantine`,
 * `load-failure quarantine`) plus the version-suffixed zone-contract quarantine state
 * (`zone-contract-mismatch quarantine`).
 */
export const CONTRIBUTION_DIAGNOSIS_LABELS: {
  readonly [S in ContributionDiagnosisState]: string;
} = {
  'unknown-zone': 'unknown zone',
  'known-but-unmounted': 'known-but-unmounted',
  'capacity-rejected': 'capacity-rejected',
  'window-mismatch': 'window-mismatch quarantine',
  'load-failure': 'load-failure quarantine',
  'zone-contract-mismatch': 'zone-contract-mismatch quarantine',
};

/** One host-assigned mount (or workspace scope) with its read-only `extraChecks`. */
export interface ContributionDoctorCheckGroup {
  /** Host-assigned `mountId`, or `CONTRIBUTION_WORKSPACE_SUBJECT` for workspace-wide checks. */
  readonly subject: string;
  /** Read-only `DoctorCheckSpec` items executed through the shared `extraChecks` runner. */
  readonly extraChecks: readonly ContributionDoctorCheckSpec[];
}

/** Options controlling read-only contribution diagnostics. */
export interface ContributionDoctorOptions {
  /** Filesystem port supplying `physicalPath` for shared path containment. */
  readonly fs: FileSystemPort;
  /** Process port used by the bounded out-of-process module probe. */
  readonly process: ProcessPort;
  /** Optional `app` host descriptor override (used by hosts and tests). */
  readonly appHost?: AppFrontendHostConfig;
  /** Optional `devtools` host descriptor override (used by hosts and tests). */
  readonly devtoolsHost?: DevToolsEmitterHostConfig;
  /** Project-relative `app` generated directory; defaults to `.netscript/generated/app`. */
  readonly appTargetDir?: string;
  /** Project-relative `devtools` generated directory; defaults to `.netscript/generated/devtools`. */
  readonly devtoolsTargetDir?: string;
  /** Project-relative staging parent directory; defaults to `.netscript/generated/.staging`. */
  readonly stagingParentDir?: string;
  /** Optional Deno executable path override for the bounded probe child. */
  readonly denoCommand?: string;
  /** Optional manifest reader override for contract tests. */
  readonly readInstalledManifests?: (
    projectRoot: string,
  ) => Promise<readonly InstalledInstallerManifest[]>;
  /** Optional module resolver override for contract tests. */
  readonly resolveModule?: ResolveFrontendModule;
  /** Optional module probe override for contract tests. */
  readonly probeModule?: (
    projectRoot: string,
    target: FrontendModuleTarget,
  ) => Promise<FrontendModuleProbeResult>;
}

/** Parsed persisted `frontend.diagnosis.json` or `devtools.diagnosis.json` document. */
export interface PersistedDiagnosisDocument {
  readonly schemaVersion: 1;
  readonly family: ContributionFamily;
  readonly diagnoses: readonly (AttributedContributionDiagnosis | AttributedDevToolsDiagnosis)[];
  readonly warnings: readonly string[];
}

/** One path-containment violation observed without reading outside the project. */
export interface ContainmentFinding {
  /** Host-assigned `mountId` when attributable, otherwise `CONTRIBUTION_WORKSPACE_SUBJECT`. */
  readonly subject: string;
  /** Offending path or reference. */
  readonly target: string;
  /** Human-readable containment error detail. */
  readonly message: string;
}
