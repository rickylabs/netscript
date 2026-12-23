import { assert, assertEquals, assertRejects } from '@std/assert';
import { delay } from '@std/async';
import { defineDatabase, postgres } from '@netscript/database-drizzle-postgres';
import { createPostgresMigrationPort } from '@netscript/database-drizzle-postgres/migrations';
import { createTestDatabase } from '@netscript/database-drizzle-postgres/testing';
import {
  createPostgresCommandClient,
  type PostgresCommandClient,
  type PostgresCommandClientHandle,
  type TransactionClientPort,
} from '@netscript/database/commands/postgres';
import { createPluginService } from '@netscript/plugin/service';
import type { SagaCorrelationKey, SagaInstanceId } from '@netscript/plugin-sagas-core/domain';
import type { SagaTransitionCommitRequest } from '@netscript/plugin-sagas-core/ports';
import { createSagaRuntime } from '@netscript/plugin-sagas-core/runtime';
import { stderrTail } from '../../../../packages/plugin-sagas-core/tests/fixtures/transition-store/provider-process.ts';
import {
  createDrizzlePostgresSagaTransitionStore,
  nsSagasSpace,
} from '../../database/postgres/mod.ts';
import { router } from '../../services/src/router.ts';
import type {
  SagaServiceDatabaseClient,
  SagaServiceRuntime,
} from '../../services/src/routers/v1-types.ts';
import { createSagaPublisher } from '../../src/runtime/saga-publisher.ts';
import { applyPublishOrderEffect } from './fixtures/apply-publish-order-effect.ts';
import { publishOrderSaga } from './fixtures/publish-order-saga.ts';

const adminUrl = Deno.env.get('SAGA_PROCESS_DATABASE_URL') ??
  Deno.env.get('COMMAND_POSTGRES_URL') ??
  Deno.env.get('DRIZZLE_POSTGRES_URL');
const livePg = Boolean(adminUrl);

function refuseReadModel(): never {
  throw new Error('Publish conformance must not read the metadata projection');
}

const unusedReadModel: SagaServiceDatabaseClient = {
  sagaInstance: { findFirst: refuseReadModel, findMany: refuseReadModel, count: refuseReadModel },
  sagaExecutionHistory: { findMany: refuseReadModel, count: refuseReadModel },
};

async function serve() {
  const [dbUrl, readyFile, crashKey] = Deno.args;
  if (crashKey === '__startup_failure__') {
    await Deno.stderr.write(
      new TextEncoder().encode('discarded-prefix' + 'x'.repeat(9000) + 'startup-tail-sentinel'),
    );
    Deno.exit(87);
  }
  const dbDef = defineDatabase({
    targets: { main: postgres({ connection: dbUrl }) },
    spaces: { main: [nsSagasSpace] },
  });
  const db = await dbDef.connect();
  const store = createDrizzlePostgresSagaTransitionStore(db);
  const runtime = createSagaRuntime({ native: { store } });
  await runtime.register([publishOrderSaga]);
  await runtime.start();
  const boundary: SagaServiceRuntime = {
    async publish(message, options) {
      await runtime.publish({
        ...message,
        payload: message.payload ?? {},
        correlationKey: message.correlationKey as SagaCorrelationKey,
      }, options);
      // Kill the actual service after the physical transition/outbox commit and before HTTP
      // acceptance. No graceful stop, drain or in-memory store is involved in this boundary.
      if (message.idempotencyKey === crashKey) Deno.exit(86);
    },
  };
  const app = createPluginService(router, {
    auth: { public: true, reason: 'Isolated saga process conformance fixture' },
    name: 'saga-process-conformance',
    context: () => ({ db: unusedReadModel, sagaRuntime: boundary }),
  }).build();
  const server = Deno.serve({ hostname: '127.0.0.1', port: 0, onListen: () => {} }, app.fetch);
  await Deno.writeTextFile(
    readyFile + '.pending',
    JSON.stringify({ pid: Deno.pid, url: `http://127.0.0.1:${server.addr.port}` }),
  );
  await Deno.rename(readyFile + '.pending', readyFile);
  await server.finished;
}

interface OwnedFixture {
  readonly dbUrl: string;
  readonly db: Awaited<ReturnType<ReturnType<typeof defineDatabase>['connect']>>;
  readonly cmd: PostgresCommandClientHandle;
  readonly relayBridge: PostgresCommandClient & TransactionClientPort<PostgresCommandClient>;
  readonly temp: string;
}

async function ownedFixture(run: (fixture: OwnedFixture) => Promise<void>) {
  await using testDb = await createTestDatabase({
    adminUrl: adminUrl!,
    prefix: 'saga_publish',
  });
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
  const relayBridge: PostgresCommandClient & TransactionClientPort<PostgresCommandClient> = {
    $transaction: cmd.transactions.$transaction.bind(cmd.transactions),
    $queryRawUnsafe: cmd.root.$queryRawUnsafe.bind(cmd.root),
    async $executeRawUnsafe(sql: string, ...values: unknown[]): Promise<number> {
      await cmd.root.$queryRawUnsafe(sql, ...values);
      return 1;
    },
  };
  const temp = await Deno.makeTempDir();
  try {
    await run({ dbUrl: testDb.url, db, cmd, relayBridge, temp });
  } finally {
    await db.close();
    await Deno.remove(temp, { recursive: true });
  }
}

