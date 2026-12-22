/**
 * SQL Server 2022+ Drizzle schema for the `ns_sagas` plugin space.
 *
 * Uses native `mssqlSchema('ns_sagas')`, `nvarchar(max)` with `ISJSON` CHECK
 * constraints for JSON payloads/tags, and filtered due-work indexes.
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
  primaryKey,
  uniqueIndex,
} from 'drizzle-orm/mssql-core';

const nsSagas: MsSqlSchema<'ns_sagas'> = mssqlSchema('ns_sagas');

const sagaRuntimeStateTable = nsSagas.table(
  'saga_runtime_state',
  {
    instanceId: nvarchar('instance_id', { length: 200 }).primaryKey(),
    sagaId: nvarchar('saga_id', { length: 100 }).notNull(),
    version: int('version').notNull(),
    envelope: nvarchar('envelope', { length: 'max' }).notNull(),
    createdAt: datetime2('created_at', { precision: 3 }).notNull().default(sql`SYSUTCDATETIME()`),
    updatedAt: datetime2('updated_at', { precision: 3 }).notNull().default(sql`SYSUTCDATETIME()`),
  },
  (t) => [
    index('saga_runtime_state_saga_id_idx').on(t.sagaId),
    index('saga_runtime_state_updated_at_idx').on(t.updatedAt),
  ],
);

const sagaRuntimeTransitionTable = nsSagas.table(
  'saga_runtime_transition',
  {
    instanceId: nvarchar('instance_id', { length: 200 }).notNull(),
    version: int('version').notNull(),
    record: nvarchar('record', { length: 'max' }).notNull(),
    createdAt: datetime2('created_at', { precision: 3 }).notNull().default(sql`SYSUTCDATETIME()`),
  },
  (t) => [
    primaryKey({
      name: 'saga_runtime_transition_instance_version',
      columns: [t.instanceId, t.version],
    }),
    index('saga_runtime_transition_instance_id_idx').on(t.instanceId),
  ],
);

const sagaRuntimeCorrelationTable = nsSagas.table(
  'saga_runtime_correlation',
  {
    id: nvarchar('id', { length: 36 }).primaryKey(),
    sagaId: nvarchar('saga_id', { length: 100 }).notNull(),
    correlationKey: nvarchar('correlation_key', { length: 200 }).notNull(),
    instanceId: nvarchar('instance_id', { length: 200 }).notNull(),
    createdAt: datetime2('created_at', { precision: 3 }).notNull().default(sql`SYSUTCDATETIME()`),
    updatedAt: datetime2('updated_at', { precision: 3 }).notNull().default(sql`SYSUTCDATETIME()`),
  },
  (t) => [
    uniqueIndex('saga_runtime_correlation_saga_key').on(t.sagaId, t.correlationKey),
    index('saga_runtime_correlation_instance_id_idx').on(t.instanceId),
  ],
);

const sagaRuntimeCommandAppliedKeyTable = nsSagas.table(
  'saga_runtime_command_applied_key',
  {
    instanceId: nvarchar('instance_id', { length: 200 }).notNull(),
    keyHash: nvarchar('key_hash', { length: 64 }).notNull(),
    createdAt: datetime2('created_at', { precision: 3 }).notNull().default(sql`SYSUTCDATETIME()`),
  },
  (t) => [
    primaryKey({
      name: 'saga_runtime_command_applied_key_identity',
      columns: [t.instanceId, t.keyHash],
    }),
  ],
);

const sagaInstancesTable = nsSagas.table(
  'saga_instances',
  {
    id: nvarchar('id', { length: 100 }).notNull(),
    sagaName: nvarchar('saga_name', { length: 100 }).notNull(),
    correlationId: nvarchar('correlation_id', { length: 100 }).notNull(),
    version: int('version').notNull().default(1),
    status: nvarchar('status', { length: 20 }).notNull().default('running'),
    isCompleted: bit('is_completed').notNull().default(false),
    state: nvarchar('state', { length: 'max' }).notNull(),
    createdAt: datetime2('created_at', { precision: 3 }).notNull().default(sql`SYSUTCDATETIME()`),
    updatedAt: datetime2('updated_at', { precision: 3 }).notNull().default(sql`SYSUTCDATETIME()`),
  },
  (t) => [
    primaryKey({ name: 'saga_instances_saga_name_id', columns: [t.sagaName, t.id] }),
    check(
      'saga_instances_status_check',
      sql`${t.status} IN ('pending', 'running', 'completed', 'failed', 'compensating', 'compensated', 'cancelled')`,
    ),
    index('saga_instances_saga_name_correlation_idx').on(t.sagaName, t.correlationId),
    index('saga_instances_saga_name_completed_idx').on(t.sagaName, t.isCompleted),
    index('saga_instances_saga_name_status_idx').on(t.sagaName, t.status),
    index('saga_instances_updated_at_idx').on(t.updatedAt),
  ],
);

const sagaDefinitionsTable = nsSagas.table(
  'saga_definitions',
  {
    name: nvarchar('name', { length: 100 }).primaryKey(),
    displayName: nvarchar('display_name', { length: 255 }).notNull(),
    description: nvarchar('description', { length: 'max' }),
    groupName: nvarchar('group_name', { length: 100 }),
    source: nvarchar('source', { length: 20 }).notNull().default('code'),
    pluginId: nvarchar('plugin_id', { length: 100 }),
    handledTypes: nvarchar('handled_types', { length: 'max' }),
    initialState: nvarchar('initial_state', { length: 'max' }),
    enabled: bit('enabled').notNull().default(true),
    tags: nvarchar('tags', { length: 'max' }).notNull().default('[]'),
    metadata: nvarchar('metadata', { length: 'max' }),
    createdAt: datetime2('created_at', { precision: 3 }).notNull().default(sql`SYSUTCDATETIME()`),
    updatedAt: datetime2('updated_at', { precision: 3 }).notNull().default(sql`SYSUTCDATETIME()`),
  },
  (t) => [
    check('saga_definitions_tags_json_chk', sql`ISJSON(${t.tags}) = 1`),
    index('saga_definitions_source_idx').on(t.source),
    index('saga_definitions_group_name_idx').on(t.groupName),
    index('saga_definitions_enabled_idx').on(t.enabled),
  ],
);

const sagaExecutionHistoryTable = nsSagas.table(
  'saga_execution_history',
  {
    id: nvarchar('id', { length: 36 }).primaryKey(),
    sagaName: nvarchar('saga_name', { length: 100 }).notNull(),
    sagaId: nvarchar('saga_id', { length: 100 }).notNull(),
    correlationId: nvarchar('correlation_id', { length: 100 }).notNull(),
    messageType: nvarchar('message_type', { length: 100 }).notNull(),
    messageId: nvarchar('message_id', { length: 100 }),
    previousState: nvarchar('previous_state', { length: 'max' }),
    newState: nvarchar('new_state', { length: 'max' }).notNull(),
    outcome: nvarchar('outcome', { length: 20 }).notNull(),
    error: nvarchar('error', { length: 'max' }),
    duration: int('duration'),
    transitionAt: datetime2('transition_at', { precision: 3 }).notNull().default(
      sql`SYSUTCDATETIME()`,
    ),
  },
  (t) => [
    index('saga_execution_history_saga_idx').on(t.sagaName, t.sagaId),
    index('saga_execution_history_corr_idx').on(t.sagaName, t.correlationId),
    index('saga_execution_history_transition_at_idx').on(t.transitionAt),
    index('saga_execution_history_outcome_idx').on(t.outcome),
  ],
);

const netscriptCommandOutboxTable = nsSagas.table(
  'netscript_command_outbox',
  {
    id: nvarchar('id', { length: 255 }).primaryKey(),
    executionId: nvarchar('execution_id', { length: 255 }).notNull(),
    commandName: nvarchar('command_name', { length: 255 }).notNull(),
    commandVersion: int('command_version').notNull(),
    destination: nvarchar('destination', { length: 255 }).notNull(),
    topic: nvarchar('topic', { length: 255 }).notNull(),
    payloadJson: nvarchar('payload_json', { length: 'max' }).notNull(),
    dedupeKey: nvarchar('dedupe_key', { length: 255 }).notNull(),
    correlationId: nvarchar('correlation_id', { length: 255 }).notNull(),
    traceparent: nvarchar('traceparent', { length: 'max' }),
    tracestate: nvarchar('tracestate', { length: 'max' }),
    availableAt: datetime2('available_at', { precision: 3 }).notNull(),
    attemptCount: int('attempt_count').notNull().default(0),
    claimToken: nvarchar('claim_token', { length: 255 }),
    claimUntil: datetime2('claim_until', { precision: 3 }),
    publishedAt: datetime2('published_at', { precision: 3 }),
    terminalAt: datetime2('terminal_at', { precision: 3 }),
    lastFailure: nvarchar('last_failure', { length: 'max' }),
    acceptanceIdentity: nvarchar('acceptance_identity', { length: 256 }),
    acceptedAt: datetime2('accepted_at', { precision: 3 }),
  },
  (t) => [
    check('netscript_command_outbox_attempt_count_check', sql`${t.attemptCount} >= 0`),
    check(
      'command_outbox_acceptance',
      sql`((${t.acceptanceIdentity} IS NULL AND ${t.acceptedAt} IS NULL) OR (${t.acceptanceIdentity} IS NOT NULL AND ${t.acceptedAt} IS NOT NULL))`,
    ),
    check(
      'command_outbox_lease',
      sql`((${t.claimToken} IS NULL AND ${t.claimUntil} IS NULL) OR (${t.claimToken} IS NOT NULL AND ${t.claimUntil} IS NOT NULL))`,
    ),
    index('command_outbox_due').on(t.availableAt, t.id),
  ],
);

/** Typed Drizzle table shape for `[ns_sagas].[saga_runtime_state]`. */
export interface SagaRuntimeStateTable extends MsSqlTable {
  readonly instanceId: MsSqlColumn;
  readonly sagaId: MsSqlColumn;
  readonly version: MsSqlColumn;
  readonly envelope: MsSqlColumn;
  readonly createdAt: MsSqlColumn;
  readonly updatedAt: MsSqlColumn;
}

