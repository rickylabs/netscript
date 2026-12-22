import { assertEquals, assertRejects } from '@std/assert';
import { verifyEmission } from '@netscript/database-drizzle/control-plane';
import { createTestMssqlDatabase } from '@netscript/database-drizzle-mssql/testing';
import { createTestMysqlDatabase } from '@netscript/database-drizzle-mysql/testing';
import { createTestSqliteDatabase } from '@netscript/database-drizzle-sqlite/testing';
import { createTestTursoDatabase } from '@netscript/database-drizzle-turso/testing';
import type {
  SagaCorrelationKey,
  SagaId,
  SagaInstanceId,
  SagaMessageId,
  SagaStateEnvelope,
  SagaTransitionRecord,
} from '@netscript/plugin-sagas-core/domain';
import { nsSagasSpaceEmission as pgEmission } from '../database/postgres/emission.ts';
import { nsSagasMysqlSpaceEmission as mysqlEmission } from '../database/mysql/emission.ts';
import { nsSagasMssqlSpaceEmission as mssqlEmission } from '../database/mssql/emission.ts';
import { nsSagasSqliteSpaceEmission as sqliteEmission } from '../database/sqlite/emission.ts';
import {
  createDrizzleMysqlSagaProjection,
  createDrizzleMysqlSagaTransitionStore,
  nsSagasSpace as mysqlSpace,
} from '../database/mysql/mod.ts';
import {
  createDrizzleMssqlSagaProjection,
  createDrizzleMssqlSagaTransitionStore,
  nsSagasSpace as mssqlSpace,
} from '../database/mssql/mod.ts';
import {
  createDrizzleSqliteSagaProjection,
  createDrizzleSqliteSagaTransitionStore,
  nsSagasSpace as sqliteSpace,
  nsSagasTursoSpace as tursoSpace,
} from '../database/sqlite/mod.ts';
import { createDrizzleSagaServiceDatabaseClient } from '../services/src/drizzle-database-client.ts';
import {
  createMultiDialectDrizzleSagaProjection,
  createMultiDialectDrizzleSagaTransitionStore,
  type DrizzleSagasDatabaseHandleLike,
} from '../src/runtime/drizzle-dialect-dispatch.ts';
import { verifySagasPlugin } from '../verify-plugin.ts';

async function readGenerated(dir: string) {
  const base = new URL(`../database/${dir}/`, import.meta.url);
  return {
    'dto.ts': await Deno.readTextFile(new URL('dto.ts', base)),
    'migrations.generated.ts': await Deno.readTextFile(new URL('migrations.generated.ts', base)),
    'space.generated.ts': await Deno.readTextFile(new URL('space.generated.ts', base)),
  };
}

function sampleCommit(instanceId: string, version: number, keyHash: string) {
  const now = new Date();
  const envelope: SagaStateEnvelope<{ step: number }> = {
    metadata: {
      instanceId: instanceId as SagaInstanceId,
      version,
      status: version === 1 ? 'running' : 'completed',
      durability: 't3',
      createdAt: now,
      updatedAt: now,
    },
    state: { step: version },
  };
  const record: SagaTransitionRecord<{ step: number }> = {
    version,
    transition: {
      from: { step: version - 1 },
      to: { step: version },
      status: envelope.metadata.status,
      occurredAt: now,
      message: {
        id: `msg-${version}` as SagaMessageId,
        type: version === 1 ? 'order.created' : 'order.paid',
        payload: { ok: true },
        occurredAt: now,
      },
    },
  };
  return {
    envelope,
    correlation: {
      sagaId: 'orders' as SagaId,
      correlationKey: `corr-${instanceId}` as SagaCorrelationKey,
      instanceId: instanceId as SagaInstanceId,
    },
    record,
    commands: version === 1
      ? [{
        id: `cmd-${instanceId}-1`,
        executionId: `exec-${instanceId}`,
        commandName: 'charge.payment',
        commandVersion: 1,
        destination: 'payments',
        topic: 'payments.commands',
        payloadJson: JSON.stringify({ amount: 42 }),
        dedupeKey: `dedupe-${instanceId}-1`,
        correlationId: `corr-${instanceId}`,
        availableAt: now,
      }]
      : [],
    expectedVersion: version - 1,
    appliedKeyHash: keyHash,
  };
}

