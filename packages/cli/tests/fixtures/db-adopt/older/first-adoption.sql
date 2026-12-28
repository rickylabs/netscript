-- Statements with which the first version of `db adopt` turned the tables of `../database.sql` into
-- the spaces of the plugins. It recorded the migrations, but left other definitions behind.
-- Space ns_auth
CREATE SCHEMA "ns_auth";
ALTER TABLE "public"."auth_users" SET SCHEMA "ns_auth";
ALTER TABLE "public"."auth_sessions" SET SCHEMA "ns_auth";
ALTER TABLE "public"."auth_accounts" SET SCHEMA "ns_auth";
ALTER TABLE "public"."auth_verifications" SET SCHEMA "ns_auth";
DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_auth' AND c.relname = 'auth_users' AND a.attname = 'created_at'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE "ns_auth"."auth_users" ALTER COLUMN "created_at" TYPE timestamptz(3) USING "created_at" AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$;
ALTER TABLE "ns_auth"."auth_users" ALTER COLUMN "created_at" SET DEFAULT now();
DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_auth' AND c.relname = 'auth_users' AND a.attname = 'updated_at'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE "ns_auth"."auth_users" ALTER COLUMN "updated_at" TYPE timestamptz(3) USING "updated_at" AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$;
ALTER TABLE "ns_auth"."auth_users" ALTER COLUMN "updated_at" SET DEFAULT now();
DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_auth' AND c.relname = 'auth_sessions' AND a.attname = 'expires_at'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE "ns_auth"."auth_sessions" ALTER COLUMN "expires_at" TYPE timestamptz(3) USING "expires_at" AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$;
DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_auth' AND c.relname = 'auth_sessions' AND a.attname = 'created_at'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE "ns_auth"."auth_sessions" ALTER COLUMN "created_at" TYPE timestamptz(3) USING "created_at" AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$;
ALTER TABLE "ns_auth"."auth_sessions" ALTER COLUMN "created_at" SET DEFAULT now();
DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_auth' AND c.relname = 'auth_sessions' AND a.attname = 'updated_at'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE "ns_auth"."auth_sessions" ALTER COLUMN "updated_at" TYPE timestamptz(3) USING "updated_at" AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$;
ALTER TABLE "ns_auth"."auth_sessions" ALTER COLUMN "updated_at" SET DEFAULT now();
DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_auth' AND c.relname = 'auth_accounts' AND a.attname = 'access_token_expires_at'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE "ns_auth"."auth_accounts" ALTER COLUMN "access_token_expires_at" TYPE timestamptz(3) USING "access_token_expires_at" AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$;
DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_auth' AND c.relname = 'auth_accounts' AND a.attname = 'refresh_token_expires_at'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE "ns_auth"."auth_accounts" ALTER COLUMN "refresh_token_expires_at" TYPE timestamptz(3) USING "refresh_token_expires_at" AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$;
DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_auth' AND c.relname = 'auth_accounts' AND a.attname = 'created_at'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE "ns_auth"."auth_accounts" ALTER COLUMN "created_at" TYPE timestamptz(3) USING "created_at" AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$;
ALTER TABLE "ns_auth"."auth_accounts" ALTER COLUMN "created_at" SET DEFAULT now();
DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_auth' AND c.relname = 'auth_accounts' AND a.attname = 'updated_at'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE "ns_auth"."auth_accounts" ALTER COLUMN "updated_at" TYPE timestamptz(3) USING "updated_at" AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$;
ALTER TABLE "ns_auth"."auth_accounts" ALTER COLUMN "updated_at" SET DEFAULT now();
DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_auth' AND c.relname = 'auth_verifications' AND a.attname = 'expires_at'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE "ns_auth"."auth_verifications" ALTER COLUMN "expires_at" TYPE timestamptz(3) USING "expires_at" AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$;
DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_auth' AND c.relname = 'auth_verifications' AND a.attname = 'created_at'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE "ns_auth"."auth_verifications" ALTER COLUMN "created_at" TYPE timestamptz(3) USING "created_at" AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$;
ALTER TABLE "ns_auth"."auth_verifications" ALTER COLUMN "created_at" SET DEFAULT now();
DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_auth' AND c.relname = 'auth_verifications' AND a.attname = 'updated_at'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE "ns_auth"."auth_verifications" ALTER COLUMN "updated_at" TYPE timestamptz(3) USING "updated_at" AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$;
ALTER TABLE "ns_auth"."auth_verifications" ALTER COLUMN "updated_at" SET DEFAULT now();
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
-- Space ns_sagas
CREATE SCHEMA "ns_sagas";
ALTER TABLE "public"."saga_runtime_state" SET SCHEMA "ns_sagas";
ALTER TABLE "public"."saga_runtime_transition" SET SCHEMA "ns_sagas";
ALTER TABLE "public"."saga_runtime_correlation" SET SCHEMA "ns_sagas";
ALTER TABLE "public"."saga_runtime_command_applied_key" SET SCHEMA "ns_sagas";
ALTER TABLE "public"."saga_instances" SET SCHEMA "ns_sagas";
ALTER TABLE "public"."saga_definitions" SET SCHEMA "ns_sagas";
ALTER TABLE "public"."saga_execution_history" SET SCHEMA "ns_sagas";
ALTER TABLE "public"."netscript_command_outbox" SET SCHEMA "ns_sagas";
DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_sagas' AND c.relname = 'saga_runtime_state' AND a.attname = 'created_at'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE "ns_sagas"."saga_runtime_state" ALTER COLUMN "created_at" TYPE timestamptz(3) USING "created_at" AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$;
ALTER TABLE "ns_sagas"."saga_runtime_state" ALTER COLUMN "created_at" SET DEFAULT now();
DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_sagas' AND c.relname = 'saga_runtime_state' AND a.attname = 'updated_at'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE "ns_sagas"."saga_runtime_state" ALTER COLUMN "updated_at" TYPE timestamptz(3) USING "updated_at" AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$;
ALTER TABLE "ns_sagas"."saga_runtime_state" ALTER COLUMN "updated_at" SET DEFAULT now();
DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_sagas' AND c.relname = 'saga_runtime_transition' AND a.attname = 'created_at'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE "ns_sagas"."saga_runtime_transition" ALTER COLUMN "created_at" TYPE timestamptz(3) USING "created_at" AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$;
ALTER TABLE "ns_sagas"."saga_runtime_transition" ALTER COLUMN "created_at" SET DEFAULT now();
DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_sagas' AND c.relname = 'saga_runtime_correlation' AND a.attname = 'created_at'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE "ns_sagas"."saga_runtime_correlation" ALTER COLUMN "created_at" TYPE timestamptz(3) USING "created_at" AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$;
ALTER TABLE "ns_sagas"."saga_runtime_correlation" ALTER COLUMN "created_at" SET DEFAULT now();
DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_sagas' AND c.relname = 'saga_runtime_correlation' AND a.attname = 'updated_at'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE "ns_sagas"."saga_runtime_correlation" ALTER COLUMN "updated_at" TYPE timestamptz(3) USING "updated_at" AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$;
ALTER TABLE "ns_sagas"."saga_runtime_correlation" ALTER COLUMN "updated_at" SET DEFAULT now();
ALTER TABLE "ns_sagas"."saga_runtime_correlation" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();
DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_sagas' AND c.relname = 'saga_runtime_command_applied_key' AND a.attname = 'created_at'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE "ns_sagas"."saga_runtime_command_applied_key" ALTER COLUMN "created_at" TYPE timestamptz(3) USING "created_at" AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$;
ALTER TABLE "ns_sagas"."saga_runtime_command_applied_key" ALTER COLUMN "created_at" SET DEFAULT now();
DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_sagas' AND c.relname = 'saga_instances' AND a.attname = 'created_at'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE "ns_sagas"."saga_instances" ALTER COLUMN "created_at" TYPE timestamptz(3) USING "created_at" AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$;
ALTER TABLE "ns_sagas"."saga_instances" ALTER COLUMN "created_at" SET DEFAULT now();
DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_sagas' AND c.relname = 'saga_instances' AND a.attname = 'updated_at'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE "ns_sagas"."saga_instances" ALTER COLUMN "updated_at" TYPE timestamptz(3) USING "updated_at" AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$;
ALTER TABLE "ns_sagas"."saga_instances" ALTER COLUMN "updated_at" SET DEFAULT now();
DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_sagas' AND c.relname = 'saga_definitions' AND a.attname = 'created_at'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE "ns_sagas"."saga_definitions" ALTER COLUMN "created_at" TYPE timestamptz(3) USING "created_at" AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$;
ALTER TABLE "ns_sagas"."saga_definitions" ALTER COLUMN "created_at" SET DEFAULT now();
DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_sagas' AND c.relname = 'saga_definitions' AND a.attname = 'updated_at'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE "ns_sagas"."saga_definitions" ALTER COLUMN "updated_at" TYPE timestamptz(3) USING "updated_at" AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$;
ALTER TABLE "ns_sagas"."saga_definitions" ALTER COLUMN "updated_at" SET DEFAULT now();
UPDATE "ns_sagas"."saga_definitions" SET "tags" = '{}'::text[] WHERE "tags" IS NULL;
ALTER TABLE "ns_sagas"."saga_definitions" ALTER COLUMN "tags" SET DEFAULT '{}'::text[];
ALTER TABLE "ns_sagas"."saga_definitions" ALTER COLUMN "tags" SET NOT NULL;
DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_sagas' AND c.relname = 'saga_execution_history' AND a.attname = 'transition_at'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE "ns_sagas"."saga_execution_history" ALTER COLUMN "transition_at" TYPE timestamptz(3) USING "transition_at" AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$;
ALTER TABLE "ns_sagas"."saga_execution_history" ALTER COLUMN "transition_at" SET DEFAULT now();
ALTER TABLE "ns_sagas"."saga_execution_history" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();
DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_sagas' AND c.relname = 'netscript_command_outbox' AND a.attname = 'available_at'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE "ns_sagas"."netscript_command_outbox" ALTER COLUMN "available_at" TYPE timestamptz(3) USING "available_at" AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$;
DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_sagas' AND c.relname = 'netscript_command_outbox' AND a.attname = 'claim_until'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE "ns_sagas"."netscript_command_outbox" ALTER COLUMN "claim_until" TYPE timestamptz(3) USING "claim_until" AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$;
DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_sagas' AND c.relname = 'netscript_command_outbox' AND a.attname = 'published_at'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE "ns_sagas"."netscript_command_outbox" ALTER COLUMN "published_at" TYPE timestamptz(3) USING "published_at" AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$;
DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_sagas' AND c.relname = 'netscript_command_outbox' AND a.attname = 'terminal_at'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE "ns_sagas"."netscript_command_outbox" ALTER COLUMN "terminal_at" TYPE timestamptz(3) USING "terminal_at" AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$;
DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_sagas' AND c.relname = 'netscript_command_outbox' AND a.attname = 'accepted_at'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE "ns_sagas"."netscript_command_outbox" ALTER COLUMN "accepted_at" TYPE timestamptz(3) USING "accepted_at" AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$;
DO $ns_chk$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conname = 'saga_instances_status_check') THEN
    ALTER TABLE "ns_sagas"."saga_instances" ADD CONSTRAINT "saga_instances_status_check" CHECK ("status" IN ('pending', 'running', 'completed', 'failed', 'compensating', 'compensated', 'cancelled'));
  END IF;
