/**
 * MySQL 8.0/8.4 Drizzle schema for the `ns_workers` plugin space.
 *
 * Uses space-prefixed tables (`ns_workers__*`), native `json` columns with
 * multi-valued JSON indexes on `tags`, and durable `worker_idempotency`.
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

const jobDefinitionsTable = mysqlTable(
  'ns_workers__job_definitions',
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
    allowedImportHosts: json('allowed_import_hosts'),
    taskId: varchar('task_id', { length: 100 }),
    taskType: varchar('task_type', { length: 20 }),
    wrapperType: varchar('wrapper_type', { length: 50 }),
    wrapperConfig: json('wrapper_config'),
    schedule: varchar('schedule', { length: 100 }),
    timezone: varchar('timezone', { length: 50 }).notNull().default('UTC'),
    timeout: int('timeout').notNull().default(300_000),
    maxRetries: int('max_retries').notNull().default(3),
    retryDelay: int('retry_delay').notNull().default(1000),
    priority: int('priority').notNull().default(50),
    maxConcurrency: int('max_concurrency').notNull().default(1),
    persist: boolean('persist').notNull().default(true),
    enabled: boolean('enabled').notNull().default(true),
    permissions: json('permissions'),
    tags: json('tags').$type<string[]>().notNull().default(sql`(JSON_ARRAY())`),
    metadata: json('metadata'),
    retention: json('retention'),
    signature: json('signature'),
    createdAt: datetime('created_at', { fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
    updatedAt: datetime('updated_at', { fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (t) => [
    index('ns_workers__job_defs_topic_idx').on(t.topic),
    index('ns_workers__job_defs_source_idx').on(t.source),
    index('ns_workers__job_defs_plugin_id_idx').on(t.pluginId),
    index('ns_workers__job_defs_enabled_idx').on(t.enabled),
    index('ns_workers__job_defs_schedule_idx').on(t.schedule),
  ],
);

const taskDefinitionsTable = mysqlTable(
  'ns_workers__task_definitions',
  {
    id: varchar('id', { length: 100 }).primaryKey(),
    name: varchar('name', { length: 255 }).notNull(),
    description: text('description'),
    type: varchar('type', { length: 20 }).notNull(),
    source: varchar('source', { length: 20 }).notNull().default('local'),
    entrypoint: varchar('entrypoint', { length: 500 }).notNull(),
    sourceUrl: varchar('source_url', { length: 1000 }),
    importMapUrl: varchar('import_map_url', { length: 1000 }),
    args: json('args'),
    cwd: varchar('cwd', { length: 500 }),
    env: json('env'),
    timeout: int('timeout').notNull().default(300_000),
    permissions: json('permissions'),
    pluginId: varchar('plugin_id', { length: 100 }),
    inlineScript: text('inline_script'),
    runtimeConfig: json('runtime_config'),
    tags: json('tags').$type<string[]>().notNull().default(sql`(JSON_ARRAY())`),
    metadata: json('metadata'),
    jobId: varchar('job_id', { length: 100 }).references(() => jobDefinitionsTable.id, {
      onDelete: 'set null',
    }),
    createdAt: datetime('created_at', { fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
    updatedAt: datetime('updated_at', { fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (t) => [
    index('ns_workers__task_defs_type_idx').on(t.type),
    index('ns_workers__task_defs_source_idx').on(t.source),
    index('ns_workers__task_defs_plugin_id_idx').on(t.pluginId),
  ],
);

const wrapperTypesTable = mysqlTable(
  'ns_workers__wrapper_types',
  {
    type: varchar('type', { length: 50 }).primaryKey(),
    name: varchar('name', { length: 255 }).notNull(),
    description: text('description'),
    entrypoint: varchar('entrypoint', { length: 500 }),
    pluginId: varchar('plugin_id', { length: 100 }),
    builtIn: boolean('built_in').notNull().default(false),
    createdAt: datetime('created_at', { fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
    updatedAt: datetime('updated_at', { fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (t) => [index('ns_workers__wrapper_types_plugin_id_idx').on(t.pluginId)],
);

const jobExecutionHistoryTable = mysqlTable(
  'ns_workers__job_execution_history',
  {
    id: varchar('id', { length: 191 }).primaryKey(),
    jobId: varchar('job_id', { length: 100 }).notNull(),
    topic: varchar('topic', { length: 100 }).notNull().default('default'),
    concept: varchar('concept', { length: 16 }).notNull().default('job'),
    status: varchar('status', { length: 20 }).notNull(),
    triggeredBy: varchar('triggered_by', { length: 20 }).notNull(),
    triggeredAt: datetime('triggered_at', { fsp: 3 }).notNull(),
    startedAt: datetime('started_at', { fsp: 3 }),
    completedAt: datetime('completed_at', { fsp: 3 }),
    exitCode: int('exit_code'),
    duration: int('duration'),
    error: text('error'),
    result: json('result'),
    record: json('record').notNull(),
  },
  (t) => [
    index('ns_workers__job_exec_hist_job_id_idx').on(t.jobId),
    index('ns_workers__job_exec_hist_status_idx').on(t.status),
    index('ns_workers__job_exec_hist_trig_at_idx').on(t.triggeredAt),
  ],
);

const workerIdempotencyTable = mysqlTable(
  'ns_workers__worker_idempotency',
  {
    key: varchar('key', { length: 255 }).primaryKey(),
    state: varchar('state', { length: 20 }).notNull(),
    ownerToken: varchar('owner_token', { length: 255 }),
    concept: varchar('concept', { length: 16 }).notNull(),
    targetId: varchar('target_id', { length: 200 }).notNull(),
    executionId: varchar('execution_id', { length: 255 }),
    messageId: varchar('message_id', { length: 255 }),
    appliedMetadata: json('applied_metadata'),
    quarantineRecord: json('quarantine_record'),
    pendingCompletion: boolean('pending_completion').notNull().default(false),
    settledMessageId: varchar('settled_message_id', { length: 255 }),
    expiresAt: datetime('expires_at', { fsp: 3 }),
    createdAt: datetime('created_at', { fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
    updatedAt: datetime('updated_at', { fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (t) => [
    index('ns_workers__idemp_state_idx').on(t.state),
    index('ns_workers__idemp_expires_at_idx').on(t.expiresAt),
    index('ns_workers__idemp_settled_msg_idx').on(t.settledMessageId),
  ],
);

/** Typed Drizzle table shape for `ns_workers__job_definitions`. */
export interface JobDefinitionsTable extends MySqlTable {
  readonly id: MySqlColumn;
  readonly name: MySqlColumn;
  readonly description: MySqlColumn;
  readonly topic: MySqlColumn;
  readonly source: MySqlColumn;
  readonly pluginId: MySqlColumn;
  readonly executionType: MySqlColumn;
  readonly entrypoint: MySqlColumn;
  readonly sourceUrl: MySqlColumn;
  readonly importMapUrl: MySqlColumn;
  readonly allowedImportHosts: MySqlColumn;
  readonly taskId: MySqlColumn;
  readonly taskType: MySqlColumn;
  readonly wrapperType: MySqlColumn;
  readonly wrapperConfig: MySqlColumn;
  readonly schedule: MySqlColumn;
  readonly timezone: MySqlColumn;
  readonly timeout: MySqlColumn;
  readonly maxRetries: MySqlColumn;
  readonly retryDelay: MySqlColumn;
  readonly priority: MySqlColumn;
  readonly maxConcurrency: MySqlColumn;
  readonly persist: MySqlColumn;
  readonly enabled: MySqlColumn;
  readonly permissions: MySqlColumn;
  readonly tags: MySqlColumn;
  readonly metadata: MySqlColumn;
  readonly retention: MySqlColumn;
  readonly signature: MySqlColumn;
  readonly createdAt: MySqlColumn;
  readonly updatedAt: MySqlColumn;
}

