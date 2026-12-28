/**
 * Authoritative build-time emission specification for the SQLite and Turso `ns_sagas` space.
 *
 * @module
 */

import type { SpaceEmission } from '@netscript/database-drizzle/control-plane';

const NS_SAGAS_SQLITE_INIT_SQL = `
CREATE TABLE IF NOT EXISTS "ns_sagas__saga_runtime_state" (
  "instance_id" text PRIMARY KEY NOT NULL,
  "saga_id" text NOT NULL,
  "version" integer NOT NULL,
  "envelope" text NOT NULL,
  "created_at" integer NOT NULL,
  "updated_at" integer NOT NULL
);
CREATE INDEX IF NOT EXISTS "ns_sagas__saga_runtime_state_saga_id_idx" ON "ns_sagas__saga_runtime_state" ("saga_id");
CREATE INDEX IF NOT EXISTS "ns_sagas__saga_runtime_state_updated_at_idx" ON "ns_sagas__saga_runtime_state" ("updated_at");
CREATE TABLE IF NOT EXISTS "ns_sagas__saga_runtime_transition" (
  "instance_id" text NOT NULL,
  "version" integer NOT NULL,
  "record" text NOT NULL,
  "created_at" integer NOT NULL,
  CONSTRAINT "ns_sagas__saga_runtime_transition_pk" PRIMARY KEY ("instance_id", "version")
);
CREATE INDEX IF NOT EXISTS "ns_sagas__saga_runtime_transition_inst_idx" ON "ns_sagas__saga_runtime_transition" ("instance_id");
CREATE TABLE IF NOT EXISTS "ns_sagas__saga_runtime_correlation" (
  "id" text PRIMARY KEY NOT NULL,
  "saga_id" text NOT NULL,
  "correlation_key" text NOT NULL,
  "instance_id" text NOT NULL,
  "created_at" integer NOT NULL,
  "updated_at" integer NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "ns_sagas__saga_runtime_corr_saga_key" ON "ns_sagas__saga_runtime_correlation" ("saga_id", "correlation_key");
CREATE INDEX IF NOT EXISTS "ns_sagas__saga_runtime_corr_inst_idx" ON "ns_sagas__saga_runtime_correlation" ("instance_id");
CREATE TABLE IF NOT EXISTS "ns_sagas__saga_runtime_command_applied_key" (
  "instance_id" text NOT NULL,
  "key_hash" text NOT NULL,
  "created_at" integer NOT NULL,
  CONSTRAINT "ns_sagas__saga_runtime_cmd_applied_pk" PRIMARY KEY ("instance_id", "key_hash")
);
CREATE TABLE IF NOT EXISTS "ns_sagas__saga_instances" (
  "id" text NOT NULL,
  "saga_name" text NOT NULL,
  "correlation_id" text NOT NULL,
  "version" integer NOT NULL DEFAULT 1,
  "status" text NOT NULL DEFAULT 'running',
  "is_completed" integer NOT NULL DEFAULT 0,
  "state" text NOT NULL,
  "created_at" integer NOT NULL,
  "updated_at" integer NOT NULL,
  CONSTRAINT "ns_sagas__saga_instances_pk" PRIMARY KEY ("saga_name", "id"),
  CONSTRAINT "ns_sagas__saga_instances_status_chk" CHECK ("status" IN ('pending', 'running', 'completed', 'failed', 'compensating', 'compensated', 'cancelled'))
);
CREATE INDEX IF NOT EXISTS "ns_sagas__saga_instances_corr_idx" ON "ns_sagas__saga_instances" ("saga_name", "correlation_id");
CREATE INDEX IF NOT EXISTS "ns_sagas__saga_instances_completed_idx" ON "ns_sagas__saga_instances" ("saga_name", "is_completed");
CREATE INDEX IF NOT EXISTS "ns_sagas__saga_instances_status_idx" ON "ns_sagas__saga_instances" ("saga_name", "status");
CREATE INDEX IF NOT EXISTS "ns_sagas__saga_instances_updated_idx" ON "ns_sagas__saga_instances" ("updated_at");
CREATE TABLE IF NOT EXISTS "ns_sagas__saga_definitions" (
  "name" text PRIMARY KEY NOT NULL,
  "display_name" text NOT NULL,
  "description" text,
  "group_name" text,
  "source" text NOT NULL DEFAULT 'code',
  "plugin_id" text,
  "handled_types" text,
  "initial_state" text,
  "enabled" integer NOT NULL DEFAULT 1,
  "tags" text NOT NULL DEFAULT '[]',
  "metadata" text,
  "created_at" integer NOT NULL,
  "updated_at" integer NOT NULL
);
CREATE INDEX IF NOT EXISTS "ns_sagas__saga_definitions_source_idx" ON "ns_sagas__saga_definitions" ("source");
CREATE INDEX IF NOT EXISTS "ns_sagas__saga_definitions_group_idx" ON "ns_sagas__saga_definitions" ("group_name");
CREATE INDEX IF NOT EXISTS "ns_sagas__saga_definitions_enabled_idx" ON "ns_sagas__saga_definitions" ("enabled");
CREATE TABLE IF NOT EXISTS "ns_sagas__saga_execution_history" (
  "id" text PRIMARY KEY NOT NULL,
  "saga_name" text NOT NULL,
  "saga_id" text NOT NULL,
  "correlation_id" text NOT NULL,
  "message_type" text NOT NULL,
  "message_id" text,
  "previous_state" text,
  "new_state" text NOT NULL,
  "outcome" text NOT NULL,
  "error" text,
  "duration" integer,
  "transition_at" integer NOT NULL
);
CREATE INDEX IF NOT EXISTS "ns_sagas__saga_exec_hist_saga_idx" ON "ns_sagas__saga_execution_history" ("saga_name", "saga_id");
CREATE INDEX IF NOT EXISTS "ns_sagas__saga_exec_hist_corr_idx" ON "ns_sagas__saga_execution_history" ("saga_name", "correlation_id");
CREATE INDEX IF NOT EXISTS "ns_sagas__saga_exec_hist_trans_idx" ON "ns_sagas__saga_execution_history" ("transition_at");
CREATE INDEX IF NOT EXISTS "ns_sagas__saga_exec_hist_outcome_idx" ON "ns_sagas__saga_execution_history" ("outcome");
CREATE TABLE IF NOT EXISTS "ns_sagas__netscript_command_outbox" (
  "id" text PRIMARY KEY NOT NULL,
  "execution_id" text NOT NULL,
  "command_name" text NOT NULL,
  "command_version" integer NOT NULL,
  "destination" text NOT NULL,
  "topic" text NOT NULL,
  "payload_json" text NOT NULL,
  "dedupe_key" text NOT NULL,
  "correlation_id" text NOT NULL,
  "traceparent" text,
  "tracestate" text,
  "available_at" integer NOT NULL,
  "attempt_count" integer NOT NULL DEFAULT 0,
  "claim_token" text,
  "claim_until" integer,
  "published_at" integer,
  "terminal_at" integer,
  "last_failure" text,
  "acceptance_identity" text,
  "accepted_at" integer,
  CONSTRAINT "ns_sagas__outbox_attempt_chk" CHECK ("attempt_count" >= 0),
  CONSTRAINT "ns_sagas__outbox_acceptance_chk" CHECK (("acceptance_identity" IS NULL AND "accepted_at" IS NULL) OR ("acceptance_identity" IS NOT NULL AND "accepted_at" IS NOT NULL)),
  CONSTRAINT "ns_sagas__outbox_lease_chk" CHECK (("claim_token" IS NULL AND "claim_until" IS NULL) OR ("claim_token" IS NOT NULL AND "claim_until" IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS "ns_sagas__command_outbox_due" ON "ns_sagas__netscript_command_outbox" ("available_at", "id") WHERE ("published_at" IS NULL AND "terminal_at" IS NULL);
`;

/** Authoritative `emitSpace` specification for `ns_sagas` on SQLite and Turso. */
export const nsSagasSqliteSpaceEmission: SpaceEmission = Object.freeze<SpaceEmission>({
  id: 'ns_sagas',
  dialect: 'sqlite',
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
  migrations: [{ id: '0001_init', sql: NS_SAGAS_SQLITE_INIT_SQL }],
});