END $ns_chk$;
DO $ns_chk$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conname = 'netscript_command_outbox_attempt_count_check') THEN
    ALTER TABLE "ns_sagas"."netscript_command_outbox" ADD CONSTRAINT "netscript_command_outbox_attempt_count_check" CHECK ("attempt_count" >= 0);
  END IF;
END $ns_chk$;
DO $ns_chk$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conname = 'command_outbox_acceptance') THEN
    ALTER TABLE "ns_sagas"."netscript_command_outbox" ADD CONSTRAINT "command_outbox_acceptance" CHECK (("acceptance_identity" IS NULL) = ("accepted_at" IS NULL));
  END IF;
END $ns_chk$;
DO $ns_chk$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conname = 'command_outbox_lease') THEN
    ALTER TABLE "ns_sagas"."netscript_command_outbox" ADD CONSTRAINT "command_outbox_lease" CHECK (("claim_token" IS NULL) = ("claim_until" IS NULL));
  END IF;
END $ns_chk$;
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
-- Space ns_workers
CREATE SCHEMA "ns_workers";
ALTER TABLE "public"."job_definitions" SET SCHEMA "ns_workers";
ALTER TABLE "public"."task_definitions" SET SCHEMA "ns_workers";
ALTER TABLE "public"."wrapper_types" SET SCHEMA "ns_workers";
ALTER TABLE "public"."job_execution_history" SET SCHEMA "ns_workers";
DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_workers' AND c.relname = 'job_definitions' AND a.attname = 'created_at'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE "ns_workers"."job_definitions" ALTER COLUMN "created_at" TYPE timestamptz(3) USING "created_at" AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$;
ALTER TABLE "ns_workers"."job_definitions" ALTER COLUMN "created_at" SET DEFAULT now();
DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_workers' AND c.relname = 'job_definitions' AND a.attname = 'updated_at'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE "ns_workers"."job_definitions" ALTER COLUMN "updated_at" TYPE timestamptz(3) USING "updated_at" AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$;
ALTER TABLE "ns_workers"."job_definitions" ALTER COLUMN "updated_at" SET DEFAULT now();
UPDATE "ns_workers"."job_definitions" SET "tags" = '{}'::text[] WHERE "tags" IS NULL;
ALTER TABLE "ns_workers"."job_definitions" ALTER COLUMN "tags" SET DEFAULT '{}'::text[];
ALTER TABLE "ns_workers"."job_definitions" ALTER COLUMN "tags" SET NOT NULL;
DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_workers' AND c.relname = 'task_definitions' AND a.attname = 'created_at'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE "ns_workers"."task_definitions" ALTER COLUMN "created_at" TYPE timestamptz(3) USING "created_at" AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$;
ALTER TABLE "ns_workers"."task_definitions" ALTER COLUMN "created_at" SET DEFAULT now();
DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_workers' AND c.relname = 'task_definitions' AND a.attname = 'updated_at'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE "ns_workers"."task_definitions" ALTER COLUMN "updated_at" TYPE timestamptz(3) USING "updated_at" AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$;
ALTER TABLE "ns_workers"."task_definitions" ALTER COLUMN "updated_at" SET DEFAULT now();
UPDATE "ns_workers"."task_definitions" SET "tags" = '{}'::text[] WHERE "tags" IS NULL;
ALTER TABLE "ns_workers"."task_definitions" ALTER COLUMN "tags" SET DEFAULT '{}'::text[];
ALTER TABLE "ns_workers"."task_definitions" ALTER COLUMN "tags" SET NOT NULL;
DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_workers' AND c.relname = 'wrapper_types' AND a.attname = 'created_at'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE "ns_workers"."wrapper_types" ALTER COLUMN "created_at" TYPE timestamptz(3) USING "created_at" AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$;
ALTER TABLE "ns_workers"."wrapper_types" ALTER COLUMN "created_at" SET DEFAULT now();
DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_workers' AND c.relname = 'wrapper_types' AND a.attname = 'updated_at'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE "ns_workers"."wrapper_types" ALTER COLUMN "updated_at" TYPE timestamptz(3) USING "updated_at" AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$;
ALTER TABLE "ns_workers"."wrapper_types" ALTER COLUMN "updated_at" SET DEFAULT now();
DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_workers' AND c.relname = 'job_execution_history' AND a.attname = 'triggered_at'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE "ns_workers"."job_execution_history" ALTER COLUMN "triggered_at" TYPE timestamptz(3) USING "triggered_at" AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$;
DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_workers' AND c.relname = 'job_execution_history' AND a.attname = 'started_at'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE "ns_workers"."job_execution_history" ALTER COLUMN "started_at" TYPE timestamptz(3) USING "started_at" AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$;
DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_workers' AND c.relname = 'job_execution_history' AND a.attname = 'completed_at'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE "ns_workers"."job_execution_history" ALTER COLUMN "completed_at" TYPE timestamptz(3) USING "completed_at" AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$;
DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_workers' AND c.relname = 'job_execution_history' AND a.attname = 'archived_at'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE "ns_workers"."job_execution_history" ALTER COLUMN "archived_at" TYPE timestamptz(3) USING "archived_at" AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$;
ALTER TABLE "ns_workers"."job_definitions" ADD COLUMN IF NOT EXISTS "topic" varchar(100) DEFAULT 'default' NOT NULL;
ALTER TABLE "ns_workers"."job_definitions" ADD COLUMN IF NOT EXISTS "priority" integer DEFAULT 50 NOT NULL;
ALTER TABLE "ns_workers"."job_definitions" ADD COLUMN IF NOT EXISTS "persist" boolean DEFAULT true NOT NULL;
ALTER TABLE "ns_workers"."job_definitions" ADD COLUMN IF NOT EXISTS "retention" jsonb;
ALTER TABLE "ns_workers"."job_execution_history" ALTER COLUMN "id" DROP DEFAULT;
ALTER TABLE "ns_workers"."job_execution_history" ALTER COLUMN "id" TYPE varchar(191) USING "id"::text;
ALTER TABLE "ns_workers"."job_execution_history" ADD COLUMN IF NOT EXISTS "topic" varchar(100) DEFAULT 'default' NOT NULL;
ALTER TABLE "ns_workers"."job_execution_history" ADD COLUMN IF NOT EXISTS "concept" varchar(16) DEFAULT 'job' NOT NULL;
ALTER TABLE "ns_workers"."job_execution_history" ADD COLUMN IF NOT EXISTS "record" jsonb;
DO $ns_jeh$ BEGIN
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
END $ns_jeh$;
ALTER TABLE "ns_workers"."job_execution_history" ALTER COLUMN "record" SET NOT NULL;
ALTER TABLE "ns_workers"."job_execution_history" DROP COLUMN IF EXISTS "worker_id";
ALTER TABLE "ns_workers"."job_execution_history" DROP COLUMN IF EXISTS "attempt";
ALTER TABLE "ns_workers"."job_execution_history" DROP COLUMN IF EXISTS "payload";
ALTER TABLE "ns_workers"."job_execution_history" DROP COLUMN IF EXISTS "correlation_id";
ALTER TABLE "ns_workers"."job_execution_history" DROP COLUMN IF EXISTS "archived_at";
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
-- Space ns_triggers
CREATE SCHEMA "ns_triggers";
ALTER TABLE "public"."trigger_events" SET SCHEMA "ns_triggers";
ALTER TABLE "public"."trigger_definitions" SET SCHEMA "ns_triggers";
DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_triggers' AND c.relname = 'trigger_events' AND a.attname = 'created_at'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE "ns_triggers"."trigger_events" ALTER COLUMN "created_at" TYPE timestamptz(3) USING "created_at" AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$;
ALTER TABLE "ns_triggers"."trigger_events" ALTER COLUMN "created_at" SET DEFAULT now();
DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_triggers' AND c.relname = 'trigger_events' AND a.attname = 'updated_at'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE "ns_triggers"."trigger_events" ALTER COLUMN "updated_at" TYPE timestamptz(3) USING "updated_at" AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$;
ALTER TABLE "ns_triggers"."trigger_events" ALTER COLUMN "updated_at" SET DEFAULT now();
DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_triggers' AND c.relname = 'trigger_definitions' AND a.attname = 'created_at'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE "ns_triggers"."trigger_definitions" ALTER COLUMN "created_at" TYPE timestamptz(3) USING "created_at" AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$;
ALTER TABLE "ns_triggers"."trigger_definitions" ALTER COLUMN "created_at" SET DEFAULT now();
DO $ns_ts$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'ns_triggers' AND c.relname = 'trigger_definitions' AND a.attname = 'updated_at'
      AND NOT a.attisdropped
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) LIKE 'timestamp%without time zone'
  ) THEN
    ALTER TABLE "ns_triggers"."trigger_definitions" ALTER COLUMN "updated_at" TYPE timestamptz(3) USING "updated_at" AT TIME ZONE 'UTC';
  END IF;
