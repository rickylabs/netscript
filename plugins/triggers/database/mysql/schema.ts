/**
 * MySQL 8.0/8.4 Drizzle schema for the `ns_triggers` plugin space.
 *
 * Uses space-prefixed tables (`ns_triggers__*`), native `json` columns with a
 * multi-valued JSON index on `tags`, durable events, idempotency, and DLQ storage.
 *
 * @module
 */

import { sql } from 'drizzle-orm';
import {
  boolean,
  datetime,
  index,
  int,
  json,
  type MySqlColumn,
  type MySqlTable,
  mysqlTable,
  text,
  varchar,
} from 'drizzle-orm/mysql-core';

const triggerEventsTable = mysqlTable(
  'ns_triggers__trigger_events',
  {
    id: varchar('id', { length: 191 }).primaryKey(),
    triggerId: varchar('trigger_id', { length: 100 }).notNull(),
    triggerType: varchar('trigger_type', { length: 50 }).notNull(),
    status: varchar('status', { length: 20 }).notNull(),
    attempt: int('attempt').notNull().default(1),
    payload: json('payload'),
    contentHash: varchar('content_hash', { length: 64 }),
    idempotencyKey: varchar('idempotency_key', { length: 256 }),
    requestHeaders: json('request_headers'),
    traceparent: text('traceparent'),
    tracestate: text('tracestate'),
    metadata: json('metadata'),
    actionResults: json('action_results'),
    error: text('error'),
    detectedAt: datetime('detected_at', { fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
    createdAt: datetime('created_at', { fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
    updatedAt: datetime('updated_at', { fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (t) => [
    index('ns_triggers__events_trigger_id_idx').on(t.triggerId),
    index('ns_triggers__events_status_idx').on(t.status),
    index('ns_triggers__events_trigger_type_idx').on(t.triggerType),
    index('ns_triggers__events_created_at_idx').on(t.createdAt),
    index('ns_triggers__events_trigger_status_idx').on(t.triggerId, t.status),
  ],
);

const triggerDefinitionsTable = mysqlTable(
  'ns_triggers__trigger_definitions',
  {
    id: varchar('id', { length: 100 }).primaryKey(),
    name: varchar('name', { length: 255 }).notNull(),
    description: text('description'),
    type: varchar('type', { length: 50 }).notNull(),
    enabled: boolean('enabled').notNull().default(true),
    topic: varchar('topic', { length: 100 }).notNull().default('default'),
    tags: json('tags').$type<string[]>().notNull().default(sql`(JSON_ARRAY())`),
    source: varchar('source', { length: 20 }).notNull().default('code'),
    config: json('config'),
    metadata: json('metadata'),
    createdAt: datetime('created_at', { fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
    updatedAt: datetime('updated_at', { fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (t) => [
    index('ns_triggers__defs_type_idx').on(t.type),
    index('ns_triggers__defs_enabled_idx').on(t.enabled),
    index('ns_triggers__defs_topic_idx').on(t.topic),
    index('ns_triggers__defs_source_idx').on(t.source),
  ],
);

const triggerIdempotencyTable = mysqlTable(
  'ns_triggers__trigger_idempotency',
  {
    key: varchar('key', { length: 255 }).primaryKey(),
    state: varchar('state', { length: 20 }).notNull(),
    ownerToken: varchar('owner_token', { length: 64 }),
    expiresAt: datetime('expires_at', { fsp: 3 }).notNull(),
    createdAt: datetime('created_at', { fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
    updatedAt: datetime('updated_at', { fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (t) => [
    index('ns_triggers__idemp_state_idx').on(t.state),
    index('ns_triggers__idemp_expires_at_idx').on(t.expiresAt),
  ],
);

const triggerDlqTable = mysqlTable(
  'ns_triggers__trigger_dlq',
  {
    id: varchar('id', { length: 191 }).primaryKey(),
    triggerId: varchar('trigger_id', { length: 100 }).notNull(),
    event: json('event').notNull(),
    reason: text('reason').notNull(),
    failedAt: datetime('failed_at', { fsp: 3 }).notNull(),
    attempts: int('attempts').notNull(),
    replayedAt: datetime('replayed_at', { fsp: 3 }),
  },
  (t) => [
    index('ns_triggers__dlq_trigger_id_idx').on(t.triggerId),
    index('ns_triggers__dlq_failed_at_idx').on(t.failedAt),
  ],
);

/** Typed Drizzle table shape for `ns_triggers__trigger_events`. */
export interface TriggerEventsTable extends MySqlTable {
  readonly id: MySqlColumn;
  readonly triggerId: MySqlColumn;
  readonly triggerType: MySqlColumn;
  readonly status: MySqlColumn;
  readonly attempt: MySqlColumn;
  readonly payload: MySqlColumn;
  readonly contentHash: MySqlColumn;
  readonly idempotencyKey: MySqlColumn;
  readonly requestHeaders: MySqlColumn;
  readonly traceparent: MySqlColumn;
  readonly tracestate: MySqlColumn;
  readonly metadata: MySqlColumn;
  readonly actionResults: MySqlColumn;
  readonly error: MySqlColumn;
  readonly detectedAt: MySqlColumn;
  readonly createdAt: MySqlColumn;
  readonly updatedAt: MySqlColumn;
}

/** Typed Drizzle table shape for `ns_triggers__trigger_definitions`. */
export interface TriggerDefinitionsTable extends MySqlTable {
  readonly id: MySqlColumn;
  readonly name: MySqlColumn;
  readonly description: MySqlColumn;
  readonly type: MySqlColumn;
  readonly enabled: MySqlColumn;
  readonly topic: MySqlColumn;
  readonly tags: MySqlColumn;
  readonly source: MySqlColumn;
  readonly config: MySqlColumn;
  readonly metadata: MySqlColumn;
  readonly createdAt: MySqlColumn;
  readonly updatedAt: MySqlColumn;
}

/** Typed Drizzle table shape for `ns_triggers__trigger_idempotency`. */
export interface TriggerIdempotencyTable extends MySqlTable {
  readonly key: MySqlColumn;
  readonly state: MySqlColumn;
  readonly ownerToken: MySqlColumn;
  readonly expiresAt: MySqlColumn;
  readonly createdAt: MySqlColumn;
  readonly updatedAt: MySqlColumn;
}

/** Typed Drizzle table shape for `ns_triggers__trigger_dlq`. */
export interface TriggerDlqTable extends MySqlTable {
  readonly id: MySqlColumn;
  readonly triggerId: MySqlColumn;
  readonly event: MySqlColumn;
  readonly reason: MySqlColumn;
  readonly failedAt: MySqlColumn;
  readonly attempts: MySqlColumn;
  readonly replayedAt: MySqlColumn;
}

/** Persisted trigger events table. */
export const triggerEvents: TriggerEventsTable = triggerEventsTable;
/** Dynamic trigger definitions table. */
export const triggerDefinitions: TriggerDefinitionsTable = triggerDefinitionsTable;
/** Trigger idempotency deduplication table. */
export const triggerIdempotency: TriggerIdempotencyTable = triggerIdempotencyTable;
/** Trigger dead-letter queue table. */
export const triggerDlq: TriggerDlqTable = triggerDlqTable;
