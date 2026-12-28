/**
 * Query-factory contracts built on top of service-client contracts.
 *
 * @module
 */

import type { CachedEntry } from './cache-entry.ts';
import type { QueryParams } from './query-options.ts';
import type {
  ActionMutationOptions,
  ActionQueryOptions,
  MutationOptionsResult,
  QueryOptionsWithInitialData,
} from '../query-client/types.ts';
import type { ActionQueryKey, SdkClientServerKeySuffix } from './query-key.ts';
import type {
  ContractLike,
  ContractProcedureNames,
  ProcedureInputFromNode,
  ProcedureMetaFromNode,
  ProcedureOutputFromNode,
  ServiceClient,
  ServiceClientContext,
  ServiceRequestRest,
} from './service-client.ts';

/**
 * Input payload for a contract procedure.
 */
export type ProcedureInput<
  TContract extends ContractLike,
  TAction extends ContractProcedureNames<TContract>,
> = ProcedureInputFromNode<TContract[TAction]>;

/**
 * Output payload for a contract procedure.
 */
export type ProcedureOutput<
  TContract extends ContractLike,
  TAction extends ContractProcedureNames<TContract>,
> = ProcedureOutputFromNode<TContract[TAction]>;

/**
 * Metadata carried by a contract procedure.
 */
export type ProcedureMeta<
  TContract extends ContractLike,
  TAction extends ContractProcedureNames<TContract>,
> = ProcedureMetaFromNode<TContract[TAction]>;

/** @internal Combine action options with the service client's required or optional context. */
export type ActionRequestRest<TBase, TContext extends object> = ServiceRequestRest<TContext> extends
  [options: infer TOptions] ? [options: TBase & TOptions]
  : ServiceRequestRest<TContext> extends [options?: infer TOptions] ? [options?: TBase & TOptions]
  : never;

/**
 * Query helper bound to a specific resource action.
 */
export interface ActionMethod<
  TContract extends ContractLike,
  TAction extends ContractProcedureNames<TContract>,
  TContext extends object = ServiceClientContext,
  TKeySuffix extends SdkClientServerKeySuffix = readonly [],
> {
  /** Procedure metadata marker used only by TypeScript inference. */
  readonly __netscriptProcedureMeta?: ProcedureMeta<TContract, TAction>;

  /**
   * Execute the action with cache-aware query semantics.
   */
  (
    props: ProcedureInput<TContract, TAction>,
    ...request: ActionRequestRest<QueryParams, TContext>
  ): Promise<ProcedureOutput<TContract, TAction>>;

  /** Invalidate all cached queries for this action. */
  invalidate: () => Promise<void>;

  /** Generate the canonical cache key for this action invocation. */
  key: (
    props: ProcedureInput<TContract, TAction>,
    ...request: ServiceRequestRest<TContext>
  ) => ActionQueryKey<TAction, TKeySuffix>;

  /** Prefetch this action in the background. */
  prefetch: (
    props: ProcedureInput<TContract, TAction>,
    ...request: ActionRequestRest<QueryParams, TContext>
  ) => void;

  /** Return cached data without fetching. */
  getCachedData: (
    props: ProcedureInput<TContract, TAction>,
    ...request: ServiceRequestRest<TContext>
  ) => Promise<ProcedureOutput<TContract, TAction> | null>;

  /** Return cached data along with its cache timestamp. */
  getCachedEntry: (
    props: ProcedureInput<TContract, TAction>,
    ...request: ServiceRequestRest<TContext>
  ) => Promise<CachedEntry<ProcedureOutput<TContract, TAction>> | null>;

  // === TanStack Query extensions (RFC 17) ===

  /**
   * Build TanStack query options for this action.
   *
   * The query function shares this action's CacheQuery entry when executed on
   * a server with a registered cache provider. Browser execution calls the
   * typed service client directly.
   */
  queryOptions: (
    props: ProcedureInput<TContract, TAction>,
    ...request: ActionRequestRest<ActionQueryOptions, TContext>
  ) => QueryOptionsWithInitialData<ProcedureOutput<TContract, TAction>>;

  /** TanStack mutationOptions with typed mutationKey and mutationFn. */
  mutationOptions: (
    ...request: ActionRequestRest<ActionMutationOptions, TContext>
  ) => MutationOptionsResult<
    ProcedureOutput<TContract, TAction>,
    ProcedureInput<TContract, TAction>
  >;

  /** Client-side query key for TanStack invalidation (prefix-matchable). */
  clientKey: (
    props?: ProcedureInput<TContract, TAction>,
  ) => readonly unknown[];
}

