/**
 * Package-private RFC 0001 partition-aware wrapper over oRPC's `DedupeRequestsPlugin`.
 *
 * Scopes in-flight `GET` request deduplication to `(cacheGroup, partitionKey)` so concurrent
 * unsignalled `GET` calls from distinct RFC 0001 response-cache partitions never coalesce even
 * when their prepared wire headers are identical, while preserving safe same-partition
 * coalescing and bypassing deduplication for `cache: 'no-store'`, signalled, and `direct-only`
 * calls.
 *
 * @module
 */

import {
  type ClientRetryPluginContext,
  DedupeRequestsPlugin,
  type DedupeRequestsPluginGroup,
} from '@orpc/client/plugins';
import type {
  StandardLinkClientInterceptorOptions,
  StandardLinkOptions,
  StandardLinkPlugin,
} from '@orpc/client/standard';
import type { PreparedSdkClientCall } from './client-contributions/adapter-ports.ts';
import type { StableV1TransportContext } from './client-contributions/stable-v1-adapter.ts';
import type { ResolvedTransportCacheGroup, ResolvedTransportPolicy } from './transport-policy.ts';

type FetchDedupeContext = StableV1TransportContext<object> & ClientRetryPluginContext;

type FetchDedupeInterceptor = NonNullable<
  StandardLinkOptions<FetchDedupeContext>['clientInterceptors']
>[number];

interface ActivePartitionBucket {
  readonly interceptor: FetchDedupeInterceptor;
  inFlight: number;
}

/** Options for creating the package-private partition-aware GET deduplication plugin. */
export interface PartitionedDedupePluginOptions {
  readonly transportPolicy: ResolvedTransportPolicy;
  readonly resolvePreparedCall: (
    options: StandardLinkClientInterceptorOptions<FetchDedupeContext>,
  ) => PreparedSdkClientCall<object>;
}

function adaptCacheGroup(
  group: ResolvedTransportCacheGroup<'force-cache'> | ResolvedTransportCacheGroup<'default'>,
  resolvePreparedCall: (
    options: StandardLinkClientInterceptorOptions<FetchDedupeContext>,
  ) => PreparedSdkClientCall<object>,
): DedupeRequestsPluginGroup<FetchDedupeContext> {
  return Object.freeze({
    condition: (options: StandardLinkClientInterceptorOptions<FetchDedupeContext>): boolean =>
      group.condition(resolvePreparedCall(options).call.transportPolicy),
    context: group.context,
  });
}

/**
 * Create a `StandardLinkPlugin` that keys oRPC `DedupeRequestsPlugin` queues by canonical
 * RFC 0001 response-cache partition and evicts idle partition buckets as soon as in-flight
 * calls settle.
 */
export function createPartitionedDedupePlugin({
  transportPolicy,
  resolvePreparedCall,
}: PartitionedDedupePluginOptions): StandardLinkPlugin<FetchDedupeContext> {
  const [forceCacheGroup, defaultCacheGroup] = transportPolicy.cacheGroups;
  const adaptedGroups: readonly [
    DedupeRequestsPluginGroup<FetchDedupeContext>,
    DedupeRequestsPluginGroup<FetchDedupeContext>,
  ] = [
    adaptCacheGroup(forceCacheGroup, resolvePreparedCall),
    adaptCacheGroup(defaultCacheGroup, resolvePreparedCall),
  ];

  return {
    // Match upstream DedupeRequestsPlugin order so deduplication runs before any batch plugin.
    order: 4_000_000,
    init(linkOptions: StandardLinkOptions<FetchDedupeContext>): void {
      const activeBuckets = new Map<string, ActivePartitionBucket>();
      linkOptions.clientInterceptors ??= [];
      linkOptions.clientInterceptors.push((interceptorOptions) => {
        const prepared = resolvePreparedCall(interceptorOptions);
        const callPolicy = prepared.call.transportPolicy;

        const explicitCache = prepared.call.context.cache;
        const hasNonDedupeExplicitCache = explicitCache !== undefined &&
          explicitCache !== 'default' &&
          explicitCache !== 'force-cache';

        if (
          !transportPolicy.dedupePredicate(callPolicy) ||
          hasNonDedupeExplicitCache ||
          prepared.call.signal !== undefined ||
          interceptorOptions.request.signal !== undefined ||
          prepared.dedupePartition === null
        ) {
          return interceptorOptions.next();
        }

        const partitionKey = prepared.dedupePartition ?? '';
        let bucket = activeBuckets.get(partitionKey);
        if (bucket === undefined) {
          const innerInterceptors: FetchDedupeInterceptor[] = [];
          const plugin = new DedupeRequestsPlugin<FetchDedupeContext>({
            filter: () => true,
            groups: adaptedGroups,
          });
          plugin.init({ clientInterceptors: innerInterceptors });
          const interceptor = innerInterceptors[0];
          if (interceptor === undefined) {
            return interceptorOptions.next();
          }
          bucket = { interceptor, inFlight: 0 };
          activeBuckets.set(partitionKey, bucket);
        }

        const currentBucket = bucket;
        currentBucket.inFlight += 1;
        const release = (): void => {
          currentBucket.inFlight -= 1;
          if (
            currentBucket.inFlight === 0 &&
            activeBuckets.get(partitionKey) === currentBucket
          ) {
            activeBuckets.delete(partitionKey);
          }
        };

        try {
          return Promise.resolve(currentBucket.interceptor(interceptorOptions)).finally(release);
        } catch (error) {
          release();
          throw error;
        }
      });
    },
  };
}
