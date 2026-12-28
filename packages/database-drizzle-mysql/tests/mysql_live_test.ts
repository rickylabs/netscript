import { assert, assertEquals, assertRejects } from '@std/assert';
import { DbError } from '@netscript/database/contracts';
import { defineView } from '@netscript/database-drizzle';
import { migrationDigest } from '@netscript/database-drizzle/migrations';
import { eq, sql } from 'drizzle-orm';
import { int, json, mysqlTable, mysqlView, varchar } from 'drizzle-orm/mysql-core';
import { z } from 'zod';
import { defineDbSpace, unwrapDrizzle } from '../mod.ts';
import { createMysqlMigrationPort, createMysqlMigrationStore } from '../src/migrations/mod.ts';
import { createTestMysqlDatabase } from '../src/testing/mod.ts';

const jobsTable = mysqlTable('orders__jobs', {
  id: int('id').autoincrement().primaryKey(),
  sku: varchar('sku', { length: 64 }).notNull().unique('orders__jobs_sku_uq'),
  tags: json('tags').$type<string[]>().notNull(),
  status: varchar('status', { length: 32 }).notNull(),
});

const pendingJobsView = mysqlView('orders__pending_jobs', {
  id: int('id').notNull(),
  sku: varchar('sku', { length: 64 }).notNull(),
}).as(sql`SELECT id, sku FROM orders__jobs WHERE status = 'pending'`);

const initSql = [
  'CREATE TABLE `orders__jobs` (',
  '  `id` INT AUTO_INCREMENT PRIMARY KEY,',
  '  `sku` VARCHAR(64) NOT NULL,',
  '  `tags` JSON NOT NULL,',
  '  `status` VARCHAR(32) NOT NULL,',
  '  UNIQUE KEY `orders__jobs_sku_uq` (`sku`),',
  "  KEY `orders__jobs_tags_mv_idx` ((CAST(`tags`->'$[*]' AS CHAR(64) ARRAY)))",
  ');',
  "CREATE VIEW `orders__pending_jobs` AS SELECT `id`, `sku` FROM `orders__jobs` WHERE `status` = 'pending';",
].join('\n');

async function makeOrdersSpace() {
  return defineDbSpace('orders', {
    schema: { jobsTable, pendingJobsView },
    views: [
      defineView(pendingJobsView, {
        dto: z.object({ id: z.number(), sku: z.string() }),
        sources: [{ space: 'orders', table: 'orders__jobs' }],
        scope: 'public',
      }),
    ],
    migrations: [{ id: '0001_init', sql: initSql, digest: await migrationDigest(initSql) }],
  });
}

const REQUIRE_ALL = Deno.env.get('NETSCRIPT_MATRIX_REQUIRE_ALL') === '1';
const MYSQL_ADMIN_URL = Deno.env.get('NETSCRIPT_TEST_MYSQL_URL');

