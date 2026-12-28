import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert';
import {
  bindPostgresCommandOutbox,
  CommandRecoveryConfigurationError,
  createPostgresCommandClient,
  createPostgresCommandOutboxRelayStore,
  createPostgresCommandStore,
  type PostgresCommandClient,
  type ReceiptClaim,
  type StoredCommandAudit,
  type StoredCommandOutbox,
} from '../commands-postgres.ts';

const now = new Date('2026-01-01T00:00:00Z');
const outboxRow: StoredCommandOutbox = {
  id: 'message-1',
  executionId: 'execution-1',
  commandName: 'project.rename',
  commandVersion: 1,
  destination: 'workers',
  topic: 'project.renamed',
  payloadJson: '{}',
  dedupeKey: 'dedupe-1',
  correlationId: 'correlation-1',
  availableAt: now,
};
const auditRow: StoredCommandAudit = {
  id: 'audit-1',
  executionId: 'execution-1',
  commandName: 'project.rename',
  commandVersion: 1,
  action: 'renamed',
  subjectType: 'project',
  subjectId: 'project-1',
  actorKind: 'system',
  actorSubject: 'test',
  correlationId: 'correlation-1',
  occurredAt: now,
};
const claim: ReceiptClaim = {
  id: 'receipt-1',
  scope: 'tenant',
  commandName: 'project.rename',
  commandVersion: 1,
  keyHash: 'a'.repeat(64),
  requestHash: 'b'.repeat(64),
  actorKind: 'system',
  actorSubject: 'test',
  correlationId: 'correlation-1',
  createdAt: now,
};
const signal = new AbortController().signal;

/** Exercise every statement that names a command table and record the SQL. */
async function recordStatements(schema?: string): Promise<string[]> {
  const statements: string[] = [];
  const client: PostgresCommandClient = {
    $queryRawUnsafe<T>(sql: string): Promise<T> {
      statements.push(sql);
      const rows = sql.includes('AS migrated')
        ? [{ migrated: true, compatible: true, deliveryInMs: null, pendingInMs: null }]
        : sql.includes('set_config') && sql.includes('AS value')
        ? [{ value: '0' }]
        : sql.startsWith('SELECT id FROM')
        ? [{ id: 'message-1' }]
        : sql.includes('WITH completed')
        ? [{ audits: 1, messages: 1 }]
        : sql.includes('INSERT INTO') && sql.includes('receipt')
        ? [{ id: 'receipt-1' }]
        : [];
      return Promise.resolve(rows as T);
    },
    $executeRawUnsafe(sql: string): Promise<number> {
      statements.push(sql);
      return Promise.resolve(1);
    },
  };
  const transactions = {
    $transaction: <T>(work: (tx: PostgresCommandClient) => Promise<T>) => work({ ...client }),
  };
  const options = { transactionTimeoutMs: 5000, ...(schema === undefined ? {} : { schema }) };

  await bindPostgresCommandOutbox(client, { schema }).append([outboxRow]);

  const store = createPostgresCommandStore(transactions, options);
  await store.transaction({ receiptClaimWaitMs: 1 }, async (tx) => {
    await tx.claimReceipt(claim);
    await tx.appendAudit([auditRow]);
    await tx.appendOutbox([outboxRow]);
    await tx.completeReceiptWithRecords?.(
      { receiptId: 'receipt-1', responseJson: '{}', completedAt: now },
      { audit: [auditRow], outbox: [outboxRow] },
    );
  });

  const relay = createPostgresCommandOutboxRelayStore(transactions, options);
  const lease = { id: 'message-1', claimToken: 'token' };
  await relay.claim({ limit: 1, leaseMs: 5000, now, claimToken: 'token' });
  await relay.markPublished({ ...lease, publishedAt: now });
  await relay.release({
    ...lease,
    now,
    failure: 'unavailable',
    disposition: 'terminal',
    terminalAt: now,
  });
  await relay.pruneSettled({ now, limit: 1 });

  const recovery = createPostgresCommandOutboxRelayStore(transactions, {
    ...options,
    recovery: true,
    root: { ...client, $transaction: (work) => work(client) },
  });
  const live = { ...lease, claimUntil: now };
  await recovery.nextDue(null, signal);
  await recovery.claimDue({ limit: 1, leaseMs: 5000, claimToken: 'a', maxRecoveries: 1 }, signal);
  await recovery.settle([{ ...live, result: 'published' }], {
    maxFailures: 1,
    terminalPolicy: null,
  }, signal);
  await recovery.claimPending(
    { limit: 1, leaseMs: 5000, claimToken: 'a', terminalPolicy: 'policy' },
    signal,
  );
  await recovery.settlePending(live, 'ack', signal);
  return statements;
}

