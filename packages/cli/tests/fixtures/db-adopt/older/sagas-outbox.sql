-- Tables of the first sagas release with the command outbox, as Prisma 7.10.1 generates them.

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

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
CREATE INDEX "command_outbox_due" ON "netscript_command_outbox"("available_at");

