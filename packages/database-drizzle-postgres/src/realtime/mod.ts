/**
 * PostgreSQL 18 Drizzle Realtime runtime (`drizzle-pulse/embedded`), logical WAL
 * `DbCdcPort` (`drizzle-orm/postgres/cdc`), coalesced `REFRESH MATERIALIZED VIEW CONCURRENTLY`
 * coordinator, and multi-sink ack-gated fan-out helpers.
 *
 * @example
 * ```ts
 * import { defineCdcStreamProjection } from '@netscript/database-drizzle-postgres/realtime';
 * const projection = defineCdcStreamProjection({
 *   space: 'orders',
 *   name: 'live',
 *   tables: [{ table: 'orders', pkColumns: ['tenant_id', 'id'], tenantColumn: 'tenant_id' }],
 *   fields: ['id', 'tenant_id', 'status'],
 *   routingKey: (row) => `tenant:${String(row.tenant_id ?? '')}:orders`,
 * });
 * ```
 * @module
 */

export { createEmbeddedRealtime, defineRealtimeQueries } from './embedded.ts';
export { defineCdcStreamProjection, verifyCdcPrerequisites } from './projection.ts';
export { createPostgresCdcPort } from './cdc-port.ts';
export {
  createMaterializedViewRefresher,
  ensureMaterializedViewWatermarkTable,
} from './materialized-view.ts';
export { createCdcFanoutDeliverer } from './fanout.ts';
export { makeRealtimeIdempotencyKey } from './standard-schema.ts';
export type {
  CdcDurableSink,
  CdcProjectedChange,
  CdcStreamProjection,
  CdcStreamProjectionOptions,
  EmbeddedRealtimeRuntime,
  MaterializedViewRefresher,
  PostgresCdcPortOptions,
  PostgresCdcPreflightReport,
  RealtimeCollection,
  RealtimeEvent,
  RealtimeQueryConfig,
} from './types.ts';
