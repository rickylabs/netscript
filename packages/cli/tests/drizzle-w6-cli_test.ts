import { assert, assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { join } from '@std/path';
import { DbError } from '@netscript/database/contracts';
import { migrationDigest } from '@netscript/database-drizzle/migrations';
import { DenoFileSystem } from '../src/kernel/adapters/runtime/file-system/deno-file-system.ts';
import { Scaffolder } from '../src/kernel/adapters/scaffold/scaffolder.ts';
import { StringTemplateAdapter } from '../src/kernel/adapters/scaffold/template-adapter.ts';
import { DatabaseScaffolder } from '../src/kernel/adapters/database/scaffolder.ts';
import { ServiceScaffolder } from '../src/kernel/adapters/service/scaffolder.ts';
import {
  fastMigrationDigest,
  inspectDrizzleWorkspace,
  tryRunDbCheckFastPath,
} from '../src/kernel/adapters/database/drizzle/db-check-fast-path.ts';
import {
  buildMatchesCatalogCallback,
  parseExpectedCatalogFromSnapshot,
} from '../src/kernel/adapters/database/drizzle/catalog-matcher.ts';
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

async function withTempProject(fn: (dir: string) => Promise<void>): Promise<void> {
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
    assertEquals(await fastMigrationDigest(sample), await migrationDigest(sample));
  }
});

Deno.test('Drizzle PG 18 scaffold emits main target, RoleScoped, AutoSeed, zero Prisma/pg, and pure-Zod DTO', async () => {
  await DEFAULT_TEMPLATE_REGISTRY.hydrate();
  await withTempProject(async (dir) => {
    await scaffoldDrizzleFixture(dir);

    const appsettings = JSON.parse(await Deno.readTextFile(join(dir, 'appsettings.json')));
    assertEquals(appsettings.NetScript.PrimaryDatabase, 'main');
    assertEquals(appsettings.NetScript.Databases.main.AutoMigrate, 'on-start');
    assertEquals(appsettings.NetScript.Databases.main.AutoSeed, 'on-empty');
    assertEquals(appsettings.NetScript.Databases.main.RoleScoped, true);
    assertEquals(appsettings.NetScript.Databases.main.Studio, undefined);
    assertEquals(appsettings.NetScript.Tools, {});

    const dbDenoJson = await Deno.readTextFile(join(dir, 'database', 'postgres', 'deno.json'));
    assert(!dbDenoJson.includes('@prisma/'), 'database deno.json must not reference @prisma/*');
    assert(!dbDenoJson.includes('"pg"'), 'database deno.json must not reference npm:pg');
    assertStringIncludes(dbDenoJson, '@netscript/database-drizzle-postgres');

    const dtoSource = await Deno.readTextFile(
      join(dir, 'database', 'postgres', 'spaces', 'app', 'dto.ts'),
    );
    assert(!dtoSource.includes('drizzle-orm'), 'emitted dto.ts must have zero drizzle-orm imports');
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
    const svcMain = await Deno.readTextFile(join(dir, 'services', 'orders', 'src', 'main.ts'));
    assertStringIncludes(svcMain, 'createDrizzleOrdersRepository(db)');
    assertStringIncludes(svcMain, 'db,');
    assert(!svcMain.includes('Prisma'));
  });
});

Deno.test('Drizzle driver rejects non-PostgreSQL engines with DbError(db.capability.unsupported)', async () => {
  await withTempProject(async (dir) => {
    const fs = new DenoFileSystem();
    const tpl = new StringTemplateAdapter(fs);
    const dbScaffolder = new DatabaseScaffolder(new Scaffolder(tpl, fs), fs, tpl);
    for (const engine of ['mysql', 'mssql', 'sqlite'] as const) {
      const err = await assertRejects(
        () =>
          dbScaffolder.scaffold({
            projectName: 'demo',
            targetPath: dir,
            engine,
            driver: 'drizzle',
            importMode: 'jsr',
          }),
        DbError,
      );
      assertEquals(err.code, 'db.capability.unsupported');
    }
  });
});

