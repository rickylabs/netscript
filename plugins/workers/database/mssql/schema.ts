/**
 * SQL Server 2022+ Drizzle schema for the `ns_workers` plugin space.
 *
 * Uses native `mssqlSchema('ns_workers')`, `nvarchar(max)` with `ISJSON` CHECK
 * constraints on `tags` (queryable via `OPENJSON`), and durable `worker_idempotency`.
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

const nsWorkers: MsSqlSchema<'ns_workers'> = mssqlSchema('ns_workers');

const jobDefinitionsTable = nsWorkers.table(
  'job_definitions',
  {
    id: nvarchar('id', { length: 100 }).primaryKey(),
    name: nvarchar('name', { length: 255 }).notNull(),
    description: nvarchar('description', { length: 'max' }),
    topic: nvarchar('topic', { length: 100 }).notNull().default('default'),
    source: nvarchar('source', { length: 20 }).notNull().default('database'),
    pluginId: nvarchar('plugin_id', { length: 100 }),
    executionType: nvarchar('execution_type', { length: 20 }).notNull().default('deno'),
    entrypoint: nvarchar('entrypoint', { length: 500 }),
    sourceUrl: nvarchar('source_url', { length: 1000 }),
    importMapUrl: nvarchar('import_map_url', { length: 1000 }),
    allowedImportHosts: nvarchar('allowed_import_hosts', { length: 'max' }),
    taskId: nvarchar('task_id', { length: 100 }),
    taskType: nvarchar('task_type', { length: 20 }),
    wrapperType: nvarchar('wrapper_type', { length: 50 }),
    wrapperConfig: nvarchar('wrapper_config', { length: 'max' }),
    schedule: nvarchar('schedule', { length: 100 }),
    timezone: nvarchar('timezone', { length: 50 }).notNull().default('UTC'),
    timeout: int('timeout').notNull().default(300_000),
    maxRetries: int('max_retries').notNull().default(3),
    retryDelay: int('retry_delay').notNull().default(1000),
    priority: int('priority').notNull().default(50),
    maxConcurrency: int('max_concurrency').notNull().default(1),
    persist: bit('persist').notNull().default(true),
    enabled: bit('enabled').notNull().default(true),
    permissions: nvarchar('permissions', { length: 'max' }),
    tags: nvarchar('tags', { length: 'max' }).notNull().default('[]'),
    metadata: nvarchar('metadata', { length: 'max' }),
    retention: nvarchar('retention', { length: 'max' }),
    signature: nvarchar('signature', { length: 'max' }),
    createdAt: datetime2('created_at', { precision: 3 }).notNull().default(sql`SYSUTCDATETIME()`),
    updatedAt: datetime2('updated_at', { precision: 3 }).notNull().default(sql`SYSUTCDATETIME()`),
  },
  (t) => [
    check('job_definitions_tags_json_chk', sql`ISJSON(${t.tags}) = 1`),
    index('job_definitions_topic_idx').on(t.topic),
    index('job_definitions_source_idx').on(t.source),
    index('job_definitions_plugin_id_idx').on(t.pluginId),
    index('job_definitions_enabled_idx').on(t.enabled),
    index('job_definitions_schedule_idx').on(t.schedule),
  ],
);

const taskDefinitionsTable = nsWorkers.table(
  'task_definitions',
  {
    id: nvarchar('id', { length: 100 }).primaryKey(),
    name: nvarchar('name', { length: 255 }).notNull(),
    description: nvarchar('description', { length: 'max' }),
    type: nvarchar('type', { length: 20 }).notNull(),
    source: nvarchar('source', { length: 20 }).notNull().default('local'),
    entrypoint: nvarchar('entrypoint', { length: 500 }).notNull(),
    sourceUrl: nvarchar('source_url', { length: 1000 }),
    importMapUrl: nvarchar('import_map_url', { length: 1000 }),
    args: nvarchar('args', { length: 'max' }),
    cwd: nvarchar('cwd', { length: 500 }),
    env: nvarchar('env', { length: 'max' }),
    timeout: int('timeout').notNull().default(300_000),
    permissions: nvarchar('permissions', { length: 'max' }),
    pluginId: nvarchar('plugin_id', { length: 100 }),
    inlineScript: nvarchar('inline_script', { length: 'max' }),
    runtimeConfig: nvarchar('runtime_config', { length: 'max' }),
    tags: nvarchar('tags', { length: 'max' }).notNull().default('[]'),
    metadata: nvarchar('metadata', { length: 'max' }),
    jobId: nvarchar('job_id', { length: 100 }).references(() => jobDefinitionsTable.id, {
      onDelete: 'set null',
    }),
    createdAt: datetime2('created_at', { precision: 3 }).notNull().default(sql`SYSUTCDATETIME()`),
    updatedAt: datetime2('updated_at', { precision: 3 }).notNull().default(sql`SYSUTCDATETIME()`),
  },
  (t) => [
    check('task_definitions_tags_json_chk', sql`ISJSON(${t.tags}) = 1`),
    index('task_definitions_type_idx').on(t.type),
    index('task_definitions_source_idx').on(t.source),
    index('task_definitions_plugin_id_idx').on(t.pluginId),
  ],
);

const wrapperTypesTable = nsWorkers.table(
  'wrapper_types',
  {
    type: nvarchar('type', { length: 50 }).primaryKey(),
    name: nvarchar('name', { length: 255 }).notNull(),
    description: nvarchar('description', { length: 'max' }),
    entrypoint: nvarchar('entrypoint', { length: 500 }),
    pluginId: nvarchar('plugin_id', { length: 100 }),
    builtIn: bit('built_in').notNull().default(false),
    createdAt: datetime2('created_at', { precision: 3 }).notNull().default(sql`SYSUTCDATETIME()`),
    updatedAt: datetime2('updated_at', { precision: 3 }).notNull().default(sql`SYSUTCDATETIME()`),
  },
  (t) => [index('wrapper_types_plugin_id_idx').on(t.pluginId)],
);

const jobExecutionHistoryTable = nsWorkers.table(
  'job_execution_history',
  {
    id: nvarchar('id', { length: 191 }).primaryKey(),
    jobId: nvarchar('job_id', { length: 100 }).notNull(),
    topic: nvarchar('topic', { length: 100 }).notNull().default('default'),
    concept: nvarchar('concept', { length: 16 }).notNull().default('job'),
    status: nvarchar('status', { length: 20 }).notNull(),
    triggeredBy: nvarchar('triggered_by', { length: 20 }).notNull(),
    triggeredAt: datetime2('triggered_at', { precision: 3 }).notNull(),
    startedAt: datetime2('started_at', { precision: 3 }),
    completedAt: datetime2('completed_at', { precision: 3 }),
    exitCode: int('exit_code'),
    duration: int('duration'),
    error: nvarchar('error', { length: 'max' }),
    result: nvarchar('result', { length: 'max' }),
    record: nvarchar('record', { length: 'max' }).notNull(),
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
    key: nvarchar('key', { length: 450 }).primaryKey(),
    state: nvarchar('state', { length: 20 }).notNull(),
    ownerToken: nvarchar('owner_token', { length: 255 }),
    concept: nvarchar('concept', { length: 16 }).notNull(),
    targetId: nvarchar('target_id', { length: 200 }).notNull(),
    executionId: nvarchar('execution_id', { length: 255 }),
    messageId: nvarchar('message_id', { length: 255 }),
    appliedMetadata: nvarchar('applied_metadata', { length: 'max' }),
    quarantineRecord: nvarchar('quarantine_record', { length: 'max' }),
    pendingCompletion: bit('pending_completion').notNull().default(false),
    settledMessageId: nvarchar('settled_message_id', { length: 450 }),
    expiresAt: datetime2('expires_at', { precision: 3 }),
    createdAt: datetime2('created_at', { precision: 3 }).notNull().default(sql`SYSUTCDATETIME()`),
    updatedAt: datetime2('updated_at', { precision: 3 }).notNull().default(sql`SYSUTCDATETIME()`),
  },
  (t) => [
    index('worker_idempotency_state_idx').on(t.state),
    index('worker_idempotency_expires_at_idx').on(t.expiresAt),
    index('worker_idempotency_settled_msg_idx').on(t.settledMessageId),
  ],
);

/** Typed Drizzle table shape for `[ns_workers].[job_definitions]`. */
export interface JobDefinitionsTable extends MsSqlTable {
  readonly id: MsSqlColumn;
  readonly name: MsSqlColumn;
  readonly description: MsSqlColumn;
  readonly topic: MsSqlColumn;
  readonly source: MsSqlColumn;
  readonly pluginId: MsSqlColumn;
  readonly executionType: MsSqlColumn;
  readonly entrypoint: MsSqlColumn;
  readonly sourceUrl: MsSqlColumn;
  readonly importMapUrl: MsSqlColumn;
  readonly allowedImportHosts: MsSqlColumn;
  readonly taskId: MsSqlColumn;
  readonly taskType: MsSqlColumn;
  readonly wrapperType: MsSqlColumn;
  readonly wrapperConfig: MsSqlColumn;
  readonly schedule: MsSqlColumn;
  readonly timezone: MsSqlColumn;
  readonly timeout: MsSqlColumn;
  readonly maxRetries: MsSqlColumn;
  readonly retryDelay: MsSqlColumn;
  readonly priority: MsSqlColumn;
  readonly maxConcurrency: MsSqlColumn;
  readonly persist: MsSqlColumn;
  readonly enabled: MsSqlColumn;
  readonly permissions: MsSqlColumn;
  readonly tags: MsSqlColumn;
  readonly metadata: MsSqlColumn;
  readonly retention: MsSqlColumn;
  readonly signature: MsSqlColumn;
  readonly createdAt: MsSqlColumn;
  readonly updatedAt: MsSqlColumn;
}

