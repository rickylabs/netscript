import { assert, assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { runKit } from '@netscript/database-drizzle/control-plane';
import { DEFAULT_TEMPLATE_REGISTRY } from '../src/kernel/application/registries/template-registry.ts';
import { MemoryFileSystemAdapter } from '../src/kernel/adapters/scaffold/memory-fs.ts';
import { Scaffolder } from '../src/kernel/adapters/scaffold/scaffolder.ts';
import { StringTemplateAdapter } from '../src/kernel/adapters/scaffold/template-adapter.ts';
import { DatabaseScaffolder } from '../src/kernel/adapters/database/scaffolder.ts';
import { DatabaseWorkspaceMutator } from '../src/kernel/adapters/database/workspace-mutator.ts';
import { findConfiguredDatabase } from '../src/kernel/adapters/database/workspace-resolver.ts';
import { buildDbTaskEnv } from '../src/kernel/adapters/database/operations/operation-runner-helpers.ts';
import { buildSpaceSnapshotJson } from '../src/kernel/adapters/database/drizzle/control-plane-adapter.ts';
import { TEMPLATE_KEYS } from '../src/kernel/assets/manifest.ts';
import { renderTemplateAssetSync } from '../src/kernel/adapters/templates/template-asset.ts';
import { addDb } from '../src/public/features/db/add/add-db.ts';
import { generateDrizzleMigrateScript } from '../src/kernel/templates/drizzle/generate-drizzle-scripts.ts';
import type { DbEngine } from '../src/kernel/domain/db-engine.ts';

await DEFAULT_TEMPLATE_REGISTRY.hydrate();

const noopFormatter = {
  formatContent: (content: string) => Promise.resolve(content),
  formatContents: (files: readonly { readonly content: string }[]) =>
    Promise.resolve(files.map((file) => file.content)),
  formatFiles: () => Promise.resolve({ success: true, code: 0, stdout: '', stderr: '' }),
};

Deno.test('B5: multi-DB db add defaults first DB to main, second to engine, rejects collisions before writes, and composes heterogeneous registry', async () => {
  const fs = new MemoryFileSystemAdapter();
  const templateAdapter = new StringTemplateAdapter(fs);
  const scaffolder = new Scaffolder(templateAdapter, fs);
  const dbScaffolder = new DatabaseScaffolder(scaffolder, fs, templateAdapter);
  const workspaceMutator = new DatabaseWorkspaceMutator(
    fs,
    scaffolder,
    templateAdapter,
    noopFormatter,
  );
  const projectRoot = '/project';

  await fs.writeFile(
    `${projectRoot}/deno.json`,
    JSON.stringify({ name: '@demo/workspace', workspace: [] }, null, 2) + '\n',
  );
  await fs.writeFile(
    `${projectRoot}/appsettings.json`,
    JSON.stringify(
      { NetScript: { Name: 'demo', Version: '1.0.0', Databases: {}, Tools: {} } },
      null,
      2,
    ) + '\n',
  );

  const deps = {
    fs,
    databaseScaffolder: dbScaffolder,
    workspaceMutator,
    regenerateHelpers: () => Promise.resolve([]),
  };

  // 1. First database defaults to configKey = 'main'
  const first = await addDb({ engine: 'postgres', projectRoot, overwrite: false }, deps);
  assertEquals(first.scaffold.configKey, 'main');
  assertStringIncludes(first.scaffold.workspaceDir, 'database/postgres');

  // 2. Second database without --name defaults to configKey = engine ('mysql')
  const second = await addDb({ engine: 'mysql', projectRoot, overwrite: false }, deps);
  assertEquals(second.scaffold.configKey, 'mysql');
  assertStringIncludes(second.scaffold.workspaceDir, 'database/mysql');

  // 3. Pre-write collision rejection leaves zero partial files on disk
  await assertRejects(
    () => addDb({ engine: 'sqlite', configKey: 'main', projectRoot, overwrite: false }, deps),
    Error,
    'already exists',
  );
  assertEquals(
    await fs.exists(`${projectRoot}/database/sqlite/deno.json`),
    false,
    'Colliding db add must fail before writing any sqlite workspace files',
  );

  // 4. Heterogeneous database/registry.ts composes both engines and preserves primaryTarget = 'main'
  const registrySrc = await fs.readFile(`${projectRoot}/database/registry.ts`);
  assertStringIncludes(registrySrc, 'export const primaryTarget = "main" as const;');
  assertStringIncludes(registrySrc, "from './postgres/mod.ts';");
  assertStringIncludes(registrySrc, "from './mysql/mod.ts';");
  assertStringIncludes(registrySrc, '"main": postgresDatabase');
  assertStringIncludes(registrySrc, '"mysql": mysqlDatabase');

  const appsettings = JSON.parse(await fs.readFile(`${projectRoot}/appsettings.json`)) as {
    NetScript: {
      PrimaryDatabase: string;
      Databases: Record<string, { Engine: string }>;
      Tools?: Record<string, unknown>;
    };
  };
  assertEquals(appsettings.NetScript.PrimaryDatabase, 'main');
  assertEquals(Object.keys(appsettings.NetScript.Databases).sort(), ['main', 'mysql']);
  assertEquals(appsettings.NetScript.Tools?.['prisma-studio'], undefined);

  // 5. Shared target resolver matches '--db postgres' unambiguously to 'main' without provisioning a duplicate
  const resolved = findConfiguredDatabase(
    [
      {
        configKey: 'main',
        engine: 'postgres',
        driver: 'drizzle',
        workspaceDir: `${projectRoot}/database/postgres`,
        databaseName: 'demo-db',
        enabled: true,
      },
      {
        configKey: 'mysql',
        engine: 'mysql',
        driver: 'drizzle',
        workspaceDir: `${projectRoot}/database/mysql`,
        databaseName: 'demo-mysql-db',
        enabled: true,
      },
    ],
    'postgres',
  );
  assertEquals(resolved?.configKey, 'main');
});

Deno.test('B7: Aspire-routed db generate forwards NETSCRIPT_DB_MIGRATION_NAME and NETSCRIPT_DB_SPACE end-to-end', () => {
  const env = buildDbTaskEnv('generate', 'main', 'add_audit_col', false, 'ns_sagas');
  assertEquals(env.NETSCRIPT_DB_OPERATION, 'generate');
  assertEquals(env.NETSCRIPT_DB_TASK_OPERATION, 'generate');
  assertEquals(env.NETSCRIPT_DB_TARGET, 'main');
  assertEquals(env.NETSCRIPT_DB_MIGRATION_NAME, 'add_audit_col');
  assertEquals(env.NETSCRIPT_DB_SPACE, 'ns_sagas');
  assertEquals('NETSCRIPT_PRISMA_OPERATION' in env, false);

  const runTool = renderTemplateAssetSync(TEMPLATE_KEYS.aspireHelpersRunTool, {});
  assertStringIncludes(runTool, 'env: request');
  assertStringIncludes(runTool, '`db:${taskOperation}`');
  assertEquals(runTool.includes('NETSCRIPT_PRISMA_'), false);

  const dbCliMode = renderTemplateAssetSync(
    TEMPLATE_KEYS.generatedAspireHelpersGenerateDbCliMode1,
    {
      __slot0__: '',
      __slot1__: '../.modules/aspire.ts',
      __slot2__: '../../netscript.config.ts',
      __slot3__: '',
      appHostDirParameter: 'appHostDir',
      infrastructureParameter: 'infrastructure',
    },
  );
  assertStringIncludes(dbCliMode, 'NETSCRIPT_DB_MIGRATION_NAME');
  assertStringIncludes(dbCliMode, 'NETSCRIPT_DB_SPACE');
  assertEquals(dbCliMode.includes('NETSCRIPT_PRISMA_'), false);

  for (const engine of ['postgres', 'sqlite'] as const) {
    const migrateScript = generateDrizzleMigrateScript({ configKey: 'main', engine });
    assertStringIncludes(migrateScript, 'NETSCRIPT_DB_MIGRATION_NAME');
    assertStringIncludes(migrateScript, 'NETSCRIPT_DB_SPACE');
    assertStringIncludes(migrateScript, 'registeredSpaces');
  }
});

Deno.test('N5/N6: all five Drizzle engines scaffold with no_changes kit snapshot, byte-identical snapshot.json, and clean incremental ALTER TABLE', async () => {
  const engines: readonly DbEngine[] = ['postgres', 'sqlite', 'turso', 'mysql', 'mssql'];

  for (const engine of engines) {
    const fs = new MemoryFileSystemAdapter();
    const adapter = new StringTemplateAdapter(fs);
    const dbScaffolder = new DatabaseScaffolder(new Scaffolder(adapter, fs), fs, adapter);
    await dbScaffolder.scaffold({
      projectName: 'matrix',
      targetPath: '/project',
      engine,
      modelName: 'Order',
      importMode: 'jsr',
    });

    const spaceDir = `/project/database/${engine}/spaces/app`;
    const schemaTs = await fs.readFile(`${spaceDir}/schema.ts`);
    const snapshotJson = await fs.readFile(`${spaceDir}/snapshot.json`);
    const initSql = await fs.readFile(`${spaceDir}/migrations/0001_init/migration.sql`);
    const initKitSnap = await fs.readFile(`${spaceDir}/migrations/0001_init/snapshot.json`);

    // N6: canonical snapshot.json matches buildSpaceSnapshotJson byte-for-byte
    const expectedSnapshot = buildSpaceSnapshotJson('app', engine, initSql);
    assertEquals(
      snapshotJson,
      expectedSnapshot,
      `${engine}: fresh scaffold snapshot.json diverged from canonical buildSpaceSnapshotJson`,
    );

    const migrations = {
      '0001_init/migration.sql': initSql,
      '0001_init/snapshot.json': initKitSnap,
    };
    const kitDialect = engine === 'turso' ? 'sqlite' : engine;

    // N5: no_changes on fresh scaffold
    const noop = await runKit({
      operation: 'generate',
      dialect: kitDialect,
      space: 'app',
      name: 'noop_check',
      schema: schemaTs,
      migrations,
    });
    assertEquals(
      noop.status,
      'no_changes',
      `${engine}: fresh scaffold expected no_changes, got ${JSON.stringify(noop)}`,
    );

    // Incremental column addition produces single ALTER TABLE (not CREATE TABLE)
    const noteCol = engine === 'postgres' || engine === 'mysql'
      ? "  notes: varchar('notes', { length: 255 }),"
      : engine === 'mssql'
      ? "  notes: nvarchar('notes', { length: 255 }),"
      : "  notes: text('notes'),";
    const statusLine = schemaTs.split('\n').find((line) => line.includes('status:'))!;
    const mutatedSchema = schemaTs.replace(statusLine, `${statusLine}\n${noteCol}`);
    const incremental = await runKit({
      operation: 'generate',
      dialect: kitDialect,
      space: 'app',
      name: 'add_notes',
      schema: mutatedSchema,
      migrations,
    });
    assertEquals(
      incremental.status,
      'ok',
      `${engine}: incremental column add failed: ${JSON.stringify(incremental)}`,
    );
    if (incremental.status === 'ok') {
      const addedSqlEntry = Object.entries(incremental.files).find(([rel]) =>
        rel.includes('add_notes') && rel.endsWith('.sql')
      );
      assert(addedSqlEntry, `${engine}: missing add_notes migration.sql`);
      const addedSql = addedSqlEntry[1];
      assert(
        /ALTER TABLE/i.test(addedSql) && /notes/i.test(addedSql),
        `${engine}: expected ALTER TABLE adding notes, got:\n${addedSql}`,
      );
      assertEquals(
        /CREATE TABLE/i.test(addedSql),
        false,
        `${engine}: incremental migration must not recreate table:\n${addedSql}`,
      );
    }
  }
});
