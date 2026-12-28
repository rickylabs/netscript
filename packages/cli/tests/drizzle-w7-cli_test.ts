import { assert, assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { dirname, fromFileUrl, join, toFileUrl } from '@std/path';
import { DbError } from '@netscript/database/contracts';
import { NetScriptConfigSchema } from '@netscript/aspire/config';
import { DenoFileSystem } from '../src/kernel/adapters/runtime/file-system/deno-file-system.ts';
import { Scaffolder } from '../src/kernel/adapters/scaffold/scaffolder.ts';
import { StringTemplateAdapter } from '../src/kernel/adapters/scaffold/template-adapter.ts';
import { DatabaseScaffolder } from '../src/kernel/adapters/database/scaffolder.ts';
import { inspectDrizzleWorkspace } from '../src/kernel/adapters/database/drizzle/db-check-fast-path.ts';
import {
  parseExpectedCatalogFromDdl,
  readDrizzleCliContext,
  runDrizzleCheck,
  runDrizzleMigrate,
  runDrizzlePlan,
  runDrizzleReset,
  runDrizzleSync,
} from '../src/kernel/adapters/database/drizzle/control-plane-adapter.ts';
import {
  diagnoseDrizzleTarget,
  provisionScopedRoles,
} from '../src/kernel/adapters/database/drizzle/role-and-seed-adapter.ts';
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
  assertStringIncludes(sqliteServices.content, '".data/main"');
  assertStringIncludes(
    sqliteServices.content,
    '.map((dir) => `--allow-write=${resolveWorkspacePath(appHostDir, dir)}`)',
  );
  assertStringIncludes(
    sqliteServices.content,
    'buildSqliteDatabaseUrl(appHostDir, config.PrimaryDatabase, sqliteDatabase.DatabaseName ?? `${config.PrimaryDatabase}.db`, sqliteDatabase.DataPath)',
  );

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
  assertStringIncludes(tursoLocalServices.content, '".data/edge"');
  assertStringIncludes(
    tursoLocalServices.content,
    '.map((dir) => `--allow-write=${resolveWorkspacePath(appHostDir, dir)}`)',
  );
});

Deno.test('Live SQLite db check catches out-of-band column drift and DDL parser handles MySQL/MSSQL options', async () => {
  await DEFAULT_TEMPLATE_REGISTRY.hydrate();
  await withTempProject(async (dir) => {
    const fs = new DenoFileSystem();
    const tpl = new StringTemplateAdapter(fs);
    const dbScaffolder = new DatabaseScaffolder(new Scaffolder(tpl, fs), fs, tpl);

    await fs.writeFile(
      join(dir, 'appsettings.json'),
      generateAppsettings({
        name: 'drift-sqlite',
        dbEngine: 'sqlite',
        databaseDriver: 'drizzle',
        service: { name: 'orders' },
      }),
    );

    await dbScaffolder.scaffold({
      projectName: 'drift-sqlite',
      targetPath: dir,
      engine: 'sqlite',
      driver: 'drizzle',
      configKey: 'main',
      modelName: 'Order',
      importMode: 'jsr',
      overwrite: true,
    });

    const dbFile = join(dir, 'nested', 'dir', 'drift.db');
    const ctx = await readDrizzleCliContext({ projectRoot: dir, url: `file:${dbFile}` });

    await runDrizzleMigrate({
      target: ctx.target,
      engine: ctx.engine,
      workspaceDir: ctx.workspaceDir,
      connectionUrl: ctx.connectionUrl!,
    });

    const clean = await runDrizzleCheck({
      projectRoot: dir,
      target: ctx.target,
      engine: ctx.engine,
      workspaceDir: ctx.workspaceDir,
      live: true,
      connectionUrl: ctx.connectionUrl!,
    });
    assertEquals(clean.ok, true);
    assertEquals(clean.exitCode, 0);

    // Mutate the live table out-of-band and verify live check detects catalog drift.
    const { DatabaseSync } = await import('node:sqlite');
    const raw = new DatabaseSync(dbFile);
    try {
      raw.exec('ALTER TABLE "app__orders" DROP COLUMN "status"');
    } finally {
      raw.close();
    }

    const drifted = await runDrizzleCheck({
      projectRoot: dir,
      target: ctx.target,
      engine: ctx.engine,
      workspaceDir: ctx.workspaceDir,
      live: true,
      connectionUrl: ctx.connectionUrl!,
    });
    assertEquals(drifted.ok, false);
    assertEquals(drifted.exitCode, 4);
    assertEquals(drifted.changedSpaces, ['app']);
  });

  const mysqlCatalog = parseExpectedCatalogFromDdl(
    'CREATE TABLE IF NOT EXISTS `app__orders` (`id` int PRIMARY KEY NOT NULL, `name` varchar(255) NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;',
    'mysql',
  );
  assertEquals(mysqlCatalog.get('app__orders')?.get('name')?.typeNorm, 'varchar(255)');

  const mssqlCatalog = parseExpectedCatalogFromDdl(
    "IF OBJECT_ID('[app].[orders]', 'U') IS NULL CREATE TABLE [app].[orders] ([id] int IDENTITY(1,1) PRIMARY KEY NOT NULL, [name] nvarchar(255) NOT NULL);",
    'mssql',
  );
  assertEquals(mssqlCatalog.get('orders')?.get('name')?.typeNorm, 'nvarchar(255)');
});