Deno.test({
  name:
    'live MySQL 8: migrations, mysqlView, multi-valued JSON index, FOR UPDATE SKIP LOCKED, savepoints, nested execute(d.transaction) rollback, and mid-step DDL recovery',
  ignore: !MYSQL_ADMIN_URL && !REQUIRE_ALL,
  async fn() {
    assert(MYSQL_ADMIN_URL, 'NETSCRIPT_TEST_MYSQL_URL is required');
    const adminConnection = MYSQL_ADMIN_URL;

    const space = await makeOrdersSpace();
    await using testDb = await createTestMysqlDatabase({ adminConnection, spaces: [space] });
    const { db, connection } = testDb;

    assertEquals((await db.checkHealth()).healthy, true);

    // Verify no drift after migrations.
    await using migPort = createMysqlMigrationPort({
      target: 'main',
      connection,
      spaces: [space],
    });
    assertEquals((await migPort.verifyNoDrift('main')).changedSpaces, []);

    // Insert rows with JSON tags, query mysqlView and multi-valued JSON MEMBER OF.
    await db.spaces.orders.execute(async (d) => {
      await d.insert(jobsTable).values([
        { sku: 'job-1', tags: ['billing', 'urgent'], status: 'pending' },
        { sku: 'job-2', tags: ['shipping'], status: 'pending' },
        { sku: 'job-3', tags: ['archive'], status: 'done' },
      ]);
    });

    const viewRows = await db.spaces.orders.execute((d) => d.select().from(pendingJobsView));
    assertEquals(viewRows.map((r) => r.sku).sort(), ['job-1', 'job-2']);

    const urgent = await db.spaces.orders.execute((d) =>
      d
        .select({ sku: jobsTable.sku })
        .from(jobsTable)
        .where(sql`'urgent' MEMBER OF (${jobsTable.tags}->'$[*]')`)
    );
    assertEquals(urgent, [{ sku: 'job-1' }]);

    // Unique constraint violation maps to db.constraint.unique.
    const dupErr = await assertRejects(
      () =>
        db.spaces.orders.execute((d) =>
          d.insert(jobsTable).values({ sku: 'job-1', tags: [], status: 'pending' })
        ),
      DbError,
    );
    assertEquals(dupErr.code, 'db.constraint.unique');

    // FOR UPDATE SKIP LOCKED concurrent claim across two transactions.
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
      const [claimed] = await d
        .select({ sku: jobsTable.sku })
        .from(jobsTable)
        .where(eq(jobsTable.status, 'pending'))
        .orderBy(jobsTable.id)
        .limit(1)
        .for('update', { skipLocked: true });
      tx1Locked();
      await releasePromise;
      return claimed?.sku;
    });

    await lockedPromise;
    const tx2Claimed = await db.transaction(async (tx) => {
      const d = unwrapDrizzle(db, space, tx);
      const [claimed] = await d
        .select({ sku: jobsTable.sku })
        .from(jobsTable)
        .where(eq(jobsTable.status, 'pending'))
        .orderBy(jobsTable.id)
        .limit(1)
        .for('update', { skipLocked: true });
      return claimed?.sku;
    });
    releaseTx1();
    const tx1Claimed = await tx1;
    assertEquals([tx1Claimed, tx2Claimed].sort(), ['job-1', 'job-2']);

    // Nested savepoint rolls back inner write while outer transaction commits.
    await db.transaction(async (tx) => {
      const d = unwrapDrizzle(db, space, tx);
      await d.insert(jobsTable).values({ sku: 'outer-ok', tags: [], status: 'done' });
      await assertRejects(
        () =>
          db.transaction(async (innerTx) => {
            const inner = unwrapDrizzle(db, space, innerTx);
            await inner.insert(jobsTable).values({ sku: 'inner-rb', tags: [], status: 'done' });
            throw new Error('rollback inner');
          }),
        Error,
        'rollback inner',
      );
    });
    const allSkus = (await db.spaces.orders.execute((d) =>
      d.select({ sku: jobsTable.sku }).from(jobsTable)
    )).map((
      r,
    ) => r.sku);
    assert(allSkus.includes('outer-ok'));
    assert(!allSkus.includes('inner-rb'));

    // execute(d => d.transaction(fn)) rolls back writes on throw (B1/B2).
    await assertRejects(
      () =>
        db.spaces.orders.execute((d) =>
          d.transaction(async (tx) => {
            await tx.insert(jobsTable).values({ sku: 'dtx-rb', tags: [], status: 'done' });
            throw new Error('rollback d.transaction');
          })
        ),
      Error,
      'rollback d.transaction',
    );
    const afterDtx = (await db.spaces.orders.execute((d) =>
      d.select({ sku: jobsTable.sku }).from(jobsTable)
    )).map((
      r,
    ) =>
      r.sku
    );
    assert(!afterDtx.includes('dtx-rb'));

    // Non-transactional mid-step DDL failure recovery protocol:
    // Statement 1 succeeds (implicit commit in MySQL); statement 2 fails.
    const brokenSql = [
      'CREATE TABLE `broken__partial` (`id` INT PRIMARY KEY);',
      'ALTER TABLE `broken__does_not_exist` ADD COLUMN `x` INT;',
    ].join('\n');
    const brokenSpace = defineDbSpace('broken', {
      schema: {},
      migrations: [{
        id: '0001_partial',
        sql: brokenSql,
        digest: await migrationDigest(brokenSql),
      }],
    });
    await using brokenPort = createMysqlMigrationPort({
      target: 'main',
      connection,
      spaces: [brokenSpace],
    });
    const brokenPlan = await brokenPort.plan('main');
    const midErr = await assertRejects(
      () => brokenPort.apply(brokenPlan, { expectedDigest: brokenPlan.digest }),
      DbError,
    );
    assertEquals(midErr.code, 'db.tx.unknown_commit_outcome');

    // Inspecting the broken space reports matchesSchema=false and subsequent plan() fails closed.
    await using brokenStore = createMysqlMigrationStore({ target: 'main', connection });
    const inspected = await brokenStore.inspect('broken__');
    assertEquals(inspected.matchesSchema, false);
    const staleErr = await assertRejects(() => brokenPort.plan('main'), DbError);
    assertEquals(staleErr.code, 'db.migration.stale_plan');
  },
});
