/**
 * PostgreSQL 18 Drizzle schema for the `ns_sagas` plugin space.
 *
 * Uses native Drizzle `check(...)` constraints, partial index predicates, and
 * GIN indexing on `tags`.
 *
 * @module
 */

import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  type PgColumn,
  type PgSchema,
  pgSchema,
  type PgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

const nsSagas: PgSchema<'ns_sagas'> = pgSchema('ns_sagas');

const sagaRuntimeStateTable = nsSagas.table(
  'saga_runtime_state',
  {
    instanceId: varchar('instance_id', { length: 200 }).primaryKey(),
    sagaId: varchar('saga_id', { length: 100 }).notNull(),
    version: integer('version').notNull(),
    envelope: jsonb('envelope').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (t) => [
    index('saga_runtime_state_saga_id_idx').on(t.sagaId),
    index('saga_runtime_state_updated_at_idx').on(t.updatedAt),
  ],
);

const sagaRuntimeTransitionTable = nsSagas.table(
  'saga_runtime_transition',
  {
    instanceId: varchar('instance_id', { length: 200 }).notNull(),
    version: integer('version').notNull(),
    record: jsonb('record').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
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
    id: uuid('id').primaryKey().defaultRandom(),
    sagaId: varchar('saga_id', { length: 100 }).notNull(),
    correlationKey: varchar('correlation_key', { length: 200 }).notNull(),
    instanceId: varchar('instance_id', { length: 200 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('saga_runtime_correlation_saga_key').on(t.sagaId, t.correlationKey),
    index('saga_runtime_correlation_instance_id_idx').on(t.instanceId),
  ],
);

const sagaRuntimeCommandAppliedKeyTable = nsSagas.table(
  'saga_runtime_command_applied_key',
  {
    instanceId: varchar('instance_id', { length: 200 }).notNull(),
    keyHash: varchar('key_hash', { length: 64 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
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
    id: varchar('id', { length: 100 }).notNull(),
    sagaName: varchar('saga_name', { length: 100 }).notNull(),
    correlationId: varchar('correlation_id', { length: 100 }).notNull(),
    version: integer('version').notNull().default(1),
    status: varchar('status', { length: 20 }).notNull().default('running'),
    isCompleted: boolean('is_completed').notNull().default(false),
    state: jsonb('state').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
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
    name: varchar('name', { length: 100 }).primaryKey(),
    displayName: varchar('display_name', { length: 255 }).notNull(),
    description: text('description'),
    groupName: varchar('group_name', { length: 100 }),
    source: varchar('source', { length: 20 }).notNull().default('code'),
    pluginId: varchar('plugin_id', { length: 100 }),
    handledTypes: jsonb('handled_types'),
    initialState: jsonb('initial_state'),
    enabled: boolean('enabled').notNull().default(true),
    tags: text('tags').array().notNull().default(sql`'{}'::text[]`),
    metadata: jsonb('metadata'),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (t) => [
    index('saga_definitions_source_idx').on(t.source),
    index('saga_definitions_group_name_idx').on(t.groupName),
    index('saga_definitions_enabled_idx').on(t.enabled),
    index('saga_definitions_tags_gin_idx').using('gin', t.tags),
  ],
);

const sagaExecutionHistoryTable = nsSagas.table(
  'saga_execution_history',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    sagaName: varchar('saga_name', { length: 100 }).notNull(),
    sagaId: varchar('saga_id', { length: 100 }).notNull(),
    correlationId: varchar('correlation_id', { length: 100 }).notNull(),
    messageType: varchar('message_type', { length: 100 }).notNull(),
    messageId: varchar('message_id', { length: 100 }),
    previousState: jsonb('previous_state'),
    newState: jsonb('new_state').notNull(),
    outcome: varchar('outcome', { length: 20 }).notNull(),
    error: text('error'),
    duration: integer('duration'),
    transitionAt: timestamp('transition_at', { withTimezone: true, precision: 3 }).notNull()
      .defaultNow(),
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
    availableAt: timestamp('available_at', { withTimezone: true, precision: 3 }).notNull(),
    attemptCount: integer('attempt_count').notNull().default(0),
    claimToken: text('claim_token'),
    claimUntil: timestamp('claim_until', { withTimezone: true, precision: 3 }),
    publishedAt: timestamp('published_at', { withTimezone: true, precision: 3 }),
    terminalAt: timestamp('terminal_at', { withTimezone: true, precision: 3 }),
    lastFailure: text('last_failure'),
    acceptanceIdentity: varchar('acceptance_identity', { length: 256 }),
    acceptedAt: timestamp('accepted_at', { withTimezone: true, precision: 3 }),
    failureCount: integer('failure_count').notNull().default(0),
    recoveryCount: integer('recovery_count').notNull().default(0),
    parkedAt: timestamp('parked_at', { withTimezone: true, precision: 3 }),
    terminalPolicy: text('terminal_policy'),
    notificationAt: timestamp('notification_at', { withTimezone: true, precision: 3 }),
    notificationAttempts: integer('notification_attempts').notNull().default(0),
  },
  (t) => [
    check('netscript_command_outbox_attempt_count_check', sql`${t.attemptCount} >= 0`),
    check('netscript_command_outbox_failure_count_check', sql`${t.failureCount} >= 0`),
    check('netscript_command_outbox_recovery_count_check', sql`${t.recoveryCount} >= 0`),
    check(
      'netscript_command_outbox_notification_attempts_check',
      sql`${t.notificationAttempts} >= 0`,
    ),
    check(
      'command_outbox_acceptance',
      sql`(${t.acceptanceIdentity} IS NULL) = (${t.acceptedAt} IS NULL)`,
    ),
    check(
      'command_outbox_lease',
      sql`(${t.claimToken} IS NULL) = (${t.claimUntil} IS NULL)`,
    ),
    check(
      'command_outbox_recovery_v1',
      sql`(${t.parkedAt} IS NULL OR (${t.claimToken} IS NULL AND ${t.publishedAt} IS NULL AND ${t.terminalAt} IS NULL)) AND (${t.terminalPolicy} IS NULL) = (${t.notificationAt} IS NULL) AND (${t.terminalPolicy} IS NULL OR (${t.terminalAt} IS NOT NULL AND ${t.publishedAt} IS NULL AND ${t.lastFailure} IS NOT NULL AND octet_length(${t.terminalPolicy}) BETWEEN 1 AND 128))`,
    ),
    index('command_outbox_due')
      .on(t.availableAt, t.id)
      .where(sql`${t.publishedAt} IS NULL AND ${t.terminalAt} IS NULL`),
    index('command_outbox_delivery_due')
      .on(sql`greatest(${t.availableAt}, ${t.claimUntil})`, t.id)
      .where(
        sql`${t.publishedAt} IS NULL AND ${t.terminalAt} IS NULL AND ${t.parkedAt} IS NULL`,
      ),
    index('command_outbox_notification_due')
      .on(t.terminalPolicy, sql`greatest(${t.notificationAt}, ${t.claimUntil})`, t.id)
      .where(sql`${t.terminalPolicy} IS NOT NULL`),
  ],
);

/** Typed Drizzle table shape for `ns_sagas.saga_runtime_state`. */
export interface SagaRuntimeStateTable extends PgTable {
  readonly instanceId: PgColumn;
  readonly sagaId: PgColumn;
  readonly version: PgColumn;
  readonly envelope: PgColumn;
  readonly createdAt: PgColumn;
  readonly updatedAt: PgColumn;
}

/** Typed Drizzle table shape for `ns_sagas.saga_runtime_transition`. */
export interface SagaRuntimeTransitionTable extends PgTable {
  readonly instanceId: PgColumn;
  readonly version: PgColumn;
  readonly record: PgColumn;
  readonly createdAt: PgColumn;
}

/** Typed Drizzle table shape for `ns_sagas.saga_runtime_correlation`. */
export interface SagaRuntimeCorrelationTable extends PgTable {
  readonly id: PgColumn;
  readonly sagaId: PgColumn;
  readonly correlationKey: PgColumn;
  readonly instanceId: PgColumn;
  readonly createdAt: PgColumn;
  readonly updatedAt: PgColumn;
}

/** Typed Drizzle table shape for `ns_sagas.saga_runtime_command_applied_key`. */
export interface SagaRuntimeCommandAppliedKeyTable extends PgTable {
  readonly instanceId: PgColumn;
  readonly keyHash: PgColumn;
  readonly createdAt: PgColumn;
}

/** Typed Drizzle table shape for `ns_sagas.saga_instances`. */
export interface SagaInstancesTable extends PgTable {
  readonly id: PgColumn;
  readonly sagaName: PgColumn;
  readonly correlationId: PgColumn;
  readonly version: PgColumn;
  readonly status: PgColumn;
  readonly isCompleted: PgColumn;
  readonly state: PgColumn;
  readonly createdAt: PgColumn;
  readonly updatedAt: PgColumn;
}

/** Typed Drizzle table shape for `ns_sagas.saga_definitions`. */
export interface SagaDefinitionsTable extends PgTable {
  readonly name: PgColumn;
  readonly displayName: PgColumn;
  readonly description: PgColumn;
  readonly groupName: PgColumn;
  readonly source: PgColumn;
  readonly pluginId: PgColumn;
  readonly handledTypes: PgColumn;
  readonly initialState: PgColumn;
  readonly enabled: PgColumn;
  readonly tags: PgColumn;
  readonly metadata: PgColumn;
  readonly createdAt: PgColumn;
  readonly updatedAt: PgColumn;
}

/** Typed Drizzle table shape for `ns_sagas.saga_execution_history`. */
export interface SagaExecutionHistoryTable extends PgTable {
  readonly id: PgColumn;
  readonly sagaName: PgColumn;
  readonly sagaId: PgColumn;
  readonly correlationId: PgColumn;
  readonly messageType: PgColumn;
  readonly messageId: PgColumn;
  readonly previousState: PgColumn;
  readonly newState: PgColumn;
  readonly outcome: PgColumn;
  readonly error: PgColumn;
  readonly duration: PgColumn;
  readonly transitionAt: PgColumn;
}

/** Typed Drizzle table shape for `ns_sagas.netscript_command_outbox`. */
export interface NetScriptCommandOutboxTable extends PgTable {
  readonly id: PgColumn;
  readonly executionId: PgColumn;
  readonly commandName: PgColumn;
  readonly commandVersion: PgColumn;
  readonly destination: PgColumn;
  readonly topic: PgColumn;
  readonly payloadJson: PgColumn;
  readonly dedupeKey: PgColumn;
  readonly correlationId: PgColumn;
  readonly traceparent: PgColumn;
  readonly tracestate: PgColumn;
  readonly availableAt: PgColumn;
  readonly attemptCount: PgColumn;
  readonly claimToken: PgColumn;
  readonly claimUntil: PgColumn;
  readonly publishedAt: PgColumn;
  readonly terminalAt: PgColumn;
  readonly lastFailure: PgColumn;
  readonly acceptanceIdentity: PgColumn;
  readonly acceptedAt: PgColumn;
  /** Failed deliveries counted by the relay with `recovery`. */
  readonly failureCount: PgColumn;
  /** Expired leases taken over by the relay with `recovery`. */
  readonly recoveryCount: PgColumn;
  /** When the relay stopped retrying a delivery that kept losing its lease. */
  readonly parkedAt: PgColumn;
  /** Terminal callback that still has to be called for this row. */
  readonly terminalPolicy: PgColumn;
  /** When the terminal callback is due. */
  readonly notificationAt: PgColumn;
  /** Attempts to call the terminal callback. */
  readonly notificationAttempts: PgColumn;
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
/** Projected saga instance query table with native lifecycle CHECK constraint. */
export const sagaInstances: SagaInstancesTable = sagaInstancesTable;
/** Saga definition metadata table with PostgreSQL `text[]` GIN index. */
export const sagaDefinitions: SagaDefinitionsTable = sagaDefinitionsTable;
/** Archived saga execution history table. */
export const sagaExecutionHistory: SagaExecutionHistoryTable = sagaExecutionHistoryTable;
/** Atomic command outbox table with native CHECKs and partial due-work index. */
export const netscriptCommandOutbox: NetScriptCommandOutboxTable = netscriptCommandOutboxTable;
