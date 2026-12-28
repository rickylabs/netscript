/**
 * Query factory for clients whose answers must not enter the server cache.
 *
 * @module
 */

import { DEFAULT_QUERY_STALE_TIME } from '../cache/defaults.ts';
import {
  getServiceClientContributionRuntime,
  isCachePartitionValue,
} from '../internal/client-contributions/cache-policy.ts';
import type {
  DirectQueryFactory,
  DirectQueryFactoryOptions,
  ProcedureInput,
  ProcedureOutput,
} from '../ports/query-factory.ts';
import type {
  ContractLike,
  ContractProcedureNames,
  ServiceClient,
  ServiceClientContext,
} from '../ports/service-client.ts';
import {
  createActionOptions,
  invokeClientProcedureWithOptions,
  requestContext,
} from './action-options.ts';

/**
 * Create TanStack Query helpers for one signed-in principal, without the server cache.
 *
 * Use it with a client that has a `direct-only` contribution, a `cookieJar` or
 * `credentials: 'include'`. Every call and every query function goes to the service client, also
 * when the process has a cache provider. The scope is part of each query and mutation key, so
 * principals that share a `QueryClient` never read each other's entries. Create one factory per
 * principal: per request on the server, per signed-in user in the browser.
 *
 * @example
 * ```ts
 * import { oc } from '@orpc/contract';
 * import { z } from 'zod';
 * import { createServiceClient } from '@netscript/sdk/client';
 * import { createDirectQueryFactory } from '@netscript/sdk/query';
 *
 * const membersContract = {
 *   list: oc.input(z.object({ limit: z.number() })).output(z.array(z.string())),
 * };
 * const membersClient = createServiceClient({
 *   contract: membersContract,
 *   serviceName: 'members',
 *   transportPolicy: { credentials: 'include' },
 * });
 *
 * export const membersFor = (userId: string) =>
 *   createDirectQueryFactory('members', membersContract, membersClient, { scope: userId });
 *
 * const options = membersFor('user-7').list.queryOptions({ limit: 20 });
 * ```
 *
 * @param resource - Resource name at the start of every key.
 * @param contract - oRPC contract used for action discovery and typing.
 * @param client - Typed service client for the contract.
 * @param options - Scope of the answers and default freshness window.
 * @returns Helpers per action, without server-cache methods.
 * @throws {TypeError} When the scope is not 1 to 64 printable ASCII characters.
 */
export function createDirectQueryFactory<
  TContract extends ContractLike,
  TContext extends object = ServiceClientContext,
>(
  resource: string,
  contract: TContract,
  client: ServiceClient<TContract, TContext>,
  options: DirectQueryFactoryOptions,
): DirectQueryFactory<TContract, TContext> {
  const { scope, staleTime = DEFAULT_QUERY_STALE_TIME } = options;
  if (!isCachePartitionValue(scope)) {
    throw new TypeError(
      'createDirectQueryFactory() needs a scope of 1 to 64 printable ASCII characters that names the signed-in principal',
    );
  }
  const runtime = getServiceClientContributionRuntime(client);
  const factory: Record<string, unknown> = { resource };

  for (const action of Object.keys(contract) as Array<ContractProcedureNames<TContract>>) {
    const call = (
      input: ProcedureInput<TContract, typeof action>,
      request?: unknown,
    ): Promise<ProcedureOutput<TContract, typeof action>> =>
      invokeClientProcedureWithOptions(client, action, input, request);

    factory[action] = Object.assign(
      call,
      createActionOptions<
        ProcedureInput<TContract, typeof action>,
        ProcedureOutput<TContract, typeof action>
      >({
        resource,
        action,
        scope,
        staleTime,
        querySuffix: (request) =>
          runtime?.partition([action], requestContext(request)).querySuffix ?? [],
        query: call,
        mutate: call,
      }),
    );
  }

  return factory as DirectQueryFactory<TContract, TContext>;
}
