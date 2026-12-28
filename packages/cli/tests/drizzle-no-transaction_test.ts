/**
 * `CREATE INDEX CONCURRENTLY` from the migration file to the database.
 *
 * Set `DRIZZLE_POSTGRES_URL` to a PostgreSQL 18 admin URL for the live case.
 */
import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { dirname, join } from '@std/path';
import { DbError } from '@netscript/database/contracts';
import { migrationDigest } from '@netscript/database-drizzle/migrations';
import { createTestDatabase } from '@netscript/database-drizzle-postgres/testing';
import type { DbEngine } from '../src/kernel/domain/db-engine.ts';
import {
  runDrizzleGenerate,
  runDrizzleMigrate,
  runDrizzlePlan,
} from '../src/kernel/adapters/database/drizzle/control-plane-adapter.ts';
import {
  inspectDrizzleWorkspace,
  parseMigrationsModule,
} from '../src/kernel/adapters/database/drizzle/db-check-fast-path.ts';
import { DatabaseScaffolder } from '../src/kernel/adapters/database/scaffolder.ts';
import { DenoFileSystem } from '../src/kernel/adapters/runtime/file-system/deno-file-system.ts';
import { Scaffolder } from '../src/kernel/adapters/scaffold/scaffolder.ts';
import { StringTemplateAdapter } from '../src/kernel/adapters/scaffold/template-adapter.ts';

const HEADER = '-- @netscript-no-transaction\n';
const BUILD = 'CREATE INDEX CONCURRENTLY IF NOT EXISTS orders_status ON orders (status)';

class Project {
  readonly workspaceDir: string;
  private readonly space: string;

  constructor(readonly root: string, readonly engine: DbEngine) {
    this.workspaceDir = join(root, 'database', engine);
    this.space = join(this.workspaceDir, 'spaces', 'app');
  }

  async write(id: string, sql: string): Promise<void> {
    const file = join(this.space, 'migrations', id, 'migration.sql');
    await Deno.mkdir(dirname(file), { recursive: true });
    await Deno.writeTextFile(file, sql);
  }

  read(path: string): Promise<string> {
    return Deno.readTextFile(join(this.space, path));
  }

  async entries() {
    return parseMigrationsModule(await this.read('migrations.generated.ts'));
  }

  async editSchema(from: string, to: string): Promise<void> {
    const source = await this.read('schema.ts');
    assertStringIncludes(source, from);
    await Deno.writeTextFile(join(this.space, 'schema.ts'), source.replace(from, to));
  }

  generate(name: string) {
    const { workspaceDir, engine } = this;
    return runDrizzleGenerate({ workspaceDir, engine, spaceId: 'app', name });
  }

  async findings() {
    const report = await inspectDrizzleWorkspace({ projectRoot: this.root });
    return report.findings.map(({ code, message }) => `${code}: ${message}`);
  }
}

