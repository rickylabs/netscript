import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { DbError } from '@netscript/database/contracts';
import { defineDbSpace } from '../mod.ts';
import { emitSpace, type MigrationMode, migrationMode } from '../src/control-plane/mod.ts';
import {
  type ConcurrentIndexStatement,
  createMigrationPort,
  migrationDigest,
  type MigrationStep,
  MigrationStepError,
} from '../src/migrations/mod.ts';
import { MemoryMigrationStore } from '../src/testing/memory-migration-store.ts';

const HEADER = '-- @netscript-no-transaction\n';
const BUILD = 'CREATE INDEX CONCURRENTLY members_email ON members (email);';

const index = (over: Partial<Extract<ConcurrentIndexStatement, { action: 'create' }>> = {}) => ({
  action: 'create' as const,
  index: 'members_email',
  table: 'members',
  unique: false,
  ifNotExists: false,
  ...over,
});

const problem = (mode: MigrationMode) =>
  mode.kind === 'refused' ? `${mode.code}: ${mode.problem} ${mode.action}` : mode.kind;

Deno.test('the header runs one concurrent index statement outside a transaction', () => {
  const accepted: readonly (readonly [string, ConcurrentIndexStatement])[] = [
    [BUILD, index()],
    [
      'create unique index concurrently if not exists members_email on only app.members (email)',
      index({ table: 'app.members', unique: true, ifNotExists: true }),
    ],
    [
      'CREATE INDEX CONCURRENTLY "by ""e"" -- mail" ON "app" . "Members" USING gin (email)',
      index({ index: '"by ""e"" -- mail"', table: '"app"."Members"' }),
    ],
    [
      "/* why */ CREATE /* a /* nested */ note */ INDEX -- line\nCONCURRENTLY members_email ON members(email) WHERE email <> ';'",
      index(),
    ],
    ['DROP INDEX CONCURRENTLY members_email', {
      action: 'drop',
      index: 'members_email',
      ifExists: false,
    }],
    ['DROP INDEX CONCURRENTLY IF EXISTS app.members_email RESTRICT;', {
      action: 'drop',
      index: 'app.members_email',
      ifExists: true,
    }],
    ['REINDEX INDEX CONCURRENTLY members_email', {
      action: 'reindex',
      object: 'index',
      name: 'members_email',
    }],
    ['REINDEX (VERBOSE) TABLE CONCURRENTLY app.members;', {
      action: 'reindex',
      object: 'table',
      name: 'app.members',
    }],
    ['REINDEX (CONCURRENTLY, VERBOSE) TABLE members', {
      action: 'reindex',
      object: 'table',
      name: 'members',
    }],
  ];
  for (const [sql, statement] of accepted) {
    for (const text of [HEADER + sql, `\r\n--@netscript-no-transaction \r\n${sql}`]) {
      assertEquals(migrationMode('postgres', text), { kind: 'concurrent', statement }, text);
    }
  }
});

Deno.test('the header with anything but one checkable index statement is refused', () => {
  const two = migrationMode('postgres', HEADER + BUILD + '\nSELECT 1;');
  assertStringIncludes(problem(two), 'db.policy.denied');
  assertStringIncludes(problem(two), 'holds one statement. This one has 2.');
  assertStringIncludes(problem(migrationMode('postgres', HEADER)), 'This one has 0.');
  for (
    const sql of [
      'ALTER TABLE members ADD COLUMN name text;',
      'CREATE INDEX members_email ON members (email);',
      'VACUUM members;',
      'CREATE INDEX CONCURRENTLY ON members (email);',
      'CREATE INDEX CONCURRENTLY IF NOT EXISTS ON members (email);',
      'DROP INDEX CONCURRENTLY a, b;',
      'DROP INDEX CONCURRENTLY a CASCADE;',
      'REINDEX SCHEMA CONCURRENTLY app;',
      'REINDEX DATABASE CONCURRENTLY;',
      'REINDEX (CONCURRENTLY FALSE) TABLE members;',
      'REINDEX TABLE members;',
      'REFRESH MATERIALIZED VIEW CONCURRENTLY totals;',
    ]
  ) {
    const message = problem(migrationMode('postgres', HEADER + sql));
    assertStringIncludes(message, 'db.policy.denied: The statement cannot run outside', sql);
    assertStringIncludes(message, 'remove the line `-- @netscript-no-transaction`', sql);
  }
});

