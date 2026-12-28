/**
 * Authoritative build-time emission specification for the PostgreSQL 18 `ns_sagas` space.
 *
 * @module
 */

import type { SpaceEmission } from '@netscript/database-drizzle/control-plane';

const NS_SAGAS_INIT_SQL = `
CREATE SCHEMA IF NOT EXISTS "ns_sagas";
CREATE TABLE IF NOT EXISTS "ns_sagas"."saga_runtime_state" (
  "instance_id" varchar(200) PRIMARY KEY NOT NULL,
  "saga_id" varchar(100) NOT NULL,
  "version" integer NOT NULL,
  "envelope" jsonb NOT NULL,
  "created_at" timestamptz(3) DEFAULT now() NOT NULL,
  "updated_at" timestamptz(3) DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "saga_runtime_state_saga_id_idx" ON "ns_sagas"."saga_runtime_state" ("saga_id");
CREATE INDEX IF NOT EXISTS "saga_runtime_state_updated_at_idx" ON "ns_sagas"."saga_runtime_state" ("updated_at");
CREATE TABLE IF NOT EXISTS "ns_sagas"."saga_runtime_transition" (
  "instance_id" varchar(200) NOT NULL,
  "version" integer NOT NULL,
  "record" jsonb NOT NULL,
  "created_at" timestamptz(3) DEFAULT now() NOT NULL,
  CONSTRAINT "saga_runtime_transition_instance_version" PRIMARY KEY ("instance_id", "version")
);
CREATE INDEX IF NOT EXISTS "saga_runtime_transition_instance_id_idx" ON "ns_sagas"."saga_runtime_transition" ("instance_id");
CREATE TABLE IF NOT EXISTS "ns_sagas"."saga_runtime_correlation" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "saga_id" varchar(100) NOT NULL,
  "correlation_key" varchar(200) NOT NULL,
  "instance_id" varchar(200) NOT NULL,
  "created_at" timestamptz(3) DEFAULT now() NOT NULL,
  "updated_at" timestamptz(3) DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "saga_runtime_correlation_saga_key" ON "ns_sagas"."saga_runtime_correlation" ("saga_id", "correlation_key");
CREATE INDEX IF NOT EXISTS "saga_runtime_correlation_instance_id_idx" ON "ns_sagas"."saga_runtime_correlation" ("instance_id");
CREATE TABLE IF NOT EXISTS "ns_sagas"."saga_runtime_command_applied_key" (
  "instance_id" varchar(200) NOT NULL,
  "key_hash" varchar(64) NOT NULL,
  "created_at" timestamptz(3) DEFAULT now() NOT NULL,
  CONSTRAINT "saga_runtime_command_applied_key_identity" PRIMARY KEY ("instance_id", "key_hash")
);
CREATE TABLE IF NOT EXISTS "ns_sagas"."saga_instances" (
  "id" varchar(100) NOT NULL,
  "saga_name" varchar(100) NOT NULL,
  "correlation_id" varchar(100) NOT NULL,
  "version" integer DEFAULT 1 NOT NULL,
  "status" varchar(20) DEFAULT 'running' NOT NULL,
  "is_completed" boolean DEFAULT false NOT NULL,
  "state" jsonb NOT NULL,
  "created_at" timestamptz(3) DEFAULT now() NOT NULL,
  "updated_at" timestamptz(3) DEFAULT now() NOT NULL,
  CONSTRAINT "saga_instances_saga_name_id" PRIMARY KEY ("saga_name", "id"),
  CONSTRAINT "saga_instances_status_check" CHECK ("status" IN ('pending', 'running', 'completed', 'failed', 'compensating', 'compensated', 'cancelled'))
);
CREATE INDEX IF NOT EXISTS "saga_instances_saga_name_correlation_idx" ON "ns_sagas"."saga_instances" ("saga_name", "correlation_id");
CREATE INDEX IF NOT EXISTS "saga_instances_saga_name_completed_idx" ON "ns_sagas"."saga_instances" ("saga_name", "is_completed");
CREATE INDEX IF NOT EXISTS "saga_instances_saga_name_status_idx" ON "ns_sagas"."saga_instances" ("saga_name", "status");
CREATE INDEX IF NOT EXISTS "saga_instances_updated_at_idx" ON "ns_sagas"."saga_instances" ("updated_at");
CREATE TABLE IF NOT EXISTS "ns_sagas"."saga_definitions" (
  "name" varchar(100) PRIMARY KEY NOT NULL,
  "display_name" varchar(255) NOT NULL,
  "description" text,
  "group_name" varchar(100),
  "source" varchar(20) DEFAULT 'code' NOT NULL,
  "plugin_id" varchar(100),
  "handled_types" jsonb,
  "initial_state" jsonb,
  "enabled" boolean DEFAULT true NOT NULL,
  "tags" text[] DEFAULT '{}'::text[] NOT NULL,
  "metadata" jsonb,
  "created_at" timestamptz(3) DEFAULT now() NOT NULL,
  "updated_at" timestamptz(3) DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "saga_definitions_source_idx" ON "ns_sagas"."saga_definitions" ("source");
CREATE INDEX IF NOT EXISTS "saga_definitions_group_name_idx" ON "ns_sagas"."saga_definitions" ("group_name");
CREATE INDEX IF NOT EXISTS "saga_definitions_enabled_idx" ON "ns_sagas"."saga_definitions" ("enabled");
CREATE INDEX IF NOT EXISTS "saga_definitions_tags_gin_idx" ON "ns_sagas"."saga_definitions" USING gin ("tags");
CREATE TABLE IF NOT EXISTS "ns_sagas"."saga_execution_history" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "saga_name" varchar(100) NOT NULL,
  "saga_id" varchar(100) NOT NULL,
  "correlation_id" varchar(100) NOT NULL,
  "message_type" varchar(100) NOT NULL,
  "message_id" varchar(100),
  "previous_state" jsonb,
  "new_state" jsonb NOT NULL,
  "outcome" varchar(20) NOT NULL,
  "error" text,
  "duration" integer,
  "transition_at" timestamptz(3) DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "saga_execution_history_saga_idx" ON "ns_sagas"."saga_execution_history" ("saga_name", "saga_id");
CREATE INDEX IF NOT EXISTS "saga_execution_history_corr_idx" ON "ns_sagas"."saga_execution_history" ("saga_name", "correlation_id");
CREATE INDEX IF NOT EXISTS "saga_execution_history_transition_at_idx" ON "ns_sagas"."saga_execution_history" ("transition_at");
CREATE INDEX IF NOT EXISTS "saga_execution_history_outcome_idx" ON "ns_sagas"."saga_execution_history" ("outcome");
CREATE TABLE IF NOT EXISTS "ns_sagas"."netscript_command_outbox" (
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
  "available_at" timestamptz(3) NOT NULL,
  "attempt_count" integer DEFAULT 0 NOT NULL,
  "claim_token" text,
  "claim_until" timestamptz(3),
  "published_at" timestamptz(3),
  "terminal_at" timestamptz(3),
  "last_failure" text,
  "acceptance_identity" varchar(256),
  "accepted_at" timestamptz(3),
  CONSTRAINT "netscript_command_outbox_attempt_count_check" CHECK ("attempt_count" >= 0),
  CONSTRAINT "command_outbox_acceptance" CHECK (("acceptance_identity" IS NULL) = ("accepted_at" IS NULL)),
  CONSTRAINT "command_outbox_lease" CHECK (("claim_token" IS NULL) = ("claim_until" IS NULL))
);
CREATE INDEX IF NOT EXISTS "command_outbox_due" ON "ns_sagas"."netscript_command_outbox" ("available_at", "id") WHERE ("published_at" IS NULL AND "terminal_at" IS NULL);
`;

