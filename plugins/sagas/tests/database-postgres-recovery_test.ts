import { assert, assertEquals, assertMatch, assertRejects } from '@std/assert';
import { delay } from '@std/async';
import { defineDatabase, postgres } from '@netscript/database-drizzle-postgres';
import { createPostgresMigrationPort } from '@netscript/database-drizzle-postgres/migrations';
import { createTestDatabase } from '@netscript/database-drizzle-postgres/testing';
import {
  createPostgresCommandClient,
  createPostgresCommandOutboxRelayStore,
  type PostgresCommandClientHandle,
} from '@netscript/database/commands/postgres';
import { CommandRelayError, runCommandRelay } from '@netscript/service/commands/relay';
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

Deno.test({
  name: 'a command without an answer is reported with its id and can be sent again',
  ignore,
  async fn() {
    await using testDb = await createTestDatabase({ adminUrl: adminUrl!, prefix: 'sagas_parked' });
    await migrate(testDb.url);
    await using client = createPostgresCommandClient({ connectionString: testDb.url });
    await client.root.$queryRawUnsafe(`
INSERT INTO ${table} (id, execution_id, command_name, command_version, destination, topic,
 payload_json, dedupe_key, correlation_id, available_at)
VALUES ('message-1', 'execution', 'command', 1, 'workers', 'topic', '{}', 'key-1', 'key-1', now())`);
    const { recovery } = relays(client);
    const host = new AbortController();
    const keys: string[] = [];
    const alerts: unknown[] = [];
    let answers = false;
    const running = runCommandRelay({
      store: recovery,
      sinks: new Map([['workers', {
        id: 'workers',
        publish: ({ dedupeKey }) => {
          keys.push(dedupeKey);
          return answers ? Promise.resolve() : Promise.reject(new CommandRelayError('timeout'));
        },
      }]]),
      signal: host.signal,
      leaseMs: 2_000,
      maxRecoveries: 1,
      retentionConfigured: true,
      onAlert: (alert, id) => alerts.push([alert, id]),
    });
    const until = async (condition: string) => {
      const deadline = Date.now() + 20_000;
      while (Date.now() < deadline) {
        const rows = await client.root.$queryRawUnsafe<unknown[]>(
          `SELECT id FROM ${table} WHERE ${condition}`,
        );
        if (rows.length) return;
        await delay(50);
      }
      throw new Error(`No row with ${condition}`);
    };
    try {
      await until('parked_at IS NOT NULL AND failure_count = 0 AND last_failure IS NULL');
      assertEquals(alerts, [['parked', 'message-1']]);
      answers = true;
      await client.root.$queryRawUnsafe(
        `UPDATE ${table} SET parked_at = NULL, recovery_count = 0 WHERE id = 'message-1'`,
      );
      await until('published_at IS NOT NULL');
      assertEquals(keys, ['key-1', 'key-1', 'key-1']);
    } finally {
      host.abort();
      await running;
    }
  },
});