Deno.test('Generated non-PG scripts wire role provisioning, Turso Sync/External env, and fail-closed resets', async () => {
  await DEFAULT_TEMPLATE_REGISTRY.hydrate();

  for (const engine of ['mysql', 'mssql', 'sqlite', 'turso'] as const) {
    await withTempProject(async (dir) => {
      const fs = new DenoFileSystem();
      const tpl = new StringTemplateAdapter(fs);
      const dbScaffolder = new DatabaseScaffolder(new Scaffolder(tpl, fs), fs, tpl);

      await fs.writeFile(
        join(dir, 'appsettings.json'),
        generateAppsettings({
          name: `gen-${engine}`,
          dbEngine: engine,
          databaseDriver: 'drizzle',
          service: { name: 'orders' },
        }),
      );
      await dbScaffolder.scaffold({
        projectName: `gen-${engine}`,
        targetPath: dir,
        engine,
        driver: 'drizzle',
        configKey: 'main',
        modelName: 'Order',
        importMode: 'jsr',
        overwrite: true,
      });

      const migrateSrc = await Deno.readTextFile(
        join(dir, 'database', engine, 'scripts', 'migrate.ts'),
      );
      const seedSrc = await Deno.readTextFile(
        join(dir, 'database', engine, 'scripts', 'seed.ts'),
      );
      const registrySrc = await Deno.readTextFile(join(dir, 'database', 'registry.ts'));

      assertStringIncludes(migrateSrc, 'port.applyLatest(target)');

      if (engine === 'mysql') {
        assertStringIncludes(migrateSrc, 'NETSCRIPT_DB_ROLE_SCOPED');
        assertStringIncludes(migrateSrc, 'mysqlStringLiteral');
        assertStringIncludes(migrateSrc, 'quoteMysqlGrantDatabase');
        assertStringIncludes(migrateSrc, "GET_LOCK('netscript:provision_roles'");
        assertStringIncludes(seedSrc, 'GET_LOCK(');
        assert(!migrateSrc.includes('FLUSH PRIVILEGES'));
        assertStringIncludes(migrateSrc, "ESCAPE '\\\\\\\\'");
      } else if (engine === 'mssql') {
        assertStringIncludes(migrateSrc, 'NETSCRIPT_DB_ROLE_SCOPED');
        assertStringIncludes(migrateSrc, 'sp_getapplock');
        assertStringIncludes(migrateSrc, 'ERROR_NUMBER() <> 15025');
        assertStringIncludes(seedSrc, 'sp_getapplock');
        assertStringIncludes(migrateSrc, 'sys.foreign_keys');
      } else if (engine === 'sqlite') {
        assertStringIncludes(migrateSrc, 'Deno.mkdir(parentDir, { recursive: true })');
        assertStringIncludes(migrateSrc, '--reset');
        assertStringIncludes(seedSrc, 'd.transaction(');
      } else if (engine === 'turso') {
        assertStringIncludes(registrySrc, 'NETSCRIPT_DB_TURSO_MODE');
        assertStringIncludes(registrySrc, 'NETSCRIPT_DB_SYNC_URL');
        assertStringIncludes(registrySrc, 'NETSCRIPT_DB_AUTH_TOKEN');
        assertStringIncludes(migrateSrc, '--sync');
        assertStringIncludes(migrateSrc, 'NETSCRIPT_DB_SYNC_URL');
        assertStringIncludes(seedSrc, 'NETSCRIPT_DB_TURSO_MODE');
        assertStringIncludes(seedSrc, 'd.transaction(');
      }
    });
  }

  // Fail-closed role provisioning when runtimePassword is missing on MySQL/MSSQL.
  await assertRejects(
    () =>
      provisionScopedRoles({
        target: 'main',
        engine: 'mysql',
        ownerUrl: 'mysql://root:pw@127.0.0.1:3306/app',
        schemas: ['app'],
      }),
    DbError,
    'db.policy.denied',
  );
  await assertRejects(
    () =>
      provisionScopedRoles({
        target: 'main',
        engine: 'mssql',
        ownerUrl: 'Server=127.0.0.1,1433;Database=app;User ID=sa;Password=pw',
        schemas: ['app'],
      }),
    DbError,
    'db.policy.denied',
  );

  // Fail-closed db reset on remote Turso Sync/External targets.
  await withTempProject(async (dir) => {
    const fs = new DenoFileSystem();
    const tpl = new StringTemplateAdapter(fs);
    const dbScaffolder = new DatabaseScaffolder(new Scaffolder(tpl, fs), fs, tpl);
    await dbScaffolder.scaffold({
      projectName: 'turso-reset',
      targetPath: dir,
      engine: 'turso',
      driver: 'drizzle',
      configKey: 'edge',
      modelName: 'Order',
      importMode: 'jsr',
      overwrite: true,
    });
    for (const mode of ['Sync', 'External'] as const) {
      await assertRejects(
        () =>
          runDrizzleReset({
            target: 'edge',
            engine: 'turso',
            mode,
            workspaceDir: join(dir, 'database', 'turso'),
            connectionUrl: mode === 'External' ? 'libsql://example.turso.io' : 'file:replica.db',
          }),
        DbError,
        'db.capability.unsupported',
      );
    }
  });
});

