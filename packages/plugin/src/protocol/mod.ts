/**
 * Published plugin installer protocol for static manifest validation and scaffolders.
 *
 * @module
 */

export {
  parsePluginManifest,
  PLUGIN_MANIFEST_SCHEMA_VERSION,
  PluginInstallerManifestSchema,
} from './manifest.ts';
export { validateFrontendPointerAtGenerateTime } from './frontend-pointer.ts';
export type {
  FrontendContributionPointer,
  FrontendFramework,
  FrontendPointerValidationResult,
} from './frontend-pointer.ts';
export type {
  PluginDatabaseRequirement,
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
  PluginScaffolderRequiredPermissions,
} from './manifest.ts';
export type {
  AppTarget,
  PluginScaffoldEntrypoint,
  ScaffolderContext,
  ScaffoldResult,
} from './scaffolder.ts';
export type { PluginLogger } from '../domain/mod.ts';
