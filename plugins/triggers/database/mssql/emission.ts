/**
 * Authoritative build-time emission specification for the SQL Server 2022 `ns_triggers` space.
 *
 * @module
 */

import type { SpaceEmission } from '@netscript/database-drizzle/control-plane';

const NS_TRIGGERS_MSSQL_INIT_SQL = `
IF SCHEMA_ID(N'ns_triggers') IS NULL EXEC(N'CREATE SCHEMA [ns_triggers]');
IF OBJECT_ID(N'[ns_triggers].[trigger_events]', N'U') IS NULL
CREATE TABLE [ns_triggers].[trigger_events] (
  [id] nvarchar(191) COLLATE Latin1_General_100_BIN2 NOT NULL PRIMARY KEY,
  [trigger_id] nvarchar(100) COLLATE Latin1_General_100_BIN2 NOT NULL,
  [trigger_type] nvarchar(50) NOT NULL,
  [status] nvarchar(20) NOT NULL,
  [attempt] int NOT NULL CONSTRAINT [DF_ns_triggers_ev_attempt] DEFAULT 1,
  [payload] nvarchar(max) NULL,
  [content_hash] nvarchar(64) COLLATE Latin1_General_100_BIN2 NULL,
  [idempotency_key] nvarchar(256) COLLATE Latin1_General_100_BIN2 NULL,
  [request_headers] nvarchar(max) NULL,
  [traceparent] nvarchar(max) NULL,
  [tracestate] nvarchar(max) NULL,
  [metadata] nvarchar(max) NULL,
  [action_results] nvarchar(max) NULL,
  [error] nvarchar(max) NULL,
  [detected_at] datetime2(3) NOT NULL CONSTRAINT [DF_ns_triggers_ev_detected] DEFAULT SYSUTCDATETIME(),
  [created_at] datetime2(3) NOT NULL CONSTRAINT [DF_ns_triggers_ev_created] DEFAULT SYSUTCDATETIME(),
  [updated_at] datetime2(3) NOT NULL CONSTRAINT [DF_ns_triggers_ev_updated] DEFAULT SYSUTCDATETIME()
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'trigger_events_trigger_id_idx' AND object_id = OBJECT_ID(N'[ns_triggers].[trigger_events]'))
CREATE INDEX [trigger_events_trigger_id_idx] ON [ns_triggers].[trigger_events] ([trigger_id]);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'trigger_events_status_idx' AND object_id = OBJECT_ID(N'[ns_triggers].[trigger_events]'))
CREATE INDEX [trigger_events_status_idx] ON [ns_triggers].[trigger_events] ([status]);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'trigger_events_trigger_type_idx' AND object_id = OBJECT_ID(N'[ns_triggers].[trigger_events]'))
CREATE INDEX [trigger_events_trigger_type_idx] ON [ns_triggers].[trigger_events] ([trigger_type]);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'trigger_events_created_at_idx' AND object_id = OBJECT_ID(N'[ns_triggers].[trigger_events]'))
CREATE INDEX [trigger_events_created_at_idx] ON [ns_triggers].[trigger_events] ([created_at]);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'trigger_events_trigger_status_idx' AND object_id = OBJECT_ID(N'[ns_triggers].[trigger_events]'))
CREATE INDEX [trigger_events_trigger_status_idx] ON [ns_triggers].[trigger_events] ([trigger_id], [status]);
IF OBJECT_ID(N'[ns_triggers].[trigger_definitions]', N'U') IS NULL
CREATE TABLE [ns_triggers].[trigger_definitions] (
  [id] nvarchar(100) COLLATE Latin1_General_100_BIN2 NOT NULL PRIMARY KEY,
  [name] nvarchar(255) NOT NULL,
  [description] nvarchar(max) NULL,
  [type] nvarchar(50) NOT NULL,
  [enabled] bit NOT NULL CONSTRAINT [DF_ns_triggers_def_enabled] DEFAULT 1,
  [topic] nvarchar(100) NOT NULL CONSTRAINT [DF_ns_triggers_def_topic] DEFAULT N'default',
  [tags] nvarchar(max) NOT NULL CONSTRAINT [DF_ns_triggers_def_tags] DEFAULT N'[]',
  [source] nvarchar(20) NOT NULL CONSTRAINT [DF_ns_triggers_def_source] DEFAULT N'code',
  [config] nvarchar(max) NULL,
  [metadata] nvarchar(max) NULL,
  [created_at] datetime2(3) NOT NULL CONSTRAINT [DF_ns_triggers_def_created] DEFAULT SYSUTCDATETIME(),
  [updated_at] datetime2(3) NOT NULL CONSTRAINT [DF_ns_triggers_def_updated] DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [trigger_definitions_tags_json_chk] CHECK (ISJSON([tags]) = 1)
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'trigger_definitions_type_idx' AND object_id = OBJECT_ID(N'[ns_triggers].[trigger_definitions]'))
CREATE INDEX [trigger_definitions_type_idx] ON [ns_triggers].[trigger_definitions] ([type]);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'trigger_definitions_enabled_idx' AND object_id = OBJECT_ID(N'[ns_triggers].[trigger_definitions]'))
CREATE INDEX [trigger_definitions_enabled_idx] ON [ns_triggers].[trigger_definitions] ([enabled]);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'trigger_definitions_topic_idx' AND object_id = OBJECT_ID(N'[ns_triggers].[trigger_definitions]'))
CREATE INDEX [trigger_definitions_topic_idx] ON [ns_triggers].[trigger_definitions] ([topic]);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'trigger_definitions_source_idx' AND object_id = OBJECT_ID(N'[ns_triggers].[trigger_definitions]'))
CREATE INDEX [trigger_definitions_source_idx] ON [ns_triggers].[trigger_definitions] ([source]);
IF OBJECT_ID(N'[ns_triggers].[trigger_idempotency]', N'U') IS NULL
CREATE TABLE [ns_triggers].[trigger_idempotency] (
  [key] nvarchar(450) COLLATE Latin1_General_100_BIN2 NOT NULL PRIMARY KEY,
  [state] nvarchar(20) NOT NULL,
  [owner_token] nvarchar(64) COLLATE Latin1_General_100_BIN2 NULL,
  [expires_at] datetime2(3) NOT NULL,
  [created_at] datetime2(3) NOT NULL CONSTRAINT [DF_ns_triggers_idemp_created] DEFAULT SYSUTCDATETIME(),
  [updated_at] datetime2(3) NOT NULL CONSTRAINT [DF_ns_triggers_idemp_updated] DEFAULT SYSUTCDATETIME()
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'trigger_idempotency_state_idx' AND object_id = OBJECT_ID(N'[ns_triggers].[trigger_idempotency]'))
CREATE INDEX [trigger_idempotency_state_idx] ON [ns_triggers].[trigger_idempotency] ([state]);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'trigger_idempotency_expires_at_idx' AND object_id = OBJECT_ID(N'[ns_triggers].[trigger_idempotency]'))
CREATE INDEX [trigger_idempotency_expires_at_idx] ON [ns_triggers].[trigger_idempotency] ([expires_at]);
IF OBJECT_ID(N'[ns_triggers].[trigger_dlq]', N'U') IS NULL
CREATE TABLE [ns_triggers].[trigger_dlq] (
  [id] nvarchar(191) COLLATE Latin1_General_100_BIN2 NOT NULL PRIMARY KEY,
  [trigger_id] nvarchar(100) COLLATE Latin1_General_100_BIN2 NOT NULL,
  [event] nvarchar(max) NOT NULL,
  [reason] nvarchar(max) NOT NULL,
  [failed_at] datetime2(3) NOT NULL,
  [attempts] int NOT NULL,
  [replayed_at] datetime2(3) NULL
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'trigger_dlq_trigger_id_idx' AND object_id = OBJECT_ID(N'[ns_triggers].[trigger_dlq]'))
CREATE INDEX [trigger_dlq_trigger_id_idx] ON [ns_triggers].[trigger_dlq] ([trigger_id]);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'trigger_dlq_failed_at_idx' AND object_id = OBJECT_ID(N'[ns_triggers].[trigger_dlq]'))
CREATE INDEX [trigger_dlq_failed_at_idx] ON [ns_triggers].[trigger_dlq] ([failed_at]);
`;

