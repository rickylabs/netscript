/**
 * @module @netscript/plugin-workers
 *
 * Public plugin manifest for NetScript background workers.
 */

export { workersPlugin } from './src/public/mod.ts';

export type {
  BackgroundProcessorContribution,
  ContractVersionContribution,
  DatabaseSpaceCondition,
  DatabaseSpaceContribution,
  DatabaseSpaceDialect,
  DatabaseSpaceDialectBinding,
  DatabaseSpaceModuleRef,
  DatabaseSpaceRequirement,
  DbSchemaContribution,
  E2eContribution,
  FrontendContributionPointer,
  FrontendFramework,
  MigrationContribution,
  PluginContext,
  PluginContributions,
  PluginDependencies,
  PluginLifecycleHooks,
  PluginLogger,
  PluginManifest,
  PluginMetadata,
  PluginMetadataValue,
  PluginType,
  RuntimeConfigTopicContribution,
  SdkClientContributionReference,
  ServiceContribution,
  SpaceRoleGrant,
  StreamTopicContribution,
  TelemetryContribution,
} from '@netscript/plugin';
