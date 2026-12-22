import { assertEquals } from '@std/assert';
import { verifyEmission } from '@netscript/database-drizzle/control-plane';
import { createTestMssqlDatabase } from '@netscript/database-drizzle-mssql/testing';
import { createTestMysqlDatabase } from '@netscript/database-drizzle-mysql/testing';
import { createTestSqliteDatabase } from '@netscript/database-drizzle-sqlite/testing';
import { createTestTursoDatabase } from '@netscript/database-drizzle-turso/testing';
import type {
  TriggerEvent,
  TriggerEventId,
  TriggerId,
} from '@netscript/plugin-triggers-core/domain';
import type { TriggerDlqPort, TriggerEventStorePort } from '@netscript/plugin-triggers-core/ports';
import { nsTriggersSpaceEmission as pgEmission } from '../database/postgres/emission.ts';
import { nsTriggersMysqlSpaceEmission as mysqlEmission } from '../database/mysql/emission.ts';
import { nsTriggersMssqlSpaceEmission as mssqlEmission } from '../database/mssql/emission.ts';
import { nsTriggersSqliteSpaceEmission as sqliteEmission } from '../database/sqlite/emission.ts';
import {
  createDrizzleMysqlTriggerDlq,
  createDrizzleMysqlTriggerEventStore,
  createDrizzleMysqlTriggerIdempotency,
  type DrizzleMysqlTriggerIdempotency,
  nsTriggersSpace as mysqlSpace,
} from '../database/mysql/mod.ts';
import {
  createDrizzleMssqlTriggerDlq,
  createDrizzleMssqlTriggerEventStore,
  createDrizzleMssqlTriggerIdempotency,
  type DrizzleMssqlTriggerIdempotency,
  nsTriggersSpace as mssqlSpace,
} from '../database/mssql/mod.ts';
import {
  createDrizzleSqliteTriggerDlq,
  createDrizzleSqliteTriggerEventStore,
  createDrizzleSqliteTriggerIdempotency,
  type DrizzleSqliteTriggerIdempotency,
  nsTriggersSpace as sqliteSpace,
  nsTriggersTursoSpace as tursoSpace,
} from '../database/sqlite/mod.ts';
import { verifyTriggersPlugin } from '../verify-plugin.ts';

async function readGenerated(dir: string) {
  const base = new URL(`../database/${dir}/`, import.meta.url);
  return {
    'dto.ts': await Deno.readTextFile(new URL('dto.ts', base)),
    'migrations.generated.ts': await Deno.readTextFile(new URL('migrations.generated.ts', base)),
    'space.generated.ts': await Deno.readTextFile(new URL('space.generated.ts', base)),
  };
}

async function exerciseTriggersConformance(
  events: TriggerEventStorePort,
  idemp:
    | DrizzleMysqlTriggerIdempotency
    | DrizzleMssqlTriggerIdempotency
    | DrizzleSqliteTriggerIdempotency,
  dlq: TriggerDlqPort,
): Promise<void> {
  const nowIso = new Date().toISOString();
  const ev: TriggerEvent = {
    id: 'ev-1' as TriggerEventId,
    triggerId: 'order-webhook' as TriggerId,
    kind: 'webhook',
    status: 'pending',
    payload: {
      body: { orderId: 'ord-1' },
      headers: { 'content-type': 'application/json' },
      method: 'POST',
      path: '/webhooks/order',
    },
    attempt: 1,
    detectedAt: nowIso,
    updatedAt: nowIso,
    idempotencyKey: 'wh-1',
  };
  await events.save(ev);
  assertEquals((await events.load('ev-1' as TriggerEventId))?.status, 'pending');
  await events.updateStatus('ev-1' as TriggerEventId, 'completed', { ok: true });
  assertEquals((await events.load('ev-1' as TriggerEventId))?.status, 'completed');

  const first = await idemp.resolveKey({ event: ev });
  assertEquals(first.claimed, true);
  assertEquals(await idemp.renew?.(first.key), true);
  const dup = await idemp.resolveKey({ event: ev });
  assertEquals(dup.claimed, false);
  await idemp.markCompleted(first.key, 60_000, 'completed');
  const completed = await idemp.resolveKey({ event: ev });
  assertEquals(completed.claimed, false);
  assertEquals(completed.alreadyCompleted, true);
  assertEquals(completed.terminalStatus, 'completed');
  assertEquals(await idemp.renew?.(first.key), false);

  // Renewable lease + terminalStatus ('dlq'), case-sensitivity, and long (>255) key non-collision (B7, B14).
  const caseLower = await idemp.resolveKey({ event: { ...ev, idempotencyKey: 'case-key' } });
  const caseUpper = await idemp.resolveKey({ event: { ...ev, idempotencyKey: 'CASE-KEY' } });
  assertEquals(caseLower.claimed, true);
  assertEquals(caseUpper.claimed, true);
  await idemp.markCompleted(caseLower.key, 60_000, 'dlq');
  const dlqReplay = await idemp.resolveKey({ event: { ...ev, idempotencyKey: 'case-key' } });
  assertEquals(dlqReplay.claimed, false);
  assertEquals(dlqReplay.alreadyCompleted, true);
  assertEquals(dlqReplay.terminalStatus, 'dlq');
  await idemp.release(caseUpper.key);

  const longPrefix = 'k'.repeat(280);
  const longA = await idemp.resolveKey({ event: { ...ev, idempotencyKey: `${longPrefix}-A` } });
  const longB = await idemp.resolveKey({ event: { ...ev, idempotencyKey: `${longPrefix}-B` } });
  assertEquals(longA.claimed, true);
  assertEquals(longB.claimed, true);
  assertEquals(await idemp.renew?.(longA.key), true);
  await idemp.release(longA.key);
  await idemp.release(longB.key);

  await dlq.enqueue({
    id: 'ev-1' as TriggerEventId,
    triggerId: 'order-webhook' as TriggerId,
    event: ev,
    reason: 'downstream timeout',
    failedAt: nowIso,
    attempts: 3,
  });
  assertEquals((await dlq.list({ triggerId: 'order-webhook' as TriggerId })).length, 1);
  await dlq.replay('ev-1' as TriggerEventId);
  assertEquals((await dlq.list({ triggerId: 'order-webhook' as TriggerId })).length, 0);
}