Deno.test('a concurrent index statement without the header names the header', () => {
  for (
    const [sql, command] of [
      [BUILD, 'CREATE INDEX CONCURRENTLY'],
      ['SELECT 1; CREATE UNIQUE INDEX CONCURRENTLY a ON t (b);', 'CREATE INDEX CONCURRENTLY'],
      ['CREATE INDEX CONCURRENTLY ON t (b);', 'CREATE INDEX CONCURRENTLY'],
      ['DROP INDEX CONCURRENTLY a, b;', 'DROP INDEX CONCURRENTLY'],
      ['REINDEX SCHEMA CONCURRENTLY app;', 'REINDEX CONCURRENTLY'],
      // The header counts only as the first line.
      ['SELECT 1;\n' + HEADER + BUILD, 'CREATE INDEX CONCURRENTLY'],
    ]
  ) {
    assertEquals(
      problem(migrationMode('postgres', sql)),
      `db.policy.denied: ${command} cannot run inside a transaction. Put the statement alone ` +
        'into a migration with `-- @netscript-no-transaction` as its first line.',
    );
  }
  for (
    const sql of [
      'SELECT 1;',
      "SELECT 'CREATE INDEX CONCURRENTLY a ON t (b)';",
      '-- CREATE INDEX CONCURRENTLY a ON t (b);\nSELECT 1;',
      'CREATE TABLE concurrently_built (id int);',
      'REFRESH MATERIALIZED VIEW CONCURRENTLY totals;',
      'DO $$ BEGIN PERFORM 1; END $$;',
      '-- @netscript-no-transactions\nSELECT 1;',
    ]
  ) assertEquals(migrationMode('postgres', sql), { kind: 'transaction' }, sql);
});

Deno.test('the header works only on PostgreSQL', () => {
  for (const dialect of ['mysql', 'mssql', 'sqlite', 'turso'] as const) {
    assertEquals(
      problem(migrationMode(dialect, HEADER + 'SELECT 1;')),
      'db.capability.unsupported: The first line `-- @netscript-no-transaction` works only on ' +
        `PostgreSQL. The dialect is ${dialect}. Remove the line.`,
    );
    assertEquals(migrationMode(dialect, 'SELECT 1;'), { kind: 'transaction' });
  }
});

class StepStore extends MemoryMigrationStore {
  readonly steps: MigrationStep[] = [];
  override commit(step: MigrationStep): Promise<void> {
    this.steps.push(step);
    return super.commit(step);
  }
}

async function setup(...texts: readonly string[]) {
  const migrations = await Promise.all(texts.map(async (sql, i) => ({
    id: `000${i + 1}`,
    sql,
    digest: await migrationDigest(sql),
  })));
  const store = new StepStore();
  const spaces = [defineDbSpace('app', { schema: {}, migrations })];
  return { store, migrations, port: createMigrationPort({ target: 'app', spaces, store }) };
}

Deno.test('a plan covers the mode and hands the statement to the store', async () => {
  const { port, store } = await setup('SELECT 1;', HEADER + BUILD, 'SELECT 2;');
  const plan = await port.plan('app');
  assertEquals(plan.migrations[1], {
    id: 'app.0002',
    digest: await migrationDigest(HEADER + BUILD),
  });
  assertEquals(await migrationDigest(HEADER + BUILD) === await migrationDigest(BUILD), false);
  await port.apply(plan);
  assertEquals(store.steps.map((step) => 'concurrent' in step), [false, true, false]);
  assertEquals(store.steps[1].concurrent, index());
});

Deno.test('a refused migration writes nothing, not even the ones before it', async () => {
  const { port, store } = await setup('SELECT 1;', BUILD);
  for (const run of [() => port.plan('app'), () => port.applyLatest('app')]) {
    const error = await assertRejects(run, MigrationStepError);
    assertEquals(error instanceof DbError && error.code, 'db.policy.denied');
    assertEquals(error.migration, 'app.0002');
    assertEquals(
      error.message,
      `Migration app.0002: CREATE INDEX CONCURRENTLY cannot run inside a transaction. ${error.nextAction}`,
    );
  }
  assertEquals(store.writes, []);
});

Deno.test('a recorded migration keeps its place in the journal whatever its text asks for', async () => {
  const { port, store, migrations } = await setup(BUILD, 'SELECT 1;');
  store.states.set('app', {
    catalogDigest: '0'.repeat(64),
    matchesSchema: true,
    journal: [{ id: '0001', digest: migrations[0].digest, appliedAt: '2026-01-01T00:00:00Z' }],
  });
  assertEquals((await port.applyLatest('app')).applied, ['app.0002']);
});

Deno.test('emission keeps the header and refuses what cannot run', async () => {
  const input = { id: 'app', entities: { Member: { id: { kind: 'integer' } } } } as const;
  const files = await emitSpace({ ...input, migrations: [{ id: '0001', sql: HEADER + BUILD }] });
  const generated = files['migrations.generated.ts'];
  assertStringIncludes(generated, '-- @netscript-no-transaction');
  assertStringIncludes(generated, await migrationDigest(HEADER + BUILD));
  await assertRejects(
    () => emitSpace({ ...input, migrations: [{ id: '0001', sql: BUILD }] }),
    MigrationStepError,
    'Migration app.0001: CREATE INDEX CONCURRENTLY cannot run inside a transaction.',
  );
  await assertRejects(
    () =>
      emitSpace({
        ...input,
        dialect: 'mysql',
        migrations: [{ id: '0001', sql: HEADER + 'SELECT 1;' }],
      }),
    MigrationStepError,
    'works only on PostgreSQL',
  );
});
