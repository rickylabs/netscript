import { assert, assertEquals, assertRejects } from '@std/assert';
import { DbError } from '@netscript/database/contracts';
import { defineView } from '@netscript/database-drizzle';
import { migrationDigest } from '@netscript/database-drizzle/migrations';
import { eq, sql } from 'drizzle-orm';
import { blob, integer, numeric, sqliteTable, sqliteView, text } from 'drizzle-orm/sqlite-core';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { defineAppDatabase, defineDbSpace, turso, unwrapDrizzle } from '../mod.ts';
import { createTursoMigrationPort } from '../src/migrations/mod.ts';
import { createTestTursoDatabase } from '../src/testing/mod.ts';

const itemsTable = sqliteTable('orders__items', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  sku: text('sku').notNull().unique('orders__items_sku_uq'),
  tags: text('tags').notNull().default('[]'),
  qty: integer('qty').notNull().default(0),
});

const itemSummaryView = sqliteView('orders__item_summary', {
  id: integer('id').notNull(),
  sku: text('sku').notNull(),
}).as(sql`SELECT id, sku FROM orders__items WHERE qty > 0`);

const initSql = [
  'CREATE TABLE orders__items (',
  '  id INTEGER PRIMARY KEY AUTOINCREMENT,',
  '  sku TEXT NOT NULL UNIQUE,',
  "  tags TEXT NOT NULL DEFAULT '[]',",
  '  qty INTEGER NOT NULL DEFAULT 0',
  ');',
  'CREATE VIEW orders__item_summary AS SELECT id, sku FROM orders__items WHERE qty > 0;',
].join('\n');

async function makeOrdersSpace() {
  return defineDbSpace('orders', {
    schema: { itemsTable, itemSummaryView },
    views: [
      defineView(itemSummaryView, {
        dto: z.object({ id: z.number(), sku: z.string() }),
        sources: [{ space: 'orders', table: 'orders__items' }],
        scope: 'public',
      }),
    ],
    migrations: [{ id: '0001_init', sql: initSql, digest: await migrationDigest(initSql) }],
  });
}

Deno.test('live Turso Local: migrations, RETURNING, sqliteView, json_each, rollback, savepoints, and 2-process multiprocess_wal', async () => {
  const space = await makeOrdersSpace();
  await using testDb = await createTestTursoDatabase({ spaces: [space] });
  const { db, path } = testDb;

  assertEquals((await db.checkHealth()).healthy, true);

  const inserted = await db.spaces.orders.execute((d) =>
    d
      .insert(itemsTable)
      .values([
        { sku: 'turso-a', tags: JSON.stringify(['edge', 'urgent']), qty: 3 },
        { sku: 'turso-b', tags: JSON.stringify(['cold']), qty: 0 },
      ])
      .returning()
  );
  assertEquals(inserted.length, 2);

  const viewRows = await db.spaces.orders.execute((d) => d.select().from(itemSummaryView));
  assertEquals(viewRows.map((r) => r.sku), ['turso-a']);

  const tagged = await db.spaces.orders.execute((d) =>
    d
      .select({ sku: itemsTable.sku })
      .from(itemsTable)
      .where(sql`EXISTS (SELECT 1 FROM json_each(${itemsTable.tags}) WHERE value = 'urgent')`)
  );
  assertEquals(tagged, [{ sku: 'turso-a' }]);

  const dupErr = await assertRejects(
    () => db.spaces.orders.execute((d) => d.insert(itemsTable).values({ sku: 'turso-a', qty: 1 })),
    DbError,
  );
  assertEquals(dupErr.code, 'db.constraint.unique');

  // Async rollback on throw preserves caller error.
  await assertRejects(
    () =>
      db.transaction(async (tx) => {
        const d = unwrapDrizzle(db, space, tx);
        await d.insert(itemsTable).values({ sku: 'rolled-back', qty: 7 });
        throw new Error('force rollback');
      }),
    Error,
    'force rollback',
  );
  const missing = await db.spaces.orders.execute((d) =>
    d.select().from(itemsTable).where(eq(itemsTable.sku, 'rolled-back'))
  );
  assertEquals(missing, []);

  // 2-process OS concurrency contention proof on the shared multiprocess_wal file.
  const pkgDir = fileURLToPath(new URL('../', import.meta.url));
  const workerCode = (workerId: string) =>
    [
      `import { defineAppDatabase, defineDbSpace, turso } from './mod.ts';`,
      `import { blob, integer, numeric, sqliteTable, text } from 'drizzle-orm/sqlite-core';`,
      `const t = sqliteTable('orders__items', { id: integer('id').primaryKey({ autoIncrement: true }), sku: text('sku').notNull(), qty: integer('qty').notNull() });`,
      `const s = defineDbSpace('orders', { schema: { t } });`,
      `await using db = await defineAppDatabase({ target: turso({ mode: 'Local', connection: ${
        JSON.stringify(path)
      } }), space: s }).connect();`,
      `for (let i = 0; i < 20; i++) {`,
      `  await db.spaces.orders.execute((d) => d.insert(t).values({ sku: ${
        JSON.stringify(workerId)
      } + '-' + i, qty: 1 }));`,
      `}`,
    ].join('\n');

  const [p1, p2] = await Promise.all([
    new Deno.Command(Deno.execPath(), {
      cwd: pkgDir,
      args: ['eval', '--no-lock', '--unstable-kv', '--allow-all', workerCode('w1')],
    }).output(),
    new Deno.Command(Deno.execPath(), {
      cwd: pkgDir,
      args: ['eval', '--no-lock', '--unstable-kv', '--allow-all', workerCode('w2')],
    }).output(),
  ]);
  assert(p1.success, new TextDecoder().decode(p1.stderr));
  assert(p2.success, new TextDecoder().decode(p2.stderr));

  const total = await db.spaces.orders.execute((d) =>
    d.select({ count: sql<number>`COUNT(*)` }).from(itemsTable)
  );
  assertEquals(Number(total[0]!.count), 42);

  // execute(d => d.transaction(fn)) does not deadlock and rolls back on throw (B2).
  await assertRejects(
    () =>
      db.spaces.orders.execute((d) =>
        d.transaction(async (tx) => {
          await tx.insert(itemsTable).values({ sku: 'dtx-rb', tags: '[]', qty: 1 });
          throw new Error('rollback turso d.transaction');
        })
      ),
    Error,
    'rollback turso d.transaction',
  );
  const afterDtx = await db.spaces.orders.execute((d) =>
    d.select({ count: sql<number>`COUNT(*)` }).from(itemsTable)
  );
  assertEquals(Number(afterDtx[0]!.count), 42);
});

