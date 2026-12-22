/**
 * Typed Drizzle PostgreSQL 18 stores and W4 Realtime handler for `ns_triggers`.
 *
 * Implements {@link TriggerEventStorePort}, {@link TriggerIdempotencyPort},
 * {@link TriggerDlqPort}, and an idempotent `(event.pk, lsn)` Drizzle Realtime
 * trigger dispatch bridge.
 *
 * @module
 */

import { and, desc, eq, gte, lte } from 'drizzle-orm';
import type { PostgresDatabase } from 'drizzle-orm/postgres';
import type {
  TriggerEvent,
  TriggerEventId,
  TriggerEventStatus,
  TriggerId,
  TriggerKind,
  TriggerPayload,
} from '@netscript/plugin-triggers-core/domain';
import type {
  TriggerDlqEntry,
  TriggerDlqListOptions,
  TriggerDlqPort,
  TriggerEventListOptions,
  TriggerEventStorePort,
  TriggerIdempotencyClaim,
  TriggerIdempotencyKeyInput,
  TriggerIdempotencyPort,
} from '@netscript/plugin-triggers-core/ports';
import { triggerDlq, triggerEvents, triggerIdempotency } from './schema.ts';

const DEFAULT_ACTIVE_CLAIM_TTL_MS = 15 * 60_000;
const DEFAULT_COMPLETED_TTL_MS = 24 * 60 * 60_000;

/** Minimal Drizzle PostgreSQL space handle consumed by `ns_triggers` stores. */
export interface TriggersPostgresSpaceHandle {
  /** Execute typed Drizzle queries inside `ns_triggers`. */
  execute<T>(
    work: (db: PostgresDatabase) => Promise<T>,
    options?: { readonly signal?: AbortSignal; readonly operationName?: string },
  ): Promise<T>;
}

/** Options configuring the PostgreSQL trigger idempotency store. */
export interface DrizzlePostgresTriggerIdempotencyOptions {
  /** Active claim lease TTL in milliseconds (default: 15 minutes). */
  readonly activeClaimTtlMs?: number;
  /** Clock provider for expiry checks. */
  readonly now?: () => Date;
}

/** Options configuring the PostgreSQL trigger DLQ store. */
export interface DrizzlePostgresTriggerDlqOptions {
  /** Optional replay callback invoked by {@link TriggerDlqPort.replay}. */
  readonly onReplay?: (entry: TriggerDlqEntry) => Promise<void>;
  /** Clock provider for replay timestamps. */
  readonly now?: () => Date;
}

/** Minimal Drizzle Realtime row event shape consumed by {@link createRealtimeTriggerHandler}. */
export interface RealtimeTriggerRowEvent {
  /** Row operation kind (`'insert' | 'update' | 'delete'`). */
  readonly op: 'insert' | 'update' | 'delete';
  /** Deterministic primary-key identity emitted by W4 Realtime. */
  readonly pk: string;
  /** Optional post-change row projection. */
  readonly row?: Readonly<Record<string, unknown>>;
  /** Optional pre-change row projection. */
  readonly oldRow?: Readonly<Record<string, unknown>>;
}

/** Options wiring a W4 Drizzle Realtime query event stream into idempotent trigger dispatch. */
export interface RealtimeTriggerHandlerOptions<TEvent extends RealtimeTriggerRowEvent> {
  /** Durable PostgreSQL trigger idempotency port. */
  readonly idempotency: TriggerIdempotencyPort;
  /** Optional durable PostgreSQL trigger event store for audit persistence. */
  readonly eventStore?: TriggerEventStorePort;
  /** Trigger identifier associated with this DB-change subscription. */
  readonly triggerId: string;
  /** Completed deduplication TTL in milliseconds (default: 24 hours). */
  readonly ttlMs?: number;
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
  /** Whether this `(event.pk, lsn)` delivery was deduplicated. */
  readonly deduplicated: boolean;
  /** Namespaced idempotency key checked in `ns_triggers.trigger_idempotency`. */
  readonly key: string;
}

