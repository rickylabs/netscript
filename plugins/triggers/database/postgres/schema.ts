/**
 * PostgreSQL 18 Drizzle schema for the `ns_triggers` plugin space.
 *
 * Replaces `triggers.prisma` with PostgreSQL `text[]` + GIN indexing on `tags`,
 * durable event/definition tables, idempotency deduplication, and DLQ storage.
 *
 * @module
 */

import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  type PgColumn,
  type PgSchema,
  pgSchema,
  type PgTable,
  text,
  timestamp,
  varchar,
} from 'drizzle-orm/pg-core';

const nsTriggers: PgSchema<'ns_triggers'> = pgSchema('ns_triggers');

const triggerEventsTable = nsTriggers.table(
  'trigger_events',
  {
    id: varchar('id', { length: 191 }).primaryKey(),
    triggerId: varchar('trigger_id', { length: 100 }).notNull(),
    triggerType: varchar('trigger_type', { length: 50 }).notNull(),
    status: varchar('status', { length: 20 }).notNull(),
    attempt: integer('attempt').notNull().default(1),
    payload: jsonb('payload'),
    contentHash: varchar('content_hash', { length: 64 }),
    idempotencyKey: varchar('idempotency_key', { length: 256 }),
    requestHeaders: jsonb('request_headers'),
    traceparent: text('traceparent'),
    tracestate: text('tracestate'),
    metadata: jsonb('metadata'),
    actionResults: jsonb('action_results'),
    error: text('error'),
    detectedAt: timestamp('detected_at', { withTimezone: true, precision: 3 }).notNull()
      .defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (t) => [
    index('trigger_events_trigger_id_idx').on(t.triggerId),
    index('trigger_events_status_idx').on(t.status),
    index('trigger_events_trigger_type_idx').on(t.triggerType),
    index('trigger_events_created_at_idx').on(t.createdAt),
    index('trigger_events_trigger_status_idx').on(t.triggerId, t.status),
  ],
);

const triggerDefinitionsTable = nsTriggers.table(
  'trigger_definitions',
  {
    id: varchar('id', { length: 100 }).primaryKey(),
    name: varchar('name', { length: 255 }).notNull(),
    description: text('description'),
    type: varchar('type', { length: 50 }).notNull(),
    enabled: boolean('enabled').notNull().default(true),
    topic: varchar('topic', { length: 100 }).notNull().default('default'),
    tags: text('tags').array().notNull().default(sql`'{}'::text[]`),
    source: varchar('source', { length: 20 }).notNull().default('code'),
    config: jsonb('config'),
    metadata: jsonb('metadata'),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (t) => [
    index('trigger_definitions_type_idx').on(t.type),
    index('trigger_definitions_enabled_idx').on(t.enabled),
    index('trigger_definitions_topic_idx').on(t.topic),
    index('trigger_definitions_source_idx').on(t.source),
    index('trigger_definitions_tags_gin_idx').using('gin', t.tags),
  ],
);

const triggerIdempotencyTable = nsTriggers.table(
  'trigger_idempotency',
  {
    key: text('key').primaryKey(),
    state: varchar('state', { length: 20 }).notNull(),
    ownerToken: varchar('owner_token', { length: 64 }),
    expiresAt: timestamp('expires_at', { withTimezone: true, precision: 3 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (t) => [
    index('trigger_idempotency_state_idx').on(t.state),
    index('trigger_idempotency_expires_at_idx').on(t.expiresAt),
  ],
);

const triggerDlqTable = nsTriggers.table(
  'trigger_dlq',
  {
    id: varchar('id', { length: 191 }).primaryKey(),
    triggerId: varchar('trigger_id', { length: 100 }).notNull(),
    event: jsonb('event').notNull(),
    reason: text('reason').notNull(),
    failedAt: timestamp('failed_at', { withTimezone: true, precision: 3 }).notNull(),
    attempts: integer('attempts').notNull(),
    replayedAt: timestamp('replayed_at', { withTimezone: true, precision: 3 }),
  },
  (t) => [
    index('trigger_dlq_trigger_id_idx').on(t.triggerId),
    index('trigger_dlq_failed_at_idx').on(t.failedAt),
  ],
);

/** Typed Drizzle table shape for `ns_triggers.trigger_events`. */
export interface TriggerEventsTable extends PgTable {
  readonly id: PgColumn;
  readonly triggerId: PgColumn;
  readonly triggerType: PgColumn;
  readonly status: PgColumn;
  readonly attempt: PgColumn;
  readonly payload: PgColumn;
  readonly contentHash: PgColumn;
  readonly idempotencyKey: PgColumn;
  readonly requestHeaders: PgColumn;
  readonly traceparent: PgColumn;
  readonly tracestate: PgColumn;
  readonly metadata: PgColumn;
  readonly actionResults: PgColumn;
  readonly error: PgColumn;
  readonly detectedAt: PgColumn;
  readonly createdAt: PgColumn;
  readonly updatedAt: PgColumn;
}

/** Typed Drizzle table shape for `ns_triggers.trigger_definitions`. */
export interface TriggerDefinitionsTable extends PgTable {
  readonly id: PgColumn;
  readonly name: PgColumn;
  readonly description: PgColumn;
  readonly type: PgColumn;
  readonly enabled: PgColumn;
  readonly topic: PgColumn;
  readonly tags: PgColumn;
  readonly source: PgColumn;
  readonly config: PgColumn;
  readonly metadata: PgColumn;
  readonly createdAt: PgColumn;
  readonly updatedAt: PgColumn;
}

/** Typed Drizzle table shape for `ns_triggers.trigger_idempotency`. */
export interface TriggerIdempotencyTable extends PgTable {
  readonly key: PgColumn;
  readonly state: PgColumn;
  readonly ownerToken: PgColumn;
  readonly expiresAt: PgColumn;
  readonly createdAt: PgColumn;
  readonly updatedAt: PgColumn;
}

/** Typed Drizzle table shape for `ns_triggers.trigger_dlq`. */
export interface TriggerDlqTable extends PgTable {
  readonly id: PgColumn;
  readonly triggerId: PgColumn;
  readonly event: PgColumn;
  readonly reason: PgColumn;
  readonly failedAt: PgColumn;
  readonly attempts: PgColumn;
  readonly replayedAt: PgColumn;
}

/** Persisted trigger events table. */
export const triggerEvents: TriggerEventsTable = triggerEventsTable;
/** Dynamic trigger definitions table. */
export const triggerDefinitions: TriggerDefinitionsTable = triggerDefinitionsTable;
/** Trigger idempotency deduplication table. */
export const triggerIdempotency: TriggerIdempotencyTable = triggerIdempotencyTable;
/** Trigger dead-letter queue table. */
export const triggerDlq: TriggerDlqTable = triggerDlqTable;
