/**
 * PostgreSQL 18 Drizzle schema for the `ns_workers` plugin space.
 *
 * Uses native PostgreSQL `text[]` with GIN indexes on `tags` and adds durable
 * PostgreSQL storage for `worker_idempotency` alongside job/task definitions
 * and execution history.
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

const nsWorkers: PgSchema<'ns_workers'> = pgSchema('ns_workers');

const jobDefinitionsTable = nsWorkers.table(
  'job_definitions',
  {
    id: varchar('id', { length: 100 }).primaryKey(),
    name: varchar('name', { length: 255 }).notNull(),
    description: text('description'),
    topic: varchar('topic', { length: 100 }).notNull().default('default'),
    source: varchar('source', { length: 20 }).notNull().default('database'),
    pluginId: varchar('plugin_id', { length: 100 }),
    executionType: varchar('execution_type', { length: 20 }).notNull().default('deno'),
    entrypoint: varchar('entrypoint', { length: 500 }),
    sourceUrl: varchar('source_url', { length: 1000 }),
    importMapUrl: varchar('import_map_url', { length: 1000 }),
    allowedImportHosts: jsonb('allowed_import_hosts'),
    taskId: varchar('task_id', { length: 100 }),
    taskType: varchar('task_type', { length: 20 }),
    wrapperType: varchar('wrapper_type', { length: 50 }),
    wrapperConfig: jsonb('wrapper_config'),
    schedule: varchar('schedule', { length: 100 }),
    timezone: varchar('timezone', { length: 50 }).notNull().default('UTC'),
    timeout: integer('timeout').notNull().default(300_000),
    maxRetries: integer('max_retries').notNull().default(3),
    retryDelay: integer('retry_delay').notNull().default(1000),
    priority: integer('priority').notNull().default(50),
    maxConcurrency: integer('max_concurrency').notNull().default(1),
    persist: boolean('persist').notNull().default(true),
    enabled: boolean('enabled').notNull().default(true),
    permissions: jsonb('permissions'),
    tags: text('tags').array().notNull().default(sql`'{}'::text[]`),
    metadata: jsonb('metadata'),
    retention: jsonb('retention'),
    signature: jsonb('signature'),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (t) => [
    index('job_definitions_topic_idx').on(t.topic),
    index('job_definitions_source_idx').on(t.source),
    index('job_definitions_plugin_id_idx').on(t.pluginId),
    index('job_definitions_enabled_idx').on(t.enabled),
    index('job_definitions_schedule_idx').on(t.schedule),
    index('job_definitions_tags_gin_idx').using('gin', t.tags),
  ],
);

const taskDefinitionsTable = nsWorkers.table(
  'task_definitions',
  {
    id: varchar('id', { length: 100 }).primaryKey(),
    name: varchar('name', { length: 255 }).notNull(),
    description: text('description'),
    type: varchar('type', { length: 20 }).notNull(),
    source: varchar('source', { length: 20 }).notNull().default('local'),
    entrypoint: varchar('entrypoint', { length: 500 }).notNull(),
    sourceUrl: varchar('source_url', { length: 1000 }),
    importMapUrl: varchar('import_map_url', { length: 1000 }),
    args: jsonb('args'),
    cwd: varchar('cwd', { length: 500 }),
    env: jsonb('env'),
    timeout: integer('timeout').notNull().default(300_000),
    permissions: jsonb('permissions'),
    pluginId: varchar('plugin_id', { length: 100 }),
    inlineScript: text('inline_script'),
    runtimeConfig: jsonb('runtime_config'),
    tags: text('tags').array().notNull().default(sql`'{}'::text[]`),
    metadata: jsonb('metadata'),
    jobId: varchar('job_id', { length: 100 }).references(() => jobDefinitionsTable.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (t) => [
    index('task_definitions_type_idx').on(t.type),
    index('task_definitions_source_idx').on(t.source),
    index('task_definitions_plugin_id_idx').on(t.pluginId),
    index('task_definitions_tags_gin_idx').using('gin', t.tags),
  ],
);

const wrapperTypesTable = nsWorkers.table(
  'wrapper_types',
  {
    type: varchar('type', { length: 50 }).primaryKey(),
    name: varchar('name', { length: 255 }).notNull(),
    description: text('description'),
    entrypoint: varchar('entrypoint', { length: 500 }),
    pluginId: varchar('plugin_id', { length: 100 }),
    builtIn: boolean('built_in').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (t) => [index('wrapper_types_plugin_id_idx').on(t.pluginId)],
);

const jobExecutionHistoryTable = nsWorkers.table(
  'job_execution_history',
  {
    id: varchar('id', { length: 191 }).primaryKey(),
    jobId: varchar('job_id', { length: 100 }).notNull(),
    topic: varchar('topic', { length: 100 }).notNull().default('default'),
    concept: varchar('concept', { length: 16 }).notNull().default('job'),
    status: varchar('status', { length: 20 }).notNull(),
    triggeredBy: varchar('triggered_by', { length: 20 }).notNull(),
    triggeredAt: timestamp('triggered_at', { withTimezone: true, precision: 3 }).notNull(),
    startedAt: timestamp('started_at', { withTimezone: true, precision: 3 }),
    completedAt: timestamp('completed_at', { withTimezone: true, precision: 3 }),
    exitCode: integer('exit_code'),
    duration: integer('duration'),
    error: text('error'),
    result: jsonb('result'),
    record: jsonb('record').notNull(),
  },
  (t) => [
    index('job_execution_history_job_id_idx').on(t.jobId),
    index('job_execution_history_status_idx').on(t.status),
    index('job_execution_history_triggered_at_idx').on(t.triggeredAt),
  ],
);

const workerIdempotencyTable = nsWorkers.table(
  'worker_idempotency',
  {
    key: text('key').primaryKey(),
    state: varchar('state', { length: 20 }).notNull(),
    ownerToken: text('owner_token'),
    concept: varchar('concept', { length: 16 }).notNull(),
    targetId: varchar('target_id', { length: 200 }).notNull(),
    executionId: text('execution_id'),
    messageId: text('message_id'),
    appliedMetadata: jsonb('applied_metadata'),
    quarantineRecord: jsonb('quarantine_record'),
    pendingCompletion: boolean('pending_completion').notNull().default(false),
    settledMessageId: text('settled_message_id'),
    expiresAt: timestamp('expires_at', { withTimezone: true, precision: 3 }),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (t) => [
    index('worker_idempotency_state_idx').on(t.state),
    index('worker_idempotency_expires_at_idx').on(t.expiresAt),
    index('worker_idempotency_settled_msg_idx').on(t.settledMessageId),
  ],
);

/** Typed Drizzle table shape for `ns_workers.job_definitions`. */
export interface JobDefinitionsTable extends PgTable {
  readonly id: PgColumn;
  readonly name: PgColumn;
  readonly description: PgColumn;
  readonly topic: PgColumn;
  readonly source: PgColumn;
  readonly pluginId: PgColumn;
  readonly executionType: PgColumn;
  readonly entrypoint: PgColumn;
  readonly sourceUrl: PgColumn;
  readonly importMapUrl: PgColumn;
  readonly allowedImportHosts: PgColumn;
  readonly taskId: PgColumn;
  readonly taskType: PgColumn;
  readonly wrapperType: PgColumn;
  readonly wrapperConfig: PgColumn;
  readonly schedule: PgColumn;
  readonly timezone: PgColumn;
  readonly timeout: PgColumn;
  readonly maxRetries: PgColumn;
  readonly retryDelay: PgColumn;
  readonly priority: PgColumn;
  readonly maxConcurrency: PgColumn;
  readonly persist: PgColumn;
  readonly enabled: PgColumn;
  readonly permissions: PgColumn;
  readonly tags: PgColumn;
  readonly metadata: PgColumn;
  readonly retention: PgColumn;
  readonly signature: PgColumn;
  readonly createdAt: PgColumn;
  readonly updatedAt: PgColumn;
}

