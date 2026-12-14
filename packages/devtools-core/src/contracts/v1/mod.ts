/**
 * `@netscript/devtools-core/contracts/v1`: the contribution spine every payload family rides,
 * plus the DevTools family vocabulary.
 *
 * The spine is family-neutral: the envelope and its `(family, major)` negotiation, the
 * host-assigned identity quartet, exact zone matching, deterministic host-anchored ordering with
 * the capacity cut, and the six-state diagnosis taxonomy. `@netscript/plugin-frontend-core`
 * re-exports the spine for the `app` family.
 *
 * @module
 */

export {
  CONTRIBUTION_CONTRACT_ERROR_CODES,
  ContributionContractError,
  type ContributionContractErrorCode,
} from './errors.ts';
export {
  assertContributionKey,
  type ContributionIdentity,
  type ContributionKey,
  findIdentityCollisions,
  type FullyQualifiedContributionId,
  fullyQualifiedContributionId,
  type IdentityClaim,
  type IdentityCollision,
  isContributionId,
} from './identity.ts';
export {
  assertFamilyRef,
  assertHostFamilyWindows,
  type ContributionBudgets,
  type ContributionEnvelope,
  type ContributionProcedureReference,
  type ContributionRequires,
  type EnvelopeNegotiation,
  type EnvelopeProjection,
  type EnvelopeRoute,
  type FamilyRef,
  type FamilySchemaRegistry,
  negotiateEnvelope,
  routeEnvelope,
} from './envelope.ts';
export {
  assertHostZoneWindows,
  parseZoneId,
  resolveZoneTarget,
  type ZoneDescriptor,
  type ZoneTargetContext,
  type ZoneTargetResolution,
} from './zones.ts';
export {
  assertContributionOrder,
  CONTRIBUTION_ORDER_MAX,
  CONTRIBUTION_ORDER_MIN,
  DEFAULT_LIMIT_PER_PLUGIN,
  orderContributions,
  planZoneContributions,
  type ResolvedContribution,
  type ZonePlan,
} from './ordering.ts';
export {
  type CapacityRejectedDiagnosis,
  CONTRIBUTION_DIAGNOSIS_CLASS,
  CONTRIBUTION_DIAGNOSIS_STATES,
  type ContributionDiagnosis,
  type ContributionDiagnosisClass,
  type ContributionDiagnosisState,
  failsInstall,
  type FamilyFailurePolicy,
  type KnownButUnmountedDiagnosis,
  type LoadFailureDiagnosis,
  type UnknownZoneDiagnosis,
  type WindowMismatchDiagnosis,
  type ZoneContractMismatchDiagnosis,
} from './diagnosis.ts';
export {
  DEVTOOLS_FAILURE_POLICY,
  DEVTOOLS_FAMILY,
  DEVTOOLS_KINDS,
  DEVTOOLS_ZONE_IDS,
  type DevToolsContributionBase,
  type DevToolsContributionEnvelope,
  type DevToolsContributionRequires,
  type DevToolsFamilyRef,
  type DevToolsHostDescriptor,
  type DevToolsKind,
  type DevToolsKindRegistry,
  type DevToolsZone,
  type DevToolsZoneContextMap,
  type DevToolsZoneDescriptor,
  type DevToolsZoneId,
} from './devtools-family.ts';
export {
  DEVTOOLS_LINK_TARGETS,
  DEVTOOLS_UI_NODE_KINDS,
  type DevToolsCell,
  type DevToolsLink,
  type DevToolsUiNode,
} from './ui-node.ts';
export type {
  DevToolsDataProtocol,
  DevToolsProcedureId,
  DevToolsProcedureReference,
  DevToolsProcedureResult,
  DevToolsWindow,
  NotificationsConsoleData,
  PluginDetailData,
  RunDetailData,
  SagasConsoleData,
  StreamsConsoleData,
  TriggersConsoleData,
  WorkersConsoleData,
} from './data.ts';