async function exerciseSagasConformance(
  db: DrizzleSagasDatabaseHandleLike,
  createStore: () => ReturnType<typeof createMultiDialectDrizzleSagaTransitionStore>,
  createProjection: () => ReturnType<typeof createMultiDialectDrizzleSagaProjection>,
): Promise<void> {
  const store = await createStore();
  const projection = await createProjection();
  const client = createDrizzleSagaServiceDatabaseClient(db.spaces.ns_sagas);

  const id = `orders:${crypto.randomUUID().slice(0, 8)}`;
  const h1 = '1'.repeat(64);
  const h2 = '2'.repeat(64);
  const hBad = 'a'.repeat(64);
  const c1 = sampleCommit(id, 1, h1);
  assertEquals(await store.commitTransition(c1), { committed: true });
  // Idempotent replay on same appliedKeyHash returns committed: false
  assertEquals(await store.commitTransition(c1), { committed: false });
  assertEquals(await store.hasAppliedTransition?.(id as SagaInstanceId, h1), true);

  // Optimistic version mismatch fails cleanly
  await assertRejects(
    () => store.commitTransition(sampleCommit(id, 100, hBad)),
    Error,
    'Atomic saga version mismatch',
  );

  // Valid version 2 advances cleanly
  const c2 = sampleCommit(id, 2, h2);
  assertEquals(await store.commitTransition(c2), { committed: true });
  const loaded = await store.load<{ step: number }>(id as SagaInstanceId);
  assertEquals(loaded?.metadata.version, 2);
  assertEquals(loaded?.state.step, 2);
  assertEquals(
    await store.findByCorrelation('orders' as SagaId, `corr-${id}` as SagaCorrelationKey),
    id,
  );

  // Projection upsert + multi-dialect service query client
  await projection.upsert({
    sagaId: 'orders' as SagaId,
    instanceId: id as SagaInstanceId,
    correlationKey: `corr-${id}` as SagaCorrelationKey,
    envelope: c2.envelope,
    transition: c2.record,
  });
  const found = await client.sagaInstance.findFirst({
    where: { sagaName: 'orders', correlationId: `corr-${id}` },
  });
  assertEquals(found?.id, id);
  assertEquals(found?.status, 'completed');
  assertEquals(await client.sagaInstance.count({ where: { sagaName: 'orders' } }), 1);
  assertEquals(
    await client.sagaExecutionHistory.count({
      where: { sagaName: 'orders', correlationId: `corr-${id}` },
    }),
    1,
  );
}

Deno.test('plugin-sagas verifyEmission & manifest verification pass across all dialects', async () => {
  await verifyEmission(pgEmission, await readGenerated('postgres'));
  await verifyEmission(mysqlEmission, await readGenerated('mysql'));
  await verifyEmission(mssqlEmission, await readGenerated('mssql'));
  await verifyEmission(sqliteEmission, await readGenerated('sqlite'));
  assertEquals(sqliteSpace.dialect, 'sqlite');
  assertEquals(tursoSpace.dialect, 'turso');
  const verified = verifySagasPlugin();
  assertEquals(verified.ok, true, JSON.stringify(verified.findings));
});

Deno.test('plugin-sagas conformance passes live on SQLite (node:sqlite)', async () => {
  await using testDb = await createTestSqliteDatabase({ spaces: [sqliteSpace] });
  const handle = testDb.db as unknown as DrizzleSagasDatabaseHandleLike;
  await exerciseSagasConformance(
    handle,
    () => Promise.resolve(createDrizzleSqliteSagaTransitionStore(testDb.db as never)),
    () => Promise.resolve(createDrizzleSqliteSagaProjection(testDb.db.spaces.ns_sagas as never)),
  );
});

Deno.test('plugin-sagas conformance passes live on Turso Local via multi-dialect dispatch', async () => {
  await using testDb = await createTestTursoDatabase({ spaces: [tursoSpace] });
  const handle = testDb.db as unknown as DrizzleSagasDatabaseHandleLike;
  await exerciseSagasConformance(
    handle,
    () => createMultiDialectDrizzleSagaTransitionStore(handle),
    () => createMultiDialectDrizzleSagaProjection(handle.spaces.ns_sagas),
  );
});

Deno.test({
  name: 'plugin-sagas conformance passes live on MySQL 8.4',
  ignore: !Deno.env.get('NETSCRIPT_TEST_MYSQL_URL') &&
    Deno.env.get('NETSCRIPT_MATRIX_REQUIRE_ALL') !== '1',
  async fn() {
    await using testDb = await createTestMysqlDatabase({
      adminConnection: Deno.env.get('NETSCRIPT_TEST_MYSQL_URL')!,
      spaces: [mysqlSpace],
    });
    const handle = testDb.db as unknown as DrizzleSagasDatabaseHandleLike;
    await exerciseSagasConformance(
      handle,
      () => Promise.resolve(createDrizzleMysqlSagaTransitionStore(testDb.db as never)),
      () => Promise.resolve(createDrizzleMysqlSagaProjection(testDb.db.spaces.ns_sagas as never)),
    );
  },
});

Deno.test({
  name: 'plugin-sagas conformance passes live on SQL Server 2022',
  ignore: !Deno.env.get('NETSCRIPT_TEST_MSSQL_URL') &&
    Deno.env.get('NETSCRIPT_MATRIX_REQUIRE_ALL') !== '1',
  async fn() {
    await using testDb = await createTestMssqlDatabase({
      adminConnection: Deno.env.get('NETSCRIPT_TEST_MSSQL_URL')!,
      spaces: [mssqlSpace],
    });
    const handle = testDb.db as unknown as DrizzleSagasDatabaseHandleLike;
    await exerciseSagasConformance(
      handle,
      () => Promise.resolve(createDrizzleMssqlSagaTransitionStore(testDb.db as never)),
      () => Promise.resolve(createDrizzleMssqlSagaProjection(testDb.db.spaces.ns_sagas as never)),
    );
  },
});
