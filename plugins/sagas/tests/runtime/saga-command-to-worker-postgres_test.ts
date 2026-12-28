/** A saga command from PostgreSQL to one finished job, over every real boundary. @module */
import { assertEquals } from '@std/assert';
import { delay } from '@std/async';
import { z } from 'zod';
import { closeKv, DenoKvAdapter, getRawKv } from '@netscript/kv';
import { KvDeadLetterStore } from '@netscript/queue/adapters/kv-dead-letter-store';
import { defineDatabase, postgres } from '@netscript/database-drizzle-postgres';
import { createPostgresMigrationPort } from '@netscript/database-drizzle-postgres/migrations';
import { createTestDatabase } from '@netscript/database-drizzle-postgres/testing';
import {
  createPostgresCommandClient,
  createPostgresCommandOutboxRelayStore,
} from '@netscript/database/commands/postgres';
import { defineSaga } from '@netscript/plugin-sagas-core';
import type { SagaCorrelationKey } from '@netscript/plugin-sagas-core/domain';
import { workerJobEffect } from '@netscript/plugin-sagas-core/integration/workers';
import { defineJob } from '@netscript/plugin-workers-core';
import {
  createWorkerCommandClient,
  createWorkerCommandOutboxSink,
} from '@netscript/plugin-workers-core/integration/commands';
import { KvJobRegistry, KvTaskRegistry } from '@netscript/plugin-workers-core/registry';
import { KvExecutionState } from '@netscript/plugin-workers-core/state';
import { KvWorkerIdempotencyStore } from '@netscript/plugin-workers-core/stores';
import { runCommandRelay } from '@netscript/service/commands/relay';
import { createServiceClient } from '../../../../packages/sdk/src/client/mod.ts';
import { SagaEngine } from '../../../../packages/plugin-sagas-core/src/runtime/saga-engine.ts';
import { createWorkersContract } from '../../../workers/contracts/v1/mod.ts';
import { type RunningService, startWorkersService } from '../../../workers/services/mod.ts';
import { getJobQueue, getTaskQueue } from '../../../workers/services/src/routers/router-context.ts';
import { Worker } from '../../../workers/worker/worker.ts';
import {
  createDrizzlePostgresSagaTransitionStore,
  nsSagasSpace,
} from '../../database/postgres/mod.ts';

const adminUrl = Deno.env.get('COMMAND_POSTGRES_URL') ?? Deno.env.get('DRIZZLE_POSTGRES_URL');
const correlationKey = 'invoice-1' as SagaCorrelationKey;

const job = defineJob('send-invoice').payload(z.object({ invoice: z.number() }))
  .handler(() => ({ success: true })).build();
const saga = defineSaga('billing').durableWorkerCommands().state({ sent: false })
  .on('invoice.due', (instance) => {
    instance.state = { sent: true };
    return [workerJobEffect(job, { invoice: 1 }, { destination: 'workers', topic: 'send' })];
  }).build();

/** Commit one saga transition whose only effect is a command in the outbox of `ns_sagas`. */
async function commitSagaCommand(url: string): Promise<void> {
  const migrator = createPostgresMigrationPort({
    target: 'main',
    connection: url,
    spaces: [nsSagasSpace],
  });
  try {
    await migrator.apply(await migrator.plan('main'));
  } finally {
    await migrator[Symbol.asyncDispose]();
  }
  const db = await defineDatabase({
    targets: { main: postgres({ connection: url }) },
    spaces: { main: [nsSagasSpace] },
  }).connect();
  try {
    const engine = new SagaEngine({ store: createDrizzlePostgresSagaTransitionStore(db) });
    engine.register([saga]);
    await engine.start();
    await engine.handle({
      type: 'invoice.due',
      payload: {},
      correlationKey,
      idempotencyKey: 'due-1',
    });
    await engine.stop();
  } finally {
    await db.close();
  }
}

