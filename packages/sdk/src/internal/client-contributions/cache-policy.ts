/** Share client cache policy without loading HTTP discovery or server credentials in islands. @module */
import type { SdkClientCachePartition } from './prepared-call.ts';

/** Package-private cache policy attached to an SDK-created service client. */
export interface ServiceClientContributionRuntime {
  readonly directOnly: boolean;
  readonly partition: (
    procedurePath: readonly string[],
    context: Readonly<Record<string, unknown>>,
  ) => SdkClientCachePartition;
}

const contributionRuntimeByClient = new WeakMap<object, ServiceClientContributionRuntime>();

/**
 * Associate the cache policy with the client and with each nested part of it, such as
 * `client.rooms`. oRPC returns the same object for every read of one nested part, so a query
 * factory that receives the part finds the policy of the whole client.
 */
export function registerServiceClientContributionRuntime(
  client: object,
  contract: object,
  runtime: ServiceClientContributionRuntime,
): void {
  contributionRuntimeByClient.set(client, runtime);
  if ('~orpc' in contract) return;
  for (const [name, node] of Object.entries(contract)) {
    if (typeof node !== 'object' || node === null || '~orpc' in node) continue;
    const nested: unknown = Reflect.get(client, name);
    if (typeof nested !== 'function') continue;
    registerServiceClientContributionRuntime(
      nested,
      node,
      Object.freeze({
        directOnly: runtime.directOnly,
        partition: (
          procedurePath: readonly string[],
          context: Readonly<Record<string, unknown>>,
        ) => runtime.partition([name, ...procedurePath], context),
      }),
    );
  }
}

/** Read contribution cache policy for a client created by this package. */
export function getServiceClientContributionRuntime(
  client: object,
): ServiceClientContributionRuntime | undefined {
  return contributionRuntimeByClient.get(client);
}
