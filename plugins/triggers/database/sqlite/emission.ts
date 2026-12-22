/**
 * Authoritative build-time emission specification for the SQLite and Turso `ns_triggers` space.
 *
 * @module
 */

import type { SpaceEmission } from '@netscript/database-drizzle/control-plane';

const NS_TRIGGERS_SQLITE_INIT_SQL = `
CREATE TABLE IF NOT EXISTS "ns_triggers__trigger_events" (
  "id" text PRIMARY KEY NOT NULL,
  "trigger_id" text NOT NULL,
  "trigger_type" text NOT NULL,
  "status" text NOT NULL,
  "attempt" integer NOT NULL DEFAULT 1,
  "payload" text,
  "content_hash" text,
  "idempotency_key" text,
  "request_headers" text,
  "traceparent" text,
  "tracestate" text,
  "metadata" text,
  "action_results" text,
  "error" text,
  "detected_at" integer NOT NULL,
  "created_at" integer NOT NULL,
  "updated_at" integer NOT NULL
);
CREATE INDEX IF NOT EXISTS "ns_triggers__events_trigger_id_idx" ON "ns_triggers__trigger_events" ("trigger_id");
CREATE INDEX IF NOT EXISTS "ns_triggers__events_status_idx" ON "ns_triggers__trigger_events" ("status");
CREATE INDEX IF NOT EXISTS "ns_triggers__events_trigger_type_idx" ON "ns_triggers__trigger_events" ("trigger_type");
CREATE INDEX IF NOT EXISTS "ns_triggers__events_created_at_idx" ON "ns_triggers__trigger_events" ("created_at");
CREATE INDEX IF NOT EXISTS "ns_triggers__events_trigger_status_idx" ON "ns_triggers__trigger_events" ("trigger_id", "status");
CREATE TABLE IF NOT EXISTS "ns_triggers__trigger_definitions" (
  "id" text PRIMARY KEY NOT NULL,
  "name" text NOT NULL,
  "description" text,
  "type" text NOT NULL,
  "enabled" integer NOT NULL DEFAULT 1,
  "topic" text NOT NULL DEFAULT 'default',
  "tags" text NOT NULL DEFAULT '[]',
  "source" text NOT NULL DEFAULT 'code',
  "config" text,
  "metadata" text,
  "created_at" integer NOT NULL,
  "updated_at" integer NOT NULL
);
CREATE INDEX IF NOT EXISTS "ns_triggers__defs_type_idx" ON "ns_triggers__trigger_definitions" ("type");
CREATE INDEX IF NOT EXISTS "ns_triggers__defs_enabled_idx" ON "ns_triggers__trigger_definitions" ("enabled");
CREATE INDEX IF NOT EXISTS "ns_triggers__defs_topic_idx" ON "ns_triggers__trigger_definitions" ("topic");
CREATE INDEX IF NOT EXISTS "ns_triggers__defs_source_idx" ON "ns_triggers__trigger_definitions" ("source");
CREATE TABLE IF NOT EXISTS "ns_triggers__trigger_idempotency" (
  "key" text PRIMARY KEY NOT NULL,
  "state" text NOT NULL,
  "owner_token" text,
  "expires_at" integer NOT NULL,
  "created_at" integer NOT NULL,
  "updated_at" integer NOT NULL
);
CREATE INDEX IF NOT EXISTS "ns_triggers__idemp_state_idx" ON "ns_triggers__trigger_idempotency" ("state");
CREATE INDEX IF NOT EXISTS "ns_triggers__idemp_expires_at_idx" ON "ns_triggers__trigger_idempotency" ("expires_at");
CREATE TABLE IF NOT EXISTS "ns_triggers__trigger_dlq" (
  "id" text PRIMARY KEY NOT NULL,
  "trigger_id" text NOT NULL,
  "event" text NOT NULL,
  "reason" text NOT NULL,
  "failed_at" integer NOT NULL,
  "attempts" integer NOT NULL,
  "replayed_at" integer
);
CREATE INDEX IF NOT EXISTS "ns_triggers__dlq_trigger_id_idx" ON "ns_triggers__trigger_dlq" ("trigger_id");
CREATE INDEX IF NOT EXISTS "ns_triggers__dlq_failed_at_idx" ON "ns_triggers__trigger_dlq" ("failed_at");
`;

/** Authoritative `emitSpace` specification for `ns_triggers` on SQLite and Turso. */
export const nsTriggersSqliteSpaceEmission: SpaceEmission = Object.freeze<SpaceEmission>({
  id: 'ns_triggers',
  dialect: 'sqlite',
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
  migrations: [{ id: '0001_init', sql: NS_TRIGGERS_SQLITE_INIT_SQL }],
});