Deno.test('plugin-triggers verifyEmission & manifest verification pass across all dialects', async () => {
  await verifyEmission(pgEmission, await readGenerated('postgres'));
  await verifyEmission(mysqlEmission, await readGenerated('mysql'));
  await verifyEmission(mssqlEmission, await readGenerated('mssql'));
  await verifyEmission(sqliteEmission, await readGenerated('sqlite'));
  assertEquals(sqliteSpace.dialect, 'sqlite');
  assertEquals(tursoSpace.dialect, 'turso');
  const verified = verifyTriggersPlugin();
  assertEquals(verified.ok, true, JSON.stringify(verified.findings));
});

Deno.test('plugin-triggers conformance passes live on SQLite (node:sqlite)', async () => {
  await using testDb = await createTestSqliteDatabase({ spaces: [sqliteSpace] });
  await exerciseTriggersConformance(
    createDrizzleSqliteTriggerEventStore(testDb.db.spaces.ns_triggers as never),
    createDrizzleSqliteTriggerIdempotency(testDb.db.spaces.ns_triggers as never),
    createDrizzleSqliteTriggerDlq(testDb.db.spaces.ns_triggers as never),
  );
});

Deno.test('plugin-triggers conformance passes live on Turso Local', async () => {
  await using testDb = await createTestTursoDatabase({ spaces: [tursoSpace] });
  await exerciseTriggersConformance(
    createDrizzleSqliteTriggerEventStore(testDb.db.spaces.ns_triggers as never),
    createDrizzleSqliteTriggerIdempotency(testDb.db.spaces.ns_triggers as never),
    createDrizzleSqliteTriggerDlq(testDb.db.spaces.ns_triggers as never),
  );
});

Deno.test({
  name: 'plugin-triggers conformance passes live on MySQL 8.4',
  ignore: !Deno.env.get('NETSCRIPT_TEST_MYSQL_URL') &&
    Deno.env.get('NETSCRIPT_MATRIX_REQUIRE_ALL') !== '1',
  async fn() {
    await using testDb = await createTestMysqlDatabase({
      adminConnection: Deno.env.get('NETSCRIPT_TEST_MYSQL_URL')!,
      spaces: [mysqlSpace],
    });
    await exerciseTriggersConformance(
      createDrizzleMysqlTriggerEventStore(testDb.db.spaces.ns_triggers as never),
      createDrizzleMysqlTriggerIdempotency(testDb.db.spaces.ns_triggers as never),
      createDrizzleMysqlTriggerDlq(testDb.db.spaces.ns_triggers as never),
    );
  },
});

Deno.test({
  name: 'plugin-triggers conformance passes live on SQL Server 2022',
  ignore: !Deno.env.get('NETSCRIPT_TEST_MSSQL_URL') &&
    Deno.env.get('NETSCRIPT_MATRIX_REQUIRE_ALL') !== '1',
  async fn() {
    await using testDb = await createTestMssqlDatabase({
      adminConnection: Deno.env.get('NETSCRIPT_TEST_MSSQL_URL')!,
      spaces: [mssqlSpace],
    });
    await exerciseTriggersConformance(
      createDrizzleMssqlTriggerEventStore(testDb.db.spaces.ns_triggers as never),
      createDrizzleMssqlTriggerIdempotency(testDb.db.spaces.ns_triggers as never),
      createDrizzleMssqlTriggerDlq(testDb.db.spaces.ns_triggers as never),
    );
  },
});