/** Typed Drizzle table shape for `[ns_sagas].[saga_runtime_transition]`. */
export interface SagaRuntimeTransitionTable extends MsSqlTable {
  readonly instanceId: MsSqlColumn;
  readonly version: MsSqlColumn;
  readonly record: MsSqlColumn;
  readonly createdAt: MsSqlColumn;
}

/** Typed Drizzle table shape for `[ns_sagas].[saga_runtime_correlation]`. */
export interface SagaRuntimeCorrelationTable extends MsSqlTable {
  readonly id: MsSqlColumn;
  readonly sagaId: MsSqlColumn;
  readonly correlationKey: MsSqlColumn;
  readonly instanceId: MsSqlColumn;
  readonly createdAt: MsSqlColumn;
  readonly updatedAt: MsSqlColumn;
}

/** Typed Drizzle table shape for `[ns_sagas].[saga_runtime_command_applied_key]`. */
export interface SagaRuntimeCommandAppliedKeyTable extends MsSqlTable {
  readonly instanceId: MsSqlColumn;
  readonly keyHash: MsSqlColumn;
  readonly createdAt: MsSqlColumn;
}

/** Typed Drizzle table shape for `[ns_sagas].[saga_instances]`. */
export interface SagaInstancesTable extends MsSqlTable {
  readonly id: MsSqlColumn;
  readonly sagaName: MsSqlColumn;
  readonly correlationId: MsSqlColumn;
  readonly version: MsSqlColumn;
  readonly status: MsSqlColumn;
  readonly isCompleted: MsSqlColumn;
  readonly state: MsSqlColumn;
  readonly createdAt: MsSqlColumn;
  readonly updatedAt: MsSqlColumn;
}