async function start(dbUrl: string, temp: string, crashKey = '') {
  const readyFile = `${temp}/${crypto.randomUUID()}.json`;
  const child = new Deno.Command(Deno.execPath(), {
    args: [
      'run',
      '--no-check',
      '--frozen',
      '--unstable-kv',
      '-A',
      new URL(import.meta.url).pathname,
      dbUrl,
      readyFile,
      crashKey,
    ],
    stdout: 'null',
    stderr: 'piped',
  }).spawn();
  const stderr = stderrTail(child.stderr);
  let exited = false;
  const status = child.status.then(async (value) => {
    exited = true;
    const tail = await stderr;
    console.error(`Saga child exit ${value.code}; stderr tail (at most 8 KiB):\n${tail}`);
    return value;
  });
  const stop = async () => {
    if (!exited) child.kill('SIGKILL');
    return await status;
  };
  try {
    for (let attempt = 0; attempt < 1200; attempt++) {
      if (exited) {
        throw new Error(
          `Saga service exited before listening (${
            (await status).code
          }); stderr tail:\n${await stderr}`,
        );
      }
      try {
        const ready = JSON.parse(await Deno.readTextFile(readyFile));
        assertEquals(ready.pid, child.pid);
        const publisher = createSagaPublisher({
          baseUrl: ready.url,
          readEnv: () => undefined,
          fetcher: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(5000) }),
        });
        return { publisher, pid: child.pid, status, stop };
      } catch (error) {
        if (!(error instanceof Deno.errors.NotFound)) throw error;
      }
      await delay(50);
    }
    await stop();
    throw new Error(
      `Saga service did not listen within the 60-second failure ceiling; stderr tail:\n${await stderr}`,
    );
  } catch (error) {
    await stop();
    throw error;
  }
}

function message(key: string, type: 'First' | 'Second') {
  return {
    type,
    payload: {},
    correlationKey: key as SagaCorrelationKey,
    idempotencyKey: `${key}:${type}`,
  };
}

function instance(key: string) {
  return `publish-order:${key}` as SagaInstanceId;
}

async function counts(cmd: PostgresCommandClientHandle) {
  const result: number[] = [];
  for (
    const table of [
      'saga_runtime_state',
      'saga_runtime_correlation',
      'saga_runtime_transition',
      'netscript_command_outbox',
      'saga_runtime_command_applied_key',
    ]
  ) {
    const rows = await cmd.root.$queryRawUnsafe<{ count: string | number | bigint }[]>(
      `SELECT count(*) AS count FROM ${table}`,
    );
    result.push(Number(rows[0].count));
  }
  return result;
}

function commands(cmd: PostgresCommandClientHandle) {
  return cmd.root.$queryRawUnsafe<{ id: string; payload_json: string; dedupe_key: string }[]>(
    'SELECT id,payload_json,dedupe_key FROM netscript_command_outbox ORDER BY id',
  );
}

const control = Deno.env.get('SAGA_PROCESS_NEGATIVE_CONTROL');

