/**
 * Database-driven, tenant-scoped server query cache invalidation for `@netscript/sdk`.
 *
 * Combines monotonic 64-bit PostgreSQL LSN watermarks (encoded as fixed-width 16-char
 * lowercase hex strings for exact Lua 5.1 comparison in Redis and Garnet), per-prefix
 * generation fencing on in-flight loads, `@netscript/kv/singleflight` stampede coalescing,
 * durable pending-invalidation recovery across cache store outages, and zero static
 * `ioredis` or `node:*` imports.
 *
 * @example
 * ```ts
 * import {
 *   createDbCacheCoordinator,
 *   createMemoryDbCacheGenerationStore,
 *   defineDbCacheRegistry,
 * } from '@netscript/sdk/cache/db-invalidation';
 *
 * const registry = defineDbCacheRegistry([
 *   { target: 'main', space: 'orders', entity: 'orders', scope: 'tenant' },
 * ]);
 * const coordinator = createDbCacheCoordinator({
 *   registry,
 *   generationStore: createMemoryDbCacheGenerationStore(),
 * });
 * const value = await coordinator.read({
 *   target: 'main',
 *   space: 'orders',
 *   entity: 'orders',
 *   tenantId: 't_1',
 *   queryKey: ['orders', 'list'],
 *   loader: () => Promise.resolve(['ord_1']),
 * });
 * void value;
 * ```
 * @module
 */

export {
  buildDbCachePrefix,
  buildDbCacheQueryKey,
  compareWatermarks,
  defineDbCacheRegistry,
  encodeMonotonicWatermark,
} from './db-invalidation-core.ts';
export type {
  DbCacheCommitInput,
  DbCacheCoordinator,
  DbCacheCoordinatorOptions,
  DbCacheGenerationStore,
  DbCacheRegistry,
  DbCacheRegistryEntry,
  DbCacheScope,
  PendingInvalidationRecord,
  PendingInvalidationStorePort,
  RedisEvalClient,
} from './db-invalidation-core.ts';
export {
  createMemoryDbCacheGenerationStore,
  createRedisDbCacheGenerationStore,
} from './db-invalidation-stores.ts';
export { createDbCacheCoordinator } from './db-invalidation-coordinator.ts';
