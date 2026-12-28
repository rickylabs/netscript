import { assertEquals } from '@std/assert';
import { delay } from '@std/async';
import { verifyEmission } from '@netscript/database-drizzle/control-plane';
import { createTestMssqlDatabase } from '@netscript/database-drizzle-mssql/testing';
import { createTestMysqlDatabase } from '@netscript/database-drizzle-mysql/testing';
import { createTestSqliteDatabase } from '@netscript/database-drizzle-sqlite/testing';
import { createTestTursoDatabase } from '@netscript/database-drizzle-turso/testing';
import type { WorkerIdempotencyPort } from '@netscript/plugin-workers-core/runtime';
import { nsWorkersSpaceEmission as pgEmission } from '../database/postgres/emission.ts';
import { nsWorkersMysqlSpaceEmission as mysqlEmission } from '../database/mysql/emission.ts';
import { nsWorkersMssqlSpaceEmission as mssqlEmission } from '../database/mssql/emission.ts';
import { nsWorkersSqliteSpaceEmission as sqliteEmission } from '../database/sqlite/emission.ts';
import {
  createDrizzleMysqlJobStorage,
  createDrizzleMysqlWorkerIdempotency,
  type DrizzleMysqlJobStorage,
  nsWorkersSpace as mysqlSpace,
} from '../database/mysql/mod.ts';
import {
  createDrizzleMssqlJobStorage,
  createDrizzleMssqlWorkerIdempotency,
  type DrizzleMssqlJobStorage,
  nsWorkersSpace as mssqlSpace,
} from '../database/mssql/mod.ts';
import {
  createDrizzleSqliteJobStorage,
  createDrizzleSqliteWorkerIdempotency,
  type DrizzleSqliteJobStorage,
  nsWorkersSpace as sqliteSpace,
  nsWorkersTursoSpace as tursoSpace,
} from '../database/sqlite/mod.ts';
import { verifyWorkersPlugin } from '../verify-plugin.ts';

async function readGenerated(dir: string) {
  const base = new URL(`../database/${dir}/`, import.meta.url);
  return {
    'dto.ts': await Deno.readTextFile(new URL('dto.ts', base)),
    'migrations.generated.ts': await Deno.readTextFile(new URL('migrations.generated.ts', base)),
    'space.generated.ts': await Deno.readTextFile(new URL('space.generated.ts', base)),
  };
}

async function exerciseWorkersConformance(
  storage: DrizzleMysqlJobStorage | DrizzleMssqlJobStorage | DrizzleSqliteJobStorage,
  idemp: WorkerIdempotencyPort,
): Promise<void> {
  await storage.saveJob({
    id: 'send-digest',
    name: 'Send Digest',
    topic: 'mail',
    source: 'database',
    executionType: 'deno',
    timezone: 'UTC',
    timeout: 60_000,
    maxRetries: 3,
    retryDelay: 1000,
    priority: 50,
    maxConcurrency: 1,
    persist: true,
    enabled: true,
    tags: ['billing', 'nightly'],
  });

  const found = await storage.findJob('send-digest');
  assertEquals(found?.tags, ['billing', 'nightly']);
  const byTag = await storage.findJobsByTag('nightly');
  assertEquals(byTag.map((j) => j.id), ['send-digest']);
  assertEquals((await storage.findJobsByTag('missing')).length, 0);

  // Atomic idempotency claim -> duplicate refused -> markApplied -> clearPendingCompletion -> settled receipt
  const first = await idemp.claim({
    concept: 'job',
    targetId: 'send-digest',
    idempotencyKey: 'k-1',
    messageId: 'm-1',
    deliveryCount: 1,
  });
  assertEquals(first.claimed, true);

  const dup = await idemp.claim({
    concept: 'job',
    targetId: 'send-digest',
    idempotencyKey: 'k-1',
    messageId: 'm-1',
    deliveryCount: 1,
  });
  assertEquals(dup.claimed, false);

  await idemp.markApplied(first.key, 60_000, first.token, { executionId: 'exec-1' });
  await idemp.clearPendingCompletion?.(first.key, 'exec-1', {
    recordSettledReceipt: true,
    settledMessageId: 'm-1',
  });
  const settled = await idemp.inspect?.({
    concept: 'job',
    targetId: 'send-digest',
    idempotencyKey: 'k-1',
    messageId: 'm-1',
  });
  assertEquals(settled?.alreadyApplied, true);
  assertEquals(settled?.receiptSettled, true);

  // Case sensitivity + long (>255) key non-collision + settled receipt for long key (B7).
  const caseA = await idemp.claim({
    concept: 'job',
    targetId: 'send-digest',
    idempotencyKey: 'CaseKey',
    messageId: 'm-case-a',
  });
  const caseB = await idemp.claim({
    concept: 'job',
    targetId: 'send-digest',
    idempotencyKey: 'casekey',
    messageId: 'm-case-b',
  });
  assertEquals(caseA.claimed, true);
  assertEquals(caseB.claimed, true);
  await idemp.release(caseA.key, caseA.token);
  await idemp.release(caseB.key, caseB.token);

  const longPrefix = 'w'.repeat(280);
  const longA = await idemp.claim({
    concept: 'job',
    targetId: 'send-digest',
    idempotencyKey: `${longPrefix}-A`,
    messageId: 'm-long-a',
  });
  const longB = await idemp.claim({
    concept: 'job',
    targetId: 'send-digest',
    idempotencyKey: `${longPrefix}-B`,
    messageId: 'm-long-b',
  });
  assertEquals(longA.claimed, true);
  assertEquals(longB.claimed, true);
  await idemp.markApplied(longA.key, 60_000, longA.token, { executionId: 'exec-long-a' });
  await idemp.clearPendingCompletion?.(longA.key, 'exec-long-a', {
    recordSettledReceipt: true,
    settledMessageId: 'm-long-a',
  });
  const longSettled = await idemp.inspect?.({
    concept: 'job',
    targetId: 'send-digest',
    idempotencyKey: `${longPrefix}-A`,
    messageId: 'm-long-a',
  });
  assertEquals(longSettled?.receiptSettled, true);
  await idemp.release(longB.key, longB.token);

  // The outcome of an accepted run outlives the usual lifetime of a marker.
  const now = Date.now();
  for (const [key, keepUntil] of [['short', undefined], ['kept', new Date(now + 3_600_000)]]) {
    const trigger = { concept: 'job', targetId: 'send-digest', idempotencyKey: `${key}` } as const;
    const claim = await idemp.claim({ ...trigger, messageId: 'm-1' });
    await idemp.markApplied(claim.key, 1, claim.token, {
      executionId: `run-${key}`,
      keepUntil: keepUntil instanceof Date ? keepUntil.toISOString() : undefined,
    });
    await idemp.clearPendingCompletion?.(claim.key, `run-${key}`);
    await delay(20);
    const later = await idemp.claim({ ...trigger, messageId: 'm-2' });
    assertEquals(later.claimed, keepUntil === undefined, `${key} marker`);
    assertEquals(later.alreadyApplied, keepUntil !== undefined, `${key} marker`);
  }
}

