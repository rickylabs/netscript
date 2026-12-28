import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert';
import type {
  PostgresCommandClient,
  TransactionClientPort,
} from '@netscript/database/commands/postgres';
import { createPostgresSagaCommandRetention } from './postgres-saga-command-retention.ts';

Deno.test('createPostgresSagaCommandRetention validates policy bounds and refuses root handles', async () => {
  const safePort: TransactionClientPort<PostgresCommandClient> = {
    $transaction: () => Promise.resolve(0 as never),
  };
  assertThrows(
    () =>
      createPostgresSagaCommandRetention(safePort, {
        transactionTimeoutMs: 5000,
        completedRetentionDays: 0,
      }),
    RangeError,
  );
  assertThrows(
    () =>
      createPostgresSagaCommandRetention(
        {
          $transaction: () => Promise.resolve(0 as never),
          close: () => Promise.resolve(),
          $queryRawUnsafe: () => Promise.resolve([]),
        } as unknown as TransactionClientPort<PostgresCommandClient>,
        { transactionTimeoutMs: 5000 },
      ),
    TypeError,
    'Root client refused',
  );

  const leakyPort: TransactionClientPort<PostgresCommandClient> = {
    $transaction: (work) =>
      work({
        $queryRawUnsafe: () => Promise.resolve([]),
        $executeRawUnsafe: () => Promise.resolve(0),
        close: () => Promise.resolve(),
      } as unknown as PostgresCommandClient),
  };
  const retention = createPostgresSagaCommandRetention(leakyPort, { transactionTimeoutMs: 5000 });
  await assertRejects(
    () =>
      retention.prune({
        now: new Date('2026-12-23T00:00:00Z'),
        limit: 10,
        cursor: { outboxDone: true },
      }),
    TypeError,
    'Root client refused',
  );
});

Deno.test('createPostgresSagaCommandRetention prunes only expired terminal markers using ($1::text)::jsonb', async () => {
  const keyHashA = 'a'.repeat(64);
  const keyHashB = 'b'.repeat(64);
  const expiredEnvelope = {
    metadata: {
      status: 'completed',
      completedAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    },
  };
  const activeEnvelope = {
    metadata: {
      status: 'running',
      updatedAt: '2026-12-01T00:00:00.000Z',
    },
  };
  const executedSql: string[] = [];
  let queryCall = 0;

  const port: TransactionClientPort<PostgresCommandClient> = {
    $transaction: (work) =>
      work({
        $queryRawUnsafe<T>(): Promise<T> {
          queryCall++;
          if (queryCall === 1) {
            return Promise.resolve([
              {
                instanceId: 'inst-1',
                keyHash: keyHashA,
                sagaId: 'orders',
                version: 3,
                envelope: expiredEnvelope,
                envelopeText: JSON.stringify(expiredEnvelope),
              },
              {
                instanceId: 'inst-2',
                keyHash: keyHashB,
                sagaId: 'orders',
                version: 1,
                envelope: activeEnvelope,
                envelopeText: JSON.stringify(activeEnvelope),
              },
            ] as T);
          }
          return Promise.resolve([
            {
              instanceId: 'inst-1',
              sagaId: 'orders',
              version: 3,
              envelope: expiredEnvelope,
              envelopeText: JSON.stringify(expiredEnvelope),
            },
          ] as T);
        },
        $executeRawUnsafe(sql: string, payload?: unknown): Promise<number> {
          executedSql.push(sql);
          assertEquals(typeof payload, 'string');
          const parsed = JSON.parse(payload as string) as { instanceId: string }[];
          assertEquals(parsed.map((r) => r.instanceId), ['inst-1']);
          return Promise.resolve(1);
        },
      }),
  };

  const retention = createPostgresSagaCommandRetention(port, {
    transactionTimeoutMs: 5000,
    completedRetentionDaysBySaga: { orders: 7 },
  });
  const result = await retention.prune({
    now: new Date('2026-12-23T00:00:00.000Z'),
    limit: 50,
    cursor: { outboxDone: true },
  });

  assertEquals(result.appliedKeys, { scanned: 2, deleted: 1 });
  assertEquals(result.nextCursor, undefined);
  assertEquals(executedSql.length, 1);
  assert(executedSql[0]!.includes('jsonb_to_recordset(($1::text)::jsonb)'));
});

Deno.test('the checked schema is the one that enters every statement', async () => {
  const statements: string[] = [];
  const port: TransactionClientPort<PostgresCommandClient> = {
    $transaction: (work) =>
      work({
        $queryRawUnsafe<T>(sql: string): Promise<T> {
          statements.push(sql);
          return Promise.resolve([] as T);
        },
        $executeRawUnsafe(sql: string): Promise<number> {
          statements.push(sql);
          return Promise.resolve(0);
        },
      }),
  };
  let reads = 0;
  const retention = createPostgresSagaCommandRetention(port, {
    transactionTimeoutMs: 5000,
    get schema() {
      return ++reads === 1 ? 'first' : 'other".saga_runtime_state; --';
    },
  });
  await retention.prune({ now: new Date('2026-12-23T00:00:00Z'), limit: 10 });
  assertEquals(reads, 1);
  assertEquals(statements.length, 2);
  for (const sql of statements) {
    assert(sql.includes('"first".'), sql);
    assert(!sql.includes('other'), sql);
  }
});
