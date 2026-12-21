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

/** Associate the client's cache policy with its lifetime. */
export function registerServiceClientContributionRuntime(
  client: object,
  runtime: ServiceClientContributionRuntime,
): void {
  contributionRuntimeByClient.set(client, runtime);
}

/** Read contribution cache policy for a client created by this package. */
export function getServiceClientContributionRuntime(
  client: object,
): ServiceClientContributionRuntime | undefined {
  return contributionRuntimeByClient.get(client);
}