/** Typed Drizzle table shape for `[ns_workers].[task_definitions]`. */
export interface TaskDefinitionsTable extends MsSqlTable {
  readonly id: MsSqlColumn;
  readonly name: MsSqlColumn;
  readonly description: MsSqlColumn;
  readonly type: MsSqlColumn;
  readonly source: MsSqlColumn;
  readonly entrypoint: MsSqlColumn;
  readonly sourceUrl: MsSqlColumn;
  readonly importMapUrl: MsSqlColumn;
  readonly args: MsSqlColumn;
  readonly cwd: MsSqlColumn;
  readonly env: MsSqlColumn;
  readonly timeout: MsSqlColumn;
  readonly permissions: MsSqlColumn;
  readonly pluginId: MsSqlColumn;
  readonly inlineScript: MsSqlColumn;
  readonly runtimeConfig: MsSqlColumn;
  readonly tags: MsSqlColumn;
  readonly metadata: MsSqlColumn;
  readonly jobId: MsSqlColumn;
  readonly createdAt: MsSqlColumn;
  readonly updatedAt: MsSqlColumn;
}

/** Typed Drizzle table shape for `[ns_workers].[wrapper_types]`. */
export interface WrapperTypesTable extends MsSqlTable {
  readonly type: MsSqlColumn;
  readonly name: MsSqlColumn;
  readonly description: MsSqlColumn;
  readonly entrypoint: MsSqlColumn;
  readonly pluginId: MsSqlColumn;
  readonly builtIn: MsSqlColumn;
  readonly createdAt: MsSqlColumn;
  readonly updatedAt: MsSqlColumn;
}

