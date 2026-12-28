import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert';
import { DbError } from '@netscript/database/contracts';
import { defineView } from '@netscript/database-drizzle';
import { migrationDigest } from '@netscript/database-drizzle/migrations';
import { sql } from 'drizzle-orm';
import { int, mssqlSchema, nvarchar } from 'drizzle-orm/mssql-core';
import { z } from 'zod';
import { defineDbSpace, unwrapDrizzle } from '../mod.ts';
import { createMssqlMigrationPort } from '../src/migrations/mod.ts';
import { createTestMssqlDatabase } from '../src/testing/mod.ts';

const ordersSchema = mssqlSchema('orders');
const jobsTable = ordersSchema.table('jobs', {
  id: int('id').identity().primaryKey(),
  sku: nvarchar('sku', { length: 64 }).notNull(),
  tags: nvarchar('tags', { length: 'max' }).notNull(),
  status: nvarchar('status', { length: 32 }).notNull(),
});

const pendingJobsView = ordersSchema.view('pending_jobs', {
  id: int('id').notNull(),
  sku: nvarchar('sku', { length: 64 }).notNull(),
}).as(sql`SELECT [id], [sku] FROM [orders].[jobs] WHERE [status] = N'pending'`);

const initSql = [
  'CREATE TABLE [orders].[jobs] (',
  '  [id] INT IDENTITY(1,1) PRIMARY KEY,',
  '  [sku] NVARCHAR(64) NOT NULL UNIQUE,',
  '  [tags] NVARCHAR(MAX) NOT NULL,',
  '  [status] NVARCHAR(32) NOT NULL',
  ');',
  'GO',
  "CREATE VIEW [orders].[pending_jobs] AS SELECT [id], [sku] FROM [orders].[jobs] WHERE [status] = N'pending';",
].join('\n');

async function makeOrdersSpace() {
  return defineDbSpace('orders', {
    schema: { jobsTable, pendingJobsView },
    views: [
      defineView(pendingJobsView, {
        dto: z.object({ id: z.number(), sku: z.string() }),
        sources: [{ space: 'orders', table: 'jobs' }],
        scope: 'public',
      }),
    ],
    migrations: [{ id: '0001_init', sql: initSql, digest: await migrationDigest(initSql) }],
  });
}

const REQUIRE_ALL = Deno.env.get('NETSCRIPT_MATRIX_REQUIRE_ALL') === '1';
const MSSQL_ADMIN_URL = Deno.env.get('NETSCRIPT_TEST_MSSQL_URL');