Deno.test('offline db check catches tampered digests, snapshot drift, cycles, and undeclared FKs (exit 4)', async () => {
  await withTempProject(async (dir) => {
    await scaffoldDrizzleFixture(dir);

    const clean = await inspectDrizzleWorkspace({ projectRoot: dir });
    assertEquals(clean.ok, true);
    assertEquals(clean.exitCode, 0);

    // 1. Tamper digest -> exit 4
    const migPath = join(dir, 'database', 'postgres', 'spaces', 'app', 'migrations.generated.ts');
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
    const schemaPath = join(dir, 'database', 'postgres', 'spaces', 'app', 'schema.ts');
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
      args: ['run', '--allow-all', CLI_BIN, 'db', 'check', '--project-root', dir, '--json'],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(warmup.code, 0);

    // Measured warm invocation MUST stay < 200ms.
    const started = performance.now();
    const measured = await new Deno.Command(Deno.execPath(), {
      args: ['run', '--allow-all', CLI_BIN, 'db', 'check', '--project-root', dir, '--json'],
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
    const migPath = join(dir, 'database', 'postgres', 'spaces', 'app', 'migrations.generated.ts');
    const origMig = await Deno.readTextFile(migPath);
    await Deno.writeTextFile(
      migPath,
      origMig.replace(/digest:\s*["'][a-f0-9]+["']/, 'digest: "bad000"'),
    );
    const tampered = await new Deno.Command(Deno.execPath(), {
      args: ['run', '--allow-all', CLI_BIN, 'db', 'check', '--project-root', dir, '--json'],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(tampered.code, 4);
    const tamperedJson = JSON.parse(new TextDecoder().decode(tampered.stdout).trim());
    assertEquals(tamperedJson.ok, false);
    assertEquals(tamperedJson.exitCode, 4);
  });
});

Deno.test('db push refuses CI/production and db studio refuses drizzle-studio with DbError', async () => {
  const noopPorts = {
    plan: () => Promise.resolve({}),
    generate: () => Promise.resolve({}),
    migrate: () => Promise.resolve({ plan: {}, receipt: {}, schemas: [] }),
    reset: () => Promise.resolve({ plan: {}, receipt: {}, schemas: [] }),
    push: () => Promise.resolve({}),
    check: () => Promise.resolve({ ok: true, exitCode: 0 as const }),
    pull: () => Promise.resolve({}),
    dtoEmit: () => Promise.resolve({}),
    provisionRoles: () => Promise.resolve(),
    seed: () => Promise.resolve({}),
    doctor: () => Promise.resolve({ ok: true }),
    startPgWeb: () => Promise.resolve({ exitCode: 0, message: 'started' }),
  };

  for (const env of [{ CI: 'true' }, { NETSCRIPT_ENV: 'production' }]) {
    const err = await assertRejects(
      () =>
        runDrizzleDbOperation(
          {
            verb: 'push',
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

Deno.test('prisma-schema-parser converts Decimal, cuid(), @updatedAt, @map, and @@map to Drizzle + pure-Zod DTO', () => {
  const prismaSource = `
enum InvoiceStatus {
  DRAFT
  PAID
  @@map("invoice_status")
}

model Invoice {
  id        String        @id @default(cuid())
  total     Decimal       @db.Decimal(12, 2)
  status    InvoiceStatus @default("DRAFT")
  external  String?       @map("external_ref")
  tags      String[]
  updatedAt DateTime      @updatedAt @map("updated_at")
  @@map("invoices")
}
`;
  const parsed = parsePrismaSchema(prismaSource);
  assertEquals(parsed.enums.length, 1);
  assertEquals(parsed.models.length, 1);
  assertEquals(parsed.models[0].tableName, 'invoices');

  const converted = convertPrismaToDrizzleSpace(parsed, { pgSchemaName: 'public' });
  assertStringIncludes(converted.schemaTs, 'numeric("total", { precision: 12, scale: 2 })');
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
});

Deno.test('adoptPrismaDatabase returns exit 2 on preflight failure and exit 3 on declined confirmation', async () => {
  let executed = false;
  let cutover = false;

  const failed = await adoptPrismaDatabase(
    { projectRoot: '/tmp/a', target: 'main', ownerUrl: 'postgresql://u:p@127.0.0.1:5432/db' },
    {
      preflight: () =>
        Promise.resolve({
          ok: false,
          target: 'main',
          spaces: [],
          unknownColumns: [],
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
        return Promise.resolve({ target: 'main', adoptedSpaces: [], skippedSpaces: [] });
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
    { projectRoot: '/tmp/a', target: 'main', ownerUrl: 'postgresql://u:p@127.0.0.1:5432/db' },
    {
      preflight: () =>
        Promise.resolve({
          ok: true,
          target: 'main',
          spaces: [],
          unknownColumns: [],
          checkViolations: [],
        }),
      confirm: () => Promise.resolve(false),
      executeSpaces: () => {
        executed = true;
        return Promise.resolve({ target: 'main', adoptedSpaces: [], skippedSpaces: [] });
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
      { rel: 'orders', col: 'name', typ: 'character varying(255)', not_null: true },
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
    await Deno.writeTextFile(join(dir, 'aspire', 'apphost.mts'), '// apphost\n');
    const direct = await selectDbOperationExecutor(dir, fs, { mode: 'direct' });
    assert(direct instanceof DbWorkspaceTaskRunner);
  });
});