async function withProject(
  engine: DbEngine,
  work: (project: Project) => Promise<void>,
): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: 'ns-no-transaction-' });
  try {
    const fs = new DenoFileSystem();
    const templates = new StringTemplateAdapter(fs);
    await new DatabaseScaffolder(new Scaffolder(templates, fs), fs, templates).scaffold({
      projectName: 'demo',
      targetPath: root,
      engine,
      driver: 'drizzle',
      configKey: 'main',
      modelName: 'Order',
      importMode: 'jsr',
      overwrite: true,
    });
    await Deno.writeTextFile(
      join(root, 'appsettings.json'),
      JSON.stringify({
        NetScript: { PrimaryDatabase: 'main', Databases: { main: { Engine: engine } } },
      }),
    );
    await work(new Project(root, engine));
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

Deno.test('db generate records a hand-written index migration without a schema change', async () => {
  await withProject('postgres', async (project) => {
    const [init] = await project.entries();
    const sql = HEADER + BUILD;
    await project.write('0002_orders_status', sql);
    assertEquals(await project.findings(), [
      'unrecorded_migration: Migration "app.0002_orders_status": migration.sql differs from ' +
      'migrations.generated.ts. Run `netscript db generate --space app`.',
    ]);

    const result = await project.generate('nothing');
    assertEquals(result.status, 'ok');
    assertEquals(await project.entries(), [
      init,
      { id: '0002_orders_status', sql, digest: await migrationDigest(sql) },
    ]);
    assertEquals(await project.findings(), []);
    assertEquals((await project.generate('nothing')).status, 'no_changes');

    // The file ends without a semicolon. The next statement still counts on its own.
    await project.editSchema('status:', "notes: varchar('notes', { length: 20 }),\n  status:");
    assertEquals((await project.generate('add_notes')).status, 'ok');
    assertStringIncludes(await project.read('snapshot.json'), '"notes"');
    assertEquals((await project.entries()).slice(0, 2).map(({ digest }) => digest), [
      init.digest,
      await migrationDigest(sql),
    ]);
    assertEquals(await project.findings(), []);
  });
});

Deno.test('db generate takes over an edited index migration and leaves others alone', async () => {
  await withProject('postgres', async (project) => {
    const [init] = await project.entries();
    await project.write('0002_orders_status', 'CREATE INDEX orders_status ON orders (status);');
    await project.generate('first');
    // An edit without a concurrent statement stays out of the journal, as before.
    await project.write('0001_init', init.sql + '\n-- a note');
    await project.write('0002_orders_status', HEADER + BUILD);
    await project.generate('second');
    assertEquals((await project.entries()).map(({ sql }) => sql), [init.sql, HEADER + BUILD]);
    assertEquals(await project.findings(), []);
  });
});

Deno.test('a statement that cannot run is refused by db check and db generate', async () => {
  await withProject('postgres', async (project) => {
    const before = await project.read('migrations.generated.ts');
    await project.write('0002_orders_status', BUILD);
    const message =
      'CREATE INDEX CONCURRENTLY cannot run inside a transaction. Put the statement ' +
      'alone into a migration with `-- @netscript-no-transaction` as its first line.';
    assertEquals(await project.findings(), [
      `migration_mode: Migration "app.0002_orders_status": ${message}`,
    ]);
    const error = await assertRejects(() => project.generate('refused'), DbError);
    assertEquals(error.message, `Migration app.0002_orders_status: ${message}`);
    assertEquals(await project.read('migrations.generated.ts'), before);

    await project.write('0002_orders_status', '-- soon');
    await assertRejects(
      () => project.generate('refused'),
      DbError,
      'Migration app.0002_orders_status: The file holds no statement.',
    );
  });
});

Deno.test('the other databases refuse the header', async () => {
  for (const engine of ['mysql', 'mssql', 'sqlite', 'turso'] as const) {
    await withProject(engine, async (project) => {
      await project.write('0002_header', HEADER + 'SELECT 1;');
      const [finding] = await project.findings();
      assertStringIncludes(finding, 'migration_mode: Migration "app.0002_header":');
      assertStringIncludes(finding, `works only on PostgreSQL. The dialect is ${engine}.`);
      await assertRejects(() => project.generate('refused'), DbError, engine);
    });
  }
});

/** Run the generated `scripts/migrate.ts` against the packages of this repository. */
async function runScript(project: Project, args: readonly string[], url = ''): Promise<string> {
  const repo = new URL('../../../', import.meta.url);
  const json = async (path: string) => JSON.parse(await Deno.readTextFile(new URL(path, repo)));
  const { catalog } = await json('deno.json');
  const imports: Record<string, string> = {};
  for (const [name, version] of Object.entries<string>(catalog)) {
    imports[name] = version.includes(':') ? version : `npm:${name}@${version}`;
  }
  const { engine } = project;
  for (const name of ['cli', 'database', 'database-drizzle', `database-drizzle-${engine}`]) {
    const meta = await json(`packages/${name}/deno.json`);
    for (const [key, value] of Object.entries<string>(meta.imports)) {
      if (key.startsWith('@std/')) imports[key] ??= value;
    }
    for (const [path, file] of Object.entries<string>(meta.exports)) {
      imports[meta.name + path.slice(1)] = new URL(`packages/${name}/${file}`, repo).href;
    }
  }
  const config = join(project.root, 'test-deno.json');
  await Deno.writeTextFile(config, JSON.stringify({ catalog, imports }));
  const { code, stdout, stderr } = await new Deno.Command(Deno.execPath(), {
    args: ['run', '-A', '--check', '--config', config, '--no-lock', 'scripts/migrate.ts', ...args],
    cwd: project.workspaceDir,
    env: { DATABASE_URL: url, NO_COLOR: '1', CI: 'false' },
  }).output();
  const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
  assertEquals(code, 0, text(stderr) + text(stdout));
  return text(stdout);
}

for (const engine of ['postgres', 'sqlite'] as const) {
  Deno.test(`the generated ${engine} script records a hand-written migration`, async () => {
    await withProject(engine, async (project) => {
      const sql = engine === 'postgres'
        ? HEADER + BUILD
        : 'CREATE INDEX orders_status ON app__orders (status);';
      await project.write('0002_orders_status', sql);
      const result = JSON.parse(await runScript(project, ['--generate']));
      assertEquals(result.status, 'ok');
      assertEquals(Object.keys(result.files), ['0002_orders_status/migration.sql']);
      assertEquals((await project.entries()).map((entry) => entry.sql).slice(1), [sql]);
      assertEquals(JSON.parse(await runScript(project, ['--generate'])).status, 'no_changes');
    });
  });
}

const adminUrl = Deno.env.get('DRIZZLE_POSTGRES_URL')?.trim() ?? '';

Deno.test({
  name: 'db plan, db status and db migrate run the index outside a transaction',
  ignore: !adminUrl,
  async fn() {
    await using database = await createTestDatabase({ adminUrl, prefix: 'cli_notx' });
    await withProject('postgres', async (project) => {
      await project.write('0002_orders_status', HEADER + BUILD);
      await project.editSchema('status:', "notes: varchar('notes', { length: 20 }),\n  status:");
      await project.generate('add_notes');
      const options = {
        target: 'main',
        workspaceDir: project.workspaceDir,
        engine: project.engine,
        connectionUrl: database.url,
      };
      const plan = await runDrizzlePlan(options);
      assertEquals(plan.migrations.length, 3);
      assertEquals(plan.withoutTransaction, ['app.0002_orders_status']);
      const status = JSON.parse(await runScript(project, ['--status'], database.url));
      assertEquals(status.withoutTransaction, ['app.0002_orders_status']);
      assertEquals(status.digest, plan.digest);

      assertEquals((await runDrizzleMigrate(options)).receipt.applied.length, 3);
      assertEquals((await runDrizzlePlan(options)).withoutTransaction, []);
      const after = JSON.parse(await runScript(project, ['--status'], database.url));
      assertEquals([after.migrations, after.withoutTransaction], [[], []]);
    });
  },
});