Deno.test({
  name:
    'live SQL Server 2022: sp_getapplock migrations, mssqlView, OPENJSON tags, UPDLOCK/READPAST, savepoints, d.transaction rollback, concurrent tx serialization, and gated RQBv2 refusal',
  ignore: !MSSQL_ADMIN_URL && !REQUIRE_ALL,
  async fn() {
    assert(MSSQL_ADMIN_URL, 'NETSCRIPT_TEST_MSSQL_URL is required');
    const adminConnection = MSSQL_ADMIN_URL;

    const space = await makeOrdersSpace();
    await using testDb = await createTestMssqlDatabase({ adminConnection, spaces: [space] });
    const { db, connection } = testDb;

    assertEquals((await db.checkHealth()).healthy, true);

    await using migPort = createMssqlMigrationPort({
      target: 'main',
      connection,
      spaces: [space],
    });
    assertEquals((await migPort.verifyNoDrift('main')).changedSpaces, []);

    // Gated RQBv2 (`db.query`) fails closed with DbError('db.capability.unsupported').
    await db.spaces.orders.execute((d) => {
      const err = assertThrows(() => Reflect.get(d, 'query'), DbError);
      assertEquals(err.code, 'db.capability.unsupported');
      return Promise.resolve();
    });

    // Insert rows + query mssqlView + OPENJSON tag filter.
    await db.spaces.orders.execute(async (d) => {
      await d.insert(jobsTable).values([
        { sku: 'ms-1', tags: JSON.stringify(['billing', 'urgent']), status: 'pending' },
        { sku: 'ms-2', tags: JSON.stringify(['shipping']), status: 'pending' },
        { sku: 'ms-3', tags: JSON.stringify(['archive']), status: 'done' },
      ]);
    });

    const viewRows = await db.spaces.orders.execute((d) => d.select().from(pendingJobsView));
    assertEquals(viewRows.map((r) => r.sku).sort(), ['ms-1', 'ms-2']);

    const urgent = await db.spaces.orders.execute((d) =>
      d
        .select({ sku: jobsTable.sku })
        .from(jobsTable)
        .where(sql`EXISTS (SELECT 1 FROM OPENJSON(${jobsTable.tags}) WHERE [value] = N'urgent')`)
    );
    assertEquals(urgent, [{ sku: 'ms-1' }]);

    // Unique constraint violation maps to db.constraint.unique.
    const dupErr = await assertRejects(
      () =>
        db.spaces.orders.execute((d) =>
          d.insert(jobsTable).values({ sku: 'ms-1', tags: '[]', status: 'pending' })
        ),
      DbError,
    );
    assertEquals(dupErr.code, 'db.constraint.unique');

    // WITH (UPDLOCK, READPAST) concurrent claim across two pinned transactions.
    let tx1Locked!: () => void;
    let releaseTx1!: () => void;
    const lockedPromise = new Promise<void>((r) => {
      tx1Locked = r;
    });
    const releasePromise = new Promise<void>((r) => {
      releaseTx1 = r;
    });

    const tx1 = db.transaction(async (tx) => {
      const d = unwrapDrizzle(db, space, tx);
      const res = await d.execute(
        sql`SELECT TOP (1) [sku] FROM [orders].[jobs] WITH (UPDLOCK, READPAST) WHERE [status] = N'pending' ORDER BY [id] ASC`,
      );
      const sku = (res.recordset[0] as { sku: string } | undefined)?.sku;
      tx1Locked();
      await releasePromise;
      return sku;
    });

    await lockedPromise;
    const tx2Claimed = await db.transaction(async (tx) => {
      const d = unwrapDrizzle(db, space, tx);
      const res = await d.execute(
        sql`SELECT TOP (1) [sku] FROM [orders].[jobs] WITH (UPDLOCK, READPAST) WHERE [status] = N'pending' ORDER BY [id] ASC`,
      );
      return (res.recordset[0] as { sku: string } | undefined)?.sku;
    });
    releaseTx1();
    const tx1Claimed = await tx1;
    assertEquals([tx1Claimed, tx2Claimed].sort(), ['ms-1', 'ms-2']);

    // Nested SAVE TRANSACTION savepoint rollback preserves outer write.
    await db.transaction(async (tx) => {
      const d = unwrapDrizzle(db, space, tx);
      await d.insert(jobsTable).values({ sku: 'ms-outer', tags: '[]', status: 'done' });
      await assertRejects(
        () =>
          db.transaction(async (innerTx) => {
            const inner = unwrapDrizzle(db, space, innerTx);
            await inner.insert(jobsTable).values({
              sku: 'ms-inner-rb',
              tags: '[]',
              status: 'done',
            });
            throw new Error('rollback inner savepoint');
          }),
        Error,
        'rollback inner savepoint',
      );
    });

    const allSkus = (await db.spaces.orders.execute((d) =>
      d.select({ sku: jobsTable.sku }).from(jobsTable)
    )).map((
      r,
    ) => r.sku);
    assert(allSkus.includes('ms-outer'));
    assert(!allSkus.includes('ms-inner-rb'));

    // execute(d => d.transaction(fn)) binds tx and rolls back on throw (B1).
    await assertRejects(
      () =>
        db.spaces.orders.execute((d) =>
          d.transaction(async (tx) => {
            await tx.insert(jobsTable).values({ sku: 'ms-dtx-rb', tags: '[]', status: 'done' });
            throw new Error('rollback mssql d.transaction');
          })
        ),
      Error,
      'rollback mssql d.transaction',
    );
    const afterDtx = (await db.spaces.orders.execute((d) =>
      d.select({ sku: jobsTable.sku }).from(jobsTable)
    )).map((
      r,
    ) =>
      r.sku
    );
    assert(!afterDtx.includes('ms-dtx-rb'));

    // Concurrent queries inside one transaction serialize cleanly without EREQINPROG (B5).
    const [r1, r2] = await db.transaction(async (tx) => {
      const d = unwrapDrizzle(db, space, tx);
      return await Promise.all([
        d.select({ sku: jobsTable.sku }).from(jobsTable),
        d.select({ sku: jobsTable.sku }).from(jobsTable),
      ]);
    });
    assertEquals(r1.length, r2.length);
  },
});
