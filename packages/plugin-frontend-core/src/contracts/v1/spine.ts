/**
 * The contribution spine, re-exported from `@netscript/devtools-core`. These are the same
 * bindings, not copies: the `app` family and the DevTools family share one wire schema, one
 * ordering function, and one diagnosis taxonomy.
 *
 * @module
 */

export {
  assertContributionKey,
  assertContributionOrder,
  assertFamilyRef,
  assertHostFamilyWindows,
  assertHostZoneWindows,
  CONTRIBUTION_CONTRACT_ERROR_CODES,
  CONTRIBUTION_DIAGNOSIS_CLASS,
  CONTRIBUTION_DIAGNOSIS_STATES,
  CONTRIBUTION_ORDER_MAX,
  CONTRIBUTION_ORDER_MIN,
  ContributionContractError,
  DEFAULT_LIMIT_PER_PLUGIN,
  failsInstall,
  findIdentityCollisions,
  fullyQualifiedContributionId,
  isContributionId,
  negotiateEnvelope,
  orderContributions,
  parseZoneId,
  planZoneContributions,
  resolveZoneTarget,
  routeEnvelope,
} from '@netscript/devtools-core';
export type {
  CapacityRejectedDiagnosis,
  ContributionBudgets,
  ContributionContractErrorCode,
  ContributionDiagnosis,
  ContributionDiagnosisClass,
  ContributionDiagnosisState,
  ContributionEnvelope,
  ContributionIdentity,
  ContributionKey,
  ContributionProcedureReference,
  ContributionRequires,
  EnvelopeNegotiation,
  EnvelopeProjection,
  EnvelopeRoute,
  FamilyFailurePolicy,
  FamilyRef,
  FamilySchemaRegistry,
  FullyQualifiedContributionId,
  IdentityClaim,
  IdentityCollision,
  KnownButUnmountedDiagnosis,
  LoadFailureDiagnosis,
  ResolvedContribution,
  UnknownZoneDiagnosis,
  WindowMismatchDiagnosis,
  ZoneContractMismatchDiagnosis,
  ZoneDescriptor,
  ZonePlan,
  ZoneTargetContext,
  ZoneTargetResolution,
} from '@netscript/devtools-core';
