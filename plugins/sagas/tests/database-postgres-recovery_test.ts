import { assert, assertEquals } from '@std/assert';
import { defineDatabase, postgres } from '@netscript/database-drizzle-postgres';
import { createPostgresMigrationPort } from '@netscript/database-drizzle-postgres/migrations';
import { createTestDatabase } from '@netscript/database-drizzle-postgres/testing';
import {
  createPostgresCommandClient,
  createPostgresCommandOutboxRelayStore,
  type PostgresCommandClientHandle,
} from '@netscript/database/commands/postgres';
import { createPostgresSagaCommandRetention } from '@netscript/plugin-sagas-core/stores';
import { transitionRequest } from '../../../packages/plugin-sagas-core/tests/transition-conformance.ts';
import {
  createDrizzlePostgresSagaTransitionStore,
  nsSagasMigrations,
  nsSagasSpace,
} from '../database/postgres/mod.ts';

const adminUrl = Deno.env.get('COMMAND_POSTGRES_URL') ?? Deno.env.get('DRIZZLE_POSTGRES_URL');
const ignore = adminUrl === undefined;
const signal = new AbortController().signal;
const table = `"${nsSagasSpace.namespace}".netscript_command_outbox`;

async function migrate(url: string, count = nsSagasMigrations.length): Promise<void> {
  const space = { ...nsSagasSpace, migrations: nsSagasMigrations.slice(0, count) };
  const migrator = createPostgresMigrationPort({
    target: 'main',
    connection: url,
    spaces: [space],
  });
  try {
    await migrator.apply(await migrator.plan('main'));
  } finally {
    await migrator[Symbol.asyncDispose]();
  }
}

