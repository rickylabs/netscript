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
import { createPool } from 'drizzle-orm/postgres';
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
const INDEX = '20260301090000_orders_status';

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

  remove(id: string): Promise<void> {
    const [folder] = id.split('/');
    return Deno.remove(join(this.space, 'migrations', folder), { recursive: true });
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
    await project.write(INDEX, sql.replaceAll('\n', '\r\n'));
    assertEquals(await project.findings(), [
      `unrecorded_migration: Migration app.${INDEX} is not in migrations.generated.ts. ` +
      'To record it, run `netscript db generate --space app`.',
    ]);

    const result = await project.generate('nothing');
    assertEquals(result.status, 'ok');
    assertEquals('warnings' in result, false);
    assertEquals(await project.entries(), [
      init,
      { id: INDEX, sql, digest: await migrationDigest(sql) },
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

Deno.test('an edited migration is recorded with a warning', async () => {
  await withProject('postgres', async (project) => {
    const [init] = await project.entries();
    await project.write(INDEX, 'CREATE INDEX orders_status ON orders (status);');
    await project.generate('first');
    // The runner writes IF NOT EXISTS into this statement. That is not an edit.
    await project.write('0001_init', init.sql.replace('SCHEMA IF NOT EXISTS', 'SCHEMA'));
    assertEquals(await project.findings(), []);
    assertEquals((await project.generate('nothing')).status, 'no_changes');

    await project.write(INDEX, HEADER + BUILD);
    const warning = `Migration app.${INDEX}: The text changed, and with it the digest. This is ` +
      'right only as long as no database has applied the migration. If one has, restore the old ' +
      'text and write a new migration.';
    assertEquals(await project.findings(), [
      `unrecorded_migration: ${warning} Otherwise run \`netscript db generate --space app\`.`,
    ]);
    const result = await project.generate('second');
    assertEquals('warnings' in result && result.warnings, [warning]);
    assertEquals((await project.entries()).map(({ sql }) => sql), [init.sql, HEADER + BUILD]);
    assertEquals(await project.findings(), []);
  });
});

Deno.test('a folder without a migration name is never recorded', async () => {
  await withProject('postgres', async (project) => {
    const before = await project.read('migrations.generated.ts');
    for (const folder of ['draft', '0002_orders_status', '0001_init.bak', '.tmp', 'old/0001']) {
      await project.write(folder, 'CREATE INDEX orders_status ON orders (status);');
      const message = `Space app: \`migrations/${folder}/migration.sql\` is not recorded, and ` +
        'its folder does not have the form `YYYYMMDDHHMMSS_name`. Move the file to `migrations/2';
      const [finding, ...others] = await project.findings();
      assertStringIncludes(finding, `unrecorded_migration: ${message}`);
      assertEquals(others, []);
      const error = await assertRejects(() => project.generate('refused'), DbError);
      assertStringIncludes(error.message, message);
      await project.remove(folder);
    }
    assertEquals(await project.read('migrations.generated.ts'), before);
    assertEquals(await project.findings(), []);
  });
});

Deno.test('a statement that cannot run is refused by db check and db generate', async () => {
  await withProject('postgres', async (project) => {
    const before = await project.read('migrations.generated.ts');
    for (
      const [sql, message] of [
        [
          BUILD,
          'CREATE INDEX CONCURRENTLY cannot run inside a transaction. Put the statement ' +
          'alone into a migration with `-- @netscript-no-transaction` as its first line.',
        ],
        [
          `${HEADER}CREATE INDEX CONCURRENTLY a ON orders (status) WHERE status = 'open;`,
          'The SQL text is incomplete: Unterminated quoted SQL.',
        ],
      ]
    ) {
      await project.write(INDEX, sql);
      const [finding, ...others] = await project.findings();
      assertStringIncludes(finding, `migration_mode: Migration app.${INDEX}: ${message}`);
      assertEquals(others, []);
      const error = await assertRejects(() => project.generate('refused'), DbError);
      assertStringIncludes(error.message, `Migration app.${INDEX}: ${message}`);
      assertEquals(await project.read('migrations.generated.ts'), before);
    }

    await project.write(INDEX, '-- soon');
    await assertRejects(
      () => project.generate('refused'),
      DbError,
      `Migration app.${INDEX}: The file holds no statement.`,
    );
  });
});

Deno.test('db check starts without the modules of the database packages', async () => {
  const { stdout } = await new Deno.Command(Deno.execPath(), {
    args: [
      'info',
      '--json',
      new URL('../src/kernel/adapters/database/drizzle/db-check-fast-path.ts', import.meta.url)
        .href,
    ],
    stderr: 'null',
  }).output();
  const { roots, modules }: {
    readonly roots: readonly string[];
    readonly modules: readonly {
      readonly specifier: string;
      readonly dependencies?: readonly { readonly code?: { readonly specifier: string } }[];
    }[];
  } = JSON.parse(new TextDecoder().decode(stdout));
  const loaded = new Set(roots);
  for (const at of loaded) {
    const { dependencies = [] } = modules.find(({ specifier }) => specifier === at) ?? {};
    for (const { code } of dependencies) if (code) loaded.add(code.specifier);
  }
  assertEquals([...loaded].map((specifier) => specifier.split('/').at(-1)), [
    'db-check-fast-path.ts',
    'fast-schema-parser.ts',
    'source-text.ts',
  ]);
});

Deno.test('the other databases refuse the header', async () => {
  for (const engine of ['mysql', 'mssql', 'sqlite', 'turso'] as const) {
    await withProject(engine, async (project) => {
      await project.write(INDEX, HEADER + 'SELECT 1;');
      const [finding] = await project.findings();
      assertStringIncludes(finding, `migration_mode: Migration app.${INDEX}:`);
      assertStringIncludes(finding, `works only on PostgreSQL. The dialect is ${engine}.`);
      await assertRejects(() => project.generate('refused'), DbError, engine);
    });
  }
});

const checked = new Set<string>();

/**
 * Run the generated `scripts/migrate.ts` against the packages of this repository.
 * The types of each script are checked once.
 */
async function runScript(
  project: Project,
  args: readonly string[],
  url = '',
): Promise<{ readonly code: number; readonly stdout: string; readonly stderr: string }> {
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
  const types = checked.has(engine) ? '--no-check' : '--check';
  checked.add(engine);
  const config = join(project.root, 'test-deno.json');
  await Deno.writeTextFile(config, JSON.stringify({ catalog, imports }));
  const { code, stdout, stderr } = await new Deno.Command(Deno.execPath(), {
    args: ['run', '-A', types, '--config', config, '--no-lock', 'scripts/migrate.ts', ...args],
    cwd: project.workspaceDir,
    env: { DATABASE_URL: url, NO_COLOR: '1', CI: 'false' },
  }).output();
  const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
  return { code, stdout: text(stdout), stderr: text(stderr) };
}

async function scriptResult(...input: Parameters<typeof runScript>) {
  const { code, stdout, stderr } = await runScript(...input);
  assertEquals(code, 0, stderr + stdout);
  return { result: JSON.parse(stdout), stderr };
}

for (const engine of ['postgres', 'sqlite'] as const) {
  Deno.test(`the generated ${engine} script records a hand-written migration`, async () => {
    await withProject(engine, async (project) => {
      const plain = `CREATE INDEX orders_status ON ${
        engine === 'postgres' ? 'orders' : 'app__orders'
      } (status);`;
      const sql = engine === 'postgres' ? HEADER + BUILD : plain;
      await project.write(INDEX, sql);
      const { result } = await scriptResult(project, ['--generate']);
      assertEquals(result.status, 'ok');
      assertEquals(Object.keys(result.files), [`${INDEX}/migration.sql`]);
      assertEquals((await project.entries()).map((entry) => entry.sql).slice(1), [sql]);

      const again = await scriptResult(project, ['--generate']);
      assertEquals([again.result.status, again.stderr.includes('digest')], ['no_changes', false]);
      await project.write(INDEX, plain + '\n-- edited');
      const edited = await scriptResult(project, ['--generate']);
      assertStringIncludes(edited.stderr, `Migration app.${INDEX}: The text changed`);
      assertEquals(edited.result.warnings.length, 1);
      assertEquals((await project.entries()).at(-1)?.sql, plain + '\n-- edited');
    });
  });
}

Deno.test('a script that does not record migrations stops at a marked one', async () => {
  await withProject('postgres', async (project) => {
    await project.write(INDEX, HEADER + BUILD);
    const script = join(project.workspaceDir, 'scripts', 'migrate.ts');
    const source = await Deno.readTextFile(script);
    // What the script of an earlier release hands to Drizzle Kit.
    const older = source.replace(/^\s*recorded: .*$/m, '');
    assertEquals(older === source, false);
    await Deno.writeTextFile(script, older);
    const { code, stderr } = await runScript(project, ['--generate']);
    assertEquals(code, 1);
    assertStringIncludes(
      stderr,
      `Migration app.${INDEX}: The script behind this command does not record a migration with ` +
        'the first line `-- @netscript-no-transaction`. Update `scripts/migrate.ts`',
    );
    assertEquals((await project.entries()).length, 1);
  });
});

const adminUrl = Deno.env.get('DRIZZLE_POSTGRES_URL')?.trim() ?? '';

Deno.test({
  name: 'db plan, db status and db migrate run the index outside a transaction',
  ignore: !adminUrl,
  async fn() {
    await using database = await createTestDatabase({ adminUrl, prefix: 'cli_notx' });
    await withProject('postgres', async (project) => {
      await project.write(INDEX, HEADER + BUILD);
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
      assertEquals(plan.withoutTransaction, [`app.${INDEX}`]);
      const status = (await scriptResult(project, ['--status'], database.url)).result;
      assertEquals(status.withoutTransaction, [`app.${INDEX}`]);
      assertEquals(status.digest, plan.digest);

      const { receipt } = await runDrizzleMigrate(options);
      assertEquals([receipt.applied.length, receipt.alreadyBuilt], [3, undefined]);
      assertEquals((await runDrizzlePlan(options)).withoutTransaction, undefined);

      // The state after a runner that stopped between the index and the entry.
      const pool = createPool({ url: database.url, max: 1 });
      await pool.query('DELETE FROM app.__ns_migrations WHERE seq > 1');
      await pool.query('ALTER TABLE app.orders DROP COLUMN notes');
      await pool.end();
      const { result } = await scriptResult(project, [], database.url);
      assertEquals([result.applied.length, result.alreadyBuilt], [2, [`app.${INDEX}`]]);
      const after = (await scriptResult(project, ['--status'], database.url)).result;
      assertEquals([after.migrations, after.withoutTransaction], [[], undefined]);
    });
  },
});