/** Objects that an application already had, and what the migration says about them. */
const byHand: readonly (readonly [string, string, RegExp | undefined])[] = [
  [
    'a nullable counter',
    `ALTER TABLE ${table} ADD COLUMN failure_count integer DEFAULT 0`,
    /column "failure_count": expected integer DEFAULT 0 NOT NULL, found integer DEFAULT 0$/m,
  ],
  [
    'a counter without default',
    `ALTER TABLE ${table} ADD COLUMN recovery_count integer NOT NULL`,
    /column "recovery_count": expected integer DEFAULT 0 NOT NULL, found integer NOT NULL$/m,
  ],
  [
    'a time with a default',
    `ALTER TABLE ${table} ADD COLUMN parked_at timestamptz(3) DEFAULT now()`,
    /column "parked_at": expected timestamp\(3\) with time zone, found timestamp\(3\) with time zone DEFAULT now\(\)$/m,
  ],
  [
    'a time without zone',
    `ALTER TABLE ${table} ADD COLUMN notification_at timestamp(3)`,
    /column "notification_at": expected timestamp\(3\) with time zone, found timestamp\(3\) without time zone$/m,
  ],
  [
    'a computed column',
    `ALTER TABLE ${table} ADD COLUMN terminal_policy text GENERATED ALWAYS AS (last_failure) STORED`,
    /column "terminal_policy": expected text, found text GENERATED DEFAULT last_failure$/m,
  ],
  [
    'a counter whose NOT NULL was never proven',
    `ALTER TABLE ${table} ADD COLUMN failure_count integer;
     INSERT INTO ${table} (id, execution_id, command_name, command_version, destination, topic,
       payload_json, dedupe_key, correlation_id, available_at)
     VALUES ('message-1', 'execution', 'command', 1, 'workers', 'topic', '{}', 'key', 'key', now());
     ALTER TABLE ${table} ALTER COLUMN failure_count SET DEFAULT 0,
       ADD CONSTRAINT counted NOT NULL failure_count NOT VALID`,
    /column "failure_count": expected no value that breaks NOT NULL, found counted without validation$/m,
  ],
  [
    'a check with the same name and another rule',
    `ALTER TABLE ${table} ADD COLUMN failure_count integer DEFAULT 0 NOT NULL
       CONSTRAINT netscript_command_outbox_failure_count_check CHECK (failure_count >= -1)`,
    /constraint "netscript_command_outbox_failure_count_check": expected CHECK \(\(failure_count >= 0\)\), found /,
  ],
  [
    'a check that the relay does not know',
    `ALTER TABLE ${table} ADD COLUMN failure_count integer DEFAULT 0 NOT NULL
       CONSTRAINT few_failures CHECK (failure_count < 2)`,
    /column "failure_count": expected no other constraint, found "few_failures" CHECK \(\(failure_count < 2\)\)$/m,
  ],
  [
    'an index with the same name and other columns',
    `CREATE INDEX command_outbox_delivery_due ON ${table} (id)`,
    /index "command_outbox_delivery_due": expected CREATE INDEX .+ WHERE .+, found CREATE INDEX .+ \(id\)$/m,
  ],
  [
    'a unique index on a new column',
    `ALTER TABLE ${table} ADD COLUMN terminal_policy text;
     CREATE UNIQUE INDEX one_policy ON ${table} (terminal_policy)`,
    /column "terminal_policy": expected no unique index, found "one_policy" CREATE UNIQUE INDEX /,
  ],
  [
    'equal definitions written in another way',
    `ALTER TABLE ${table} ADD COLUMN failure_count int4 DEFAULT '0' NOT NULL,
       ADD COLUMN parked_at timestamp(3) with time zone DEFAULT NULL;
     ALTER TABLE ${table} ADD CONSTRAINT not_negative CHECK (0 <= failure_count OR false) NOT VALID;
     ALTER TABLE ${table} DROP CONSTRAINT not_negative;
     ALTER TABLE ${table} ADD CONSTRAINT not_negative CHECK ((failure_count) >= (0)) NOT VALID;
     CREATE INDEX command_outbox_delivery_due ON ${table} USING btree
       (GREATEST(available_at, claim_until) ASC NULLS LAST, id) WITH (fillfactor = 80)
       WHERE ((published_at IS NULL AND terminal_at IS NULL) AND parked_at IS NULL);
     CREATE INDEX parked_rows ON ${table} (parked_at)`,
    undefined,
  ],
];

for (const [name, sql, problem] of byHand) {
  Deno.test({
    name: `the recovery migrations ${problem ? 'stop at' : 'accept'} ${name}`,
    ignore,
    async fn() {
      await using testDb = await createTestDatabase({ adminUrl: adminUrl!, prefix: 'sagas_hand' });
      await migrate(testDb.url, 1);
      await using client = createPostgresCommandClient({ connectionString: testDb.url });
      for (const statement of sql.split(';\n')) await client.root.$queryRawUnsafe(statement);
      const before = await describeOutbox(client);
      const journal = () =>
        client.root.$queryRawUnsafe<{ id: string }[]>(
          `SELECT id FROM "${nsSagasSpace.namespace}"."__ns_migrations" ORDER BY seq`,
        );

      if (!problem) {
        await migrate(testDb.url);
        const after = await describeOutbox(client);
        assertEquals(before.filter((line) => !after.includes(line)), []);
        assertEquals((await journal()).length, nsSagasMigrations.length);
        return;
      }
      const error = await assertRejects(() => migrate(testDb.url), Error);
      assertMatch(error.message, /^Migration ns_sagas.0002_outbox_recovery stopped. /);
      assertMatch(error.message, problem);
      assertMatch(error.message, /This migration has changed nothing\.$/);
      assertEquals(await describeOutbox(client), before);
      assertEquals((await journal()).length, 1);
    },
  });
}
