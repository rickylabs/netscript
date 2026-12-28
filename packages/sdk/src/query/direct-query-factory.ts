/**
 * Query factory for clients whose answers must not enter the server cache.
 *
 * @module
 */

import { DEFAULT_QUERY_STALE_TIME } from '../cache/defaults.ts';
import { getServiceClientContributionRuntime } from '../internal/client-contributions/cache-policy.ts';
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

/** 1 to 256 printable ASCII characters, at least one of them not a space. */
const SCOPE_PATTERN = /^(?=.*\S)[\x20-\x7e]{1,256}$/;

function isProcedure(node: unknown): boolean {
  return typeof node === 'object' && node !== null && '~orpc' in node;
}

/**
 * Create TanStack Query helpers for one signed-in principal, without the server cache.
 *
 * Use it with a client that has a `direct-only` contribution, a `cookieJar` or
 * `credentials: 'include'`. Every call and every query function goes to the service client, also
 * when the process has a cache provider. The scope is part of each query and mutation key, so
 * principals that share a `QueryClient` never read each other's entries. Create one factory per
 * principal: per request on the server, per signed-in user in the browser. TanStack Query's abort
 * signal reaches the request.
 *
 * The factory covers the procedures at the first level of the contract. For a nested router, pass
 * the same part of the contract and of the client, such as `contract.rooms` and `client.rooms`.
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
 * @throws {TypeError} When the scope is blank, is not 1 to 256 printable ASCII characters, or when
 * the contract has no procedure at its first level.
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
  // Untyped callers may omit the options.
  const scope: unknown = options?.scope;
  if (typeof scope !== 'string' || !SCOPE_PATTERN.test(scope)) {
    throw new TypeError(
      'createDirectQueryFactory() needs a scope that names the signed-in principal: 1 to 256 printable ASCII characters, not only spaces',
    );
  }
  const { staleTime = DEFAULT_QUERY_STALE_TIME } = options;
  const actions = (Object.keys(contract) as Array<ContractProcedureNames<TContract>>)
    .filter((action) => isProcedure(Reflect.get(contract, action)));
  if (actions.length === 0) {
    throw new TypeError(
      'createDirectQueryFactory() found no procedure at the first level of the contract. Pass a nested router with the same part of the client, such as contract.rooms with client.rooms',
    );
  }
  const runtime = getServiceClientContributionRuntime(client);
  const factory: Record<string, unknown> = { resource };

  for (const action of actions) {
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
        query: (input, request, context) =>
          invokeClientProcedureWithOptions(client, action, input, request, context?.signal),
        mutate: call,
      }),
    );
  }

  return factory as DirectQueryFactory<TContract, TContext>;
}
