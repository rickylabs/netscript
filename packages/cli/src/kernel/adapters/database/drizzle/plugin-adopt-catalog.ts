/**
 * @module kernel/adapters/database/drizzle/plugin-adopt-catalog
 *
 * Pure-data authoritative catalog of the four first-party plugin PostgreSQL 18
 * spaces (`ns_auth`, `ns_sagas`, `ns_workers`, `ns_triggers` — 21 tables total)
 * for zero-runtime-coupling `db adopt` and live `matchesCatalog` drift verification.
 *
 * Kept in strict parity with `plugins/{auth,sagas,workers,triggers}/database/postgres/emission.ts`
 * via `packages/cli/tests/drizzle-plugin-adopt-catalog_test.ts`.
 */

/** Pre-mutation CHECK constraint probe executed in Phase 0 before DDL runs. */
export interface AdoptCheckProbe {
  readonly table: string;
  readonly constraint: string;
  /** SQL `WHERE` predicate identifying violating rows (returns count > 0 on failure). */
  readonly violationWhere: string;
}

/** Single ordered migration belonging to a first-party plugin space. */
export interface PluginAdoptMigrationSpec {
  readonly id: string;
  readonly sql: string;
}

/** Catalog entry for one first-party plugin space. */
export interface PluginAdoptSpaceSpec {
  readonly spaceId: 'ns_auth' | 'ns_sagas' | 'ns_workers' | 'ns_triggers';
  /** All tables owned by this space in Drizzle (including newly introduced Drizzle-only tables). */
  readonly tables: readonly string[];
  /** Legacy 0.0.x Prisma tables moved from `public` into `<spaceId>`. */
  readonly legacyTables: readonly string[];
  /** Drizzle-only tables created fresh via `CREATE TABLE IF NOT EXISTS`. */
  readonly w5OnlyTables: readonly string[];
  /** Allowlisted legacy-only columns present in 0.0.x Prisma before reconciliation drops them. */
  readonly legacyOnlyColumns: Readonly<Record<string, readonly string[]>>;
  /** Drizzle CHECK constraints verified against existing rows before mutation. */
  readonly checkProbes: readonly AdoptCheckProbe[];
  /** Canonical `0001_init` SQL matching `plugins/<plugin>/database/postgres/emission.ts`. */
  readonly initSql: string;
  /** Full ordered migration list matching `plugins/<plugin>/database/postgres/emission.ts`. */
  readonly migrations: readonly PluginAdoptMigrationSpec[];
}

const NS_AUTH_INIT_SQL = `
CREATE SCHEMA IF NOT EXISTS "ns_auth";
CREATE TABLE IF NOT EXISTS "ns_auth"."auth_users" (
  "id" varchar(191) PRIMARY KEY NOT NULL,
  "name" varchar(255) NOT NULL,
  "email" varchar(320) NOT NULL UNIQUE,
  "email_verified" boolean DEFAULT false NOT NULL,
  "image" text,
  "created_at" timestamptz(3) DEFAULT now() NOT NULL,
  "updated_at" timestamptz(3) DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS "ns_auth"."auth_sessions" (
  "id" varchar(191) PRIMARY KEY NOT NULL,
  "expires_at" timestamptz(3) NOT NULL,
  "token" varchar(191) NOT NULL UNIQUE,
  "created_at" timestamptz(3) DEFAULT now() NOT NULL,
  "updated_at" timestamptz(3) DEFAULT now() NOT NULL,
  "ip_address" varchar(255),
  "user_agent" text,
  "user_id" varchar(191) NOT NULL REFERENCES "ns_auth"."auth_users"("id") ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS "auth_sessions_user_id_idx" ON "ns_auth"."auth_sessions" ("user_id");
CREATE TABLE IF NOT EXISTS "ns_auth"."auth_accounts" (
  "id" varchar(191) PRIMARY KEY NOT NULL,
  "account_id" varchar(191) NOT NULL,
  "provider_id" varchar(191) NOT NULL,
  "user_id" varchar(191) NOT NULL REFERENCES "ns_auth"."auth_users"("id") ON DELETE CASCADE,
  "access_token" text,
  "refresh_token" text,
  "id_token" text,
  "access_token_expires_at" timestamptz(3),
  "refresh_token_expires_at" timestamptz(3),
  "scope" text,
  "password" text,
  "created_at" timestamptz(3) DEFAULT now() NOT NULL,
  "updated_at" timestamptz(3) DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "auth_accounts_provider_account" ON "ns_auth"."auth_accounts" ("provider_id", "account_id");
CREATE INDEX IF NOT EXISTS "auth_accounts_user_id_idx" ON "ns_auth"."auth_accounts" ("user_id");
CREATE TABLE IF NOT EXISTS "ns_auth"."auth_verifications" (
  "id" varchar(191) PRIMARY KEY NOT NULL,
  "identifier" varchar(255) NOT NULL,
  "value" text NOT NULL,
  "expires_at" timestamptz(3) NOT NULL,
  "created_at" timestamptz(3) DEFAULT now() NOT NULL,
  "updated_at" timestamptz(3) DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "auth_verifications_identifier_idx" ON "ns_auth"."auth_verifications" ("identifier");
`;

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

