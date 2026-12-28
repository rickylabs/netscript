/**
 * Drizzle Realtime worker enqueue handler keyed idempotently on `(event.pk, lsn)`.
 *
 * @module
 */

import type { WorkerIdempotencyPort } from '@netscript/plugin-workers-core/runtime';

/** Minimal Drizzle Realtime row event shape consumed by {@link createRealtimeWorkerEnqueueHandler}. */
export interface RealtimeWorkerRowEvent {
  /** Row operation kind (`'insert' | 'update' | 'delete'`). */
  readonly op: 'insert' | 'update' | 'delete';
  /** Deterministic primary-key identity emitted by Realtime CDC. */
  readonly pk: string;
  /** Optional post-change row projection. */
  readonly row?: Readonly<Record<string, unknown>>;
  /** Optional pre-change row projection. */
  readonly oldRow?: Readonly<Record<string, unknown>>;
}

/** Options wiring a Drizzle Realtime query event stream into idempotent worker job enqueuing. */
export interface RealtimeWorkerEnqueueOptions<TEvent extends RealtimeWorkerRowEvent> {
  /** Durable PostgreSQL worker idempotency port. */
  readonly idempotency: WorkerIdempotencyPort;
  /** Target worker job identifier. */
  readonly jobId: string;
  /** Applied deduplication TTL in milliseconds. */
  readonly ttlMs?: number;
  /** Side-effect callback that enqueues the worker job once per `(event.pk, lsn)`. */
  readonly enqueue: (event: TEvent, lsn: string, idempotencyKey: string) => Promise<void>;
}

/** Result returned by one invocation of a Realtime worker enqueue handler. */
export interface RealtimeWorkerEnqueueResult {
  /** Whether the downstream `enqueue` callback executed for this delivery. */
  readonly enqueued: boolean;
  /** Whether this `(event.pk, lsn)` delivery was deduplicated as already applied. */
  readonly deduplicated: boolean;
  /** Namespaced idempotency key checked in `ns_workers.worker_idempotency`. */
  readonly key: string;
}

/** Handler function directly attachable to `defineRealtimeQueries` event subscriptions. */
export type RealtimeWorkerEnqueueHandler<
  TEvent extends RealtimeWorkerRowEvent = RealtimeWorkerRowEvent,
> = (event: TEvent, lsn: string) => Promise<RealtimeWorkerEnqueueResult>;

/**
 * Create a Drizzle Realtime worker enqueue handler keyed idempotently on `(event.pk, lsn)`.
 *
 * Reconnect replays sharing an already-applied `(event.pk, lsn)` are deduplicated via
 * `ns_workers.worker_idempotency`. An active in-flight or quarantined claim throws a
 * retryable error so upstream CDC does not acknowledge WAL before the side effect commits.
 */
export function createRealtimeWorkerEnqueueHandler<
  TEvent extends RealtimeWorkerRowEvent = RealtimeWorkerRowEvent,
>(
  options: RealtimeWorkerEnqueueOptions<TEvent>,
): RealtimeWorkerEnqueueHandler<TEvent> {
  return async (event: TEvent, lsn: string): Promise<RealtimeWorkerEnqueueResult> => {
    const idempotencyKey = `${event.pk}:${lsn}`;
    const claim = await options.idempotency.claim({
      concept: 'job',
      targetId: options.jobId,
      idempotencyKey,
      payload: { op: event.op, pk: event.pk, lsn },
    });
    if (!claim.claimed) {
      if (claim.alreadyApplied) {
        return { enqueued: false, deduplicated: true, key: claim.key };
      }
      throw new Error(
        `Worker idempotency claim is still active or quarantined for ${claim.key}; retry delivery.`,
      );
    }
    try {
      await options.enqueue(event, lsn, claim.key);
      await options.idempotency.markApplied(claim.key, options.ttlMs, claim.token);
      return { enqueued: true, deduplicated: false, key: claim.key };
    } catch (error) {
      try {
        await options.idempotency.release(claim.key, claim.token);
      } catch {
        // Preserve the original enqueue/markApplied failure.
      }
      throw error;
    }
  };
}
