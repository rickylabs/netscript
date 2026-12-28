/**
 * MySQL 8.0/8.4 Drizzle schema for the `ns_sagas` plugin space.
 *
 * Uses space-prefixed tables (`ns_sagas__*`), native `json` columns, and a
 * multi-valued JSON index on `tags`.
 *
 * @module
 */

import { sql } from 'drizzle-orm';
import {
  boolean,
  char,
  check,
  datetime,
  index,
  int,
  json,
  type MySqlColumn,
  type MySqlTable,
  mysqlTable,
  primaryKey,
  text,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/mysql-core';

const sagaRuntimeStateTable = mysqlTable(
  'ns_sagas__saga_runtime_state',
  {
    instanceId: varchar('instance_id', { length: 200 }).primaryKey(),
    sagaId: varchar('saga_id', { length: 100 }).notNull(),
    version: int('version').notNull(),
    envelope: json('envelope').notNull(),
    createdAt: datetime('created_at', { fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
    updatedAt: datetime('updated_at', { fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (t) => [
    index('ns_sagas__saga_runtime_state_saga_id_idx').on(t.sagaId),
    index('ns_sagas__saga_runtime_state_updated_at_idx').on(t.updatedAt),
  ],
);

const sagaRuntimeTransitionTable = mysqlTable(
  'ns_sagas__saga_runtime_transition',
  {
    instanceId: varchar('instance_id', { length: 200 }).notNull(),
    version: int('version').notNull(),
    record: json('record').notNull(),
    createdAt: datetime('created_at', { fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (t) => [
    primaryKey({
      columns: [t.instanceId, t.version],
    }),
    index('ns_sagas__saga_runtime_transition_inst_idx').on(t.instanceId),
  ],
);

const sagaRuntimeCorrelationTable = mysqlTable(
  'ns_sagas__saga_runtime_correlation',
  {
    id: char('id', { length: 36 }).primaryKey(),
    sagaId: varchar('saga_id', { length: 100 }).notNull(),
    correlationKey: varchar('correlation_key', { length: 200 }).notNull(),
    instanceId: varchar('instance_id', { length: 200 }).notNull(),
    createdAt: datetime('created_at', { fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
    updatedAt: datetime('updated_at', { fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (t) => [
    uniqueIndex('ns_sagas__saga_runtime_corr_saga_key').on(t.sagaId, t.correlationKey),
    index('ns_sagas__saga_runtime_corr_inst_idx').on(t.instanceId),
  ],
);

const sagaRuntimeCommandAppliedKeyTable = mysqlTable(
  'ns_sagas__saga_runtime_command_applied_key',
  {
    instanceId: varchar('instance_id', { length: 200 }).notNull(),
    keyHash: varchar('key_hash', { length: 64 }).notNull(),
    createdAt: datetime('created_at', { fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (t) => [
    primaryKey({
      columns: [t.instanceId, t.keyHash],
    }),
  ],
);

const sagaInstancesTable = mysqlTable(
  'ns_sagas__saga_instances',
  {
    id: varchar('id', { length: 100 }).notNull(),
    sagaName: varchar('saga_name', { length: 100 }).notNull(),
    correlationId: varchar('correlation_id', { length: 100 }).notNull(),
    version: int('version').notNull().default(1),
    status: varchar('status', { length: 20 }).notNull().default('running'),
    isCompleted: boolean('is_completed').notNull().default(false),
    state: json('state').notNull(),
    createdAt: datetime('created_at', { fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
    updatedAt: datetime('updated_at', { fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (t) => [
    primaryKey({ columns: [t.sagaName, t.id] }),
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

const sagaDefinitionsTable = mysqlTable(
  'ns_sagas__saga_definitions',
  {
    name: varchar('name', { length: 100 }).primaryKey(),
    displayName: varchar('display_name', { length: 255 }).notNull(),
    description: text('description'),
    groupName: varchar('group_name', { length: 100 }),
    source: varchar('source', { length: 20 }).notNull().default('code'),
    pluginId: varchar('plugin_id', { length: 100 }),
    handledTypes: json('handled_types'),
    initialState: json('initial_state'),
    enabled: boolean('enabled').notNull().default(true),
    tags: json('tags').$type<string[]>().notNull().default(sql`(JSON_ARRAY())`),
    metadata: json('metadata'),
    createdAt: datetime('created_at', { fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
    updatedAt: datetime('updated_at', { fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (t) => [
    index('ns_sagas__saga_definitions_source_idx').on(t.source),
    index('ns_sagas__saga_definitions_group_idx').on(t.groupName),
    index('ns_sagas__saga_definitions_enabled_idx').on(t.enabled),
  ],
);

const sagaExecutionHistoryTable = mysqlTable(
  'ns_sagas__saga_execution_history',
  {
    id: char('id', { length: 36 }).primaryKey(),
    sagaName: varchar('saga_name', { length: 100 }).notNull(),
    sagaId: varchar('saga_id', { length: 100 }).notNull(),
    correlationId: varchar('correlation_id', { length: 100 }).notNull(),
    messageType: varchar('message_type', { length: 100 }).notNull(),
    messageId: varchar('message_id', { length: 100 }),
    previousState: json('previous_state'),
    newState: json('new_state').notNull(),
    outcome: varchar('outcome', { length: 20 }).notNull(),
    error: text('error'),
    duration: int('duration'),
    transitionAt: datetime('transition_at', { fsp: 3 }).notNull().default(
      sql`CURRENT_TIMESTAMP(3)`,
    ),
  },
  (t) => [
    index('ns_sagas__saga_exec_hist_saga_idx').on(t.sagaName, t.sagaId),
    index('ns_sagas__saga_exec_hist_corr_idx').on(t.sagaName, t.correlationId),
    index('ns_sagas__saga_exec_hist_trans_idx').on(t.transitionAt),
    index('ns_sagas__saga_exec_hist_outcome_idx').on(t.outcome),
  ],
);

const netscriptCommandOutboxTable = mysqlTable(
  'ns_sagas__netscript_command_outbox',
  {
    id: varchar('id', { length: 255 }).primaryKey(),
    executionId: varchar('execution_id', { length: 255 }).notNull(),
    commandName: varchar('command_name', { length: 255 }).notNull(),
    commandVersion: int('command_version').notNull(),
    destination: varchar('destination', { length: 255 }).notNull(),
    topic: varchar('topic', { length: 255 }).notNull(),
    payloadJson: text('payload_json').notNull(),
    dedupeKey: varchar('dedupe_key', { length: 255 }).notNull(),
    correlationId: varchar('correlation_id', { length: 255 }).notNull(),
    traceparent: text('traceparent'),
    tracestate: text('tracestate'),
    availableAt: datetime('available_at', { fsp: 3 }).notNull(),
    attemptCount: int('attempt_count').notNull().default(0),
    claimToken: varchar('claim_token', { length: 255 }),
    claimUntil: datetime('claim_until', { fsp: 3 }),
    publishedAt: datetime('published_at', { fsp: 3 }),
    terminalAt: datetime('terminal_at', { fsp: 3 }),
    lastFailure: text('last_failure'),
    acceptanceIdentity: varchar('acceptance_identity', { length: 256 }),
    acceptedAt: datetime('accepted_at', { fsp: 3 }),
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
    index('ns_sagas__command_outbox_due').on(t.publishedAt, t.terminalAt, t.availableAt, t.id),
  ],
);

/** Typed Drizzle table shape for `ns_sagas__saga_runtime_state`. */
export interface SagaRuntimeStateTable extends MySqlTable {
  readonly instanceId: MySqlColumn;
  readonly sagaId: MySqlColumn;
  readonly version: MySqlColumn;
  readonly envelope: MySqlColumn;
  readonly createdAt: MySqlColumn;
  readonly updatedAt: MySqlColumn;
}

/** Typed Drizzle table shape for `ns_sagas__saga_runtime_transition`. */
export interface SagaRuntimeTransitionTable extends MySqlTable {
  readonly instanceId: MySqlColumn;
  readonly version: MySqlColumn;
  readonly record: MySqlColumn;
  readonly createdAt: MySqlColumn;
}

/** Typed Drizzle table shape for `ns_sagas__saga_runtime_correlation`. */
export interface SagaRuntimeCorrelationTable extends MySqlTable {
  readonly id: MySqlColumn;
  readonly sagaId: MySqlColumn;
  readonly correlationKey: MySqlColumn;
  readonly instanceId: MySqlColumn;
  readonly createdAt: MySqlColumn;
  readonly updatedAt: MySqlColumn;
}

/** Typed Drizzle table shape for `ns_sagas__saga_runtime_command_applied_key`. */
export interface SagaRuntimeCommandAppliedKeyTable extends MySqlTable {
  readonly instanceId: MySqlColumn;
  readonly keyHash: MySqlColumn;
  readonly createdAt: MySqlColumn;
}

/** Typed Drizzle table shape for `ns_sagas__saga_instances`. */
export interface SagaInstancesTable extends MySqlTable {
  readonly id: MySqlColumn;
  readonly sagaName: MySqlColumn;
  readonly correlationId: MySqlColumn;
  readonly version: MySqlColumn;
  readonly status: MySqlColumn;
  readonly isCompleted: MySqlColumn;
  readonly state: MySqlColumn;
  readonly createdAt: MySqlColumn;
  readonly updatedAt: MySqlColumn;
}

/** Typed Drizzle table shape for `ns_sagas__saga_definitions`. */
export interface SagaDefinitionsTable extends MySqlTable {
  readonly name: MySqlColumn;
  readonly displayName: MySqlColumn;
  readonly description: MySqlColumn;
  readonly groupName: MySqlColumn;
  readonly source: MySqlColumn;
  readonly pluginId: MySqlColumn;
  readonly handledTypes: MySqlColumn;
  readonly initialState: MySqlColumn;
  readonly enabled: MySqlColumn;
  readonly tags: MySqlColumn;
  readonly metadata: MySqlColumn;
  readonly createdAt: MySqlColumn;
  readonly updatedAt: MySqlColumn;
}

/** Typed Drizzle table shape for `ns_sagas__saga_execution_history`. */
export interface SagaExecutionHistoryTable extends MySqlTable {
  readonly id: MySqlColumn;
  readonly sagaName: MySqlColumn;
  readonly sagaId: MySqlColumn;
  readonly correlationId: MySqlColumn;
  readonly messageType: MySqlColumn;
  readonly messageId: MySqlColumn;
  readonly previousState: MySqlColumn;
  readonly newState: MySqlColumn;
  readonly outcome: MySqlColumn;
  readonly error: MySqlColumn;
  readonly duration: MySqlColumn;
  readonly transitionAt: MySqlColumn;
}

/** Typed Drizzle table shape for `ns_sagas__netscript_command_outbox`. */
export interface NetScriptCommandOutboxTable extends MySqlTable {
  readonly id: MySqlColumn;
  readonly executionId: MySqlColumn;
  readonly commandName: MySqlColumn;
  readonly commandVersion: MySqlColumn;
  readonly destination: MySqlColumn;
  readonly topic: MySqlColumn;
  readonly payloadJson: MySqlColumn;
  readonly dedupeKey: MySqlColumn;
  readonly correlationId: MySqlColumn;
  readonly traceparent: MySqlColumn;
  readonly tracestate: MySqlColumn;
  readonly availableAt: MySqlColumn;
  readonly attemptCount: MySqlColumn;
  readonly claimToken: MySqlColumn;
  readonly claimUntil: MySqlColumn;
  readonly publishedAt: MySqlColumn;
  readonly terminalAt: MySqlColumn;
  readonly lastFailure: MySqlColumn;
  readonly acceptanceIdentity: MySqlColumn;
  readonly acceptedAt: MySqlColumn;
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
/** Saga definition metadata table with JSON tags multi-valued index. */
export const sagaDefinitions: SagaDefinitionsTable = sagaDefinitionsTable;
/** Archived saga execution history table. */
export const sagaExecutionHistory: SagaExecutionHistoryTable = sagaExecutionHistoryTable;
/** Atomic command outbox table with lease and acceptance CHECK constraints. */
export const netscriptCommandOutbox: NetScriptCommandOutboxTable = netscriptCommandOutboxTable;