END $ns_ts$;
ALTER TABLE "ns_triggers"."trigger_definitions" ALTER COLUMN "updated_at" SET DEFAULT now();
UPDATE "ns_triggers"."trigger_definitions" SET "tags" = '{}'::text[] WHERE "tags" IS NULL;
ALTER TABLE "ns_triggers"."trigger_definitions" ALTER COLUMN "tags" SET DEFAULT '{}'::text[];
ALTER TABLE "ns_triggers"."trigger_definitions" ALTER COLUMN "tags" SET NOT NULL;
ALTER TABLE "ns_triggers"."trigger_events" ALTER COLUMN "id" DROP DEFAULT;
ALTER TABLE "ns_triggers"."trigger_events" ALTER COLUMN "id" TYPE varchar(191) USING "id"::text;
ALTER TABLE "ns_triggers"."trigger_events" ADD COLUMN IF NOT EXISTS "attempt" integer DEFAULT 1 NOT NULL;
ALTER TABLE "ns_triggers"."trigger_events" ADD COLUMN IF NOT EXISTS "idempotency_key" varchar(256);
ALTER TABLE "ns_triggers"."trigger_events" ADD COLUMN IF NOT EXISTS "request_headers" jsonb;
ALTER TABLE "ns_triggers"."trigger_events" ADD COLUMN IF NOT EXISTS "traceparent" text;
ALTER TABLE "ns_triggers"."trigger_events" ADD COLUMN IF NOT EXISTS "tracestate" text;
ALTER TABLE "ns_triggers"."trigger_events" ADD COLUMN IF NOT EXISTS "metadata" jsonb;
ALTER TABLE "ns_triggers"."trigger_events" ADD COLUMN IF NOT EXISTS "detected_at" timestamptz(3);
UPDATE "ns_triggers"."trigger_events" SET "detected_at" = COALESCE("created_at", now()) WHERE "detected_at" IS NULL;
ALTER TABLE "ns_triggers"."trigger_events" ALTER COLUMN "detected_at" SET DEFAULT now();
ALTER TABLE "ns_triggers"."trigger_events" ALTER COLUMN "detected_at" SET NOT NULL;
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
ALTER TABLE "ns_triggers"."trigger_idempotency"
  ADD COLUMN IF NOT EXISTS "owner_token" varchar(64);
