/**
 * Service composition preset for the SDK one-liner path.
 *
 * @module
 */

import { createServiceClient } from '../client/service-client.ts';
import { getServiceClientContributionRuntime } from '../internal/client-contributions/cache-policy.ts';
import { createQueryFactory } from '../query/query-factory.ts';
import { createServiceQueryUtils } from '../query-client/create-service-query-utils.ts';
import type { QueryFactory } from '../ports/query-factory.ts';
import type { SdkClientServerKeySuffix } from '../ports/query-key.ts';
import type { QueryParams } from '../ports/query-options.ts';
import type {
  SdkClientContributionContext,
  ValidateSdkClientContributions,
} from '../ports/sdk-client-contribution.ts';
import type {
  ContractLike,
  CreateServiceClientOptions,
  SdkClientTransportPolicy,
  ServiceClient,
  ServiceClientContext,
  ServiceClientTransport,
  ServiceUrlResolver,
} from '../ports/service-client.ts';
import type { ServiceQueryUtils } from '../ports/service-query-utils.ts';

/**
 * Service definition consumed by `defineServices()`.
 */
export interface DefineServiceConfig<
  TContract extends ContractLike,
  TContributions extends readonly object[] = readonly [],
> {
  /** Contract definition used for client, query, and query-utils inference. */
  contract: TContract;
  /** Service name registered in Aspire / NetScript config; defaults to the map key. */
  serviceName?: string;
  /** Optional router name used for URL path construction. */
  routerName?: string;
  /** Resolved protocol for service discovery. */
  protocol?: CreateServiceClientOptions<TContract>['protocol'];
  /** Base API RPC path. */
  apiPath?: string;
  /** API version segment. */
  apiVersion?: string;
  /**
   * Reserved override for explicit port selection.
   *
   * @deprecated Migrate explicit service addressing to discovery configuration; #1351 owns the
   * transport disposition.
   */
  port?: number;
  /**
   * Reserved request timeout in milliseconds.
   *
   * @deprecated Use an `AbortSignal` for request cancellation; #1351 owns the transport
   * disposition.
   */
  timeout?: number;
  /**
   * Cookies, retries, deadlines, compression and HTTP method of the service's requests.
   *
   * A policy with `cookieJar` or `credentials: 'include'` keeps the client and leaves the service
   * out of `queries` and `queryUtils`.
   */
  transportPolicy?: SdkClientTransportPolicy;
  /** Whether to propagate trace context headers automatically. */
  propagateTraceContext?: boolean;
  /** Resolve the service URL for each call instead of using Aspire discovery. */
  resolveServiceUrl?: ServiceUrlResolver;
  /** Default cache policy for generated query helpers. */
  options?: QueryParams;
  /** First element of each TanStack query key. Defaults to the service map key. */
  queryPrefix?: string;
  /** Serialize query inputs with the same handlers used for hydration. */
  querySerializer?: {
    /** Map each wire name to a handler or disable a built-in with undefined. */
    readonly handlers?: Readonly<
      Record<
        string,
        {
          /** Identify matching domain values. */
          condition(value: unknown): boolean;
          /** Encode a matched value. */
          serialize(value: never): unknown;
          /** Validate and reconstruct a domain value. */
          deserialize(serialized: unknown): unknown;
          /** Skip recursive serialization of the encoded result. */
          readonly isTerminal?: boolean;
        } | undefined
      >
    >;
    /** Omit undefined properties on plain objects. Defaults to true. */
    readonly omitUndefinedProperties?: boolean;
  };
  /** Control the server and browser defaults for live and streamed queries. */
  ssrStreaming?: 'auto' | 'server' | 'client' | false;
  /** Client transport mode. Defaults to `{ kind: 'http' }`. */
  readonly transport?: ServiceClientTransport;
  /** Explicit literal tuple of typed SDK client contributions. */
  contributions?:
    & TContributions
    & ValidateSdkClientContributions<TContributions>;
}

/**
 * Input map accepted by `defineServices()`.
 */
export type DefineServicesConfigMap = Record<
  string,
  DefineServiceConfig<ContractLike, readonly object[]>
>;

/** @internal Extract the contribution tuple from one service config. */
export type ContributionsOf<TConfig> = TConfig extends {
  readonly contributions: infer TContributions extends readonly object[];
} ? TContributions
  : readonly [];

/** @internal Extract the contract from one service config. */
export type ContractOf<TConfig> = TConfig extends {
  readonly contract: infer TContract extends ContractLike;
} ? TContract
  : never;

/** @internal Detect a tuple that forbids generated query helpers. */
export type HasDirectOnly<TContributions extends readonly object[]> = Extract<
  TContributions[number] extends { readonly responseCache: infer TResponseCache } ? TResponseCache
    : never,
  { readonly mode: 'direct-only' }
> extends never ? false
  : true;

/** @internal Collect every value that an option may hold, over all branches of a union. */
export type OptionValueOf<TOptions, TName extends PropertyKey> = TOptions extends unknown
  ? TName extends keyof TOptions ? Exclude<TOptions[TName], undefined> : never
  : never;

