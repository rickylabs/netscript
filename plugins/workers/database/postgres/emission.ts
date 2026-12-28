/**
 * Authoritative build-time emission specification for the PostgreSQL 18 `ns_workers` space.
 *
 * @module
 */

import type { SpaceEmission } from '@netscript/database-drizzle/control-plane';

const NS_WORKERS_INIT_SQL = `
CREATE SCHEMA IF NOT EXISTS "ns_workers";
CREATE TABLE IF NOT EXISTS "ns_workers"."job_definitions" (
  "id" varchar(100) PRIMARY KEY NOT NULL,
  "name" varchar(255) NOT NULL,
  "description" text,
  "topic" varchar(100) DEFAULT 'default' NOT NULL,
  "source" varchar(20) DEFAULT 'database' NOT NULL,
  "plugin_id" varchar(100),
  "execution_type" varchar(20) DEFAULT 'deno' NOT NULL,
  "entrypoint" varchar(500),
  "source_url" varchar(1000),
  "import_map_url" varchar(1000),
  "allowed_import_hosts" jsonb,
  "task_id" varchar(100),
  "task_type" varchar(20),
  "wrapper_type" varchar(50),
  "wrapper_config" jsonb,
  "schedule" varchar(100),
  "timezone" varchar(50) DEFAULT 'UTC' NOT NULL,
  "timeout" integer DEFAULT 300000 NOT NULL,
  "max_retries" integer DEFAULT 3 NOT NULL,
  "retry_delay" integer DEFAULT 1000 NOT NULL,
  "priority" integer DEFAULT 50 NOT NULL,
  "max_concurrency" integer DEFAULT 1 NOT NULL,
  "persist" boolean DEFAULT true NOT NULL,
  "enabled" boolean DEFAULT true NOT NULL,
  "permissions" jsonb,
  "tags" text[] DEFAULT '{}'::text[] NOT NULL,
  "metadata" jsonb,
  "retention" jsonb,
  "signature" jsonb,
  "created_at" timestamptz(3) DEFAULT now() NOT NULL,
  "updated_at" timestamptz(3) DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "job_definitions_topic_idx" ON "ns_workers"."job_definitions" ("topic");
CREATE INDEX IF NOT EXISTS "job_definitions_source_idx" ON "ns_workers"."job_definitions" ("source");
CREATE INDEX IF NOT EXISTS "job_definitions_plugin_id_idx" ON "ns_workers"."job_definitions" ("plugin_id");
CREATE INDEX IF NOT EXISTS "job_definitions_enabled_idx" ON "ns_workers"."job_definitions" ("enabled");
CREATE INDEX IF NOT EXISTS "job_definitions_schedule_idx" ON "ns_workers"."job_definitions" ("schedule");
CREATE INDEX IF NOT EXISTS "job_definitions_tags_gin_idx" ON "ns_workers"."job_definitions" USING gin ("tags");
CREATE TABLE IF NOT EXISTS "ns_workers"."task_definitions" (
  "id" varchar(100) PRIMARY KEY NOT NULL,
  "name" varchar(255) NOT NULL,
  "description" text,
  "type" varchar(20) NOT NULL,
  "source" varchar(20) DEFAULT 'local' NOT NULL,
  "entrypoint" varchar(500) NOT NULL,
  "source_url" varchar(1000),
  "import_map_url" varchar(1000),
  "args" jsonb,
  "cwd" varchar(500),
  "env" jsonb,
  "timeout" integer DEFAULT 300000 NOT NULL,
  "permissions" jsonb,
  "plugin_id" varchar(100),
  "inline_script" text,
  "runtime_config" jsonb,
  "tags" text[] DEFAULT '{}'::text[] NOT NULL,
  "metadata" jsonb,
  "job_id" varchar(100) REFERENCES "ns_workers"."job_definitions"("id") ON DELETE SET NULL,
  "created_at" timestamptz(3) DEFAULT now() NOT NULL,
  "updated_at" timestamptz(3) DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "task_definitions_type_idx" ON "ns_workers"."task_definitions" ("type");
CREATE INDEX IF NOT EXISTS "task_definitions_source_idx" ON "ns_workers"."task_definitions" ("source");
CREATE INDEX IF NOT EXISTS "task_definitions_plugin_id_idx" ON "ns_workers"."task_definitions" ("plugin_id");
CREATE INDEX IF NOT EXISTS "task_definitions_tags_gin_idx" ON "ns_workers"."task_definitions" USING gin ("tags");
CREATE TABLE IF NOT EXISTS "ns_workers"."wrapper_types" (
  "type" varchar(50) PRIMARY KEY NOT NULL,
  "name" varchar(255) NOT NULL,
  "description" text,
  "entrypoint" varchar(500),
  "plugin_id" varchar(100),
  "built_in" boolean DEFAULT false NOT NULL,
  "created_at" timestamptz(3) DEFAULT now() NOT NULL,
  "updated_at" timestamptz(3) DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "wrapper_types_plugin_id_idx" ON "ns_workers"."wrapper_types" ("plugin_id");
CREATE TABLE IF NOT EXISTS "ns_workers"."job_execution_history" (
  "id" varchar(191) PRIMARY KEY NOT NULL,
  "job_id" varchar(100) NOT NULL,
  "topic" varchar(100) DEFAULT 'default' NOT NULL,
  "concept" varchar(16) DEFAULT 'job' NOT NULL,
  "status" varchar(20) NOT NULL,
  "triggered_by" varchar(20) NOT NULL,
  "triggered_at" timestamptz(3) NOT NULL,
  "started_at" timestamptz(3),
  "completed_at" timestamptz(3),
  "exit_code" integer,
  "duration" integer,
  "error" text,
  "result" jsonb,
  "record" jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS "job_execution_history_job_id_idx" ON "ns_workers"."job_execution_history" ("job_id");
CREATE INDEX IF NOT EXISTS "job_execution_history_status_idx" ON "ns_workers"."job_execution_history" ("status");
CREATE INDEX IF NOT EXISTS "job_execution_history_triggered_at_idx" ON "ns_workers"."job_execution_history" ("triggered_at");
CREATE TABLE IF NOT EXISTS "ns_workers"."worker_idempotency" (
  "key" text PRIMARY KEY NOT NULL,
  "state" varchar(20) NOT NULL,
  "owner_token" text,
  "concept" varchar(16) NOT NULL,
  "target_id" varchar(200) NOT NULL,
  "execution_id" text,
  "message_id" text,
  "applied_metadata" jsonb,
  "quarantine_record" jsonb,
  "pending_completion" boolean DEFAULT false NOT NULL,
  "settled_message_id" text,
  "expires_at" timestamptz(3),
  "created_at" timestamptz(3) DEFAULT now() NOT NULL,
  "updated_at" timestamptz(3) DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "worker_idempotency_state_idx" ON "ns_workers"."worker_idempotency" ("state");
CREATE INDEX IF NOT EXISTS "worker_idempotency_expires_at_idx" ON "ns_workers"."worker_idempotency" ("expires_at");
CREATE INDEX IF NOT EXISTS "worker_idempotency_settled_msg_idx" ON "ns_workers"."worker_idempotency" ("settled_message_id");
`;