// Existing rows satisfy every new check: the columns start empty or at zero. The checks are
// added without a scan here and proven by the next migration, which does not block writers.
const NS_SAGAS_OUTBOX_RECOVERY_SQL = `
SET LOCAL lock_timeout = '5s';
ALTER TABLE "ns_sagas"."netscript_command_outbox"
  ADD COLUMN IF NOT EXISTS "failure_count" integer DEFAULT 0 NOT NULL;
ALTER TABLE "ns_sagas"."netscript_command_outbox"
  ADD COLUMN IF NOT EXISTS "recovery_count" integer DEFAULT 0 NOT NULL;
ALTER TABLE "ns_sagas"."netscript_command_outbox"
  ADD COLUMN IF NOT EXISTS "parked_at" timestamptz(3);
ALTER TABLE "ns_sagas"."netscript_command_outbox"
  ADD COLUMN IF NOT EXISTS "terminal_policy" text;
ALTER TABLE "ns_sagas"."netscript_command_outbox"
  ADD COLUMN IF NOT EXISTS "notification_at" timestamptz(3);
ALTER TABLE "ns_sagas"."netscript_command_outbox"
  ADD COLUMN IF NOT EXISTS "notification_attempts" integer DEFAULT 0 NOT NULL;
DO $$
DECLARE
  outbox regclass := '"ns_sagas"."netscript_command_outbox"'::regclass;
BEGIN
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = outbox
    AND conname = 'netscript_command_outbox_failure_count_check') THEN
    ALTER TABLE "ns_sagas"."netscript_command_outbox"
      ADD CONSTRAINT "netscript_command_outbox_failure_count_check"
      CHECK ("failure_count" >= 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = outbox
    AND conname = 'netscript_command_outbox_recovery_count_check') THEN
    ALTER TABLE "ns_sagas"."netscript_command_outbox"
      ADD CONSTRAINT "netscript_command_outbox_recovery_count_check"
      CHECK ("recovery_count" >= 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = outbox
    AND conname = 'netscript_command_outbox_notification_attempts_check') THEN
    ALTER TABLE "ns_sagas"."netscript_command_outbox"
      ADD CONSTRAINT "netscript_command_outbox_notification_attempts_check"
      CHECK ("notification_attempts" >= 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = outbox
    AND conname = 'command_outbox_recovery_v1') THEN
    ALTER TABLE "ns_sagas"."netscript_command_outbox"
      ADD CONSTRAINT "command_outbox_recovery_v1" CHECK (
        ("parked_at" IS NULL OR ("claim_token" IS NULL AND "published_at" IS NULL AND "terminal_at" IS NULL))
        AND ("terminal_policy" IS NULL) = ("notification_at" IS NULL)
        AND ("terminal_policy" IS NULL OR ("terminal_at" IS NOT NULL AND "published_at" IS NULL
          AND "last_failure" IS NOT NULL AND octet_length("terminal_policy") BETWEEN 1 AND 128))
      ) NOT VALID;
  END IF;
END $$;
`;