const NS_SAGAS_OUTBOX_RECOVERY_SQL = `
SET LOCAL lock_timeout = '5s';
LOCK TABLE "ns_sagas"."netscript_command_outbox" IN ACCESS EXCLUSIVE MODE;
DO $$
DECLARE
  outbox regclass := '"ns_sagas"."netscript_command_outbox"'::regclass;
  expected regclass;
  problem text;
BEGIN
  CREATE TABLE "ns_sagas"."netscript_command_outbox_expected" (
    "id" text,
    "available_at" timestamptz(3),
    "claim_token" text,
    "claim_until" timestamptz(3),
    "published_at" timestamptz(3),
    "terminal_at" timestamptz(3),
    "last_failure" text,
    "failure_count" integer DEFAULT 0 NOT NULL,
    "recovery_count" integer DEFAULT 0 NOT NULL,
    "parked_at" timestamptz(3),
    "terminal_policy" text,
    "notification_at" timestamptz(3),
    "notification_attempts" integer DEFAULT 0 NOT NULL,
    CONSTRAINT "netscript_command_outbox_failure_count_check" CHECK ("failure_count" >= 0),
    CONSTRAINT "netscript_command_outbox_recovery_count_check" CHECK ("recovery_count" >= 0),
    CONSTRAINT "netscript_command_outbox_notification_attempts_check"
      CHECK ("notification_attempts" >= 0),
    CONSTRAINT "command_outbox_recovery_v1" CHECK (
      ("parked_at" IS NULL OR ("claim_token" IS NULL AND "published_at" IS NULL AND "terminal_at" IS NULL))
      AND ("terminal_policy" IS NULL) = ("notification_at" IS NULL)
      AND ("terminal_policy" IS NULL OR ("terminal_at" IS NOT NULL AND "published_at" IS NULL
        AND "last_failure" IS NOT NULL AND octet_length("terminal_policy") BETWEEN 1 AND 128))
    )
  );
  CREATE INDEX "command_outbox_delivery_due_expected"
    ON "ns_sagas"."netscript_command_outbox_expected"
    (greatest("available_at", "claim_until"), "id")
    WHERE "published_at" IS NULL AND "terminal_at" IS NULL AND "parked_at" IS NULL;
  CREATE INDEX "command_outbox_notification_due_expected"
    ON "ns_sagas"."netscript_command_outbox_expected"
    ("terminal_policy", greatest("notification_at", "claim_until"), "id")
    WHERE "terminal_policy" IS NOT NULL;
  expected := '"ns_sagas"."netscript_command_outbox_expected"'::regclass;

  WITH added AS (
    SELECT unnest(ARRAY['failure_count', 'recovery_count', 'parked_at', 'terminal_policy',
      'notification_at', 'notification_attempts']) AS name
  ), columns AS (
    SELECT attrelid AS owner, attnum, attname::text AS name,
      format_type(atttypid, atttypmod)
        || CASE WHEN attcollation <> typcollation THEN ' COLLATE ' || attcollation::regcollation ELSE '' END
        || CASE WHEN attgenerated <> '' OR attidentity <> '' THEN ' GENERATED' ELSE '' END
        || coalesce(' DEFAULT ' || nullif(
          regexp_replace(pg_get_expr(adbin, adrelid), '^NULL::.*$', ''), ''), '')
        || CASE WHEN attnotnull THEN ' NOT NULL' ELSE '' END AS definition
    FROM pg_attribute
    JOIN added ON added.name = attname
    JOIN pg_type ON pg_type.oid = atttypid
    LEFT JOIN pg_attrdef ON adrelid = attrelid AND adnum = attnum
    WHERE attrelid IN (outbox, expected) AND NOT attisdropped
  ), constraints AS (
    SELECT conrelid AS owner, conname::text AS name, conkey, contype, convalidated,
      replace(pg_get_constraintdef(oid), ' NOT VALID', '') AS definition
    FROM pg_constraint WHERE conrelid IN (outbox, expected)
  ), indexes AS (
    SELECT indrelid AS owner, relname::text AS name, indexrelid, indisunique,
      CASE WHEN indisvalid AND indisready THEN '' ELSE 'invalid ' END || regexp_replace(
        replace(pg_get_indexdef(indexrelid), '_expected', ''), ' WITH \\([^)]*\\)', ''
      ) AS definition
    FROM pg_index JOIN pg_class ON pg_class.oid = indexrelid
    WHERE relnamespace = 'ns_sagas'::regnamespace
  )
  SELECT string_agg(line, E'\\n' ORDER BY line) INTO problem FROM (
    SELECT format('column "%s": expected %s, found %s', name, want.definition, found.definition)
    FROM columns want JOIN columns found USING (name)
    WHERE want.owner = expected AND found.owner = outbox AND want.definition <> found.definition
    UNION ALL
    SELECT format('column "%s": expected no value that breaks NOT NULL, found %s without validation',
      columns.name, constraints.name)
    FROM constraints JOIN columns ON columns.owner = outbox AND columns.attnum = ANY (conkey)
    WHERE constraints.owner = outbox AND contype = 'n' AND NOT convalidated
    UNION ALL
    SELECT format('constraint "%s": expected %s, found %s', name, want.definition, found.definition)
    FROM constraints want JOIN constraints found USING (name)
    WHERE want.owner = expected AND want.contype = 'c' AND found.owner = outbox
      AND want.definition <> found.definition
    UNION ALL
    SELECT format('column "%s": expected no other constraint, found "%s" %s',
      columns.name, found.name, found.definition)
    FROM constraints found JOIN columns ON columns.owner = outbox AND columns.attnum = ANY (conkey)
    WHERE found.owner = outbox AND found.contype <> 'n' AND NOT EXISTS (
      SELECT FROM constraints want WHERE want.owner = expected AND want.contype = 'c'
        AND (want.name = found.name OR want.definition = found.definition))
    UNION ALL
    SELECT format('index "%s": expected %s, found %s', found.name, want.definition, found.definition)
    FROM indexes want JOIN indexes found ON want.name = found.name || '_expected'
    WHERE want.owner = expected AND want.definition <> found.definition
    UNION ALL
    SELECT format('column "%s": expected no unique index, found "%s" %s',
      columns.name, found.name, found.definition)
    FROM indexes found
    JOIN pg_depend ON classid = 'pg_class'::regclass AND objid = found.indexrelid
      AND refclassid = 'pg_class'::regclass AND refobjid = outbox
    JOIN columns ON columns.owner = outbox AND columns.attnum = refobjsubid
    WHERE found.owner = outbox AND found.indisunique
  ) AS problems(line);
  IF problem IS NOT NULL THEN
    RAISE EXCEPTION USING
      MESSAGE = 'The table "ns_sagas"."netscript_command_outbox" already has objects of the relay recovery that differ from the expected ones:' || E'\\n' || problem,
      HINT = 'Change these objects to the expected definition or drop them, then run the migrations again. This migration has changed nothing.';
  END IF;
  DROP TABLE "ns_sagas"."netscript_command_outbox_expected";
END $$;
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

/** Authoritative pure-data catalog for the four first-party plugin spaces (21 tables). */
export const PLUGIN_ADOPT_CATALOG: readonly PluginAdoptSpaceSpec[] = Object
  .freeze([
    Object.freeze({
      spaceId: 'ns_auth',
      tables: [
        'auth_users',
        'auth_sessions',
        'auth_accounts',
        'auth_verifications',
      ],
      legacyTables: [
        'auth_users',
        'auth_sessions',
        'auth_accounts',
        'auth_verifications',
      ],
      w5OnlyTables: [],
      legacyOnlyColumns: {},
      checkProbes: [],
      initSql: NS_AUTH_INIT_SQL,
      migrations: Object.freeze([{ id: '0001_init', sql: NS_AUTH_INIT_SQL }]),
    }),
    Object.freeze({
      spaceId: 'ns_sagas',
      tables: [
        'saga_runtime_state',
        'saga_runtime_transition',
        'saga_runtime_correlation',
        'saga_runtime_command_applied_key',
        'saga_instances',
        'saga_definitions',
        'saga_execution_history',
        'netscript_command_outbox',
      ],
      legacyTables: [
        'saga_runtime_state',
        'saga_runtime_transition',
        'saga_runtime_correlation',
        'saga_runtime_command_applied_key',
        'saga_instances',
        'saga_definitions',
        'saga_execution_history',
        'netscript_command_outbox',
      ],
      w5OnlyTables: [],
      legacyOnlyColumns: {},
      checkProbes: [
        {
          table: 'saga_instances',
          constraint: 'saga_instances_status_check',
          violationWhere:
            `"status" IS NULL OR "status" NOT IN ('pending', 'running', 'completed', 'failed', 'compensating', 'compensated', 'cancelled')`,
        },
        {
          table: 'netscript_command_outbox',
          constraint: 'netscript_command_outbox_attempt_count_check',
          violationWhere: `"attempt_count" < 0`,
        },
        {
          table: 'netscript_command_outbox',
          constraint: 'command_outbox_acceptance',
          violationWhere: `("acceptance_identity" IS NULL) <> ("accepted_at" IS NULL)`,
        },
        {
          table: 'netscript_command_outbox',
          constraint: 'command_outbox_lease',
          violationWhere: `("claim_token" IS NULL) <> ("claim_until" IS NULL)`,
        },
      ],
      initSql: NS_SAGAS_INIT_SQL,
      migrations: Object.freeze([
        { id: '0001_init', sql: NS_SAGAS_INIT_SQL },
        { id: '0002_outbox_recovery', sql: NS_SAGAS_OUTBOX_RECOVERY_SQL },
        { id: '0003_outbox_recovery_validate', sql: NS_SAGAS_OUTBOX_RECOVERY_VALIDATE_SQL },
        { id: '0004_outbox_recovery_indexes', sql: NS_SAGAS_OUTBOX_RECOVERY_INDEXES_SQL },
      ]),
    }),
    Object.freeze({
      spaceId: 'ns_workers',
      tables: [
        'job_definitions',
        'task_definitions',
        'wrapper_types',
        'job_execution_history',
        'worker_idempotency',
      ],
      legacyTables: [
        'job_definitions',
        'task_definitions',
        'wrapper_types',
        'job_execution_history',
      ],
      w5OnlyTables: ['worker_idempotency'],
      legacyOnlyColumns: {
        job_execution_history: [
          'worker_id',
          'attempt',
          'payload',
          'correlation_id',
          'archived_at',
        ],
      },
      checkProbes: [],
      initSql: NS_WORKERS_INIT_SQL,
      migrations: Object.freeze([{ id: '0001_init', sql: NS_WORKERS_INIT_SQL }]),
    }),
    Object.freeze({
      spaceId: 'ns_triggers',
      tables: [
        'trigger_events',
        'trigger_definitions',
        'trigger_idempotency',
        'trigger_dlq',
      ],
      legacyTables: ['trigger_events', 'trigger_definitions'],
      w5OnlyTables: ['trigger_idempotency', 'trigger_dlq'],
      legacyOnlyColumns: {},
      checkProbes: [],
      initSql: NS_TRIGGERS_INIT_SQL,
      migrations: Object.freeze([
        { id: '0001_init', sql: NS_TRIGGERS_INIT_SQL },
        { id: '0002_idempotency_owner_token', sql: NS_TRIGGERS_OWNER_TOKEN_SQL },
      ]),
    }),
  ]);

/** Look up a plugin space spec by space id. */
export function findPluginAdoptSpace(
  spaceId: string,
): PluginAdoptSpaceSpec | undefined {
  return PLUGIN_ADOPT_CATALOG.find((entry) => entry.spaceId === spaceId);
}
