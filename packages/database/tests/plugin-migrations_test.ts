import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { join } from '@std/path';
import { appendPluginMigrations, pendingPluginMigrations } from '../scripts/plugin-migrations.ts';
import { runMigrationWithArtifacts } from '../scripts/migrate.ts';

Deno.test('SQL contributions precede deploy, remain immutable, and support SQL-only migrations', async () => {
  const root = await Deno.makeTempDir();
  const schemaPath = join(root, 'schema/plugins/example');
  const migrationsPath = join(root, 'migrations');
  await Deno.mkdir(schemaPath, { recursive: true });
  const asset = join(schemaPath, 'checks.migration.sql');
  await Deno.writeTextFile(asset, 'SELECT 1;\r\n');
  const calls: string[] = [];
  try {
    const result = await runMigrationWithArtifacts({
      provider: 'postgres',
      schemaPath,
      migrationsPath,
      interactive: false,
      verbose: false,
      async spawn(args) {
        calls.push(args[1]);
        if (args[1] === 'dev') assertEquals(args.includes('--create-only'), true);
        if (args[1] === 'deploy') {
          const entries = Array.from(Deno.readDirSync(migrationsPath));
          assertEquals(entries.length, 1);
          assertStringIncludes(
            await Deno.readTextFile(join(migrationsPath, entries[0].name, 'migration.sql')),
            'SELECT 1;',
          );
        }
        return { code: 0, stderr: '' };
      },
    });
    assertEquals(result.code, 0);
    assertEquals(result.created, result.applied);
    assertEquals(calls, ['dev', 'deploy', 'status']);
    await Deno.writeTextFile(asset, 'SELECT 1;\n');
    assertEquals(await pendingPluginMigrations(schemaPath, migrationsPath), []);
    await Deno.writeTextFile(asset, 'SELECT 2;');
    await assertRejects(
      () => pendingPluginMigrations(schemaPath, migrationsPath),
      Error,
      'new migration name',
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('SQL contributions append to a new Prisma artifact and failed deploy is unproven', async () => {
  const root = await Deno.makeTempDir();
  try {
    const schemaPath = join(root, 'schema');
    const migrationsPath = join(root, 'migrations');
    await Deno.mkdir(schemaPath);
    await Deno.writeTextFile(join(schemaPath, 'checks.migration.sql'), 'SELECT 1;');
    const created = '20261031000000_initial';
    const result = await runMigrationWithArtifacts({
      provider: 'postgres',
      schemaPath,
      migrationsPath,
      interactive: false,
      verbose: false,
      async spawn(args) {
        if (args[1] === 'dev') {
          await Deno.mkdir(join(migrationsPath, created), { recursive: true });
          await Deno.writeTextFile(
            join(migrationsPath, created, 'migration.sql'),
            'CREATE TABLE example (id int);',
          );
        }
        return { code: args[1] === 'deploy' ? 9 : 0, stderr: '' };
      },
    });
    assertEquals(result, { code: 9, created: [created], applied: [] });
    assertStringIncludes(
      await Deno.readTextFile(join(migrationsPath, created, 'migration.sql')),
      'CREATE TABLE example',
    );
    assertEquals(await appendPluginMigrations(migrationsPath, [created], []), [created]);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('new additive SQL migration sidecar upgrades cleanly without changing recorded command-outbox hash', async () => {
  const root = await Deno.makeTempDir();
  const schemaPath = join(root, 'schema/plugins/sagas');
  const migrationsPath = join(root, 'migrations');
  await Deno.mkdir(schemaPath, { recursive: true });
  const initialSql = await Deno.readTextFile(
    new URL('../../../plugins/sagas/database/command-outbox.migration.sql', import.meta.url),
  );
  const partialIndexSql = await Deno.readTextFile(
    new URL(
      '../../../plugins/sagas/database/command-outbox-partial-index.migration.sql',
      import.meta.url,
    ),
  );
  await Deno.writeTextFile(join(schemaPath, 'command-outbox.migration.sql'), initialSql);
  try {
    const first = await runMigrationWithArtifacts({
      provider: 'postgres',
      schemaPath,
      migrationsPath,
      interactive: false,
      verbose: false,
      async spawn(args) {
        if (args[1] === 'dev') {
          const dir = join(migrationsPath, '20261031000000_initial');
          await Deno.mkdir(dir, { recursive: true });
          await Deno.writeTextFile(join(dir, 'migration.sql'), 'CREATE TABLE dummy (id text);');
        }
        return { code: 0, stderr: '' };
      },
    });
    assertEquals(first.code, 0);
    assertEquals(await pendingPluginMigrations(schemaPath, migrationsPath), []);

    await Deno.writeTextFile(
      join(schemaPath, 'command-outbox-partial-index.migration.sql'),
      partialIndexSql,
    );
    const pending = await pendingPluginMigrations(schemaPath, migrationsPath);
    assertEquals(pending.length, 1);
    assertStringIncludes(pending[0].marker, 'command-outbox-partial-index.migration.sql');

    const upgrade = await runMigrationWithArtifacts({
      provider: 'postgres',
      schemaPath,
      migrationsPath,
      interactive: false,
      verbose: false,
      async spawn(args) {
        if (args[1] === 'dev') {
          const dir = join(migrationsPath, '20261203000000_partial_index');
          await Deno.mkdir(dir, { recursive: true });
          await Deno.writeTextFile(join(dir, 'migration.sql'), '-- prisma diff\n');
        }
        return { code: 0, stderr: '' };
      },
    });
    assertEquals(upgrade.code, 0);
    assertEquals(await pendingPluginMigrations(schemaPath, migrationsPath), []);
    const upgradeSql = await Deno.readTextFile(
      join(migrationsPath, '20261203000000_partial_index', 'migration.sql'),
    );
    assertStringIncludes(upgradeSql, 'CREATE INDEX command_outbox_due');
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
