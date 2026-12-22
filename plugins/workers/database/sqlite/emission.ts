/**
 * Authoritative build-time emission specification for the SQLite and Turso `ns_workers` space.
 *
 * @module
 */

import type { SpaceEmission } from '@netscript/database-drizzle/control-plane';

const NS_WORKERS_SQLITE_INIT_SQL = `
CREATE TABLE IF NOT EXISTS "ns_workers__job_definitions" (
  "id" text PRIMARY KEY NOT NULL,
  "name" text NOT NULL,
  "description" text,
  "topic" text NOT NULL DEFAULT 'default',
  "source" text NOT NULL DEFAULT 'database',
  "plugin_id" text,
  "execution_type" text NOT NULL DEFAULT 'deno',
  "entrypoint" text,
  "source_url" text,
  "import_map_url" text,
  "allowed_import_hosts" text,
  "task_id" text,
  "task_type" text,
  "wrapper_type" text,
  "wrapper_config" text,
  "schedule" text,
  "timezone" text NOT NULL DEFAULT 'UTC',
  "timeout" integer NOT NULL DEFAULT 300000,
  "max_retries" integer NOT NULL DEFAULT 3,
  "retry_delay" integer NOT NULL DEFAULT 1000,
  "priority" integer NOT NULL DEFAULT 50,
  "max_concurrency" integer NOT NULL DEFAULT 1,
  "persist" integer NOT NULL DEFAULT 1,
  "enabled" integer NOT NULL DEFAULT 1,
  "permissions" text,
  "tags" text NOT NULL DEFAULT '[]',
  "metadata" text,
  "retention" text,
  "signature" text,
  "created_at" integer NOT NULL,
  "updated_at" integer NOT NULL
);
CREATE INDEX IF NOT EXISTS "ns_workers__job_defs_topic_idx" ON "ns_workers__job_definitions" ("topic");
CREATE INDEX IF NOT EXISTS "ns_workers__job_defs_source_idx" ON "ns_workers__job_definitions" ("source");
CREATE INDEX IF NOT EXISTS "ns_workers__job_defs_plugin_id_idx" ON "ns_workers__job_definitions" ("plugin_id");
CREATE INDEX IF NOT EXISTS "ns_workers__job_defs_enabled_idx" ON "ns_workers__job_definitions" ("enabled");
CREATE INDEX IF NOT EXISTS "ns_workers__job_defs_schedule_idx" ON "ns_workers__job_definitions" ("schedule");
CREATE TABLE IF NOT EXISTS "ns_workers__task_definitions" (
  "id" text PRIMARY KEY NOT NULL,
  "name" text NOT NULL,
  "description" text,
  "type" text NOT NULL,
  "source" text NOT NULL DEFAULT 'local',
  "entrypoint" text NOT NULL,
  "source_url" text,
  "import_map_url" text,
  "args" text,
  "cwd" text,
  "env" text,
  "timeout" integer NOT NULL DEFAULT 300000,
  "permissions" text,
  "plugin_id" text,
  "inline_script" text,
  "runtime_config" text,
  "tags" text NOT NULL DEFAULT '[]',
  "metadata" text,
  "job_id" text REFERENCES "ns_workers__job_definitions"("id") ON DELETE SET NULL,
  "created_at" integer NOT NULL,
  "updated_at" integer NOT NULL
);
CREATE INDEX IF NOT EXISTS "ns_workers__task_defs_type_idx" ON "ns_workers__task_definitions" ("type");
CREATE INDEX IF NOT EXISTS "ns_workers__task_defs_source_idx" ON "ns_workers__task_definitions" ("source");
CREATE INDEX IF NOT EXISTS "ns_workers__task_defs_plugin_id_idx" ON "ns_workers__task_definitions" ("plugin_id");
CREATE TABLE IF NOT EXISTS "ns_workers__wrapper_types" (
  "type" text PRIMARY KEY NOT NULL,
  "name" text NOT NULL,
  "description" text,
  "entrypoint" text,
  "plugin_id" text,
  "built_in" integer NOT NULL DEFAULT 0,
  "created_at" integer NOT NULL,
  "updated_at" integer NOT NULL
);
CREATE INDEX IF NOT EXISTS "ns_workers__wrapper_types_plugin_id_idx" ON "ns_workers__wrapper_types" ("plugin_id");
CREATE TABLE IF NOT EXISTS "ns_workers__job_execution_history" (
  "id" text PRIMARY KEY NOT NULL,
  "job_id" text NOT NULL,
  "topic" text NOT NULL DEFAULT 'default',
  "concept" text NOT NULL DEFAULT 'job',
  "status" text NOT NULL,
  "triggered_by" text NOT NULL,
  "triggered_at" integer NOT NULL,
  "started_at" integer,
  "completed_at" integer,
  "exit_code" integer,
  "duration" integer,
  "error" text,
  "result" text,
  "record" text NOT NULL
);
CREATE INDEX IF NOT EXISTS "ns_workers__job_exec_hist_job_id_idx" ON "ns_workers__job_execution_history" ("job_id");
CREATE INDEX IF NOT EXISTS "ns_workers__job_exec_hist_status_idx" ON "ns_workers__job_execution_history" ("status");
CREATE INDEX IF NOT EXISTS "ns_workers__job_exec_hist_trig_at_idx" ON "ns_workers__job_execution_history" ("triggered_at");
CREATE TABLE IF NOT EXISTS "ns_workers__worker_idempotency" (
  "key" text PRIMARY KEY NOT NULL,
  "state" text NOT NULL,
  "owner_token" text,
  "concept" text NOT NULL,
  "target_id" text NOT NULL,
  "execution_id" text,
  "message_id" text,
  "applied_metadata" text,
  "quarantine_record" text,
  "pending_completion" integer NOT NULL DEFAULT 0,
  "settled_message_id" text,
  "expires_at" integer,
  "created_at" integer NOT NULL,
  "updated_at" integer NOT NULL
);
CREATE INDEX IF NOT EXISTS "ns_workers__idemp_state_idx" ON "ns_workers__worker_idempotency" ("state");
CREATE INDEX IF NOT EXISTS "ns_workers__idemp_expires_at_idx" ON "ns_workers__worker_idempotency" ("expires_at");
CREATE INDEX IF NOT EXISTS "ns_workers__idemp_settled_msg_idx" ON "ns_workers__worker_idempotency" ("settled_message_id");
`;

/** Authoritative `emitSpace` specification for `ns_workers` on SQLite and Turso. */
export const nsWorkersSqliteSpaceEmission: SpaceEmission = Object.freeze<SpaceEmission>({
  id: 'ns_workers',
  dialect: 'sqlite',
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
  migrations: [{ id: '0001_init', sql: NS_WORKERS_SQLITE_INIT_SQL }],
});
