/**
 * Live PostgreSQL suite for what an earlier run left behind.
 *
 * Set `NETSCRIPT_TEST_POSTGRES_URL` to a PostgreSQL 18 admin URL.
 */
import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { DbError } from '@netscript/database/contracts';
import { createPostgresMigrationStore } from '../src/migrations/mod.ts';
import {
  blocker,
  building,
  type Fixture,
  HEADER,
  live,
  stopBuild,
  until,
} from './fixtures/concurrent-index.ts';

/** A table in the schema of the space that no migration created. */
async function existingTable({ sql }: Fixture): Promise<void> {
  await sql.query('CREATE SCHEMA app');
  await sql.query(
    'CREATE TABLE app.members (id int PRIMARY KEY, note text, email text NOT NULL, tags text[])',
  );
  await sql.query(
    `INSERT INTO app.members (id, email) SELECT g, 'member' || g FROM generate_series(1, 100) g`,
  );
}

/** Apply until the statement waits behind an open transaction, then stop its backend. */
async function interrupt(fixture: Fixture, statement: string): Promise<void> {
  const migrations = await fixture.port(HEADER + statement);
  const open = await blocker(fixture.url);
  try {
    const run = assertRejects(() => migrations.applyLatest('main'), DbError);
    await until(() => building(fixture));
    await stopBuild(fixture);
    assertEquals((await run).code, 'db.tx.unknown_commit_outcome');
  } finally {
    await open.end();
  }
  assertEquals(await fixture.journal(), []);
}

const oid = async ({ rows }: Fixture, index: string) =>
  (await rows('SELECT to_regclass($1)::oid::int8 AS oid', [index]))[0].oid;

live('an index that was built but not recorded is recorded, not built again', async (fixture) => {
  await existingTable(fixture);
  const { port, journal, sql, rows } = fixture;
  // A dropped column shifts the numbers of the others in the table, but not in a copy.
  await sql.query('ALTER TABLE app.members DROP COLUMN note');
  for (
    const definition of [
      '(email)',
      'USING gin (tags)',
      '(lower(email) COLLATE "C" DESC NULLS LAST, id) INCLUDE (tags) WITH (fillfactor = 70)',
      `(id) WHERE members.email <> 'x' AND email IN ('a', 'b')`,
    ]
  ) {
    await sql.query(`CREATE INDEX "By email" ON app.members ${definition}`);
    const built = await oid(fixture, 'app."By email"');
    for (const accept of ['', 'IF NOT EXISTS ']) {
      const migrations = await port(
        `${HEADER}CREATE INDEX CONCURRENTLY ${accept}"By email" ON members ${definition};`,
      );
      const receipt = await migrations.applyLatest('main');
      assertEquals(receipt.applied, ['app.0001'], definition);
      assertEquals(receipt.alreadyBuilt, ['app.0001'], definition);
      assertEquals(await journal(), ['0001']);
      assertEquals(await oid(fixture, 'app."By email"'), built);
      await sql.query('DELETE FROM app.__ns_migrations');
    }
    await sql.query('DROP INDEX app."By email"');
  }
  assertEquals(await rows(`SELECT 1 FROM pg_namespace WHERE nspname LIKE 'ns_copy%'`), []);
});

live('a build that outlives its runner is recorded by the next run', async (fixture) => {
  await existingTable(fixture);
  const { port, journal, indexes, url } = fixture;
  const build = `${HEADER}CREATE INDEX CONCURRENTLY members_email ON members (email);`;
  const open = await blocker(url);
  try {
    const runner = new Deno.Command(Deno.execPath(), {
      args: [
        'run',
        '--allow-all',
        '--no-check',
        '--unstable-kv',
        new URL('./fixtures/run-migration.ts', import.meta.url).href,
        url,
        build,
      ],
      stdout: 'null',
      stderr: 'null',
    }).spawn();
    await until(() => building(fixture));
    runner.kill('SIGKILL');
    await runner.status;
    assertEquals(await building(fixture), true);
  } finally {
    await open.end();
  }
  const receipt = await (await port(build)).applyLatest('main');
  assertEquals([receipt.applied, receipt.alreadyBuilt], [['app.0001'], ['app.0001']]);
  assertEquals(await journal(), ['0001']);
  assertEquals((await indexes()).members_email, true);
});

live('the comparison does not wait for writers and does not block them', async (fixture) => {
  await existingTable(fixture);
  const { port, journal, sql } = fixture;
  await sql.query('CREATE INDEX members_email ON app.members (email)');
  // Every lock but the one of a SELECT would have to wait behind this one.
  await sql.query('BEGIN');
  await sql.query('LOCK TABLE app.members IN EXCLUSIVE MODE');
  try {
    const migrations = await port(
      `${HEADER}CREATE INDEX CONCURRENTLY members_email ON members (email);`,
    );
    const signal = AbortSignal.timeout(10_000);
    const receipt = await migrations.applyLatest('main', undefined, { signal });
    assertEquals(receipt.alreadyBuilt, ['app.0001']);
  } finally {
    await sql.query('ROLLBACK');
  }
  assertEquals(await journal(), ['0001']);
});

