/**
 * Live PostgreSQL suite for migrations that run outside a transaction.
 *
 * Set `NETSCRIPT_TEST_POSTGRES_URL` to a PostgreSQL 18 admin URL.
 */
import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { DbError } from '@netscript/database/contracts';
import {
  blocker,
  building,
  HEADER,
  live,
  stopBuild,
  TABLE,
  until,
} from './fixtures/concurrent-index.ts';

live('create, rebuild and drop between ordinary migrations in one run', async (fixture) => {
  const { port, journal, indexes, rows } = fixture;
  const migrations = await port(
    TABLE,
    `${HEADER}CREATE INDEX CONCURRENTLY members_email ON members (email);`,
    'ALTER TABLE members ADD COLUMN name text;',
    `${HEADER}CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "Members Name" ON "app"."members" (name);`,
    `${HEADER}REINDEX INDEX CONCURRENTLY members_email;`,
    `${HEADER}REINDEX TABLE CONCURRENTLY members;`,
    `${HEADER}DROP INDEX CONCURRENTLY IF EXISTS members_email;`,
    'CREATE TABLE teams (id int PRIMARY KEY);',
  );
  const plan = await migrations.plan('main');
  assertEquals(plan.migrations.length, 8);
  assertEquals(plan.withoutTransaction, [
    'app.0002',
    'app.0004',
    'app.0005',
    'app.0006',
    'app.0007',
  ]);
  const receipt = await migrations.apply(plan);
  assertEquals(receipt.applied.length, 8);
  assertEquals(receipt.alreadyBuilt, undefined);
  assertEquals(await journal(), ['0001', '0002', '0003', '0004', '0005', '0006', '0007', '0008']);
  assertEquals(await indexes(), { 'Members Name': true, members_pkey: true });
  assertEquals((await rows(`SELECT 1 FROM pg_class WHERE oid = 'app.teams'::regclass`)).length, 1);
  assertEquals((await migrations.verifyNoDrift('main')).changedSpaces, []);
  assertEquals((await migrations.applyLatest('main')).applied, []);
});

live('a unique index over duplicates names the repair and builds after it', async (fixture) => {
  const { port, journal, indexes, sql } = fixture;
  const build = `${HEADER}CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS members_email
    ON members (email);`;
  const migrations = await port(
    TABLE + `INSERT INTO members VALUES (9001, 'member1');`,
    build,
    'CREATE TABLE teams (id int PRIMARY KEY);',
  );
  const failed = await assertRejects(() => migrations.applyLatest('main'), DbError);
  assertEquals(failed.code, 'db.constraint.unique');
  assertEquals(
    failed.message,
    'Migration app.0002: The table holds duplicate values. The index app.members_email is ' +
      'invalid. A build did not finish. Correct the duplicates. ' +
      'Run `DROP INDEX CONCURRENTLY app.members_email;`, then apply again.',
  );
  assertEquals(await journal(), ['0001']);
  assertEquals((await indexes()).members_email, false);

  // IF NOT EXISTS would accept the invalid index. The next run must not.
  const again = await assertRejects(() => migrations.applyLatest('main'), DbError);
  assertEquals(again.code, 'db.migration.stale_plan');
  assertEquals(again.nextAction.includes('`DROP INDEX CONCURRENTLY app.members_email;`'), true);
  assertEquals(await journal(), ['0001']);

  await sql.query('DELETE FROM app.members WHERE id = 9001');
  await sql.query('DROP INDEX CONCURRENTLY app.members_email;');
  assertEquals((await migrations.applyLatest('main')).applied, ['app.0002', 'app.0003']);
  assertEquals((await indexes()).members_email, true);
});

live('an interrupted build is neither recorded nor skipped', async (fixture) => {
  const { port, journal, indexes, sql, url } = fixture;
  const migrations = await port(
    TABLE,
    `${HEADER}CREATE INDEX CONCURRENTLY IF NOT EXISTS members_email ON members (email);`,
  );
  await (await port(TABLE)).applyLatest('main');
  const open = await blocker(url);
  try {
    const run = assertRejects(() => migrations.applyLatest('main'), DbError);
    await until(() => building(fixture));
    await stopBuild(fixture);
    const lost = await run;
    assertEquals(lost.code, 'db.tx.unknown_commit_outcome');
    assertStringIncludes(lost.message, 'The next run checks the index first.');
  } finally {
    await open.end();
  }
  assertEquals(await journal(), ['0001']);
  assertEquals((await indexes()).members_email, false);

  await migrations.plan('main');
  const next = await assertRejects(() => migrations.applyLatest('main'), DbError);
  assertEquals(next.code, 'db.migration.stale_plan');
  assertEquals(
    next.message,
    'Migration app.0002: The index app.members_email is invalid. A build did not finish. ' +
      'Run `DROP INDEX CONCURRENTLY app.members_email;`, then apply again.',
  );
  await sql.query('DROP INDEX CONCURRENTLY app.members_email;');
  assertEquals((await migrations.applyLatest('main')).applied, ['app.0002']);
  assertEquals(await indexes(), { members_email: true, members_pkey: true });
});

