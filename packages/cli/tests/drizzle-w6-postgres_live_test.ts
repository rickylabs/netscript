/**
 * Live PostgreSQL 18.6 acceptance suite for RFC 0019 W6 (`#2796`).
 *
 * Skips cleanly when `DRIZZLE_POSTGRES_URL` is unset. When set (e.g. DinD or
 * `.github/workflows/command-postgres.yml` `drizzle-postgres-18`), creates isolated
 * scratch databases inside the target PostgreSQL 18 instance and drops them in
 * `finally` so sibling test files remain untouched.
 */

import { assert, assertEquals, assertMatch, assertRejects } from '@std/assert';
import { join, resolve, toFileUrl } from '@std/path';
import { sql } from 'drizzle-orm';
import {
  createPostgresCommandClient,
  createPostgresCommandOutboxRelayStore,
} from '@netscript/database/commands/postgres';
import { DbError } from '@netscript/database/contracts';
import { defineDatabase, defineDbSpace, postgres } from '@netscript/database-drizzle-postgres';
import { generateDrizzleAppSpaceBundle } from '../src/kernel/templates/drizzle/generate-drizzle-workspace.ts';
import { generateDrizzleConfig } from '../src/kernel/templates/drizzle/generate-drizzle-config.ts';
import { adoptPrismaDatabase } from '../src/kernel/application/database/adopt-prisma-database.ts';
import {
  executeAdoptSpaces,
  performAdoptWorkspaceCutover,
  preflightAdoptDatabase,
} from '../src/kernel/adapters/database/drizzle/adopt-reconciler.ts';
import { migrationDigest } from '@netscript/database-drizzle/migrations';
import {
  diagnoseDrizzleTarget,
  provisionScopedRoles,
  runWorkspaceSeed,
} from '../src/kernel/adapters/database/drizzle/role-and-seed-adapter.ts';
import {
  runDrizzleMigrate,
  runDrizzlePlan,
} from '../src/kernel/adapters/database/drizzle/control-plane-adapter.ts';
import { runDrizzleDbOperation } from '../src/kernel/application/database/run-drizzle-db-operation.ts';
import { DenoFileSystem } from '../src/kernel/adapters/runtime/file-system/deno-file-system.ts';
import { Scaffolder } from '../src/kernel/adapters/scaffold/scaffolder.ts';
import { StringTemplateAdapter } from '../src/kernel/adapters/scaffold/template-adapter.ts';
import { DatabaseScaffolder } from '../src/kernel/adapters/database/scaffolder.ts';
import { DEFAULT_TEMPLATE_REGISTRY } from '../src/kernel/application/registries/template-registry.ts';

const BASE_PG_URL = Deno.env.get('DRIZZLE_POSTGRES_URL');
const REPO_ROOT = resolve(new URL('../../..', import.meta.url).pathname);
const CLI_BIN = join(REPO_ROOT, 'packages', 'cli', 'bin', 'netscript.ts');

interface CliRunResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly durationMs: number;
}

