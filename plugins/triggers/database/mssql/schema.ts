/**
 * SQL Server 2022+ Drizzle schema for the `ns_triggers` plugin space.
 *
 * Uses native `mssqlSchema('ns_triggers')`, `nvarchar(max)` with `ISJSON` CHECK
 * constraints on `tags` (queryable via `OPENJSON`), durable events, idempotency, and DLQ.
 *
 * @module
 */

import { sql } from 'drizzle-orm';
import {
  bit,
  check,
  datetime2,
  index,
  int,
  type MsSqlColumn,
  type MsSqlSchema,
  mssqlSchema,
  type MsSqlTable,
  nvarchar,
} from 'drizzle-orm/mssql-core';

const nsTriggers: MsSqlSchema<'ns_triggers'> = mssqlSchema('ns_triggers');

const triggerEventsTable = nsTriggers.table(
  'trigger_events',
  {
    id: nvarchar('id', { length: 191 }).primaryKey(),
    triggerId: nvarchar('trigger_id', { length: 100 }).notNull(),
    triggerType: nvarchar('trigger_type', { length: 50 }).notNull(),
    status: nvarchar('status', { length: 20 }).notNull(),
    attempt: int('attempt').notNull().default(1),
    payload: nvarchar('payload', { length: 'max' }),
    contentHash: nvarchar('content_hash', { length: 64 }),
    idempotencyKey: nvarchar('idempotency_key', { length: 256 }),
    requestHeaders: nvarchar('request_headers', { length: 'max' }),
    traceparent: nvarchar('traceparent', { length: 'max' }),
    tracestate: nvarchar('tracestate', { length: 'max' }),
    metadata: nvarchar('metadata', { length: 'max' }),
    actionResults: nvarchar('action_results', { length: 'max' }),
    error: nvarchar('error', { length: 'max' }),
    detectedAt: datetime2('detected_at', { precision: 3 }).notNull().default(sql`SYSUTCDATETIME()`),
    createdAt: datetime2('created_at', { precision: 3 }).notNull().default(sql`SYSUTCDATETIME()`),
    updatedAt: datetime2('updated_at', { precision: 3 }).notNull().default(sql`SYSUTCDATETIME()`),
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
    id: nvarchar('id', { length: 100 }).primaryKey(),
    name: nvarchar('name', { length: 255 }).notNull(),
    description: nvarchar('description', { length: 'max' }),
    type: nvarchar('type', { length: 50 }).notNull(),
    enabled: bit('enabled').notNull().default(true),
    topic: nvarchar('topic', { length: 100 }).notNull().default('default'),
    tags: nvarchar('tags', { length: 'max' }).notNull().default('[]'),
    source: nvarchar('source', { length: 20 }).notNull().default('code'),
    config: nvarchar('config', { length: 'max' }),
    metadata: nvarchar('metadata', { length: 'max' }),
    createdAt: datetime2('created_at', { precision: 3 }).notNull().default(sql`SYSUTCDATETIME()`),
    updatedAt: datetime2('updated_at', { precision: 3 }).notNull().default(sql`SYSUTCDATETIME()`),
  },
  (t) => [
    check('trigger_definitions_tags_json_chk', sql`ISJSON(${t.tags}) = 1`),
    index('trigger_definitions_type_idx').on(t.type),
    index('trigger_definitions_enabled_idx').on(t.enabled),
    index('trigger_definitions_topic_idx').on(t.topic),
    index('trigger_definitions_source_idx').on(t.source),
  ],
);

const triggerIdempotencyTable = nsTriggers.table(
  'trigger_idempotency',
  {
    key: nvarchar('key', { length: 450 }).primaryKey(),
    state: nvarchar('state', { length: 20 }).notNull(),
    ownerToken: nvarchar('owner_token', { length: 64 }),
    expiresAt: datetime2('expires_at', { precision: 3 }).notNull(),
    createdAt: datetime2('created_at', { precision: 3 }).notNull().default(sql`SYSUTCDATETIME()`),
    updatedAt: datetime2('updated_at', { precision: 3 }).notNull().default(sql`SYSUTCDATETIME()`),
  },
  (t) => [
    index('trigger_idempotency_state_idx').on(t.state),
    index('trigger_idempotency_expires_at_idx').on(t.expiresAt),
  ],
);