/** Typed Drizzle table shape for `[ns_sagas].[saga_definitions]`. */
export interface SagaDefinitionsTable extends MsSqlTable {
  readonly name: MsSqlColumn;
  readonly displayName: MsSqlColumn;
  readonly description: MsSqlColumn;
  readonly groupName: MsSqlColumn;
  readonly source: MsSqlColumn;
  readonly pluginId: MsSqlColumn;
  readonly handledTypes: MsSqlColumn;
  readonly initialState: MsSqlColumn;
  readonly enabled: MsSqlColumn;
  readonly tags: MsSqlColumn;
  readonly metadata: MsSqlColumn;
  readonly createdAt: MsSqlColumn;
  readonly updatedAt: MsSqlColumn;
}

/** Typed Drizzle table shape for `[ns_sagas].[saga_execution_history]`. */
export interface SagaExecutionHistoryTable extends MsSqlTable {
  readonly id: MsSqlColumn;
  readonly sagaName: MsSqlColumn;
  readonly sagaId: MsSqlColumn;
  readonly correlationId: MsSqlColumn;
  readonly messageType: MsSqlColumn;
  readonly messageId: MsSqlColumn;
  readonly previousState: MsSqlColumn;
  readonly newState: MsSqlColumn;
  readonly outcome: MsSqlColumn;
  readonly error: MsSqlColumn;
  readonly duration: MsSqlColumn;
  readonly transitionAt: MsSqlColumn;
}

