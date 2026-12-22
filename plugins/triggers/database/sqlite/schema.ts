/**
 * SQLite and Turso Drizzle schema for the `ns_triggers` plugin space.
 *
 * Uses space-prefixed tables (`ns_triggers__*`), `text({ mode: 'json' })` for JSON
 * and `tags` (queryable via `json_each`), durable events, idempotency, and DLQ.
 *
 * @module
 */

import {
  index,
  integer,
  type SQLiteColumn,
  type SQLiteTable,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core';

const triggerEventsTable = sqliteTable(
  'ns_triggers__trigger_events',
  {
    id: text('id').primaryKey(),
    triggerId: text('trigger_id').notNull(),
    triggerType: text('trigger_type').notNull(),
    status: text('status').notNull(),
    attempt: integer('attempt').notNull().default(1),
    payload: text('payload', { mode: 'json' }),
    contentHash: text('content_hash'),
    idempotencyKey: text('idempotency_key'),
    requestHeaders: text('request_headers', { mode: 'json' }),
    traceparent: text('traceparent'),
    tracestate: text('tracestate'),
    metadata: text('metadata', { mode: 'json' }),
    actionResults: text('action_results', { mode: 'json' }),
    error: text('error'),
    detectedAt: integer('detected_at', { mode: 'timestamp_ms' }).notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [
    index('ns_triggers__events_trigger_id_idx').on(t.triggerId),
    index('ns_triggers__events_status_idx').on(t.status),
    index('ns_triggers__events_trigger_type_idx').on(t.triggerType),
    index('ns_triggers__events_created_at_idx').on(t.createdAt),
    index('ns_triggers__events_trigger_status_idx').on(t.triggerId, t.status),
  ],
);

const triggerDefinitionsTable = sqliteTable(
  'ns_triggers__trigger_definitions',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    description: text('description'),
    type: text('type').notNull(),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    topic: text('topic').notNull().default('default'),
    tags: text('tags', { mode: 'json' }).$type<string[]>().notNull().default([]),
    source: text('source').notNull().default('code'),
    config: text('config', { mode: 'json' }),
    metadata: text('metadata', { mode: 'json' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [
    index('ns_triggers__defs_type_idx').on(t.type),
    index('ns_triggers__defs_enabled_idx').on(t.enabled),
    index('ns_triggers__defs_topic_idx').on(t.topic),
    index('ns_triggers__defs_source_idx').on(t.source),
  ],
);

const triggerIdempotencyTable = sqliteTable(
  'ns_triggers__trigger_idempotency',
  {
    key: text('key').primaryKey(),
    state: text('state').notNull(),
    ownerToken: text('owner_token'),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [
    index('ns_triggers__idemp_state_idx').on(t.state),
    index('ns_triggers__idemp_expires_at_idx').on(t.expiresAt),
  ],
);

const triggerDlqTable = sqliteTable(
  'ns_triggers__trigger_dlq',
  {
    id: text('id').primaryKey(),
    triggerId: text('trigger_id').notNull(),
    event: text('event', { mode: 'json' }).notNull(),
    reason: text('reason').notNull(),
    failedAt: integer('failed_at', { mode: 'timestamp_ms' }).notNull(),
    attempts: integer('attempts').notNull(),
    replayedAt: integer('replayed_at', { mode: 'timestamp_ms' }),
  },
  (t) => [
    index('ns_triggers__dlq_trigger_id_idx').on(t.triggerId),
    index('ns_triggers__dlq_failed_at_idx').on(t.failedAt),
  ],
);

/** Typed Drizzle table shape for `ns_triggers__trigger_events`. */
export interface TriggerEventsTable extends SQLiteTable {
  readonly id: SQLiteColumn;
  readonly triggerId: SQLiteColumn;
  readonly triggerType: SQLiteColumn;
  readonly status: SQLiteColumn;
  readonly attempt: SQLiteColumn;
  readonly payload: SQLiteColumn;
  readonly contentHash: SQLiteColumn;
  readonly idempotencyKey: SQLiteColumn;
  readonly requestHeaders: SQLiteColumn;
  readonly traceparent: SQLiteColumn;
  readonly tracestate: SQLiteColumn;
  readonly metadata: SQLiteColumn;
  readonly actionResults: SQLiteColumn;
  readonly error: SQLiteColumn;
  readonly detectedAt: SQLiteColumn;
  readonly createdAt: SQLiteColumn;
  readonly updatedAt: SQLiteColumn;
}

/** Typed Drizzle table shape for `ns_triggers__trigger_definitions`. */
export interface TriggerDefinitionsTable extends SQLiteTable {
  readonly id: SQLiteColumn;
  readonly name: SQLiteColumn;
  readonly description: SQLiteColumn;
  readonly type: SQLiteColumn;
  readonly enabled: SQLiteColumn;
  readonly topic: SQLiteColumn;
  readonly tags: SQLiteColumn;
  readonly source: SQLiteColumn;
  readonly config: SQLiteColumn;
  readonly metadata: SQLiteColumn;
  readonly createdAt: SQLiteColumn;
  readonly updatedAt: SQLiteColumn;
}

/** Typed Drizzle table shape for `ns_triggers__trigger_idempotency`. */
export interface TriggerIdempotencyTable extends SQLiteTable {
  readonly key: SQLiteColumn;
  readonly state: SQLiteColumn;
  readonly ownerToken: SQLiteColumn;
  readonly expiresAt: SQLiteColumn;
  readonly createdAt: SQLiteColumn;
  readonly updatedAt: SQLiteColumn;
}

/** Typed Drizzle table shape for `ns_triggers__trigger_dlq`. */
export interface TriggerDlqTable extends SQLiteTable {
  readonly id: SQLiteColumn;
  readonly triggerId: SQLiteColumn;
  readonly event: SQLiteColumn;
  readonly reason: SQLiteColumn;
  readonly failedAt: SQLiteColumn;
  readonly attempts: SQLiteColumn;
  readonly replayedAt: SQLiteColumn;
}

/** Persisted trigger events table. */
export const triggerEvents: TriggerEventsTable = triggerEventsTable;
/** Dynamic trigger definitions table. */
export const triggerDefinitions: TriggerDefinitionsTable = triggerDefinitionsTable;
/** Trigger idempotency deduplication table. */
export const triggerIdempotency: TriggerIdempotencyTable = triggerIdempotencyTable;
/** Trigger dead-letter queue table. */
export const triggerDlq: TriggerDlqTable = triggerDlqTable;