Deno.test('plugin-workers verifyEmission & manifest verification pass across all dialects', async () => {
  await verifyEmission(pgEmission, await readGenerated('postgres'));
  await verifyEmission(mysqlEmission, await readGenerated('mysql'));
  await verifyEmission(mssqlEmission, await readGenerated('mssql'));
  await verifyEmission(sqliteEmission, await readGenerated('sqlite'));
  assertEquals(sqliteSpace.dialect, 'sqlite');
  assertEquals(tursoSpace.dialect, 'turso');
  const verified = verifyWorkersPlugin();
  assertEquals(verified.ok, true, JSON.stringify(verified.findings));
});

Deno.test('plugin-workers conformance passes live on SQLite (node:sqlite)', async () => {
  await using testDb = await createTestSqliteDatabase({ spaces: [sqliteSpace] });
  await exerciseWorkersConformance(
    createDrizzleSqliteJobStorage(testDb.db.spaces.ns_workers as never),
    createDrizzleSqliteWorkerIdempotency(testDb.db.spaces.ns_workers as never),
  );
});

Deno.test('plugin-workers conformance passes live on Turso Local', async () => {
  await using testDb = await createTestTursoDatabase({ spaces: [tursoSpace] });
  await exerciseWorkersConformance(
    createDrizzleSqliteJobStorage(testDb.db.spaces.ns_workers as never),
    createDrizzleSqliteWorkerIdempotency(testDb.db.spaces.ns_workers as never),
  );
});

Deno.test({
  name: 'plugin-workers conformance passes live on MySQL 8.4 (multi-valued tags + atomic lease)',
  ignore: !Deno.env.get('NETSCRIPT_TEST_MYSQL_URL') &&
    Deno.env.get('NETSCRIPT_MATRIX_REQUIRE_ALL') !== '1',
  async fn() {
    await using testDb = await createTestMysqlDatabase({
      adminConnection: Deno.env.get('NETSCRIPT_TEST_MYSQL_URL')!,
      spaces: [mysqlSpace],
    });
    await exerciseWorkersConformance(
      createDrizzleMysqlJobStorage(testDb.db.spaces.ns_workers as never),
      createDrizzleMysqlWorkerIdempotency(testDb.db.spaces.ns_workers as never),
    );
  },
});

Deno.test({
  name: 'plugin-workers conformance passes live on SQL Server 2022 (OPENJSON tags + MERGE lease)',
  ignore: !Deno.env.get('NETSCRIPT_TEST_MSSQL_URL') &&
    Deno.env.get('NETSCRIPT_MATRIX_REQUIRE_ALL') !== '1',
  async fn() {
    await using testDb = await createTestMssqlDatabase({
      adminConnection: Deno.env.get('NETSCRIPT_TEST_MSSQL_URL')!,
      spaces: [mssqlSpace],
    });
    await exerciseWorkersConformance(
      createDrizzleMssqlJobStorage(testDb.db.spaces.ns_workers as never),
      createDrizzleMssqlWorkerIdempotency(testDb.db.spaces.ns_workers as never),
    );
  },
});
