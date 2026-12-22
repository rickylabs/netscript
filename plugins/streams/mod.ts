/**
 * @module @netscript/plugin-streams
 *
 * NetScript plugin manifest for the Durable Streams development service.
 *
 * @example Load the plugin manifest
 * ```ts
 * import { streamsPlugin } from "@netscript/plugin-streams";
 *
 * console.log(streamsPlugin.name);
 * ```
 */

export {
  type BackgroundProcessorContribution,
  type ContractVersionContribution,
  type DatabaseSpaceCondition,
  type DatabaseSpaceContribution,
  type DatabaseSpaceDialect,
  type DatabaseSpaceDialectBinding,
  type DatabaseSpaceModuleRef,
  type DatabaseSpaceRequirement,
  type DbSchemaContribution,
  defineStreamTopic,
  type E2eContribution,
  type FrontendContributionPointer,
  type FrontendFramework,
  type MigrationContribution,
  PLUGIN_TYPES,
  type PluginContext,
  type PluginContributions,
  type PluginDependencies,
  type PluginLifecycleHooks,
  type PluginLogger,
  type PluginManifest,
  type PluginMetadata,
  type PluginMetadataValue,
  type PluginType,
  type RuntimeConfigTopicContribution,
  type ServiceContribution,
  type SpaceRoleGrant,
  type StreamPayloadSchema,
  streamsPlugin,
  type StreamTopicContribution,
  type StreamTopicDefinition,
  type TelemetryContribution,
} from './src/public/mod.ts';
