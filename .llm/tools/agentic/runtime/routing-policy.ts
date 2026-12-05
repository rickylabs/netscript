/**
 * Routing policy for the agentic suite.
 *
 * Model routing authority is the `routing` section of the root `harness.config.json` (#2801
 * section 1, rickylabs/harness#846 Amendment 2). The strict loader and the resolver over it are
 * re-exported first.
 *
 * The pinned Harness resolver that follows is kept only as the interim fallback launcher's
 * transport, allowance and evaluator-independence mechanism. Its workload and coordinator tables
 * are not routing authority and must not be cited as a route; #2801 section 2 retires them.
 * INTERIM: rickylabs/harness#846 owns the JSON Schema and the validator for `harness.config.json`.
 */
export {
  HARNESS_CONFIG_PATH,
  HARNESS_CONFIG_VERSION,
  type HarnessConfig,
  HarnessConfigError,
  type HarnessExtension,
  loadHarnessConfig,
  parseHarnessConfig,
  type RoleStep,
  type RoutingModel,
  type RoutingPolicy,
  type RoutingTask,
} from '../config/harness-config.ts';
export {
  eligibleModels,
  mayBlockSolelyOn,
  resolveModelId,
  type ReviewHistory,
  type ReviewRoundDecision,
  reviewRoundDecision,
  type RoutingAvailability,
  type RoutingSelection,
  selectBuilder,
  selectFinalReviewer,
  selectFirstReviewer,
  selectTask,
  type TaskRequest,
} from './model-routing.ts';
export {
  assertEvaluatorIndependence,
  CANONICAL_COORDINATOR_POLICY,
  CANONICAL_ROUTE_POLICY,
  type CanonicalCoordinatorPolicy,
  type CanonicalRoutePolicy,
  type CoordinatorRouteRequest,
  resolveCoordinatorRoute,
  type ResolvedDelegationRoute,
  resolveLegacyRouteForNewSelection,
  resolveWorkloadRoute,
  type RouteAvailability,
  type WorkloadRouteRequest,
} from '@harness/routing-policy';
export {
  type CoordinatorTier,
  DELEGATION_MATRIX,
  type DelegationRole,
  type LegacyRoutingLane,
  type LogicalModelId,
  MODEL_CATALOG,
  type ModelTransport,
  type OwnerMatrixOverride,
  type WorkloadTier,
} from '@harness/matrix';