/** Typed Drizzle table shape for `[ns_sagas].[netscript_command_outbox]`. */
export interface NetScriptCommandOutboxTable extends MsSqlTable {
  readonly id: MsSqlColumn;
  readonly executionId: MsSqlColumn;
  readonly commandName: MsSqlColumn;
  readonly commandVersion: MsSqlColumn;
  readonly destination: MsSqlColumn;
  readonly topic: MsSqlColumn;
  readonly payloadJson: MsSqlColumn;
  readonly dedupeKey: MsSqlColumn;
  readonly correlationId: MsSqlColumn;
  readonly traceparent: MsSqlColumn;
  readonly tracestate: MsSqlColumn;
  readonly availableAt: MsSqlColumn;
  readonly attemptCount: MsSqlColumn;
  readonly claimToken: MsSqlColumn;
  readonly claimUntil: MsSqlColumn;
  readonly publishedAt: MsSqlColumn;
  readonly terminalAt: MsSqlColumn;
  readonly lastFailure: MsSqlColumn;
  readonly acceptanceIdentity: MsSqlColumn;
  readonly acceptedAt: MsSqlColumn;
}

/** Durable saga runtime state envelope table. */
export const sagaRuntimeState: SagaRuntimeStateTable = sagaRuntimeStateTable;
/** Durable saga transition history table. */
export const sagaRuntimeTransition: SagaRuntimeTransitionTable = sagaRuntimeTransitionTable;
/** Durable saga correlation index table. */
export const sagaRuntimeCorrelation: SagaRuntimeCorrelationTable = sagaRuntimeCorrelationTable;
/** Atomic inbound applied-key deduplication table. */
export const sagaRuntimeCommandAppliedKey: SagaRuntimeCommandAppliedKeyTable =
  sagaRuntimeCommandAppliedKeyTable;
/** Projected saga instance query table with lifecycle CHECK constraint. */
export const sagaInstances: SagaInstancesTable = sagaInstancesTable;
/** Saga definition metadata table with `ISJSON` validated tags column. */
export const sagaDefinitions: SagaDefinitionsTable = sagaDefinitionsTable;
/** Archived saga execution history table. */
export const sagaExecutionHistory: SagaExecutionHistoryTable = sagaExecutionHistoryTable;
/** Atomic command outbox table with CHECKs and filtered due-work index. */
export const netscriptCommandOutbox: NetScriptCommandOutboxTable = netscriptCommandOutboxTable;