/**
 * @internal Detect a transport policy whose answers may depend on cookies. An optional policy and a
 * widened policy type count, because the value may be there at runtime.
 */
export type HasCookiePolicy<TConfig> =
  [OptionValueOf<OptionValueOf<TConfig, 'transportPolicy'>, 'cookieJar'>] extends [never]
    ? 'include' extends OptionValueOf<OptionValueOf<TConfig, 'transportPolicy'>, 'credentials'>
      ? true
    : false
    : true;

/** @internal Detect a tuple that requires cache partitioning. */
export type HasPartitioned<TContributions extends readonly object[]> = Extract<
  TContributions[number] extends { readonly responseCache: infer TResponseCache } ? TResponseCache
    : never,
  { readonly mode: 'partitioned' }
> extends never ? false
  : true;

/** @internal Select the exact server-cache key suffix for a tuple. */
export type ServerKeySuffixOf<TContributions extends readonly object[]> =
  HasPartitioned<TContributions> extends true ? readonly ['$netscript.sdk-context', string]
    : readonly [];

/** @internal Compose the compatibility context with contribution context. */
export type ClientContextOf<TContributions extends readonly object[]> =
  & ServiceClientContext
  & SdkClientContributionContext<TContributions>;

/** @internal Preserve the empty query-utils default when contributions are omitted. */
export type QueryUtilsContextOf<TContributions extends readonly object[]> = TContributions extends
  readonly [] ? Record<never, never>
  : ClientContextOf<TContributions>;

/** @internal Select service keys that permit generated query helpers. */
export type QueryCompatibleServiceKeys<TServices extends DefineServicesConfigMap> = {
  [K in keyof TServices]: true extends
    | HasDirectOnly<Extract<OptionValueOf<TServices[K], 'contributions'>, readonly object[]>>
    | HasCookiePolicy<TServices[K]> ? never
    : K;
}[keyof TServices];

/**
 * Service clients produced by `defineServices()`.
 */
export type DefinedServiceClients<TServices extends DefineServicesConfigMap> = {
  readonly [K in keyof TServices]: ServiceClient<
    ContractOf<TServices[K]>,
    ClientContextOf<ContributionsOf<TServices[K]>>
  >;
};

/**
 * Query factories produced by `defineServices()`.
 */
export type DefinedServiceQueries<TServices extends DefineServicesConfigMap> = {
  readonly [K in QueryCompatibleServiceKeys<TServices>]: QueryFactory<
    ContractOf<TServices[K]>,
    ClientContextOf<ContributionsOf<TServices[K]>>,
    ServerKeySuffixOf<ContributionsOf<TServices[K]>> & SdkClientServerKeySuffix
  >;
};

/**
 * Service query utils produced by `defineServices()`.
 */
export type DefinedServiceQueryUtils<TServices extends DefineServicesConfigMap> = {
  readonly [K in QueryCompatibleServiceKeys<TServices>]: ServiceQueryUtils<
    ContractOf<TServices[K]>,
    QueryUtilsContextOf<ContributionsOf<TServices[K]>>
  >;
};

/**
 * Result object returned by `defineServices()`.
 */
export interface DefinedServices<TServices extends DefineServicesConfigMap> {
  /** Typed service clients for direct oRPC calls. */
  readonly clients: DefinedServiceClients<TServices>;
  /** Cache-aware query factories for server or framework-neutral consumers. */
  readonly queries: DefinedServiceQueries<TServices>;
  /** TanStack Query utilities for frontend consumers. */
  readonly queryUtils: DefinedServiceQueryUtils<TServices>;
}

/**
 * Create SDK clients, query factories, and query utils from a service map.
 */
export function defineServices<const TServices extends DefineServicesConfigMap>(
  services:
    & TServices
    & {
      readonly [K in keyof TServices]: TServices[K] extends {
        readonly contributions: infer TContributions extends readonly object[];
      } ? {
          readonly contributions: TContributions & ValidateSdkClientContributions<TContributions>;
        }
        : Record<never, never>;
    },
): DefinedServices<TServices> {
  const clients: Record<string, unknown> = {};
  const queries: Record<string, unknown> = {};
  const queryUtils: Record<string, unknown> = {};

  for (const [key, config] of Object.entries(services)) {
    // Everything that is not a query option belongs to the client.
    const { options, queryPrefix, querySerializer, ssrStreaming, ...clientOptions } = config;
    const client = createServiceClient({
      ...clientOptions,
      serviceName: clientOptions.serviceName ?? key,
    });

    clients[key] = client;
    if (getServiceClientContributionRuntime(client)?.directOnly) continue;
    queries[key] = createQueryFactory(key, config.contract, client, options);
    queryUtils[key] = createServiceQueryUtils(client, {
      prefix: queryPrefix ?? key,
      serializer: querySerializer,
      ssrStreaming,
    });
  }

  // Object.entries loses the literal key-to-contract relationship; each value
  // is built from the matching config above, so this restores the mapped result.
  return { clients, queries, queryUtils } as DefinedServices<TServices>;
}
