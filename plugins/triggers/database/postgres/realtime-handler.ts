/**
 * Drizzle Realtime trigger dispatch handler keyed idempotently on `(event.pk, lsn)`.
 *
 * @module
 */

import type {
  TriggerEvent,
  TriggerEventId,
  TriggerId,
} from '@netscript/plugin-triggers-core/domain';
import type {
  TriggerEventStorePort,
  TriggerIdempotencyPort,
} from '@netscript/plugin-triggers-core/ports';
import { startTriggerLeaseRenewal } from '@netscript/plugin-triggers-core/runtime';

const DEFAULT_COMPLETED_TTL_MS = 24 * 60 * 60_000;

/** Minimal Drizzle Realtime row event shape consumed by {@link createRealtimeTriggerHandler}. */
export interface RealtimeTriggerRowEvent {
  /** Row operation kind (`'insert' | 'update' | 'delete'`). */
  readonly op: 'insert' | 'update' | 'delete';
  /** Deterministic primary-key identity emitted by Realtime CDC. */
  readonly pk: string;
  /** Optional post-change row projection. */
  readonly row?: Readonly<Record<string, unknown>>;
  /** Optional pre-change row projection. */
  readonly oldRow?: Readonly<Record<string, unknown>>;
}

/** Options wiring a Drizzle Realtime query event stream into idempotent trigger dispatch. */
export interface RealtimeTriggerHandlerOptions<TEvent extends RealtimeTriggerRowEvent> {
  /** Durable PostgreSQL trigger idempotency port. */
  readonly idempotency: TriggerIdempotencyPort;
  /** Optional durable PostgreSQL trigger event store for audit persistence. */
  readonly eventStore?: TriggerEventStorePort;
  /** Trigger identifier associated with this DB-change subscription. */
  readonly triggerId: string;
  /** Completed deduplication TTL in milliseconds (default: 24 hours). */
  readonly ttlMs?: number;
  /** Optional active-claim lease renewal cadence in milliseconds while `dispatch` runs. */
  readonly leaseRenewalIntervalMs?: number;
  /** Side-effect callback executed at most once per `(event.pk, lsn)`. */
  readonly dispatch: (
    event: TEvent,
    lsn: string,
    triggerEvent: Readonly<{
      readonly id: string;
      readonly triggerId: string;
      readonly kind: string;
      readonly status: string;
      readonly idempotencyKey?: string;
    }>,
  ) => Promise<void>;
}

/** Result returned by one invocation of a Realtime trigger dispatch handler. */
export interface RealtimeTriggerHandlerResult {
  /** Whether the downstream `dispatch` callback executed for this delivery. */
  readonly dispatched: boolean;
  /** Whether this `(event.pk, lsn)` delivery was deduplicated as already completed. */
  readonly deduplicated: boolean;
  /** Namespaced idempotency key checked in `ns_triggers.trigger_idempotency`. */
  readonly key: string;
}

/** Handler function directly attachable to `defineRealtimeQueries` event subscriptions. */
export type RealtimeTriggerHandler<
  TEvent extends RealtimeTriggerRowEvent = RealtimeTriggerRowEvent,
> = (event: TEvent, lsn: string) => Promise<RealtimeTriggerHandlerResult>;

/**
 * Create a Drizzle Realtime trigger handler keyed idempotently on `(event.pk, lsn)`.
 *
 * Reconnect replays sharing an already-completed `(event.pk, lsn)` are deduplicated via
 * `ns_triggers.trigger_idempotency`. An active in-flight claim throws a retryable error
 * so upstream CDC does not acknowledge WAL before the side effect commits.
 */
export function createRealtimeTriggerHandler<
  TEvent extends RealtimeTriggerRowEvent = RealtimeTriggerRowEvent,
>(
  options: RealtimeTriggerHandlerOptions<TEvent>,
): RealtimeTriggerHandler<TEvent> {
  const ttlMs = options.ttlMs ?? DEFAULT_COMPLETED_TTL_MS;
  return async (event: TEvent, lsn: string): Promise<RealtimeTriggerHandlerResult> => {
    const nowIso = new Date().toISOString();
    const idempotencyKey = `${event.pk}:${lsn}`;
    const triggerEvent: TriggerEvent = {
      id: `rt:${options.triggerId}:${idempotencyKey}` as TriggerEventId,
      triggerId: options.triggerId as TriggerId,
      kind: 'manual',
      status: 'pending',
      payload: {
        payload: { op: event.op, pk: event.pk, lsn, row: event.row, oldRow: event.oldRow },
        firedBy: 'drizzle-realtime',
        reason: `wal:${lsn}`,
        firedAt: nowIso,
      },
      attempt: 1,
      detectedAt: nowIso,
      updatedAt: nowIso,
      idempotencyKey,
    };

    const claim = await options.idempotency.resolveKey({ event: triggerEvent });
    if (!claim.claimed) {
      if (Reflect.get(claim, 'alreadyCompleted') === true) {
        return { dispatched: false, deduplicated: true, key: claim.key };
      }
      throw new Error(
        `Trigger idempotency claim is still active for ${claim.key}; retry delivery.`,
      );
    }
    const stopLeaseRenewal = startTriggerLeaseRenewal({
      idempotency: options.idempotency,
      key: claim.key,
      intervalMs: options.leaseRenewalIntervalMs,
    });
    try {
      await options.eventStore?.save({ ...triggerEvent, status: 'in-flight' });
      await options.dispatch(event, lsn, triggerEvent);
      await options.eventStore?.updateStatus(triggerEvent.id, 'completed');
      await stopLeaseRenewal();
      await options.idempotency.markCompleted(claim.key, ttlMs, 'completed');
      return { dispatched: true, deduplicated: false, key: claim.key };
    } catch (error) {
      await stopLeaseRenewal();
      try {
        await options.eventStore?.updateStatus(triggerEvent.id, 'failed');
      } catch {
        // Never mask the original dispatch failure or skip releasing the claim.
      }
      try {
        await options.idempotency.release(claim.key);
      } catch {
        // Preserve the original dispatch failure.
      }
      throw error;
    } finally {
      await stopLeaseRenewal();
    }
  };
}