/** Adopt a database whose outbox Prisma created and that still holds one open command. */
async function adoptPrismaOutbox(url: string): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: 'saga-adopt-' });
  try {
    await using client = createPostgresCommandClient({ connectionString: url });
    const queries = [
      `CREATE TABLE "public"."netscript_command_outbox" (
        "id" text PRIMARY KEY, "execution_id" text NOT NULL, "command_name" text NOT NULL,
        "command_version" integer NOT NULL, "destination" text NOT NULL, "topic" text NOT NULL,
        "payload_json" text NOT NULL, "dedupe_key" text NOT NULL, "correlation_id" text NOT NULL,
        "traceparent" text, "tracestate" text, "available_at" timestamptz(3) NOT NULL,
        "attempt_count" integer DEFAULT 0 NOT NULL, "claim_token" text,
        "claim_until" timestamptz(3), "published_at" timestamptz(3),
        "terminal_at" timestamptz(3), "last_failure" text,
        "acceptance_identity" varchar(256), "accepted_at" timestamptz(3)
      )`,
      `INSERT INTO "public"."netscript_command_outbox" (id, execution_id, command_name,
        command_version, destination, topic, payload_json, dedupe_key, correlation_id, available_at)
       VALUES ('message-1', 'billing:invoice-1', 'billing', 1, 'workers', 'send',
        '{"invoice":1}', 'billing:invoice-1:1', '${correlationKey}', now() - interval '1 day')`,
    ];
    for (const query of queries) await client.root.$queryRawUnsafe(query);

    const schemaDir = `${root}/database/postgres/schema`;
    await Deno.mkdir(schemaDir, { recursive: true });
    await Deno.writeTextFile(
      `${root}/appsettings.json`,
      JSON.stringify({
        NetScript: {
          Name: 'billing',
          Version: '1.0.0',
          PrimaryDatabase: 'main',
          Databases: { main: { Engine: 'Postgres', Mode: 'Container', DatabaseName: 'billing' } },
        },
      }),
    );
    await Deno.writeTextFile(
      `${schemaDir}/app.prisma`,
      'model Customer {\n  id String @id\n  @@map("customers")\n}\n',
    );
    await client.root.$queryRawUnsafe('CREATE TABLE "public"."customers" ("id" text PRIMARY KEY)');

    const cli = new URL('../../../../packages/cli/bin/netscript.ts', import.meta.url).href;
    const { code, stdout, stderr } = await new Deno.Command(Deno.execPath(), {
      args: ['run', '-A', '--unstable-kv', cli, 'db', 'adopt', '--project-root', root]
        .concat(['--url', url, '--yes', '--json']),
    }).output();
    const decoder = new TextDecoder();
    assertEquals(code, 0, decoder.decode(stdout) + decoder.decode(stderr));
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

async function until<T>(read: () => Promise<T | undefined>): Promise<T> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const value = await read();
    if (value !== undefined) return value;
    await delay(20);
  }
  throw new Error('The expected state did not appear in time');
}

function setEnv(values: Readonly<Record<string, string>>): () => void {
  const previous = Object.keys(values).map((key) => [key, Deno.env.get(key)] as const);
  for (const [key, value] of Object.entries(values)) Deno.env.set(key, value);
  return () => {
    for (const [key, value] of previous) {
      if (value === undefined) Deno.env.delete(key);
      else Deno.env.set(key, value);
    }
  };
}

const sources = [
  ['a saga command from ns_sagas', commitSagaCommand],
  ['a command from an adopted Prisma outbox', adoptPrismaOutbox],
] as const;

