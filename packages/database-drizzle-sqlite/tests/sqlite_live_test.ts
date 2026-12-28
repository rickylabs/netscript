import { assert, assertEquals, assertRejects } from '@std/assert';
import { DbError } from '@netscript/database/contracts';
import { defineView } from '@netscript/database-drizzle';
import { createDbHooks } from '@netscript/database-drizzle/hooks';
import { migrationDigest } from '@netscript/database-drizzle/migrations';
import { eq, sql } from 'drizzle-orm';
import { blob, integer, numeric, sqliteTable, sqliteView, text } from 'drizzle-orm/sqlite-core';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { defineAppDatabase, defineDbSpace, sqlite, unwrapDrizzle } from '../mod.ts';
import { createSqliteMigrationPort } from '../src/migrations/mod.ts';
import { createTestSqliteDatabase } from '../src/testing/mod.ts';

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

Deno.test('live SQLite: migrations, RETURNING, sqliteView, json_each tags, async rollback, savepoints, concurrency, and fencing', async () => {
  const space = await makeOrdersSpace();
  await using testDb = await createTestSqliteDatabase({ spaces: [space] });
  const { db, path } = testDb;

  // Verify no drift after migrations applied by createTestSqliteDatabase.
  await using migPort = createSqliteMigrationPort({
    target: 'main',
    connection: path,
    spaces: [space],
  });
  assertEquals((await migPort.verifyNoDrift('main')).changedSpaces, []);
  assertEquals((await db.checkHealth()).healthy, true);

  // INSERT ... RETURNING + sqliteView + json_each tag filtering.
  const inserted = await db.spaces.orders.execute(async (d) => {
    const rows = await d
      .insert(itemsTable)
      .values([
        { sku: 'sku-a', tags: JSON.stringify(['alpha', 'urgent']), qty: 5 },
        { sku: 'sku-b', tags: JSON.stringify(['beta']), qty: 0 },
      ])
      .returning();
    return rows;
  });
  assertEquals(inserted.length, 2);
  assertEquals(inserted[0]!.sku, 'sku-a');

  const summary = await db.spaces.orders.execute((d) => d.select().from(itemSummaryView));
  assertEquals(summary.map((r) => r.sku), ['sku-a']);

  const tagged = await db.spaces.orders.execute((d) =>
    d
      .select({ sku: itemsTable.sku })
      .from(itemsTable)
      .where(sql`EXISTS (SELECT 1 FROM json_each(${itemsTable.tags}) WHERE value = 'urgent')`)
  );
  assertEquals(tagged, [{ sku: 'sku-a' }]);

  // Unique violation maps to sanitized DbError.
  const dupErr = await assertRejects(
    () => db.spaces.orders.execute((d) => d.insert(itemsTable).values({ sku: 'sku-a', qty: 1 })),
    DbError,
  );
  assertEquals(dupErr.code, 'db.constraint.unique');

  // Async transaction rollback on thrown callback leaves zero rows and preserves caller error.
  await assertRejects(
    () =>
      db.transaction(async (tx) => {
        const d = unwrapDrizzle(db, space, tx);
        await d.insert(itemsTable).values({ sku: 'sku-rolled-back', qty: 9 });
        await new Promise((r) => setTimeout(r, 5));
        throw new Error('force rollback');
      }),
    Error,
    'force rollback',
  );
  const afterRollback = await db.spaces.orders.execute((d) =>
    d.select().from(itemsTable).where(eq(itemsTable.sku, 'sku-rolled-back'))
  );
  assertEquals(afterRollback, []);

  // Nested savepoint rolls back inner insert while outer transaction commits.
  let leakedHandle: ReturnType<typeof unwrapDrizzle> | undefined;
  await db.transaction(async (tx) => {
    const d = unwrapDrizzle(db, space, tx);
    leakedHandle = d;
    await d.insert(itemsTable).values({ sku: 'sku-outer', qty: 2 });
    await assertRejects(
      () =>
        db.transaction(async (innerTx) => {
          const inner = unwrapDrizzle(db, space, innerTx);
          await inner.insert(itemsTable).values({ sku: 'sku-inner-fail', qty: 3 });
          throw new Error('inner fail');
        }),
      Error,
      'inner fail',
    );
  });
  const outerRows = await db.spaces.orders.execute((d) =>
    d.select({ sku: itemsTable.sku }).from(itemsTable)
  );
  assert(outerRows.some((r) => r.sku === 'sku-outer'));
  assert(!outerRows.some((r) => r.sku === 'sku-inner-fail'));

  // Lifetime fencing: using leaked transaction Drizzle handle after commit throws context_mismatch.
  const fenceErr = await assertRejects(
    () => leakedHandle!.select().from(itemsTable),
    DbError,
  );
  assertEquals(fenceErr.code, 'db.tx.context_mismatch');

  // 10 concurrent async transactions serialize cleanly without SQLITE_BUSY or lost updates.
  await Promise.all(
    Array.from({ length: 10 }, (_, idx) =>
      db.transaction(async (tx) => {
        const d = unwrapDrizzle(db, space, tx);
        const [row] = await d.select().from(itemsTable).where(eq(itemsTable.sku, 'sku-a'));
        await new Promise((r) => setTimeout(r, idx % 3));
        await d.update(itemsTable).set({ qty: row!.qty + 1 }).where(eq(itemsTable.sku, 'sku-a'));
      })),
  );
  const [finalRow] = await db.spaces.orders.execute((d) =>
    d.select().from(itemsTable).where(eq(itemsTable.sku, 'sku-a'))
  );
  assertEquals(finalRow!.qty, 15);
});

