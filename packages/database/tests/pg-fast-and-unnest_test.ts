import { assertEquals, assertRejects, assertStringIncludes, assertThrows } from '@std/assert';
import { createPgFastClient, resolvePgFastConfig } from '../pg-fast.ts';
import { CommandStoreError } from '../commands.ts';
import type {
  PostgresCommandClient,
  StoredCommandAudit,
  StoredCommandOutbox,
} from '../commands-postgres.ts';
import {
  appendPostgresCommandAudit,
  appendPostgresCommandOutbox,
} from '../src/commands/adapters/postgres-command-rows.ts';

function recordingClient(errorOnExecute?: unknown): {
  readonly client: PostgresCommandClient;
  readonly calls: { readonly sql: string; readonly params: readonly unknown[] }[];
} {
  const calls: { readonly sql: string; readonly params: readonly unknown[] }[] = [];
  return {
    calls,
    client: {
      $queryRawUnsafe<T>(): Promise<T> {
        throw new Error('Unexpected $queryRawUnsafe call during append test');
      },
      $executeRawUnsafe(sql: string, ...params: unknown[]): Promise<number> {
        calls.push({ sql, params });
        if (errorOnExecute !== undefined) {
          return Promise.reject(errorOnExecute);
        }
        // Each column in the unnest batch holds one value per inserted row.
        return Promise.resolve(Array.isArray(params[0]) ? params[0].length : 1);
      },
    },
  };
}

Deno.test('appendPostgresCommandAudit issues zero queries on empty arrays and one unnest batch for N rows', async () => {
  const empty = recordingClient();
  await appendPostgresCommandAudit(empty.client, []);
  assertEquals(empty.calls.length, 0);

  const batch = recordingClient();
  const occurred1 = new Date('2026-01-01T00:00:00.000Z');
  const occurred2 = new Date('2026-01-01T00:00:01.000Z');
  const records: StoredCommandAudit[] = [
    {
      id: 'aud-1',
      executionId: 'exec-1',
      commandName: 'orders.create',
      commandVersion: 1,
      action: 'executed',
      subjectType: 'order',
      subjectId: 'ord-1',
      actorKind: 'principal',
      actorSubject: 'user:1',
      actorScheme: 'bearer',
      correlationId: 'corr-1',
      dataJson: '{"total":100}',
      occurredAt: occurred1,
    },
    {
      id: 'aud-2',
      executionId: 'exec-1',
      commandName: 'orders.create',
      commandVersion: 2,
      action: 'audited',
      subjectType: 'order',
      subjectId: 'ord-2',
      actorKind: 'system',
      actorSubject: 'worker',
      correlationId: 'corr-1',
      occurredAt: occurred2,
    },
  ];

  await appendPostgresCommandAudit(batch.client, records);
  assertEquals(batch.calls.length, 1);
  const call = batch.calls[0];
  assertStringIncludes(call.sql, 'INSERT INTO netscript_command_audit');
  assertStringIncludes(call.sql, 'SELECT * FROM unnest(');
  assertStringIncludes(call.sql, '$4::int4[]');
  assertStringIncludes(call.sql, '$13::timestamptz[]');
  assertEquals(call.params.length, 13);
  assertEquals(call.params[0], ['aud-1', 'aud-2']);
  assertEquals(call.params[3], [1, 2]);
  assertEquals(call.params[9], ['bearer', null]);
  assertEquals(call.params[11], ['{"total":100}', null]);
  assertEquals(call.params[12], [occurred1, occurred2]);

  const failing = recordingClient(new Error('audit write failed'));
  await assertRejects(
    () => appendPostgresCommandAudit(failing.client, records),
    CommandStoreError,
  );
});

Deno.test('appendPostgresCommandOutbox issues zero queries on empty arrays and one unnest batch for N rows', async () => {
  const empty = recordingClient();
  await appendPostgresCommandOutbox(empty.client, []);
  assertEquals(empty.calls.length, 0);

  const batch = recordingClient();
  const avail1 = new Date('2026-01-02T00:00:00.000Z');
  const avail2 = new Date('2026-01-02T00:00:05.000Z');
  const records: StoredCommandOutbox[] = [
    {
      id: 'out-1',
      executionId: 'exec-1',
      commandName: 'orders.ship',
      commandVersion: 1,
      destination: 'workers',
      topic: 'orders.shipped',
      payloadJson: '{"id":"ord-1"}',
      dedupeKey: 'dedupe-1',
      correlationId: 'corr-1',
      traceparent: '00-abc-def-01',
      tracestate: 'k=v',
      availableAt: avail1,
    },
    {
      id: 'out-2',
      executionId: 'exec-2',
      commandName: 'orders.ship',
      commandVersion: 1,
      destination: 'workers',
      topic: 'orders.shipped',
      payloadJson: '{"id":"ord-2"}',
      dedupeKey: 'dedupe-2',
      correlationId: 'corr-2',
      availableAt: avail2,
    },
  ];

  await appendPostgresCommandOutbox(batch.client, records);
  assertEquals(batch.calls.length, 1);
  const call = batch.calls[0];
  assertStringIncludes(call.sql, 'INSERT INTO netscript_command_outbox');
  assertStringIncludes(call.sql, 'SELECT * FROM unnest(');
  assertStringIncludes(call.sql, '$4::int4[]');
  assertStringIncludes(call.sql, '$12::timestamptz[]');
  assertEquals(call.params.length, 12);
  assertEquals(call.params[0], ['out-1', 'out-2']);
  assertEquals(call.params[9], ['00-abc-def-01', null]);
  assertEquals(call.params[10], ['k=v', null]);
  assertEquals(call.params[11], [avail1, avail2]);
});

