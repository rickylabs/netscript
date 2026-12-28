/**
 * Internal query-factory implementation.
 *
 * @module
 */

import { getServiceClientContributionRuntime } from '../internal/client-contributions/cache-policy.ts';
import {
  createActionOptions,
  invokeClientProcedureWithOptions,
  requestContext,
} from './action-options.ts';
import { createActionQueryKey } from '../ports/query-key.ts';
import type { ProcedureInput, ProcedureOutput, QueryFactory } from '../ports/query-factory.ts';
import type {
  ContractLike,
  ContractProcedureNames,
  ServiceClient,
  ServiceClientContext,
} from '../ports/service-client.ts';
import type { FactoryConfig } from '../ports/query-factory.ts';
import type { SdkClientServerKeySuffix } from '../ports/query-key.ts';
import type { QueryParams } from '../ports/query-options.ts';
import { getCacheProvider, hasCacheProvider } from '../cache/cache-provider.ts';
import { DEFAULT_QUERY_CACHE_TIME, DEFAULT_QUERY_STALE_TIME } from '../cache/defaults.ts';

/**
 * Create a query factory for an oRPC contract.
 *
 * @param resource - Resource name such as `users` or `orders`.
 * @param contract - oRPC contract used for action discovery and typing.
 * @param client - Typed service client for the contract.
 * @param defaultOptions - Default cache policy for generated actions.
 * @returns Resource-scoped query helpers.
 */
export function createQueryFactory<
  TContract extends ContractLike,
  TContext extends object = ServiceClientContext,
  TKeySuffix extends SdkClientServerKeySuffix = readonly [],
>(
  resource: string,
  contract: TContract,
  client: FactoryConfig<TContract, TContext, TKeySuffix>['client'],
  defaultOptions: QueryParams = {},
): QueryFactory<TContract, TContext, TKeySuffix> {
  const contributionRuntime = getServiceClientContributionRuntime(client);
  if (contributionRuntime?.directOnly) {
    throw new TypeError(
      'A direct-only client cannot use shared query caches. Use createDirectQueryFactory() from @netscript/sdk/query',
    );
  }
  const {
    staleTime: defaultStaleTime = DEFAULT_QUERY_STALE_TIME,
    cacheTime: defaultCacheTime = DEFAULT_QUERY_CACHE_TIME,
    revalidateOnStale: defaultRevalidateOnStale = true,
    preferFreshOnStale: defaultPreferFreshOnStale = false,
  } = defaultOptions;

  const factory: Record<string, unknown> = {
    resource,
    invalidate: async (): Promise<void> => {
      await getCacheProvider().invalidateQueries([resource], `${resource}.all`);
    },
  };

  const actionNames = Object.keys(contract) as Array<ContractProcedureNames<TContract>>;

  for (const action of actionNames) {
    const operationId = `${resource}.${String(action)}`;
    const partition = (options: unknown) =>
      contributionRuntime?.partition([action], requestContext(options)) ?? {
        serverSuffix: [],
        querySuffix: [],
      };
    const actionMethod = async (
      props: ProcedureInput<TContract, typeof action>,
      options: QueryParams = {},
    ): Promise<ProcedureOutput<TContract, typeof action>> => {
      const {
        staleTime = defaultStaleTime,
        cacheTime = defaultCacheTime,
        revalidateOnStale = defaultRevalidateOnStale,
        preferFreshOnStale = defaultPreferFreshOnStale,
      } = options;

      return await getCacheProvider().query(
        createActionQueryKey(resource, action, props, partition(options).serverSuffix),
        {
          staleTime,
          cacheTime,
          revalidateOnStale,
          preferFreshOnStale,
          operationId,
          queryFn: () => invokeClientProcedureWithOptions(client, action, props, options),
        },
      );
    };

    actionMethod.invalidate = async (): Promise<void> => {
      await getCacheProvider().invalidateQueries([resource, action], operationId);
    };

    actionMethod.key = (
      props: ProcedureInput<TContract, typeof action>,
      ...request: readonly unknown[]
    ) => {
      return createActionQueryKey(
        resource,
        action,
        props,
        partition(request[0]).serverSuffix,
      );
    };

    actionMethod.prefetch = (
      props: ProcedureInput<TContract, typeof action>,
      options: QueryParams = {},
    ): void => {
      const {
        staleTime = defaultStaleTime,
        cacheTime = defaultCacheTime,
        revalidateOnStale = defaultRevalidateOnStale,
        preferFreshOnStale = defaultPreferFreshOnStale,
      } = options;

      void getCacheProvider().prefetch(
        createActionQueryKey(resource, action, props, partition(options).serverSuffix),
        {
          staleTime,
          cacheTime,
          revalidateOnStale,
          preferFreshOnStale,
          operationId,
          queryFn: () => invokeClientProcedureWithOptions(client, action, props, options),
        },
      );
    };

    actionMethod.getCachedData = async (
      props: ProcedureInput<TContract, typeof action>,
      ...request: readonly unknown[]
    ): Promise<ProcedureOutput<TContract, typeof action> | null> => {
      return await getCacheProvider().getCachedData(
        createActionQueryKey(resource, action, props, partition(request[0]).serverSuffix),
        operationId,
      );
    };

    actionMethod.getCachedEntry = async (
      props: ProcedureInput<TContract, typeof action>,
      ...request: readonly unknown[]
    ) => {
      return await getCacheProvider().getCachedEntry(
        createActionQueryKey(resource, action, props, partition(request[0]).serverSuffix),
        operationId,
      );
    };

    Object.assign(
      actionMethod,
      createActionOptions<
        ProcedureInput<TContract, typeof action>,
        ProcedureOutput<TContract, typeof action>
      >({
        resource,
        action,
        staleTime: defaultStaleTime,
        querySuffix: (options) => partition(options).querySuffix,
        query: (props, options) =>
          hasCacheProvider()
            ? actionMethod(props, options)
            : invokeClientProcedureWithOptions(client, action, props, options),
        mutate: (props, options) =>
          invokeClientProcedureWithOptions(client, action, props, options),
      }),
    );

    factory[action] = actionMethod;
  }

  return factory as QueryFactory<TContract, TContext, TKeySuffix>;
}

