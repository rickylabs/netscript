/**
 * Public entrypoint for the `app` frontend transactional registry emitter.
 *
 * @module
 */

export {
  APP_FRONTEND_FILENAMES,
  type AppFrontendHostConfig,
  type AttributedContributionDiagnosis,
  DEFAULT_APP_FRONTEND_TARGET_DIR,
  DEFAULT_APP_RESERVED_PATHS,
  type EmitAppFrontendDependencies,
  type EmitAppFrontendInput,
  type EmitAppFrontendResult,
  FRONTEND_GATEWAY_PREFIX,
  FrontendEmissionError,
  type ResolvedAppA2uiCatalog,
  type ResolvedAppDescriptor,
  type ResolvedAppFrontendPlan,
  type ResolvedAppIsland,
  type ResolvedAppMcpAppResource,
  type ResolvedAppNav,
  type ResolvedAppProcedure,
  type ResolvedAppRoute,
  type ResolvedAppZoneContribution,
} from './contracts.ts';
export {
  assertNoBasePathCollisions,
  assertNoRouteCollisions,
  assertNotPluginLayoutModule,
  assertRouteFilenameParamParity,
  composeUrlPaths,
  extractRouteParamNames,
  normalizeHostBasePath,
  normalizePluginMountBase,
  normalizeRelativeRoutePattern,
  parseRouteSegments,
  type PluginMountBaseClaim,
  type PluginRouteClaim,
  routePatternsOverlap,
  type RouteSegment,
  routeStructuralSignature,
} from './route-collisions.ts';
export { buildAppHostDescriptor, resolveAppFrontendPlan } from './resolve-frontend.ts';
export { renderAppFrontendReplaceSet } from './render-frontend.ts';
export { emitAppFrontendRegistry } from './emit-frontend-registry.ts';
