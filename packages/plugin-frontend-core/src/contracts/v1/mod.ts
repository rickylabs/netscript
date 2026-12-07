/**
 * `@netscript/plugin-frontend-core/contracts/v1`: the `app` contribution family on the shared
 * contribution spine.
 *
 * The spine (envelope, identity, negotiation, zone matching, ordering, diagnosis) is re-exported
 * from `@netscript/devtools-core` unchanged. The `app` family adds typed zones, the `route`,
 * `zone`, `descriptor`, `island`, `nav`, `procedure`, `a2ui-catalog`, and `mcp-app-resource`
 * kinds, canonical `x-ns-ui` field hints, presence-only secret handles, the write-only secret
 * submission union, portable route loaders, and the runtime plugin catalog contract.
 *
 * @module
 */

export * from './spine.ts';
export {
  APP_FAILURE_POLICY,
  APP_FAMILY,
  type AppContributionBase,
  type AppContributionEnvelope,
  type AppFamilyRef,
  type AppHostDescriptor,
  type FrontendBudgets,
  type FrontendRequires,
  type ModuleRef,
} from './app-family.ts';
export {
  APP_NAV_ZONE_IDS,
  APP_ZONE_IDS,
  type AppNavZoneId,
  type AppZoneContextMap,
  type AppZoneId,
  type DashboardZoneWireContext,
  type DatasetDetailWireContext,
  type NavSpacesWireContext,
  type PipelineInspectorWireContext,
  type ReviewDetailWireContext,
  type RunDetailWireContext,
  type ZoneContribution,
  type ZoneDataLoader,
} from './zones.ts';
export {
  type A2uiCatalogContribution,
  type A2uiCatalogUri,
  APP_CONTRIBUTION_KINDS,
  type AppContributionKind,
  type AppContributionKindMap,
  type FrontendKindRegistry,
  type IslandContribution,
  MCP_APP_CSP_KEYS,
  MCP_APP_PERMISSION_KEYS,
  type McpAppResourceContribution,
  type McpAppResourceCsp,
  type McpAppResourceMeta,
  type McpAppResourcePermissions,
  type McpAppResourceUiMeta,
  type McpAppResourceUri,
  type NavContribution,
  type NavTarget,
  type ProcedureContribution,
  type RouteContribution,
} from './kinds.ts';
export {
  assertValidA2uiCatalogUri,
  assertValidMcpAppResourceUri,
  isValidA2uiCatalogUri,
  isValidMcpAppResourceUri,
} from '../../internal/agent-ui-uris.ts';
export { assertValidMcpAppResourceMeta } from '../../internal/mcp-app-meta.ts';
export {
  type AppDescriptorContribution,
  type DescriptorJsonSchema,
  type DescriptorSchema,
  type DescriptorTabSpec,
  type DescriptorTarget,
  INSPECTOR_SECTIONS_TARGET,
  NS_UI_KEY,
  NS_UI_WIDGET_HINTS,
  type NsUiFieldHints,
  type NsUiWidgetHint,
  readNsUiFieldHints,
} from './descriptor.ts';
export {
  assertNoUnredactedMetadataSecrets,
  createRedactedSecretHandle,
  isRedactedSecretHandle,
  REDACTED_SECRET_SENTINEL,
  type RedactedSecretHandle,
  SECRET_FIELD_SUBMISSION_MODES,
  type SecretFieldSubmission,
  snapshotRedactedSecretHandle,
} from './secrets.ts';
export {
  type FrontendPluginCatalog,
  type FrontendPluginCatalogEntry,
  PLUGIN_HEALTH_STATUSES,
  type PluginHealthStatus,
} from './catalog.ts';
export type {
  PortableHandlerResult,
  PortableRouteDataContext,
  PortableRouteLoader,
} from './loaders.ts';
export {
  type AppDescriptorInput,
  defineAppDescriptor,
  defineFrontend,
  type FrontendDefinition,
} from './define.ts';
