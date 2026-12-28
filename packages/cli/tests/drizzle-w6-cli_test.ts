import { assert, assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { join } from '@std/path';
import { DbError } from '@netscript/database/contracts';
import { ScaffoldValidationError } from '../src/kernel/domain/errors.ts';
import { DenoFileSystem } from '../src/kernel/adapters/runtime/file-system/deno-file-system.ts';
import { Scaffolder } from '../src/kernel/adapters/scaffold/scaffolder.ts';
import { StringTemplateAdapter } from '../src/kernel/adapters/scaffold/template-adapter.ts';
import { DatabaseScaffolder } from '../src/kernel/adapters/database/scaffolder.ts';
import { ServiceScaffolder } from '../src/kernel/adapters/service/scaffolder.ts';
import {
  fastMigrationDigest,
  inspectDrizzleWorkspace,
  parseDrizzleSchemaTables,
  parseMigrationsModule,
  tryRunDbCheckFastPath,
} from '../src/kernel/adapters/database/drizzle/db-check-fast-path.ts';
import { formatAdoptConfirmationSummary } from '../src/public/features/db/operations/adopt-db-command.ts';
import { shouldRouteDrizzleToAspire } from '../src/public/features/db/operations/drizzle-cli-runtime.ts';
import {
  buildMatchesCatalogCallback,
  parseExpectedCatalogFromSnapshot,
} from '../src/kernel/adapters/database/drizzle/catalog-matcher.ts';
import {
  applyLatestMigrationPlan,
  readDrizzleCliContext,
} from '../src/kernel/adapters/database/drizzle/control-plane-adapter.ts';
import {
  createMigrationPort,
  migrationDigest,
  type MigrationStore,
} from '@netscript/database-drizzle/migrations';
import {
  generateDrizzleMigrateScript,
  generateDrizzleSeedScript,
} from '../src/kernel/templates/drizzle/generate-drizzle-scripts.ts';
import {
  convertPrismaToDrizzleSpace,
  parsePrismaSchema,
} from '../src/kernel/adapters/database/drizzle/prisma-schema-parser.ts';
import { runDrizzleDbOperation } from '../src/kernel/application/database/run-drizzle-db-operation.ts';
import { adoptPrismaDatabase } from '../src/kernel/application/database/adopt-prisma-database.ts';
import { selectDbOperationExecutor } from '../src/kernel/adapters/database/operations/select-operation-executor.ts';
import { DbWorkspaceTaskRunner } from '../src/kernel/adapters/database/operations/workspace-task-runner.ts';
import { generateAppsettings } from '../src/kernel/templates/aspire/generate-appsettings.ts';
import { DEFAULT_TEMPLATE_REGISTRY } from '../src/kernel/application/registries/template-registry.ts';
import { DB_CLI_EXIT_CODES } from '../src/kernel/domain/errors/db-cli-exit-codes.ts';

const CLI_BIN = new URL('../bin/netscript.ts', import.meta.url).pathname;

async function withTempProject(
  fn: (dir: string) => Promise<void>,
): Promise<void> {
  const dir = await Deno.makeTempDir({ prefix: 'ns-drizzle-w6-' });
  try {
    await fn(dir);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

async function scaffoldDrizzleFixture(dir: string): Promise<void> {
  const fs = new DenoFileSystem();
  const templateAdapter = new StringTemplateAdapter(fs);
  const scaffolder = new Scaffolder(templateAdapter, fs);
  const dbScaffolder = new DatabaseScaffolder(scaffolder, fs, templateAdapter);

  await fs.writeFile(
    join(dir, 'appsettings.json'),
    generateAppsettings({
      name: 'demo-drizzle',
      dbEngine: 'postgres',
      databaseDriver: 'drizzle',
      service: { name: 'orders' },
    }),
  );

  await dbScaffolder.scaffold({
    projectName: 'demo-drizzle',
    targetPath: dir,
    engine: 'postgres',
    driver: 'drizzle',
    configKey: 'main',
    modelName: 'Order',
    importMode: 'jsr',
    overwrite: true,
  });
}

Deno.test('fastMigrationDigest matches @netscript/database-drizzle migrationDigest byte-for-byte', async () => {
  const samples = [
    'CREATE SCHEMA IF NOT EXISTS "app";\nCREATE TABLE "app"."orders" ("id" serial PRIMARY KEY);\n',
    'CREATE TABLE "app"."a" ("id" int);\r\nCREATE TABLE "app"."b" ("id" int);\r\n',
    'SELECT 1;',
  ];
  for (const sample of samples) {
    assertEquals(
      await fastMigrationDigest(sample),
      await migrationDigest(sample),
    );
  }
});

Deno.test('Drizzle PG 18 scaffold emits main target, RoleScoped, AutoSeed, zero Prisma/pg, and pure-Zod DTO', async () => {
  await DEFAULT_TEMPLATE_REGISTRY.hydrate();
  await withTempProject(async (dir) => {
    await scaffoldDrizzleFixture(dir);

    const appsettings = JSON.parse(
      await Deno.readTextFile(join(dir, 'appsettings.json')),
    );
    assertEquals(appsettings.NetScript.PrimaryDatabase, 'main');
    assertEquals(appsettings.NetScript.Databases.main.AutoMigrate, 'on-start');
    assertEquals(appsettings.NetScript.Databases.main.AutoSeed, 'on-empty');
    assertEquals(appsettings.NetScript.Databases.main.RoleScoped, true);
    assertEquals(appsettings.NetScript.Databases.main.Studio, undefined);
    assertEquals(appsettings.NetScript.Tools, {});

    const dbDenoJson = await Deno.readTextFile(
      join(dir, 'database', 'postgres', 'deno.json'),
    );
    assert(
      !dbDenoJson.includes('@prisma/'),
      'database deno.json must not reference @prisma/*',
    );
    assert(
      !dbDenoJson.includes('"pg"'),
      'database deno.json must not reference npm:pg',
    );
    assertStringIncludes(dbDenoJson, '@netscript/database-drizzle-postgres');

    const dtoSource = await Deno.readTextFile(
      join(dir, 'database', 'postgres', 'spaces', 'app', 'dto.ts'),
    );
    assert(
      !dtoSource.includes('drizzle-orm'),
      'emitted dto.ts must have zero drizzle-orm imports',
    );
    assertStringIncludes(dtoSource, 'export const OrderSchema');

    const fs = new DenoFileSystem();
    const tpl = new StringTemplateAdapter(fs);
    const svcScaffolder = new ServiceScaffolder(
      new Scaffolder(tpl, fs),
      fs,
      tpl,
    );
    await svcScaffolder.scaffold({
      projectName: 'demo-drizzle',
      targetPath: dir,
      serviceName: 'orders',
      servicePort: 4001,
      importMode: 'jsr',
      modelName: 'Order',
      hasDatabase: true,
      dbEngine: 'postgres',
      databaseDriver: 'drizzle',
      force: true,
    });
    const svcMain = await Deno.readTextFile(
      join(dir, 'services', 'orders', 'src', 'main.ts'),
    );
    assertStringIncludes(svcMain, 'createDrizzleOrdersRepository(db)');
    assertStringIncludes(svcMain, 'db,');
    assert(!svcMain.includes('Prisma'));
  });
});

Deno.test('Drizzle driver supports all five engines while legacy prisma driver is rejected fail-closed', async () => {
  await withTempProject(async (dir) => {
    const fs = new DenoFileSystem();
    const tpl = new StringTemplateAdapter(fs);
    const dbScaffolder = new DatabaseScaffolder(
      new Scaffolder(tpl, fs),
      fs,
      tpl,
    );
    for (const engine of ['mysql', 'mssql', 'sqlite', 'turso'] as const) {
      const result = await dbScaffolder.scaffold({
        projectName: 'demo',
        targetPath: dir,
        engine,
        driver: 'drizzle',
        importMode: 'jsr',
        overwrite: true,
      });
      assertStringIncludes(result.workspaceDir, `database/${engine}`);
    }
    const err = await assertRejects(
      () =>
        dbScaffolder.scaffold({
          projectName: 'demo',
          targetPath: dir,
          engine: 'turso',
          driver: 'prisma' as unknown as 'drizzle',
          importMode: 'jsr',
        }),
      ScaffoldValidationError,
    );
    assertStringIncludes(err.message, 'netscript db adopt');
  });
});

Deno.test('offline db check catches tampered digests, snapshot drift, cycles, and undeclared FKs (exit 4)', async () => {
  await withTempProject(async (dir) => {
    await scaffoldDrizzleFixture(dir);

    const clean = await inspectDrizzleWorkspace({ projectRoot: dir });
    assertEquals(clean.ok, true);
    assertEquals(clean.exitCode, 0);

    // 1. Tamper digest -> exit 4
    const migPath = join(
      dir,
      'database',
      'postgres',
      'spaces',
      'app',
      'migrations.generated.ts',
    );
    const origMig = await Deno.readTextFile(migPath);
    await Deno.writeTextFile(
      migPath,
      origMig.replace(/digest:\s*["'][a-f0-9]+["']/, 'digest: "deadbeef"'),
    );
    const tampered = await inspectDrizzleWorkspace({ projectRoot: dir });
    assertEquals(tampered.exitCode, 4);
    assert(tampered.findings.some((f) => f.code === 'digest_mismatch'));
    await Deno.writeTextFile(migPath, origMig);

    // 2. Snapshot drift -> exit 4
    const schemaPath = join(
      dir,
      'database',
      'postgres',
      'spaces',
      'app',
      'schema.ts',
    );
    const origSchema = await Deno.readTextFile(schemaPath);
    await Deno.writeTextFile(
      schemaPath,
      origSchema.replace(
        "status: varchar('status', { length: 64 }).default('active').notNull(),",
        "status: varchar('status', { length: 64 }).default('active').notNull(),\n  extraNote: varchar('extra_note', { length: 120 }),",
      ),
    );
    const drifted = await inspectDrizzleWorkspace({ projectRoot: dir });
    assertEquals(drifted.exitCode, 4);
    assert(drifted.findings.some((f) => f.code === 'snapshot_drift'));
    await Deno.writeTextFile(schemaPath, origSchema);

    // 3. Cycle + undeclared FK -> exit 4
    const billingDir = join(dir, 'database', 'postgres', 'spaces', 'billing');
    const shippingDir = join(dir, 'database', 'postgres', 'spaces', 'shipping');
    await Deno.mkdir(billingDir, { recursive: true });
    await Deno.mkdir(shippingDir, { recursive: true });
    await Deno.writeTextFile(
      join(billingDir, 'space.ts'),
      `export const s = defineDbSpace('billing', { schema: {}, migrations: [], dependsOn: ['shipping'] });\n`,
    );
    await Deno.writeTextFile(
      join(billingDir, 'schema.ts'),
      `export const b = pgSchema('billing');\n`,
    );
    await Deno.writeTextFile(
      join(shippingDir, 'space.ts'),
      `export const s = defineDbSpace('shipping', { schema: {}, migrations: [], dependsOn: ['billing'] });\n`,
    );
    await Deno.writeTextFile(
      join(shippingDir, 'schema.ts'),
      `import * as app from '../app/schema.ts';\nexport const sh = pgSchema('shipping');\n`,
    );
    const cyclic = await inspectDrizzleWorkspace({ projectRoot: dir });
    assertEquals(cyclic.exitCode, 4);
    assert(cyclic.findings.some((f) => f.code === 'dependency_cycle'));
    assert(cyclic.findings.some((f) => f.code === 'undeclared_fk_dependency'));
  });
});

Deno.test('warm CLI bin/netscript.ts db check runs in < 200ms and emits single JSON doc on exit 0 & 4', async () => {
  await withTempProject(async (dir) => {
    await scaffoldDrizzleFixture(dir);

    // Warm up Deno module cache for the fast path once.
    const warmup = await new Deno.Command(Deno.execPath(), {
      args: [
        'run',
        '--allow-all',
        CLI_BIN,
        'db',
        'check',
        '--project-root',
        dir,
        '--json',
      ],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(warmup.code, 0);

    // Measured warm invocation MUST stay < 200ms.
    const started = performance.now();
    const measured = await new Deno.Command(Deno.execPath(), {
      args: [
        'run',
        '--allow-all',
        CLI_BIN,
        'db',
        'check',
        '--project-root',
        dir,
        '--json',
      ],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    const elapsedMs = performance.now() - started;
    const stdoutText = new TextDecoder().decode(measured.stdout).trim();
    const parsed = JSON.parse(stdoutText);

    assertEquals(measured.code, 0);
    assertEquals(parsed.ok, true);
    assertEquals(parsed.exitCode, 0);
    assert(
      elapsedMs < 200,
      `Expected warm fast-path db check < 200ms, got ${elapsedMs.toFixed(1)}ms`,
    );

    // Human mode works cleanly via fast path too.
    const humanLines: string[] = [];
    const humanRes = await tryRunDbCheckFastPath(
      ['db', 'check', '--project-root', dir],
      dir,
      { writeStdout: (l) => humanLines.push(l) },
    );
    assertEquals(humanRes.handled, true);
    assertEquals(humanRes.exitCode, 0);
    assertStringIncludes(humanLines.join('\n'), 'db check (main): OK');

    // Tamper digest -> exit 4 with strictly one JSON document on stdout.
    const migPath = join(
      dir,
      'database',
      'postgres',
      'spaces',
      'app',
      'migrations.generated.ts',
    );
    const origMig = await Deno.readTextFile(migPath);
    await Deno.writeTextFile(
      migPath,
      origMig.replace(/digest:\s*["'][a-f0-9]+["']/, 'digest: "bad000"'),
    );
    const tampered = await new Deno.Command(Deno.execPath(), {
      args: [
        'run',
        '--allow-all',
        CLI_BIN,
        'db',
        'check',
        '--project-root',
        dir,
        '--json',
      ],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(tampered.code, 4);
    const tamperedJson = JSON.parse(
      new TextDecoder().decode(tampered.stdout).trim(),
    );
    assertEquals(tamperedJson.ok, false);
    assertEquals(tamperedJson.exitCode, 4);
  });
});

Deno.test('db push/reset refuse CI/production, kit errors fail closed, and db studio refuses drizzle-studio', async () => {
  const noopPorts = {
    plan: () => Promise.resolve({}),
    generate: () => Promise.resolve({ status: 'ok' as const }),
    migrate: () => Promise.resolve({ plan: {}, receipt: {}, schemas: [] }),
    reset: () => Promise.resolve({ plan: {}, receipt: {}, schemas: [] }),
    push: () => Promise.resolve({ status: 'ok' as const }),
    check: () => Promise.resolve({ ok: true, exitCode: 0 as const }),
    pull: () => Promise.resolve({ status: 'ok' as const }),
    dtoEmit: () => Promise.resolve({}),
    provisionRoles: () => Promise.resolve(),
    seed: () => Promise.resolve({ seeded: true, insertedRows: 3 }),
    doctor: () => Promise.resolve({ ok: true }),
    startPgWeb: () => Promise.resolve({ exitCode: 0, message: 'started' }),
  };

  for (const verb of ['push', 'reset'] as const) {
    for (const env of [{ CI: 'true' }, { NETSCRIPT_ENV: 'production' }]) {
      const err = await assertRejects(
        () =>
          runDrizzleDbOperation(
            {
              verb,
              projectRoot: '/tmp/x',
              target: 'main',
              workspaceDir: '/tmp/x/database/postgres',
              connectionUrl: 'postgresql://postgres:p@127.0.0.1:5432/app',
              env,
            },
            noopPorts,
          ),
        DbError,
      );
      assertEquals(err.code, 'db.policy.denied');
    }
  }

  // Kit failures and missing_hints must NEVER exit 0 (B4).
  for (const verb of ['generate', 'push', 'pull'] as const) {
    const failed = await runDrizzleDbOperation(
      {
        verb,
        projectRoot: '/tmp/x',
        target: 'main',
        workspaceDir: '/tmp/x/database/postgres',
        connectionUrl: 'postgresql://postgres:p@127.0.0.1:5432/app',
        env: {},
      },
      {
        ...noopPorts,
        [verb]: () => Promise.resolve({ status: 'error' as const }),
      },
    );
    assertEquals(failed.ok, false);
    assertEquals(failed.exitCode, DB_CLI_EXIT_CODES.POLICY_OR_USAGE_ERROR);

    const hints = await runDrizzleDbOperation(
      {
        verb,
        projectRoot: '/tmp/x',
        target: 'main',
        workspaceDir: '/tmp/x/database/postgres',
        connectionUrl: 'postgresql://postgres:p@127.0.0.1:5432/app',
        env: {},
      },
      {
        ...noopPorts,
        [verb]: () => Promise.resolve({ status: 'missing_hints' as const }),
      },
    );
    assertEquals(hints.ok, false);
    assertEquals(hints.exitCode, DB_CLI_EXIT_CODES.FINDINGS);
  }

  // Explicit db seed runs in manual mode even under CI=true / NETSCRIPT_ENV=production (B5).
  let observedSeedMode: string | undefined;
  const seedRes = await runDrizzleDbOperation(
    {
      verb: 'seed',
      projectRoot: '/tmp/x',
      target: 'main',
      workspaceDir: '/tmp/x/database/postgres',
      connectionUrl: 'postgresql://postgres:p@127.0.0.1:5432/app',
      autoSeed: 'manual',
      env: { CI: 'true', NETSCRIPT_ENV: 'production' },
    },
    {
      ...noopPorts,
      seed: (input) => {
        observedSeedMode = input.mode;
        return Promise.resolve({ seeded: true, insertedRows: 3 });
      },
    },
  );
  assertEquals(seedRes.exitCode, 0);
  assertEquals(observedSeedMode, 'manual');

  const studioErr = await assertRejects(
    () =>
      runDrizzleDbOperation(
        {
          verb: 'studio',
          projectRoot: '/tmp/x',
          target: 'main',
          workspaceDir: '/tmp/x/database/postgres',
          tool: 'drizzle-studio',
          env: {},
        },
        noopPorts,
      ),
    DbError,
  );
  assertEquals(studioErr.code, 'db.capability.unsupported');
});

Deno.test('prisma-schema-parser converts @default("{}"), @@id/@@unique/@@index, DateTime vs Timestamptz, and runnable pgTable', async () => {
  const prismaSource = `
enum InvoiceStatus {
  DRAFT
  PAID
  @@map("invoice_status")
}

model Invoice {
  id        String        @id @default(cuid())
  tenantId  String        @map("tenant_id")
  total     Decimal       @db.Decimal(12, 2)
  status    InvoiceStatus @default("DRAFT")
  meta      Json          @default("{}")
  external  String?       @map("external_ref")
  tags      String[]
  createdAt DateTime      @default(now()) @map("created_at")
  updatedAt DateTime      @updatedAt @map("updated_at") @db.Timestamptz(3)
  @@unique([tenantId, external], name: "invoices_tenant_ext_key")
  @@index([tenantId, status])
  @@map("invoices")
}
`;
  const parsed = parsePrismaSchema(prismaSource);
  assertEquals(parsed.enums.length, 1);
  assertEquals(parsed.models.length, 1);
  assertEquals(parsed.models[0].tableName, 'invoices');
  assertEquals(
    parsed.models[0].fields.some((f) => f.name === 'updatedAt'),
    true,
  );
  assertEquals(parsed.models[0].constraints.length, 2);

  const converted = convertPrismaToDrizzleSpace(parsed, {
    pgSchemaName: 'public',
  });
  assert(!converted.schemaTs.includes('pgSchema("public")'));
  assertStringIncludes(converted.schemaTs, 'pgTable("invoices"');
  assertStringIncludes(converted.schemaTs, 'pgEnum("invoice_status"');
  assertStringIncludes(
    converted.schemaTs,
    'uniqueIndex("invoices_tenant_ext_key")',
  );
  assertStringIncludes(converted.schemaTs, 'index(');
  assertStringIncludes(
    converted.schemaTs,
    'numeric("total", { precision: 12, scale: 2 })',
  );
  assertStringIncludes(converted.schemaTs, 'withTimezone: false');
  assertStringIncludes(converted.schemaTs, 'withTimezone: true');
  assertStringIncludes(
    converted.schemaTs,
    '$defaultFn(() => crypto.randomUUID().replaceAll("-", ""))',
  );
  assertStringIncludes(converted.schemaTs, '$onUpdate(() => new Date())');
  assertStringIncludes(converted.schemaTs, 'text("external_ref")');
  assert(!converted.dtoTs.includes('drizzle-orm'));
  assertStringIncludes(converted.dtoTs, 'export const InvoiceSchema');
  const snapshot = JSON.parse(converted.snapshotJson);
  assertEquals(snapshot.tables.invoices.columns.total.type, 'numeric(12,2)');
  assertEquals(
    snapshot.tables.invoices.columns.created_at.type,
    'timestamp(3) without time zone',
  );
  assertEquals(
    snapshot.tables.invoices.columns.updated_at.type,
    'timestamp(3) with time zone',
  );

  // Verify the generated public schema module actually evaluates cleanly under drizzle-orm rc.6 (B3).
  const resolvedPgCore = import.meta.resolve('drizzle-orm/pg-core');
  const runnableTs = converted.schemaTs.replace(
    "'drizzle-orm/pg-core'",
    JSON.stringify(resolvedPgCore),
  );
  const dataUrl = `data:application/typescript;base64,${btoa(runnableTs)}`;
  const loaded = await import(dataUrl);
  assert(
    loaded.invoice,
    'Generated public pgTable schema must import without throwing',
  );
});

Deno.test('parseMigrationsModule handles SQL braces ({}::jsonb) and parseDrizzleSchemaTables handles inet/vector/inferred cols', async () => {
  const sql1 = 'CREATE TABLE "app"."a" ("id" serial PRIMARY KEY);';
  const sql2 =
    `ALTER TABLE "app"."a" ADD COLUMN "meta" jsonb DEFAULT '{}'::jsonb NOT NULL; ALTER TABLE "app"."a" ADD COLUMN "tags" text[] DEFAULT '{}'::text[] NOT NULL;`;
  const migSrc = `import type { SpaceMigration } from '@netscript/database-drizzle';
export const migrations: readonly SpaceMigration[] = [
  { id: '0001_init', sql: ${JSON.stringify(sql1)}, digest: ${
    JSON.stringify(await fastMigrationDigest(sql1))
  } },
  { id: '0002_jsonb', sql: ${JSON.stringify(sql2)}, digest: "tampered_digest" },
];
`;
  const parsed = parseMigrationsModule(migSrc);
  assertEquals(parsed.length, 2);
  assertEquals(parsed[1].id, '0002_jsonb');
  assertEquals(parsed[1].digest, 'tampered_digest');

  const tables = parseDrizzleSchemaTables(`
    export const net = appSchema.table('net_nodes', {
      id: uuid('id').primaryKey(),
      ip: inet('ip_addr').notNull(),
      ttl: interval('ttl_window'),
      embedding: vector('embedding', { dimensions: 3 }),
      label: text().notNull(),
    });
  `);
  const cols = tables.get('net_nodes');
  assertEquals(cols?.has('ip_addr'), true);
  assertEquals(cols?.has('ttl_window'), true);
  assertEquals(cols?.has('embedding'), true);
  assertEquals(cols?.has('label'), true);
});

Deno.test('shouldRouteDrizzleToAspire detects live AppHost in auto mode and respects direct/aspire overrides (B7)', async () => {
  assertEquals(
    await shouldRouteDrizzleToAspire({
      projectRoot: '/tmp/proj',
      verb: 'migrate',
      mode: 'auto',
      apphostExists: () => Promise.resolve(true),
      probeRunningAppHost: () => Promise.resolve(true),
    }),
    true,
  );
  assertEquals(
    await shouldRouteDrizzleToAspire({
      projectRoot: '/tmp/proj',
      verb: 'migrate',
      mode: 'auto',
      apphostExists: () => Promise.resolve(true),
      probeRunningAppHost: () => Promise.resolve(false),
    }),
    false,
  );
  assertEquals(
    await shouldRouteDrizzleToAspire({
      projectRoot: '/tmp/proj',
      verb: 'migrate',
      mode: 'direct',
      apphostExists: () => Promise.resolve(true),
      probeRunningAppHost: () => Promise.resolve(true),
    }),
    false,
  );
  await assertRejects(() =>
    shouldRouteDrizzleToAspire({
      projectRoot: '/tmp/proj',
      verb: 'migrate',
      mode: 'aspire',
      apphostExists: () => Promise.resolve(false),
    })
  );
});

Deno.test('adoptPrismaDatabase returns exit 2 on preflight failure, exit 3 on declined confirmation, and formats lock/SQL summary', async () => {
  let executed = false;
  let cutover = false;

  const samplePreflight = {
    ok: true,
    target: 'main',
    spaces: [{
      spaceId: 'ns_auth' as const,
      status: 'ready' as const,
      tablesInPublic: ['auth_users'],
      tablesInTargetSchema: [],
      w5OnlyTablesToCreate: [],
      canonicalDigest: 'a'.repeat(64),
      plannedSql: ['ALTER TABLE "public"."auth_users" SET SCHEMA "ns_auth"'],
    }],
    unknownColumns: [],
    incompatibleColumns: [],
    checkViolations: [],
    lockNotice: 'ALTER COLUMN TYPE rewrites tables under ACCESS EXCLUSIVE lock.',
  };
  const summary = formatAdoptConfirmationSummary(samplePreflight);
  assertStringIncludes(summary, 'ACCESS EXCLUSIVE');
  assertStringIncludes(
    summary,
    'ALTER TABLE "public"."auth_users" SET SCHEMA "ns_auth"',
  );

  const failed = await adoptPrismaDatabase(
    {
      projectRoot: '/tmp/a',
      target: 'main',
      ownerUrl: 'postgresql://u:p@127.0.0.1:5432/db',
    },
    {
      preflight: () =>
        Promise.resolve({
          ...samplePreflight,
          ok: false,
          checkViolations: [{
            space: 'ns_sagas',
            table: 'saga_instances',
            constraint: 'saga_instances_status_check',
            offendingRows: 2,
          }],
        }),
      confirm: () => Promise.resolve(true),
      executeSpaces: () => {
        executed = true;
        return Promise.resolve({
          target: 'main',
          adoptedSpaces: [],
          skippedSpaces: [],
        });
      },
      cutoverWorkspace: () => {
        cutover = true;
        return Promise.resolve({ filesWritten: [] });
      },
    },
  );
  assertEquals(failed.exitCode, DB_CLI_EXIT_CODES.POLICY_OR_USAGE_ERROR);
  assertEquals(executed, false);
  assertEquals(cutover, false);

  const aborted = await adoptPrismaDatabase(
    {
      projectRoot: '/tmp/a',
      target: 'main',
      ownerUrl: 'postgresql://u:p@127.0.0.1:5432/db',
    },
    {
      preflight: () => Promise.resolve(samplePreflight),
      confirm: () => Promise.resolve(false),
      executeSpaces: () => {
        executed = true;
        return Promise.resolve({
          target: 'main',
          adoptedSpaces: [],
          skippedSpaces: [],
        });
      },
      cutoverWorkspace: () => {
        cutover = true;
        return Promise.resolve({ filesWritten: [] });
      },
    },
  );
  assertEquals(aborted.exitCode, DB_CLI_EXIT_CODES.CONFIRMATION_ABORTED);
  assertEquals(executed, false);
  assertEquals(cutover, false);
});

Deno.test('buildMatchesCatalogCallback detects missing/altered columns and ignores metadata tables', () => {
  const expected = parseExpectedCatalogFromSnapshot(JSON.stringify({
    tables: {
      orders: {
        columns: {
          id: { type: 'integer', notNull: true },
          name: { type: 'character varying(255)', notNull: true },
        },
      },
    },
  }));
  const matcher = buildMatchesCatalogCallback(new Map([['app', expected]]));

  assertEquals(
    matcher('app', [
      { rel: '__ns_seeds', col: 'id', typ: 'text', not_null: true },
      { rel: 'orders', col: 'id', typ: 'integer', not_null: true },
      {
        rel: 'orders',
        col: 'name',
        typ: 'character varying(255)',
        not_null: true,
      },
    ]),
    true,
  );
  assertEquals(
    matcher('app', [
      { rel: 'orders', col: 'id', typ: 'integer', not_null: true },
    ]),
    false,
  );
  assertEquals(
    matcher('app', [
      { rel: 'orders', col: 'id', typ: 'integer', not_null: true },
      { rel: 'orders', col: 'name', typ: 'text', not_null: true },
    ]),
    false,
  );
});

Deno.test('selectDbOperationExecutor honors --mode direct even when aspire/apphost.mts exists', async () => {
  await withTempProject(async (dir) => {
    const fs = new DenoFileSystem();
    await Deno.mkdir(join(dir, 'aspire'), { recursive: true });
    await Deno.writeTextFile(
      join(dir, 'aspire', 'apphost.mts'),
      '// apphost\n',
    );
    const direct = await selectDbOperationExecutor(dir, fs, { mode: 'direct' });
    assert(direct instanceof DbWorkspaceTaskRunner);
  });
});

Deno.test('readDrizzleCliContext resolves local SQLite DataPath fallback and still fails closed on requireReadOnly', async () => {
  await withTempProject(async (dir) => {
    await Deno.writeTextFile(
      join(dir, 'appsettings.json'),
      generateAppsettings({
        name: 'local-shop',
        dbEngine: 'sqlite',
        databaseDriver: 'drizzle',
      }),
    );
    const ctx = await readDrizzleCliContext({ projectRoot: dir });
    assertEquals(ctx.target, 'main');
    assertEquals(ctx.engine, 'sqlite');
    assertEquals(ctx.connectionUrl, join(dir, '.data/main/local_shop.db'));
    assertStringIncludes(ctx.physicalTarget, 'sqlite://');

    const err = await assertRejects(
      () => readDrizzleCliContext({ projectRoot: dir, requireReadOnly: true }),
      DbError,
    );
    assertEquals(err.code, 'db.policy.denied');
  });
});

Deno.test('applyLatestMigrationPlan (#3340) serializes via applyLatest, falls back cleanly for legacy ports, and keeps expectedDigest and plan drift fail-closed', async () => {
  const sqlText = 'CREATE TABLE "app"."items" ("id" int PRIMARY KEY);';
  const digest = await migrationDigest(sqlText);
  const space = {
    id: 'app',
    namespace: 'app',
    dialect: 'postgres' as const,
    dependsOn: [] as const,
    extensions: [] as const,
    migrations: [{ id: '0001_init', sql: sqlText, digest }],
  };

  // Deterministic barrier-synchronized store (zero setTimeout races).
  function makeBarrierStore() {
    let locked = Promise.resolve();
    const journal: { id: string; appliedAt: string; digest: string }[] = [];
    let catalogDigest = '0'.repeat(64);
    let matchesSchema = false;
    let lockEntered!: () => void;
    const enteredFirstLock = new Promise<void>((r) => {
      lockEntered = r;
    });
    let releaseFirstLock!: () => void;
    const holdFirstLock = new Promise<void>((r) => {
      releaseFirstLock = r;
    });
    let lockHoldCount = 0;

    const inspect = () =>
      Promise.resolve({
        catalogDigest,
        matchesSchema,
        journal: [...journal],
      });

    const store: MigrationStore = {
      target: 'main',
      inspect,
      extension: () => Promise.resolve(undefined),
      withLock<T>(
        work: (session: Parameters<Parameters<MigrationStore['withLock']>[0]>[0]) => Promise<T>,
      ): Promise<T> {
        const prev = locked;
        let unlock!: () => void;
        locked = new Promise<void>((r) => {
          unlock = r;
        });
        return (async () => {
          await prev;
          const callNum = ++lockHoldCount;
          try {
            return await work({
              inspect,
              extension: () => Promise.resolve(undefined),
              install: () => Promise.resolve(),
              async commit(step) {
                if (callNum === 1) {
                  lockEntered();
                  await holdFirstLock;
                }
                journal.push({
                  id: step.id,
                  appliedAt: new Date().toISOString(),
                  digest: step.digest,
                });
                catalogDigest = 'a'.repeat(64);
                matchesSchema = true;
              },
            });
          } finally {
            unlock();
          }
        })();
      },
    };
    return { store, enteredFirstLock, releaseFirst: () => releaseFirstLock() };
  }

  // 1. Standard MigrationPort with applyLatest: both callers serialize under one lock with 1 attempt each.
  const sim = makeBarrierStore();
  const port1 = createMigrationPort({ target: 'main', store: sim.store, spaces: [space] });
  const port2 = createMigrationPort({ target: 'main', store: sim.store, spaces: [space] });
  let beforeApplyCalls = 0;

  const p1 = applyLatestMigrationPlan(port1, 'main', {
    beforeApply: () => {
      beforeApplyCalls++;
      return Promise.resolve();
    },
  });
  await sim.enteredFirstLock;
  const p2 = applyLatestMigrationPlan(port2, 'main');
  sim.releaseFirst();

  const [r1, r2] = await Promise.all([p1, p2]);
  assertEquals(beforeApplyCalls, 1);
  assertEquals(r1.receipt.applied, ['app.0001_init']);
  assertEquals(r1.attempts, 1);
  assertEquals(r2.receipt.applied, []);
  assertEquals(r2.attempts, 1);

  // 2. Fallback custom MigrationPort without applyLatest: deterministic barrier proves bounded re-plan.
  const legacySim = makeBarrierStore();
  const raw1 = createMigrationPort({ target: 'main', store: legacySim.store, spaces: [space] });
  const raw2 = createMigrationPort({ target: 'main', store: legacySim.store, spaces: [space] });
  let legacy2PlanFinished!: () => void;
  const legacy2Planned = new Promise<void>((r) => {
    legacy2PlanFinished = r;
  });
  let legacy2PlanCount = 0;
  const legacyPort1 = { plan: raw1.plan, apply: raw1.apply };
  const legacyPort2 = {
    async plan(target: string) {
      const plan = await raw2.plan(target);
      legacy2PlanCount++;
      if (legacy2PlanCount === 1) legacy2PlanFinished();
      return plan;
    },
    apply: raw2.apply,
  };
  const lp1 = applyLatestMigrationPlan(legacyPort1, 'main');
  await legacySim.enteredFirstLock;
  const lp2 = applyLatestMigrationPlan(legacyPort2, 'main');
  await legacy2Planned;
  legacySim.releaseFirst();
  const [lr1, lr2] = await Promise.all([lp1, lp2]);
  assertEquals(lr1.receipt.applied, ['app.0001_init']);
  assertEquals(lr1.attempts, 1);
  assertEquals(lr2.receipt.applied, []);
  assertEquals(lr2.attempts, 2);

  // 3. Pre-approved plan (expectedDigest set) NEVER calls applyLatest and NEVER retries on stale_plan.
  let strictApplyCalls = 0;
  let strictApplyLatestCalls = 0;
  const strictErr = await assertRejects(
    () =>
      applyLatestMigrationPlan(
        {
          plan: () => Promise.resolve({ digest: 'expected-sha' }),
          apply: () => {
            strictApplyCalls++;
            return Promise.reject(new DbError('db.migration.stale_plan', { target: 'main' }));
          },
          applyLatest: () => {
            strictApplyLatestCalls++;
            return Promise.resolve({ applied: [] });
          },
        },
        'main',
        { expectedDigest: 'expected-sha' },
      ),
    DbError,
  );
  assertEquals(strictErr.code, 'db.migration.stale_plan');
  assertEquals(strictApplyCalls, 1);
  assertEquals(strictApplyLatestCalls, 0);

  // 4. Drift thrown by port.plan() on a fallback port NEVER retries (fails immediately on attempt 1).
  let driftPlanCalls = 0;
  const driftErr = await assertRejects(
    () =>
      applyLatestMigrationPlan(
        {
          plan: () => {
            driftPlanCalls++;
            return Promise.reject(new DbError('db.migration.stale_plan', { target: 'main' }));
          },
          apply: () => Promise.resolve({ applied: [] }),
        },
        'main',
      ),
    DbError,
  );
  assertEquals(driftErr.code, 'db.migration.stale_plan');
  assertEquals(driftPlanCalls, 1);

  // 5. Persistent stale_plan on fallback port stops cleanly after maxAttempts (4).
  let persistentApplyCalls = 0;
  const exhaustedErr = await assertRejects(
    () =>
      applyLatestMigrationPlan(
        {
          plan: () => Promise.resolve({ digest: 'd' }),
          apply: () => {
            persistentApplyCalls++;
            return Promise.reject(new DbError('db.migration.stale_plan', { target: 'main' }));
          },
        },
        'main',
      ),
    DbError,
  );
  assertEquals(exhaustedErr.code, 'db.migration.stale_plan');
  assertEquals(persistentApplyCalls, 4);

  // 6. Generated PostgreSQL migrate.ts uses single-lock applyLatest & advisory role lock;
  //    generated seed.ts serializes via transactional advisory lock.
  const pgMigrate = generateDrizzleMigrateScript({ configKey: 'main' });
  assertStringIncludes(pgMigrate, 'port.applyLatest(target)');
  assertStringIncludes(pgMigrate, 'pg_advisory_xact_lock');
  const pgSeed = generateDrizzleSeedScript({
    configKey: 'main',
    modelName: 'Order',
    tableName: 'orders',
  });
  assertStringIncludes(pgSeed, 'handle.transaction');
  assertStringIncludes(pgSeed, "hashtextextended('netscript:seed', 0)");
});
