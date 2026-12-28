import { assert, assertEquals } from '@std/assert';
import { createTestSqliteDatabase } from '@netscript/database-drizzle-sqlite/testing';
import { MemoryStreamProducer } from '@netscript/plugin-streams-core/testing';
import {
  createDrizzleSqliteSagaProjection,
  nsSagasSpace as sqliteSpace,
} from '../database/sqlite/mod.ts';
import { createDrizzleSagaServiceDatabaseClient } from '../services/src/drizzle-database-client.ts';
import type { SagaInstanceProjection } from '../src/runtime/saga-instance-projection.ts';
import { mapSagaRecordToEntity, startSagasStreamMirror } from './producer.ts';

Deno.test('stream reconciliation of versioned Drizzle rows preserves business state and runtime status', async () => {
  await using testDb = await createTestSqliteDatabase({ spaces: [sqliteSpace] });
  const state = {
    status: 'refund_pending',
    metadata: { status: 'business', version: 900, updatedAt: 'business-date' },
    state: { nested: true },
    lastMessageType: 'business-message',
  };
  const now = new Date('2030-01-01T00:00:00Z');
  const value: SagaInstanceProjection = {
    sagaId: 'checkout',
    instanceId: 'checkout:one',
    correlationKey: 'one',
    envelope: {
      state,
      metadata: {
        instanceId: 'checkout:one' as SagaInstanceProjection['envelope']['metadata']['instanceId'],
        version: 3,
        status: 'compensating',
        durability: 't1',
        createdAt: now,
        updatedAt: now,
      },
    },
    transition: {
      version: 3,
      transition: {
        from: {},
        to: state,
        status: 'compensating',
        message: { type: 'PaymentFailed', payload: {} },
        occurredAt: now,
      },
    },
  };
  await createDrizzleSqliteSagaProjection(testDb.db.spaces.ns_sagas).upsert(value);
  const client = createDrizzleSagaServiceDatabaseClient(testDb.db.spaces.ns_sagas);
  const row = await client.sagaInstance.findFirst({
    where: { sagaName: 'checkout', correlationId: 'one' },
  });
  assert(row);
  const entity = mapSagaRecordToEntity(row);
  assertEquals(entity.state, state);
  assertEquals(entity.status, 'compensating');
  assertEquals(entity.version, 3);
  assertEquals(entity.messageCount, 3);
  assertEquals(entity.lastMessageType, 'PaymentFailed');
  assertEquals(entity.startedAt, now.toISOString());
  assertEquals(entity.updatedAt, now.toISOString());
  assertEquals(entity.completedAt, undefined);
  assertEquals(entity.instanceId, 'checkout:one');
  assert(typeof entity.state === 'object' && entity.state !== null);
  assert(!('projectionVersion' in entity.state));
});

Deno.test('stream reconciliation leaves unversioned legacy state intact', () => {
  const now = new Date('2030-01-01T00:00:00Z');
  const state = { status: 'business', state: { nested: true }, metadata: { version: 2 } };
  const entity = mapSagaRecordToEntity({
    sagaName: 'legacy',
    correlationId: 'one',
    state,
    version: 1,
    isCompleted: true,
    createdAt: now,
    updatedAt: now,
  });
  assertEquals(entity.state, state);
  assertEquals(entity.status, 'completed');
  assertEquals(entity.version, 2);
  assertEquals(entity.completedAt, now.toISOString());
});

Deno.test('stream mirror paginates > 100 rows deterministically by (updatedAt ASC, correlationId ASC) across tied timestamps', async () => {
  await using testDb = await createTestSqliteDatabase({ spaces: [sqliteSpace] });
  const projection = createDrizzleSqliteSagaProjection(testDb.db.spaces.ns_sagas);
  const tEarly = new Date('2030-01-01T00:00:00.000Z');
  const tLate = new Date('2030-01-01T00:05:00.000Z');

  // Insert 125 rows in reverse order so physical insertion order disagrees with sort order.
  // Rows 0..114 share the exact same updatedAt timestamp across the pageSize=100 boundary;
  // rows 115..124 share a later timestamp.
  for (let i = 124; i >= 0; i--) {
    const padded = String(i).padStart(3, '0');
    const correlationKey = `corr-${padded}`;
    const ts = i < 115 ? tEarly : tLate;
    await projection.upsert({
      sagaId: 'checkout',
      instanceId: `checkout:${correlationKey}`,
      correlationKey,
      envelope: {
        state: { index: i },
        metadata: {
          instanceId:
            `checkout:${correlationKey}` as SagaInstanceProjection['envelope']['metadata'][
              'instanceId'
            ],
          version: 1,
          status: 'running',
          durability: 't1',
          createdAt: ts,
          updatedAt: ts,
        },
      },
      transition: {
        version: 1,
        transition: {
          from: {},
          to: { index: i },
          status: 'running',
          message: { type: 'Created', payload: {} },
          occurredAt: ts,
        },
      },
    });
  }

  const client = createDrizzleSagaServiceDatabaseClient(testDb.db.spaces.ns_sagas);
  const page1 = await client.sagaInstance.findMany({
    orderBy: [{ updatedAt: 'asc' }, { correlationId: 'asc' }],
    take: 100,
    skip: 0,
  });
  const page2 = await client.sagaInstance.findMany({
    orderBy: [{ updatedAt: 'asc' }, { correlationId: 'asc' }],
    take: 100,
    skip: 100,
  });
  assertEquals(page1.length, 100);
  assertEquals(page2.length, 25);

  const memoryProducer = new MemoryStreamProducer();
  await startSagasStreamMirror({
    database: client,
    producer: memoryProducer,
  });

  const emitted = memoryProducer.events().map((event) =>
    String((event.value as Record<string, unknown> | undefined)?.correlationKey)
  );
  const expected = Array.from({ length: 125 }, (_, i) => `corr-${String(i).padStart(3, '0')}`);
  assertEquals(emitted.length, 125);
  assertEquals(new Set(emitted).size, 125);
  assertEquals(emitted, expected);
});