Deno.test('W7 (#3340): generated SQLite and Turso migrate.ts + seed.ts survive real multi-process concurrency with zero errors and zero duplicate seed rows', async () => {
  const repoRoot = join(dirname(fromFileUrl(import.meta.url)), '..', '..', '..');
  const rootDenoJson = JSON.parse(await Deno.readTextFile(join(repoRoot, 'deno.json'))) as {
    readonly catalog?: Readonly<Record<string, string>>;
  };
  const catalog = rootDenoJson.catalog ?? {};
  const workspacePackages = [
    'database',
    'database-drizzle',
    'database-drizzle-sqlite',
    'database-drizzle-turso',
  ] as const;
  const localImports: Record<string, string> = {};
  for (const [dep, ver] of Object.entries(catalog)) {
    localImports[dep] = ver.includes(':') ? ver : `npm:${dep}@${ver}`;
  }
  const cliDenoJson = JSON.parse(
    await Deno.readTextFile(join(repoRoot, 'packages', 'cli', 'deno.json')),
  ) as { readonly imports?: Readonly<Record<string, string>> };
  for (const [key, val] of Object.entries(cliDenoJson.imports ?? {})) {
    if (key.startsWith('@std/')) localImports[key] = val;
  }
  for (const pkg of workspacePackages) {
    const pkgDir = join(repoRoot, 'packages', pkg);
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

  for (const engine of ['sqlite', 'turso'] as const) {
    await withTempProject(async (dir) => {
      const fs = new DenoFileSystem();
      const tpl = new StringTemplateAdapter(fs);
      const dbScaffolder = new DatabaseScaffolder(new Scaffolder(tpl, fs), fs, tpl);
      await dbScaffolder.scaffold({
        projectName: `race-${engine}`,
        targetPath: dir,
        engine,
        driver: 'drizzle',
        configKey: 'main',
        modelName: 'Order',
        importMode: 'jsr',
        overwrite: true,
      });

      const testConfig = join(dir, 'test-deno.json');
      await Deno.writeTextFile(
        testConfig,
        JSON.stringify({ catalog, imports: localImports }, null, 2),
      );

      const migrateScript = join(dir, 'database', engine, 'scripts', 'migrate.ts');
      const rounds = 6;
      for (let round = 0; round < rounds; round++) {
        const dbPath = join(dir, `race-${engine}-${round}.db`);
        const env: Record<string, string> = {
          CI: 'false',
          NETSCRIPT_ENV: 'development',
          DATABASE_URL: dbPath,
          ConnectionStrings__main: dbPath,
          NETSCRIPT_DB_TARGET: 'main',
          NETSCRIPT_DB_AUTO_SEED: 'on-empty',
          NO_COLOR: '1',
        };
        const runs = [0, 1].map(() =>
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
            cwd: repoRoot,
            env,
            stdout: 'piped',
            stderr: 'piped',
          }).output()
        );
        const outputs = await Promise.all(runs);
        const appliedCounts: number[] = [];
        let seededCount = 0;
        let expectedRows = 0;
        for (const out of outputs) {
          const stderr = new TextDecoder().decode(out.stderr).trim();
          const stdout = new TextDecoder().decode(out.stdout).trim();
          assert(
            out.success,
            `${engine} round ${round} generated migrate.ts failed (code ${out.code}): ${
              stderr || stdout
            }`,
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
        assertEquals(
          appliedCounts.sort((a, b) => a - b),
          [0, 1],
          `${engine} round ${round} expected [0, 1] applied migrations, got ${
            JSON.stringify(appliedCounts)
          }`,
        );
        assertEquals(
          seededCount,
          1,
          `${engine} round ${round} expected exactly 1 process to seed on-empty, got ${seededCount}`,
        );
        assert(expectedRows > 0, `${engine} round ${round} expected insertedRows > 0`);

        // Verify exact row count in database — zero duplicated seed rows!
        if (engine === 'sqlite') {
          const { DatabaseSync } = await import('node:sqlite');
          const db = new DatabaseSync(dbPath, { readOnly: true });
          try {
            const row = db.prepare('SELECT COUNT(*) AS cnt FROM "app__orders"').get() as {
              readonly cnt: number;
            };
            assertEquals(Number(row.cnt), expectedRows);
          } finally {
            db.close();
          }
        } else {
          const { defineDatabase, defineDbSpace, turso } = await import(
            '@netscript/database-drizzle-turso'
          );
          const { sql } = await import('drizzle-orm');
          const checkSpace = defineDbSpace('app', { schema: {}, migrations: [] });
          const handle = await defineDatabase({
            targets: { main: turso({ mode: 'Local', connection: dbPath }) },
            spaces: { main: [checkSpace] },
          }).connect();
          try {
            const rows = await handle.spaces.app.execute((d) =>
              d.all<{ readonly cnt: number }>(sql`SELECT COUNT(*) AS cnt FROM "app__orders"`)
            );
            assertEquals(Number(rows[0]?.cnt ?? -1), expectedRows);
          } finally {
            await handle.close();
          }
        }
      }
    });
  }
});
