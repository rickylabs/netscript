/**
 * Authoritative build-time emission specification for the SQL Server 2022 `ns_workers` space.
 *
 * @module
 */

import type { SpaceEmission } from '@netscript/database-drizzle/control-plane';

const NS_WORKERS_MSSQL_INIT_SQL = `
IF SCHEMA_ID(N'ns_workers') IS NULL EXEC(N'CREATE SCHEMA [ns_workers]');
IF OBJECT_ID(N'[ns_workers].[job_definitions]', N'U') IS NULL
CREATE TABLE [ns_workers].[job_definitions] (
  [id] nvarchar(100) COLLATE Latin1_General_100_BIN2 NOT NULL PRIMARY KEY,
  [name] nvarchar(255) NOT NULL,
  [description] nvarchar(max) NULL,
  [topic] nvarchar(100) NOT NULL CONSTRAINT [DF_ns_workers_job_topic] DEFAULT N'default',
  [source] nvarchar(20) NOT NULL CONSTRAINT [DF_ns_workers_job_source] DEFAULT N'database',
  [plugin_id] nvarchar(100) NULL,
  [execution_type] nvarchar(20) NOT NULL CONSTRAINT [DF_ns_workers_job_exec] DEFAULT N'deno',
  [entrypoint] nvarchar(500) NULL,
  [source_url] nvarchar(1000) NULL,
  [import_map_url] nvarchar(1000) NULL,
  [allowed_import_hosts] nvarchar(max) NULL,
  [task_id] nvarchar(100) NULL,
  [task_type] nvarchar(20) NULL,
  [wrapper_type] nvarchar(50) NULL,
  [wrapper_config] nvarchar(max) NULL,
  [schedule] nvarchar(100) NULL,
  [timezone] nvarchar(50) NOT NULL CONSTRAINT [DF_ns_workers_job_tz] DEFAULT N'UTC',
  [timeout] int NOT NULL CONSTRAINT [DF_ns_workers_job_timeout] DEFAULT 300000,
  [max_retries] int NOT NULL CONSTRAINT [DF_ns_workers_job_retries] DEFAULT 3,
  [retry_delay] int NOT NULL CONSTRAINT [DF_ns_workers_job_delay] DEFAULT 1000,
  [priority] int NOT NULL CONSTRAINT [DF_ns_workers_job_prio] DEFAULT 50,
  [max_concurrency] int NOT NULL CONSTRAINT [DF_ns_workers_job_conc] DEFAULT 1,
  [persist] bit NOT NULL CONSTRAINT [DF_ns_workers_job_persist] DEFAULT 1,
  [enabled] bit NOT NULL CONSTRAINT [DF_ns_workers_job_enabled] DEFAULT 1,
  [permissions] nvarchar(max) NULL,
  [tags] nvarchar(max) NOT NULL CONSTRAINT [DF_ns_workers_job_tags] DEFAULT N'[]',
  [metadata] nvarchar(max) NULL,
  [retention] nvarchar(max) NULL,
  [signature] nvarchar(max) NULL,
  [created_at] datetime2(3) NOT NULL CONSTRAINT [DF_ns_workers_job_created] DEFAULT SYSUTCDATETIME(),
  [updated_at] datetime2(3) NOT NULL CONSTRAINT [DF_ns_workers_job_updated] DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [job_definitions_tags_json_chk] CHECK (ISJSON([tags]) = 1)
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'job_definitions_topic_idx' AND object_id = OBJECT_ID(N'[ns_workers].[job_definitions]'))
CREATE INDEX [job_definitions_topic_idx] ON [ns_workers].[job_definitions] ([topic]);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'job_definitions_source_idx' AND object_id = OBJECT_ID(N'[ns_workers].[job_definitions]'))
CREATE INDEX [job_definitions_source_idx] ON [ns_workers].[job_definitions] ([source]);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'job_definitions_plugin_id_idx' AND object_id = OBJECT_ID(N'[ns_workers].[job_definitions]'))
CREATE INDEX [job_definitions_plugin_id_idx] ON [ns_workers].[job_definitions] ([plugin_id]);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'job_definitions_enabled_idx' AND object_id = OBJECT_ID(N'[ns_workers].[job_definitions]'))
CREATE INDEX [job_definitions_enabled_idx] ON [ns_workers].[job_definitions] ([enabled]);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'job_definitions_schedule_idx' AND object_id = OBJECT_ID(N'[ns_workers].[job_definitions]'))
CREATE INDEX [job_definitions_schedule_idx] ON [ns_workers].[job_definitions] ([schedule]);
IF OBJECT_ID(N'[ns_workers].[task_definitions]', N'U') IS NULL
CREATE TABLE [ns_workers].[task_definitions] (
  [id] nvarchar(100) COLLATE Latin1_General_100_BIN2 NOT NULL PRIMARY KEY,
  [name] nvarchar(255) NOT NULL,
  [description] nvarchar(max) NULL,
  [type] nvarchar(20) NOT NULL,
  [source] nvarchar(20) NOT NULL CONSTRAINT [DF_ns_workers_task_source] DEFAULT N'local',
  [entrypoint] nvarchar(500) NOT NULL,
  [source_url] nvarchar(1000) NULL,
  [import_map_url] nvarchar(1000) NULL,
  [args] nvarchar(max) NULL,
  [cwd] nvarchar(500) NULL,
  [env] nvarchar(max) NULL,
  [timeout] int NOT NULL CONSTRAINT [DF_ns_workers_task_timeout] DEFAULT 300000,
  [permissions] nvarchar(max) NULL,
  [plugin_id] nvarchar(100) NULL,
  [inline_script] nvarchar(max) NULL,
  [runtime_config] nvarchar(max) NULL,
  [tags] nvarchar(max) NOT NULL CONSTRAINT [DF_ns_workers_task_tags] DEFAULT N'[]',
  [metadata] nvarchar(max) NULL,
  [job_id] nvarchar(100) COLLATE Latin1_General_100_BIN2 NULL,
  [created_at] datetime2(3) NOT NULL CONSTRAINT [DF_ns_workers_task_created] DEFAULT SYSUTCDATETIME(),
  [updated_at] datetime2(3) NOT NULL CONSTRAINT [DF_ns_workers_task_updated] DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [task_definitions_tags_json_chk] CHECK (ISJSON([tags]) = 1),
  CONSTRAINT [FK_ns_workers_task_job] FOREIGN KEY ([job_id]) REFERENCES [ns_workers].[job_definitions]([id]) ON DELETE SET NULL
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'task_definitions_type_idx' AND object_id = OBJECT_ID(N'[ns_workers].[task_definitions]'))
CREATE INDEX [task_definitions_type_idx] ON [ns_workers].[task_definitions] ([type]);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'task_definitions_source_idx' AND object_id = OBJECT_ID(N'[ns_workers].[task_definitions]'))
CREATE INDEX [task_definitions_source_idx] ON [ns_workers].[task_definitions] ([source]);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'task_definitions_plugin_id_idx' AND object_id = OBJECT_ID(N'[ns_workers].[task_definitions]'))
CREATE INDEX [task_definitions_plugin_id_idx] ON [ns_workers].[task_definitions] ([plugin_id]);
IF OBJECT_ID(N'[ns_workers].[wrapper_types]', N'U') IS NULL
CREATE TABLE [ns_workers].[wrapper_types] (
  [type] nvarchar(50) COLLATE Latin1_General_100_BIN2 NOT NULL PRIMARY KEY,
  [name] nvarchar(255) NOT NULL,
  [description] nvarchar(max) NULL,
  [entrypoint] nvarchar(500) NULL,
  [plugin_id] nvarchar(100) NULL,
  [built_in] bit NOT NULL CONSTRAINT [DF_ns_workers_wrap_builtin] DEFAULT 0,
  [created_at] datetime2(3) NOT NULL CONSTRAINT [DF_ns_workers_wrap_created] DEFAULT SYSUTCDATETIME(),
  [updated_at] datetime2(3) NOT NULL CONSTRAINT [DF_ns_workers_wrap_updated] DEFAULT SYSUTCDATETIME()
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'wrapper_types_plugin_id_idx' AND object_id = OBJECT_ID(N'[ns_workers].[wrapper_types]'))
CREATE INDEX [wrapper_types_plugin_id_idx] ON [ns_workers].[wrapper_types] ([plugin_id]);
IF OBJECT_ID(N'[ns_workers].[job_execution_history]', N'U') IS NULL
CREATE TABLE [ns_workers].[job_execution_history] (
  [id] nvarchar(191) COLLATE Latin1_General_100_BIN2 NOT NULL PRIMARY KEY,
  [job_id] nvarchar(100) COLLATE Latin1_General_100_BIN2 NOT NULL,
  [topic] nvarchar(100) NOT NULL CONSTRAINT [DF_ns_workers_hist_topic] DEFAULT N'default',
  [concept] nvarchar(16) NOT NULL CONSTRAINT [DF_ns_workers_hist_concept] DEFAULT N'job',
  [status] nvarchar(20) NOT NULL,
  [triggered_by] nvarchar(20) NOT NULL,
  [triggered_at] datetime2(3) NOT NULL,
  [started_at] datetime2(3) NULL,
  [completed_at] datetime2(3) NULL,
  [exit_code] int NULL,
  [duration] int NULL,
  [error] nvarchar(max) NULL,
  [result] nvarchar(max) NULL,
  [record] nvarchar(max) NOT NULL
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'job_execution_history_job_id_idx' AND object_id = OBJECT_ID(N'[ns_workers].[job_execution_history]'))
CREATE INDEX [job_execution_history_job_id_idx] ON [ns_workers].[job_execution_history] ([job_id]);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'job_execution_history_status_idx' AND object_id = OBJECT_ID(N'[ns_workers].[job_execution_history]'))
CREATE INDEX [job_execution_history_status_idx] ON [ns_workers].[job_execution_history] ([status]);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'job_execution_history_triggered_at_idx' AND object_id = OBJECT_ID(N'[ns_workers].[job_execution_history]'))
CREATE INDEX [job_execution_history_triggered_at_idx] ON [ns_workers].[job_execution_history] ([triggered_at]);
IF OBJECT_ID(N'[ns_workers].[worker_idempotency]', N'U') IS NULL
CREATE TABLE [ns_workers].[worker_idempotency] (
  [key] nvarchar(450) COLLATE Latin1_General_100_BIN2 NOT NULL PRIMARY KEY,
  [state] nvarchar(20) NOT NULL,
  [owner_token] nvarchar(255) COLLATE Latin1_General_100_BIN2 NULL,
  [concept] nvarchar(16) NOT NULL,
  [target_id] nvarchar(200) COLLATE Latin1_General_100_BIN2 NOT NULL,
  [execution_id] nvarchar(255) COLLATE Latin1_General_100_BIN2 NULL,
  [message_id] nvarchar(255) COLLATE Latin1_General_100_BIN2 NULL,
  [applied_metadata] nvarchar(max) NULL,
  [quarantine_record] nvarchar(max) NULL,
  [pending_completion] bit NOT NULL CONSTRAINT [DF_ns_workers_idemp_pending] DEFAULT 0,
  [settled_message_id] nvarchar(450) COLLATE Latin1_General_100_BIN2 NULL,
  [expires_at] datetime2(3) NULL,
  [created_at] datetime2(3) NOT NULL CONSTRAINT [DF_ns_workers_idemp_created] DEFAULT SYSUTCDATETIME(),
  [updated_at] datetime2(3) NOT NULL CONSTRAINT [DF_ns_workers_idemp_updated] DEFAULT SYSUTCDATETIME()
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'worker_idempotency_state_idx' AND object_id = OBJECT_ID(N'[ns_workers].[worker_idempotency]'))
CREATE INDEX [worker_idempotency_state_idx] ON [ns_workers].[worker_idempotency] ([state]);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'worker_idempotency_expires_at_idx' AND object_id = OBJECT_ID(N'[ns_workers].[worker_idempotency]'))
CREATE INDEX [worker_idempotency_expires_at_idx] ON [ns_workers].[worker_idempotency] ([expires_at]);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'worker_idempotency_settled_msg_idx' AND object_id = OBJECT_ID(N'[ns_workers].[worker_idempotency]'))
CREATE INDEX [worker_idempotency_settled_msg_idx] ON [ns_workers].[worker_idempotency] ([settled_message_id]);
`;

