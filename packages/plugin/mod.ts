/**
 * @module @netscript/plugin
 *
 * Plugin definition DSL and diagnostics for NetScript plugin packages.
 *
 * The root entrypoint is the plugin authoring contract. Host tooling, CLI
 * integration, SDK discovery, adapters, and fixtures live on subpaths:
 * `@netscript/plugin/config`, `@netscript/plugin/cli`,
 * `@netscript/plugin/protocol`, `@netscript/plugin/sdk`, and
 * `@netscript/plugin/testing`.
 *
 * @example Define a plugin
 * ```ts
 * import { definePlugin, inspectPlugin } from "@netscript/plugin";
 *
 * const plugin = definePlugin("@example/plugin", "0.0.1-alpha.0").build();
 *
 * console.log(inspectPlugin(plugin).summary);
 * ```
 */

export {
  definePlugin,
  evaluateDatabaseSpaceCondition,
  resolveDatabaseSpaceDialectBinding,
} from './src/config/mod.ts';
export { PLUGIN_TYPES } from './src/config/mod.ts';
export type {
  BackgroundProcessorContribution,
  ContractVersionContribution,
  ContributionInput,
  DatabaseSpaceCondition,
  DatabaseSpaceContribution,
  DatabaseSpaceDialect,
  DatabaseSpaceDialectBinding,
  DatabaseSpaceModuleRef,
  DatabaseSpaceRequirement,
  DbSchemaContribution,
  DependencyContext,
  E2eContribution,
  MigrationContribution,
  PluginBuilder,
  PluginBuilderState,
  PluginContributions,
  PluginDependencies,
  PluginLifecycleHooks,
  PluginManifest,
  PluginManifestParser,
  PluginMetadata,
  PluginMetadataValue,
  PluginType,
  RuntimeConfigTopicContribution,
  SdkClientContributionReference,
  ServiceContribution,
  SpaceRoleGrant,
  StreamTopicContribution,
  TelemetryContribution,
} from './src/config/mod.ts';
export type { PluginContext, PluginLogger } from './src/domain/mod.ts';
export type { Principal, ServiceHandlerContext } from '@netscript/service';
export {
  DuplicatePluginError,
  PluginCompositionError,
  PluginError,
  PluginValidationError,
} from './src/domain/mod.ts';
export type {
  PluginCompositionDiagnostic,
  PluginCompositionDiagnosticCode,
} from './src/domain/mod.ts';
export { PluginContribution } from './src/abstracts/mod.ts';
export type { ContributionAxis } from './src/abstracts/mod.ts';
export {
  assertSuccessfulProbe,
  inspectPlugin,
  joinProbeUrl,
  normalizeProbePath,
  resolveProbeUrl,
  runPluginVerificationCli,
  summarizeResponse,
  verifyPlugin,
} from './src/diagnostics/mod.ts';
export type {
  ExpectedAspire,
  ExpectedContractVersion,
  ExpectedDatabaseSpace,
  ExpectedDbSchema,
  ExpectedDependency,
  ExpectedE2eGate,
  ExpectedHelper,
  ExpectedNamed,
  ExpectedRuntimeConfigTopic,
  ExpectedService,
  InspectablePluginManifest,
  InspectablePluginRegistry,
  InspectionReport,
  PluginE2eGate,
  PluginExpectations,
  PluginVerificationResult,
  ProbeHttpResult,
  ResolveProbeUrlOptions,
  VerifiableContractContribution,
  VerifiableContributions,
  VerifiableDatabaseSpaceContribution,
  VerifiableDbSchemaContribution,
  VerifiableE2eContribution,
  VerifiableNamedContribution,
  VerifiablePluginManifest,
  VerifiableRuntimeConfigContribution,
} from './src/diagnostics/mod.ts';
export {
  parsePluginManifest,
  PLUGIN_MANIFEST_SCHEMA_VERSION,
  PluginInstallerManifestSchema,
} from './src/protocol/mod.ts';
export type {
  AppTarget,
  FrontendContributionPointer,
  FrontendFramework,
  PluginInstallerManifest,
  PluginInstallerManifestSchemaIssue,
  PluginInstallerManifestValidator,
  PluginManifestCapabilities,
  PluginManifestLinking,
  PluginManifestLinkingConsumers,
  PluginManifestOfficialSource,
  PluginManifestParseError,
  PluginManifestParseIssue,
  PluginManifestParseResult,
  PluginManifestPostScript,
  PluginManifestProvider,
  PluginManifestScaffolder,
  PluginScaffoldEntrypoint,
  PluginScaffolderRequiredPermissions,
  ScaffolderContext,
  ScaffoldResult,
} from './src/protocol/mod.ts';