async function runCli(
  args: readonly string[],
  env: Readonly<Record<string, string | undefined>> = {},
): Promise<CliRunResult> {
  const mergedEnv: Record<string, string> = {};
  for (const [k, v] of Object.entries(Deno.env.toObject())) {
    mergedEnv[k] = v;
  }
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) delete mergedEnv[k];
    else mergedEnv[k] = v;
  }
  const started = performance.now();
  const out = await new Deno.Command(Deno.execPath(), {
    args: ['run', '--allow-all', '--unstable-kv', CLI_BIN, ...args],
    env: mergedEnv,
    clearEnv: true,
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  return {
    code: out.code,
    stdout: new TextDecoder().decode(out.stdout),
    stderr: new TextDecoder().decode(out.stderr),
    durationMs: performance.now() - started,
  };
}

function parseSingleJsonStdout(
  result: CliRunResult,
  label: string,
): Record<string, unknown> {
  const trimmed = result.stdout.trim();
  assert(
    trimmed.startsWith('{') && trimmed.endsWith('}'),
    `${label}: expected single JSON object on stdout, got: ${
      JSON.stringify(trimmed)
    } (stderr: ${result.stderr})`,
  );
  return JSON.parse(trimmed) as Record<string, unknown>;
}

function withDatabaseName(baseUrl: string, dbName: string): string {
  const parsed = new URL(baseUrl);
  parsed.pathname = `/${dbName}`;
  return parsed.toString();
}

async function withScratchDatabase(
  baseUrl: string,
  prefix: string,
  fn: (dbUrl: string, dbName: string) => Promise<void>,
): Promise<void> {
  const suffix = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  const dbName = `${prefix}_${suffix}`;
  const adminSpace = defineDbSpace('ns_test_admin', {
    schema: {},
    migrations: [],
    rls: { enabled: false },
  });
  const admin = await defineDatabase({
    targets: { admin: postgres({ connection: baseUrl, max: 1 }) },
    spaces: { admin: [adminSpace] },
  }).connect();
  try {
    await admin.spaces.ns_test_admin!.execute(async (d) => {
      await d.execute(sql.raw(`CREATE DATABASE "${dbName}"`));
    });
    try {
      await fn(withDatabaseName(baseUrl, dbName), dbName);
    } finally {
      await admin.spaces.ns_test_admin!.execute(async (d) => {
        await d.execute(
          sql.raw(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`),
        );
      });
    }
  } finally {
    await admin.close();
  }
}

/** Exact 0.0.x legacy Prisma PostgreSQL DDL for all 18 first-party plugin tables in `public`. */
const LEGACY_PRISMA_PLUGIN_DDL: readonly string[] = [
  // Auth (4 legacy tables, timestamp(3) without time zone)
  `CREATE TABLE "public"."auth_users" (
    "id" varchar(191) PRIMARY KEY NOT NULL,
    "name" varchar(255) NOT NULL,
    "email" varchar(320) NOT NULL UNIQUE,
    "email_verified" boolean DEFAULT false NOT NULL,
    "image" text,
    "created_at" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updated_at" timestamp(3) without time zone NOT NULL
  )`,
  `CREATE TABLE "public"."auth_sessions" (
    "id" varchar(191) PRIMARY KEY NOT NULL,
    "expires_at" timestamp(3) without time zone NOT NULL,
    "token" varchar(191) NOT NULL UNIQUE,
    "created_at" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updated_at" timestamp(3) without time zone NOT NULL,
    "ip_address" varchar(255),
    "user_agent" text,
    "user_id" varchar(191) NOT NULL REFERENCES "public"."auth_users"("id") ON DELETE CASCADE
  )`,
  `CREATE TABLE "public"."auth_accounts" (
    "id" varchar(191) PRIMARY KEY NOT NULL,
    "account_id" varchar(191) NOT NULL,
    "provider_id" varchar(191) NOT NULL,
    "user_id" varchar(191) NOT NULL REFERENCES "public"."auth_users"("id") ON DELETE CASCADE,
    "access_token" text,
    "refresh_token" text,
    "id_token" text,
    "access_token_expires_at" timestamp(3) without time zone,
    "refresh_token_expires_at" timestamp(3) without time zone,
    "scope" text,
    "password" text,
    "created_at" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updated_at" timestamp(3) without time zone NOT NULL
  )`,
  `CREATE TABLE "public"."auth_verifications" (
    "id" varchar(191) PRIMARY KEY NOT NULL,
    "identifier" varchar(255) NOT NULL,
    "value" text NOT NULL,
    "expires_at" timestamp(3) without time zone NOT NULL,
    "created_at" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updated_at" timestamp(3) without time zone NOT NULL
  )`,

  // Sagas (8 legacy tables, timestamp(3), nullable tags, no CHECK constraints yet)
  `CREATE TABLE "public"."saga_runtime_state" (
    "instance_id" varchar(200) PRIMARY KEY NOT NULL,
    "saga_id" varchar(100) NOT NULL,
    "version" integer NOT NULL,
    "envelope" jsonb NOT NULL,
    "created_at" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updated_at" timestamp(3) without time zone NOT NULL
  )`,
  `CREATE TABLE "public"."saga_runtime_transition" (
    "instance_id" varchar(200) NOT NULL,
    "version" integer NOT NULL,
    "record" jsonb NOT NULL,
    "created_at" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    PRIMARY KEY ("instance_id", "version")
  )`,
  `CREATE TABLE "public"."saga_runtime_correlation" (
    "id" uuid PRIMARY KEY NOT NULL,
    "saga_id" varchar(100) NOT NULL,
    "correlation_key" varchar(200) NOT NULL,
    "instance_id" varchar(200) NOT NULL,
    "created_at" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updated_at" timestamp(3) without time zone NOT NULL
  )`,
  `CREATE TABLE "public"."saga_runtime_command_applied_key" (
    "instance_id" varchar(200) NOT NULL,
    "key_hash" varchar(64) NOT NULL,
    "created_at" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    PRIMARY KEY ("instance_id", "key_hash")
  )`,
  `CREATE TABLE "public"."saga_instances" (
    "id" varchar(100) NOT NULL,
    "saga_name" varchar(100) NOT NULL,
    "correlation_id" varchar(100) NOT NULL,
    "version" integer DEFAULT 1 NOT NULL,
    "status" varchar(20) DEFAULT 'running' NOT NULL,
    "is_completed" boolean DEFAULT false NOT NULL,
    "state" jsonb NOT NULL,
    "created_at" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updated_at" timestamp(3) without time zone NOT NULL,
    PRIMARY KEY ("saga_name", "id")
  )`,
  `CREATE TABLE "public"."saga_definitions" (
    "name" varchar(100) PRIMARY KEY NOT NULL,
    "display_name" varchar(255) NOT NULL,
    "description" text,
    "group_name" varchar(100),
    "source" varchar(20) DEFAULT 'code' NOT NULL,
    "plugin_id" varchar(100),
    "handled_types" jsonb,
    "initial_state" jsonb,
    "enabled" boolean DEFAULT true NOT NULL,
    "tags" text[],
    "metadata" jsonb,
    "created_at" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updated_at" timestamp(3) without time zone NOT NULL
  )`,
  `CREATE TABLE "public"."saga_execution_history" (
    "id" uuid PRIMARY KEY NOT NULL,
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
    "transition_at" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
  )`,
  `CREATE TABLE "public"."netscript_command_outbox" (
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
    "accepted_at" timestamptz(3)
  )`,

  // Workers (4 legacy tables; job_definitions omits topic/priority/persist/retention;
  // job_execution_history has uuid PK + 5 legacy cols instead of topic/concept/record;
  // worker_idempotency absent)
  `CREATE TABLE "public"."job_definitions" (
    "id" varchar(100) PRIMARY KEY NOT NULL,
    "name" varchar(255) NOT NULL,
    "description" text,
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
    "max_concurrency" integer DEFAULT 1 NOT NULL,
    "enabled" boolean DEFAULT true NOT NULL,
    "permissions" jsonb,
    "tags" text[],
    "metadata" jsonb,
    "signature" jsonb,
    "created_at" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updated_at" timestamp(3) without time zone NOT NULL
  )`,
  `CREATE TABLE "public"."task_definitions" (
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
    "tags" text[],
    "metadata" jsonb,
    "job_id" varchar(100) REFERENCES "public"."job_definitions"("id") ON DELETE SET NULL,
    "created_at" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updated_at" timestamp(3) without time zone NOT NULL
  )`,
  `CREATE TABLE "public"."wrapper_types" (
    "type" varchar(50) PRIMARY KEY NOT NULL,
    "name" varchar(255) NOT NULL,
    "description" text,
    "entrypoint" varchar(500),
    "plugin_id" varchar(100),
    "built_in" boolean DEFAULT false NOT NULL,
    "created_at" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updated_at" timestamp(3) without time zone NOT NULL
  )`,
  `CREATE TABLE "public"."job_execution_history" (
    "id" uuid PRIMARY KEY NOT NULL,
    "job_id" varchar(100) NOT NULL,
    "status" varchar(20) NOT NULL,
    "triggered_by" varchar(20) NOT NULL,
    "triggered_at" timestamp(3) without time zone NOT NULL,
    "started_at" timestamp(3) without time zone,
    "completed_at" timestamp(3) without time zone,
    "exit_code" integer,
    "duration" integer,
    "error" text,
    "result" jsonb,
    "worker_id" varchar(100),
    "attempt" integer DEFAULT 0 NOT NULL,
    "payload" jsonb,
    "correlation_id" varchar(100),
    "archived_at" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
  )`,

  // Triggers (2 legacy tables; trigger_events has uuid PK + omits 7 W5 cols;
  // trigger_idempotency & trigger_dlq absent)
  `CREATE TABLE "public"."trigger_events" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "trigger_id" varchar(100) NOT NULL,
    "trigger_type" varchar(50) NOT NULL,
    "status" varchar(20) NOT NULL,
    "payload" jsonb,
    "content_hash" varchar(64),
    "action_results" jsonb,
    "error" text,
    "created_at" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updated_at" timestamp(3) without time zone NOT NULL
  )`,
  `CREATE TABLE "public"."trigger_definitions" (
    "id" varchar(100) PRIMARY KEY NOT NULL,
    "name" varchar(255) NOT NULL,
    "description" text,
    "type" varchar(50) NOT NULL,
    "enabled" boolean DEFAULT true NOT NULL,
    "topic" varchar(100) DEFAULT 'default' NOT NULL,
    "tags" text[],
    "source" varchar(20) DEFAULT 'code' NOT NULL,
    "config" jsonb,
    "metadata" jsonb,
    "created_at" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updated_at" timestamp(3) without time zone NOT NULL
  )`,
];

Deno.test({
  name:
    'W6 live PG 18: CLI verb lifecycle, live drift exit 4, AutoSeed matrix, role provisioning, doctor, dto-emit, and plugin db emit',
  ignore: !BASE_PG_URL,
  async fn() {
    await withScratchDatabase(BASE_PG_URL!, 'w6_verbs', async (dbUrl) => {
      const root = await Deno.makeTempDir({ prefix: 'w6-live-verbs-' });
      try {
        await Deno.writeTextFile(
          join(root, 'appsettings.json'),
          JSON.stringify(
            {
              NetScript: {
                Name: 'live-verbs',
                Version: '1.0.0',
                PrimaryDatabase: 'main',
                Databases: {
                  main: {
                    Enabled: true,
                    Engine: 'Postgres',
                    Mode: 'Container',
                    DatabaseName: 'live-verbs-db',
                    AutoMigrate: 'on-start',
                    AutoSeed: 'on-empty',
                    RoleScoped: true,
                  },
                },
              },
            },
            null,
            2,
          ),
        );
        const appBundle = await generateDrizzleAppSpaceBundle({
          modelName: 'Order',
        });
        const wsDir = join(root, 'database', 'postgres');
        const appDir = join(wsDir, 'spaces', 'app');
        await Deno.mkdir(appDir, { recursive: true });
        await Deno.writeTextFile(
          join(wsDir, 'drizzle.config.ts'),
          generateDrizzleConfig({ configKey: 'main' }),
        );
        await Deno.writeTextFile(join(appDir, 'schema.ts'), appBundle.schemaTs);
        await Deno.writeTextFile(join(appDir, 'dto.ts'), appBundle.dtoTs);
        await Deno.writeTextFile(join(appDir, 'space.ts'), appBundle.spaceTs);
        await Deno.writeTextFile(
          join(appDir, 'migrations.generated.ts'),
          appBundle.migrationsTs,
        );
        await Deno.writeTextFile(
          join(appDir, 'snapshot.json'),
          appBundle.snapshotJson,
        );

        // 1. db plan -> exit 0, pending 0001_init
        const planRes = await runCli([
          'db',
          'plan',
          '--project-root',
          root,
          '--url',
          dbUrl,
          '--json',
        ]);
        assertEquals(planRes.code, 0, planRes.stderr);
        const planJson = parseSingleJsonStdout(planRes, 'db plan');
        assertEquals(planJson.ok, true);

        // 2. db migrate -> exit 0, applies app space, provisions scoped runtime role, runs AutoSeed (dev)
        const rtPass = 'w6_runtime_pass_secret_123';
        const migrateRes = await runCli(
          ['db', 'migrate', '--project-root', root, '--url', dbUrl, '--json'],
          {
            CI: undefined,
            NETSCRIPT_ENV: 'development',
            NETSCRIPT_DB_RUNTIME_PASSWORD: rtPass,
          },
        );
        assertEquals(migrateRes.code, 0, migrateRes.stderr);
        const migrateJson = parseSingleJsonStdout(migrateRes, 'db migrate');
        assertEquals(migrateJson.ok, true);

        // Verify scoped runtime role can authenticate and read seeded rows in app.orders
        const rtUrl = new URL(dbUrl);
        rtUrl.username = 'netscript_tenant_runtime';
        rtUrl.password = rtPass;
        const rtSpace = defineDbSpace('app', {
          schema: {},
          migrations: [],
          rls: { enabled: false },
        });
        const rtHandle = await defineDatabase({
          targets: { main: postgres({ connection: rtUrl.toString(), max: 1 }) },
          spaces: { main: [rtSpace] },
        }).connect();
        let rtCount = -1;
        let hasSeedOrder = false;
        try {
          const check = await rtHandle.spaces.app!.execute(async (d) => {
            const countRes = await d.execute(
              sql`SELECT count(*)::int AS cnt FROM "app"."orders"`,
            );
            const seedRes = await d.execute(
              sql`SELECT 1 AS ok FROM "app"."orders" WHERE "name" = 'Seed Order' LIMIT 1`,
            );
            return {
              cnt: Number((countRes.rows[0] as { cnt?: number })?.cnt ?? 0),
              hasSeed: seedRes.rows.length === 1,
            };
          });
          rtCount = check.cnt;
          hasSeedOrder = check.hasSeed;
        } finally {
          await rtHandle.close();
        }
        assertEquals(rtCount, 40);
        assertEquals(hasSeedOrder, true);

        // 3. AutoSeed CI / production / idempotency matrix
        const secondSeed = await runWorkspaceSeed({
          target: 'main',
          ownerUrl: dbUrl,
          tableName: 'orders',
          mode: 'on-empty',
          env: { CI: '', NETSCRIPT_ENV: 'development' },
        });
        assertEquals(secondSeed, {
          seeded: false,
          skippedReason: 'already_seeded',
          insertedRows: 0,
        });

        const ciSeed = await runWorkspaceSeed({
          target: 'main',
          ownerUrl: dbUrl,
          tableName: 'orders',
          mode: 'on-empty',
          env: { CI: 'true', NETSCRIPT_ENV: 'development' },
        });
        assertEquals(ciSeed, {
          seeded: false,
          skippedReason: 'ci',
          insertedRows: 0,
        });

        const prodSeed = await runWorkspaceSeed({
          target: 'main',
          ownerUrl: dbUrl,
          tableName: 'orders',
          mode: 'on-empty',
          env: { CI: '', NETSCRIPT_ENV: 'production' },
        });
        assertEquals(prodSeed, {
          seeded: false,
          skippedReason: 'production',
          insertedRows: 0,
        });

        // 4. db status & db check --live -> exit 0
        const statusRes = await runCli([
          'db',
          'status',
          '--project-root',
          root,
          '--url',
          dbUrl,
          '--json',
        ]);
        assertEquals(statusRes.code, 0, statusRes.stderr);
        parseSingleJsonStdout(statusRes, 'db status');

        const liveClean = await runCli([
          'db',
          'check',
          '--live',
          '--project-root',
          root,
          '--url',
          dbUrl,
          '--json',
        ]);
        assertEquals(
          liveClean.code,
          0,
          `${liveClean.stdout} ${liveClean.stderr}`,
        );
        const liveCleanJson = parseSingleJsonStdout(
          liveClean,
          'db check --live clean',
        );
        assertEquals(liveCleanJson.ok, true);

        // 5. Mutate live schema directly -> db check --live MUST exit 4 with changedSpaces: ['app']
        const adminSpace = defineDbSpace('app', {
          schema: {},
          migrations: [],
          rls: { enabled: false },
        });
        const ownerHandle = await defineDatabase({
          targets: { main: postgres({ connection: dbUrl, max: 1 }) },
          spaces: { main: [adminSpace] },
        }).connect();
        try {
          await ownerHandle.spaces.app!.execute(async (d) => {
            await d.execute(
              sql.raw(`ALTER TABLE "app"."orders" DROP COLUMN "status"`),
            );
          });
        } finally {
          await ownerHandle.close();
        }

        const liveDrift = await runCli([
          'db',
          'check',
          '--live',
          '--project-root',
          root,
          '--url',
          dbUrl,
          '--json',
        ]);
        assertEquals(
          liveDrift.code,
          4,
          `Expected exit 4 on live drift, got ${liveDrift.code}: ${liveDrift.stdout}`,
        );
        const liveDriftJson = parseSingleJsonStdout(
          liveDrift,
          'db check --live drift',
        );
        assertEquals(liveDriftJson.ok, false);
        assertEquals(
          (liveDriftJson.data as { changedSpaces?: string[] }).changedSpaces,
          ['app'],
        );

        // 6. db reset refuses CI=true and NETSCRIPT_ENV=production (exit 2), succeeds in dev
        for (const env of [{ CI: 'true' }, { NETSCRIPT_ENV: 'production' }]) {
          const resetDenied = await runCli(
            ['db', 'reset', '--project-root', root, '--url', dbUrl, '--json'],
            env,
          );
          assertEquals(
            resetDenied.code,
            2,
            `Expected exit 2 for db reset under ${JSON.stringify(env)}, got ${resetDenied.code}`,
          );
          assertEquals(
            parseSingleJsonStdout(resetDenied, 'db reset denied').code,
            'db.policy.denied',
          );
        }

        const resetRes = await runCli(
          [
            'db',
            'reset',
            '--project-root',
            root,
            '--url',
            dbUrl,
            '--json',
          ],
          { CI: undefined, NETSCRIPT_ENV: 'development' },
        );
        assertEquals(resetRes.code, 0, resetRes.stderr);
        parseSingleJsonStdout(resetRes, 'db reset');

        // Clear seed ledger + rows and prove explicit `db seed` STILL inserts 3 rows under CI=true + production (B5)
        const clearHandle = await defineDatabase({
          targets: { main: postgres({ connection: dbUrl, max: 1 }) },
          spaces: { main: [adminSpace] },
        }).connect();
        try {
          await clearHandle.spaces.app!.execute(async (d) => {
            await d.execute(sql.raw(`DELETE FROM "app"."orders"`));
            await d.execute(sql.raw(`DELETE FROM "app"."__ns_seeds"`));
          });
        } finally {
          await clearHandle.close();
        }
        const explicitSeedCiProd = await runCli(
          ['db', 'seed', '--project-root', root, '--url', dbUrl, '--json'],
          { CI: 'true', NETSCRIPT_ENV: 'production' },
        );
        assertEquals(
          explicitSeedCiProd.code,
          0,
          `${explicitSeedCiProd.stdout} ${explicitSeedCiProd.stderr}`,
        );
        const explicitSeedJson = parseSingleJsonStdout(
          explicitSeedCiProd,
          'db seed under CI=true + production',
        );
        assertEquals(
          (explicitSeedJson.data as { seeded?: boolean }).seeded,
          true,
        );
        assertEquals(
          (explicitSeedJson.data as { insertedRows?: number }).insertedRows,
          40,
        );

        const afterReset = await runCli([
          'db',
          'check',
          '--live',
          '--project-root',
          root,
          '--url',
          dbUrl,
          '--json',
        ]);
        assertEquals(afterReset.code, 0, afterReset.stdout);

        // 7. db doctor -> exit 0, PG 18 + runtime role NOSUPERUSER NOBYPASSRLS verified
        const doctorRes = await runCli([
          'db',
          'doctor',
          '--project-root',
          root,
          '--url',
          dbUrl,
          '--json',
        ]);
        assertEquals(
          doctorRes.code,
          0,
          `${doctorRes.stdout} ${doctorRes.stderr}`,
        );
        const doctorJson = parseSingleJsonStdout(doctorRes, 'db doctor');
        const doctorData = doctorJson.data as {
          pg18Compatible: boolean;
          runtimeRolePresent: boolean;
          runtimeRoleNoBypassRls: boolean;
        };
        assertEquals(doctorData.pg18Compatible, true);
        assertEquals(doctorData.runtimeRolePresent, true);
        assertEquals(doctorData.runtimeRoleNoBypassRls, true);

        // 8. db dto-emit -> exit 0, pure-Zod dto.ts with zero drizzle-orm imports
        const dtoRes = await runCli([
          'db',
          'dto-emit',
          '--project-root',
          root,
          '--json',
        ]);
        assertEquals(dtoRes.code, 0, dtoRes.stderr);
        parseSingleJsonStdout(dtoRes, 'db dto-emit');
        const dtoSource = await Deno.readTextFile(
          join(root, 'database', 'postgres', 'spaces', 'app', 'dto.ts'),
        );
        assertEquals(dtoSource.includes('drizzle-orm'), false);
        assertMatch(dtoSource, /z\.strictObject/);

        // 9. db push refuses CI=true with exit 2 (db.policy.denied)
        const pushCi = await runCli(
          ['db', 'push', '--project-root', root, '--url', dbUrl, '--json'],
          { CI: 'true', NETSCRIPT_ENV: 'development' },
        );
        assertEquals(
          pushCi.code,
          2,
          `Expected exit 2 for db push under CI=true, got ${pushCi.code}`,
        );
        const pushCiJson = parseSingleJsonStdout(pushCi, 'db push CI refusal');
        assertEquals(pushCiJson.code, 'db.policy.denied');

        // 10. plugin db emit --verify across all 4 first-party plugins -> exit 0
        for (const pluginName of ['auth', 'sagas', 'workers', 'triggers']) {
          const emitRes = await runCli([
            'plugin',
            'db',
            'emit',
            '--verify',
            '--plugin',
            join(REPO_ROOT, 'plugins', pluginName),
            '--json',
          ]);
          assertEquals(
            emitRes.code,
            0,
            `plugin ${pluginName}: ${emitRes.stdout} ${emitRes.stderr}`,
          );
          const emitJson = parseSingleJsonStdout(
            emitRes,
            `plugin db emit ${pluginName}`,
          );
          assertEquals(emitJson.ok, true);
        }
      } finally {
        await Deno.remove(root, { recursive: true });
      }
    });
  },
});

Deno.test({
  name:
    'W6 live PG 18: real 0.0.x Prisma -> W5 Drizzle db adopt (CHECK preflight, interactive decline, column-exact reconciliation, matchesCatalog parity, idempotent resume)',
  ignore: !BASE_PG_URL,
  async fn() {
    await withScratchDatabase(BASE_PG_URL!, 'w6_adopt', async (dbUrl) => {
      const root = await Deno.makeTempDir({ prefix: 'w6-live-adopt-' });
      const pubSpace = defineDbSpace('ns_test_adopt', {
        schema: {},
        migrations: [],
        rls: { enabled: false },
      });
      try {
        // Prepare legacy Prisma workspace files + appsettings.json
        await Deno.mkdir(join(root, 'database', 'postgres', 'schema'), {
          recursive: true,
        });
        await Deno.writeTextFile(
          join(root, 'appsettings.json'),
          JSON.stringify(
            {
              NetScript: {
                Name: 'legacy-adopt',
                Version: '1.0.0',
                PrimaryDatabase: 'main',
                Databases: {
                  main: {
                    Engine: 'Postgres',
                    Mode: 'Container',
                    DatabaseName: 'legacy-adopt-db',
                  },
                },
                Tools: {
                  'prisma-studio': {
                    Enabled: true,
                    TaskName: 'db:studio',
                    Database: 'main',
                  },
                },
              },
            },
            null,
            2,
          ),
        );
        await Deno.writeTextFile(
          join(root, 'database', 'postgres', 'schema', 'app.prisma'),
          `
enum InvoiceState {
  DRAFT
  PAID
}

model Invoice {
  id        String       @id @default(cuid())
  total     Decimal      @db.Decimal(12, 2)
  state     InvoiceState @default(DRAFT)
  issuedAt  DateTime     @default(now()) @map("issued_at") @db.Timestamptz(3)
  updatedAt DateTime     @updatedAt @map("updated_at") @db.Timestamptz(3)
  @@map("invoices")
}
`,
        );

        // Populate all 18 legacy 0.0.x Prisma tables in public + realistic rows + 1 CHECK violation
        const owner = await defineDatabase({
          targets: { main: postgres({ connection: dbUrl, max: 1 }) },
          spaces: { main: [pubSpace] },
        }).connect();
        try {
          await owner.spaces.ns_test_adopt!.execute(async (d) => {
            for (const stmt of LEGACY_PRISMA_PLUGIN_DDL) {
              await d.execute(sql.raw(stmt));
            }
            // User application enum + table in public matching app.prisma
            await d.execute(
              sql.raw(
                `CREATE TYPE "public"."InvoiceState" AS ENUM ('DRAFT', 'PAID')`,
              ),
            );
            await d.execute(sql.raw(`
              CREATE TABLE "public"."invoices" (
                "id" varchar(191) PRIMARY KEY NOT NULL,
                "total" numeric(12, 2) NOT NULL,
                "state" "public"."InvoiceState" DEFAULT 'DRAFT' NOT NULL,
                "issued_at" timestamptz(3) DEFAULT now() NOT NULL,
                "updated_at" timestamptz(3) DEFAULT now() NOT NULL
              )
            `));
            // Insert legacy rows across all 4 plugins
            await d.execute(sql.raw(`
              INSERT INTO "public"."auth_users" ("id", "name", "email", "updated_at")
              VALUES ('usr_1', 'Ada Lovelace', 'ada@example.com', TIMESTAMP '2026-01-15 10:00:00.123')
            `));
            await d.execute(sql.raw(`
              INSERT INTO "public"."saga_definitions" ("name", "display_name", "tags", "updated_at")
              VALUES ('OrderSaga', 'Order Saga', NULL, TIMESTAMP '2026-01-15 10:00:00.000')
            `));
            // Intentional CHECK violation for preflight test
            await d.execute(sql.raw(`
              INSERT INTO "public"."saga_instances" ("id", "saga_name", "correlation_id", "status", "state", "updated_at")
              VALUES ('si_1', 'OrderSaga', 'corr_1', 'bogus_status', '{}'::jsonb, TIMESTAMP '2026-01-15 10:00:00.000')
            `));
            await d.execute(sql.raw(`
              INSERT INTO "public"."job_definitions" ("id", "name", "tags", "updated_at")
              VALUES ('export-job', 'Export Job', NULL, TIMESTAMP '2026-01-15 10:00:00.000')
            `));
            await d.execute(sql.raw(`
              INSERT INTO "public"."job_execution_history" (
                "id", "job_id", "status", "triggered_by", "triggered_at",
                "started_at", "completed_at", "exit_code", "duration",
                "worker_id", "attempt", "payload", "correlation_id", "archived_at"
              ) VALUES (
                '11111111-2222-3333-4444-555555555555',
                'export-job', 'completed', 'schedule',
                TIMESTAMP '2026-01-15 12:00:00.250',
                TIMESTAMP '2026-01-15 12:00:01.000',
                TIMESTAMP '2026-01-15 12:00:05.500',
                0, 4500, 'worker-alpha', 2, '{"batch":7}'::jsonb, 'corr-job-1',
                TIMESTAMP '2026-01-15 12:01:00.000'
              )
            `));
            await d.execute(sql.raw(`
              INSERT INTO "public"."trigger_events" (
                "id", "trigger_id", "trigger_type", "status", "payload", "created_at", "updated_at"
              ) VALUES (
                'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
                'webhook-1', 'webhook', 'completed', '{"ok":true}'::jsonb,
                TIMESTAMP '2026-01-15 12:34:56.789',
                TIMESTAMP '2026-01-15 12:34:57.000'
              )
            `));
            await d.execute(sql.raw(`
              INSERT INTO "public"."trigger_definitions" ("id", "name", "type", "tags", "updated_at")
              VALUES ('webhook-1', 'Webhook 1', 'webhook', NULL, TIMESTAMP '2026-01-15 12:34:56.000')
            `));
            await d.execute(sql.raw(`
              INSERT INTO "public"."netscript_command_outbox" (
                "id", "execution_id", "command_name", "command_version", "destination", "topic",
                "payload_json", "dedupe_key", "correlation_id", "available_at"
              ) VALUES (
                'msg_1', 'exec_1', 'OrderSaga', 1, 'workers', 'order', '{}', 'dedupe_1', 'corr_1',
                TIMESTAMP '2026-01-15 12:00:00.000'
              )
            `));
          });
        } finally {
          await owner.close();
        }

        // 1. CHECK constraint violation -> db adopt --yes exits 2, ZERO mutations
        const checkFail = await runCli([
          'db',
          'adopt',
          '--project-root',
          root,
          '--url',
          dbUrl,
          '--yes',
          '--json',
        ]);
        assertEquals(
          checkFail.code,
          2,
          `Expected exit 2 on CHECK violation, got ${checkFail.code}: ${checkFail.stdout}`,
        );
        const checkFailJson = parseSingleJsonStdout(
          checkFail,
          'db adopt CHECK failure',
        );
        assertEquals(checkFailJson.ok, false);

        // Verify zero mutations (ns_auth schema does NOT exist yet, auth_users still in public)
        const verifyClean = await defineDatabase({
          targets: { main: postgres({ connection: dbUrl, max: 1 }) },
          spaces: { main: [pubSpace] },
        }).connect();
        let preAdoptNsCount = -1;
        try {
          preAdoptNsCount = await verifyClean.spaces.ns_test_adopt!.execute(
            async (d) => {
              const nsRes = await d.execute(
                sql`SELECT nspname FROM pg_catalog.pg_namespace WHERE nspname IN ('ns_auth', 'ns_sagas', 'ns_workers', 'ns_triggers')`,
              );
              // Fix the bogus status row for the next checks
              await d.execute(
                sql.raw(
                  `UPDATE "public"."saga_instances" SET "status" = 'running' WHERE "id" = 'si_1'`,
                ),
              );
              return nsRes.rows.length;
            },
          );
        } finally {
          await verifyClean.close();
        }
        assertEquals(preAdoptNsCount, 0);

        // 2. Interactive confirmation decline -> exit 3, ZERO mutations
        const declined = await adoptPrismaDatabase(
          { projectRoot: root, target: 'main', ownerUrl: dbUrl, yes: false },
          {
            preflight: preflightAdoptDatabase,
            executeSpaces: executeAdoptSpaces,
            cutoverWorkspace: performAdoptWorkspaceCutover,
            confirm: () => Promise.resolve(false),
          },
        );
        assertEquals(declined.exitCode, 3);
        assertEquals(declined.stage, 'aborted');

        // 3. Full db adopt --yes --json -> exit 0
        const adopted = await runCli([
          'db',
          'adopt',
          '--project-root',
          root,
          '--url',
          dbUrl,
          '--yes',
          '--json',
        ]);
        assertEquals(adopted.code, 0, `${adopted.stdout} ${adopted.stderr}`);
        const adoptedJson = parseSingleJsonStdout(adopted, 'db adopt --yes');
        assertEquals(adoptedJson.ok, true);
        const adoptedData = adoptedJson as {
          execution: { adoptedSpaces: string[]; skippedSpaces: string[] };
        };
        assertEquals(adoptedData.execution.adoptedSpaces, [
          'ns_auth',
          'ns_sagas',
          'ns_workers',
          'ns_triggers',
        ]);
        assertEquals(adoptedData.execution.skippedSpaces, []);

        // 4. Inspect post-adopt database state (reconciled records, timestamps, tags, W5-only tables)
        const post = await defineDatabase({
          targets: { main: postgres({ connection: dbUrl, max: 1 }) },
          spaces: { main: [pubSpace] },
        }).connect();
        let postState: {
          jehRow: {
            id: string;
            topic: string;
            concept: string;
            record: Record<string, unknown>;
          };
          teRow: {
            id: string;
            detected_utc: string;
            created_utc: string;
          };
          sdRow: { tags: string[] };
          w5TableNames: string[];
        };
        try {
          postState = await post.spaces.ns_test_adopt!.execute(async (d) => {
            // job_execution_history: 14 cols, legacy 5 dropped, record matches RuntimeRegistryExecutionRecord
            const jehRow = (
              await d.execute(
                sql.raw(
                  `SELECT "id", "topic", "concept", "record" FROM "ns_workers"."job_execution_history"`,
                ),
              )
            ).rows[0] as {
              id: string;
              topic: string;
              concept: string;
              record: Record<string, unknown>;
            };

            // trigger_events: detected_at matches created_at UTC with zero timezone double-shift
            const teRow = (
              await d.execute(
                sql.raw(`
                  SELECT "id",
                         to_char("detected_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS detected_utc,
                         to_char("created_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_utc
                    FROM "ns_triggers"."trigger_events"
                `),
              )
            ).rows[0] as {
              id: string;
              detected_utc: string;
              created_utc: string;
            };

            // tags backfilled NULL -> '{}'
            const sdRow = (
              await d.execute(
                sql.raw(
                  `SELECT "tags" FROM "ns_sagas"."saga_definitions" WHERE "name" = 'OrderSaga'`,
                ),
              )
            ).rows[0] as { tags: string[] };

            // W5-only tables created fresh
            const w5Tables = await d.execute(sql`
              SELECT n.nspname || '.' || c.relname AS fq
                FROM pg_catalog.pg_class c
                JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
               WHERE (n.nspname = 'ns_workers' AND c.relname = 'worker_idempotency')
                  OR (n.nspname = 'ns_triggers' AND c.relname IN ('trigger_idempotency', 'trigger_dlq'))
               ORDER BY fq
            `);
            return {
              jehRow,
              teRow,
              sdRow,
              w5TableNames: w5Tables.rows.map((r) => String((r as { fq: string }).fq)),
            };
          });
        } finally {
          await post.close();
        }
        assertEquals(postState.jehRow.id, '11111111-2222-3333-4444-555555555555');
        assertEquals(postState.jehRow.topic, 'default');
        assertEquals(postState.jehRow.concept, 'job');
        assertEquals(postState.jehRow.record.workerId, 'worker-alpha');
        assertEquals(postState.jehRow.record.attempt, 2);
        assertEquals(postState.jehRow.record.maxAttempts, 3);
        assertEquals(postState.jehRow.record.correlationId, 'corr-job-1');
        assertEquals(postState.jehRow.record.payload, { batch: 7 });
        assertEquals(postState.jehRow.record.triggeredAt, '2026-01-15T12:00:00.250Z');
        assertEquals(postState.jehRow.record.archivedAt, '2026-01-15T12:01:00.000Z');
        assertEquals(postState.teRow.id, 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee');
        assertEquals(postState.teRow.detected_utc, '2026-01-15T12:34:56.789Z');
        assertEquals(postState.teRow.created_utc, '2026-01-15T12:34:56.789Z');
        assertEquals(postState.sdRow.tags, []);
        assertEquals(postState.w5TableNames, [
          'ns_triggers.trigger_dlq',
          'ns_triggers.trigger_idempotency',
          'ns_workers.worker_idempotency',
        ]);

        // 5. Phase 2 runnable workspace cutover verified (mod.ts, deno.json, scripts, spaces/public/*, .prisma removed)
        for (
          const relPath of [
            'database/registry.ts',
            'database/mod.ts',
            'database/postgres/deno.json',
            'database/postgres/mod.ts',
            'database/postgres/drizzle.config.ts',
            'database/postgres/scripts/migrate.ts',
            'database/postgres/scripts/seed.ts',
            'database/postgres/spaces/public/space.ts',
            'database/postgres/spaces/public/migrations.generated.ts',
            'database/postgres/spaces/public/schema.ts',
            'database/postgres/spaces/public/dto.ts',
            'database/postgres/spaces/public/snapshot.json',
          ]
        ) {
          const st = await Deno.stat(join(root, relPath));
          assert(st.isFile, `Expected adopted workspace file ${relPath}`);
        }
        const prismaRemoved = await Deno.stat(
          join(root, 'database/postgres/schema/app.prisma'),
        )
          .then(() => false)
          .catch(() => true);
        assertEquals(
          prismaRemoved,
          true,
          'Legacy .prisma file must be removed after adopt',
        );
        const pubDto = await Deno.readTextFile(
          join(root, 'database', 'postgres', 'spaces', 'public', 'dto.ts'),
        );
        assertEquals(pubDto.includes('drizzle-orm'), false);
        const pubSchema = await Deno.readTextFile(
          join(root, 'database', 'postgres', 'spaces', 'public', 'schema.ts'),
        );
        assertEquals(pubSchema.includes('pgSchema("public")'), false);
        assertMatch(pubSchema, /pgTable\(["']invoices["']/);
        assertMatch(
          pubSchema,
          /numeric\(["']total["'],\s*\{\s*precision:\s*12,\s*scale:\s*2\s*\}\)/,
        );
        assertMatch(pubSchema, /\$onUpdate\(/);
        const resolvedPgCore = import.meta.resolve('drizzle-orm/pg-core');
        const runnablePubSchema = pubSchema.replace(
          "'drizzle-orm/pg-core'",
          JSON.stringify(resolvedPgCore),
        );
        const importedSchema = await import(
          `data:application/typescript;base64,${btoa(runnablePubSchema)}`
        );
        assert(
          importedSchema.invoice,
          'Adopted public schema must import cleanly on drizzle-orm rc.6',
        );
        const updatedSettings = JSON.parse(
          await Deno.readTextFile(join(root, 'appsettings.json')),
        ) as {
          NetScript: { Tools?: Record<string, unknown> };
        };
        assertEquals(
          updatedSettings.NetScript.Tools?.['prisma-studio'],
          undefined,
        );

        // 6. Live db check --live across ALL 4 adopted plugin spaces -> exit 0 (100% matchesCatalog parity!)
        const parityCheck = await runCli([
          'db',
          'check',
          '--live',
          '--project-root',
          root,
          '--url',
          dbUrl,
          '--include-plugin-space',
          'ns_auth',
          '--include-plugin-space',
          'ns_sagas',
          '--include-plugin-space',
          'ns_workers',
          '--include-plugin-space',
          'ns_triggers',
          '--json',
        ]);
        assertEquals(
          parityCheck.code,
          0,
          `Expected 100% matchesCatalog parity after db adopt, got exit ${parityCheck.code}: ${parityCheck.stdout} ${parityCheck.stderr}`,
        );
        const parityJson = parseSingleJsonStdout(
          parityCheck,
          'db check --live post-adopt parity',
        );
        assertEquals(parityJson.ok, true);

        // The moved outbox serves the recovery relay, so adoption ran every saga migration.
        await using commands = createPostgresCommandClient({ connectionString: dbUrl });
        const relay = createPostgresCommandOutboxRelayStore(commands.transactions, {
          transactionTimeoutMs: 5000,
          schema: 'ns_sagas',
          recovery: true,
          root: commands.root,
        });
        const signal = AbortSignal.timeout(10_000);
        assertEquals((await relay.nextDue(null, signal)).deliveryInMs, 0);
        const claimed = await relay.claimDue(
          { limit: 8, leaseMs: 5000, claimToken: 'adopted', maxRecoveries: 3 },
          signal,
        );
        assertEquals(claimed.map(({ id }) => id), ['msg_1']);

        // 7. Re-run db adopt --yes --json -> exit 0, all 4 spaces idempotently skipped!
        const resumed = await runCli([
          'db',
          'adopt',
          '--project-root',
          root,
          '--url',
          dbUrl,
          '--yes',
          '--json',
        ]);
        assertEquals(resumed.code, 0, `${resumed.stdout} ${resumed.stderr}`);
        const resumedJson = parseSingleJsonStdout(
          resumed,
          'db adopt idempotent resume',
        );
        const resumedData = resumedJson as {
          execution: { adoptedSpaces: string[]; skippedSpaces: string[] };
        };
        assertEquals(resumedData.execution.adoptedSpaces, []);
        assertEquals(resumedData.execution.skippedSpaces, [
          'ns_auth',
          'ns_sagas',
          'ns_workers',
          'ns_triggers',
        ]);
      } finally {
        await Deno.remove(root, { recursive: true });
      }
    });
  },
});

Deno.test({
  name:
    'Live PG 18 plugin space composition: sagas + triggers migrate, RoleScoped DML, runtime db.spaces mounting, and plugin remove cleanup',
  ignore: !BASE_PG_URL,
  async fn() {
    const devCliBin = join(REPO_ROOT, 'packages', 'cli', 'bin', 'netscript-dev.ts');
    const runDevCli = async (
      args: readonly string[],
      cwd: string,
      env: Readonly<Record<string, string | undefined>> = {},
    ): Promise<CliRunResult> => {
      const mergedEnv: Record<string, string> = {};
      for (const [k, v] of Object.entries(Deno.env.toObject())) {
        mergedEnv[k] = v;
      }
      for (const [k, v] of Object.entries(env)) {
        if (v === undefined) delete mergedEnv[k];
        else mergedEnv[k] = v;
      }
      const started = performance.now();
      const out = await new Deno.Command(Deno.execPath(), {
        args: ['run', '--allow-all', '--unstable-kv', devCliBin, ...args],
        cwd,
        env: mergedEnv,
        clearEnv: true,
        stdout: 'piped',
        stderr: 'piped',
      }).output();
      return {
        code: out.code,
        stdout: new TextDecoder().decode(out.stdout),
        stderr: new TextDecoder().decode(out.stderr),
        durationMs: performance.now() - started,
      };
    };

    await withScratchDatabase(BASE_PG_URL!, 'w9b_plugins', async (dbUrl) => {
      const parent = join(REPO_ROOT, '.llm', 'tmp', `w9b-plugins-${crypto.randomUUID()}`);
      await Deno.mkdir(parent, { recursive: true });
      const root = join(parent, 'plugin-live-demo');
      try {
        // 1. Scaffold default Drizzle PG 18 project from local sources
        const initRes = await runDevCli(
          [
            'init',
            'plugin-live-demo',
            '--db',
            'postgres',
            '--service',
            '--service-name',
            'orders',
            '--model-name',
            'Order',
            '--ci',
            '--yes',
            '--no-git',
            '--path',
            parent,
          ],
          REPO_ROOT,
        );
        assertEquals(initRes.code, 0, `${initRes.stdout}\n${initRes.stderr}`);

        // 2. Install streams, workers, sagas (--saga-store-backend database), and triggers
        for (
          const installArgs of [
            ['plugin', 'install', 'streams', '--no-samples', '--project-root', root],
            ['plugin', 'install', 'workers', '--no-samples', '--project-root', root],
            [
              'plugin',
              'install',
              'sagas',
              '--saga-store-backend',
              'database',
              '--no-samples',
              '--project-root',
              root,
            ],
            ['plugin', 'install', 'triggers', '--no-samples', '--project-root', root],
          ]
        ) {
          const res = await runDevCli(installArgs, root);
          assertEquals(
            res.code,
            0,
            `${installArgs.join(' ')} failed:\n${res.stdout}\n${res.stderr}`,
          );
        }

        const registrySrc = await Deno.readTextFile(
          join(root, 'database', 'postgres', 'spaces', 'registry.generated.ts'),
        );
        assert(registrySrc.includes('./ns_sagas/space.generated.ts'));
        assert(registrySrc.includes('./ns_triggers/space.generated.ts'));
        assert(registrySrc.includes('./ns_workers/space.generated.ts'));

        // 3. Execute generated scripts/migrate.ts with RoleScoped & AutoSeed against live PG 18
        const rtPass = 'w9b_plugin_runtime_pass_456';
        const migrateOut = await new Deno.Command(Deno.execPath(), {
          args: ['run', '-A', './scripts/migrate.ts', '--target', 'main'],
          cwd: join(root, 'database', 'postgres'),
          env: {
            ...Deno.env.toObject(),
            CI: '',
            NETSCRIPT_ENV: 'development',
            NETSCRIPT_DB_TARGET: 'main',
            NETSCRIPT_DB_ROLE_SCOPED: 'true',
            NETSCRIPT_DB_RUNTIME_PASSWORD: rtPass,
            NETSCRIPT_DB_AUTO_SEED: 'on-empty',
            ConnectionStrings__main: dbUrl,
            DATABASE_URL: dbUrl,
          },
          stdout: 'piped',
          stderr: 'piped',
        }).output();
        const migrateStderr = new TextDecoder().decode(migrateOut.stderr);
        assertEquals(migrateOut.code, 0, migrateStderr);

        // 4. Probe generated database/mod.ts mounted spaces + netscript_tenant_runtime DML!
        const rtUrl = new URL(dbUrl);
        rtUrl.username = 'netscript_tenant_runtime';
        rtUrl.password = rtPass;
        const probePath = join(root, 'database', 'postgres', 'probe-runtime-spaces.ts');
        await Deno.writeTextFile(
          probePath,
          `import { sql } from 'drizzle-orm';
import { database } from '../mod.ts';

const handle = await database.connect();
try {
  const spaceKeys = Object.keys(handle.spaces).sort();
  const appCount = await handle.spaces.app.execute(async (d) => {
    const res = await d.execute(sql\`SELECT count(*)::int AS cnt FROM "app"."orders"\`);
    return Number((res.rows[0] as { cnt?: number })?.cnt ?? 0);
  });
  // Verify netscript_tenant_runtime has DML rights inside ns_sagas and ns_triggers
  const sagaName = 'live-order-saga-dml';
  await handle.spaces.ns_sagas.execute(async (d) => {
    await d.execute(sql\`
      INSERT INTO "ns_sagas"."saga_definitions" ("name", "display_name", "description", "tags")
      VALUES (\${sagaName}, 'Live Order Saga', 'live check', ARRAY['live'])
    \`);
    const found = await d.execute(
      sql\`SELECT "display_name" FROM "ns_sagas"."saga_definitions" WHERE "name" = \${sagaName}\`,
    );
    if (found.rows.length !== 1) throw new Error('Expected inserted saga definition row');
    await d.execute(sql\`DELETE FROM "ns_sagas"."saga_definitions" WHERE "name" = \${sagaName}\`);
  });
  const triggerId = 'trig-live-dml-1';
  await handle.spaces.ns_triggers.execute(async (d) => {
    await d.execute(sql\`
      INSERT INTO "ns_triggers"."trigger_definitions" ("id", "name", "type", "config")
      VALUES (\${triggerId}, 'LiveWebhook', 'webhook', '{}'::jsonb)
    \`);
    const found = await d.execute(
      sql\`SELECT "name" FROM "ns_triggers"."trigger_definitions" WHERE "id" = \${triggerId}\`,
    );
    if (found.rows.length !== 1) throw new Error('Expected inserted trigger definition row');
    await d.execute(sql\`DELETE FROM "ns_triggers"."trigger_definitions" WHERE "id" = \${triggerId}\`);
  });
  console.log(JSON.stringify({ spaceKeys, appCount, dmlOk: true }));
} finally {
  await handle.close();
}
`,
        );
        const probeOut = await new Deno.Command(Deno.execPath(), {
          args: ['run', '-A', probePath],
          cwd: join(root, 'database', 'postgres'),
          env: {
            ...Deno.env.toObject(),
            ConnectionStrings__main: rtUrl.toString(),
          },
          stdout: 'piped',
          stderr: 'piped',
        }).output();
        const probeStdout = new TextDecoder().decode(probeOut.stdout).trim();
        const probeStderr = new TextDecoder().decode(probeOut.stderr);
        assertEquals(probeOut.code, 0, `${probeStdout}\n${probeStderr}`);
        const probeData = JSON.parse(probeStdout) as {
          spaceKeys: string[];
          appCount: number;
          dmlOk: boolean;
        };
        assertEquals(probeData.dmlOk, true);
        assertEquals(probeData.appCount, 40);
        assertEquals(probeData.spaceKeys, ['app', 'ns_sagas', 'ns_triggers', 'ns_workers']);

        // 5. Remove sagas plugin and verify space directory + registry.generated.ts cleanup
        const removeRes = await runDevCli(
          ['plugin', 'remove', 'sagas', '--project-root', root],
          root,
        );
        assertEquals(removeRes.code, 0, `${removeRes.stdout}\n${removeRes.stderr}`);
        const sagasDirGone = await Deno.stat(
          join(root, 'database', 'postgres', 'spaces', 'ns_sagas'),
        ).then(() => false).catch(() => true);
        assertEquals(sagasDirGone, true, 'ns_sagas space directory must be removed');
        const registryAfter = await Deno.readTextFile(
          join(root, 'database', 'postgres', 'spaces', 'registry.generated.ts'),
        );
        assertEquals(registryAfter.includes('ns_sagas'), false);
        assert(registryAfter.includes('./ns_triggers/space.generated.ts'));
        assert(registryAfter.includes('./ns_workers/space.generated.ts'));
      } finally {
        await Deno.remove(parent, { recursive: true });
      }
    });
  },
});

Deno.test({
  name:
    'W6 live PG 18 (#3342): roles provision before tenantIsolation DDL, CDC grants narrow to publication tables, non-superuser owner re-provisions cleanly with warnings, and db doctor checks cdcRoleBypassRls + rds_replication',
  ignore: !BASE_PG_URL,
  async fn() {
    await withScratchDatabase(BASE_PG_URL!, 'w6_3342', async (dbUrl, dbName) => {
      const suffix = crypto.randomUUID().replaceAll('-', '').slice(0, 8);
      const managedOwner = `ns_mowner_${suffix}`;
      const managedPass = `mpass_${suffix}`;
      const rtRole = `ns_rt_${suffix}`;
      const cdcRole = `ns_cdc_${suffix}`;
      const rtPass = `rpass_${suffix}`;
      const cdcPass = `cpass_${suffix}`;
      const tmpRoot = await Deno.makeTempDir({ prefix: 'ns-w6-3342-' });

      const adminSpace = defineDbSpace('ns_admin', {
        schema: {},
        migrations: [],
        rls: { enabled: false },
      });
      const admin = await defineDatabase({
        targets: { admin: postgres({ connection: dbUrl, max: 1 }) },
        spaces: { admin: [adminSpace] },
      }).connect();

      try {
        // 1. Fresh-DB tenantIsolation migration (CREATE POLICY ... TO netscript_app_tenant)
        //    succeeds when roles are provisioned BEFORE port.apply(plan) via runDrizzleDbOperation!
        const rlsSql = [
          `CREATE SCHEMA IF NOT EXISTS "billing";`,
          `CREATE TABLE "billing"."invoices" (
            "tenant_id" uuid NOT NULL,
            "id" text NOT NULL,
            PRIMARY KEY ("tenant_id", "id")
          );`,
          `ALTER TABLE "billing"."invoices" ENABLE ROW LEVEL SECURITY;`,
          `ALTER TABLE "billing"."invoices" FORCE ROW LEVEL SECURITY;`,
          `CREATE POLICY "ns_tenant_isolation" ON "billing"."invoices" AS PERMISSIVE FOR ALL TO "netscript_app_tenant"
            USING ("tenant_id" = pg_catalog.current_setting('netscript.tenant_id', true)::uuid)
            WITH CHECK ("tenant_id" = pg_catalog.current_setting('netscript.tenant_id', true)::uuid);`,
          `CREATE TABLE "billing"."private_audit" ("id" text PRIMARY KEY);`,
        ].join('\n');
        const rlsDigest = await migrationDigest(rlsSql);
        const wsDir = join(tmpRoot, 'database', 'postgres');
        const billingDir = join(wsDir, 'spaces', 'billing');
        await Deno.mkdir(billingDir, { recursive: true });
        await Deno.writeTextFile(
          join(billingDir, 'migrations.generated.ts'),
          `import type { SpaceMigration } from '@netscript/database-drizzle';
export const migrations: readonly SpaceMigration[] = ${
            JSON.stringify([{ id: '0001_billing_rls', sql: rlsSql, digest: rlsDigest }], null, 2)
          };
`,
        );
        await Deno.writeTextFile(
          join(billingDir, 'space.ts'),
          `import { defineDbSpace } from '@netscript/database-drizzle';
import { migrations } from './migrations.generated.ts';
export const billingSpace = defineDbSpace('billing', {
  schema: {},
  migrations,
  rls: { enabled: true },
});
`,
        );
        await Deno.writeTextFile(
          join(wsDir, 'spaces', 'registry.generated.ts'),
          `import { billingSpace } from './billing/space.ts';
export const registeredSpaces = [billingSpace] as const;
`,
        );

        // Verify roles provision BEFORE migrations on a fresh DB (order proof: beforeApply precedes migrate apply):
        const orderTrace: string[] = [];
        const opRes = await runDrizzleDbOperation(
          {
            verb: 'migrate',
            projectRoot: tmpRoot,
            target: 'main',
            engine: 'postgres',
            workspaceDir: wsDir,
            roleScoped: true,
            runtimePassword: rtPass,
            cdcPassword: cdcPass,
            connectionUrl: dbUrl,
            env: {},
          },
          {
            plan: () => Promise.resolve({}),
            generate: () => Promise.resolve({ status: 'no_changes' }),
            migrate: async (input) => {
              const res = await runDrizzleMigrate({
                ...input,
                beforeApply: async () => {
                  await input.beforeApply?.();
                  orderTrace.push('beforeApply');
                },
              });
              orderTrace.push('applied');
              return res;
            },
            reset: () => Promise.resolve({ schemas: [] }),
            push: () => Promise.resolve({ status: 'no_changes' }),
            check: () => Promise.resolve({ ok: true, exitCode: 0 }),
            pull: () => Promise.resolve({ status: 'no_changes' }),
            dtoEmit: () => Promise.resolve({}),
            provisionRoles: async (input) => {
              orderTrace.push(`provision:${input.phase ?? 'all'}`);
              await provisionScopedRoles({
                ...input,
                runtimeRole: rtRole,
                cdcRole,
              });
            },
            seed: () => Promise.resolve({}),
            doctor: diagnoseDrizzleTarget,
            startPgWeb: () => Promise.resolve({ exitCode: 0, message: '' }),
          },
        );
        assertEquals(opRes.ok, true);
        assertEquals(orderTrace, ['provision:roles', 'beforeApply', 'applied', 'provision:grants']);

        // 2. Publication-only SELECT grant narrowing & revocation of legacy blanket SELECT grants!
        await admin.spaces.ns_admin!.execute(async (d) => {
          await d.execute(
            sql.raw(`CREATE PUBLICATION "ns_pub_billing_${suffix}" FOR TABLE "billing"."invoices"`),
          );
          // Simulate a beta.1 blanket grant that should be revoked by provisionScopedRoles:
          await d.execute(
            sql.raw(`GRANT SELECT ON ALL TABLES IN SCHEMA "billing" TO "${cdcRole}"`),
          );
        });

        await provisionScopedRoles({
          target: 'main',
          ownerUrl: dbUrl,
          schemas: ['billing'],
          runtimeRole: rtRole,
          runtimePassword: rtPass,
          cdcRole,
          cdcPassword: cdcPass,
        });

        await admin.spaces.ns_admin!.execute(async (d) => {
          const privs = await d.execute(
            sql.raw(`
              SELECT
                pg_catalog.has_table_privilege('${cdcRole}', 'billing.invoices', 'SELECT') AS pub_sel,
                pg_catalog.has_table_privilege('${cdcRole}', 'billing.private_audit', 'SELECT') AS priv_sel
            `),
          );
          const row = privs.rows[0] as { pub_sel: boolean; priv_sel: boolean };
          assertEquals(row.pub_sel, true, 'published table must grant SELECT to cdcRole');
          assertEquals(row.priv_sel, false, 'unpublished table must NOT grant SELECT to cdcRole');
        });

        // 3. db doctor reports cdcRoleBypassRls accurately and warns when BYPASSRLS or published SELECT is absent
        const docOk = await diagnoseDrizzleTarget({
          target: 'main',
          ownerUrl: dbUrl,
          roleScopedExpected: true,
          cdcRoleExpected: true,
          runtimeRole: rtRole,
          cdcRole,
        });
        if (docOk.walLevel === 'logical') {
          assertEquals(docOk.ok, true);
        } else {
          assert(
            docOk.issues.length === 1 && docOk.issues[0]!.includes('wal_level'),
            `expected only wal_level issue on non-logical server, got ${JSON.stringify(docOk)}`,
          );
        }
        assertEquals(docOk.cdcRolePresent, true);
        assertEquals(docOk.cdcRoleReplication, true);
        assertEquals(docOk.cdcRoleBypassRls, true);
        assertEquals(docOk.warnings, undefined);

        // 3a. Published table added after migrate without SELECT triggers db doctor warning (M3)
        await admin.spaces.ns_admin!.execute(async (d) => {
          await d.execute(
            sql.raw(
              `ALTER PUBLICATION "ns_pub_billing_${suffix}" ADD TABLE "billing"."private_audit"`,
            ),
          );
        });
        const docMissingSel = await diagnoseDrizzleTarget({
          target: 'main',
          ownerUrl: dbUrl,
          roleScopedExpected: true,
          cdcRoleExpected: true,
          runtimeRole: rtRole,
          cdcRole,
        });
        assert(
          (docMissingSel.warnings ?? []).some((w) => w.includes('billing.private_audit')),
          `expected missing SELECT warning for billing.private_audit, got ${
            JSON.stringify(docMissingSel)
          }`,
        );
        await admin.spaces.ns_admin!.execute(async (d) => {
          await d.execute(
            sql.raw(
              `ALTER PUBLICATION "ns_pub_billing_${suffix}" DROP TABLE "billing"."private_audit"`,
            ),
          );
        });

        await admin.spaces.ns_admin!.execute(async (d) => {
          await d.execute(sql.raw(`ALTER ROLE "${cdcRole}" NOBYPASSRLS`));
        });
        const docNoBypass = await diagnoseDrizzleTarget({
          target: 'main',
          ownerUrl: dbUrl,
          roleScopedExpected: true,
          cdcRoleExpected: true,
          runtimeRole: rtRole,
          cdcRole,
        });
        assertEquals(docNoBypass.cdcRoleBypassRls, false);
        assert(
          (docNoBypass.warnings ?? []).some((w) => w.includes('BYPASSRLS')),
          `expected BYPASSRLS warning in doctor output, got ${JSON.stringify(docNoBypass)}`,
        );

        // 3b. db doctor recognizes AWS RDS rds_replication membership when rolreplication is false
        let createdRdsRepl = false;
        try {
          await admin.spaces.ns_admin!.execute(async (d) => {
            const existsRes = await d.execute(
              sql`SELECT 1 AS ok FROM pg_catalog.pg_roles WHERE rolname = 'rds_replication'`,
            );
            if (existsRes.rows.length === 0) {
              await d.execute(sql.raw(`CREATE ROLE "rds_replication" NOLOGIN`));
              createdRdsRepl = true;
            }
            await d.execute(sql.raw(`ALTER ROLE "${cdcRole}" NOREPLICATION`));
            await d.execute(
              sql.raw(`GRANT "rds_replication" TO "${cdcRole}" WITH INHERIT TRUE`),
            );
          });
          const docRds = await diagnoseDrizzleTarget({
            target: 'main',
            ownerUrl: dbUrl,
            roleScopedExpected: true,
            cdcRoleExpected: true,
            runtimeRole: rtRole,
            cdcRole,
          });
          assertEquals(
            docRds.cdcRoleReplication,
            true,
            'db doctor must recognize rds_replication USAGE membership alongside rolreplication',
          );
        } finally {
          await admin.spaces.ns_admin!.execute(async (d) => {
            await d.execute(sql.raw(`REVOKE "rds_replication" FROM "${cdcRole}"`)).catch(() => {});
            await d.execute(sql.raw(`ALTER ROLE "${cdcRole}" REPLICATION`)).catch(() => {});
            if (createdRdsRepl) {
              await d.execute(sql.raw(`DROP ROLE IF EXISTS "rds_replication"`)).catch(() => {});
            }
          }).catch(() => {});
        }

        // 4. Managed PG simulation: non-superuser owner (CREATEROLE, NOSUPERUSER, NOBYPASSRLS, NOREPLICATION)
        //    runs provisionScopedRoles TWICE cleanly, preserves tenant_runtime grants, and logs startup warnings!
        const mRt = `ns_mrt_${suffix}`;
        const mCdc = `ns_mcdc_${suffix}`;
        await admin.spaces.ns_admin!.execute(async (d) => {
          await d.execute(
            sql.raw(
              `CREATE ROLE "${managedOwner}" LOGIN CREATEROLE NOSUPERUSER NOBYPASSRLS NOREPLICATION PASSWORD '${managedPass}'`,
            ),
          );
          await d.execute(sql.raw(`ALTER DATABASE "${dbName}" OWNER TO "${managedOwner}"`));
          await d.execute(
            sql.raw(`GRANT CREATE, CONNECT ON DATABASE "${dbName}" TO "${managedOwner}"`),
          );
          // Give managedOwner ADMIN OPTION on netscript_app_tenant (mirrors RDS where owner created it)
          await d.execute(
            sql.raw(`GRANT "netscript_app_tenant" TO "${managedOwner}" WITH ADMIN TRUE`),
          );
        });
        const ownerParsed = new URL(dbUrl);
        ownerParsed.username = managedOwner;
        ownerParsed.password = managedPass;
        const managedOwnerUrl = ownerParsed.toString();

        const capturedWarnings: string[] = [];
        const origWarn = console.warn;
        console.warn = (...args: unknown[]) => {
          capturedWarnings.push(args.map(String).join(' '));
        };
        try {
          // Run 1: create roles + schema + grants as non-superuser owner
          await provisionScopedRoles({
            target: 'main',
            ownerUrl: managedOwnerUrl,
            schemas: ['managed_app'],
            runtimeRole: mRt,
            runtimePassword: rtPass,
            cdcRole: mCdc,
            cdcPassword: cdcPass,
          });
          // Create a table owned by managedOwner, then run 2nd provisioning (idempotent re-run!)
          const ownerSpace = defineDbSpace('managed_app', {
            schema: {},
            migrations: [],
            rls: { enabled: false },
          });
          const ownerDb = await defineDatabase({
            targets: { main: postgres({ connection: managedOwnerUrl, max: 1 }) },
            spaces: { main: [ownerSpace] },
          }).connect();
          try {
            await ownerDb.spaces.managed_app!.execute(async (d) => {
              await d.execute(sql.raw(`CREATE TABLE "managed_app"."items" ("id" int PRIMARY KEY)`));
            });
          } finally {
            await ownerDb.close();
          }

          await provisionScopedRoles({
            target: 'main',
            ownerUrl: managedOwnerUrl,
            schemas: ['managed_app'],
            runtimeRole: mRt,
            runtimePassword: rtPass,
            cdcRole: mCdc,
            cdcPassword: cdcPass,
          });
        } finally {
          console.warn = origWarn;
        }

        assert(
          capturedWarnings.some((w) => w.includes('lacks REPLICATION')),
          `expected REPLICATION startup warning, got ${JSON.stringify(capturedWarnings)}`,
        );
        assert(
          capturedWarnings.some((w) => w.includes('lacks BYPASSRLS')),
          `expected BYPASSRLS startup warning, got ${JSON.stringify(capturedWarnings)}`,
        );

        await admin.spaces.ns_admin!.execute(async (d) => {
          const checkRt = await d.execute(
            sql.raw(`
              SELECT
                pg_catalog.has_table_privilege('${mRt}', 'managed_app.items', 'SELECT') AS can_select,
                pg_catalog.has_table_privilege('${mRt}', 'managed_app.items', 'INSERT') AS can_insert
            `),
          );
          const rtRow = checkRt.rows[0] as { can_select: boolean; can_insert: boolean };
          assertEquals(
            rtRow.can_select,
            true,
            'tenant_runtime must keep SELECT grant on managed PG',
          );
          assertEquals(
            rtRow.can_insert,
            true,
            'tenant_runtime must keep INSERT grant on managed PG',
          );

          // Security boundary: if tenant_runtime somehow gained BYPASSRLS, non-superuser provisioning MUST fail hard!
          await d.execute(sql.raw(`ALTER ROLE "${mRt}" BYPASSRLS`));
        });

        const elevatedErr = await assertRejects(
          () =>
            provisionScopedRoles({
              target: 'main',
              ownerUrl: managedOwnerUrl,
              schemas: ['managed_app'],
              runtimeRole: mRt,
              runtimePassword: rtPass,
            }),
          DbError,
        );
        assertEquals(
          elevatedErr.code,
          'db.policy.denied',
          'non-superuser provisioning must fail closed with db.policy.denied if tenant_runtime has BYPASSRLS that cannot be stripped',
        );
      } finally {
        await admin.spaces.ns_admin!.execute(async (d) => {
          await d.execute(sql.raw(`ALTER DATABASE "${dbName}" OWNER TO CURRENT_USER`)).catch(
            () => {},
          );
          for (
            const r of [rtRole, cdcRole, `ns_mrt_${suffix}`, `ns_mcdc_${suffix}`, managedOwner]
          ) {
            await d.execute(sql.raw(`DROP OWNED BY "${r}"`)).catch(() => {});
            await d.execute(sql.raw(`DROP ROLE IF EXISTS "${r}"`)).catch(() => {});
          }
        }).catch(() => {});
        await admin.close();
        await Deno.remove(tmpRoot, { recursive: true }).catch(() => {});
      }
    });
  },
});

Deno.test({
  name:
    'W6 live PG 18 (#3340): overlapping concurrent runDrizzleMigrate, role provisioning, and seeding serialize cleanly without stale_plan or duplicates',
  ignore: !BASE_PG_URL,
  async fn() {
    await withScratchDatabase(BASE_PG_URL!, 'w6_3340', async (dbUrl) => {
      const tmpRoot = await Deno.makeTempDir({ prefix: 'ns-w6-3340-' });
      const suffix = crypto.randomUUID().replaceAll('-', '').slice(0, 8);
      const rtRole = `ns_c_rt_${suffix}`;
      const rtPass = `cpass_${suffix}`;
      try {
        const wsDir = join(tmpRoot, 'database', 'postgres');
        const appDir = join(wsDir, 'spaces', 'app');
        await Deno.mkdir(appDir, { recursive: true });
        // Include pg_sleep(0.2) inside the migration DDL so concurrent callers genuinely overlap
        // on the PostgreSQL migration advisory lock rather than running sequentially by luck.
        const initSql =
          `CREATE SCHEMA IF NOT EXISTS "app";\nSELECT pg_catalog.pg_sleep(0.2);\nCREATE TABLE "app"."records" ("id" serial PRIMARY KEY, "name" text NOT NULL, "status" text NOT NULL, "created_at" timestamptz(3) NOT NULL DEFAULT now());\n`;
        const initDigest = await migrationDigest(initSql);
        await Deno.writeTextFile(
          join(appDir, 'migrations.generated.ts'),
          `import type { SpaceMigration } from '@netscript/database-drizzle';
export const migrations: readonly SpaceMigration[] = ${
            JSON.stringify([{ id: '0001_init', sql: initSql, digest: initDigest }], null, 2)
          };
`,
        );
        await Deno.writeTextFile(
          join(appDir, 'space.ts'),
          `import { defineDbSpace } from '@netscript/database-drizzle';
import { migrations } from './migrations.generated.ts';
export const appSpace = defineDbSpace('app', { schema: {}, migrations });
`,
        );

        // Snapshot pre-migration plan digest to prove strict expectedDigest still fails closed.
        const prePlan = await runDrizzlePlan({
          target: 'main',
          engine: 'postgres',
          workspaceDir: wsDir,
          connectionUrl: dbUrl,
        });

        // 1. Launch 3 concurrent migrations + role provisioning against the same fresh PG 18 DB!
        const startedAt = performance.now();
        let inFlightCallers = 0;
        let maxConcurrentCallers = 0;
        const outcomes = await Promise.all(
          [0, 1, 2].map(async () => {
            inFlightCallers++;
            maxConcurrentCallers = Math.max(maxConcurrentCallers, inFlightCallers);
            try {
              return await runDrizzleMigrate({
                target: 'main',
                engine: 'postgres',
                workspaceDir: wsDir,
                connectionUrl: dbUrl,
                beforeApply: () =>
                  provisionScopedRoles({
                    target: 'main',
                    ownerUrl: dbUrl,
                    schemas: [],
                    runtimeRole: rtRole,
                    runtimePassword: rtPass,
                    phase: 'roles',
                  }),
              });
            } finally {
              inFlightCallers--;
            }
          }),
        );
        const elapsedMs = performance.now() - startedAt;
        assert(
          elapsedMs >= 180,
          `expected pg_sleep(0.2) migration to run (elapsed=${elapsedMs.toFixed(0)}ms)`,
        );
        assertEquals(maxConcurrentCallers, 3);
        const appliedCounts = outcomes.map((o) => o.receipt.applied.length).sort((a, b) => a - b);
        assertEquals(
          appliedCounts,
          [0, 0, 1],
          `expected exactly 1 caller to apply 0001_init and 2 overlapping callers to serialize cleanly to 0 applied, got ${
            JSON.stringify(appliedCounts)
          }`,
        );

        // 2. Pre-approved expectedDigest from before concurrent commit MUST still fail closed!
        const staleErr = await assertRejects(
          () =>
            runDrizzleMigrate({
              target: 'main',
              engine: 'postgres',
              workspaceDir: wsDir,
              connectionUrl: dbUrl,
              expectedDigest: prePlan.digest,
            }),
          DbError,
        );
        assertEquals(staleErr.code, 'db.migration.digest_mismatch');

        // 3. Concurrent PG seeding serializes via pg_advisory_xact_lock with zero duplicate rows.
        const seedOutcomes = await Promise.all(
          [0, 1, 2].map(() =>
            runWorkspaceSeed({
              target: 'main',
              engine: 'postgres',
              ownerUrl: dbUrl,
              tableName: 'records',
              mode: 'on-empty',
              env: {},
            })
          ),
        );
        const seededWinners = seedOutcomes.filter((s) => s.seeded);
        assertEquals(seededWinners.length, 1);
        const expectedRows = seededWinners[0]!.insertedRows;
        assert(expectedRows > 0);
        const checkSpace = defineDbSpace('ns_seed_chk', {
          schema: {},
          migrations: [],
          rls: { enabled: false },
        });
        const checker = await defineDatabase({
          targets: { chk: postgres({ connection: dbUrl, max: 1 }) },
          spaces: { chk: [checkSpace] },
        }).connect();
        try {
          const countRes = await checker.spaces.ns_seed_chk!.execute((d) =>
            d.execute(sql`SELECT COUNT(*)::int AS cnt FROM "app"."records"`)
          );
          assertEquals(
            Number((countRes.rows[0] as { readonly cnt?: number } | undefined)?.cnt ?? -1),
            expectedRows,
          );
        } finally {
          await checker.close();
        }
      } finally {
        const adminSpace = defineDbSpace('ns_clean', {
          schema: {},
          migrations: [],
          rls: { enabled: false },
        });
        const admin = await defineDatabase({
          targets: { admin: postgres({ connection: dbUrl, max: 1 }) },
          spaces: { admin: [adminSpace] },
        }).connect();
        try {
          await admin.spaces.ns_clean!.execute(async (d) => {
            await d.execute(sql.raw(`DROP OWNED BY "${rtRole}"`)).catch(() => {});
            await d.execute(sql.raw(`DROP ROLE IF EXISTS "${rtRole}"`)).catch(() => {});
          }).catch(() => {});
        } finally {
          await admin.close();
        }
        await Deno.remove(tmpRoot, { recursive: true }).catch(() => {});
      }
    });
  },
});

Deno.test({
  name:
    'W6 live PG 18 (#3340): concurrent multi-process generated PostgreSQL migrate.ts + seed.ts serialize roles, migrations, and seeding cleanly',
  ignore: !BASE_PG_URL,
  async fn() {
    await DEFAULT_TEMPLATE_REGISTRY.hydrate();
    await withScratchDatabase(BASE_PG_URL!, 'w6_3340_gen', async (dbUrl) => {
      const tmpRoot = await Deno.makeTempDir({ prefix: 'ns-w6-3340-gen-' });
      const suffix = crypto.randomUUID().replaceAll('-', '').slice(0, 8);
      const rtRole = `ns_g_rt_${suffix}`;
      const rtPass = `gpass_${suffix}`;
      try {
        const fs = new DenoFileSystem();
        const tpl = new StringTemplateAdapter(fs);
        const dbScaffolder = new DatabaseScaffolder(new Scaffolder(tpl, fs), fs, tpl);
        await dbScaffolder.scaffold({
          projectName: 'pg-race',
          targetPath: tmpRoot,
          engine: 'postgres',
          driver: 'drizzle',
          configKey: 'main',
          modelName: 'Order',
          importMode: 'jsr',
          overwrite: true,
        });

        const rootDenoJson = JSON.parse(
          await Deno.readTextFile(join(REPO_ROOT, 'deno.json')),
        ) as { readonly catalog?: Readonly<Record<string, string>> };
        const catalog = rootDenoJson.catalog ?? {};
        const localImports: Record<string, string> = {};
        for (const [dep, ver] of Object.entries(catalog)) {
          localImports[dep] = ver.includes(':') ? ver : `npm:${dep}@${ver}`;
        }
        const cliDenoJson = JSON.parse(
          await Deno.readTextFile(join(REPO_ROOT, 'packages', 'cli', 'deno.json')),
        ) as { readonly imports?: Readonly<Record<string, string>> };
        for (const [key, val] of Object.entries(cliDenoJson.imports ?? {})) {
          if (key.startsWith('@std/')) localImports[key] = val;
        }
        for (const pkg of ['database', 'database-drizzle', 'database-drizzle-postgres'] as const) {
          const pkgDir = join(REPO_ROOT, 'packages', pkg);
          const meta = JSON.parse(await Deno.readTextFile(join(pkgDir, 'deno.json'))) as {
            readonly name: string;
            readonly exports: Readonly<Record<string, string>>;
            readonly imports?: Readonly<Record<string, string>>;
          };
          for (const [k, v] of Object.entries(meta.imports ?? {})) {
            if (k.startsWith('@std/') && !(k in localImports)) localImports[k] = v;
          }
          for (const [sub, rel] of Object.entries(meta.exports)) {
            const specifier = sub === '.' ? meta.name : `${meta.name}${sub.slice(1)}`;
            localImports[specifier] = toFileUrl(join(pkgDir, rel)).href;
          }
        }
        const testConfig = join(tmpRoot, 'test-deno.json');
        await Deno.writeTextFile(
          testConfig,
          JSON.stringify({ catalog, imports: localImports }, null, 2),
        );

        const migrateScript = join(tmpRoot, 'database', 'postgres', 'scripts', 'migrate.ts');
        const childEnv: Record<string, string> = {
          CI: 'false',
          NETSCRIPT_ENV: 'development',
          DATABASE_URL: dbUrl,
          ConnectionStrings__main: dbUrl,
          NETSCRIPT_DB_TARGET: 'main',
          NETSCRIPT_DB_ROLE_SCOPED: 'true',
          NETSCRIPT_DB_RUNTIME_ROLE: rtRole,
          NETSCRIPT_DB_RUNTIME_PASSWORD: rtPass,
          NETSCRIPT_DB_AUTO_SEED: 'on-empty',
          NO_COLOR: '1',
        };
        const outputs = await Promise.all(
          [0, 1].map(() =>
            new Deno.Command(Deno.execPath(), {
              args: [
                'run',
                '-A',
                '--config',
                testConfig,
                '--no-lock',
                migrateScript,
                '--target',
                'main',
              ],
              cwd: REPO_ROOT,
              env: childEnv,
              stdout: 'piped',
              stderr: 'piped',
            }).output()
          ),
        );

        const appliedCounts: number[] = [];
        let seededCount = 0;
        let expectedRows = 0;
        for (const out of outputs) {
          const stderr = new TextDecoder().decode(out.stderr).trim();
          const stdout = new TextDecoder().decode(out.stdout).trim();
          assert(
            out.success,
            `generated PG migrate.ts child failed (code ${out.code}): ${stderr || stdout}`,
          );
          const payload = JSON.parse(stdout) as {
            readonly applied: readonly string[];
            readonly seed?: { readonly seeded: boolean; readonly insertedRows: number };
          };
          appliedCounts.push(payload.applied.length);
          if (payload.seed?.seeded) {
            seededCount++;
            expectedRows = payload.seed.insertedRows;
          }
        }
        assertEquals(appliedCounts.sort((a, b) => a - b), [0, 1]);
        assertEquals(seededCount, 1);
        assert(expectedRows > 0);

        const chkSpace = defineDbSpace('ns_gen_chk', {
          schema: {},
          migrations: [],
          rls: { enabled: false },
        });
        const chk = await defineDatabase({
          targets: { chk: postgres({ connection: dbUrl, max: 1 }) },
          spaces: { chk: [chkSpace] },
        }).connect();
        try {
          const countRes = await chk.spaces.ns_gen_chk!.execute((d) =>
            d.execute(sql`SELECT COUNT(*)::int AS cnt FROM "app"."orders"`)
          );
          assertEquals(
            Number((countRes.rows[0] as { readonly cnt?: number } | undefined)?.cnt ?? -1),
            expectedRows,
          );
        } finally {
          await chk.close();
        }
      } finally {
        const adminSpace = defineDbSpace('ns_clean_gen', {
          schema: {},
          migrations: [],
          rls: { enabled: false },
        });
        const admin = await defineDatabase({
          targets: { admin: postgres({ connection: dbUrl, max: 1 }) },
          spaces: { admin: [adminSpace] },
        }).connect();
        try {
          await admin.spaces.ns_clean_gen!.execute(async (d) => {
            await d.execute(sql.raw(`DROP OWNED BY "${rtRole}"`)).catch(() => {});
            await d.execute(sql.raw(`DROP ROLE IF EXISTS "${rtRole}"`)).catch(() => {});
          }).catch(() => {});
        } finally {
          await admin.close();
        }
        await Deno.remove(tmpRoot, { recursive: true }).catch(() => {});
      }
    });
  },
});

Deno.test({
  name:
    'W6 live PG 18 (#3269): generated PostgreSQL service answers out-of-range integer id with HTTP 400 db.query.invalid_input',
  ignore: !BASE_PG_URL,
  async fn() {
    await withScratchDatabase(BASE_PG_URL!, 'w6_3269_svc', async (dbUrl) => {
      await Deno.mkdir(join(REPO_ROOT, '.llm', 'tmp'), { recursive: true });
      const parentDir = await Deno.makeTempDir({
        dir: join(REPO_ROOT, '.llm', 'tmp'),
        prefix: 'pg-err-e2e-',
      });
      const projectName = 'members-err-e2e';
      const projectRoot = join(parentDir, projectName);
      const devCli = join(REPO_ROOT, 'packages', 'cli', 'bin', 'netscript-dev.ts');
      try {
        const initOut = await new Deno.Command(Deno.execPath(), {
          args: [
            'run',
            '--allow-all',
            '--unstable-kv',
            devCli,
            'init',
            projectName,
            '--path',
            parentDir,
            '--db',
            'postgres',
            '--service',
            '--service-name',
            'members',
            '--model-name',
            'Member',
            '--ci',
            '--yes',
            '--no-git',
            '--force',
          ],
          cwd: REPO_ROOT,
          stdout: 'piped',
          stderr: 'piped',
        }).output();
        assert(
          initOut.success,
          `netscript-dev init failed (${initOut.code}): ${
            new TextDecoder().decode(initOut.stderr) || new TextDecoder().decode(initOut.stdout)
          }`,
        );

        const migrateEnv: Record<string, string> = {
          ...Deno.env.toObject(),
          CI: 'false',
          NETSCRIPT_ENV: 'development',
          DATABASE_URL: dbUrl,
          ConnectionStrings__main: dbUrl,
          NETSCRIPT_DB_TARGET: 'main',
          NETSCRIPT_DB_ROLE_SCOPED: 'false',
          NETSCRIPT_DB_AUTO_SEED: 'on-empty',
          NO_COLOR: '1',
        };
        const migrateOut = await new Deno.Command(Deno.execPath(), {
          args: [
            'run',
            '--allow-all',
            '--unstable-kv',
            'database/postgres/scripts/migrate.ts',
            '--target',
            'main',
          ],
          cwd: projectRoot,
          env: migrateEnv,
          clearEnv: true,
          stdout: 'piped',
          stderr: 'piped',
        }).output();
        assert(
          migrateOut.success,
          `generated migrate.ts failed (${migrateOut.code}): ${
            new TextDecoder().decode(migrateOut.stderr) ||
            new TextDecoder().decode(migrateOut.stdout)
          }`,
        );

        const probeScript = join(projectRoot, 'services', 'members', 'src', '_verify_3269.ts');
        await Deno.writeTextFile(
          probeScript,
          `import { serviceBuilder } from './main.ts';
const started = await serviceBuilder.start();
try {
  const okRes = await started.app.request('/api/members/1');
  const okBody = await okRes.text();
  const badRes = await started.app.request('/api/members/99999999999999');
  const badBody = await badRes.text();
  const rpcBadRes = await started.app.request('/api/rpc/v1/members/getById', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-netscript-rpc-protocol': 'orpc-v2',
    },
    body: JSON.stringify({ json: { id: 99999999999999 } }),
  });
  const rpcBadBody = await rpcBadRes.text();
  console.log('NETSCRIPT_PROBE_RESULT:' + JSON.stringify({
    okStatus: okRes.status,
    okBody,
    badStatus: badRes.status,
    badBody,
    rpcBadStatus: rpcBadRes.status,
    rpcBadBody,
  }));
} finally {
  await started.stop();
}
`,
        );

        const probeOut = await new Deno.Command(Deno.execPath(), {
          args: [
            'run',
            '--allow-all',
            '--unstable-kv',
            'src/_verify_3269.ts',
          ],
          cwd: join(projectRoot, 'services', 'members'),
          env: {
            ...migrateEnv,
            NETSCRIPT_ENV: 'production',
          },
          clearEnv: true,
          stdout: 'piped',
          stderr: 'piped',
        }).output();
        const probeStdout = new TextDecoder().decode(probeOut.stdout).trim();
        const probeStderr = new TextDecoder().decode(probeOut.stderr).trim();
        assert(
          probeOut.success,
          `generated service probe failed (${probeOut.code}): ${probeStderr || probeStdout}`,
        );
        const markerLine = probeStdout
          .split('\n')
          .find((line) => line.startsWith('NETSCRIPT_PROBE_RESULT:'));
        assert(
          markerLine,
          `missing probe marker in stdout: ${probeStdout} (stderr: ${probeStderr})`,
        );
        const result = JSON.parse(markerLine.slice('NETSCRIPT_PROBE_RESULT:'.length)) as {
          readonly okStatus: number;
          readonly badStatus: number;
          readonly badBody: string;
          readonly rpcBadStatus: number;
          readonly rpcBadBody: string;
        };

        assertEquals(result.okStatus, 200);
        assertEquals(result.badStatus, 400);
        const badPayload = JSON.parse(result.badBody) as {
          readonly code?: string;
          readonly data?: { readonly code?: string; readonly retryable?: boolean };
        };
        assertEquals(badPayload.code, 'BAD_REQUEST');
        assertEquals(badPayload.data?.code, 'db.query.invalid_input');
        assertEquals(badPayload.data?.retryable, false);
        assertEquals(result.badBody.includes('out of range'), false);
        assertEquals(result.badBody.includes('SELECT'), false);
        assertEquals(result.badBody.includes('postgresql://'), false);
        assertEquals(result.badBody.includes('postgres://'), false);
        assertEquals(result.badBody.includes('app.members'), false);

        assertEquals(result.rpcBadStatus, 400);
        const rpcPayload = JSON.parse(result.rpcBadBody) as {
          readonly json?: {
            readonly code?: string;
            readonly data?: { readonly code?: string; readonly retryable?: boolean };
          };
          readonly code?: string;
          readonly data?: { readonly code?: string; readonly retryable?: boolean };
        };
        const rpcErr = rpcPayload.json ?? rpcPayload;
        assertEquals(rpcErr.code, 'BAD_REQUEST');
        assertEquals(rpcErr.data?.code, 'db.query.invalid_input');
        assertEquals(rpcErr.data?.retryable, false);
      } finally {
        await Deno.remove(parentDir, { recursive: true }).catch(() => {});
      }
    });
  },
});