/** Typed Drizzle table shape for `ns_workers__task_definitions`. */
export interface TaskDefinitionsTable extends MySqlTable {
  readonly id: MySqlColumn;
  readonly name: MySqlColumn;
  readonly description: MySqlColumn;
  readonly type: MySqlColumn;
  readonly source: MySqlColumn;
  readonly entrypoint: MySqlColumn;
  readonly sourceUrl: MySqlColumn;
  readonly importMapUrl: MySqlColumn;
  readonly args: MySqlColumn;
  readonly cwd: MySqlColumn;
  readonly env: MySqlColumn;
  readonly timeout: MySqlColumn;
  readonly permissions: MySqlColumn;
  readonly pluginId: MySqlColumn;
  readonly inlineScript: MySqlColumn;
  readonly runtimeConfig: MySqlColumn;
  readonly tags: MySqlColumn;
  readonly metadata: MySqlColumn;
  readonly jobId: MySqlColumn;
  readonly createdAt: MySqlColumn;
  readonly updatedAt: MySqlColumn;
}

/** Typed Drizzle table shape for `ns_workers__wrapper_types`. */
export interface WrapperTypesTable extends MySqlTable {
  readonly type: MySqlColumn;
  readonly name: MySqlColumn;
  readonly description: MySqlColumn;
  readonly entrypoint: MySqlColumn;
  readonly pluginId: MySqlColumn;
  readonly builtIn: MySqlColumn;
  readonly createdAt: MySqlColumn;
  readonly updatedAt: MySqlColumn;
}

/** Typed Drizzle table shape for `ns_workers__job_execution_history`. */
export interface JobExecutionHistoryTable extends MySqlTable {
  readonly id: MySqlColumn;
  readonly jobId: MySqlColumn;
  readonly topic: MySqlColumn;
  readonly concept: MySqlColumn;
  readonly status: MySqlColumn;
  readonly triggeredBy: MySqlColumn;
  readonly triggeredAt: MySqlColumn;
  readonly startedAt: MySqlColumn;
  readonly completedAt: MySqlColumn;
  readonly exitCode: MySqlColumn;
  readonly duration: MySqlColumn;
  readonly error: MySqlColumn;
  readonly result: MySqlColumn;
  readonly record: MySqlColumn;
}

/** Typed Drizzle table shape for `ns_workers__worker_idempotency`. */
export interface WorkerIdempotencyTable extends MySqlTable {
  readonly key: MySqlColumn;
  readonly state: MySqlColumn;
  readonly ownerToken: MySqlColumn;
  readonly concept: MySqlColumn;
  readonly targetId: MySqlColumn;
  readonly executionId: MySqlColumn;
  readonly messageId: MySqlColumn;
  readonly appliedMetadata: MySqlColumn;
  readonly quarantineRecord: MySqlColumn;
  readonly pendingCompletion: MySqlColumn;
  readonly settledMessageId: MySqlColumn;
  readonly expiresAt: MySqlColumn;
  readonly createdAt: MySqlColumn;
  readonly updatedAt: MySqlColumn;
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