/** Authoritative W2 `emitSpace` specification for `ns_workers` on PostgreSQL 18. */
export const nsWorkersSpaceEmission: SpaceEmission = Object.freeze<SpaceEmission>({
  id: 'ns_workers',
  dependsOn: [],
  rls: false,
  entities: {
    JobDefinition: {
      id: { kind: 'string', min: 1, max: 100 },
      name: { kind: 'string', min: 1, max: 255 },
      topic: { kind: 'string', min: 1, max: 100 },
      source: { kind: 'enum', values: ['local', 'plugin', 'database', 'remote'] },
      executionType: { kind: 'enum', values: ['deno', 'wrapper'] },
      timezone: { kind: 'string', min: 1, max: 50 },
      timeout: { kind: 'integer' },
      maxRetries: { kind: 'integer' },
      enabled: { kind: 'boolean' },
      tags: { kind: 'array', items: { kind: 'string', min: 0, max: 128 } },
    },
    TaskDefinition: {
      id: { kind: 'string', min: 1, max: 100 },
      name: { kind: 'string', min: 1, max: 255 },
      type: { kind: 'string', min: 1, max: 20 },
      source: { kind: 'string', min: 1, max: 20 },
      entrypoint: { kind: 'string', min: 1, max: 500 },
      timeout: { kind: 'integer' },
      tags: { kind: 'array', items: { kind: 'string', min: 0, max: 128 } },
    },
    JobExecutionHistory: {
      id: { kind: 'string', min: 1, max: 191 },
      jobId: { kind: 'string', min: 1, max: 100 },
      status: { kind: 'string', min: 1, max: 20 },
      triggeredBy: { kind: 'string', min: 1, max: 20 },
      triggeredAt: { kind: 'timestamp' },
      exitCode: { kind: 'integer', nullable: true },
      duration: { kind: 'integer', nullable: true },
    },
  },
  migrations: [{ id: '0001_init', sql: NS_WORKERS_INIT_SQL }],
});
