/**
 * Authoritative build-time emission specification for the SQL Server 2022 `ns_sagas` space.
 *
 * @module
 */

import type { SpaceEmission } from '@netscript/database-drizzle/control-plane';

const NS_SAGAS_MSSQL_INIT_SQL = `
IF SCHEMA_ID(N'ns_sagas') IS NULL EXEC(N'CREATE SCHEMA [ns_sagas]');
IF OBJECT_ID(N'[ns_sagas].[saga_runtime_state]', N'U') IS NULL
CREATE TABLE [ns_sagas].[saga_runtime_state] (
  [instance_id] nvarchar(200) COLLATE Latin1_General_100_BIN2 NOT NULL PRIMARY KEY,
  [saga_id] nvarchar(100) COLLATE Latin1_General_100_BIN2 NOT NULL,
  [version] int NOT NULL,
  [envelope] nvarchar(max) NOT NULL,
  [created_at] datetime2(3) NOT NULL CONSTRAINT [DF_ns_sagas_state_created] DEFAULT SYSUTCDATETIME(),
  [updated_at] datetime2(3) NOT NULL CONSTRAINT [DF_ns_sagas_state_updated] DEFAULT SYSUTCDATETIME()
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'saga_runtime_state_saga_id_idx' AND object_id = OBJECT_ID(N'[ns_sagas].[saga_runtime_state]'))
CREATE INDEX [saga_runtime_state_saga_id_idx] ON [ns_sagas].[saga_runtime_state] ([saga_id]);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'saga_runtime_state_updated_at_idx' AND object_id = OBJECT_ID(N'[ns_sagas].[saga_runtime_state]'))
CREATE INDEX [saga_runtime_state_updated_at_idx] ON [ns_sagas].[saga_runtime_state] ([updated_at]);
IF OBJECT_ID(N'[ns_sagas].[saga_runtime_transition]', N'U') IS NULL
CREATE TABLE [ns_sagas].[saga_runtime_transition] (
  [instance_id] nvarchar(200) COLLATE Latin1_General_100_BIN2 NOT NULL,
  [version] int NOT NULL,
  [record] nvarchar(max) NOT NULL,
  [created_at] datetime2(3) NOT NULL CONSTRAINT [DF_ns_sagas_trans_created] DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [saga_runtime_transition_instance_version] PRIMARY KEY ([instance_id], [version])
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'saga_runtime_transition_instance_id_idx' AND object_id = OBJECT_ID(N'[ns_sagas].[saga_runtime_transition]'))
CREATE INDEX [saga_runtime_transition_instance_id_idx] ON [ns_sagas].[saga_runtime_transition] ([instance_id]);
IF OBJECT_ID(N'[ns_sagas].[saga_runtime_correlation]', N'U') IS NULL
CREATE TABLE [ns_sagas].[saga_runtime_correlation] (
  [id] nvarchar(36) COLLATE Latin1_General_100_BIN2 NOT NULL PRIMARY KEY,
  [saga_id] nvarchar(100) COLLATE Latin1_General_100_BIN2 NOT NULL,
  [correlation_key] nvarchar(200) COLLATE Latin1_General_100_BIN2 NOT NULL,
  [instance_id] nvarchar(200) COLLATE Latin1_General_100_BIN2 NOT NULL,
  [created_at] datetime2(3) NOT NULL CONSTRAINT [DF_ns_sagas_corr_created] DEFAULT SYSUTCDATETIME(),
  [updated_at] datetime2(3) NOT NULL CONSTRAINT [DF_ns_sagas_corr_updated] DEFAULT SYSUTCDATETIME()
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'saga_runtime_correlation_saga_key' AND object_id = OBJECT_ID(N'[ns_sagas].[saga_runtime_correlation]'))
CREATE UNIQUE INDEX [saga_runtime_correlation_saga_key] ON [ns_sagas].[saga_runtime_correlation] ([saga_id], [correlation_key]);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'saga_runtime_correlation_instance_id_idx' AND object_id = OBJECT_ID(N'[ns_sagas].[saga_runtime_correlation]'))
CREATE INDEX [saga_runtime_correlation_instance_id_idx] ON [ns_sagas].[saga_runtime_correlation] ([instance_id]);
IF OBJECT_ID(N'[ns_sagas].[saga_runtime_command_applied_key]', N'U') IS NULL
CREATE TABLE [ns_sagas].[saga_runtime_command_applied_key] (
  [instance_id] nvarchar(200) COLLATE Latin1_General_100_BIN2 NOT NULL,
  [key_hash] nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
  [created_at] datetime2(3) NOT NULL CONSTRAINT [DF_ns_sagas_applied_created] DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [saga_runtime_command_applied_key_identity] PRIMARY KEY ([instance_id], [key_hash])
);
IF OBJECT_ID(N'[ns_sagas].[saga_instances]', N'U') IS NULL
CREATE TABLE [ns_sagas].[saga_instances] (
  [id] nvarchar(100) COLLATE Latin1_General_100_BIN2 NOT NULL,
  [saga_name] nvarchar(100) COLLATE Latin1_General_100_BIN2 NOT NULL,
  [correlation_id] nvarchar(100) COLLATE Latin1_General_100_BIN2 NOT NULL,
  [version] int NOT NULL CONSTRAINT [DF_ns_sagas_inst_version] DEFAULT 1,
  [status] nvarchar(20) NOT NULL CONSTRAINT [DF_ns_sagas_inst_status] DEFAULT N'running',
  [is_completed] bit NOT NULL CONSTRAINT [DF_ns_sagas_inst_completed] DEFAULT 0,
  [state] nvarchar(max) NOT NULL,
  [created_at] datetime2(3) NOT NULL CONSTRAINT [DF_ns_sagas_inst_created] DEFAULT SYSUTCDATETIME(),
  [updated_at] datetime2(3) NOT NULL CONSTRAINT [DF_ns_sagas_inst_updated] DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [saga_instances_saga_name_id] PRIMARY KEY ([saga_name], [id]),
  CONSTRAINT [saga_instances_status_check] CHECK ([status] IN (N'pending', N'running', N'completed', N'failed', N'compensating', N'compensated', N'cancelled'))
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'saga_instances_saga_name_correlation_idx' AND object_id = OBJECT_ID(N'[ns_sagas].[saga_instances]'))
CREATE INDEX [saga_instances_saga_name_correlation_idx] ON [ns_sagas].[saga_instances] ([saga_name], [correlation_id]);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'saga_instances_saga_name_completed_idx' AND object_id = OBJECT_ID(N'[ns_sagas].[saga_instances]'))
CREATE INDEX [saga_instances_saga_name_completed_idx] ON [ns_sagas].[saga_instances] ([saga_name], [is_completed]);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'saga_instances_saga_name_status_idx' AND object_id = OBJECT_ID(N'[ns_sagas].[saga_instances]'))
CREATE INDEX [saga_instances_saga_name_status_idx] ON [ns_sagas].[saga_instances] ([saga_name], [status]);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'saga_instances_updated_at_idx' AND object_id = OBJECT_ID(N'[ns_sagas].[saga_instances]'))
CREATE INDEX [saga_instances_updated_at_idx] ON [ns_sagas].[saga_instances] ([updated_at]);
IF OBJECT_ID(N'[ns_sagas].[saga_definitions]', N'U') IS NULL
CREATE TABLE [ns_sagas].[saga_definitions] (
  [name] nvarchar(100) COLLATE Latin1_General_100_BIN2 NOT NULL PRIMARY KEY,
  [display_name] nvarchar(255) NOT NULL,
  [description] nvarchar(max) NULL,
  [group_name] nvarchar(100) NULL,
  [source] nvarchar(20) NOT NULL CONSTRAINT [DF_ns_sagas_def_source] DEFAULT N'code',
  [plugin_id] nvarchar(100) NULL,
  [handled_types] nvarchar(max) NULL,
  [initial_state] nvarchar(max) NULL,
  [enabled] bit NOT NULL CONSTRAINT [DF_ns_sagas_def_enabled] DEFAULT 1,
  [tags] nvarchar(max) NOT NULL CONSTRAINT [DF_ns_sagas_def_tags] DEFAULT N'[]',
  [metadata] nvarchar(max) NULL,
  [created_at] datetime2(3) NOT NULL CONSTRAINT [DF_ns_sagas_def_created] DEFAULT SYSUTCDATETIME(),
  [updated_at] datetime2(3) NOT NULL CONSTRAINT [DF_ns_sagas_def_updated] DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [saga_definitions_tags_json_chk] CHECK (ISJSON([tags]) = 1)
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'saga_definitions_source_idx' AND object_id = OBJECT_ID(N'[ns_sagas].[saga_definitions]'))
CREATE INDEX [saga_definitions_source_idx] ON [ns_sagas].[saga_definitions] ([source]);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'saga_definitions_group_name_idx' AND object_id = OBJECT_ID(N'[ns_sagas].[saga_definitions]'))
CREATE INDEX [saga_definitions_group_name_idx] ON [ns_sagas].[saga_definitions] ([group_name]);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'saga_definitions_enabled_idx' AND object_id = OBJECT_ID(N'[ns_sagas].[saga_definitions]'))
CREATE INDEX [saga_definitions_enabled_idx] ON [ns_sagas].[saga_definitions] ([enabled]);
IF OBJECT_ID(N'[ns_sagas].[saga_execution_history]', N'U') IS NULL
CREATE TABLE [ns_sagas].[saga_execution_history] (
  [id] nvarchar(36) COLLATE Latin1_General_100_BIN2 NOT NULL PRIMARY KEY,
  [saga_name] nvarchar(100) COLLATE Latin1_General_100_BIN2 NOT NULL,
  [saga_id] nvarchar(100) COLLATE Latin1_General_100_BIN2 NOT NULL,
  [correlation_id] nvarchar(100) COLLATE Latin1_General_100_BIN2 NOT NULL,
  [message_type] nvarchar(100) NOT NULL,
  [message_id] nvarchar(100) COLLATE Latin1_General_100_BIN2 NULL,
  [previous_state] nvarchar(max) NULL,
  [new_state] nvarchar(max) NOT NULL,
  [outcome] nvarchar(20) NOT NULL,
  [error] nvarchar(max) NULL,
  [duration] int NULL,
  [transition_at] datetime2(3) NOT NULL CONSTRAINT [DF_ns_sagas_hist_trans] DEFAULT SYSUTCDATETIME()
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'saga_execution_history_saga_idx' AND object_id = OBJECT_ID(N'[ns_sagas].[saga_execution_history]'))
CREATE INDEX [saga_execution_history_saga_idx] ON [ns_sagas].[saga_execution_history] ([saga_name], [saga_id]);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'saga_execution_history_corr_idx' AND object_id = OBJECT_ID(N'[ns_sagas].[saga_execution_history]'))
CREATE INDEX [saga_execution_history_corr_idx] ON [ns_sagas].[saga_execution_history] ([saga_name], [correlation_id]);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'saga_execution_history_transition_at_idx' AND object_id = OBJECT_ID(N'[ns_sagas].[saga_execution_history]'))
CREATE INDEX [saga_execution_history_transition_at_idx] ON [ns_sagas].[saga_execution_history] ([transition_at]);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'saga_execution_history_outcome_idx' AND object_id = OBJECT_ID(N'[ns_sagas].[saga_execution_history]'))
CREATE INDEX [saga_execution_history_outcome_idx] ON [ns_sagas].[saga_execution_history] ([outcome]);
IF OBJECT_ID(N'[ns_sagas].[netscript_command_outbox]', N'U') IS NULL
CREATE TABLE [ns_sagas].[netscript_command_outbox] (
  [id] nvarchar(255) COLLATE Latin1_General_100_BIN2 NOT NULL PRIMARY KEY,
  [execution_id] nvarchar(255) COLLATE Latin1_General_100_BIN2 NOT NULL,
  [command_name] nvarchar(255) NOT NULL,
  [command_version] int NOT NULL,
  [destination] nvarchar(255) NOT NULL,
  [topic] nvarchar(255) NOT NULL,
  [payload_json] nvarchar(max) NOT NULL,
  [dedupe_key] nvarchar(255) COLLATE Latin1_General_100_BIN2 NOT NULL,
  [correlation_id] nvarchar(255) COLLATE Latin1_General_100_BIN2 NOT NULL,
  [traceparent] nvarchar(max) NULL,
  [tracestate] nvarchar(max) NULL,
  [available_at] datetime2(3) NOT NULL,
  [attempt_count] int NOT NULL CONSTRAINT [DF_ns_sagas_outbox_attempt] DEFAULT 0,
  [claim_token] nvarchar(255) COLLATE Latin1_General_100_BIN2 NULL,
  [claim_until] datetime2(3) NULL,
  [published_at] datetime2(3) NULL,
  [terminal_at] datetime2(3) NULL,
  [last_failure] nvarchar(max) NULL,
  [acceptance_identity] nvarchar(256) COLLATE Latin1_General_100_BIN2 NULL,
  [accepted_at] datetime2(3) NULL,
  CONSTRAINT [netscript_command_outbox_attempt_count_check] CHECK ([attempt_count] >= 0),
  CONSTRAINT [command_outbox_acceptance] CHECK (([acceptance_identity] IS NULL AND [accepted_at] IS NULL) OR ([acceptance_identity] IS NOT NULL AND [accepted_at] IS NOT NULL)),
  CONSTRAINT [command_outbox_lease] CHECK (([claim_token] IS NULL AND [claim_until] IS NULL) OR ([claim_token] IS NOT NULL AND [claim_until] IS NOT NULL))
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'command_outbox_due' AND object_id = OBJECT_ID(N'[ns_sagas].[netscript_command_outbox]'))
CREATE INDEX [command_outbox_due] ON [ns_sagas].[netscript_command_outbox] ([available_at], [id]) WHERE ([published_at] IS NULL AND [terminal_at] IS NULL);
`;