Deno.test('hooks observe onConnect, beforeQuery, afterQuery, and afterCommit', async () => {
  const events: string[] = [];
  const hooks = createDbHooks([{
    name: 'probe',
    connection: {
      onConnect: () => {
        events.push('connect');
        return Promise.resolve();
      },
    },
    transaction: {
      afterCommit: () => {
        events.push('commit');
        return Promise.resolve();
      },
    },
    query: {
      beforeQuery: (ctx) => {
        events.push(`before:${ctx.operation}`);
      },
      afterQuery: (ctx) => {
        events.push(`after:${ctx.operation}`);
      },
    },
  }]);
  const space = await makeOrdersSpace();
  const { defineAppDatabase, sqlite } = await import('../mod.ts');
  await using db = await defineAppDatabase({
    target: sqlite({ connection: ':memory:', hooks }),
    space,
  }).connect();
  await db.transaction(async (tx) => {
    const d = unwrapDrizzle(db, space, tx);
    await d.run(sql`SELECT 1`);
  });
  assert(events.includes('connect'));
  assert(events.includes('before:SELECT'));
  assert(events.includes('after:SELECT'));
  assert(events.includes('commit'));
});

Deno.test('zero-FFI proof: @netscript/database-drizzle-sqlite runs live under --deny-ffi', async () => {
  const root = fileURLToPath(new URL('../../../', import.meta.url));
  const pkgDir = fileURLToPath(new URL('../', import.meta.url));
  const tempDir = await Deno.makeTempDir({ prefix: 'ns-sqlite-deny-ffi-' });
  try {
    const code = [
      `import { defineAppDatabase, defineDbSpace, sqlite } from './mod.ts';`,
      `import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';`,
      `import { sql } from 'drizzle-orm';`,
      `const t = sqliteTable('p__items', { id: integer('id').primaryKey(), name: text('name').notNull() });`,
      `const s = defineDbSpace('p', { schema: { t } });`,
      `await using db = await defineAppDatabase({ target: sqlite({ connection: ${
        JSON.stringify(joinPath(tempDir, 'probe.db'))
      } }), space: s }).connect();`,
      `await db.spaces.p.execute(async (d) => {`,
      `  await d.run(sql\`CREATE TABLE p__items (id INTEGER PRIMARY KEY, name TEXT NOT NULL)\`);`,
      `  const rows = await d.insert(t).values({ id: 1, name: 'zero-ffi' }).returning();`,
      `  console.log(JSON.stringify(rows));`,
      `});`,
    ].join('\n');
    const out = await new Deno.Command(Deno.execPath(), {
      cwd: pkgDir,
      args: [
        'eval',
        '--no-lock',
        '--unstable-kv',
        '--deny-ffi',
        `--allow-read=${root},${tempDir}`,
        `--allow-write=${tempDir}`,
        code,
      ],
    }).output();
    assert(out.success, new TextDecoder().decode(out.stderr));
    assertEquals(JSON.parse(new TextDecoder().decode(out.stdout).trim()), [
      { id: 1, name: 'zero-ffi' },
    ]);
  } finally {
    await Deno.remove(tempDir, { recursive: true });
  }
});

