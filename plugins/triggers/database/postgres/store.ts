/**
 * Typed Drizzle PostgreSQL 18 stores and Drizzle Realtime handler for `ns_triggers`.
 *
 * Implements {@link TriggerEventStorePort}, {@link TriggerIdempotencyPort},
 * {@link TriggerDlqPort}, and an idempotent `(event.pk, lsn)` Drizzle Realtime
 * trigger dispatch bridge.
 *
 * @module
 */

import { and, desc, eq, gte, isNull, lte } from 'drizzle-orm';
import type { PostgresDatabase } from 'drizzle-orm/postgres';
import {
  DEFAULT_TRIGGER_ACTIVE_CLAIM_TTL_MS,
  type TriggerEvent,
  type TriggerEventId,
  type TriggerEventStatus,
  type TriggerId,
  type TriggerIdempotencyTerminalStatus,
  type TriggerKind,
  type TriggerPayload,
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

const DEFAULT_ACTIVE_CLAIM_TTL_MS = DEFAULT_TRIGGER_ACTIVE_CLAIM_TTL_MS;

export {
  createRealtimeTriggerHandler,
  type RealtimeTriggerHandler,
  type RealtimeTriggerHandlerOptions,
  type RealtimeTriggerHandlerResult,
  type RealtimeTriggerRowEvent,
} from './realtime-handler.ts';

/** Minimal Drizzle PostgreSQL space handle consumed by `ns_triggers` stores. */
export interface TriggersPostgresSpaceHandle {
  /** Execute typed Drizzle queries inside `ns_triggers`. */
  execute<T>(
    work: (db: PostgresDatabase) => Promise<T>,
    options?: { readonly signal?: AbortSignal; readonly operationName?: string },
  ): Promise<T>;
}

/** Typed Drizzle PostgreSQL 18 trigger event store implementing {@link TriggerEventStorePort}. */
export interface DrizzlePostgresTriggerEventStore extends TriggerEventStorePort {}

/** Typed Drizzle PostgreSQL 18 trigger idempotency store implementing {@link TriggerIdempotencyPort}. */
export interface DrizzlePostgresTriggerIdempotency extends TriggerIdempotencyPort {
  /** Resolve and claim an idempotency key, distinguishing completed replays from active claims. */
  resolveKey(
    input: TriggerIdempotencyKeyInput,
  ): Promise<TriggerIdempotencyClaim & Readonly<{ alreadyCompleted?: boolean }>>;
}

/** Typed Drizzle PostgreSQL 18 trigger DLQ store implementing {@link TriggerDlqPort}. */
export interface DrizzlePostgresTriggerDlq extends TriggerDlqPort {}

/** Options configuring the PostgreSQL trigger idempotency store. */
export interface DrizzlePostgresTriggerIdempotencyOptions {
  /** Active claim lease TTL in milliseconds (default: 3 seconds). */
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
): DrizzlePostgresTriggerEventStore {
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

function toTerminalStatus(state: unknown): TriggerIdempotencyTerminalStatus | undefined {
  if (state === 'completed' || state === 'dlq' || state === 'deferred') {
    return state;
  }
  return undefined;
}

/** Create a typed Drizzle PostgreSQL 18 `TriggerIdempotencyPort` over `ns_triggers.trigger_idempotency`. */
export function createDrizzlePostgresTriggerIdempotency(
  space: TriggersPostgresSpaceHandle,
  options: DrizzlePostgresTriggerIdempotencyOptions = {},
): DrizzlePostgresTriggerIdempotency {
  const activeClaimTtlMs = options.activeClaimTtlMs ?? DEFAULT_ACTIVE_CLAIM_TTL_MS;
  const nowFn = options.now ?? (() => new Date());
  const ownedTokens = new Map<string, string>();

  return {
    activeClaimTtlMs,

    async resolveKey(
      input: TriggerIdempotencyKeyInput,
    ): Promise<TriggerIdempotencyClaim & Readonly<{ alreadyCompleted?: boolean }>> {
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
      const token = crypto.randomUUID();

      const inserted = await space.execute((drizzleDb) =>
        drizzleDb
          .insert(triggerIdempotency)
          .values({
            key,
            state: 'claimed',
            ownerToken: token,
            expiresAt,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: triggerIdempotency.key,
            set: {
              state: 'claimed',
              ownerToken: token,
              expiresAt,
              updatedAt: now,
            },
            setWhere: lte(triggerIdempotency.expiresAt, now),
          })
          .returning({ key: triggerIdempotency.key })
      );

      if (inserted.length === 1) {
        ownedTokens.set(key, token);
        return { claimed: true, key, source };
      }

      const existingRows = await space.execute((drizzleDb) =>
        drizzleDb
          .select({ state: triggerIdempotency.state, expiresAt: triggerIdempotency.expiresAt })
          .from(triggerIdempotency)
          .where(eq(triggerIdempotency.key, key))
          .limit(1)
      );
      const existing = existingRows[0];
      const terminalStatus = toTerminalStatus(existing?.state);
      const alreadyCompleted = terminalStatus !== undefined &&
        (!(existing?.expiresAt instanceof Date) || existing.expiresAt.getTime() > now.getTime());
      return alreadyCompleted
        ? { claimed: false, key, source, alreadyCompleted: true, terminalStatus }
        : { claimed: false, key, source, alreadyCompleted: false };
    },

    async markCompleted(
      key: string,
      ttlMs: number,
      terminalStatus: TriggerIdempotencyTerminalStatus = 'completed',
    ): Promise<void> {
      const token = ownedTokens.get(key);
      ownedTokens.delete(key);
      if (token === undefined) {
        return;
      }
      const now = nowFn();
      const expiresAt = new Date(now.getTime() + ttlMs);
      await space.execute(async (drizzleDb) => {
        await drizzleDb
          .update(triggerIdempotency)
          .set({ state: terminalStatus, ownerToken: null, expiresAt, updatedAt: now })
          .where(and(
            eq(triggerIdempotency.key, key),
            eq(triggerIdempotency.state, 'claimed'),
            eq(triggerIdempotency.ownerToken, token),
          ));
      });
    },

    async release(key: string): Promise<void> {
      const token = ownedTokens.get(key);
      ownedTokens.delete(key);
      if (token === undefined) {
        return;
      }
      await space.execute(async (drizzleDb) => {
        await drizzleDb
          .delete(triggerIdempotency)
          .where(and(
            eq(triggerIdempotency.key, key),
            eq(triggerIdempotency.state, 'claimed'),
            eq(triggerIdempotency.ownerToken, token),
          ));
      });
    },

    async renew(key: string): Promise<boolean> {
      const token = ownedTokens.get(key);
      if (token === undefined) {
        return false;
      }
      const now = nowFn();
      const expiresAt = new Date(now.getTime() + activeClaimTtlMs);
      const updated = await space.execute((drizzleDb) =>
        drizzleDb
          .update(triggerIdempotency)
          .set({ expiresAt, updatedAt: now })
          .where(and(
            eq(triggerIdempotency.key, key),
            eq(triggerIdempotency.state, 'claimed'),
            eq(triggerIdempotency.ownerToken, token),
          ))
          .returning({ key: triggerIdempotency.key })
      );
      if (updated.length !== 1) {
        ownedTokens.delete(key);
        return false;
      }
      return true;
    },
  };
}

/** Create a typed Drizzle PostgreSQL 18 `TriggerDlqPort` over `ns_triggers.trigger_dlq`. */
export function createDrizzlePostgresTriggerDlq(
  space: TriggersPostgresSpaceHandle,
  options: DrizzlePostgresTriggerDlqOptions = {},
): DrizzlePostgresTriggerDlq {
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
        event: row.event as TriggerEvent,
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