/** Authoritative `emitSpace` specification for `ns_sagas` on SQL Server 2022+. */
export const nsSagasMssqlSpaceEmission: SpaceEmission = Object.freeze<SpaceEmission>({
  id: 'ns_sagas',
  dialect: 'mssql',
  dependsOn: [],
  rls: false,
  entities: {
    SagaInstance: {
      id: { kind: 'string', min: 1, max: 100 },
      sagaName: { kind: 'string', min: 1, max: 100 },
      correlationId: { kind: 'string', min: 1, max: 100 },
      version: { kind: 'integer' },
      status: {
        kind: 'enum',
        values: [
          'pending',
          'running',
          'completed',
          'failed',
          'compensating',
          'compensated',
          'cancelled',
        ],
      },
      isCompleted: { kind: 'boolean' },
      createdAt: { kind: 'timestamp' },
      updatedAt: { kind: 'timestamp' },
    },
    NetScriptCommandOutbox: {
      id: { kind: 'string', min: 1, max: 255 },
      executionId: { kind: 'string', min: 1, max: 255 },
      commandName: { kind: 'string', min: 1, max: 255 },
      commandVersion: { kind: 'integer' },
      destination: { kind: 'string', min: 1, max: 255 },
      topic: { kind: 'string', min: 1, max: 255 },
      payloadJson: { kind: 'string', min: 1, max: 1_048_576 },
      dedupeKey: { kind: 'string', min: 1, max: 255 },
      correlationId: { kind: 'string', min: 1, max: 255 },
      availableAt: { kind: 'timestamp' },
      attemptCount: { kind: 'integer' },
    },
  },
  migrations: [{ id: '0001_init', sql: NS_SAGAS_MSSQL_INIT_SQL }],
});
