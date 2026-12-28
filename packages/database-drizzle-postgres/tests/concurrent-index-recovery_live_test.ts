/**
 * Live PostgreSQL suite for what an earlier run left behind.
 *
 * Set `NETSCRIPT_TEST_POSTGRES_URL` to a PostgreSQL 18 admin URL.
 */
import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { DbError } from '@netscript/database/contracts';
import { MigrationStepError } from '@netscript/database-drizzle/migrations';
import { createPostgresMigrationStore } from '../src/migrations/mod.ts';
import {
  blocker,
  building,
  type Fixture,
  HEADER,
  live,
  stopBuild,
  TABLE,
  until,
} from './fixtures/concurrent-index.ts';

/** A table in the schema of the space that no migration created. */
async function existingTable({ sql }: Fixture): Promise<void> {
  await sql.query('CREATE SCHEMA app');
  await sql.query('CREATE TABLE app.members (id int PRIMARY KEY, email text NOT NULL)');
  await sql.query(`INSERT INTO app.members SELECT g, 'member' || g FROM generate_series(1, 100) g`);
}

/** Apply until the statement waits behind an open transaction, then stop its backend. */
async function interrupt(fixture: Fixture, statement: string): Promise<void> {
  const migrations = await fixture.port(HEADER + statement);
  const open = await blocker(fixture.url);
  try {
    const run = assertRejects(() => migrations.applyLatest('main'), MigrationStepError);
    await until(() => building(fixture));
    await stopBuild(fixture);
    assertEquals((await run).code, 'db.tx.unknown_commit_outcome');
  } finally {
    await open.end();
  }
  assertEquals(await fixture.journal(), []);
}

live('an index that was built but not recorded is refused or accepted', async (fixture) => {
  await existingTable(fixture);
  const { port, journal, sql } = fixture;
  await sql.query('CREATE INDEX members_email ON app.members (email)');
  const create = `${HEADER}CREATE INDEX CONCURRENTLY members_email ON members (email);`;
  const refused = await assertRejects(
    async () => (await port(create)).applyLatest('main'),
    MigrationStepError,
  );
  assertEquals(refused.code, 'db.migration.stale_plan');
  assertStringIncludes(refused.message, 'The index app.members_email already exists.');
  assertStringIncludes(refused.nextAction, '`DROP INDEX CONCURRENTLY app.members_email;`');
  assertStringIncludes(refused.nextAction, '`IF NOT EXISTS`');
  assertEquals(await journal(), []);

  const accepting = await port(create.replace('CONCURRENTLY', 'CONCURRENTLY IF NOT EXISTS'));
  assertEquals((await accepting.applyLatest('main')).applied, ['app.0001']);
  assertEquals(await journal(), ['0001']);
});

live('IF NOT EXISTS does not accept an index with another definition', async (fixture) => {
  await existingTable(fixture);
  const { port, journal, sql } = fixture;
  await sql.query('CREATE INDEX members_email ON app.members (email)');
  await sql.query('CREATE TABLE app.teams (id int PRIMARY KEY, email text)');
  for (
    const statement of [
      'CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS members_email ON members (email);',
      'CREATE INDEX CONCURRENTLY IF NOT EXISTS members_email ON teams (email);',
    ]
  ) {
    const migrations = await port(HEADER + statement);
    const refused = await assertRejects(
      () => migrations.applyLatest('main'),
      MigrationStepError,
      'The index app.members_email already exists with another definition.',
    );
    assertEquals(refused.code, 'db.migration.stale_plan');
  }
  assertEquals(await journal(), []);
});

live('a drop that stopped halfway runs again', async (fixture) => {
  await existingTable(fixture);
  const { port, journal, indexes, sql } = fixture;
  await sql.query('CREATE INDEX members_email ON app.members (email)');
  const drop = 'DROP INDEX CONCURRENTLY members_email;';
  await interrupt(fixture, drop);
  assertEquals((await indexes()).members_email, false);
  assertEquals((await (await port(HEADER + drop)).applyLatest('main')).applied, ['app.0001']);
  assertEquals(await indexes(), { members_pkey: true });
  assertEquals(await journal(), ['0001']);
});

live('a drop without its index is refused unless the statement allows it', async (fixture) => {
  await existingTable(fixture);
  const { port, journal } = fixture;
  const drop = `${HEADER}DROP INDEX CONCURRENTLY members_email;`;
  const refused = await assertRejects(
    async () => (await port(drop)).applyLatest('main'),
    MigrationStepError,
    'The index members_email does not exist.',
  );
  assertEquals(refused.code, 'db.migration.stale_plan');
  assertStringIncludes(refused.nextAction, '`IF EXISTS`');
  assertEquals(await journal(), []);
  await (await port(drop.replace('CONCURRENTLY', 'CONCURRENTLY IF EXISTS'))).applyLatest('main');
  assertEquals(await journal(), ['0001']);
});

