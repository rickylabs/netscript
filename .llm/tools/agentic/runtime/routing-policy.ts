/**
 * Routing policy for the agentic suite.
 *
 * Model routing authority is the policy that `.harness/harness.toml` names under
 * `[extensions.model-routing].policy` (`.harness/routing.json`, #2801 section 1). The strict
 * loader and the resolver over it are re-exported first.
 *
 * The pinned Harness resolver that follows is kept only as the interim fallback launcher's
 * transport, allowance and evaluator-independence mechanism. Its workload and coordinator tables
 * are not routing authority and must not be cited as a route; #2801 section 2 retires them.
 * INTERIM #270: Harness E11 owns the schema and the validator for the routing policy.
 */
export {
  DEFAULT_ROUTING_POLICY_PATH,
  HARNESS_MANIFEST_PATH,
  type LoadedRoutingPolicy,
  loadRoutingPolicy,
  modelRoutingExtension,
  parseManifestToml,
  parseRoutingPolicy,
  type RoleStep,
  type RoutingModel,
  type RoutingPolicy,
  RoutingPolicyError,
  type RoutingTask,
} from '../config/routing-document.ts';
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