const REQUIRE_ALL = Deno.env.get('NETSCRIPT_MATRIX_REQUIRE_ALL') === '1';
const LIBSQL_URL = Deno.env.get('NETSCRIPT_TEST_LIBSQL_URL');
const TURSO_SYNC_URL = Deno.env.get('NETSCRIPT_TEST_TURSO_SYNC_URL');

Deno.test({
  name: 'live Turso External runs under --deny-ffi when NETSCRIPT_TEST_LIBSQL_URL is configured',
  ignore: !LIBSQL_URL && !REQUIRE_ALL,
  async fn() {
    assert(LIBSQL_URL, 'NETSCRIPT_TEST_LIBSQL_URL is required');
    const libsqlUrl = LIBSQL_URL;
    const root = fileURLToPath(new URL('../../../', import.meta.url));
    const pkgDir = fileURLToPath(new URL('../', import.meta.url));
    const parsed = new URL(libsqlUrl);
    const hostPort = `${parsed.hostname}:${
      parsed.port || (parsed.protocol === 'https:' ? '443' : '80')
    }`;
    const tableSuffix = crypto.randomUUID().replaceAll('-', '').slice(0, 8);
    const spaceId = `ext_${tableSuffix}`;
    const tableName = `${spaceId}__items`;
    const code = [
      `import { defineAppDatabase, defineDbSpace, turso } from './mod.ts';`,
      `import { createTursoMigrationPort } from './src/migrations/mod.ts';`,
      `import { migrationDigest } from '@netscript/database-drizzle/migrations';`,
      `import { blob, integer, numeric, sqliteTable, text } from 'drizzle-orm/sqlite-core';`,
      `const t = sqliteTable(${
        JSON.stringify(tableName)
      }, { id: integer('id').primaryKey(), label: text('label').notNull() });`,
      `const sqlText = 'CREATE TABLE ${tableName} (id INTEGER PRIMARY KEY, label TEXT NOT NULL);';`,
      `const s = defineDbSpace(${
        JSON.stringify(spaceId)
      }, { schema: { t }, migrations: [{ id: '0001_init', sql: sqlText, digest: await migrationDigest(sqlText) }] });`,
      `await using port = createTursoMigrationPort({ target: 'main', mode: 'External', connection: ${
        JSON.stringify(libsqlUrl)
      }, spaces: [s] });`,
      `const plan = await port.plan('main');`,
      `await port.apply(plan, { expectedDigest: plan.digest });`,
      `await using db = await defineAppDatabase({ target: turso({ mode: 'External', connection: ${
        JSON.stringify(libsqlUrl)
      } }), space: s }).connect();`,
      `const rows = await db.spaces[${
        JSON.stringify(spaceId)
      }].execute((d) => d.insert(t).values({ id: 1, label: 'external-zero-ffi' }).returning());`,
      `console.log(JSON.stringify(rows));`,
    ].join('\n');

    const out = await new Deno.Command(Deno.execPath(), {
      cwd: pkgDir,
      args: [
        'eval',
        '--no-lock',
        '--unstable-kv',
        '--deny-ffi',
        `--allow-read=${root}`,
        `--allow-net=${hostPort}`,
        code,
      ],
    }).output();
    assert(out.success, new TextDecoder().decode(out.stderr));
    assertEquals(JSON.parse(new TextDecoder().decode(out.stdout).trim()), [
      { id: 1, label: 'external-zero-ffi' },
    ]);
  },
});

