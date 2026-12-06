/**
 * Public entrypoint for read-only frontend and DevTools contribution checks in `plugin doctor`.
 *
 * @module
 */

export {
  type ContainmentFinding,
  CONTRIBUTION_DIAGNOSIS_LABELS,
  type ContributionDoctorCheckGroup,
  type ContributionDoctorOptions,
  type ContributionFamily,
  type PersistedDiagnosisDocument,
} from './contracts.ts';
export {
  createReadOnlyDoctorContext,
  DOCTOR_READ_ONLY_ERROR,
  runExtraDoctorChecks,
} from './extra-checks-runner.ts';
export {
  collectContributionDoctorCheckGroups,
  createContributionDoctorExtraChecks,
} from './contribution-doctor-checks.ts';
export {
  formatContainmentCheck,
  formatContributionDiagnosis,
  formatGeneratedOutputCheck,
  formatHandshakeLoadFailureCheck,
  formatHealthyMountCheck,
  formatMissingExportCheck,
  formatPointerProblemCheck,
} from './format-taxonomy.ts';
