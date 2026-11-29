/**
 * `@netscript/sdk/ports` package-owned structural contracts.
 *
 * Ports define the SDK's public type vocabulary without re-exporting upstream
 * implementation types. They cover cache stores and entries, service-client
 * contract inference, query factories, TanStack Query client width,
 * service-query utils, discovery metadata, and the versioned client-contribution
 * contract for typed per-call context, owned HTTP headers, and cache safety.
 *
 * Import this subpath when another NetScript package needs to accept or return
 * SDK-compatible shapes without depending on concrete adapters. Runtime
 * factories live in the focused `client`, `query`, `query-client`, `cache`, and
 * `collections` subpaths.
 *
 * @module
 */

export type { CachedEntry, CacheEntry } from './cache-entry.ts';
export { isCacheEntryStale, toCachedEntry } from './cache-entry.ts';
export type { CacheKey, CacheStore, CacheStoreEntry } from './cache-store.ts';
export type {
  CacheInvalidationReport,
  CacheInvalidationTopologyReport,
  CacheLookupReport,
  CacheProviderDescriptor,
  CacheReadTopologyReport,
  CacheTopologyOutcome,
  CacheTopologyTier,
  CacheWriteReport,
  CacheWriteTopologyReport,
} from './cache-topology.ts';
export type {
  ActionMethod,
  ActionRequestRest,
  CompositeQuery,
  FactoryConfig,
  ProcedureInput,
  ProcedureMeta,
  ProcedureOutput,
  QueryFactory,
} from './query-factory.ts';
export type {
  ActionQueryKey,
  QueryKey,
  QueryKeyPart,
  SdkClientServerKeySuffix,
} from './query-key.ts';
export { createActionQueryKey, serializeQueryKeyInput } from './query-key.ts';
export type { CacheQueryOptions, QueryParams } from './query-options.ts';
export type {
  SdkClientCachePartitionOptions,
  SdkClientContextDeclaration,
  SdkClientContribution,
  SdkClientContributionContext,
  SdkClientContributionId,
  SdkClientContributionProtocol,
  SdkClientPrepareOptions,
  SdkClientProcedureDescriptor,
  SdkClientRequestPatch,
  SdkClientResponseCache,
  SdkClientTransportDescriptor,
  ValidateSdkClientContributions,
} from './sdk-client-contribution.ts';
export type {
  QueryClientFetchOptions,
  QueryClientFilters,
  QueryClientPort,
  QueryClientPredicate,
  QueryClientSetOptions,
} from './query-client.ts';
export type {
  ServiceOperationKey,
  ServiceOperationKeyOptions,
  ServiceOperationType,
  ServiceOptionalInputRest,
  ServicePartialInput,
  ServiceProcedureInfiniteOptions,
  ServiceProcedureInfiniteResult,
  ServiceProcedureLiveResult,
  ServiceProcedureMutationOptions,
  ServiceProcedureMutationResult,
  ServiceProcedureQueryOptions,
  ServiceProcedureQueryResult,
  ServiceProcedureQueryUtils,
  ServiceProcedureStreamedOptions,
  ServiceProcedureStreamedResult,
  ServiceQueryClientContext,
  ServiceQueryKeyOptions,
  ServiceQueryUtils,
  ServiceStreamedKeyOptions,
} from './service-query-utils.ts';
export type {
  ActionMutationOptions,
  ActionQueryOptions,
  MutationOptionsResult,
  QueryOptionsWithInitialData,
} from '../query-client/types.ts';
export type {
  ContractLike,
  ContractProcedureLike,
  ContractProcedureMetadata,
  ContractProcedureNames,
  ContractSchema,
  ContractSchemaInput,
  ContractSchemaOutput,
  CreateServiceClientOptions,
  NetScriptProcedureSchemas,
  ProcedureInputFromNode,
  ProcedureMetaFromNode,
  ProcedureOutputFromNode,
  SdkClientHttpMethod,
  SdkClientTransportPolicy,
  SdkClientTransportPolicyMethodOptions,
  ServiceClient,
  ServiceClientArgs,
  ServiceClientContext,
  ServiceClientContract,
  ServiceClientMethod,
  ServiceClientShape,
  ServiceClientTransport,
  ServiceRequestOptions,
  ServiceRequestRest,
  ServiceUrlResolver,
} from './service-client.ts';
