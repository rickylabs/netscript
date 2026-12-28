/**
 * Typed Drizzle SQL Server 2022+ event and DLQ stores for `ns_triggers`.
 *
 * @module
 */

import { and, desc, eq, gte, isNull, sql } from 'drizzle-orm';
import type { NodeMsSqlDatabase } from 'drizzle-orm/node-mssql';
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
  createDrizzleMssqlTriggerIdempotency,
  type DrizzleMssqlTriggerIdempotency,
  type DrizzleMssqlTriggerIdempotencyOptions,
} from './idempotency-store.ts';

/** Minimal Drizzle SQL Server space handle consumed by `ns_triggers` stores. */
export interface TriggersMssqlSpaceHandle {
  /** Execute typed Drizzle queries inside `ns_triggers`. */
  execute<T>(
    work: (db: NodeMsSqlDatabase) => Promise<T>,
    options?: { readonly signal?: AbortSignal; readonly operationName?: string },
  ): Promise<T>;
}

/** Typed Drizzle SQL Server trigger event store implementing {@link TriggerEventStorePort}. */
export interface DrizzleMssqlTriggerEventStore extends TriggerEventStorePort {}

/** Typed Drizzle SQL Server trigger DLQ store implementing {@link TriggerDlqPort}. */
export interface DrizzleMssqlTriggerDlq extends TriggerDlqPort {}

/** Options configuring the SQL Server trigger DLQ store. */
export interface DrizzleMssqlTriggerDlqOptions {
  /** Optional replay callback invoked by {@link TriggerDlqPort.replay}. */
  readonly onReplay?: (entry: TriggerDlqEntry) => Promise<void>;
  /** Clock provider for replay timestamps. */
  readonly now?: () => Date;
}

function serializeJsonString<T>(value: T): string {
  return JSON.stringify(value);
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

/** Create a typed Drizzle SQL Server `TriggerEventStorePort` over `[ns_triggers].[trigger_events]`. */
export function createDrizzleMssqlTriggerEventStore(
  space: TriggersMssqlSpaceHandle,
  now: () => Date = () => new Date(),
): DrizzleMssqlTriggerEventStore {
  return {
    async save(event: TriggerEvent): Promise<void> {
      const detectedAt = new Date(event.detectedAt);
      const updatedAt = new Date(event.updatedAt);
      const payloadJson = serializeJsonString(event.payload);
      const headersJson = event.requestHeaders ? serializeJsonString(event.requestHeaders) : null;
      const metaJson = event.metadata ? serializeJsonString(event.metadata) : null;
      await space.execute(async (drizzleDb) => {
        await drizzleDb.execute(sql`
          MERGE [ns_triggers].[trigger_events] WITH (HOLDLOCK) AS t
          USING (SELECT ${event.id} AS [id]) AS s
          ON t.[id] = s.[id]
          WHEN MATCHED THEN UPDATE SET
            [status] = ${event.status}, [attempt] = ${event.attempt}, [payload] = ${payloadJson},
            [idempotency_key] = ${
          event.idempotencyKey ?? null
        }, [metadata] = ${metaJson}, [updated_at] = ${updatedAt}
          WHEN NOT MATCHED THEN INSERT (
            [id], [trigger_id], [trigger_type], [status], [attempt], [payload],
            [idempotency_key], [request_headers], [traceparent], [tracestate],
            [metadata], [detected_at], [created_at], [updated_at]
          ) VALUES (
            ${event.id}, ${event.triggerId}, ${event.kind}, ${event.status}, ${event.attempt},
            ${payloadJson}, ${event.idempotencyKey ?? null}, ${headersJson},
            ${event.traceparent ?? null}, ${event.tracestate ?? null}, ${metaJson},
            ${detectedAt}, ${detectedAt}, ${updatedAt}
          );
        `);
      });
    },

    async load(eventId: TriggerEventId): Promise<TriggerEvent | undefined> {
      const rows = await space.execute(async (drizzleDb) =>
        await drizzleDb.select().top(1).from(triggerEvents).where(eq(triggerEvents.id, eventId))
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
            ...(metadata !== undefined ? { metadata: serializeJsonString(metadata) } : {}),
          })
          .where(eq(triggerEvents.id, eventId));
      });
    },

    async list(options: TriggerEventListOptions = {}): Promise<readonly TriggerEvent[]> {
      const rows = await space.execute(async (drizzleDb) => {
        const filters = [];
        if (options.triggerId !== undefined) {
          filters.push(eq(triggerEvents.triggerId, options.triggerId));
        }
        if (options.status !== undefined) {
          filters.push(eq(triggerEvents.status, options.status));
        }
        const whereClause = filters.length > 0 ? and(...filters) : undefined;
        if (options.limit !== undefined) {
          return await drizzleDb
            .select()
            .top(options.limit)
            .from(triggerEvents)
            .where(whereClause)
            .orderBy(desc(triggerEvents.detectedAt));
        }
        return await drizzleDb
          .select()
          .from(triggerEvents)
          .where(whereClause)
          .orderBy(desc(triggerEvents.detectedAt));
      });
      return Object.freeze(rows.map(mapTriggerEventRow));
    },
  };
}

/** Create a typed Drizzle SQL Server `TriggerDlqPort` over `[ns_triggers].[trigger_dlq]`. */
export function createDrizzleMssqlTriggerDlq(
  space: TriggersMssqlSpaceHandle,
  options: DrizzleMssqlTriggerDlqOptions = {},
): DrizzleMssqlTriggerDlq {
  const nowFn = options.now ?? (() => new Date());

  return {
    async enqueue(entry: TriggerDlqEntry): Promise<void> {
      const eventJson = serializeJsonString(entry.event);
      const failedAt = new Date(entry.failedAt);
      await space.execute(async (drizzleDb) => {
        await drizzleDb.execute(sql`
          MERGE [ns_triggers].[trigger_dlq] WITH (HOLDLOCK) AS t
          USING (SELECT ${entry.id} AS [id]) AS s
          ON t.[id] = s.[id]
          WHEN MATCHED THEN UPDATE SET
            [event] = ${eventJson}, [reason] = ${entry.reason},
            [failed_at] = ${failedAt}, [attempts] = ${entry.attempts}, [replayed_at] = NULL
          WHEN NOT MATCHED THEN INSERT (
            [id], [trigger_id], [event], [reason], [failed_at], [attempts], [replayed_at]
          ) VALUES (
            ${entry.id}, ${entry.triggerId}, ${eventJson}, ${entry.reason}, ${failedAt}, ${entry.attempts}, NULL
          );
        `);
      });
    },

    async list(listOptions: TriggerDlqListOptions = {}): Promise<readonly TriggerDlqEntry[]> {
      const rows = await space.execute(async (drizzleDb) => {
        const filters = [isNull(triggerDlq.replayedAt)];
        if (listOptions.triggerId !== undefined) {
          filters.push(eq(triggerDlq.triggerId, listOptions.triggerId));
        }
        if (listOptions.since !== undefined) {
          filters.push(gte(triggerDlq.failedAt, listOptions.since));
        }
        return await drizzleDb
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
      const rows = await space.execute(async (drizzleDb) =>
        await drizzleDb
          .select()
          .top(1)
          .from(triggerDlq)
          .where(and(eq(triggerDlq.id, eventId), isNull(triggerDlq.replayedAt)))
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
