/**
 * Public entrypoint for read-only frontend and DevTools contribution checks in `plugin doctor`.
 *
 * @module
 */

export {
  type ContainmentFinding,
  CONTRIBUTION_DIAGNOSIS_LABELS,
  CONTRIBUTION_WORKSPACE_SUBJECT,
  type ContributionDoctorCheckGroup,
  type ContributionDoctorCheckSpec,
  type ContributionDoctorOptions,
  type ContributionFamily,
  type PersistedDiagnosisDocument,
} from './contracts.ts';
export {
  createReadOnlyDoctorContext,
  createReadOnlyFileSystemPort,
  diagnoseContributionGroups,
  DOCTOR_READ_ONLY_ERROR,
  resolveSafely,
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