/** Typed Drizzle table shape for `[ns_workers].[job_execution_history]`. */
export interface JobExecutionHistoryTable extends MsSqlTable {
  readonly id: MsSqlColumn;
  readonly jobId: MsSqlColumn;
  readonly topic: MsSqlColumn;
  readonly concept: MsSqlColumn;
  readonly status: MsSqlColumn;
  readonly triggeredBy: MsSqlColumn;
  readonly triggeredAt: MsSqlColumn;
  readonly startedAt: MsSqlColumn;
  readonly completedAt: MsSqlColumn;
  readonly exitCode: MsSqlColumn;
  readonly duration: MsSqlColumn;
  readonly error: MsSqlColumn;
  readonly result: MsSqlColumn;
  readonly record: MsSqlColumn;
}

/** Typed Drizzle table shape for `[ns_workers].[worker_idempotency]`. */
export interface WorkerIdempotencyTable extends MsSqlTable {
  readonly key: MsSqlColumn;
  readonly state: MsSqlColumn;
  readonly ownerToken: MsSqlColumn;
  readonly concept: MsSqlColumn;
  readonly targetId: MsSqlColumn;
  readonly executionId: MsSqlColumn;
  readonly messageId: MsSqlColumn;
  readonly appliedMetadata: MsSqlColumn;
  readonly quarantineRecord: MsSqlColumn;
  readonly pendingCompletion: MsSqlColumn;
  readonly settledMessageId: MsSqlColumn;
  readonly expiresAt: MsSqlColumn;
  readonly createdAt: MsSqlColumn;
  readonly updatedAt: MsSqlColumn;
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
