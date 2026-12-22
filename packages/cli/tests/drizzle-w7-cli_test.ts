import { assert, assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { join } from '@std/path';
import { DbError } from '@netscript/database/contracts';
import { NetScriptConfigSchema } from '@netscript/aspire/config';
import { DenoFileSystem } from '../src/kernel/adapters/runtime/file-system/deno-file-system.ts';
import { Scaffolder } from '../src/kernel/adapters/scaffold/scaffolder.ts';
import { StringTemplateAdapter } from '../src/kernel/adapters/scaffold/template-adapter.ts';
import { DatabaseScaffolder } from '../src/kernel/adapters/database/scaffolder.ts';
import { inspectDrizzleWorkspace } from '../src/kernel/adapters/database/drizzle/db-check-fast-path.ts';
import {
  readDrizzleCliContext,
  runDrizzleCheck,
  runDrizzleMigrate,
  runDrizzlePlan,
  runDrizzleSync,
} from '../src/kernel/adapters/database/drizzle/control-plane-adapter.ts';
import { diagnoseDrizzleTarget } from '../src/kernel/adapters/database/drizzle/role-and-seed-adapter.ts';
import { emitPluginDbSpace } from '../src/kernel/application/database/emit-plugin-db-space.ts';
import { runDrizzleDbOperation } from '../src/kernel/application/database/run-drizzle-db-operation.ts';
import { generateAppsettings } from '../src/kernel/templates/aspire/generate-appsettings.ts';
import { HelpersGeneratorPipeline } from '../src/kernel/templates/aspire/helpers/helpers-generator-pipeline.ts';
import { DEFAULT_TEMPLATE_REGISTRY } from '../src/kernel/application/registries/template-registry.ts';
import type { DbEngine } from '../src/kernel/domain/db-engine.ts';

async function withTempProject(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await Deno.makeTempDir({ prefix: 'ns-drizzle-w7-' });
  try {
    await fn(dir);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

Deno.test('Multi-engine Drizzle scaffolder produces isolated workspaces passing offline db check', async () => {
  await DEFAULT_TEMPLATE_REGISTRY.hydrate();
  const engines: readonly DbEngine[] = ['postgres', 'mysql', 'mssql', 'sqlite', 'turso'];

  for (const engine of engines) {
    await withTempProject(async (dir) => {
      const fs = new DenoFileSystem();
      const tpl = new StringTemplateAdapter(fs);
      const dbScaffolder = new DatabaseScaffolder(new Scaffolder(tpl, fs), fs, tpl);

      await fs.writeFile(
        join(dir, 'appsettings.json'),
        generateAppsettings({
          name: `demo-${engine}`,
          dbEngine: engine,
          databaseDriver: 'drizzle',
          service: { name: 'orders' },
        }),
      );

      await dbScaffolder.scaffold({
        projectName: `demo-${engine}`,
        targetPath: dir,
        engine,
        driver: 'drizzle',
        configKey: 'main',
        modelName: 'Order',
        importMode: 'jsr',
        overwrite: true,
      });

      const dbDenoJson = await Deno.readTextFile(join(dir, 'database', engine, 'deno.json'));
      assertStringIncludes(dbDenoJson, `@netscript/database-drizzle-${engine}`);
      assert(!dbDenoJson.includes('@prisma/'));
      // Engine isolation: must not import other engine adapters.
      for (const other of engines) {
        if (other !== engine) {
          assert(!dbDenoJson.includes(`@netscript/database-drizzle-${other}`));
        }
      }

      const offline = await inspectDrizzleWorkspace({ projectRoot: dir });
      assertEquals(
        offline.findings,
        [],
        `expected 0 offline findings for ${engine}: ${JSON.stringify(offline.findings)}`,
      );
      assertEquals(offline.exitCode, 0);
    });
  }
});

Deno.test('SQLite Drizzle CLI lifecycle (plan, migrate, live check, doctor multi-writer warning) runs live', async () => {
  await withTempProject(async (dir) => {
    const fs = new DenoFileSystem();
    const tpl = new StringTemplateAdapter(fs);
    const dbScaffolder = new DatabaseScaffolder(new Scaffolder(tpl, fs), fs, tpl);

    // Configure two writer services targeting Local SQLite to verify RFC 0019 §9 advisory warning.
    const rawSettings = JSON.parse(
      generateAppsettings({
        name: 'edge-sqlite',
        dbEngine: 'sqlite',
        databaseDriver: 'drizzle',
        service: { name: 'orders' },
      }),
    );
    rawSettings.NetScript.Services.billing = {
      Runtime: 'deno',
      Entrypoint: 'src/main.ts',
    };
    await fs.writeFile(join(dir, 'appsettings.json'), JSON.stringify(rawSettings, null, 2));

    await dbScaffolder.scaffold({
      projectName: 'edge-sqlite',
      targetPath: dir,
      engine: 'sqlite',
      driver: 'drizzle',
      configKey: 'main',
      modelName: 'Order',
      importMode: 'jsr',
      overwrite: true,
    });

    const dbFile = join(dir, 'edge.db');
    const ctx = await readDrizzleCliContext({ projectRoot: dir, url: `file:${dbFile}` });
    assertEquals(ctx.engine, 'sqlite');
    assertEquals(ctx.writerCount, 2);

    const planned = await runDrizzlePlan({
      target: ctx.target,
      engine: ctx.engine,
      workspaceDir: ctx.workspaceDir,
      connectionUrl: ctx.connectionUrl!,
    });
    assertEquals(planned.migrations.length, 1);

    const migrated = await runDrizzleMigrate({
      target: ctx.target,
      engine: ctx.engine,
      workspaceDir: ctx.workspaceDir,
      connectionUrl: ctx.connectionUrl!,
    });
    assertEquals(migrated.receipt.applied.length, 1);

    const liveCheck = await runDrizzleCheck({
      projectRoot: dir,
      target: ctx.target,
      engine: ctx.engine,
      workspaceDir: ctx.workspaceDir,
      live: true,
      connectionUrl: ctx.connectionUrl!,
    });
    assertEquals(liveCheck.ok, true);
    assertEquals(liveCheck.exitCode, 0);

    const doctor = await diagnoseDrizzleTarget({
      target: ctx.target,
      engine: 'sqlite',
      mode: 'Local',
      writerCount: ctx.writerCount,
      ownerUrl: ctx.connectionUrl!,
      roleScopedExpected: false,
      cdcRoleExpected: false,
    });
    assertEquals(doctor.ok, true);
    assert(
      (doctor.warnings?.length ?? 0) >= 1 &&
        doctor.warnings![0]!.includes('Mode "Local"'),
      'expected multi-writer Local advisory warning in db doctor',
    );
  });
});

Deno.test('db sync fails closed on non-Sync targets and emitPluginDbSpace accepts all four dialects', async () => {
  await assertRejects(
    () =>
      runDrizzleSync({
        engine: 'sqlite',
        mode: 'Local',
        target: 'main',
        connectionUrl: ':memory:',
        action: 'status',
      }),
    DbError,
    'db.capability.unsupported',
  );

  await assertRejects(
    () =>
      runDrizzleDbOperation(
        {
          verb: 'sync',
          projectRoot: '/tmp',
          target: 'main',
          engine: 'turso',
          mode: 'Local',
          workspaceDir: '/tmp/database/turso',
          env: {},
        },
        {
          plan: () => Promise.resolve({}),
          generate: () => Promise.resolve({ status: 'no_changes' }),
          migrate: () => Promise.resolve({ schemas: [] }),
          reset: () => Promise.resolve({ schemas: [] }),
          push: () => Promise.resolve({ status: 'no_changes' }),
          check: () => Promise.resolve({ ok: true, exitCode: 0 }),
          pull: () => Promise.resolve({ status: 'no_changes' }),
          sync: runDrizzleSync,
          dtoEmit: () => Promise.resolve({}),
          provisionRoles: () => Promise.resolve(),
          seed: () => Promise.resolve({}),
          doctor: () => Promise.resolve({ ok: true }),
          startPgWeb: () => Promise.resolve({ exitCode: 0, message: '' }),
        },
      ),
    DbError,
    'db.capability.unsupported',
  );

  for (const dialect of ['postgres', 'mysql', 'mssql', 'sqlite'] as const) {
    const out = await emitPluginDbSpace(
      { pluginRoot: '/tmp/plug', dialect, verify: true },
      {
        execute: (req) =>
          Promise.resolve({
            ok: true,
            exitCode: 0,
            mode: 'verify',
            spaceId: `ns_${req.dialect}`,
            emissionPath: `/tmp/plug/database/${req.dialect}/emission.ts`,
            outputDir: `/tmp/plug/database/${req.dialect}`,
            files: ['dto.ts'],
            driftedFiles: [],
          }),
      },
    );
    assertEquals(out.ok, true);
  }

  await assertRejects(
    () =>
      emitPluginDbSpace(
        { pluginRoot: '/tmp/plug', dialect: 'pglite', verify: true },
        { execute: () => Promise.reject(new Error('should not execute')) },
      ),
    DbError,
    'db.capability.unsupported',
  );
});

Deno.test('HelpersGeneratorPipeline wires zero-FFI Drizzle SQLite and External Turso vs FFI Turso Local', async () => {
  await DEFAULT_TEMPLATE_REGISTRY.hydrate();
  const pipeline = new HelpersGeneratorPipeline();

  const drizzleSqliteCfg = NetScriptConfigSchema.parse({
    Name: 'sqlite-drizzle-app',
    PrimaryDatabase: 'main',
    Databases: {
      main: {
        Engine: 'Sqlite',
        Mode: 'Local',
        DataPath: '.data/main/app.db',
        AutoMigrate: 'on-start',
      },
    },
    Services: { orders: { Port: 4001 } },
  });
  const sqliteFiles = await pipeline.execute({ config: drizzleSqliteCfg, generateAppHost: false });
  const sqliteServices = sqliteFiles.find((f) => f.path.endsWith('register-services.mts'))!;
  assert(!sqliteServices.content.includes('--allow-ffi'));
  assertStringIncludes(sqliteServices.content, '--allow-write=.data/main');

  const tursoExtCfg = NetScriptConfigSchema.parse({
    Name: 'turso-ext-app',
    PrimaryDatabase: 'cloud',
    Databases: {
      cloud: {
        Engine: 'Turso',
        Mode: 'External',
        AuthTokenEnv: 'TURSO_AUTH_TOKEN',
        AutoMigrate: 'on-start',
      },
    },
    Services: { orders: { Port: 4001 } },
  });
  const tursoExtFiles = await pipeline.execute({ config: tursoExtCfg, generateAppHost: false });
  const tursoExtServices = tursoExtFiles.find((f) => f.path.endsWith('register-services.mts'))!;
  assert(!tursoExtServices.content.includes('--allow-ffi'));

  const tursoLocalCfg = NetScriptConfigSchema.parse({
    Name: 'turso-local-app',
    PrimaryDatabase: 'edge',
    Databases: {
      edge: {
        Engine: 'Turso',
        Mode: 'Local',
        DataPath: '.data/edge/app.db',
        AutoMigrate: 'on-start',
      },
    },
    Services: { orders: { Port: 4001 } },
  });
  const tursoLocalFiles = await pipeline.execute({ config: tursoLocalCfg, generateAppHost: false });
  const tursoLocalServices = tursoLocalFiles.find((f) => f.path.endsWith('register-services.mts'))!;
  assertStringIncludes(tursoLocalServices.content, '--allow-ffi');
  assertStringIncludes(tursoLocalServices.content, '--allow-write=.data/edge');
});