live('a cancel during the comparison does not wait for the table', async (fixture) => {
  await existingTable(fixture);
  const { port, journal, sql } = fixture;
  await sql.query('CREATE INDEX members_email ON app.members (email)');
  const migrations = await port(
    `${HEADER}CREATE INDEX CONCURRENTLY members_email ON members (email);`,
  );
  await sql.query('BEGIN');
  await sql.query('LOCK TABLE app.members IN ACCESS EXCLUSIVE MODE');
  try {
    const controller = new AbortController();
    const run = migrations.applyLatest('main', undefined, { signal: controller.signal })
      .then(() => 'applied', (error) => (error as Error).name);
    await until(async () =>
      (await sql.query(`SELECT 1 FROM pg_locks WHERE NOT granted AND mode = 'AccessShareLock'
         AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`))
        .rows.length > 0
    );
    controller.abort();
    const late = Promise.withResolvers<string>();
    const timer = setTimeout(() => late.resolve('still waiting'), 5_000);
    assertEquals(await Promise.race([run, late.promise]), 'AbortError');
    clearTimeout(timer);
  } finally {
    await sql.query('ROLLBACK');
  }
  assertEquals(await journal(), []);
});

live('an index with another definition stops the run and is never dropped', async (fixture) => {
  await existingTable(fixture);
  const { port, journal, sql, rows } = fixture;
  await sql.query('CREATE TABLE app.teams (id int, email text)');
  await sql.query('INSERT INTO app.teams VALUES (1, NULL), (1, NULL)');
  await sql.query(`SET allow_in_place_tablespaces = on`);
  const space = `ts_${crypto.randomUUID().slice(0, 8)}`;
  await sql.query(`CREATE TABLESPACE ${space} LOCATION ''`);
  const cases: readonly (readonly [existing: string, asked: string, shown?: string])[] = [
    ['INDEX taken ON app.teams (email)', 'INDEX taken ON members (email)'],
    ['INDEX taken ON app.members (email)', 'UNIQUE INDEX taken ON members (email)'],
    ['INDEX taken ON app.members (id)', 'INDEX taken ON members (email)'],
    ['INDEX taken ON app.members (email) WHERE id > 1', 'INDEX taken ON members (email)'],
    ['INDEX taken ON app.members USING hash (email)', 'INDEX taken ON members (email)'],
    ['INDEX taken ON app.members (email)', 'INDEX taken ON members (email) WITH (fillfactor=50)'],
    [
      `INDEX taken ON app.members (email) TABLESPACE ${space}`,
      'INDEX taken ON members (email)',
      `CREATE INDEX taken ON app.members USING btree (email) (tablespace ${space})`,
    ],
  ];
  for (const [existing, asked, shown] of cases) {
    await sql.query(`CREATE ${existing}`);
    const before = await rows(`SELECT pg_get_indexdef('app.taken'::regclass) AS text`);
    for (const accept of ['', 'IF NOT EXISTS ']) {
      const statement = `CREATE ${asked.replace('INDEX ', `INDEX CONCURRENTLY ${accept}`)};`;
      const migrations = await port(HEADER + statement);
      const refused = await assertRejects(() => migrations.applyLatest('main'), DbError);
      assertEquals(refused.code, 'db.migration.stale_plan', statement);
      assertStringIncludes(
        refused.message,
        `The index app.taken already exists with another definition, ` +
          `\`${shown ?? before[0].text}\`. The migration asks for \`CREATE `,
      );
      assertStringIncludes(refused.message, ' ON app.members USING btree (email)');
      assertEquals(
        refused.nextAction,
        'Give the existing index another name with `ALTER INDEX app.taken RENAME TO <new name>;`, ' +
          'then apply again.',
      );
    }
    assertEquals(await rows(`SELECT pg_get_indexdef('app.taken'::regclass) AS text`), before);
    await sql.query('DROP INDEX app.taken');
  }
  await sql.query(`DROP TABLESPACE ${space}`);
  assertEquals(await journal(), []);

  // An invalid index of another table is not a build of this migration either.
  await assertRejects(() => sql.query('CREATE UNIQUE INDEX CONCURRENTLY taken ON app.teams (id)'));
  const migrations = await port(`${HEADER}CREATE INDEX CONCURRENTLY taken ON members (email);`);
  const refused = await assertRejects(() => migrations.applyLatest('main'), DbError);
  assertStringIncludes(refused.message, '`CREATE UNIQUE INDEX taken ON app.teams');
  assertEquals(refused.message.includes('DROP INDEX'), false);
  await sql.query('ALTER INDEX app.taken RENAME TO teams_id;');
  const receipt = await migrations.applyLatest('main');
  assertEquals([receipt.applied, receipt.alreadyBuilt], [['app.0001'], undefined]);
  assertEquals((await fixture.indexes()).taken, true);
});

