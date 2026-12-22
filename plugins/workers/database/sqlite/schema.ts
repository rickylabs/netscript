/**
 * SQLite and Turso Drizzle schema for the `ns_workers` plugin space.
 *
 * Uses space-prefixed tables (`ns_workers__*`), `text({ mode: 'json' })` for JSON
 * and `tags` (queryable via `json_each`), and durable `worker_idempotency`.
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

const jobDefinitionsTable = sqliteTable(
  'ns_workers__job_definitions',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    description: text('description'),
    topic: text('topic').notNull().default('default'),
    source: text('source').notNull().default('database'),
    pluginId: text('plugin_id'),
    executionType: text('execution_type').notNull().default('deno'),
    entrypoint: text('entrypoint'),
    sourceUrl: text('source_url'),
    importMapUrl: text('import_map_url'),
    allowedImportHosts: text('allowed_import_hosts', { mode: 'json' }),
    taskId: text('task_id'),
    taskType: text('task_type'),
    wrapperType: text('wrapper_type'),
    wrapperConfig: text('wrapper_config', { mode: 'json' }),
    schedule: text('schedule'),
    timezone: text('timezone').notNull().default('UTC'),
    timeout: integer('timeout').notNull().default(300_000),
    maxRetries: integer('max_retries').notNull().default(3),
    retryDelay: integer('retry_delay').notNull().default(1000),
    priority: integer('priority').notNull().default(50),
    maxConcurrency: integer('max_concurrency').notNull().default(1),
    persist: integer('persist', { mode: 'boolean' }).notNull().default(true),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    permissions: text('permissions', { mode: 'json' }),
    tags: text('tags', { mode: 'json' }).$type<string[]>().notNull().default([]),
    metadata: text('metadata', { mode: 'json' }),
    retention: text('retention', { mode: 'json' }),
    signature: text('signature', { mode: 'json' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [
    index('ns_workers__job_defs_topic_idx').on(t.topic),
    index('ns_workers__job_defs_source_idx').on(t.source),
    index('ns_workers__job_defs_plugin_id_idx').on(t.pluginId),
    index('ns_workers__job_defs_enabled_idx').on(t.enabled),
    index('ns_workers__job_defs_schedule_idx').on(t.schedule),
  ],
);

const taskDefinitionsTable = sqliteTable(
  'ns_workers__task_definitions',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    description: text('description'),
    type: text('type').notNull(),
    source: text('source').notNull().default('local'),
    entrypoint: text('entrypoint').notNull(),
    sourceUrl: text('source_url'),
    importMapUrl: text('import_map_url'),
    args: text('args', { mode: 'json' }),
    cwd: text('cwd'),
    env: text('env', { mode: 'json' }),
    timeout: integer('timeout').notNull().default(300_000),
    permissions: text('permissions', { mode: 'json' }),
    pluginId: text('plugin_id'),
    inlineScript: text('inline_script'),
    runtimeConfig: text('runtime_config', { mode: 'json' }),
    tags: text('tags', { mode: 'json' }).$type<string[]>().notNull().default([]),
    metadata: text('metadata', { mode: 'json' }),
    jobId: text('job_id').references(() => jobDefinitionsTable.id, { onDelete: 'set null' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [
    index('ns_workers__task_defs_type_idx').on(t.type),
    index('ns_workers__task_defs_source_idx').on(t.source),
    index('ns_workers__task_defs_plugin_id_idx').on(t.pluginId),
  ],
);

const wrapperTypesTable = sqliteTable(
  'ns_workers__wrapper_types',
  {
    type: text('type').primaryKey(),
    name: text('name').notNull(),
    description: text('description'),
    entrypoint: text('entrypoint'),
    pluginId: text('plugin_id'),
    builtIn: integer('built_in', { mode: 'boolean' }).notNull().default(false),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [index('ns_workers__wrapper_types_plugin_id_idx').on(t.pluginId)],
);

const jobExecutionHistoryTable = sqliteTable(
  'ns_workers__job_execution_history',
  {
    id: text('id').primaryKey(),
    jobId: text('job_id').notNull(),
    topic: text('topic').notNull().default('default'),
    concept: text('concept').notNull().default('job'),
    status: text('status').notNull(),
    triggeredBy: text('triggered_by').notNull(),
    triggeredAt: integer('triggered_at', { mode: 'timestamp_ms' }).notNull(),
    startedAt: integer('started_at', { mode: 'timestamp_ms' }),
    completedAt: integer('completed_at', { mode: 'timestamp_ms' }),
    exitCode: integer('exit_code'),
    duration: integer('duration'),
    error: text('error'),
    result: text('result', { mode: 'json' }),
    record: text('record', { mode: 'json' }).notNull(),
  },
  (t) => [
    index('ns_workers__job_exec_hist_job_id_idx').on(t.jobId),
    index('ns_workers__job_exec_hist_status_idx').on(t.status),
    index('ns_workers__job_exec_hist_trig_at_idx').on(t.triggeredAt),
  ],
);

const workerIdempotencyTable = sqliteTable(
  'ns_workers__worker_idempotency',
  {
    key: text('key').primaryKey(),
    state: text('state').notNull(),
    ownerToken: text('owner_token'),
    concept: text('concept').notNull(),
    targetId: text('target_id').notNull(),
    executionId: text('execution_id'),
    messageId: text('message_id'),
    appliedMetadata: text('applied_metadata', { mode: 'json' }),
    quarantineRecord: text('quarantine_record', { mode: 'json' }),
    pendingCompletion: integer('pending_completion', { mode: 'boolean' }).notNull().default(false),
    settledMessageId: text('settled_message_id'),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [
    index('ns_workers__idemp_state_idx').on(t.state),
    index('ns_workers__idemp_expires_at_idx').on(t.expiresAt),
    index('ns_workers__idemp_settled_msg_idx').on(t.settledMessageId),
  ],
);

/** Typed Drizzle table shape for `ns_workers__job_definitions`. */
export interface JobDefinitionsTable extends SQLiteTable {
  readonly id: SQLiteColumn;
  readonly name: SQLiteColumn;
  readonly description: SQLiteColumn;
  readonly topic: SQLiteColumn;
  readonly source: SQLiteColumn;
  readonly pluginId: SQLiteColumn;
  readonly executionType: SQLiteColumn;
  readonly entrypoint: SQLiteColumn;
  readonly sourceUrl: SQLiteColumn;
  readonly importMapUrl: SQLiteColumn;
  readonly allowedImportHosts: SQLiteColumn;
  readonly taskId: SQLiteColumn;
  readonly taskType: SQLiteColumn;
  readonly wrapperType: SQLiteColumn;
  readonly wrapperConfig: SQLiteColumn;
  readonly schedule: SQLiteColumn;
  readonly timezone: SQLiteColumn;
  readonly timeout: SQLiteColumn;
  readonly maxRetries: SQLiteColumn;
  readonly retryDelay: SQLiteColumn;
  readonly priority: SQLiteColumn;
  readonly maxConcurrency: SQLiteColumn;
  readonly persist: SQLiteColumn;
  readonly enabled: SQLiteColumn;
  readonly permissions: SQLiteColumn;
  readonly tags: SQLiteColumn;
  readonly metadata: SQLiteColumn;
  readonly retention: SQLiteColumn;
  readonly signature: SQLiteColumn;
  readonly createdAt: SQLiteColumn;
  readonly updatedAt: SQLiteColumn;
}

