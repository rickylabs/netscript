-- Output of `prisma migrate diff --from-empty --to-schema schema --script` with Prisma 7.10.1.
-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "citext";

-- CreateEnum
CREATE TYPE "ListingState" AS ENUM ('OPEN', 'on-hold');

-- CreateEnum
CREATE TYPE "plan_kind" AS ENUM ('BASIC', 'pro-tier');

-- CreateEnum
CREATE TYPE "Plain" AS ENUM ('A', 'B');

-- CreateTable
CREATE TABLE "auth_users" (
    "id" VARCHAR(191) NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "email" VARCHAR(320) NOT NULL,
    "email_verified" BOOLEAN NOT NULL DEFAULT false,
    "image" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "auth_users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth_sessions" (
    "id" VARCHAR(191) NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "token" VARCHAR(191) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "ip_address" VARCHAR(255),
    "user_agent" TEXT,
    "user_id" VARCHAR(191) NOT NULL,

    CONSTRAINT "auth_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth_accounts" (
    "id" VARCHAR(191) NOT NULL,
    "account_id" VARCHAR(191) NOT NULL,
    "provider_id" VARCHAR(191) NOT NULL,
    "user_id" VARCHAR(191) NOT NULL,
    "access_token" TEXT,
    "refresh_token" TEXT,
    "id_token" TEXT,
    "access_token_expires_at" TIMESTAMP(3),
    "refresh_token_expires_at" TIMESTAMP(3),
    "scope" TEXT,
    "password" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "auth_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth_verifications" (
    "id" VARCHAR(191) NOT NULL,
    "identifier" VARCHAR(255) NOT NULL,
    "value" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "auth_verifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Listing" (
    "id" INTEGER NOT NULL,
    "rank" INTEGER,
    "title" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL,
    "state" "ListingState" NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "size" BIGINT NOT NULL,
    "code" TEXT NOT NULL,
    "labels" TEXT[],
    "address" INET NOT NULL,
    "since" TIMESTAMP(3) NOT NULL DEFAULT '2020-01-02 03:04:05.100 +00:00',
    "until" TIMESTAMPTZ(6) NOT NULL DEFAULT '2020-01-02 03:04:05.123456 +02:30',
    "day" DATE NOT NULL DEFAULT '2020-01-02 00:00:00 +00:00',
    "opens" TIME(0) NOT NULL DEFAULT '1970-01-01 03:04:05 +00:00',
    "search" tsvector,
    "notice" interval NOT NULL DEFAULT '1 day'::interval,
    "regionOwner" INTEGER,
    "regionNumber" INTEGER NOT NULL,

    CONSTRAINT "Listing_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Region" (
    "owner" INTEGER NOT NULL,
    "number" INTEGER NOT NULL,

    CONSTRAINT "Region_pkey" PRIMARY KEY ("owner","number")
);

-- CreateTable
CREATE TABLE "Scalars" (
    "id" SERIAL NOT NULL,
    "big" BIGINT NOT NULL DEFAULT 0,
    "bigNeg" BIGINT NOT NULL DEFAULT -9007199254740993,
    "bigOpt" BIGINT,
    "dec" DECIMAL(65,30) NOT NULL DEFAULT 1.50,
    "dec2" DECIMAL(10,2) NOT NULL,
    "dec3" DECIMAL NOT NULL,
    "money" MONEY NOT NULL,
    "bytes" BYTEA NOT NULL DEFAULT '\x68656c6c6f',
    "bytesOpt" BYTEA,
    "json" JSONB NOT NULL DEFAULT '{"a": 1, "b": "it''s"}',
    "jsonArr" JSONB NOT NULL DEFAULT '[]',
    "jsonPlain" JSON,
    "created" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdTz" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated" TIMESTAMP(3) NOT NULL,
    "updatedD" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fixed" TIMESTAMP(3) NOT NULL DEFAULT '2020-01-02 03:04:05.678 +00:00',
    "dateOnly" DATE NOT NULL,
    "timeOnly" TIME(6) NOT NULL,
    "timeTz" TIMETZ(3) NOT NULL,
    "ts0" TIMESTAMP(0) NOT NULL,
    "tsBare" TIMESTAMP NOT NULL,
    "flag" BOOLEAN NOT NULL DEFAULT true,
    "bitv" BIT(8) NOT NULL,
    "bitvar" VARBIT(16) NOT NULL,
    "bitvarx" VARBIT NOT NULL,
    "flt" DOUBLE PRECISION NOT NULL DEFAULT 1.5,
    "fltInt" DOUBLE PRECISION NOT NULL DEFAULT 3,
    "real" REAL NOT NULL,
    "small" SMALLINT NOT NULL DEFAULT -7,
    "oid" OID NOT NULL,
    "str" TEXT NOT NULL DEFAULT 'it''s "quoted"\ and
nl',
    "empty" TEXT NOT NULL DEFAULT '',
    "vc" VARCHAR(20) NOT NULL,
    "vcx" VARCHAR NOT NULL,
    "ch" CHAR(4) NOT NULL,
    "chx" CHAR NOT NULL,
    "uuidStr" TEXT NOT NULL,
    "uuidDb" UUID NOT NULL,
    "uuid7" UUID NOT NULL,
    "uuidGen" UUID NOT NULL DEFAULT gen_random_uuid(),
    "cuid1" TEXT NOT NULL,
    "cuid2" TEXT NOT NULL,
    "ulid" TEXT NOT NULL,
    "nano" TEXT NOT NULL,
    "nano10" TEXT NOT NULL,
    "nowText" TEXT NOT NULL DEFAULT now()::text,
    "inet" INET NOT NULL,
    "cit" CITEXT NOT NULL,
    "xml" XML NOT NULL,
    "kind" "plan_kind" NOT NULL DEFAULT 'pro-tier',
    "kindOpt" "plan_kind",
    "plain" "Plain" NOT NULL DEFAULT 'A',
    "strs" TEXT[],
    "strsDef" TEXT[] DEFAULT ARRAY['a', 'b''s']::TEXT[],
    "strsEmpty" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "ints" INTEGER[] DEFAULT ARRAY[1, 2]::INTEGER[],
    "bigs" BIGINT[] DEFAULT ARRAY[1, 2]::BIGINT[],
    "kinds" "plan_kind"[] DEFAULT ARRAY['BASIC', 'pro-tier']::"plan_kind"[],
    "plains" "Plain"[],
    "decs" DECIMAL(6,2)[],
    "jsons" JSONB[] DEFAULT ARRAY['{"a":1}']::JSONB[],
    "bools" BOOLEAN[] DEFAULT ARRAY[true, false]::BOOLEAN[],
    "dates" TIMESTAMP(3)[] DEFAULT ARRAY['2020-01-02 03:04:05 +00:00']::TIMESTAMP(3)[],
    "vcs" VARCHAR(9)[],
    "bytesl" BYTEA[],

    CONSTRAINT "Scalars_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Seqs" (
    "a" SMALLSERIAL NOT NULL,
    "b" BIGSERIAL NOT NULL,
    "c" SERIAL NOT NULL,
    "d" INTEGER NOT NULL,

    CONSTRAINT "Seqs_pkey" PRIMARY KEY ("a","b")
);

-- CreateTable
CREATE TABLE "saga_runtime_state" (
    "instance_id" VARCHAR(200) NOT NULL,
    "saga_id" VARCHAR(100) NOT NULL,
    "version" INTEGER NOT NULL,
    "envelope" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "saga_runtime_state_pkey" PRIMARY KEY ("instance_id")
);

-- CreateTable
CREATE TABLE "saga_runtime_transition" (
    "instance_id" VARCHAR(200) NOT NULL,
    "version" INTEGER NOT NULL,
    "record" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "saga_runtime_transition_pkey" PRIMARY KEY ("instance_id","version")
);

-- CreateTable
CREATE TABLE "saga_runtime_correlation" (
    "id" UUID NOT NULL,
    "saga_id" VARCHAR(100) NOT NULL,
    "correlation_key" VARCHAR(200) NOT NULL,
    "instance_id" VARCHAR(200) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "saga_runtime_correlation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "saga_runtime_command_applied_key" (
    "instance_id" VARCHAR(200) NOT NULL,
    "key_hash" VARCHAR(64) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "saga_runtime_command_applied_key_pkey" PRIMARY KEY ("instance_id","key_hash")
);

-- CreateTable
CREATE TABLE "saga_instances" (
    "id" VARCHAR(100) NOT NULL,
    "saga_name" VARCHAR(100) NOT NULL,
    "correlation_id" VARCHAR(100) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "status" VARCHAR(20) NOT NULL DEFAULT 'running',
    "is_completed" BOOLEAN NOT NULL DEFAULT false,
    "state" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "saga_instances_pkey" PRIMARY KEY ("saga_name","id")
);

-- CreateTable
CREATE TABLE "saga_definitions" (
    "name" VARCHAR(100) NOT NULL,
    "display_name" VARCHAR(255) NOT NULL,
    "description" TEXT,
    "group_name" VARCHAR(100),
    "source" VARCHAR(20) NOT NULL DEFAULT 'code',
    "plugin_id" VARCHAR(100),
    "handled_types" JSONB,
    "initial_state" JSONB,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "saga_definitions_pkey" PRIMARY KEY ("name")
);

-- CreateTable
CREATE TABLE "saga_execution_history" (
    "id" UUID NOT NULL,
    "saga_name" VARCHAR(100) NOT NULL,
    "saga_id" VARCHAR(100) NOT NULL,
    "correlation_id" VARCHAR(100) NOT NULL,
    "message_type" VARCHAR(100) NOT NULL,
    "message_id" VARCHAR(100),
    "previous_state" JSONB,
    "new_state" JSONB NOT NULL,
    "outcome" VARCHAR(20) NOT NULL,
    "error" TEXT,
    "duration" INTEGER,
    "transition_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "saga_execution_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "netscript_command_outbox" (
    "id" TEXT NOT NULL,
    "execution_id" TEXT NOT NULL,
    "command_name" TEXT NOT NULL,
    "command_version" INTEGER NOT NULL,
    "destination" TEXT NOT NULL,
    "topic" TEXT NOT NULL,
    "payload_json" TEXT NOT NULL,
    "dedupe_key" TEXT NOT NULL,
    "correlation_id" TEXT NOT NULL,
    "traceparent" TEXT,
    "tracestate" TEXT,
    "available_at" TIMESTAMPTZ(3) NOT NULL,
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "claim_token" TEXT,
    "claim_until" TIMESTAMPTZ(3),
    "published_at" TIMESTAMPTZ(3),
    "terminal_at" TIMESTAMPTZ(3),
    "last_failure" TEXT,
    "acceptance_identity" VARCHAR(256),
    "accepted_at" TIMESTAMPTZ(3),

    CONSTRAINT "netscript_command_outbox_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Customer" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "nick" TEXT,
    "parentId" TEXT,

    CONSTRAINT "Customer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "profiles" (
    "id" SERIAL NOT NULL,
    "customer_id" TEXT NOT NULL,

    CONSTRAINT "profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Tag" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "Tag_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Visit" (
    "id" INTEGER NOT NULL,
    "customerId" TEXT NOT NULL,

    CONSTRAINT "visit_primary" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Order" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "placerId" TEXT,
    "qty" INTEGER NOT NULL DEFAULT 0,
    "total" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "Order_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_lines" (
    "order_id" TEXT NOT NULL,
    "no" INTEGER NOT NULL,
    "sku" TEXT NOT NULL,
    "altSku" TEXT,
    "altOrder" TEXT,

    CONSTRAINT "order_lines_pkey" PRIMARY KEY ("order_id","no")
);

-- CreateTable
CREATE TABLE "Note" (
    "id" INTEGER NOT NULL,
    "orderId" TEXT,
    "lineNo" INTEGER,
    "sd" TEXT DEFAULT 'x',
    "body" JSONB NOT NULL,

    CONSTRAINT "Note_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AVeryLongModelNameThatGoesOnAndOnForever" (
    "id" INTEGER NOT NULL,
    "aVeryLongColumnNameThatAlsoGoesOnAndOn" INTEGER NOT NULL,
    "anotherVeryLongColumnName" INTEGER NOT NULL,

    CONSTRAINT "AVeryLongModelNameThatGoesOnAndOnForever_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trigger_events" (
    "id" UUID NOT NULL,
    "trigger_id" VARCHAR(100) NOT NULL,
    "trigger_type" VARCHAR(50) NOT NULL,
    "status" VARCHAR(20) NOT NULL,
    "payload" JSONB,
    "content_hash" VARCHAR(64),
    "action_results" JSONB,
    "error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "trigger_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trigger_definitions" (
    "id" VARCHAR(100) NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "description" TEXT,
    "type" VARCHAR(50) NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "topic" VARCHAR(100) NOT NULL DEFAULT 'default',
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "source" VARCHAR(20) NOT NULL DEFAULT 'code',
    "config" JSONB,
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "trigger_definitions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "job_definitions" (
    "id" VARCHAR(100) NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "description" TEXT,
    "source" VARCHAR(20) NOT NULL DEFAULT 'database',
    "plugin_id" VARCHAR(100),
    "execution_type" VARCHAR(20) NOT NULL DEFAULT 'deno',
    "entrypoint" VARCHAR(500),
    "source_url" VARCHAR(1000),
    "import_map_url" VARCHAR(1000),
    "allowed_import_hosts" JSONB,
    "task_id" VARCHAR(100),
    "task_type" VARCHAR(20),
    "wrapper_type" VARCHAR(50),
    "wrapper_config" JSONB,
    "schedule" VARCHAR(100),
    "timezone" VARCHAR(50) NOT NULL DEFAULT 'UTC',
    "timeout" INTEGER NOT NULL DEFAULT 300000,
    "max_retries" INTEGER NOT NULL DEFAULT 3,
    "retry_delay" INTEGER NOT NULL DEFAULT 1000,
    "max_concurrency" INTEGER NOT NULL DEFAULT 1,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "permissions" JSONB,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "metadata" JSONB,
    "signature" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "job_definitions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "task_definitions" (
    "id" VARCHAR(100) NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "description" TEXT,
    "type" VARCHAR(20) NOT NULL,
    "source" VARCHAR(20) NOT NULL DEFAULT 'local',
    "entrypoint" VARCHAR(500) NOT NULL,
    "source_url" VARCHAR(1000),
    "import_map_url" VARCHAR(1000),
    "args" JSONB,
    "cwd" VARCHAR(500),
    "env" JSONB,
    "timeout" INTEGER NOT NULL DEFAULT 300000,
    "permissions" JSONB,
    "plugin_id" VARCHAR(100),
    "inline_script" TEXT,
    "runtime_config" JSONB,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "job_id" VARCHAR(100),

    CONSTRAINT "task_definitions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wrapper_types" (
    "type" VARCHAR(50) NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "description" TEXT,
    "entrypoint" VARCHAR(500),
    "plugin_id" VARCHAR(100),
    "built_in" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wrapper_types_pkey" PRIMARY KEY ("type")
);

-- CreateTable
CREATE TABLE "job_execution_history" (
    "id" UUID NOT NULL,
    "job_id" VARCHAR(100) NOT NULL,
    "status" VARCHAR(20) NOT NULL,
    "triggered_by" VARCHAR(20) NOT NULL,
    "triggered_at" TIMESTAMP(3) NOT NULL,
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "exit_code" INTEGER,
    "duration" INTEGER,
    "error" TEXT,
    "result" JSONB,
    "worker_id" VARCHAR(100),
    "attempt" INTEGER NOT NULL DEFAULT 0,
    "payload" JSONB,
    "correlation_id" VARCHAR(100),
    "archived_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "job_execution_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "_CustomerToTag" (
    "A" TEXT NOT NULL,
    "B" INTEGER NOT NULL,

    CONSTRAINT "_CustomerToTag_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateTable
CREATE TABLE "_likes" (
    "A" TEXT NOT NULL,
    "B" INTEGER NOT NULL,

    CONSTRAINT "_likes_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateTable
CREATE TABLE "_friends" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,

    CONSTRAINT "_friends_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateIndex
CREATE UNIQUE INDEX "auth_users_email_key" ON "auth_users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "auth_sessions_token_key" ON "auth_sessions"("token");

-- CreateIndex
CREATE INDEX "auth_sessions_user_id_idx" ON "auth_sessions"("user_id");

-- CreateIndex
CREATE INDEX "auth_accounts_user_id_idx" ON "auth_accounts"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "auth_accounts_provider_id_account_id_key" ON "auth_accounts"("provider_id", "account_id");

-- CreateIndex
CREATE INDEX "auth_verifications_identifier_idx" ON "auth_verifications"("identifier");

-- CreateIndex
CREATE UNIQUE INDEX "Listing_code_key" ON "Listing"("code" DESC);

-- CreateIndex
CREATE INDEX "listing_active" ON "Listing"("title") WHERE ("active" = true);

-- CreateIndex
CREATE INDEX "listing_hidden" ON "Listing"("title") WHERE ("active" = false AND "deletedAt" IS NULL AND "rank" = 3);

-- CreateIndex
CREATE INDEX "listing_deleted" ON "Listing"("title") WHERE ("deletedAt" IS NOT NULL AND "title" = 'x''y');

-- CreateIndex
CREATE INDEX "listing_titled" ON "Listing"("title") WHERE ("title" != 'q');

-- CreateIndex
CREATE INDEX "Listing_labels_idx" ON "Listing" USING GIN ("labels");

-- CreateIndex
CREATE INDEX "listing_labels_ops" ON "Listing" USING GIN ("labels" array_ops);

-- CreateIndex
CREATE INDEX "listing_address" ON "Listing" USING GIST ("address" inet_ops);

-- CreateIndex
CREATE INDEX "listing_since" ON "Listing" USING BRIN ("since" timestamp_minmax_ops, "size" int8_minmax_multi_ops);

-- CreateIndex
CREATE INDEX "listing_sorted" ON "Listing"("title" ASC, "rank" DESC);

-- CreateIndex
CREATE INDEX "listing_pattern" ON "Listing"("title" text_pattern_ops DESC);

-- CreateIndex
CREATE INDEX "listing_spgist" ON "Listing" USING SPGIST ("title");

-- CreateIndex
CREATE UNIQUE INDEX "listing_rank_key" ON "Listing"("rank") WHERE (rank > 1);

-- CreateIndex
CREATE INDEX "saga_runtime_state_saga_id_idx" ON "saga_runtime_state"("saga_id");

-- CreateIndex
CREATE INDEX "saga_runtime_state_updated_at_idx" ON "saga_runtime_state"("updated_at");

-- CreateIndex
CREATE INDEX "saga_runtime_transition_instance_id_idx" ON "saga_runtime_transition"("instance_id");

-- CreateIndex
CREATE INDEX "saga_runtime_correlation_instance_id_idx" ON "saga_runtime_correlation"("instance_id");

-- CreateIndex
CREATE UNIQUE INDEX "saga_runtime_correlation_saga_key" ON "saga_runtime_correlation"("saga_id", "correlation_key");

-- CreateIndex
CREATE INDEX "saga_instances_saga_name_correlation_id_idx" ON "saga_instances"("saga_name", "correlation_id");

-- CreateIndex
CREATE INDEX "saga_instances_saga_name_is_completed_idx" ON "saga_instances"("saga_name", "is_completed");

-- CreateIndex
CREATE INDEX "saga_instances_saga_name_status_idx" ON "saga_instances"("saga_name", "status");

-- CreateIndex
CREATE INDEX "saga_instances_updated_at_idx" ON "saga_instances"("updated_at");

-- CreateIndex
CREATE INDEX "saga_definitions_source_idx" ON "saga_definitions"("source");

-- CreateIndex
CREATE INDEX "saga_definitions_group_name_idx" ON "saga_definitions"("group_name");

-- CreateIndex
CREATE INDEX "saga_definitions_enabled_idx" ON "saga_definitions"("enabled");

-- CreateIndex
CREATE INDEX "saga_definitions_tags_idx" ON "saga_definitions"("tags");

-- CreateIndex
CREATE INDEX "saga_execution_history_saga_name_saga_id_idx" ON "saga_execution_history"("saga_name", "saga_id");

-- CreateIndex
CREATE INDEX "saga_execution_history_saga_name_correlation_id_idx" ON "saga_execution_history"("saga_name", "correlation_id");

-- CreateIndex
CREATE INDEX "saga_execution_history_transition_at_idx" ON "saga_execution_history"("transition_at");

-- CreateIndex
CREATE INDEX "saga_execution_history_outcome_idx" ON "saga_execution_history"("outcome");

-- CreateIndex
CREATE INDEX "command_outbox_due" ON "netscript_command_outbox"("available_at", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Customer_email_key" ON "Customer"("email");

-- CreateIndex
CREATE UNIQUE INDEX "nick_uq" ON "Customer"("nick");

-- CreateIndex
CREATE INDEX "Customer_email_nick_idx" ON "Customer"("email", "nick" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "profiles_customer_id_key" ON "profiles"("customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "Tag_name_key" ON "Tag"("name");

-- CreateIndex
CREATE INDEX "Order_customerId_idx" ON "Order"("customerId");

-- CreateIndex
CREATE INDEX "order_qty_total_ix" ON "Order"("qty", "total");

-- CreateIndex
CREATE INDEX "order_lines_sku_idx" ON "order_lines"("sku" text_pattern_ops);

-- CreateIndex
CREATE INDEX "lines_sku_hash" ON "order_lines" USING HASH ("sku");

-- CreateIndex
CREATE UNIQUE INDEX "order_lines_order_id_sku_key" ON "order_lines"("order_id", "sku");

-- CreateIndex
CREATE UNIQUE INDEX "sku_no_key" ON "order_lines"("sku", "no");

-- CreateIndex
CREATE INDEX "Note_body_idx" ON "Note" USING GIN ("body");

-- CreateIndex
CREATE INDEX "note_body_path" ON "Note" USING GIN ("body" jsonb_path_ops);

-- CreateIndex
CREATE INDEX "AVeryLongModelNameThatGoesOnAndOnForever_aVeryLongColumnNam_idx" ON "AVeryLongModelNameThatGoesOnAndOnForever"("aVeryLongColumnNameThatAlsoGoesOnAndOn", "anotherVeryLongColumnName");

-- CreateIndex
CREATE UNIQUE INDEX "AVeryLongModelNameThatGoesOnAndOnForever_anotherVeryLongCol_key" ON "AVeryLongModelNameThatGoesOnAndOnForever"("anotherVeryLongColumnName", "aVeryLongColumnNameThatAlsoGoesOnAndOn");

-- CreateIndex
CREATE INDEX "trigger_events_trigger_id_idx" ON "trigger_events"("trigger_id");

-- CreateIndex
CREATE INDEX "trigger_events_status_idx" ON "trigger_events"("status");

-- CreateIndex
CREATE INDEX "trigger_events_trigger_type_idx" ON "trigger_events"("trigger_type");

-- CreateIndex
CREATE INDEX "trigger_events_created_at_idx" ON "trigger_events"("created_at");

-- CreateIndex
CREATE INDEX "trigger_events_trigger_id_status_idx" ON "trigger_events"("trigger_id", "status");

-- CreateIndex
CREATE INDEX "trigger_definitions_type_idx" ON "trigger_definitions"("type");

-- CreateIndex
CREATE INDEX "trigger_definitions_enabled_idx" ON "trigger_definitions"("enabled");

-- CreateIndex
CREATE INDEX "trigger_definitions_topic_idx" ON "trigger_definitions"("topic");

-- CreateIndex
CREATE INDEX "trigger_definitions_source_idx" ON "trigger_definitions"("source");

-- CreateIndex
CREATE INDEX "trigger_definitions_tags_idx" ON "trigger_definitions"("tags");

-- CreateIndex
CREATE INDEX "job_definitions_source_idx" ON "job_definitions"("source");

-- CreateIndex
CREATE INDEX "job_definitions_plugin_id_idx" ON "job_definitions"("plugin_id");

-- CreateIndex
CREATE INDEX "job_definitions_enabled_idx" ON "job_definitions"("enabled");

-- CreateIndex
CREATE INDEX "job_definitions_schedule_idx" ON "job_definitions"("schedule");

-- CreateIndex
CREATE INDEX "job_definitions_tags_idx" ON "job_definitions"("tags");

-- CreateIndex
CREATE INDEX "task_definitions_type_idx" ON "task_definitions"("type");

-- CreateIndex
CREATE INDEX "task_definitions_source_idx" ON "task_definitions"("source");

-- CreateIndex
CREATE INDEX "task_definitions_plugin_id_idx" ON "task_definitions"("plugin_id");

-- CreateIndex
CREATE INDEX "task_definitions_tags_idx" ON "task_definitions"("tags");

-- CreateIndex
CREATE INDEX "wrapper_types_plugin_id_idx" ON "wrapper_types"("plugin_id");

-- CreateIndex
CREATE INDEX "job_execution_history_job_id_idx" ON "job_execution_history"("job_id");

-- CreateIndex
CREATE INDEX "job_execution_history_status_idx" ON "job_execution_history"("status");

-- CreateIndex
CREATE INDEX "job_execution_history_triggered_at_idx" ON "job_execution_history"("triggered_at");

-- CreateIndex
CREATE INDEX "job_execution_history_completed_at_idx" ON "job_execution_history"("completed_at");

-- CreateIndex
CREATE INDEX "job_execution_history_correlation_id_idx" ON "job_execution_history"("correlation_id");

-- CreateIndex
CREATE INDEX "_CustomerToTag_B_index" ON "_CustomerToTag"("B");

-- CreateIndex
CREATE INDEX "_likes_B_index" ON "_likes"("B");

-- CreateIndex
CREATE INDEX "_friends_B_index" ON "_friends"("B");

-- AddForeignKey
ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth_accounts" ADD CONSTRAINT "auth_accounts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Listing" ADD CONSTRAINT "Listing_regionOwner_regionNumber_fkey" FOREIGN KEY ("regionOwner", "regionNumber") REFERENCES "Region"("owner", "number") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "profiles" ADD CONSTRAINT "profile_customer_fk" FOREIGN KEY ("customer_id") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Visit" ADD CONSTRAINT "Visit_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET DEFAULT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_placerId_fkey" FOREIGN KEY ("placerId") REFERENCES "Customer"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "order_lines" ADD CONSTRAINT "order_lines_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Note" ADD CONSTRAINT "Note_orderId_lineNo_fkey" FOREIGN KEY ("orderId", "lineNo") REFERENCES "order_lines"("order_id", "no") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AVeryLongModelNameThatGoesOnAndOnForever" ADD CONSTRAINT "AVeryLongModelNameThatGoesOnAndOnForever_aVeryLongColumnNa_fkey" FOREIGN KEY ("aVeryLongColumnNameThatAlsoGoesOnAndOn") REFERENCES "AVeryLongModelNameThatGoesOnAndOnForever"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_definitions" ADD CONSTRAINT "task_definitions_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "job_definitions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_CustomerToTag" ADD CONSTRAINT "_CustomerToTag_A_fkey" FOREIGN KEY ("A") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_CustomerToTag" ADD CONSTRAINT "_CustomerToTag_B_fkey" FOREIGN KEY ("B") REFERENCES "Tag"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_likes" ADD CONSTRAINT "_likes_A_fkey" FOREIGN KEY ("A") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_likes" ADD CONSTRAINT "_likes_B_fkey" FOREIGN KEY ("B") REFERENCES "Tag"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_friends" ADD CONSTRAINT "_friends_A_fkey" FOREIGN KEY ("A") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_friends" ADD CONSTRAINT "_friends_B_fkey" FOREIGN KEY ("B") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