/** Authoritative `emitSpace` specification for `ns_triggers` on SQL Server 2022+. */
export const nsTriggersMssqlSpaceEmission: SpaceEmission = Object.freeze<SpaceEmission>({
  id: 'ns_triggers',
  dialect: 'mssql',
  dependsOn: [],
  rls: false,
  entities: {
    TriggerEvent: {
      id: { kind: 'string', min: 1, max: 191 },
      triggerId: { kind: 'string', min: 1, max: 100 },
      triggerType: { kind: 'string', min: 1, max: 50 },
      status: { kind: 'string', min: 1, max: 20 },
      attempt: { kind: 'integer' },
      detectedAt: { kind: 'timestamp' },
      updatedAt: { kind: 'timestamp' },
    },
    TriggerDefinition: {
      id: { kind: 'string', min: 1, max: 100 },
      name: { kind: 'string', min: 1, max: 255 },
      type: { kind: 'string', min: 1, max: 50 },
      enabled: { kind: 'boolean' },
      topic: { kind: 'string', min: 1, max: 100 },
      source: { kind: 'string', min: 1, max: 20 },
      tags: { kind: 'array', items: { kind: 'string', min: 0, max: 128 } },
    },
    TriggerDlq: {
      id: { kind: 'string', min: 1, max: 191 },
      triggerId: { kind: 'string', min: 1, max: 100 },
      reason: { kind: 'string', min: 1, max: 4096 },
      failedAt: { kind: 'timestamp' },
      attempts: { kind: 'integer' },
    },
  },
  migrations: [{ id: '0001_init', sql: NS_TRIGGERS_MSSQL_INIT_SQL }],
});