live('a cancelled build releases the lock and is noticed by the next run', async (fixture) => {
  const { port, journal, url } = fixture;
  await (await port(TABLE)).applyLatest('main');
  const migrations = await port(
    TABLE,
    `${HEADER}CREATE INDEX CONCURRENTLY members_email ON members (email);`,
  );
  const open = await blocker(url);
  const cancel = new AbortController();
  try {
    const run = assertRejects(
      () => migrations.applyLatest('main', undefined, { signal: cancel.signal }),
      DOMException,
    );
    await until(() => building(fixture));
    cancel.abort();
    assertEquals((await run).name, 'AbortError');
    // The server may not know yet that the runner is gone, and would complete the index.
    await stopBuild(fixture);
    await until(async () => !(await building(fixture)));
  } finally {
    await open.end();
  }
  const next = await assertRejects(() => migrations.applyLatest('main'), DbError);
  assertStringIncludes(next.message, '`DROP INDEX CONCURRENTLY app.members_email;`');
  assertEquals(await journal(), ['0001']);
});

live('two runners at once build the index once and do not block each other', async (fixture) => {
  const { port, journal, indexes, rows, url } = fixture;
  await (await port(TABLE)).applyLatest('main');
  const texts = [
    TABLE,
    `${HEADER}CREATE INDEX CONCURRENTLY members_email ON members (email);`,
    'CREATE TABLE teams (id int PRIMARY KEY);',
  ];
  const [first, second] = [await port(...texts), await port(...texts)];
  const open = await blocker(url);
  let runs: Promise<readonly { readonly applied: readonly string[] }[]>;
  try {
    const one = first.applyLatest('main');
    await until(() => building(fixture));
    // The second runner now waits for the lock while the first one builds.
    runs = Promise.all([one, second.applyLatest('main')]);
    runs.catch(() => {});
    await until(async () =>
      (await rows(
        `SELECT 1 FROM pg_stat_activity
          WHERE datname = current_database() AND query ~ 'advisory_lock' AND pid <> pg_backend_pid()`,
      )).length > 0
    );
  } finally {
    await open.end();
  }
  const applied = (await runs).map((receipt) => receipt.applied);
  assertEquals(applied, [['app.0002', 'app.0003'], []]);
  assertEquals(await journal(), ['0001', '0002', '0003']);
  assertEquals((await indexes()).members_email, true);
});

live('the statement gets the session options and leaves none behind', async (fixture) => {
  const { url, sql, rows } = fixture;
  // PostgreSQL calls this function before each statement, with the options of the session.
  for (
    const statement of [
      'CREATE TABLE public.seen (seq serial, command text, path text, lock text, zone text)',
      `CREATE FUNCTION public.note() RETURNS event_trigger LANGUAGE plpgsql AS $$ BEGIN
         INSERT INTO public.seen (command, path, lock, zone) VALUES (tg_tag,
           current_setting('search_path'), current_setting('lock_timeout'),
           current_setting('TimeZone')); END $$`,
      `CREATE EVENT TRIGGER note ON ddl_command_start
         WHEN TAG IN ('CREATE SCHEMA', 'CREATE INDEX') EXECUTE FUNCTION public.note()`,
    ]
  ) await sql.query(statement);
  const session = new URL(url);
  session.searchParams.set('options', '-c lock_timeout=7s -c TimeZone=Asia/Tokyo');
  const migrations = await fixture.portFor(session.toString())(
    TABLE,
    `${HEADER}CREATE INDEX CONCURRENTLY members_email ON members (email);`,
    'CREATE TABLE teams (id int PRIMARY KEY);',
  );
  await migrations.applyLatest('main');
  const seen = (command: string, path: string) => ({
    command,
    path,
    lock: '7s',
    zone: 'Asia/Tokyo',
  });
  assertEquals(await rows('SELECT command, path, lock, zone FROM public.seen ORDER BY seq'), [
    seen('CREATE SCHEMA', '"$user", public'),
    seen('CREATE SCHEMA', '"$user", public'),
    seen('CREATE INDEX', '"app", pg_catalog'),
    seen('CREATE SCHEMA', '"$user", public'),
  ]);
});