live('a rebuild that stopped halfway names the index it left behind', async (fixture) => {
  await existingTable(fixture);
  const { port, journal, indexes, sql } = fixture;
  await interrupt(fixture, 'REINDEX INDEX CONCURRENTLY members_pkey;');
  assertEquals(await indexes(), { members_pkey: true, members_pkey_ccnew: false });
  // PostgreSQL would skip the leftover with a warning, or add a second one.
  for (const statement of ['INDEX CONCURRENTLY members_pkey', 'TABLE CONCURRENTLY members']) {
    const migrations = await port(`${HEADER}REINDEX ${statement};`);
    const refused = await assertRejects(() => migrations.applyLatest('main'), MigrationStepError);
    assertEquals(
      refused.nextAction,
      'Run `DROP INDEX CONCURRENTLY app.members_pkey_ccnew;`, then apply again.',
    );
  }
  assertEquals(await journal(), []);
  await sql.query('DROP INDEX CONCURRENTLY app.members_pkey_ccnew;');
  await (await port(`${HEADER}REINDEX TABLE CONCURRENTLY members;`)).applyLatest('main');
  assertEquals(await indexes(), { members_pkey: true });
  assertEquals(await journal(), ['0001']);
});

live('a rebuild of a partitioned table looks at its partitions', async (fixture) => {
  const { port, sql, rows } = fixture;
  for (
    const statement of [
      'CREATE SCHEMA app',
      'CREATE TABLE app.events (id int, day int) PARTITION BY LIST (day)',
      'CREATE TABLE app.events_1 PARTITION OF app.events FOR VALUES IN (1)',
      'CREATE INDEX events_id ON app.events (id)',
      'INSERT INTO app.events VALUES (1, 1), (1, 1)',
    ]
  ) await sql.query(statement);
  await assertRejects(() =>
    sql.query('CREATE UNIQUE INDEX CONCURRENTLY broken ON app.events_1 (id)')
  );
  const migrations = await port(`${HEADER}REINDEX TABLE CONCURRENTLY events;`);
  await assertRejects(
    () => migrations.applyLatest('main'),
    MigrationStepError,
    'Run `DROP INDEX CONCURRENTLY app.broken;`, then apply again.',
  );
  await sql.query('DROP INDEX CONCURRENTLY app.broken');
  await migrations.applyLatest('main');
  assertEquals(await rows('SELECT id FROM app.__ns_migrations'), [{ id: '0001' }]);
});

live('lock_timeout ends a build and the message names the leftover', async (fixture) => {
  await existingTable(fixture);
  const session = new URL(fixture.url);
  session.searchParams.set('options', '-c lock_timeout=300ms');
  const migrations = await fixture.portFor(session.toString())(
    `${HEADER}CREATE INDEX CONCURRENTLY members_email ON members (email);`,
  );
  const open = await blocker(fixture.url);
  try {
    const failed = await assertRejects(() => migrations.applyLatest('main'), MigrationStepError);
    assertEquals(failed.code, 'db.migration.stale_plan');
    assertStringIncludes(failed.message, '`DROP INDEX CONCURRENTLY app.members_email;`');
    assertEquals(failed.cause instanceof DbError, true);
  } finally {
    await open.end();
  }
  assertEquals(await fixture.journal(), []);
});

live('a statement that fails and leaves nothing behind keeps its own error', async (fixture) => {
  await existingTable(fixture);
  const { port, journal, sql } = fixture;
  const migrations = await port(
    `${HEADER}CREATE INDEX CONCURRENTLY members_name ON members (name);`,
  );
  const failed = await assertRejects(() => migrations.applyLatest('main'), DbError);
  assertEquals(failed instanceof MigrationStepError, false);
  await sql.query('ALTER TABLE app.members ADD COLUMN name text');
  await migrations.applyLatest('main');
  assertEquals(await journal(), ['0001']);
});

live(
  'a runner that waits for the lock keeps to lock_timeout and to its signal',
  async (fixture) => {
    const { url } = fixture;
    const session = new URL(url);
    session.searchParams.set('options', '-c lock_timeout=300ms');
    await using holder = createPostgresMigrationStore({ target: 'main', connection: url });
    await using hasty = createPostgresMigrationStore({
      target: 'main',
      connection: session.toString(),
    });
    await using waiting = createPostgresMigrationStore({ target: 'main', connection: url });
    await holder.withLock(async () => {
      const work = () => Promise.reject(new Error('This runner has no lock.'));
      const late = await assertRejects(() => hasty.withLock(work), DbError);
      assertEquals(late.code, 'db.connection.timeout');
      const cancel = new AbortController();
      const run = assertRejects(() => waiting.withLock(work, cancel.signal), DOMException);
      setTimeout(() => cancel.abort(), 120);
      assertEquals((await run).name, 'AbortError');
    });
    assertEquals(await hasty.withLock(() => Promise.resolve('free')), 'free');
  },
);