/** Handler function directly attachable to W4 `defineRealtimeQueries` event subscriptions. */
export type RealtimeTriggerHandler<
  TEvent extends RealtimeTriggerRowEvent = RealtimeTriggerRowEvent,
> = (event: TEvent, lsn: string) => Promise<RealtimeTriggerHandlerResult>;

function serializeJson<T>(value: T): unknown {
  return JSON.parse(JSON.stringify(value));
}

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function readHeader(
  headers: Readonly<Record<string, string>> | undefined,
  name: string,
): string | undefined {
  if (!headers) return undefined;
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target && v.trim().length > 0) return v.trim();
  }
  return undefined;
}

function mapTriggerEventRow(row: Record<string, unknown>): TriggerEvent {
  return {
    id: String(row.id) as TriggerEventId,
    triggerId: String(row.triggerId) as TriggerId,
    kind: String(row.triggerType) as TriggerKind,
    status: String(row.status) as TriggerEventStatus,
    payload: row.payload as TriggerPayload,
    attempt: Number(row.attempt ?? 1),
    detectedAt: row.detectedAt instanceof Date
      ? row.detectedAt.toISOString()
      : String(row.detectedAt),
    updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : String(row.updatedAt),
    ...(row.idempotencyKey != null ? { idempotencyKey: String(row.idempotencyKey) } : {}),
    ...(row.requestHeaders && typeof row.requestHeaders === 'object'
      ? { requestHeaders: row.requestHeaders as Readonly<Record<string, string>> }
      : {}),
    ...(row.traceparent != null ? { traceparent: String(row.traceparent) } : {}),
    ...(row.tracestate != null ? { tracestate: String(row.tracestate) } : {}),
    ...(row.metadata && typeof row.metadata === 'object'
      ? { metadata: row.metadata as Readonly<Record<string, unknown>> }
      : {}),
  };
}

/** Create a typed Drizzle PostgreSQL 18 `TriggerEventStorePort` over `ns_triggers.trigger_events`. */
export function createDrizzlePostgresTriggerEventStore(
  space: TriggersPostgresSpaceHandle,
  now: () => Date = () => new Date(),
): TriggerEventStorePort {
  return {
    async save(event: TriggerEvent): Promise<void> {
      const detectedAt = new Date(event.detectedAt);
      const updatedAt = new Date(event.updatedAt);
      await space.execute(async (drizzleDb) => {
        await drizzleDb
          .insert(triggerEvents)
          .values({
            id: event.id,
            triggerId: event.triggerId,
            triggerType: event.kind,
            status: event.status,
            attempt: event.attempt,
            payload: serializeJson(event.payload),
            idempotencyKey: event.idempotencyKey ?? null,
            requestHeaders: event.requestHeaders ? serializeJson(event.requestHeaders) : null,
            traceparent: event.traceparent ?? null,
            tracestate: event.tracestate ?? null,
            metadata: event.metadata ? serializeJson(event.metadata) : null,
            detectedAt,
            updatedAt,
          })
          .onConflictDoUpdate({
            target: triggerEvents.id,
            set: {
              status: event.status,
              attempt: event.attempt,
              payload: serializeJson(event.payload),
              idempotencyKey: event.idempotencyKey ?? null,
              metadata: event.metadata ? serializeJson(event.metadata) : null,
              updatedAt,
            },
          });
      });
    },

    async load(eventId: TriggerEventId): Promise<TriggerEvent | undefined> {
      const rows = await space.execute((drizzleDb) =>
        drizzleDb.select().from(triggerEvents).where(eq(triggerEvents.id, eventId)).limit(1)
      );
      return rows[0] ? mapTriggerEventRow(rows[0]) : undefined;
    },

    async updateStatus(
      eventId: TriggerEventId,
      status: TriggerEventStatus,
      metadata?: Readonly<Record<string, unknown>>,
    ): Promise<void> {
      const updatedAt = now();
      await space.execute(async (drizzleDb) => {
        await drizzleDb
          .update(triggerEvents)
          .set({
            status,
            updatedAt,
            ...(metadata !== undefined ? { metadata: serializeJson(metadata) } : {}),
          })
          .where(eq(triggerEvents.id, eventId));
      });
    },

    async list(options: TriggerEventListOptions = {}): Promise<readonly TriggerEvent[]> {
      const rows = await space.execute((drizzleDb) => {
        const filters = [];
        if (options.triggerId !== undefined) {
          filters.push(eq(triggerEvents.triggerId, options.triggerId));
        }
        if (options.status !== undefined) {
          filters.push(eq(triggerEvents.status, options.status));
        }
        const query = drizzleDb
          .select()
          .from(triggerEvents)
          .where(filters.length > 0 ? and(...filters) : undefined)
          .orderBy(desc(triggerEvents.detectedAt));
        return options.limit !== undefined ? query.limit(options.limit) : query;
      });
      return Object.freeze(rows.map(mapTriggerEventRow));
    },
  };
}

