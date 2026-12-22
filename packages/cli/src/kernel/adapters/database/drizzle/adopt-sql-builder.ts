/**
 * @module kernel/adapters/database/drizzle/adopt-sql-builder
 *
 * Pure DDL statement generator for 0.0.x Prisma -> Drizzle column-exact
 * reconciliation across `ns_auth`, `ns_sagas`, `ns_workers`, and `ns_triggers`.
 */

import { splitPostgresSql } from '@netscript/database-drizzle/migrations';
import type { PluginAdoptSpaceSpec } from './plugin-adopt-catalog.ts';

/** Minimal per-space table placement input required by `buildSpaceReconciliationStatements`. */
export interface AdoptSpacePlacement {
  readonly tablesInPublic: readonly string[];
  readonly tablesInTargetSchema: readonly string[];
}

const TIMESTAMP_COLUMNS_TO_CONVERT: Readonly<
  Record<string, readonly string[]>
> = {
  auth_users: ['created_at', 'updated_at'],
  auth_sessions: ['expires_at', 'created_at', 'updated_at'],
  auth_accounts: [
    'access_token_expires_at',
    'refresh_token_expires_at',
    'created_at',
    'updated_at',
  ],
  auth_verifications: ['expires_at', 'created_at', 'updated_at'],
  saga_runtime_state: ['created_at', 'updated_at'],
  saga_runtime_transition: ['created_at'],
  saga_runtime_correlation: ['created_at', 'updated_at'],
  saga_runtime_command_applied_key: ['created_at'],
  saga_instances: ['created_at', 'updated_at'],
  saga_definitions: ['created_at', 'updated_at'],
  saga_execution_history: ['transition_at'],
  netscript_command_outbox: [
    'available_at',
    'claim_until',
    'published_at',
    'terminal_at',
    'accepted_at',
  ],
  job_definitions: ['created_at', 'updated_at'],
  task_definitions: ['created_at', 'updated_at'],
  wrapper_types: ['created_at', 'updated_at'],
  job_execution_history: [
    'triggered_at',
    'started_at',
    'completed_at',
    'archived_at',
  ],
  trigger_events: ['created_at', 'updated_at'],
  trigger_definitions: ['created_at', 'updated_at'],
};

const NOW_DEFAULT_COLUMNS = new Set([
  'created_at',
  'updated_at',
  'transition_at',
]);
const TAGS_TABLES = new Set([
  'job_definitions',
  'task_definitions',
  'saga_definitions',
  'trigger_definitions',
]);

function quoteIdent(id: string): string {
  return '"' + id.replaceAll('"', '""') + '"';
}

/**
 * Build exact ordered reconciliation statements for one plugin space.
 *
 * Strictly executes common `timestamp(3)` -> `timestamptz(3)` conversion FIRST so
 * downstream backfills (`trigger_events.detected_at`, `job_execution_history.record`)
 * operate on `timestamptz(3)` values cleanly without double-shifting timezones.
 */