for (const [name, prepare] of sources) {
  Deno.test({
    name: `${name} runs one job, also when the relay sends it twice`,
    ignore: adminUrl === undefined,
    // The workers service keeps its queue and stream clients open for the life of its process.
    sanitizeOps: false,
    sanitizeResources: false,
    async fn() {
      await using testDb = await createTestDatabase({ adminUrl: adminUrl!, prefix: 'saga_worker' });
      await prepare(testDb.url);

      // The service and the worker share each queue object, so that memory is enough.
      const restoreKv = setEnv({ services__kv__sqlite__0: ':memory:' });
      let restoreDiscovery = () => {};
      let service: RunningService | undefined;
      let proxy: Deno.HttpServer<Deno.NetAddr> | undefined;
      let worker: Worker | undefined;
      let working: Promise<void> | undefined;
      const relayHost = new AbortController();
      let relaying: Promise<void> | undefined;
      try {
        const native = await getRawKv();
        const kv = new DenoKvAdapter(native);
        const jobs = new KvJobRegistry({ kv });
        await jobs.registerJob({ id: job.id, name: 'Send invoice', entrypoint: './send.ts' });

        service = await startWorkersService(
          {
            db: { getClient: () => Promise.reject(new Error('unexpected database access')) },
            contracts: {},
            kv: {},
            logger: {},
            env: {},
          },
          {
            auth: { public: true, reason: 'Loopback fixture' },
            serve: { hostname: '127.0.0.1', port: 0, handleSignals: false },
          },
        );
        // The workers service takes the first command, but the proxy in front loses the answer.
        const upstream = `http://127.0.0.1:${service.addr.port}`;
        const answers: { runId: string; acceptedAt: string }[] = [];
        proxy = Deno.serve({ hostname: '127.0.0.1', port: 0, onListen: () => {} }, async (from) => {
          const { pathname, search } = new URL(from.url);
          const answer = await fetch(new Request(`${upstream}${pathname}${search}`, from));
          if (!pathname.endsWith('triggerJob')) return answer;
          const text = await answer.text();
          answers.push(JSON.parse(text).json);
          if (answers.length === 1) return new Response('upstream lost', { status: 503 });
          return new Response(text, answer);
        });
        restoreDiscovery = setEnv({
          services__workers__http__0: `http://127.0.0.1:${proxy.addr.port}`,
        });
        const workers = createServiceClient({
          contract: createWorkersContract<{ 'send-invoice': { invoice: number } }>(),
          serviceName: 'workers',
          routerName: 'workers',
        });

        const payloads: unknown[] = [];
        worker = new Worker({
          workerId: 'saga-worker',
          queue: getJobQueue(),
          taskQueue: getTaskQueue(),
          registry: {
            get: async (id) => {
              const registered = await jobs.get(id);
              return registered && {
                ...registered,
                handler: ({ payload }) => {
                  payloads.push(payload);
                  return { success: true };
                },
              };
            },
          },
          taskRegistry: new KvTaskRegistry({ kv }),
          taskExecutor: { execute: () => Promise.reject(new Error('unexpected task')) },
          executionState: new KvExecutionState({ kv, workerId: 'saga-worker' }),
          idempotency: new KvWorkerIdempotencyStore({ kv }),
          deadLetters: new KvDeadLetterStore({ queueName: 'job-failures', denoKv: native }),
        });
        working = worker.start();

        // The connection has no search_path: the store names the schema of the saga tables.
        await using commands = createPostgresCommandClient({ connectionString: testDb.url });
        const sink = createWorkerCommandOutboxSink({
          id: 'workers',
          targets: new Map([['send', { kind: 'job' as const, id: job.id }]]),
          workers: createWorkerCommandClient(workers),
        });
        relaying = runCommandRelay({
          store: createPostgresCommandOutboxRelayStore(commands.transactions, {
            transactionTimeoutMs: 5_000,
            schema: nsSagasSpace.namespace,
            recovery: true,
            root: commands.root,
          }),
          sinks: new Map([[sink.id, sink]]),
          signal: relayHost.signal,
          leaseMs: 2_000,
          retentionConfigured: true,
        });

        const settled = await until(async () => {
          const [row] = await commands.root.$queryRawUnsafe<
            { identity: string; accepted_at: Date; attempts: number; failures: number }[]
          >(
            `SELECT acceptance_identity AS identity, accepted_at, attempt_count AS attempts,
               failure_count AS failures
           FROM "${nsSagasSpace.namespace}".netscript_command_outbox
           WHERE published_at IS NOT NULL`,
          );
          return row;
        });
        assertEquals(answers.length, 2);
        assertEquals(answers[1], answers[0]);
        assertEquals(settled, {
          identity: answers[0].runId,
          accepted_at: new Date(answers[0].acceptedAt),
          attempts: 2,
          failures: 0,
        });

        const execution = await until(async () => {
          const found = await jobs.findExecution(settled.identity);
          return found?.completedAt ? found : undefined;
        });
        assertEquals([execution.correlationId, execution.payload], [correlationKey, {
          invoice: 1,
        }]);
        const overHttp = await workers.getExecution({
          jobId: job.id,
          executionId: settled.identity,
        });
        assertEquals([overHttp.executionId, overHttp.status], [settled.identity, 'completed']);

        // A later job has to leave the queue behind any second message of the command.
        const last = await workers.triggerJob({ id: job.id, payload: { invoice: 2 } });
        await until(async () => (await jobs.findExecution(last.runId))?.completedAt ?? undefined);
        assertEquals(payloads, [{ invoice: 1 }, { invoice: 2 }]);
        const listed = await new KvExecutionState({ kv }).listByJob(job.id);
        assertEquals(listed.map(({ id }) => id).sort(), [settled.identity, last.runId].sort());
      } finally {
        relayHost.abort();
        await relaying;
        await worker?.stop();
        await working;
        await proxy?.shutdown();
        await service?.stop();
        await getJobQueue().stop();
        await getTaskQueue().stop();
        await closeKv();
        restoreDiscovery();
        restoreKv();
      }
    },
  });
}