Deno.test({
  name:
    'live Turso Sync runs remote-primary DDL, pull/push across replicas, and fails closed offline when NETSCRIPT_TEST_TURSO_SYNC_URL is configured',
  ignore: !TURSO_SYNC_URL && !REQUIRE_ALL,
  async fn() {
    assert(TURSO_SYNC_URL, 'NETSCRIPT_TEST_TURSO_SYNC_URL is required');
    const syncUrl = TURSO_SYNC_URL;
    const tempDir = await Deno.makeTempDir({ prefix: 'ns-turso-sync-live-' });
    try {
      const suffix = crypto.randomUUID().replaceAll('-', '').slice(0, 8);
      const spaceId = `sync_${suffix}`;
      const tableName = `${spaceId}__notes`;
      const notesTable = sqliteTable(tableName, {
        id: integer('id').primaryKey(),
        body: text('body').notNull(),
      });
      const ddl = `CREATE TABLE ${tableName} (id INTEGER PRIMARY KEY, body TEXT NOT NULL);`;
      const space = defineDbSpace(spaceId, {
        schema: { notesTable },
        migrations: [{ id: '0001_init', sql: ddl, digest: await migrationDigest(ddl) }],
      });

      const replicaA = join(tempDir, 'replica-a.db');
      const replicaB = join(tempDir, 'replica-b.db');

      // 1. Remote-primary DDL via Sync migration port (pull -> DDL -> push).
      await using port = createTursoMigrationPort({
        target: 'main',
        mode: 'Sync',
        connection: replicaA,
        sync: { remoteUrl: syncUrl },
        spaces: [space],
      });
      const plan = await port.plan('main');
      assertEquals(plan.migrations.length, 1);
      await port.apply(plan, { expectedDigest: plan.digest });

      // 2. Write on replica A, inspect pending status, push to remote.
      await using dbA = await defineAppDatabase({
        target: turso({
          mode: 'Sync',
          connection: replicaA,
          sync: { remoteUrl: syncUrl, pullOnConnect: true },
        }),
        space,
      }).connect();
      await dbA.spaces[spaceId].execute((d) =>
        d.insert(notesTable).values({ id: 1, body: 'from-replica-a' })
      );
      const beforePush = await dbA.sync!.status();
      assert(beforePush.pendingOperations >= 1);
      await dbA.sync!.push();

      // 3. Pull into replica B and observe committed row.
      await using dbB = await defineAppDatabase({
        target: turso({
          mode: 'Sync',
          connection: replicaB,
          sync: { remoteUrl: syncUrl, pullOnConnect: true },
        }),
        space,
      }).connect();
      const seenOnB = await dbB.spaces[spaceId].execute((d) => d.select().from(notesTable));
      assertEquals(seenOnB, [{ id: 1, body: 'from-replica-a' }]);

      // 4. Offline refusal: Sync migration against unreachable remote fails closed while local reads/writes continue.
      await using offlinePort = createTursoMigrationPort({
        target: 'main',
        mode: 'Sync',
        connection: replicaA,
        sync: { remoteUrl: 'http://127.0.0.1:1' },
        spaces: [space],
      });
      const offlineErr = await assertRejects(
        () => offlinePort.apply(plan, { expectedDigest: plan.digest }),
        DbError,
      );
      assertEquals(offlineErr.code, 'db.connection.unavailable');

      // Local replica still serves reads and app-scoped writes offline.
      await using offlineDb = await defineAppDatabase({
        target: turso({
          mode: 'Sync',
          connection: replicaA,
          sync: { remoteUrl: 'http://127.0.0.1:1', pullOnConnect: false },
        }),
        space,
      }).connect();
      await offlineDb.spaces[spaceId].execute((d) =>
        d.insert(notesTable).values({ id: 2, body: 'offline-local-write' })
      );
      const offlineRows = await offlineDb.spaces[spaceId].execute((d) =>
        d.select().from(notesTable).orderBy(notesTable.id)
      );
      assertEquals(offlineRows, [
        { id: 1, body: 'from-replica-a' },
        { id: 2, body: 'offline-local-write' },
      ]);
    } finally {
      await Deno.remove(tempDir, { recursive: true });
    }
  },
});