Deno.test('command_outbox_due partial covering index is defined across SQL fixtures, migrations, and Prisma models', async () => {
  const expectedDdl =
    'CREATE INDEX command_outbox_due ON netscript_command_outbox (available_at, id) WHERE published_at IS NULL AND terminal_at IS NULL;';

  const fixtureSql = await Deno.readTextFile(
    new URL('./fixtures/command-store/migration.sql', import.meta.url),
  );
  assertStringIncludes(fixtureSql, expectedDdl);

  const relaySql = await Deno.readTextFile(
    new URL('./fixtures/command-store/relay-acceptance-migration.sql', import.meta.url),
  );
  assertStringIncludes(relaySql, expectedDdl);

  const sagasMigrationSql = await Deno.readTextFile(
    new URL(
      '../../../plugins/sagas/database/command-outbox-partial-index.migration.sql',
      import.meta.url,
    ),
  );
  assertStringIncludes(sagasMigrationSql, expectedDdl);

  const fixturePrisma = await Deno.readTextFile(
    new URL('./fixtures/command-store/schema.prisma', import.meta.url),
  );
  assertStringIncludes(fixturePrisma, '@@index([availableAt, id], map: "command_outbox_due")');

  const sagasPrisma = await Deno.readTextFile(
    new URL('../../../plugins/sagas/database/sagas.prisma', import.meta.url),
  );
  assertStringIncludes(sagasPrisma, '@@index([availableAt, id], map: "command_outbox_due")');
});

Deno.test('@netscript/database/pg-fast auto-detects ?pgbouncer=true, honors poolingMode, and rejects unsafe prepare: true', async () => {
  const pgbouncerResolved = resolvePgFastConfig({
    connectionString: 'postgres://app:secret@127.0.0.1:6432/orders?pgbouncer=true',
  });
  assertEquals(pgbouncerResolved.pgbouncerDetected, true);
  assertEquals(pgbouncerResolved.poolingMode, 'transaction');
  assertEquals(pgbouncerResolved.prepare, false);

  const pgbouncerUpper = resolvePgFastConfig({
    connectionString:
      'postgresql://app:secret@127.0.0.1:6432/orders?sslmode=require&PgBouncer=TRUE',
  });
  assertEquals(pgbouncerUpper.pgbouncerDetected, true);
  assertEquals(pgbouncerUpper.poolingMode, 'transaction');
  assertEquals(pgbouncerUpper.prepare, false);

  const explicitTx = resolvePgFastConfig({
    connectionString: 'postgres://app:secret@127.0.0.1:5432/orders',
    poolingMode: 'transaction',
  });
  assertEquals(explicitTx.pgbouncerDetected, false);
  assertEquals(explicitTx.poolingMode, 'transaction');
  assertEquals(explicitTx.prepare, false);

  const sessionAdo = resolvePgFastConfig({
    connectionString: 'Host=localhost;Port=5432;Username=app;Password=pw;Database=orders',
    max: 16,
  });
  assertEquals(sessionAdo.connectionString, 'postgres://app:pw@localhost:5432/orders');
  assertEquals(sessionAdo.poolingMode, 'session');
  assertEquals(sessionAdo.prepare, true);
  assertEquals(sessionAdo.max, 16);

  assertThrows(
    () =>
      resolvePgFastConfig({
        connectionString: 'postgres://app:secret@127.0.0.1:6432/orders?pgbouncer=true',
        prepare: true,
      }),
    RangeError,
  );
  assertThrows(
    () =>
      resolvePgFastConfig({
        connectionString: 'postgres://app:secret@127.0.0.1:5432/orders',
        poolingMode: 'transaction',
        prepare: true,
      }),
    RangeError,
  );

  const txClient = createPgFastClient({
    connectionString: 'postgres://app:secret@127.0.0.1:6432/orders?pgbouncer=true',
  });
  assertEquals(txClient.poolingMode, 'transaction');
  assertEquals(txClient.prepare, false);
  await txClient.end({ timeoutSeconds: 0 });

  const sessionClient = createPgFastClient({
    connectionString: 'postgres://app:secret@127.0.0.1:5432/orders',
    poolingMode: 'session',
  });
  assertEquals(sessionClient.poolingMode, 'session');
  assertEquals(sessionClient.prepare, true);
  await sessionClient[Symbol.asyncDispose]();
});

Deno.test('@netscript/database/pg-fast strips case-insensitive pgbouncer query param before postgres startup packet', async () => {
  const listener = Deno.listen({ hostname: '127.0.0.1', port: 0 });
  const port = listener.addr.port;
  const startupPromise = (async (): Promise<string> => {
    const conn = await listener.accept();
    try {
      const buf = new Uint8Array(1024);
      const n = await conn.read(buf);
      return new TextDecoder().decode(buf.subarray(0, n ?? 0));
    } finally {
      conn.close();
    }
  })();

  const client = createPgFastClient({
    connectionString:
      `postgres://app:secret@127.0.0.1:${port}/orders?PgBouncer=TRUE&application_name=netscript_fast`,
    max: 1,
    connectTimeoutSeconds: 1,
    ssl: false,
  });
  assertEquals(client.poolingMode, 'transaction');
  assertEquals(client.prepare, false);

  try {
    const queryPromise = client.unsafe('SELECT 1').catch(() => undefined);
    const startupPayload = await startupPromise;
    assertEquals(startupPayload.toLowerCase().includes('pgbouncer'), false);
    assertStringIncludes(startupPayload, 'application_name\0netscript_fast\0');
    await client.end({ timeoutSeconds: 0 });
    await queryPromise;
  } finally {
    listener.close();
  }
});
