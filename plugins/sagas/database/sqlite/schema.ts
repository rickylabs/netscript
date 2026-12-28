/**
 * SQLite and Turso Drizzle schema for the `ns_sagas` plugin space.
 *
 * Uses space-prefixed tables (`ns_sagas__*`), `text({ mode: 'json' })` for JSON
 * and `tags`, `integer({ mode: 'timestamp_ms' })` timestamps, and partial due-work indexes.
 *
 * @module
 */

import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  primaryKey,
  type SQLiteColumn,
  type SQLiteTable,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

const sagaRuntimeStateTable = sqliteTable(
  'ns_sagas__saga_runtime_state',
  {
    instanceId: text('instance_id').primaryKey(),
    sagaId: text('saga_id').notNull(),
    version: integer('version').notNull(),
    envelope: text('envelope', { mode: 'json' }).notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [
    index('ns_sagas__saga_runtime_state_saga_id_idx').on(t.sagaId),
    index('ns_sagas__saga_runtime_state_updated_at_idx').on(t.updatedAt),
  ],
);

const sagaRuntimeTransitionTable = sqliteTable(
  'ns_sagas__saga_runtime_transition',
  {
    instanceId: text('instance_id').notNull(),
    version: integer('version').notNull(),
    record: text('record', { mode: 'json' }).notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [
    primaryKey({
      name: 'ns_sagas__saga_runtime_transition_pk',
      columns: [t.instanceId, t.version],
    }),
    index('ns_sagas__saga_runtime_transition_inst_idx').on(t.instanceId),
  ],
);

const sagaRuntimeCorrelationTable = sqliteTable(
  'ns_sagas__saga_runtime_correlation',
  {
    id: text('id').primaryKey(),
    sagaId: text('saga_id').notNull(),
    correlationKey: text('correlation_key').notNull(),
    instanceId: text('instance_id').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [
    uniqueIndex('ns_sagas__saga_runtime_corr_saga_key').on(t.sagaId, t.correlationKey),
    index('ns_sagas__saga_runtime_corr_inst_idx').on(t.instanceId),
  ],
);

const sagaRuntimeCommandAppliedKeyTable = sqliteTable(
  'ns_sagas__saga_runtime_command_applied_key',
  {
    instanceId: text('instance_id').notNull(),
    keyHash: text('key_hash').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [
    primaryKey({
      name: 'ns_sagas__saga_runtime_cmd_applied_pk',
      columns: [t.instanceId, t.keyHash],
    }),
  ],
);

const sagaInstancesTable = sqliteTable(
  'ns_sagas__saga_instances',
  {
    id: text('id').notNull(),
    sagaName: text('saga_name').notNull(),
    correlationId: text('correlation_id').notNull(),
    version: integer('version').notNull().default(1),
    status: text('status').notNull().default('running'),
    isCompleted: integer('is_completed', { mode: 'boolean' }).notNull().default(false),
    state: text('state', { mode: 'json' }).notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'ns_sagas__saga_instances_pk', columns: [t.sagaName, t.id] }),
    check(
      'ns_sagas__saga_instances_status_chk',
      sql`${t.status} IN ('pending', 'running', 'completed', 'failed', 'compensating', 'compensated', 'cancelled')`,
    ),
    index('ns_sagas__saga_instances_corr_idx').on(t.sagaName, t.correlationId),
    index('ns_sagas__saga_instances_completed_idx').on(t.sagaName, t.isCompleted),
    index('ns_sagas__saga_instances_status_idx').on(t.sagaName, t.status),
    index('ns_sagas__saga_instances_updated_idx').on(t.updatedAt),
  ],
);

const sagaDefinitionsTable = sqliteTable(
  'ns_sagas__saga_definitions',
  {
    name: text('name').primaryKey(),
    displayName: text('display_name').notNull(),
    description: text('description'),
    groupName: text('group_name'),
    source: text('source').notNull().default('code'),
    pluginId: text('plugin_id'),
    handledTypes: text('handled_types', { mode: 'json' }),
    initialState: text('initial_state', { mode: 'json' }),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    tags: text('tags', { mode: 'json' }).$type<string[]>().notNull().default([]),
    metadata: text('metadata', { mode: 'json' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [
    index('ns_sagas__saga_definitions_source_idx').on(t.source),
    index('ns_sagas__saga_definitions_group_idx').on(t.groupName),
    index('ns_sagas__saga_definitions_enabled_idx').on(t.enabled),
  ],
);

const sagaExecutionHistoryTable = sqliteTable(
  'ns_sagas__saga_execution_history',
  {
    id: text('id').primaryKey(),
    sagaName: text('saga_name').notNull(),
    sagaId: text('saga_id').notNull(),
    correlationId: text('correlation_id').notNull(),
    messageType: text('message_type').notNull(),
    messageId: text('message_id'),
    previousState: text('previous_state', { mode: 'json' }),
    newState: text('new_state', { mode: 'json' }).notNull(),
    outcome: text('outcome').notNull(),
    error: text('error'),
    duration: integer('duration'),
    transitionAt: integer('transition_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [
    index('ns_sagas__saga_exec_hist_saga_idx').on(t.sagaName, t.sagaId),
    index('ns_sagas__saga_exec_hist_corr_idx').on(t.sagaName, t.correlationId),
    index('ns_sagas__saga_exec_hist_trans_idx').on(t.transitionAt),
    index('ns_sagas__saga_exec_hist_outcome_idx').on(t.outcome),
  ],
);

const netscriptCommandOutboxTable = sqliteTable(
  'ns_sagas__netscript_command_outbox',
  {
    id: text('id').primaryKey(),
    executionId: text('execution_id').notNull(),
    commandName: text('command_name').notNull(),
    commandVersion: integer('command_version').notNull(),
    destination: text('destination').notNull(),
    topic: text('topic').notNull(),
    payloadJson: text('payload_json').notNull(),
    dedupeKey: text('dedupe_key').notNull(),
    correlationId: text('correlation_id').notNull(),
    traceparent: text('traceparent'),
    tracestate: text('tracestate'),
    availableAt: integer('available_at', { mode: 'timestamp_ms' }).notNull(),
    attemptCount: integer('attempt_count').notNull().default(0),
    claimToken: text('claim_token'),
    claimUntil: integer('claim_until', { mode: 'timestamp_ms' }),
    publishedAt: integer('published_at', { mode: 'timestamp_ms' }),
    terminalAt: integer('terminal_at', { mode: 'timestamp_ms' }),
    lastFailure: text('last_failure'),
    acceptanceIdentity: text('acceptance_identity'),
    acceptedAt: integer('accepted_at', { mode: 'timestamp_ms' }),
  },
  (t) => [
    check('ns_sagas__outbox_attempt_chk', sql`${t.attemptCount} >= 0`),
    check(
      'ns_sagas__outbox_acceptance_chk',
      sql`((${t.acceptanceIdentity} IS NULL AND ${t.acceptedAt} IS NULL) OR (${t.acceptanceIdentity} IS NOT NULL AND ${t.acceptedAt} IS NOT NULL))`,
    ),
    check(
      'ns_sagas__outbox_lease_chk',
      sql`((${t.claimToken} IS NULL AND ${t.claimUntil} IS NULL) OR (${t.claimToken} IS NOT NULL AND ${t.claimUntil} IS NOT NULL))`,
    ),
    index('ns_sagas__command_outbox_due')
      .on(t.availableAt, t.id)
      .where(sql`${t.publishedAt} IS NULL AND ${t.terminalAt} IS NULL`),
  ],
);

/** Typed Drizzle table shape for `ns_sagas__saga_runtime_state`. */
export interface SagaRuntimeStateTable extends SQLiteTable {
  readonly instanceId: SQLiteColumn;
  readonly sagaId: SQLiteColumn;
  readonly version: SQLiteColumn;
  readonly envelope: SQLiteColumn;
  readonly createdAt: SQLiteColumn;
  readonly updatedAt: SQLiteColumn;
}

/** Typed Drizzle table shape for `ns_sagas__saga_runtime_transition`. */
export interface SagaRuntimeTransitionTable extends SQLiteTable {
  readonly instanceId: SQLiteColumn;
  readonly version: SQLiteColumn;
  readonly record: SQLiteColumn;
  readonly createdAt: SQLiteColumn;
}

/** Typed Drizzle table shape for `ns_sagas__saga_runtime_correlation`. */
export interface SagaRuntimeCorrelationTable extends SQLiteTable {
  readonly id: SQLiteColumn;
  readonly sagaId: SQLiteColumn;
  readonly correlationKey: SQLiteColumn;
  readonly instanceId: SQLiteColumn;
  readonly createdAt: SQLiteColumn;
  readonly updatedAt: SQLiteColumn;
}

/** Typed Drizzle table shape for `ns_sagas__saga_runtime_command_applied_key`. */
export interface SagaRuntimeCommandAppliedKeyTable extends SQLiteTable {
  readonly instanceId: SQLiteColumn;
  readonly keyHash: SQLiteColumn;
  readonly createdAt: SQLiteColumn;
}

/** Typed Drizzle table shape for `ns_sagas__saga_instances`. */
export interface SagaInstancesTable extends SQLiteTable {
  readonly id: SQLiteColumn;
  readonly sagaName: SQLiteColumn;
  readonly correlationId: SQLiteColumn;
  readonly version: SQLiteColumn;
  readonly status: SQLiteColumn;
  readonly isCompleted: SQLiteColumn;
  readonly state: SQLiteColumn;
  readonly createdAt: SQLiteColumn;
  readonly updatedAt: SQLiteColumn;
}

/** Typed Drizzle table shape for `ns_sagas__saga_definitions`. */
export interface SagaDefinitionsTable extends SQLiteTable {
  readonly name: SQLiteColumn;
  readonly displayName: SQLiteColumn;
  readonly description: SQLiteColumn;
  readonly groupName: SQLiteColumn;
  readonly source: SQLiteColumn;
  readonly pluginId: SQLiteColumn;
  readonly handledTypes: SQLiteColumn;
  readonly initialState: SQLiteColumn;
  readonly enabled: SQLiteColumn;
  readonly tags: SQLiteColumn;
  readonly metadata: SQLiteColumn;
  readonly createdAt: SQLiteColumn;
  readonly updatedAt: SQLiteColumn;
}

/** Typed Drizzle table shape for `ns_sagas__saga_execution_history`. */
export interface SagaExecutionHistoryTable extends SQLiteTable {
  readonly id: SQLiteColumn;
  readonly sagaName: SQLiteColumn;
  readonly sagaId: SQLiteColumn;
  readonly correlationId: SQLiteColumn;
  readonly messageType: SQLiteColumn;
  readonly messageId: SQLiteColumn;
  readonly previousState: SQLiteColumn;
  readonly newState: SQLiteColumn;
  readonly outcome: SQLiteColumn;
  readonly error: SQLiteColumn;
  readonly duration: SQLiteColumn;
  readonly transitionAt: SQLiteColumn;
}

/** Typed Drizzle table shape for `ns_sagas__netscript_command_outbox`. */
export interface NetScriptCommandOutboxTable extends SQLiteTable {
  readonly id: SQLiteColumn;
  readonly executionId: SQLiteColumn;
  readonly commandName: SQLiteColumn;
  readonly commandVersion: SQLiteColumn;
  readonly destination: SQLiteColumn;
  readonly topic: SQLiteColumn;
  readonly payloadJson: SQLiteColumn;
  readonly dedupeKey: SQLiteColumn;
  readonly correlationId: SQLiteColumn;
  readonly traceparent: SQLiteColumn;
  readonly tracestate: SQLiteColumn;
  readonly availableAt: SQLiteColumn;
  readonly attemptCount: SQLiteColumn;
  readonly claimToken: SQLiteColumn;
  readonly claimUntil: SQLiteColumn;
  readonly publishedAt: SQLiteColumn;
  readonly terminalAt: SQLiteColumn;
  readonly lastFailure: SQLiteColumn;
  readonly acceptanceIdentity: SQLiteColumn;
  readonly acceptedAt: SQLiteColumn;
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
/** Saga definition metadata table with JSON tags queryable via `json_each`. */
export const sagaDefinitions: SagaDefinitionsTable = sagaDefinitionsTable;
/** Archived saga execution history table. */
export const sagaExecutionHistory: SagaExecutionHistoryTable = sagaExecutionHistoryTable;
/** Atomic command outbox table with CHECKs and partial due-work index. */
export const netscriptCommandOutbox: NetScriptCommandOutboxTable = netscriptCommandOutboxTable;