/** Create a typed Drizzle PostgreSQL 18 `TriggerIdempotencyPort` over `ns_triggers.trigger_idempotency`. */
export function createDrizzlePostgresTriggerIdempotency(
  space: TriggersPostgresSpaceHandle,
  options: DrizzlePostgresTriggerIdempotencyOptions = {},
): TriggerIdempotencyPort {
  const activeClaimTtlMs = options.activeClaimTtlMs ?? DEFAULT_ACTIVE_CLAIM_TTL_MS;
  const nowFn = options.now ?? (() => new Date());

  return {
    async resolveKey(input: TriggerIdempotencyKeyInput): Promise<TriggerIdempotencyClaim> {
      let rawKey: string;
      let source: TriggerIdempotencyClaim['source'];
      const callerKey = input.event.idempotencyKey?.trim();
      const headerKey = readHeader(
        input.requestHeaders ?? input.event.requestHeaders,
        'x-idempotency-key',
      ) ?? readHeader(input.requestHeaders ?? input.event.requestHeaders, 'idempotency-key');

      if (callerKey) {
        rawKey = callerKey;
        source = 'caller';
      } else if (headerKey) {
        rawKey = headerKey;
        source = 'request-header';
      } else {
        rawKey = await sha256Hex(JSON.stringify([input.event.triggerId, input.event.payload]));
        source = 'payload-hash';
      }

      const key = `${input.event.triggerId}:${source}:${rawKey}`;
      const now = nowFn();
      const expiresAt = new Date(now.getTime() + activeClaimTtlMs);

      const inserted = await space.execute((drizzleDb) =>
        drizzleDb
          .insert(triggerIdempotency)
          .values({
            key,
            state: 'claimed',
            expiresAt,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: triggerIdempotency.key,
            set: {
              state: 'claimed',
              expiresAt,
              updatedAt: now,
            },
            setWhere: lte(triggerIdempotency.expiresAt, now),
          })
          .returning({ key: triggerIdempotency.key })
      );

      return { claimed: inserted.length === 1, key, source };
    },

    async markCompleted(key: string, ttlMs: number): Promise<void> {
      const now = nowFn();
      const expiresAt = new Date(now.getTime() + ttlMs);
      await space.execute(async (drizzleDb) => {
        await drizzleDb
          .update(triggerIdempotency)
          .set({ state: 'completed', expiresAt, updatedAt: now })
          .where(eq(triggerIdempotency.key, key));
      });
    },

    async release(key: string): Promise<void> {
      await space.execute(async (drizzleDb) => {
        await drizzleDb
          .delete(triggerIdempotency)
          .where(and(eq(triggerIdempotency.key, key), eq(triggerIdempotency.state, 'claimed')));
      });
    },
  };
}

