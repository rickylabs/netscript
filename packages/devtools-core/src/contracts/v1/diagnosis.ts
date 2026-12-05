/**
 * The six-state contribution diagnosis taxonomy, its classes, and family failure policy.
 *
 * @module
 */

/**
 * The six diagnosis states, in precedence order. Generated `*.diagnosis.json` files and
 * `plugin doctor` rows use exactly these names.
 *
 * @example List every state
 * ```ts
 * import { CONTRIBUTION_DIAGNOSIS_STATES } from '@netscript/devtools-core';
 *
 * console.log(CONTRIBUTION_DIAGNOSIS_STATES.length); // 6
 * ```
 */
export const CONTRIBUTION_DIAGNOSIS_STATES = [
  'unknown-zone',
  'known-but-unmounted',
  'capacity-rejected',
  'window-mismatch',
  'load-failure',
  'zone-contract-mismatch',
] as const;

/**
 * One of the six {@linkcode CONTRIBUTION_DIAGNOSIS_STATES}.
 *
 * @example One diagnosis state
 * ```ts
 * import type { ContributionDiagnosisState } from '@netscript/devtools-core';
 *
 * const state: ContributionDiagnosisState = 'load-failure';
 * console.log(state);
 * ```
 */
export type ContributionDiagnosisState = (typeof CONTRIBUTION_DIAGNOSIS_STATES)[number];

/**
 * How a host treats a diagnosed contribution.
 *
 * @example The class of a state
 * ```ts
 * import { CONTRIBUTION_DIAGNOSIS_CLASS, type ContributionDiagnosisClass } from '@netscript/devtools-core';
 *
 * const diagnosisClass: ContributionDiagnosisClass = CONTRIBUTION_DIAGNOSIS_CLASS['capacity-rejected'];
 * console.log(diagnosisClass); // excluded-overflow
 * ```
 */
export type ContributionDiagnosisClass =
  | 'excluded-error'
  | 'info'
  | 'excluded-overflow'
  | 'quarantine';

/**
 * The class of every diagnosis state. `known-but-unmounted` is informational and never
 * quarantine; `capacity-rejected` is a deterministic overflow, not a failure.
 *
 * @example Group diagnoses by class
 * ```ts
 * import { CONTRIBUTION_DIAGNOSIS_CLASS } from '@netscript/devtools-core';
 *
 * console.log(CONTRIBUTION_DIAGNOSIS_CLASS['window-mismatch']); // quarantine
 * ```
 */
export const CONTRIBUTION_DIAGNOSIS_CLASS: {
  readonly [S in ContributionDiagnosisState]: ContributionDiagnosisClass;
} = {
  'unknown-zone': 'excluded-error',
  'known-but-unmounted': 'info',
  'capacity-rejected': 'excluded-overflow',
  'window-mismatch': 'quarantine',
  'load-failure': 'quarantine',
  'zone-contract-mismatch': 'quarantine',
};

/**
 * The target zone's name matches neither the family vocabulary nor any host zone (a typo).
 *
 * @example A misspelled zone
 * ```ts
 * import type { UnknownZoneDiagnosis } from '@netscript/devtools-core';
 *
 * const diagnosis: UnknownZoneDiagnosis = { state: 'unknown-zone', zone: 'workers.consle/v1' };
 * console.log(diagnosis.zone);
 * ```
 */
export interface UnknownZoneDiagnosis {
  /** Diagnosis state. */
  readonly state: 'unknown-zone';
  /** The zone id the contribution targets. */
  readonly zone: string;
}

/**
 * The zone is valid for the family but this host does not mount it; the contribution is skipped.
 *
 * @example A valid zone this host does not mount
 * ```ts
 * import type { KnownButUnmountedDiagnosis } from '@netscript/devtools-core';
 *
 * const diagnosis: KnownButUnmountedDiagnosis = {
 *   state: 'known-but-unmounted',
 *   zone: 'sagas.console/v1',
 * };
 * console.log(diagnosis.state);
 * ```
 */
export interface KnownButUnmountedDiagnosis {
  /** Diagnosis state. */
  readonly state: 'known-but-unmounted';
  /** The zone id the contribution targets. */
  readonly zone: string;
}

/**
 * The contribution lost a deterministic capacity cut; the winners are named.
 *
 * @example A contribution cut by the zone capacity
 * ```ts
 * import type { CapacityRejectedDiagnosis } from '@netscript/devtools-core';
 *
 * const diagnosis: CapacityRejectedDiagnosis = {
 *   state: 'capacity-rejected',
 *   zone: 'workers.console/v1',
 *   fullyQualifiedId: 'sagas/timeline/v1',
 *   limit: 'zone-capacity',
 *   capacity: 1,
 *   winners: ['workers/queue/v1'],
 * };
 * console.log(diagnosis.winners); // ['workers/queue/v1']
 * ```
 */
export interface CapacityRejectedDiagnosis {
  /** Diagnosis state. */
  readonly state: 'capacity-rejected';
  /** The zone whose capacity was exceeded. */
  readonly zone: string;
  /** The rejected contribution. */
  readonly fullyQualifiedId: string;
  /** Which cap rejected it: the zone's `capacity` or the host's per-plugin limit. */
  readonly limit: 'zone-capacity' | 'plugin-limit';
  /** The cap that was applied. */
  readonly capacity: number;
  /** The contributions that won the zone, in final order. */
  readonly winners: readonly string[];
}

