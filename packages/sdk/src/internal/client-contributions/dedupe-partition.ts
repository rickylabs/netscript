/**
 * Package-private RFC 0001 deduplication partition key resolver for prepared SDK calls.
 *
 * @module
 */

import type { SdkClientLogicalCall } from './adapter-ports.ts';

/**
 * Resolve the canonical non-secret RFC 0001 partition key used to scope in-flight GET
 * request deduplication.
 *
 * - Returns `null` when coalescing must be disabled (`direct-only` tuple, non-GET call,
 *   `cache: 'no-store'`, signalled call, or an unresolvable/invalid partition).
 * - Returns `''` for zero-contribution or `invariant`-only tuples.
 * - Returns the canonical sorted `JSON.stringify(pairs)` string for valid `partitioned` tuples.
 */
function isNonDedupeExplicitCache(cache: RequestCache | undefined): boolean {
  return cache !== undefined && cache !== 'default' && cache !== 'force-cache';
}

export function resolveSdkClientDedupePartition<TContext extends object>(
  call: SdkClientLogicalCall<TContext>,
  hasDirectOnly: boolean,
  hasPartitioned: boolean,
  resolveServerSuffix: () => readonly [] | readonly ['$netscript.sdk-context', string],
): string | null {
  if (hasDirectOnly) return null;
  if (
    call.transportPolicy.method !== 'GET' ||
    call.transportPolicy.cache === 'no-store' ||
    isNonDedupeExplicitCache(call.context.cache) ||
    call.signal !== undefined
  ) {
    return null;
  }
  if (!hasPartitioned) return '';
  try {
    const suffix = resolveServerSuffix();
    return suffix.length === 2 ? suffix[1] : '';
  } catch {
    // Fail closed on deduplication rather than coalescing across an unresolvable partition.
    return null;
  }
}