Deno.test('the schema option qualifies and quotes every command table in every statement', async () => {
  const unqualified = await recordStatements();
  const qualified = await recordStatements('ns_Example');
  assertEquals(qualified.length, unqualified.length);
  const named = unqualified.filter((sql) => /netscript_command_(?:receipt|audit|outbox)/.test(sql));
  assertEquals(named.length, unqualified.length - 1, 'only the lock_timeout read names no table');
  for (const [index, sql] of qualified.entries()) {
    assertEquals(sql.match(/(?<!"ns_Example"\.)netscript_command_/g), null, sql);
    // The option changes the names and nothing else.
    assertEquals(sql.replaceAll('"ns_Example".', ''), unqualified[index]);
  }
  for (const sql of unqualified) assertEquals(/"\.netscript_command_/.test(sql), false, sql);
});

Deno.test('every helper reads the schema option once', () => {
  const client: PostgresCommandClient = {
    $queryRawUnsafe: () => Promise.reject(new Error('unexpected SQL')),
    $executeRawUnsafe: () => Promise.reject(new Error('unexpected SQL')),
  };
  const transactions = {
    $transaction: <T>(work: (tx: PostgresCommandClient) => Promise<T>) => work({ ...client }),
  };
  let reads = 0;
  const options = {
    transactionTimeoutMs: 5000,
    get schema() {
      reads++;
      return 'ns_example';
    },
  };
  const root = { ...client, ...transactions };
  const recovery = Object.defineProperties(
    { transactionTimeoutMs: 5000, recovery: true as const, root },
    { schema: { get: () => options.schema } },
  );
  for (
    const create of [
      () => bindPostgresCommandOutbox(client, options),
      () => createPostgresCommandStore(transactions, options),
      () => createPostgresCommandOutboxRelayStore(transactions, options),
      () => createPostgresCommandOutboxRelayStore(transactions, recovery),
    ]
  ) {
    reads = 0;
    create();
    assertEquals(reads, 1, create.toString());
  }
});

Deno.test('a schema that is not one plain identifier is refused before any query', () => {
  let queries = 0;
  const client: PostgresCommandClient = {
    $queryRawUnsafe(): never {
      queries++;
      throw new Error('unexpected SQL');
    },
    $executeRawUnsafe(): never {
      queries++;
      throw new Error('unexpected SQL');
    },
  };
  const transactions = {
    $transaction(): never {
      queries++;
      throw new Error('unexpected transaction');
    },
  };
  for (
    const schema of [
      '',
      ' ns_sagas',
      '1st',
      'ns-sagas',
      'ns_sagas.public',
      'ns_sagas, public',
      'ns_sagas"; DROP TABLE x; --',
      "ns_sagas'",
      'a'.repeat(64),
      'ns_sagas\n',
    ]
  ) {
    const options = { transactionTimeoutMs: 5000, schema };
    const root = { ...client, ...transactions };
    for (
      const create of [
        () => bindPostgresCommandOutbox(client, { schema }),
        () => createPostgresCommandStore(transactions, options),
        () => createPostgresCommandOutboxRelayStore(transactions, options),
        () =>
          createPostgresCommandOutboxRelayStore(transactions, { ...options, recovery: true, root }),
      ]
    ) assertThrows(create, TypeError, 'schema', JSON.stringify(schema));
  }
  assertEquals(queries, 0);
});

const connectionString = Deno.env.get('COMMAND_POSTGRES_URL');

Deno.test({
  name: 'PostgreSQL command tables in their own schema serve every store without a search_path',
  ignore: connectionString === undefined,
  async fn() {
    await using client = createPostgresCommandClient({ connectionString: connectionString! });
    const { root, transactions } = client;
    const schema = `Command_${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`;
    const fixture = (name: string) =>
      Deno.readTextFile(new URL(`./fixtures/command-store/${name}`, import.meta.url));
    try {
      await root.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
        await tx.$executeRawUnsafe(`SET LOCAL search_path = "${schema}"`);
        for (const name of ['migration.sql', 'relay-recovery-migration.sql']) {
          await tx.$executeRawUnsafe((await fixture(name)).replace(/^(?:BEGIN|COMMIT);$/gm, ''));
        }
      });
      const options = { transactionTimeoutMs: 5000, schema };
      const store = createPostgresCommandStore(transactions, options);
      await store.transaction({ receiptClaimWaitMs: 1000 }, async (tx) => {
        assertEquals((await tx.claimReceipt(claim)).kind, 'execute');
        await tx.completeReceiptWithRecords?.(
          { receiptId: claim.id, responseJson: '{}', completedAt: now },
          { audit: [auditRow], outbox: [outboxRow] },
        );
      });
      await transactions.$transaction((tx) =>
        bindPostgresCommandOutbox(tx, { schema }).append([{ ...outboxRow, id: 'message-2' }])
      );

      const legacy = createPostgresCommandOutboxRelayStore(transactions, options);
      const [first] = await legacy.claim({
        limit: 1,
        leaseMs: 5000,
        now: new Date(),
        claimToken: 'one',
      });
      assertEquals(first.id, 'message-1');
      assert(await legacy.markPublished({ id: first.id, claimToken: 'one', publishedAt: now }));

      const recovery = createPostgresCommandOutboxRelayStore(transactions, {
        ...options,
        recovery: true,
        root,
      });
      assertEquals((await recovery.nextDue(null, signal)).deliveryInMs, 0);
      const [second] = await recovery.claimDue(
        { limit: 8, leaseMs: 5000, claimToken: 'two', maxRecoveries: 3 },
        signal,
      );
      assertEquals(second.id, 'message-2');
      assertEquals(
        await recovery.settle([{ ...second, result: 'published' }], {
          maxFailures: 3,
          terminalPolicy: null,
        }, signal),
        ['message-2'],
      );
      assertEquals(
        await recovery.pruneSettled({ now: new Date(Date.now() + 8 * 86_400_000), limit: 10 }),
        { scanned: 2, deleted: 2 },
      );

      const missing = createPostgresCommandOutboxRelayStore(transactions, {
        transactionTimeoutMs: 5000,
        schema: 'missing_schema',
        recovery: true,
        root,
      });
      await assertRejects(
        () => missing.nextDue(null, signal),
        CommandRecoveryConfigurationError,
        'schema',
      );
    } finally {
      await root.$transaction((tx) =>
        tx.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
      );
    }
  },
});