const triggerDlqTable = nsTriggers.table(
  'trigger_dlq',
  {
    id: nvarchar('id', { length: 191 }).primaryKey(),
    triggerId: nvarchar('trigger_id', { length: 100 }).notNull(),
    event: nvarchar('event', { length: 'max' }).notNull(),
    reason: nvarchar('reason', { length: 'max' }).notNull(),
    failedAt: datetime2('failed_at', { precision: 3 }).notNull(),
    attempts: int('attempts').notNull(),
    replayedAt: datetime2('replayed_at', { precision: 3 }),
  },
  (t) => [
    index('trigger_dlq_trigger_id_idx').on(t.triggerId),
    index('trigger_dlq_failed_at_idx').on(t.failedAt),
  ],
);

/** Typed Drizzle table shape for `[ns_triggers].[trigger_events]`. */
export interface TriggerEventsTable extends MsSqlTable {
  readonly id: MsSqlColumn;
  readonly triggerId: MsSqlColumn;
  readonly triggerType: MsSqlColumn;
  readonly status: MsSqlColumn;
  readonly attempt: MsSqlColumn;
  readonly payload: MsSqlColumn;
  readonly contentHash: MsSqlColumn;
  readonly idempotencyKey: MsSqlColumn;
  readonly requestHeaders: MsSqlColumn;
  readonly traceparent: MsSqlColumn;
  readonly tracestate: MsSqlColumn;
  readonly metadata: MsSqlColumn;
  readonly actionResults: MsSqlColumn;
  readonly error: MsSqlColumn;
  readonly detectedAt: MsSqlColumn;
  readonly createdAt: MsSqlColumn;
  readonly updatedAt: MsSqlColumn;
}

/** Typed Drizzle table shape for `[ns_triggers].[trigger_definitions]`. */
export interface TriggerDefinitionsTable extends MsSqlTable {
  readonly id: MsSqlColumn;
  readonly name: MsSqlColumn;
  readonly description: MsSqlColumn;
  readonly type: MsSqlColumn;
  readonly enabled: MsSqlColumn;
  readonly topic: MsSqlColumn;
  readonly tags: MsSqlColumn;
  readonly source: MsSqlColumn;
  readonly config: MsSqlColumn;
  readonly metadata: MsSqlColumn;
  readonly createdAt: MsSqlColumn;
  readonly updatedAt: MsSqlColumn;
}

/** Typed Drizzle table shape for `[ns_triggers].[trigger_idempotency]`. */
export interface TriggerIdempotencyTable extends MsSqlTable {
  readonly key: MsSqlColumn;
  readonly state: MsSqlColumn;
  readonly ownerToken: MsSqlColumn;
  readonly expiresAt: MsSqlColumn;
  readonly createdAt: MsSqlColumn;
  readonly updatedAt: MsSqlColumn;
}

/** Typed Drizzle table shape for `[ns_triggers].[trigger_dlq]`. */
export interface TriggerDlqTable extends MsSqlTable {
  readonly id: MsSqlColumn;
  readonly triggerId: MsSqlColumn;
  readonly event: MsSqlColumn;
  readonly reason: MsSqlColumn;
  readonly failedAt: MsSqlColumn;
  readonly attempts: MsSqlColumn;
  readonly replayedAt: MsSqlColumn;
}

/** Persisted trigger events table. */
export const triggerEvents: TriggerEventsTable = triggerEventsTable;
/** Dynamic trigger definitions table. */
export const triggerDefinitions: TriggerDefinitionsTable = triggerDefinitionsTable;
/** Trigger idempotency deduplication table. */
export const triggerIdempotency: TriggerIdempotencyTable = triggerIdempotencyTable;
/** Trigger dead-letter queue table. */
export const triggerDlq: TriggerDlqTable = triggerDlqTable;
