/**
 * Package-private RFC 0001 partition-aware wrapper over oRPC's `DedupeLinkPlugin`.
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
  DedupeLinkPlugin,
  type DedupeLinkPluginGroup,
  type RetryLinkPluginContext,
} from '@orpc/client/plugins';
import type {
  StandardLinkPlugin,
  StandardLinkTransportInterceptorOptions,
} from '@orpc/client/standard';
import type { PreparedSdkClientCall } from './client-contributions/adapter-ports.ts';
import {
  stableV1PreparedCall,
  type StableV1TransportContext,
} from './client-contributions/stable-v1-adapter.ts';
import type { ResolvedTransportCacheGroup, ResolvedTransportPolicy } from './transport-policy.ts';

type FetchDedupeContext = StableV1TransportContext<object> & RetryLinkPluginContext;

/** Options for creating the package-private partition-aware GET deduplication plugin. */
export interface PartitionedDedupePluginOptions {
  readonly transportPolicy: ResolvedTransportPolicy;
  readonly resolvePreparedCall: (
    options: StandardLinkTransportInterceptorOptions<FetchDedupeContext>,
  ) => PreparedSdkClientCall<object>;
}

function adaptCacheGroup(
  group: ResolvedTransportCacheGroup<'force-cache'> | ResolvedTransportCacheGroup<'default'>,
  resolvePreparedCall: (
    options: StandardLinkTransportInterceptorOptions<FetchDedupeContext>,
  ) => PreparedSdkClientCall<object>,
): DedupeLinkPluginGroup<FetchDedupeContext> {
  return Object.freeze({
    condition: (options: StandardLinkTransportInterceptorOptions<FetchDedupeContext>): boolean =>
      group.condition(resolvePreparedCall(options).call.transportPolicy),
    // The transport resolves the origin after deduplication. Retain the prepared
    // descriptor from this group, without merging unrelated callers' contexts.
    context: (
      [first]: [
        StandardLinkTransportInterceptorOptions<FetchDedupeContext>,
        ...StandardLinkTransportInterceptorOptions<FetchDedupeContext>[],
      ],
    ) => ({ ...group.context, [stableV1PreparedCall]: resolvePreparedCall(first) }),
  });
}

/** Deduplicate only within one origin, cache policy and response-cache partition. */
export function createPartitionedDedupePlugin({
  transportPolicy,
  resolvePreparedCall,
}: PartitionedDedupePluginOptions): StandardLinkPlugin<FetchDedupeContext> {
  const [forceCacheGroup, defaultCacheGroup] = transportPolicy.cacheGroups;
  return new DedupeLinkPlugin<FetchDedupeContext>({
    groups: [
      adaptCacheGroup(forceCacheGroup, resolvePreparedCall),
      adaptCacheGroup(defaultCacheGroup, resolvePreparedCall),
    ],
    scope(options) {
      const prepared = resolvePreparedCall(options);
      return JSON.stringify([prepared.call.transport.origin.origin, prepared.dedupePartition]);
    },
    filter(options) {
      const prepared = resolvePreparedCall(options);
      const cache = prepared.call.context.cache;
      return options.request.method === 'GET' &&
        transportPolicy.dedupePredicate(prepared.call.transportPolicy) &&
        (cache === undefined || cache === 'default' || cache === 'force-cache') &&
        prepared.call.signal === undefined &&
        options.request.signal === undefined &&
        prepared.dedupePartition !== null;
    },
  });
}