/**
 * Generated query helpers for a contract resource.
 */
export type QueryFactory<
  TContract extends ContractLike,
  TContext extends object = ServiceClientContext,
  TKeySuffix extends SdkClientServerKeySuffix = readonly [],
> =
  & {
    /** Resource identifier used for cache grouping. */
    resource: string;
    /** Invalidate every cached query for the resource. */
    invalidate: () => Promise<void>;
  }
  & {
    [K in ContractProcedureNames<TContract>]: ActionMethod<TContract, K, TContext, TKeySuffix>;
  };

/** Options of `createDirectQueryFactory()`. */
export interface DirectQueryFactoryOptions {
  /**
   * Stable, non-secret name of the principal that owns the answers, such as a user or account id.
   *
   * It is part of every key and visible in the page and in developer tools: 1 to 256 printable ASCII
   * characters, never a token, a session id or personal data.
   */
  readonly scope: string;
  /** Default freshness window of `queryOptions()` in milliseconds. */
  readonly staleTime?: number;
}

/**
 * Query helper of one action that always calls the service client. It has no server-cache
 * methods.
 */
export interface DirectActionMethod<
  TContract extends ContractLike,
  TAction extends ContractProcedureNames<TContract>,
  TContext extends object = ServiceClientContext,
> {
  /** Procedure metadata marker used only by TypeScript inference. */
  readonly __netscriptProcedureMeta?: ProcedureMeta<TContract, TAction>;

  /** Call the service client. */
  (
    props: ProcedureInput<TContract, TAction>,
    ...request: ServiceRequestRest<TContext>
  ): Promise<ProcedureOutput<TContract, TAction>>;

  /** Build TanStack query options whose key holds the scope and whose function calls the client. */
  queryOptions: (
    props: ProcedureInput<TContract, TAction>,
    ...request: ActionRequestRest<Pick<QueryParams, 'staleTime'>, TContext>
  ) => QueryOptionsWithInitialData<ProcedureOutput<TContract, TAction>>;

  /** Build TanStack mutation options whose key holds the scope. */
  mutationOptions: (
    ...request: ActionRequestRest<ActionMutationOptions, TContext>
  ) => MutationOptionsResult<
    ProcedureOutput<TContract, TAction>,
    ProcedureInput<TContract, TAction>
  >;

  /** Key of the scope's entries of this action. Without input it matches all of them. */
  clientKey: (
    props?: ProcedureInput<TContract, TAction>,
  ) => readonly unknown[];
}

/** Query helpers of a contract resource for one principal, without a server cache. */
export type DirectQueryFactory<
  TContract extends ContractLike,
  TContext extends object = ServiceClientContext,
> =
  & {
    /** Resource identifier at the start of every key. */
    readonly resource: string;
  }
  & {
    readonly [K in ContractProcedureNames<TContract>]: DirectActionMethod<TContract, K, TContext>;
  };

/**
 * Configuration for a single query factory.
 */
export interface FactoryConfig<
  TContract extends ContractLike,
  TContext extends object = ServiceClientContext,
  TKeySuffix extends SdkClientServerKeySuffix = readonly [],
> {
  /** Contract used to discover resource actions. */
  contract: TContract;
  /** Typed service client matching the contract. */
  client: ServiceClient<TContract, TContext>;
  /** Default cache policy for generated action helpers. */
  options?: QueryParams;
  /** Server-cache key suffix selected from contribution cache policy. */
  keySuffix?: TKeySuffix;
}

/**
 * Composite query helper contract used for multi-endpoint aggregations.
 */
export interface CompositeQuery<TProps, TOutput, TKey extends readonly string[]> {
  /**
   * Execute the composite query with cache-aware semantics.
   */
  (props: TProps, options?: QueryParams): Promise<TOutput>;
  /** Invalidate all cached entries under the composite key prefix. */
  invalidate: () => Promise<void>;
  /** Return cached data without fetching. */
  getCachedData: (props: TProps) => Promise<TOutput | null>;
  /** Return cached data with cache timestamp metadata. */
  getCachedEntry: (props: TProps) => Promise<CachedEntry<TOutput> | null>;
  /** Generate the canonical composite query key. */
  key: (props: TProps) => readonly [...TKey, string];
  /** Prefetch the composite query in the background. */
  prefetch: (props: TProps, options?: QueryParams) => void;
}
