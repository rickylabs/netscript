/**
 * Authoritative build-time emission specification for the PostgreSQL 18 `ns_triggers` space.
 *
 * @module
 */

import type { SpaceEmission } from '@netscript/database-drizzle/control-plane';

const NS_TRIGGERS_INIT_SQL = `
CREATE SCHEMA IF NOT EXISTS "ns_triggers";
CREATE TABLE IF NOT EXISTS "ns_triggers"."trigger_events" (
  "id" varchar(191) PRIMARY KEY NOT NULL,
  "trigger_id" varchar(100) NOT NULL,
  "trigger_type" varchar(50) NOT NULL,
  "status" varchar(20) NOT NULL,
  "attempt" integer DEFAULT 1 NOT NULL,
  "payload" jsonb,
  "content_hash" varchar(64),
  "idempotency_key" varchar(256),
  "request_headers" jsonb,
  "traceparent" text,
  "tracestate" text,
  "metadata" jsonb,
  "action_results" jsonb,
  "error" text,
  "detected_at" timestamptz(3) DEFAULT now() NOT NULL,
  "created_at" timestamptz(3) DEFAULT now() NOT NULL,
  "updated_at" timestamptz(3) DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "trigger_events_trigger_id_idx" ON "ns_triggers"."trigger_events" ("trigger_id");
CREATE INDEX IF NOT EXISTS "trigger_events_status_idx" ON "ns_triggers"."trigger_events" ("status");
CREATE INDEX IF NOT EXISTS "trigger_events_trigger_type_idx" ON "ns_triggers"."trigger_events" ("trigger_type");
CREATE INDEX IF NOT EXISTS "trigger_events_created_at_idx" ON "ns_triggers"."trigger_events" ("created_at");
CREATE INDEX IF NOT EXISTS "trigger_events_trigger_status_idx" ON "ns_triggers"."trigger_events" ("trigger_id", "status");
CREATE TABLE IF NOT EXISTS "ns_triggers"."trigger_definitions" (
  "id" varchar(100) PRIMARY KEY NOT NULL,
  "name" varchar(255) NOT NULL,
  "description" text,
  "type" varchar(50) NOT NULL,
  "enabled" boolean DEFAULT true NOT NULL,
  "topic" varchar(100) DEFAULT 'default' NOT NULL,
  "tags" text[] DEFAULT '{}'::text[] NOT NULL,
  "source" varchar(20) DEFAULT 'code' NOT NULL,
  "config" jsonb,
  "metadata" jsonb,
  "created_at" timestamptz(3) DEFAULT now() NOT NULL,
  "updated_at" timestamptz(3) DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "trigger_definitions_type_idx" ON "ns_triggers"."trigger_definitions" ("type");
CREATE INDEX IF NOT EXISTS "trigger_definitions_enabled_idx" ON "ns_triggers"."trigger_definitions" ("enabled");
CREATE INDEX IF NOT EXISTS "trigger_definitions_topic_idx" ON "ns_triggers"."trigger_definitions" ("topic");
CREATE INDEX IF NOT EXISTS "trigger_definitions_source_idx" ON "ns_triggers"."trigger_definitions" ("source");
CREATE INDEX IF NOT EXISTS "trigger_definitions_tags_gin_idx" ON "ns_triggers"."trigger_definitions" USING gin ("tags");
CREATE TABLE IF NOT EXISTS "ns_triggers"."trigger_idempotency" (
  "key" text PRIMARY KEY NOT NULL,
  "state" varchar(20) NOT NULL,
  "expires_at" timestamptz(3) NOT NULL,
  "created_at" timestamptz(3) DEFAULT now() NOT NULL,
  "updated_at" timestamptz(3) DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "trigger_idempotency_state_idx" ON "ns_triggers"."trigger_idempotency" ("state");
CREATE INDEX IF NOT EXISTS "trigger_idempotency_expires_at_idx" ON "ns_triggers"."trigger_idempotency" ("expires_at");
CREATE TABLE IF NOT EXISTS "ns_triggers"."trigger_dlq" (
  "id" varchar(191) PRIMARY KEY NOT NULL,
  "trigger_id" varchar(100) NOT NULL,
  "event" jsonb NOT NULL,
  "reason" text NOT NULL,
  "failed_at" timestamptz(3) NOT NULL,
  "attempts" integer NOT NULL,
  "replayed_at" timestamptz(3)
);
CREATE INDEX IF NOT EXISTS "trigger_dlq_trigger_id_idx" ON "ns_triggers"."trigger_dlq" ("trigger_id");
CREATE INDEX IF NOT EXISTS "trigger_dlq_failed_at_idx" ON "ns_triggers"."trigger_dlq" ("failed_at");
`;

const NS_TRIGGERS_OWNER_TOKEN_SQL = `
ALTER TABLE "ns_triggers"."trigger_idempotency"
  ADD COLUMN IF NOT EXISTS "owner_token" varchar(64);
`;

/** Authoritative W2 `emitSpace` specification for `ns_triggers` on PostgreSQL 18. */
export const nsTriggersSpaceEmission: SpaceEmission = Object.freeze<SpaceEmission>({
  id: 'ns_triggers',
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
  migrations: [
    { id: '0001_init', sql: NS_TRIGGERS_INIT_SQL },
    { id: '0002_idempotency_owner_token', sql: NS_TRIGGERS_OWNER_TOKEN_SQL },
  ],
});