export function buildSpaceReconciliationStatements(
  spec: PluginAdoptSpaceSpec,
  plan: AdoptSpacePlacement,
): readonly string[] {
  const ns = quoteIdent(spec.spaceId);
  const stmts: string[] = [];

  for (const table of plan.tablesInPublic) {
    stmts.push(`ALTER TABLE "public".${quoteIdent(table)} SET SCHEMA ${ns}`);
  }

  const movedOrExisting = new Set([
    ...plan.tablesInPublic,
    ...plan.tablesInTargetSchema,
  ]);
  for (const table of spec.legacyTables) {
    if (!movedOrExisting.has(table)) continue;
    const tq = `${ns}.${quoteIdent(table)}`;
    for (const col of TIMESTAMP_COLUMNS_TO_CONVERT[table] ?? []) {
      const cq = quoteIdent(col);
      stmts.push(
        `DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = '${spec.spaceId}' AND c.relname = '${table}' AND a.attname = '${col}'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE ${tq} ALTER COLUMN ${cq} TYPE timestamptz(3) USING ${cq} AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$`,
      );
      if (NOW_DEFAULT_COLUMNS.has(col)) {
        stmts.push(`ALTER TABLE ${tq} ALTER COLUMN ${cq} SET DEFAULT now()`);
      }
    }
    if (
      table === 'saga_runtime_correlation' || table === 'saga_execution_history'
    ) {
      stmts.push(
        `ALTER TABLE ${tq} ALTER COLUMN "id" SET DEFAULT gen_random_uuid()`,
      );
    }
    if (TAGS_TABLES.has(table)) {
      stmts.push(`UPDATE ${tq} SET "tags" = '{}'::text[] WHERE "tags" IS NULL`);
      stmts.push(
        `ALTER TABLE ${tq} ALTER COLUMN "tags" SET DEFAULT '{}'::text[]`,
      );
      stmts.push(`ALTER TABLE ${tq} ALTER COLUMN "tags" SET NOT NULL`);
    }
  }

  if (spec.spaceId === 'ns_workers') {
    if (movedOrExisting.has('job_definitions')) {
      stmts.push(
        `ALTER TABLE ${ns}."job_definitions" ADD COLUMN IF NOT EXISTS "topic" varchar(100) DEFAULT 'default' NOT NULL`,
        `ALTER TABLE ${ns}."job_definitions" ADD COLUMN IF NOT EXISTS "priority" integer DEFAULT 50 NOT NULL`,
        `ALTER TABLE ${ns}."job_definitions" ADD COLUMN IF NOT EXISTS "persist" boolean DEFAULT true NOT NULL`,
        `ALTER TABLE ${ns}."job_definitions" ADD COLUMN IF NOT EXISTS "retention" jsonb`,
      );
    }
    if (movedOrExisting.has('job_execution_history')) {
      stmts.push(
        `ALTER TABLE ${ns}."job_execution_history" ALTER COLUMN "id" DROP DEFAULT`,
        `ALTER TABLE ${ns}."job_execution_history" ALTER COLUMN "id" TYPE varchar(191) USING "id"::text`,
        `ALTER TABLE ${ns}."job_execution_history" ADD COLUMN IF NOT EXISTS "topic" varchar(100) DEFAULT 'default' NOT NULL`,
        `ALTER TABLE ${ns}."job_execution_history" ADD COLUMN IF NOT EXISTS "concept" varchar(16) DEFAULT 'job' NOT NULL`,
        `ALTER TABLE ${ns}."job_execution_history" ADD COLUMN IF NOT EXISTS "record" jsonb`,
        `DO $ns_jeh$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_workers' AND c.relname = 'job_execution_history' AND a.attname = 'worker_id' AND NOT a.attisdropped
  ) THEN
    UPDATE "ns_workers"."job_execution_history"
       SET "record" = jsonb_build_object(
         'id', "id"::text, 'concept', "concept", 'jobId', "job_id", 'topic', "topic",
         'status', "status", 'triggeredBy', "triggered_by",
         'triggeredAt', to_char("triggered_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
         'startedAt', CASE WHEN "started_at" IS NULL THEN NULL ELSE to_char("started_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END,
         'completedAt', CASE WHEN "completed_at" IS NULL THEN NULL ELSE to_char("completed_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END,
         'exitCode', "exit_code", 'duration', "duration", 'error', "error", 'result', "result",
         'workerId', "worker_id", 'progressPercent', NULL, 'progressMessage', NULL,
         'attempt', COALESCE("attempt", 0), 'maxAttempts', GREATEST(COALESCE("attempt", 0) + 1, 1),
         'archivedAt', CASE WHEN "archived_at" IS NULL THEN NULL ELSE to_char("archived_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END
       )
       || CASE WHEN "payload" IS NOT NULL THEN jsonb_build_object('payload', "payload") ELSE '{}'::jsonb END
       || CASE WHEN "correlation_id" IS NOT NULL THEN jsonb_build_object('correlationId', "correlation_id") ELSE '{}'::jsonb END
     WHERE "record" IS NULL;
  ELSE
    UPDATE "ns_workers"."job_execution_history"
       SET "record" = jsonb_build_object(
         'id', "id"::text, 'concept', "concept", 'jobId', "job_id", 'topic', "topic",
         'status', "status", 'triggeredBy', "triggered_by",
         'triggeredAt', to_char("triggered_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
         'startedAt', CASE WHEN "started_at" IS NULL THEN NULL ELSE to_char("started_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END,
         'completedAt', CASE WHEN "completed_at" IS NULL THEN NULL ELSE to_char("completed_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END,
         'exitCode', "exit_code", 'duration', "duration", 'error', "error", 'result', "result",
         'workerId', NULL, 'progressPercent', NULL, 'progressMessage', NULL, 'attempt', 0, 'maxAttempts', 1
       )
     WHERE "record" IS NULL;
  END IF;
END $ns_jeh$`,
        `ALTER TABLE ${ns}."job_execution_history" ALTER COLUMN "record" SET NOT NULL`,
        `ALTER TABLE ${ns}."job_execution_history" DROP COLUMN IF EXISTS "worker_id"`,
        `ALTER TABLE ${ns}."job_execution_history" DROP COLUMN IF EXISTS "attempt"`,
        `ALTER TABLE ${ns}."job_execution_history" DROP COLUMN IF EXISTS "payload"`,
        `ALTER TABLE ${ns}."job_execution_history" DROP COLUMN IF EXISTS "correlation_id"`,
        `ALTER TABLE ${ns}."job_execution_history" DROP COLUMN IF EXISTS "archived_at"`,
      );
    }
  }

  if (spec.spaceId === 'ns_triggers' && movedOrExisting.has('trigger_events')) {
    stmts.push(
      `ALTER TABLE ${ns}."trigger_events" ALTER COLUMN "id" DROP DEFAULT`,
      `ALTER TABLE ${ns}."trigger_events" ALTER COLUMN "id" TYPE varchar(191) USING "id"::text`,
      `ALTER TABLE ${ns}."trigger_events" ADD COLUMN IF NOT EXISTS "attempt" integer DEFAULT 1 NOT NULL`,
      `ALTER TABLE ${ns}."trigger_events" ADD COLUMN IF NOT EXISTS "idempotency_key" varchar(256)`,
      `ALTER TABLE ${ns}."trigger_events" ADD COLUMN IF NOT EXISTS "request_headers" jsonb`,
      `ALTER TABLE ${ns}."trigger_events" ADD COLUMN IF NOT EXISTS "traceparent" text`,
      `ALTER TABLE ${ns}."trigger_events" ADD COLUMN IF NOT EXISTS "tracestate" text`,
      `ALTER TABLE ${ns}."trigger_events" ADD COLUMN IF NOT EXISTS "metadata" jsonb`,
      `ALTER TABLE ${ns}."trigger_events" ADD COLUMN IF NOT EXISTS "detected_at" timestamptz(3)`,
      `UPDATE ${ns}."trigger_events" SET "detected_at" = COALESCE("created_at", now()) WHERE "detected_at" IS NULL`,
      `ALTER TABLE ${ns}."trigger_events" ALTER COLUMN "detected_at" SET DEFAULT now()`,
      `ALTER TABLE ${ns}."trigger_events" ALTER COLUMN "detected_at" SET NOT NULL`,
    );
  }

  if (spec.spaceId === 'ns_sagas') {
    const checkDefs: readonly [string, string, string][] = [
      [
        'saga_instances',
        'saga_instances_status_check',
        `"status" IN ('pending', 'running', 'completed', 'failed', 'compensating', 'compensated', 'cancelled')`,
      ],
      [
        'netscript_command_outbox',
        'netscript_command_outbox_attempt_count_check',
        `"attempt_count" >= 0`,
      ],
      [
        'netscript_command_outbox',
        'command_outbox_acceptance',
        `("acceptance_identity" IS NULL) = ("accepted_at" IS NULL)`,
      ],
      [
        'netscript_command_outbox',
        'command_outbox_lease',
        `("claim_token" IS NULL) = ("claim_until" IS NULL)`,
      ],
    ];
    for (const [table, conname, expr] of checkDefs) {
      if (!movedOrExisting.has(table)) continue;
      stmts.push(
        `DO $ns_chk$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conname = '${conname}') THEN
    ALTER TABLE ${ns}.${quoteIdent(table)} ADD CONSTRAINT ${
          quoteIdent(conname)
        } CHECK (${expr});
  END IF;
END $ns_chk$`,
      );
    }
  }

  for (const stmt of splitPostgresSql(spec.initSql)) {
    if (stmt.trim().toUpperCase().startsWith('CREATE SCHEMA')) continue;
    stmts.push(stmt);
  }
  return stmts;
}