/** Typed Drizzle table shape for `ns_workers.task_definitions`. */
export interface TaskDefinitionsTable extends PgTable {
  readonly id: PgColumn;
  readonly name: PgColumn;
  readonly description: PgColumn;
  readonly type: PgColumn;
  readonly source: PgColumn;
  readonly entrypoint: PgColumn;
  readonly sourceUrl: PgColumn;
  readonly importMapUrl: PgColumn;
  readonly args: PgColumn;
  readonly cwd: PgColumn;
  readonly env: PgColumn;
  readonly timeout: PgColumn;
  readonly permissions: PgColumn;
  readonly pluginId: PgColumn;
  readonly inlineScript: PgColumn;
  readonly runtimeConfig: PgColumn;
  readonly tags: PgColumn;
  readonly metadata: PgColumn;
  readonly jobId: PgColumn;
  readonly createdAt: PgColumn;
  readonly updatedAt: PgColumn;
}

/** Typed Drizzle table shape for `ns_workers.wrapper_types`. */
export interface WrapperTypesTable extends PgTable {
  readonly type: PgColumn;
  readonly name: PgColumn;
  readonly description: PgColumn;
  readonly entrypoint: PgColumn;
  readonly pluginId: PgColumn;
  readonly builtIn: PgColumn;
  readonly createdAt: PgColumn;
  readonly updatedAt: PgColumn;
}

/** Typed Drizzle table shape for `ns_workers.job_execution_history`. */
export interface JobExecutionHistoryTable extends PgTable {
  readonly id: PgColumn;
  readonly jobId: PgColumn;
  readonly topic: PgColumn;
  readonly concept: PgColumn;
  readonly status: PgColumn;
  readonly triggeredBy: PgColumn;
  readonly triggeredAt: PgColumn;
  readonly startedAt: PgColumn;
  readonly completedAt: PgColumn;
  readonly exitCode: PgColumn;
  readonly duration: PgColumn;
  readonly error: PgColumn;
  readonly result: PgColumn;
  readonly record: PgColumn;
}

/** Typed Drizzle table shape for `ns_workers.worker_idempotency`. */
export interface WorkerIdempotencyTable extends PgTable {
  readonly key: PgColumn;
  readonly state: PgColumn;
  readonly ownerToken: PgColumn;
  readonly concept: PgColumn;
  readonly targetId: PgColumn;
  readonly executionId: PgColumn;
  readonly messageId: PgColumn;
  readonly appliedMetadata: PgColumn;
  readonly quarantineRecord: PgColumn;
  readonly pendingCompletion: PgColumn;
  readonly settledMessageId: PgColumn;
  readonly expiresAt: PgColumn;
  readonly createdAt: PgColumn;
  readonly updatedAt: PgColumn;
}

/** Worker job definitions table. */
export const jobDefinitions: JobDefinitionsTable = jobDefinitionsTable;
/** Worker task definitions table. */
export const taskDefinitions: TaskDefinitionsTable = taskDefinitionsTable;
/** Worker wrapper type registry table. */
export const wrapperTypes: WrapperTypesTable = wrapperTypesTable;
/** Archived worker job execution history table. */
export const jobExecutionHistory: JobExecutionHistoryTable = jobExecutionHistoryTable;
/** Durable worker idempotency and quarantine table. */
export const workerIdempotency: WorkerIdempotencyTable = workerIdempotencyTable;