const NS_SAGAS_OUTBOX_RECOVERY_VALIDATE_SQL = `
ALTER TABLE "ns_sagas"."netscript_command_outbox"
  VALIDATE CONSTRAINT "netscript_command_outbox_failure_count_check",
  VALIDATE CONSTRAINT "netscript_command_outbox_recovery_count_check",
  VALIDATE CONSTRAINT "netscript_command_outbox_notification_attempts_check",
  VALIDATE CONSTRAINT "command_outbox_recovery_v1";
`;

const NS_SAGAS_OUTBOX_RECOVERY_INDEXES_SQL = `
SET LOCAL lock_timeout = '5s';
CREATE INDEX IF NOT EXISTS "command_outbox_delivery_due" ON "ns_sagas"."netscript_command_outbox"
  (greatest("available_at", "claim_until"), "id")
  WHERE "published_at" IS NULL AND "terminal_at" IS NULL AND "parked_at" IS NULL;
CREATE INDEX IF NOT EXISTS "command_outbox_notification_due" ON "ns_sagas"."netscript_command_outbox"
  ("terminal_policy", greatest("notification_at", "claim_until"), "id")
  WHERE "terminal_policy" IS NOT NULL;
`;

/** Authoritative W2 `emitSpace` specification for `ns_sagas` on PostgreSQL 18. */
export const nsSagasSpaceEmission: SpaceEmission = Object.freeze<SpaceEmission>({
  id: 'ns_sagas',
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
      id: { kind: 'string', min: 1, max: 256 },
      executionId: { kind: 'string', min: 1, max: 256 },
      commandName: { kind: 'string', min: 1, max: 256 },
      commandVersion: { kind: 'integer' },
      destination: { kind: 'string', min: 1, max: 256 },
      topic: { kind: 'string', min: 1, max: 256 },
      payloadJson: { kind: 'string', min: 1, max: 1_048_576 },
      dedupeKey: { kind: 'string', min: 1, max: 256 },
      correlationId: { kind: 'string', min: 1, max: 256 },
      availableAt: { kind: 'timestamp' },
      attemptCount: { kind: 'integer' },
    },
  },
  migrations: [
    { id: '0001_init', sql: NS_SAGAS_INIT_SQL },
    { id: '0002_outbox_recovery', sql: NS_SAGAS_OUTBOX_RECOVERY_SQL },
    { id: '0003_outbox_recovery_validate', sql: NS_SAGAS_OUTBOX_RECOVERY_VALIDATE_SQL },
    { id: '0004_outbox_recovery_indexes', sql: NS_SAGAS_OUTBOX_RECOVERY_INDEXES_SQL },
  ],
});