Deno.test('turso proxy codecs hydrate timestamp_ms, timestamp, boolean, json, blob, bigint, numeric, and nulls on select and returning', async () => {
  const events = sqliteTable('tcodec__events', {
    id: integer('id').primaryKey(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    publishedAt: integer('published_at', { mode: 'timestamp' }),
    active: integer('active', { mode: 'boolean' }).notNull(),
    optFlag: integer('opt_flag', { mode: 'boolean' }),
    meta: text('meta', { mode: 'json' }).$type<{ readonly tag: string } | null>(),
    payload: blob('payload', { mode: 'buffer' }),
    big: blob('big', { mode: 'bigint' }),
    amount: numeric('amount'),
  });
  const ddl =
    'CREATE TABLE tcodec__events (id INTEGER PRIMARY KEY, created_at INTEGER NOT NULL, published_at INTEGER, active INTEGER NOT NULL, opt_flag INTEGER, meta TEXT, payload BLOB, big BLOB, amount NUMERIC);';
  const space = defineDbSpace('tcodec', {
    schema: { events },
    migrations: [{ id: '0001_init', sql: ddl, digest: await migrationDigest(ddl) }],
  });
  const tempDir = await Deno.makeTempDir({ prefix: 'ns-turso-codec-' });
  try {
    const file = join(tempDir, 'codec.db');
    await using port = createTursoMigrationPort({
      target: 'main',
      mode: 'Local',
      connection: file,
      spaces: [space],
    });
    const plan = await port.plan('main');
    await port.apply(plan, { expectedDigest: plan.digest });
    await using db = await defineAppDatabase({
      target: turso({ mode: 'Local', connection: file }),
      space,
    }).connect();
    const createdAt = new Date('2026-12-22T12:34:56.789Z');
    const publishedAt = new Date('2026-12-22T12:35:00.000Z');
    const rawBytes = new Uint8Array([9, 8, 7, 6]);
    const bigValue = 9007199254740993n;
    await db.spaces.tcodec.execute(async (d) => {
      const [inserted] = await d.insert(events).values({
        id: 1,
        createdAt,
        publishedAt,
        active: true,
        optFlag: false,
        meta: { tag: 'turso-live' },
        payload: rawBytes as never,
        big: bigValue,
        amount: '9876.54',
      }).returning();
      assert(inserted?.createdAt instanceof Date, 'returning createdAt must be Date');
      assertEquals(inserted.createdAt.toISOString(), createdAt.toISOString());
      assert(inserted.publishedAt instanceof Date, 'returning publishedAt must be Date');
      assertEquals(inserted.publishedAt.toISOString(), publishedAt.toISOString());
      assertEquals(inserted.active, true);
      assertEquals(inserted.optFlag, false);
      assertEquals(inserted.meta, { tag: 'turso-live' });
      assert(inserted.payload instanceof Uint8Array, 'returning payload must be Uint8Array/Buffer');
      assertEquals(Array.from(inserted.payload), [9, 8, 7, 6]);
      assertEquals(inserted.big, bigValue);
      assertEquals(inserted.amount, '9876.54');

      const [nullableInserted] = await d.insert(events).values({
        id: 2,
        createdAt,
        publishedAt: null,
        active: false,
        optFlag: null,
        meta: null,
        payload: null,
        big: null,
        amount: null,
      }).returning();
      assertEquals(nullableInserted?.publishedAt, null);
      assertEquals(nullableInserted?.active, false);
      assertEquals(nullableInserted?.optFlag, null);
      assertEquals(nullableInserted?.meta, null);
      assertEquals(nullableInserted?.payload, null);
      assertEquals(nullableInserted?.big, null);
      assertEquals(nullableInserted?.amount, null);

      const rows = await d.select().from(events).orderBy(events.id);
      const [selected, selectedNull] = rows;
      assert(selected?.createdAt instanceof Date, 'select createdAt must be Date');
      assertEquals(selected.createdAt.toISOString(), createdAt.toISOString());
      assert(selected.publishedAt instanceof Date, 'select publishedAt must be Date');
      assertEquals(selected.publishedAt.toISOString(), publishedAt.toISOString());
      assertEquals(selected.active, true);
      assertEquals(selected.optFlag, false);
      assertEquals(selected.meta, { tag: 'turso-live' });
      assert(selected.payload instanceof Uint8Array, 'select payload must be Uint8Array/Buffer');
      assertEquals(Array.from(selected.payload), [9, 8, 7, 6]);
      assertEquals(selected.big, bigValue);
      assertEquals(selected.amount, '9876.54');
      assertEquals(selectedNull?.publishedAt, null);
      assertEquals(selectedNull?.optFlag, null);
      assertEquals(selectedNull?.meta, null);
      assertEquals(selectedNull?.payload, null);
      assertEquals(selectedNull?.big, null);
      assertEquals(selectedNull?.amount, null);
    });
  } finally {
    await Deno.remove(tempDir, { recursive: true });
  }
});

Deno.test('live Turso Local (#3340): concurrent multi-process applyLatest serializes via cross-process file lock without errors', async () => {
  const tmpDir = await Deno.makeTempDir({ prefix: 'ns-turso-3340-' });
  const root = fileURLToPath(new URL('../../../', import.meta.url));
  const pkgDir = fileURLToPath(new URL('../', import.meta.url));
  const workerPath = `${tmpDir}/worker.ts`;
  try {
    await Deno.writeTextFile(
      workerPath,
      [
        `import { defineDbSpace } from '${pkgDir}mod.ts';`,
        `import { createTursoMigrationPort } from '${pkgDir}src/migrations/mod.ts';`,
        `import { migrationDigest } from '@netscript/database-drizzle/migrations';`,
        `const dbPath = Deno.args[0]!;`,
        `const ddl = 'CREATE TABLE orders__items (id INTEGER PRIMARY KEY AUTOINCREMENT, sku TEXT NOT NULL UNIQUE);';`,
        `const space = defineDbSpace('orders', { schema: {}, migrations: [{ id: '0001_init', sql: ddl, digest: await migrationDigest(ddl) }] });`,
        `await using port = createTursoMigrationPort({ target: 'main', mode: 'Local', connection: dbPath, spaces: [space] });`,
        `const receipt = await port.applyLatest('main');`,
        `console.log(JSON.stringify(receipt.applied));`,
      ].join('\n'),
    );

    const rounds = 8;
    for (let round = 0; round < rounds; round++) {
      const dbPath = `${tmpDir}/race-${round}.db`;
      const procs = [0, 1].map(() =>
        new Deno.Command(Deno.execPath(), {
          args: ['run', '-A', '--config', `${root}deno.json`, '--no-lock', workerPath, dbPath],
          cwd: root,
          stdout: 'piped',
          stderr: 'piped',
        }).output()
      );
      const outputs = await Promise.all(procs);
      const appliedCounts: number[] = [];
      for (const out of outputs) {
        const stderr = new TextDecoder().decode(out.stderr).trim();
        const stdout = new TextDecoder().decode(out.stdout).trim();
        assert(
          out.success,
          `round ${round} child failed (code ${out.code}): ${stderr || stdout}`,
        );
        const applied = JSON.parse(stdout.split(/\r?\n/).at(-1) ?? '[]') as string[];
        appliedCounts.push(applied.length);
      }
      assertEquals(
        appliedCounts.sort((a, b) => a - b),
        [0, 1],
        `round ${round} expected [0, 1] applied counts, got ${JSON.stringify(appliedCounts)}`,
      );
    }
  } finally {
    await Deno.remove(tmpDir, { recursive: true }).catch(() => {});
  }
});