/**
 * Create multiple query factories at once.
 *
 * Each factory preserves its client's contribution context. Required context
 * must be supplied to action calls and to `queryOptions(input, { context })`,
 * using the same request-options contract as `defineServices()`.
 * Optional contribution context may still be omitted.
 *
 * @param factories - Resource-to-config mapping.
 * @returns Resource-to-query-factory mapping.
 */
export function createQueryFactories<
  const TFactories extends Record<string, {
    contract: ContractLike;
    client: unknown;
    options?: QueryParams;
  }>,
>(
  factories:
    & TFactories
    & {
      [K in keyof TFactories]: TFactories[K] extends
        { contract: infer TContract extends ContractLike } ? {
          contract: TContract;
          client: TFactories[K]['client'] extends ServiceClient<TContract, infer TContext>
            ? ServiceClient<TContract, TContext>
            : never;
          options?: QueryParams;
        }
        : never;
    },
): {
  [K in keyof TFactories]: TFactories[K] extends { contract: infer TContract extends ContractLike }
    ? TFactories[K]['client'] extends ServiceClient<TContract, infer TContext>
      ? QueryFactory<TContract, TContext>
    : never
    : never;
} {
  const result: Record<string, unknown> = {};

  for (const [resource, config] of Object.entries(factories)) {
    result[resource] = createQueryFactory(resource, config.contract, config.client, config.options);
  }

  return result as {
    [K in keyof TFactories]: TFactories[K] extends
      { contract: infer TContract extends ContractLike }
      ? TFactories[K]['client'] extends ServiceClient<TContract, infer TContext>
        ? QueryFactory<TContract, TContext>
      : never
      : never;
  };
}
