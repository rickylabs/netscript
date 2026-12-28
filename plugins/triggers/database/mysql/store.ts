/**
 * Typed Drizzle MySQL 8 event and DLQ stores for `ns_triggers`.
 *
 * @module
 */

import { and, desc, eq, gte, isNull } from 'drizzle-orm';
import type { MySql2Database } from 'drizzle-orm/mysql2';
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
} from '@netscript/plugin-triggers-core/ports';
import { triggerDlq, triggerEvents } from './schema.ts';

export {
  createDrizzleMysqlTriggerIdempotency,
  type DrizzleMysqlTriggerIdempotency,
  type DrizzleMysqlTriggerIdempotencyOptions,
} from './idempotency-store.ts';

/** Minimal Drizzle MySQL space handle consumed by `ns_triggers` stores. */
export interface TriggersMysqlSpaceHandle {
  /** Execute typed Drizzle queries inside `ns_triggers`. */
  execute<T>(
    work: (db: MySql2Database) => Promise<T>,
    options?: { readonly signal?: AbortSignal; readonly operationName?: string },
  ): Promise<T>;
}

/** Typed Drizzle MySQL 8 trigger event store implementing {@link TriggerEventStorePort}. */
export interface DrizzleMysqlTriggerEventStore extends TriggerEventStorePort {}

/** Typed Drizzle MySQL 8 trigger DLQ store implementing {@link TriggerDlqPort}. */
export interface DrizzleMysqlTriggerDlq extends TriggerDlqPort {}

/** Options configuring the MySQL trigger DLQ store. */
export interface DrizzleMysqlTriggerDlqOptions {
  /** Optional replay callback invoked by {@link TriggerDlqPort.replay}. */
  readonly onReplay?: (entry: TriggerDlqEntry) => Promise<void>;
  /** Clock provider for replay timestamps. */
  readonly now?: () => Date;
}

function serializeJson<T>(value: T): unknown {
  return JSON.parse(JSON.stringify(value));
}

function parseJson(value: unknown): unknown {
  return typeof value === 'string' ? JSON.parse(value) : value;
}

function mapTriggerEventRow(row: Record<string, unknown>): TriggerEvent {
  const payload = parseJson(row.payload);
  const requestHeaders = parseJson(row.requestHeaders);
  const metadata = parseJson(row.metadata);
  return {
    id: String(row.id) as TriggerEventId,
    triggerId: String(row.triggerId) as TriggerId,
    kind: String(row.triggerType) as TriggerKind,
    status: String(row.status) as TriggerEventStatus,
    payload: payload as TriggerPayload,
    attempt: Number(row.attempt ?? 1),
    detectedAt: row.detectedAt instanceof Date
      ? row.detectedAt.toISOString()
      : String(row.detectedAt),
    updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : String(row.updatedAt),
    ...(row.idempotencyKey != null ? { idempotencyKey: String(row.idempotencyKey) } : {}),
    ...(requestHeaders && typeof requestHeaders === 'object'
      ? { requestHeaders: requestHeaders as Readonly<Record<string, string>> }
      : {}),
    ...(row.traceparent != null ? { traceparent: String(row.traceparent) } : {}),
    ...(row.tracestate != null ? { tracestate: String(row.tracestate) } : {}),
    ...(metadata && typeof metadata === 'object'
      ? { metadata: metadata as Readonly<Record<string, unknown>> }
      : {}),
  };
}

/** Create a typed Drizzle MySQL 8 `TriggerEventStorePort` over `ns_triggers__trigger_events`. */
export function createDrizzleMysqlTriggerEventStore(
  space: TriggersMysqlSpaceHandle,
  now: () => Date = () => new Date(),
): DrizzleMysqlTriggerEventStore {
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
          .onDuplicateKeyUpdate({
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

/** Create a typed Drizzle MySQL 8 `TriggerDlqPort` over `ns_triggers__trigger_dlq`. */
export function createDrizzleMysqlTriggerDlq(
  space: TriggersMysqlSpaceHandle,
  options: DrizzleMysqlTriggerDlqOptions = {},
): DrizzleMysqlTriggerDlq {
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
          .onDuplicateKeyUpdate({
            set: {
              event: serializeJson(entry.event),
              reason: entry.reason,
              failedAt: new Date(entry.failedAt),
              attempts: entry.attempts,
              replayedAt: null,
            },
          });
      });
    },

    async list(listOptions: TriggerDlqListOptions = {}): Promise<readonly TriggerDlqEntry[]> {
      const rows = await space.execute((drizzleDb) => {
        const filters = [isNull(triggerDlq.replayedAt)];
        if (listOptions.triggerId !== undefined) {
          filters.push(eq(triggerDlq.triggerId, listOptions.triggerId));
        }
        if (listOptions.since !== undefined) {
          filters.push(gte(triggerDlq.failedAt, listOptions.since));
        }
        return drizzleDb
          .select()
          .from(triggerDlq)
          .where(and(...filters))
          .orderBy(desc(triggerDlq.failedAt));
      });
      return Object.freeze(rows.map((row) => ({
        id: String(row.id) as TriggerEventId,
        triggerId: String(row.triggerId) as TriggerId,
        event: parseJson(row.event) as TriggerEvent,
        reason: String(row.reason),
        failedAt: row.failedAt instanceof Date ? row.failedAt.toISOString() : String(row.failedAt),
        attempts: Number(row.attempts),
      })));
    },

    async replay(eventId: TriggerEventId): Promise<void> {
      const rows = await space.execute((drizzleDb) =>
        drizzleDb
          .select()
          .from(triggerDlq)
          .where(and(eq(triggerDlq.id, eventId), isNull(triggerDlq.replayedAt)))
          .limit(1)
      );
      const row = rows[0];
      if (!row) return;
      const entry: TriggerDlqEntry = {
        id: String(row.id) as TriggerEventId,
        triggerId: String(row.triggerId) as TriggerId,
        event: parseJson(row.event) as TriggerEvent,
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