/** Typed Drizzle table shape for `ns_workers__task_definitions`. */
export interface TaskDefinitionsTable extends SQLiteTable {
  readonly id: SQLiteColumn;
  readonly name: SQLiteColumn;
  readonly description: SQLiteColumn;
  readonly type: SQLiteColumn;
  readonly source: SQLiteColumn;
  readonly entrypoint: SQLiteColumn;
  readonly sourceUrl: SQLiteColumn;
  readonly importMapUrl: SQLiteColumn;
  readonly args: SQLiteColumn;
  readonly cwd: SQLiteColumn;
  readonly env: SQLiteColumn;
  readonly timeout: SQLiteColumn;
  readonly permissions: SQLiteColumn;
  readonly pluginId: SQLiteColumn;
  readonly inlineScript: SQLiteColumn;
  readonly runtimeConfig: SQLiteColumn;
  readonly tags: SQLiteColumn;
  readonly metadata: SQLiteColumn;
  readonly jobId: SQLiteColumn;
  readonly createdAt: SQLiteColumn;
  readonly updatedAt: SQLiteColumn;
}

/** Typed Drizzle table shape for `ns_workers__wrapper_types`. */
export interface WrapperTypesTable extends SQLiteTable {
  readonly type: SQLiteColumn;
  readonly name: SQLiteColumn;
  readonly description: SQLiteColumn;
  readonly entrypoint: SQLiteColumn;
  readonly pluginId: SQLiteColumn;
  readonly builtIn: SQLiteColumn;
  readonly createdAt: SQLiteColumn;
  readonly updatedAt: SQLiteColumn;
}

/** Typed Drizzle table shape for `ns_workers__job_execution_history`. */
export interface JobExecutionHistoryTable extends SQLiteTable {
  readonly id: SQLiteColumn;
  readonly jobId: SQLiteColumn;
  readonly topic: SQLiteColumn;
  readonly concept: SQLiteColumn;
  readonly status: SQLiteColumn;
  readonly triggeredBy: SQLiteColumn;
  readonly triggeredAt: SQLiteColumn;
  readonly startedAt: SQLiteColumn;
  readonly completedAt: SQLiteColumn;
  readonly exitCode: SQLiteColumn;
  readonly duration: SQLiteColumn;
  readonly error: SQLiteColumn;
  readonly result: SQLiteColumn;
  readonly record: SQLiteColumn;
}

/** Typed Drizzle table shape for `ns_workers__worker_idempotency`. */
export interface WorkerIdempotencyTable extends SQLiteTable {
  readonly key: SQLiteColumn;
  readonly state: SQLiteColumn;
  readonly ownerToken: SQLiteColumn;
  readonly concept: SQLiteColumn;
  readonly targetId: SQLiteColumn;
  readonly executionId: SQLiteColumn;
  readonly messageId: SQLiteColumn;
  readonly appliedMetadata: SQLiteColumn;
  readonly quarantineRecord: SQLiteColumn;
  readonly pendingCompletion: SQLiteColumn;
  readonly settledMessageId: SQLiteColumn;
  readonly expiresAt: SQLiteColumn;
  readonly createdAt: SQLiteColumn;
  readonly updatedAt: SQLiteColumn;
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
