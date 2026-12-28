import { assert, assertEquals } from '@std/assert';
import { call } from '@orpc/server';
import { getKv, resetKv } from '@netscript/kv';
import { createTestSqliteDatabase } from '@netscript/database-drizzle-sqlite/testing';
import { SAGA_INSTANCE_STATUSES } from '@netscript/plugin-sagas-core/domain';
import type { SagaInstanceId, SagaInstanceStatus } from '@netscript/plugin-sagas-core/domain';
import {
  createDrizzleSqliteSagaProjection,
  nsSagasSpace as sqliteSpace,
} from '../../database/sqlite/mod.ts';
import {
  KvSagaInstanceProjection,
  type SagaInstanceProjection,
} from '../../src/runtime/saga-instance-projection.ts';
import { createDrizzleSagaServiceDatabaseClient } from './drizzle-database-client.ts';
import { sagasV1 } from './routers/v1-handlers.ts';
import { mapDbRecordToSagaInstance } from './routers/v1-helpers.ts';
import type {
  SagaInstanceDbRecord,
  SagaInstanceWhereInput,
  SagaServiceDatabaseClient,
} from './routers/v1-types.ts';

const now = new Date('2030-01-01T00:00:00Z');
const businessState = { status: 'payment_pending', metadata: { status: 'business' } };

function projection(status: SagaInstanceStatus): SagaInstanceProjection {
  const instanceId = `opaque-${status}` as SagaInstanceId;
  return {
    sagaId: 'status-parity',
    instanceId,
    correlationKey: status,
    envelope: {
      state: businessState,
      metadata: {
        instanceId,
        status,
        version: 2,
        durability: 't1',
        createdAt: now,
        updatedAt: now,
      },
    },
    transition: {
      version: 2,
      transition: {
        from: {},
        to: businessState,
        status,
        message: { type: 'LifecycleChanged', payload: {} },
        occurredAt: now,
      },
    },
  };
}

/** In-memory query client verifying only canonical scalar list filters are emitted. */
function inMemoryQueryClient(rows: Map<string, SagaInstanceDbRecord>): SagaServiceDatabaseClient {
  function matching(where: SagaInstanceWhereInput = {}): SagaInstanceDbRecord[] {
    assertEquals(Object.keys(where).filter((key) => !['sagaName', 'status'].includes(key)), []);
    return [...rows.values()].filter((row) =>
      (!where.sagaName || row.sagaName === where.sagaName) &&
      (!where.status || row.status === where.status)
    );
  }
  return {
    sagaInstance: {
      findFirst: ({ where }) =>
        Promise.resolve(
          [...rows.values()].find((row) =>
            row.sagaName === where.sagaName && row.correlationId === where.correlationId
          ) ?? null,
        ),
      findMany: ({ where, take, skip }) =>
        Promise.resolve(matching(where).slice(skip ?? 0, (skip ?? 0) + (take ?? rows.size))),
      count: ({ where }) => Promise.resolve(matching(where).length),
    },
    sagaExecutionHistory: {
      findMany: () => Promise.resolve([]),
      count: () => Promise.resolve(0),
    },
  };
}

Deno.test('KV and Drizzle lists agree for every canonical lifecycle on create and update', async () => {
  await resetKv();
  await using testDb = await createTestSqliteDatabase({ spaces: [sqliteSpace] });
  try {
    const kv = await getKv({ provider: 'deno-kv', path: ':memory:', skipServiceDiscovery: true });
    const db = createDrizzleSagaServiceDatabaseClient(testDb.db.spaces.ns_sagas);
    const drizzleProjection = createDrizzleSqliteSagaProjection(testDb.db.spaces.ns_sagas);
    const kvProjection = new KvSagaInstanceProjection(kv, () => 7, () => now);
    for (const status of SAGA_INSTANCE_STATUSES) {
      const value = projection(status);
      await drizzleProjection.upsert(value);
      const inserted = await db.sagaInstance.findFirst({
        where: { sagaName: value.sagaId, correlationId: value.correlationKey },
      });
      assertEquals(inserted?.status, status);
      // Update to a different lifecycle on this same row so omitted update.status goes red.
      await drizzleProjection.upsert({
        ...value,
        envelope: {
          ...value.envelope,
          metadata: { ...value.envelope.metadata, status: 'pending' },
        },
      });
      const toggled = await db.sagaInstance.findFirst({
        where: { sagaName: value.sagaId, correlationId: value.correlationKey },
      });
      assertEquals(toggled?.status, 'pending');
      await drizzleProjection.upsert(value);
      await kvProjection.upsert(value);
    }
    const contexts = [{ db, useKvProjection: true }, { db, useKvProjection: false }];
    for (const status of [undefined, ...SAGA_INSTANCE_STATUSES]) {
      const input = { sagaName: 'status-parity', status, limit: 100, offset: 0 };
      const [kvList, dbList] = await Promise.all(
        contexts.map((context) => call(sagasV1.listInstances, input, { context })),
      );
      const statuses = (instances: typeof kvList.instances) =>
        Object.fromEntries(instances.map((instance) => [instance.instanceId, instance.status]));
      assertEquals(statuses(dbList.instances), statuses(kvList.instances));
      assertEquals(dbList.total, status ? 1 : SAGA_INSTANCE_STATUSES.length);
      assertEquals(dbList.total, kvList.total);
      for (const instance of dbList.instances) assertEquals(instance.state, businessState);
      if (status) {
        assertEquals(dbList.instances[0]?.status, status);
        const page = await call(sagasV1.listInstances, { ...input, limit: 1, offset: 1 }, {
          context: contexts[1],
        });
        assertEquals(page.total, 1);
        assertEquals(page.instances, []);
      }
    }
  } finally {
    await resetKv();
  }
});

Deno.test('pre-fix flat rows remain readable and migrated rows use canonical list filters', async () => {
  for (const status of SAGA_INSTANCE_STATUSES) {
    const row: SagaInstanceDbRecord = {
      id: `legacy-${status}`,
      sagaName: 'legacy',
      correlationId: status,
      state: { status, untouched: { customer: 'one' } },
      isCompleted: status === 'completed',
      version: 9,
      createdAt: now,
      updatedAt: now,
    };
    assertEquals(mapDbRecordToSagaInstance(row).status, status);
    const migrated = { ...row, status };
    const db = inMemoryQueryClient(new Map([[row.id, migrated]]));
    const list = await call(sagasV1.listInstances, {
      sagaName: row.sagaName,
      status,
      limit: 10,
      offset: 0,
    }, { context: { db, useKvProjection: false } });
    assertEquals(list.total, 1);
    assertEquals(list.instances[0]?.status, status);
    assertEquals(list.instances[0]?.state, row.state);
  }
  // The migrated scalar is authoritative; compatibility flags and JSON are not new writes.
  await using testDb = await createTestSqliteDatabase({ spaces: [sqliteSpace] });
  const value = projection('failed');
  await createDrizzleSqliteSagaProjection(testDb.db.spaces.ns_sagas).upsert(value);
  const client = createDrizzleSagaServiceDatabaseClient(testDb.db.spaces.ns_sagas);
  const persisted = await client.sagaInstance.findFirst({
    where: { sagaName: value.sagaId, correlationId: value.correlationKey },
  });
  assert(persisted);
  const stale: SagaInstanceDbRecord = {
    ...persisted,
    isCompleted: true,
    state: { ...persisted.state, status: 'running' },
  };
  assertEquals(mapDbRecordToSagaInstance(stale).status, 'failed');
  assertEquals(mapDbRecordToSagaInstance(stale).state, businessState);
});