live('the index of a constraint is not the index of the migration', async (fixture) => {
  await existingTable(fixture);
  const { port, sql } = fixture;
  await sql.query('ALTER TABLE app.members ADD CONSTRAINT members_email UNIQUE (email) DEFERRABLE');
  const migrations = await port(
    `${HEADER}CREATE UNIQUE INDEX CONCURRENTLY members_email ON members (email);`,
  );
  await assertRejects(
    () => migrations.applyLatest('main'),
    DbError,
    'USING btree (email) (constraint UNIQUE (email) DEFERRABLE)`. The migration asks for ' +
      '`CREATE UNIQUE INDEX members_email ON app.members USING btree (email)`.',
  );
});

live('an index that PostgreSQL cannot compare stops the run', async (fixture) => {
  await existingTable(fixture);
  const { port, journal, sql } = fixture;
  const definition = '(email) WHERE app.members.id > 1';
  await sql.query(`CREATE INDEX members_email ON app.members ${definition}`);
  const migrations = await port(
    `${HEADER}CREATE INDEX CONCURRENTLY members_email ON members ${definition};`,
  );
  const refused = await assertRejects(() => migrations.applyLatest('main'), DbError);
  assertStringIncludes(
    refused.message,
    'already exists as `CREATE INDEX members_email ON app.members USING btree (email) ' +
      'WHERE (id > 1)`. PostgreSQL cannot build the index of the migration on an empty copy',
  );
  assertStringIncludes(
    refused.message,
    `The migration asks for \`CREATE INDEX members_email ON members ${definition}\`.`,
  );
  assertEquals(refused.message.includes('DROP INDEX'), false);
  assertEquals(await journal(), []);
});

live('a drop that stopped halfway runs again', async (fixture) => {
  await existingTable(fixture);
  const { port, journal, indexes, sql } = fixture;
  await sql.query('CREATE INDEX members_email ON app.members (email)');
  const drop = 'DROP INDEX CONCURRENTLY IF EXISTS members_email;';
  await interrupt(fixture, drop);
  assertEquals((await indexes()).members_email, false);
  const migrations = await port(HEADER + drop);
  assertEquals((await migrations.applyLatest('main')).applied, ['app.0001']);
  assertEquals(await indexes(), { members_pkey: true });
  // The same when an earlier run stopped after the drop and before the entry.
  await sql.query('DELETE FROM app.__ns_migrations');
  assertEquals((await migrations.applyLatest('main')).applied, ['app.0001']);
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
    const refused = await assertRejects(() => migrations.applyLatest('main'), DbError);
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

live(
  'a rebuild that stopped halfway in the TOAST table says who can repair it',
  async (fixture) => {
    await existingTable(fixture);
    const { port, sql, rows } = fixture;
    const rebuild = 'REINDEX TABLE CONCURRENTLY members;';
    const repair = async () => {
      const migrations = await port(HEADER + rebuild);
      return (await assertRejects(() => migrations.applyLatest('main'), DbError)).nextAction;
    };
    await interrupt(fixture, rebuild);
    const [{ toast }] = await rows(
      `SELECT reltoastrelid::regclass::text AS toast FROM pg_class WHERE oid = 'app.members'::regclass`,
    );
    assertEquals(
      await repair(),
      `Run \`DROP INDEX CONCURRENTLY app.members_pkey_ccnew;\` and ` +
        `\`DROP INDEX CONCURRENTLY ${toast}_index_ccnew;\`, then apply again. ` +
        'Only a superuser can drop an index in `pg_toast`.',
    );

    // What the owner of the table can do without a superuser.
    await sql.query('DROP INDEX CONCURRENTLY app.members_pkey_ccnew;');
    await sql.query('VACUUM FULL app.members');
    assertStringIncludes(await repair(), `${toast}_index_ccnew`);
    await sql.query(`ALTER TABLE app.members ALTER COLUMN email TYPE text USING email || ''`);
    await (await port(HEADER + rebuild)).applyLatest('main');
    assertEquals(await fixture.journal(), ['0001']);
  },
);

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
    DbError,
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
    const failed = await assertRejects(() => migrations.applyLatest('main'), DbError);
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
  assertEquals(failed.message, failed.code);
  await sql.query('ALTER TABLE app.members ADD COLUMN name text');
  await migrations.applyLatest('main');
  assertEquals(await journal(), ['0001']);
});

live(
  'a runner that waits for the lock keeps to lock_timeout and to its signal',
  async (fixture) => {
    const { url } = fixture;
    const session = new URL(url);
    session.searchParams.set('options', '-c lock_timeout=300ms -c statement_timeout=9s');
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
      assertEquals(
        late.message,
        'Another runner holds the migration lock of the target main. This one stopped after ' +
          '300 ms, the `lock_timeout` of its connection. Apply again when that runner is done, ' +
          'or raise `lock_timeout` in the connection string of the migrations.',
      );
      const cancel = new AbortController();
      const run = assertRejects(() => waiting.withLock(work, cancel.signal), DOMException);
      setTimeout(() => cancel.abort(), 120);
      assertEquals((await run).name, 'AbortError');
    });
    assertEquals(await hasty.withLock(() => Promise.resolve('free')), 'free');
  },
);