/** Create a typed Drizzle PostgreSQL 18 `TriggerDlqPort` over `ns_triggers.trigger_dlq`. */
export function createDrizzlePostgresTriggerDlq(
  space: TriggersPostgresSpaceHandle,
  options: DrizzlePostgresTriggerDlqOptions = {},
): TriggerDlqPort {
  const nowFn = options.now ?? (() => new Date());

  return {
    async enqueue(entry: TriggerDlqEntry): Promise<void> {
      await space.execute(async (drizzleDb) => {
        await drizzleDb
          .insert(triggerDlq)
          .values({
            id: entry.id,
            triggerId: entry.triggerId,
            event: serializeJson(entry.event),
            reason: entry.reason,
            failedAt: new Date(entry.failedAt),
            attempts: entry.attempts,
            replayedAt: null,
          })
          .onConflictDoUpdate({
            target: triggerDlq.id,
            set: {
              event: serializeJson(entry.event),
              reason: entry.reason,
              failedAt: new Date(entry.failedAt),
              attempts: entry.attempts,
            },
          });
      });
    },

    async list(listOptions: TriggerDlqListOptions = {}): Promise<readonly TriggerDlqEntry[]> {
      const rows = await space.execute((drizzleDb) => {
        const filters = [];
        if (listOptions.triggerId !== undefined) {
          filters.push(eq(triggerDlq.triggerId, listOptions.triggerId));
        }
        if (listOptions.since !== undefined) {
          filters.push(gte(triggerDlq.failedAt, listOptions.since));
        }
        return drizzleDb
          .select()
          .from(triggerDlq)
          .where(filters.length > 0 ? and(...filters) : undefined)
          .orderBy(desc(triggerDlq.failedAt));
      });
      return Object.freeze(rows.map((row) => ({
        id: String(row.id) as TriggerEventId,
        triggerId: String(row.triggerId) as TriggerId,
        event: row.event as TriggerEvent,
        reason: String(row.reason),
        failedAt: row.failedAt instanceof Date ? row.failedAt.toISOString() : String(row.failedAt),
        attempts: Number(row.attempts),
      })));
    },

    async replay(eventId: TriggerEventId): Promise<void> {
      const rows = await space.execute((drizzleDb) =>
        drizzleDb.select().from(triggerDlq).where(eq(triggerDlq.id, eventId)).limit(1)
      );
      const row = rows[0];
      if (!row) return;
      const entry: TriggerDlqEntry = {
        id: String(row.id) as TriggerEventId,
        triggerId: String(row.triggerId) as TriggerId,
        event: row.event as TriggerEvent,
        reason: String(row.reason),
        failedAt: row.failedAt instanceof Date ? row.failedAt.toISOString() : String(row.failedAt),
        attempts: Number(row.attempts),
      };
      if (options.onReplay) {
        await options.onReplay(entry);
      }
      await space.execute(async (drizzleDb) => {
        await drizzleDb
          .update(triggerDlq)
          .set({ replayedAt: nowFn() })
          .where(eq(triggerDlq.id, eventId));
      });
    },
  };
}

/**
 * Create a W4 Drizzle Realtime trigger handler keyed idempotently on `(event.pk, lsn)`.
 *
 * Reconnect replays sharing `(event.pk, lsn)` are deduplicated via
 * `ns_triggers.trigger_idempotency` without re-running `dispatch`.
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
      return { dispatched: false, deduplicated: true, key: claim.key };
    }
    try {
      await options.eventStore?.save({ ...triggerEvent, status: 'in-flight' });
      await options.dispatch(event, lsn, triggerEvent);
      await options.eventStore?.updateStatus(triggerEvent.id, 'completed');
      await options.idempotency.markCompleted(claim.key, ttlMs);
      return { dispatched: true, deduplicated: false, key: claim.key };
    } catch (error) {
      await options.eventStore?.updateStatus(triggerEvent.id, 'failed');
      await options.idempotency.release(claim.key);
      throw error;
    }
  };
}