/** Authoritative `emitSpace` specification for `ns_workers` on SQL Server 2022+. */
export const nsWorkersMssqlSpaceEmission: SpaceEmission = Object.freeze<SpaceEmission>({
  id: 'ns_workers',
  dialect: 'mssql',
  dependsOn: [],
  rls: false,
  entities: {
    JobDefinition: {
      id: { kind: 'string', min: 1, max: 100 },
      name: { kind: 'string', min: 1, max: 255 },
      topic: { kind: 'string', min: 1, max: 100 },
      source: { kind: 'enum', values: ['local', 'plugin', 'database', 'remote'] },
      executionType: { kind: 'enum', values: ['deno', 'wrapper'] },
      timezone: { kind: 'string', min: 1, max: 50 },
      timeout: { kind: 'integer' },
      maxRetries: { kind: 'integer' },
      enabled: { kind: 'boolean' },
      tags: { kind: 'array', items: { kind: 'string', min: 0, max: 128 } },
    },
    TaskDefinition: {
      id: { kind: 'string', min: 1, max: 100 },
      name: { kind: 'string', min: 1, max: 255 },
      type: { kind: 'string', min: 1, max: 20 },
      source: { kind: 'string', min: 1, max: 20 },
      entrypoint: { kind: 'string', min: 1, max: 500 },
      timeout: { kind: 'integer' },
      tags: { kind: 'array', items: { kind: 'string', min: 0, max: 128 } },
    },
    JobExecutionHistory: {
      id: { kind: 'string', min: 1, max: 191 },
      jobId: { kind: 'string', min: 1, max: 100 },
      status: { kind: 'string', min: 1, max: 20 },
      triggeredBy: { kind: 'string', min: 1, max: 20 },
      triggeredAt: { kind: 'timestamp' },
      exitCode: { kind: 'integer', nullable: true },
      duration: { kind: 'integer', nullable: true },
    },
  },
  migrations: [{ id: '0001_init', sql: NS_WORKERS_MSSQL_INIT_SQL }],
});