/**
 * The envelope's `(family, major)` lies outside the host's supported window.
 *
 * @example A newer plugin on an older host
 * ```ts
 * import type { WindowMismatchDiagnosis } from '@netscript/devtools-core';
 *
 * const diagnosis: WindowMismatchDiagnosis = {
 *   state: 'window-mismatch',
 *   family: 'devtools',
 *   declaredMajor: 2,
 *   hostMajors: [1],
 * };
 * console.log(diagnosis.hostMajors); // [1]
 * ```
 */
export interface WindowMismatchDiagnosis {
  /** Diagnosis state. */
  readonly state: 'window-mismatch';
  /** The envelope's family. */
  readonly family: string;
  /** The major the envelope declares. */
  readonly declaredMajor: number;
  /** The majors the host serves for that family, ascending; empty when no projection serves it. */
  readonly hostMajors: readonly number[];
}

/**
 * A staged check or import failed for the contribution's modules.
 *
 * @example A module that failed its staged check
 * ```ts
 * import type { LoadFailureDiagnosis } from '@netscript/devtools-core';
 *
 * const diagnosis: LoadFailureDiagnosis = {
 *   state: 'load-failure',
 *   fullyQualifiedId: 'workers/queue/v1',
 *   module: '@netscript/plugin-workers/devtools/queue',
 *   message: 'module not found',
 * };
 * console.log(diagnosis.message);
 * ```
 */
export interface LoadFailureDiagnosis {
  /** Diagnosis state. */
  readonly state: 'load-failure';
  /** The contribution whose module failed, when known. */
  readonly fullyQualifiedId?: string;
  /** The module specifier that failed, when known. */
  readonly module?: string;
  /** What failed, bounded and free of secrets. */
  readonly message: string;
}

/**
 * The zone name is known, but the contribution targets a zone-contract version the host does not serve.
 *
 * @example A zone version the host does not serve
 * ```ts
 * import type { ZoneContractMismatchDiagnosis } from '@netscript/devtools-core';
 *
 * const diagnosis: ZoneContractMismatchDiagnosis = {
 *   state: 'zone-contract-mismatch',
 *   zone: 'workers.console/v2',
 *   zoneName: 'workers.console',
 *   declaredVersion: 2,
 *   servedVersions: [1],
 * };
 * console.log(diagnosis.servedVersions); // [1]
 * ```
 */
export interface ZoneContractMismatchDiagnosis {
  /** Diagnosis state. */
  readonly state: 'zone-contract-mismatch';
  /** The zone id the contribution targets. */
  readonly zone: string;
  /** The zone name without its `/v<major>` suffix. */
  readonly zoneName: string;
  /** The zone-contract version the contribution declares. */
  readonly declaredVersion: number;
  /** The versions of that zone the host serves, ascending. */
  readonly servedVersions: readonly number[];
}

/**
 * One diagnosis record; exactly one arm per {@linkcode ContributionDiagnosisState}.
 *
 * @example Describe any diagnosis
 * ```ts
 * import type { ContributionDiagnosis } from '@netscript/devtools-core';
 *
 * function describe(diagnosis: ContributionDiagnosis): string {
 *   return diagnosis.state === 'window-mismatch'
 *     ? `${diagnosis.family} v${diagnosis.declaredMajor} is outside the host window`
 *     : diagnosis.state;
 * }
 * console.log(describe({ state: 'unknown-zone', zone: 'workers.consle/v1' })); // unknown-zone
 * ```
 */
export type ContributionDiagnosis =
  | UnknownZoneDiagnosis
  | KnownButUnmountedDiagnosis
  | CapacityRejectedDiagnosis
  | WindowMismatchDiagnosis
  | LoadFailureDiagnosis
  | ZoneContractMismatchDiagnosis;

/**
 * Host-owned failure policy for one payload family. Contributors never choose it.
 *
 * - `fail-install`: a broken contribution fails `generate` / `plugin install` and the staged
 *   replace-set rolls back.
 * - `exclude-and-diagnose`: the broken contribution is excluded and recorded, and the install
 *   proceeds with the valid remainder.
 *
 * @example The same diagnosis under each policy
 * ```ts
 * import { failsInstall, type FamilyFailurePolicy } from '@netscript/devtools-core';
 *
 * const policies: readonly FamilyFailurePolicy[] = ['fail-install', 'exclude-and-diagnose'];
 * console.log(policies.map((policy) => failsInstall(policy, 'unknown-zone'))); // [true, false]
 * ```
 */
export type FamilyFailurePolicy = 'fail-install' | 'exclude-and-diagnose';

/**
 * Decide whether a diagnosis fails the install under a family's policy. Informational and
 * overflow states never fail an install; error and quarantine states fail it only under
 * `fail-install`.
 *
 * @param policy The family's host-owned failure policy.
 * @param state The diagnosis state to classify.
 * @returns `true` when the install must fail and roll back.
 *
 * @example DevTools never fails an install; the app family does
 * ```ts
 * import { failsInstall } from '@netscript/devtools-core';
 *
 * console.log(failsInstall('exclude-and-diagnose', 'unknown-zone')); // false
 * console.log(failsInstall('fail-install', 'unknown-zone')); // true
 * console.log(failsInstall('fail-install', 'known-but-unmounted')); // false
 * ```
 */
export function failsInstall(
  policy: FamilyFailurePolicy,
  state: ContributionDiagnosisState,
): boolean {
  if (policy === 'exclude-and-diagnose') return false;
  const diagnosisClass = CONTRIBUTION_DIAGNOSIS_CLASS[state];
  return diagnosisClass === 'excluded-error' || diagnosisClass === 'quarantine';
}
