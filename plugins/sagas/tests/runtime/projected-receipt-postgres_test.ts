import { assert, assertEquals } from '@std/assert';
import { defineDatabase, postgres } from '@netscript/database-drizzle-postgres';
import { createPostgresMigrationPort } from '@netscript/database-drizzle-postgres/migrations';
import { createTestDatabase } from '@netscript/database-drizzle-postgres/testing';
import {
  createPostgresCommandClient,
  createPostgresCommandOutboxRelayStore,
} from '@netscript/database/commands/postgres';
import {
  createDrizzlePostgresSagaProjection,
  createDrizzlePostgresSagaTransitionStore,
  nsSagasSpace,
} from '../../database/postgres/mod.ts';
import { createDrizzleSagaServiceDatabaseClient } from '../../services/src/drizzle-database-client.ts';
import { parseSagaInstanceReadModel } from '../../src/runtime/saga-instance-projection.ts';
import {
  RECEIPT_INSTANCE,
  RECEIPT_SAGA_ID,
  runProjectedReceiptFlow,
} from './fixtures/projected-receipt-flow.ts';

const adminUrl = Deno.env.get('COMMAND_POSTGRES_URL') ?? Deno.env.get('DRIZZLE_POSTGRES_URL');
const livePg = Boolean(adminUrl);

Deno.test({
  name:
    'issue 2390: real Drizzle PostgreSQL projected atomic saga worker relay and stream receipt across restarts',
  ignore: !livePg,
  async fn() {
    await using testDb = await createTestDatabase({ adminUrl: adminUrl!, prefix: 'receipt' });
    const migrator = createPostgresMigrationPort({
      target: 'main',
      connection: testDb.url,
      spaces: [nsSagasSpace],
    });
    try {
      const plan = await migrator.plan('main');
      await migrator.apply(plan);
    } finally {
      await migrator[Symbol.asyncDispose]();
    }
    const dbDef = defineDatabase({
      targets: { main: postgres({ connection: testDb.url }) },
      spaces: { main: [nsSagasSpace] },
    });
    const db = await dbDef.connect();
    await using cmd = createPostgresCommandClient({
      connectionString: testDb.url,
      searchPath: 'ns_sagas',
    });
    try {
      const projection = createDrizzlePostgresSagaProjection(db.spaces.ns_sagas);
      const queryClient = createDrizzleSagaServiceDatabaseClient(db.spaces.ns_sagas);

      await runProjectedReceiptFlow({
        openStore: () => createDrizzlePostgresSagaTransitionStore(db),
        readCanonical: () => createDrizzlePostgresSagaTransitionStore(db).load(RECEIPT_INSTANCE),
        projection,
        readProjection: async () => {
          const row = await projection.findById(RECEIPT_SAGA_ID, RECEIPT_INSTANCE);
          if (!row) return undefined;
          assertEquals(row.status, 'running');
          return parseSagaInstanceReadModel(row.state);
        },
        serviceContext: {
          db: {
            sagaInstance: {
              findFirst: (args) => queryClient.sagaInstance.findFirst(args),
              findMany: () => Promise.reject(new Error('Single-instance GET must not scan')),
              count: () => Promise.reject(new Error('Single-instance GET must not count')),
            },
            sagaExecutionHistory: {
              findMany: () => Promise.resolve([]),
              count: () => Promise.resolve(0),
            },
          },
          useKvProjection: false,
        },
        relayStore: createPostgresCommandOutboxRelayStore(cmd.transactions, {
          transactionTimeoutMs: 5000,
        }),
        assertCommands: async (expected) => {
          const rows = await cmd.root.$queryRawUnsafe<{ count: string | number | bigint }[]>(
            'SELECT count(*) AS count FROM netscript_command_outbox',
          );
          assertEquals(Number(rows[0].count), expected);
        },
      });

      const [transitions, appliedKeys] = await Promise.all([
        cmd.root.$queryRawUnsafe<{ count: string | number | bigint }[]>(
          'SELECT count(*) AS count FROM saga_runtime_transition',
        ),
        cmd.root.$queryRawUnsafe<{ count: string | number | bigint }[]>(
          'SELECT count(*) AS count FROM saga_runtime_command_applied_key',
        ),
      ]);
      assertEquals(Number(transitions[0].count), 2);
      assertEquals(Number(appliedKeys[0].count), 2);
      const outboxes = await cmd.root.$queryRawUnsafe<{
        published_at: Date | null;
        acceptance_identity: string | null;
        attempt_count: number;
      }[]>(
        'SELECT published_at, acceptance_identity, attempt_count FROM netscript_command_outbox LIMIT 1',
      );
      const outbox = outboxes[0];
      assert(outbox);
      assert(outbox.published_at instanceof Date);
      assert(outbox.acceptance_identity);
      assertEquals(outbox.attempt_count, 1);
    } finally {
      await db.close();
    }
  },
});