function joinPath(dir: string, file: string): string {
  return `${dir}/${file}`;
}

Deno.test('sqlite proxy codecs hydrate timestamp_ms, timestamp, boolean, json, blob, bigint, numeric, and nulls on select and returning', async () => {
  const events = sqliteTable('codec__events', {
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
  const codecSpace = defineDbSpace('codec', { schema: { events } });
  await using db = await defineAppDatabase({
    target: sqlite({ connection: ':memory:' }),
    space: codecSpace,
  }).connect();
  const createdAt = new Date('2026-12-22T12:34:56.789Z');
  const publishedAt = new Date('2026-12-22T12:35:00.000Z');
  const rawBytes = new Uint8Array([1, 2, 3, 4]);
  const bigValue = 9007199254740993n;
  await db.spaces.codec.execute(async (d) => {
    await d.run(
      sql`CREATE TABLE codec__events (id INTEGER PRIMARY KEY, created_at INTEGER NOT NULL, published_at INTEGER, active INTEGER NOT NULL, opt_flag INTEGER, meta TEXT, payload BLOB, big BLOB, amount NUMERIC)`,
    );
    const [inserted] = await d.insert(events).values({
      id: 1,
      createdAt,
      publishedAt,
      active: true,
      optFlag: false,
      meta: { tag: 'live' },
      payload: rawBytes as never,
      big: bigValue,
      amount: '12345.67',
    }).returning();
    assert(inserted?.createdAt instanceof Date, 'returning createdAt must be Date');
    assertEquals(inserted.createdAt.toISOString(), createdAt.toISOString());
    assert(inserted.publishedAt instanceof Date, 'returning publishedAt must be Date');
    assertEquals(inserted.publishedAt.toISOString(), publishedAt.toISOString());
    assertEquals(inserted.active, true);
    assertEquals(inserted.optFlag, false);
    assertEquals(inserted.meta, { tag: 'live' });
    assert(inserted.payload instanceof Uint8Array, 'returning payload must be Uint8Array/Buffer');
    assertEquals(Array.from(inserted.payload), [1, 2, 3, 4]);
    assertEquals(inserted.big, bigValue);
    assertEquals(inserted.amount, '12345.67');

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
    assertEquals(selected.meta, { tag: 'live' });
    assert(selected.payload instanceof Uint8Array, 'select payload must be Uint8Array/Buffer');
    assertEquals(Array.from(selected.payload), [1, 2, 3, 4]);
    assertEquals(selected.big, bigValue);
    assertEquals(selected.amount, '12345.67');
    assertEquals(selectedNull?.publishedAt, null);
    assertEquals(selectedNull?.optFlag, null);
    assertEquals(selectedNull?.meta, null);
    assertEquals(selectedNull?.payload, null);
    assertEquals(selectedNull?.big, null);
    assertEquals(selectedNull?.amount, null);
  });
});

Deno.test('live SQLite (#3340): concurrent multi-process applyLatest serializes via cross-process file lock without errors', async () => {
  const tmpDir = await Deno.makeTempDir({ prefix: 'ns-sqlite-3340-' });
  const root = fileURLToPath(new URL('../../../', import.meta.url));
  const pkgDir = fileURLToPath(new URL('../', import.meta.url));
  const workerPath = `${tmpDir}/worker.ts`;
  try {
    await Deno.writeTextFile(
      workerPath,
      [
        `import { defineDbSpace } from '${pkgDir}mod.ts';`,
        `import { createSqliteMigrationPort } from '${pkgDir}src/migrations/mod.ts';`,
        `import { migrationDigest } from '@netscript/database-drizzle/migrations';`,
        `const dbPath = Deno.args[0]!;`,
        `const ddl = 'CREATE TABLE orders__items (id INTEGER PRIMARY KEY AUTOINCREMENT, sku TEXT NOT NULL UNIQUE);';`,
        `const space = defineDbSpace('orders', { schema: {}, migrations: [{ id: '0001_init', sql: ddl, digest: await migrationDigest(ddl) }] });`,
        `await using port = createSqliteMigrationPort({ target: 'main', connection: dbPath, spaces: [space] });`,
        `const receipt = await port.applyLatest('main');`,
        `console.log(JSON.stringify(receipt.applied));`,
      ].join('\n'),
    );

    const rounds = 8;
    for (let round = 0; round < rounds; round++) {
      const dbPath = `${tmpDir}/race-${round}.sqlite`;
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
