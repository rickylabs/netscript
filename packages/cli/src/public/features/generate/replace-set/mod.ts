/**
 * Public entrypoint for the shared L12 transactional replace-set helper.
 *
 * @module
 */

export {
  type AttributedMissingExport,
  type DiscoveredFrontendEnvelopes,
  type EnvelopeDiscoveryDependencies,
  type GenerateContributionRegistriesResult,
  type LoadedPluginEnvelopes,
  type ReplaceSetCheckInput,
  type ReplaceSetCheckResult,
  type ReplaceSetCheckRunner,
  type ReplaceSetFileOps,
  ReplaceSetSwapError,
  ReplaceSetTypeCheckError,
  type TransactionalFile,
  type TransactionalReplaceSetDependencies,
  type TransactionalReplaceSetHooks,
  type TransactionalReplaceSetOutcome,
  type TransactionalReplaceSetRequest,
  type TransactionalReplaceSetResult,
} from './contracts.ts';
export {
  createDefaultReplaceSetCheckRunner,
  executeTransactionalReplaceSet,
} from './replace-set-transaction.ts';
export {
  discoverInstalledFrontendEnvelopes,
  resolvePluginSubpathSpecifier,
} from './envelope-loader.ts';
export {
  type ContributionRegistryGenerationMode,
  type ContributionRegistryGeneratorDependencies,
  createContributionRegistryGenerator,
  type GenerateContributionRegistries,
  type GenerateContributionRegistriesInput,
} from './emit-all-registries.ts';
