import { DbError } from '@netscript/database/contracts';
import type { CdcCommit, CdcDeliveryHandlers } from '@netscript/database/ports/operations';
import type { CdcDurableSink } from './types.ts';

/**
 * Compose multiple durable CDC sinks (for example Durable Streams, cache invalidation,
 * materialized-view refresh, worker enqueue, and trigger dispatch) into a single
 * `CdcDeliveryHandlers` boundary.
 *
 * Resolves strictly when EVERY registered sink reports `{ status: 'delivered' }`.
 * Any `'rejected'`, `'cancelled'`, `'delivery-unknown'` result or thrown error rejects
 * the batch so PostgreSQL logical WAL never advances `confirmed_flush_lsn`.
 *
 * @param options Target identifier and non-empty ordered list of durable sinks.
 * @returns `CdcDeliveryHandlers` suitable for `DbCdcPort.start`.
 * @example
 * ```ts
 * import { createCdcFanoutDeliverer } from '@netscript/database-drizzle-postgres/realtime';
 * const handlers = createCdcFanoutDeliverer({
 *   target: 'main',
 *   sinks: [{ name: 'audit', deliver: async () => ({ status: 'delivered' }) }],
 * });
 * ```
 */
export function createCdcFanoutDeliverer(
  options: Readonly<{
    readonly target: string;
    readonly sinks: readonly CdcDurableSink[];
  }>,
): Readonly<{
  deliver(
    commit: Readonly<{
      readonly checkpoint: string;
      readonly changes: readonly Readonly<{
        readonly space: string;
        readonly eventId: string;
        readonly payload: unknown;
      }>[];
    }>,
  ): Promise<void>;
}> {
  if (!Array.isArray(options.sinks) || options.sinks.length === 0) {
    throw new TypeError('createCdcFanoutDeliverer requires at least one durable sink.');
  }
  const sinks = [...options.sinks];
  const handlers: CdcDeliveryHandlers = {
    async deliver(commit: CdcCommit): Promise<void> {
      for (const sink of sinks) {
        const outcome = await sink.deliver(commit);
        if (!outcome || outcome.status !== 'delivered') {
          throw new DbError('db.connection.unavailable', {
            target: options.target,
            entity: sink.name,
          });
        }
      }
    },
  };
  return handlers;
}