if (!import.meta.main) {
  Deno.test({
    name: 'startup failure retains bounded child stderr in the error and process evidence',
    ignore: !livePg,
    async fn() {
      await ownedFixture(async ({ dbUrl, temp }) => {
        const error = await assertRejects(
          () => start(dbUrl, temp, '__startup_failure__'),
          Error,
          'Saga service exited before listening (87)',
        );
        assert(error.message.includes('startup-tail-sentinel'));
        assert(!error.message.includes('discarded-prefix'));
      });
    },
  });

  Deno.test({
    name:
      'HTTP publish recovers commit-before-acceptance process crash without lost or duplicate worker intent',
    ignore: !livePg,
    async fn() {
      await ownedFixture(async ({ dbUrl, db, cmd, relayBridge, temp }) => {
        const first = await start(dbUrl, temp, 'restart:Second');
        const store = createDrizzlePostgresSagaTransitionStore(db);
        try {
          assertEquals(
            (await first.publisher.publish(message('restart', 'First'))).published,
            true,
          );
          assertEquals(
            (await first.publisher.publish(message('restart', 'Second'))).published,
            false,
          );
          const ceiling = new AbortController();
          const departure = await Promise.race([
            first.status,
            delay(10000, { signal: ceiling.signal }).then(() => {
              throw new Error('Service did not exit at the committed crash boundary');
            }),
          ]).finally(() => ceiling.abort());
          assertEquals(departure.code, 86);
          if (control === 'drop-outbox') {
            await cmd.root.$queryRawUnsafe('DELETE FROM netscript_command_outbox');
          }
          assertEquals(await counts(cmd), [1, 1, 2, 1, 2]);
          const before = await store.load(instance('restart'));
          assertEquals(before?.state, { status: 'ready', first: true, second: true });
          const intent = await commands(cmd);
          assertEquals(JSON.parse(intent[0].payload_json), { correlationKey: 'restart' });
          assertEquals(intent[0].id, intent[0].dedupe_key);
          if (control === 'forget-replay') {
            await cmd.root.$queryRawUnsafe('DELETE FROM saga_runtime_command_applied_key');
          }
          const second = await start(dbUrl, temp);
          try {
            assert(second.pid !== first.pid);
            assertEquals(
              (await second.publisher.publish(message('restart', 'Second'))).published,
              true,
            );
            assertEquals(
              (await second.publisher.publish(message('restart', 'First'))).published,
              true,
            );
            assertEquals(await store.load(instance('restart')), before);
            assertEquals(await commands(cmd), intent);
            assertEquals(await counts(cmd), [1, 1, 2, 1, 2]);
            await applyPublishOrderEffect(relayBridge, temp);
            // New correlation still progresses after restart; this is not a permanently stopped bus.
            assertEquals(
              (await second.publisher.publish(message('next', 'First'))).published,
              true,
            );
            assertEquals(
              (await second.publisher.publish(message('next', 'Second'))).published,
              true,
            );
            assertEquals(await counts(cmd), [2, 2, 4, 2, 4]);
          } finally {
            await second.stop();
          }
        } finally {
          await first.stop();
        }
      });
    },
  });

  Deno.test({
    name:
      'HTTP N+1 before N preserves state and physical stale-version commit rolls back every row',
    ignore: !livePg,
    async fn() {
      await ownedFixture(async ({ dbUrl, db, cmd, temp }) => {
        const service = await start(dbUrl, temp);
        const store = createDrizzlePostgresSagaTransitionStore(db);
        try {
          assertEquals(
            (await service.publisher.publish(message('order', 'Second'))).published,
            true,
          );
          const old = (await store.load(instance('order')))!;
          assertEquals(old.state, { status: 'waiting-first', first: false, second: true });
          assertEquals(await counts(cmd), [1, 1, 1, 0, 1]);
          if (control === 'drop-early') {
            await cmd.root.$queryRawUnsafe(
              "UPDATE saga_runtime_state SET envelope=jsonb_set(envelope,'{state,second}','false')",
            );
          }
          assertEquals(
            (await service.publisher.publish(message('order', 'First'))).published,
            true,
          );
          const before = (await store.load(instance('order')))!;
          assertEquals(before.state, { status: 'ready', first: true, second: true });
          const history = await store.transitions(instance('order'));
          assertEquals(history.map((row) => row.transition.message.type), ['Second', 'First']);
          assertEquals(await counts(cmd), [1, 1, 2, 1, 2]);
          assertEquals(
            (await service.publisher.publish(message('order', 'Second'))).published,
            true,
          );
          assertEquals(await store.load(instance('order')), before);
          const intents = await commands(cmd);
          const request: SagaTransitionCommitRequest = {
            expectedVersion: old.metadata.version,
            envelope: {
              ...old,
              metadata: { ...old.metadata, version: 2 },
              state: { corrupt: true },
            },
            correlation: {
              sagaId: publishOrderSaga.id,
              correlationKey: 'order' as SagaCorrelationKey,
              instanceId: instance('order'),
            },
            record: {
              ...history[1],
              transition: { ...history[1].transition, to: { corrupt: true } },
            },
            commands: [{
              id: 'stale-effect',
              executionId: 'stale-effect',
              commandName: 'saga.worker-job:publish-order',
              commandVersion: 1,
              destination: 'workers',
              topic: 'publish-order',
              payloadJson: '{}',
              dedupeKey: 'stale-effect',
              correlationId: 'order',
              availableAt: new Date(),
            }],
            appliedKeyHash: 'a'.repeat(64),
          };
          if (control === 'accept-stale') {
            await cmd.root.$queryRawUnsafe('UPDATE saga_runtime_state SET version=1');
            await cmd.root.$queryRawUnsafe('DELETE FROM saga_runtime_transition WHERE version=2');
          }
          await assertRejects(
            () => store.commitTransition(request),
            Error,
            'Atomic saga version mismatch',
          );
          assertEquals(await store.load(instance('order')), before);
          assertEquals(await store.transitions(instance('order')), history);
          assertEquals(await commands(cmd), intents);
          assertEquals(await counts(cmd), [1, 1, 2, 1, 2]);
          const keys = await cmd.root.$queryRawUnsafe<{ count: string | number | bigint }[]>(
            'SELECT count(*) AS count FROM saga_runtime_command_applied_key WHERE key_hash=$1',
            request.appliedKeyHash,
          );
          assertEquals(Number(keys[0].count), 0);
        } finally {
          await service.stop();
        }
      });
    },
  });
}

if (import.meta.main) await serve();
