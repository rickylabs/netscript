import { assertEquals, assertMatch, assertRejects, assertStringIncludes } from '@std/assert';
import { DbError } from '@netscript/database/contracts';
import { recordMigrations } from '../src/control-plane/mod.ts';
import { stage } from '../src/control-plane/stage.ts';
import { migrationDigest } from '../src/migrations/mod.ts';
import type { KitRunner } from '../src/ports/kit-runner.ts';

const BUILD = '-- @netscript-no-transaction\nCREATE INDEX CONCURRENTLY a ON members (email);';
const INIT = 'CREATE TABLE members (id int PRIMARY KEY);';

const entry = async (id: string, sql: string) => ({ id, sql, digest: await migrationDigest(sql) });

const record = (files: Record<string, string>, entries: Awaited<ReturnType<typeof entry>>[] = []) =>
  recordMigrations({ space: 'app', entries, files });

Deno.test('new folders are recorded in the order of their names, after the entries', async () => {
  const init = await entry('0001_init', INIT);
  const result = await record({
    '20260302090000_second/migration.sql': 'SELECT 2;',
    '20260301235959_First-one/migration.sql': BUILD,
    '20260301235959_First-one/snapshot.json': '{}',
    '0001_init/migration.sql': INIT,
  }, [init]);
  assertEquals(result, {
    entries: [
      init,
      await entry('20260301235959_First-one', BUILD),
      await entry('20260302090000_second', 'SELECT 2;'),
    ],
    changed: ['20260301235959_First-one', '20260302090000_second'],
    warnings: [],
  });
});

Deno.test('a new folder with another form of name is refused with a correct one', async () => {
  const init = await entry('0001_init', INIT);
  for (
    const [path, name] of [
      ['draft/migration.sql', 'draft'],
      ['0002_by email/migration.sql', 'by_email'],
      ['0001_init.bak/migration.sql', 'init_bak'],
      ['.tmp/migration.sql', 'tmp'],
      ['old/0001_init/migration.sql', 'init'],
      ['20260231090000_no_such_day/migration.sql', 'no_such_day'],
      ['20260301246000_no_such_time/migration.sql', 'no_such_time'],
      ['20260301090000/migration.sql', 'migration'],
      ['migration.sql', 'migration'],
    ]
  ) {
    const error = await assertRejects(
      () => record({ '0001_init/migration.sql': INIT, [path]: 'SELECT 1;' }, [init]),
      DbError,
    );
    assertEquals(error.code, 'db.policy.denied');
    assertStringIncludes(
      error.message,
      `Space app: \`migrations/${path}\` is not recorded, and its folder does not have the form ` +
        `\`YYYYMMDDHHMMSS_name\`. Move the file to \`migrations/`,
    );
    const proposed = /to `migrations\/(.+\/migration\.sql)`/.exec(error.nextAction)?.[1] ?? '';
    assertMatch(proposed, new RegExp(`^\\d{14}_${name}/migration\\.sql$`));
    assertEquals((await record({ [proposed]: 'SELECT 1;' })).changed.length, 1);
  }
});

Deno.test('a recorded text that changed is written, and the result warns', async () => {
  const init = await entry('0001_init', INIT);
  const index = await entry('0002_index', 'CREATE INDEX a ON members (email);');
  const result = await record({
    '0001_init/migration.sql': INIT,
    '0002_index/migration.sql': BUILD,
  }, [init, index]);
  assertEquals(result.entries, [init, await entry('0002_index', BUILD)]);
  assertEquals(result.changed, ['0002_index']);
  assertEquals(result.warnings, [
    'Migration app.0002_index: The text changed, and with it the digest. This is right only as ' +
    'long as no database has applied the migration. If one has, restore the old text and write ' +
    'a new migration.',
  ]);
});

Deno.test('line ends do not count and are not recorded', async () => {
  const windows = (sql: string) => sql.replaceAll('\n', '\r\n');
  const [first] = (await record({ '20260301090000_a/migration.sql': windows(BUILD) })).entries;
  assertEquals(first, await entry('20260301090000_a', BUILD));
  const again = await record({ '20260301090000_a/migration.sql': windows(BUILD) }, [first]);
  assertEquals([again.changed, again.warnings], [[], []]);
});

Deno.test('a text that cannot run names its migration', async () => {
  for (
    const [sql, problem] of [
      ["SELECT 'open", 'The SQL text is incomplete: Unterminated quoted SQL.'],
      ['/* open', 'The SQL text is incomplete: Unterminated block comment.'],
      ['-- soon', 'The file holds no statement.'],
      ['REINDEX TABLE CONCURRENTLY members;', 'REINDEX CONCURRENTLY cannot run inside'],
    ]
  ) {
    const error = await assertRejects(
      () => record({ '20260301090000_a/migration.sql': sql }),
      DbError,
    );
    assertStringIncludes(error.message, `Migration app.20260301090000_a: ${problem}`);
  }
});

Deno.test('a script that does not record migrations is told so before Drizzle Kit runs', async () => {
  let runs = 0;
  const runner = {
    generate: () => (runs++, Promise.resolve({ status: 'no_changes', dialect: 'postgresql' })),
  } as Partial<KitRunner> as KitRunner;
  const id = '20260301090000_a';
  const request = {
    operation: 'generate',
    space: 'app',
    name: 'next',
    schema: 'export {};',
    migrations: { [`${id}/migration.sql`]: BUILD, '0001_init/migration.sql': INIT },
  } as const;
  for (const recorded of [undefined, ['0001_init']]) {
    const error = await assertRejects(() => stage({ ...request, recorded }, runner), DbError);
    assertStringIncludes(error.message, `Migration app.${id}: The script behind this command`);
    assertStringIncludes(error.nextAction, 'Update `scripts/migrate.ts`');
    assertStringIncludes(error.nextAction, '`netscript db generate --mode direct`');
  }
  assertEquals(runs, 0);
  assertEquals((await stage({ ...request, recorded: [id] }, runner)).status, 'no_changes');
  const { [`${id}/migration.sql` as const]: _, ...plain } = request.migrations;
  assertEquals((await stage({ ...request, migrations: plain }, runner)).status, 'no_changes');
});