/** The recovery SQL an application could already have run by hand. */
async function runRecoverySqlByHand(client: PostgresCommandClientHandle): Promise<void> {
  const fixture = new URL(
    '../../../packages/database/tests/fixtures/command-store/relay-recovery-migration.sql',
    import.meta.url,
  );
  const sql = (await Deno.readTextFile(fixture)).replace(/^(?:BEGIN|COMMIT);$/gm, '');
  await client.root.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL search_path = "${nsSagasSpace.namespace}"`);
    await tx.$executeRawUnsafe(sql);
  });
}

async function describeOutbox(client: PostgresCommandClientHandle): Promise<readonly string[]> {
  const rows = await client.root.$queryRawUnsafe<{ line: string }[]>(`
SELECT format('column %s %s null=%s default=%s', attname, format_type(atttypid, atttypmod),
  NOT attnotnull, pg_get_expr(adbin, adrelid)) AS line
FROM pg_attribute LEFT JOIN pg_attrdef ON adrelid=attrelid AND adnum=attnum
WHERE attrelid='${table}'::regclass AND attnum > 0 AND NOT attisdropped
UNION ALL
SELECT format('constraint %s valid=%s %s', conname, convalidated,
  replace(pg_get_constraintdef(oid), ' NOT VALID', ''))
FROM pg_constraint WHERE conrelid='${table}'::regclass
UNION ALL
SELECT format('index valid=%s %s', indisvalid, pg_get_indexdef(indexrelid))
FROM pg_index WHERE indrelid='${table}'::regclass
ORDER BY line`);
  return rows.map(({ line }) => line);
}

function relays(client: PostgresCommandClientHandle) {
  const options = { transactionTimeoutMs: 5000, schema: nsSagasSpace.namespace };
  return {
    plain: createPostgresCommandOutboxRelayStore(client.transactions, options),
    recovery: createPostgresCommandOutboxRelayStore(client.transactions, {
      ...options,
      recovery: true,
      root: client.root,
    }),
  };
}

Deno.test({
  name: 'a new ns_sagas database serves the recovery relay through the space namespace',
  ignore,
  async fn() {
    await using testDb = await createTestDatabase({ adminUrl: adminUrl!, prefix: 'sagas_new' });
    await migrate(testDb.url);
    const database = await defineDatabase({
      targets: { main: postgres({ connection: testDb.url }) },
      spaces: { main: [nsSagasSpace] },
    }).connect();
    try {
      await createDrizzlePostgresSagaTransitionStore(database).commitTransition(
        transitionRequest(),
      );
    } finally {
      await database.close();
    }

    // No search_path: only the schema option leads to the table.
    await using client = createPostgresCommandClient({ connectionString: testDb.url });
    const { recovery } = relays(client);
    assertEquals((await recovery.nextDue(null, signal)).pendingInMs, null);
    await client.root.$queryRawUnsafe(`UPDATE ${table} SET available_at = now()`);
    const claimed = await recovery.claimDue(
      { limit: 8, leaseMs: 5000, claimToken: 'one', maxRecoveries: 3 },
      signal,
    );
    assertEquals(claimed.length, 1);
    assertEquals(
      await recovery.settle([{ ...claimed[0], result: 'published' }], {
        maxFailures: 3,
        terminalPolicy: null,
      }, signal),
      [claimed[0].id],
    );

    const retention = createPostgresSagaCommandRetention(client.transactions, {
      transactionTimeoutMs: 5000,
      schema: nsSagasSpace.namespace,
    });
    const pruned = await retention.prune({ now: new Date(Date.now() + 8 * 86_400_000), limit: 10 });
    assertEquals(pruned.outbox, { scanned: 1, deleted: 1 });
    assertEquals(pruned.appliedKeys.scanned, 1);
  },
});

Deno.test({
  name: 'the recovery migrations keep every row of a used outbox and both relays read it',
  ignore,
  async fn() {
    await using testDb = await createTestDatabase({ adminUrl: adminUrl!, prefix: 'sagas_used' });
    await migrate(testDb.url, 1);
    await using client = createPostgresCommandClient({ connectionString: testDb.url });
    const { plain, recovery } = relays(client);
    // One row per state that a relay without recovery can leave behind.
    await client.root.$queryRawUnsafe(`
INSERT INTO ${table} (id, execution_id, command_name, command_version, destination, topic,
 payload_json, dedupe_key, correlation_id, available_at, attempt_count, claim_token, claim_until,
 published_at, terminal_at, last_failure)
SELECT id, 'execution', 'command', 1, 'workers', 'topic', '{}', id, 'correlation',
 now() - interval '1 minute', attempts, token, expiry, published, terminal, failure
FROM (VALUES
 ('pending', 0, NULL, NULL::timestamptz, NULL::timestamptz, NULL::timestamptz, NULL),
 ('retrying', 3, NULL, NULL, NULL, NULL, 'unavailable'),
 ('leased', 1, 'old-relay', now() + interval '1 hour', NULL, NULL, NULL),
 ('published', 1, NULL, NULL, now(), NULL, NULL),
 ('terminal', 5, NULL, NULL, NULL, now(), 'rejected')
) AS state(id, attempts, token, expiry, published, terminal, failure)`);
    const columns =
      `id, attempt_count, claim_token, claim_until, published_at, terminal_at, last_failure`;
    const read = () => client.root.$queryRawUnsafe(`SELECT ${columns} FROM ${table} ORDER BY id`);
    const before = await read();

    await migrate(testDb.url);
    assertEquals(await read(), before);

    const [first] = await plain.claim({
      limit: 1,
      leaseMs: 5000,
      now: new Date(),
      claimToken: 'plain',
    });
    assertEquals(first.id, 'pending');
    assert(
      await plain.release({
        id: first.id,
        claimToken: 'plain',
        now: new Date(),
        failure: 'unavailable',
        disposition: 'retry',
        retryAt: new Date(Date.now() + 3_600_000),
      }),
    );
    const claimed = await recovery.claimDue(
      { limit: 8, leaseMs: 5000, claimToken: 'recovery', maxRecoveries: 3 },
      signal,
    );
    assertEquals(claimed.map(({ id, failureCount }) => [id, failureCount]), [['retrying', 0]]);

    // Turning recovery off again must not trip over a delivery that recovery parked.
    await client.root.$queryRawUnsafe(
      `UPDATE ${table} SET parked_at=now(), claim_token=NULL, claim_until=NULL WHERE id='retrying'`,
    );
    assertEquals(
      await plain.claim({ limit: 8, leaseMs: 5000, now: new Date(), claimToken: 'again' }),
      [],
    );
  },
});

Deno.test({
  name: 'the recovery migrations end in the same table when the recovery SQL already ran by hand',
  ignore,
  async fn() {
    await using fresh = await createTestDatabase({ adminUrl: adminUrl!, prefix: 'sagas_fresh' });
    await using manual = await createTestDatabase({ adminUrl: adminUrl!, prefix: 'sagas_manual' });
    await using freshClient = createPostgresCommandClient({ connectionString: fresh.url });
    await using manualClient = createPostgresCommandClient({ connectionString: manual.url });

    await migrate(fresh.url, 2);
    const unproven = (await describeOutbox(freshClient)).filter((line) => line.includes('valid=f'));
    assertEquals(unproven.length, 4, 'the first step must not scan the table under its lock');
    await migrate(fresh.url);

    await migrate(manual.url, 1);
    await runRecoverySqlByHand(manualClient);
    const byHand = await describeOutbox(manualClient);
    await migrate(manual.url);

    assertEquals(await describeOutbox(manualClient), byHand);
    assertEquals(await describeOutbox(freshClient), byHand);
  },
});
