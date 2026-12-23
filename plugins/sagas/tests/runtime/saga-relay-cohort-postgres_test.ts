import { assert, assertEquals, assertRejects } from '@std/assert';
import { z } from 'zod';
import { DurableStreamTestServer } from 'npm:@durable-streams/server@0.3.9';
import { DenoKvAdapter } from '@netscript/kv';
import { defineDatabase, postgres } from '@netscript/database-drizzle-postgres';
import { createPostgresMigrationPort } from '@netscript/database-drizzle-postgres/migrations';
import { createTestDatabase } from '@netscript/database-drizzle-postgres/testing';
import {
  createPostgresCommandClient,
  createPostgresCommandOutboxRelayStore,
} from '@netscript/database/commands/postgres';
import type { CommandOutboxRelayStore } from '@netscript/database/commands';
import { defineSaga, sagaComplete } from '@netscript/plugin-sagas-core';
import type { SagaCorrelationKey, SagaInstanceId } from '@netscript/plugin-sagas-core/domain';
import { workerJobEffect } from '@netscript/plugin-sagas-core/integration/workers';
import {
  publishSagaOrThrow,
  type SagaPublisherPort,
} from '@netscript/plugin-sagas-core/integration/publisher';
import { defineJob } from '@netscript/plugin-workers-core';
import type { JobDefinition } from '@netscript/plugin-workers-core/runtime';
import {
  createWorkerCommandOutboxSink,
  type WorkerJobCommandRequest,
} from '@netscript/plugin-workers-core/integration/commands';
import { KvExecutionState } from '@netscript/plugin-workers-core/state';
import { KvWorkerIdempotencyStore } from '@netscript/plugin-workers-core/stores';
import {
  createStreamMutationHook,
  createWorkersStreamProducer,
  WorkerExecutionSchema,
  workersStreamSchema,
} from '@netscript/plugin-workers-core/streams';
import { createDurableStream } from '@netscript/plugin-streams-core';
import { createCommandOutboxRelay } from '@netscript/service/commands/relay';
import { SagaEngine } from '../../../../packages/plugin-sagas-core/src/runtime/saga-engine.ts';
import { SagaBusBridge } from '../../../../packages/plugin-sagas-core/src/adapters/saga-bus-bridge.ts';
import {
  assertAtomicTransitionConformance,
  transitionRequest,
} from '../../../../packages/plugin-sagas-core/tests/transition-conformance.ts';
import {
  assertCompensationRetry,
  COMPENSATION_RETRY_STATUSES,
  type CompensationFault,
  type CompensationTestStore,
} from '../../../../packages/plugin-sagas-core/tests/fixtures/compensation-retry.ts';
import { processWorkerJob } from '../../../workers/worker/job-dispatcher.ts';
import { createWorkerPool } from '../../../workers/worker/job-runner-pool.ts';
import type { WorkerDispatchContext } from '../../../workers/worker/worker-options.ts';
import {
  createDrizzlePostgresSagaTransitionStore,
  nsSagasSpace,
} from '../../database/postgres/mod.ts';

const adminUrl = Deno.env.get('COMMAND_POSTGRES_URL') ?? Deno.env.get('DRIZZLE_POSTGRES_URL');
const livePg = Boolean(adminUrl);

const TABLES = [
  'saga_runtime_command_applied_key',
  'netscript_command_outbox',
  'saga_runtime_transition',
  'saga_runtime_correlation',
  'saga_runtime_state',
] as const;

async function withSagasPostgresFixture<T>(
  run: (ctx: {
    readonly url: string;
    readonly db: Awaited<ReturnType<ReturnType<typeof defineDatabase>['connect']>>;
    readonly cmd: ReturnType<typeof createPostgresCommandClient>;
    readonly counts: () => Promise<number[]>;
    readonly reset: () => Promise<void>;
  }) => Promise<T>,
): Promise<T> {
  await using testDb = await createTestDatabase({ adminUrl: adminUrl!, prefix: 'sagas_cohort' });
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
  const counts = async () => {
    const out: number[] = [];
    for (const table of TABLES) {
      const rows = await cmd.root.$queryRawUnsafe<{ count: string | number | bigint }[]>(
        `SELECT count(*) AS count FROM ${table}`,
      );
      out.push(Number(rows[0].count));
    }
    return out;
  };
  const reset = async () => {
    for (const table of TABLES) {
      await cmd.root.$queryRawUnsafe(`DELETE FROM ${table}`);
    }
    await cmd.root.$queryRawUnsafe(
      'CREATE TABLE IF NOT EXISTS consumer_worker_application (command_key text PRIMARY KEY, run_id text NOT NULL, accepted_at timestamptz(3) NOT NULL)',
    );
    await cmd.root.$queryRawUnsafe('DELETE FROM consumer_worker_application');
  };
  try {
    return await run({ url: testDb.url, db, cmd, counts, reset });
  } finally {
    await db.close();
  }
}

Deno.test({
  name:
    'PostgreSQL Drizzle ns_sagas atomic transition conformance, per-seam rollback, and compensation retries',
  ignore: !livePg,
  async fn() {
    await withSagasPostgresFixture(async ({ db, counts, reset }) => {
      await reset();
      const store = createDrizzlePostgresSagaTransitionStore(db);
      await assertAtomicTransitionConformance(store);
      assertEquals(await counts(), [2, 2, 2, 1, 1]);
      assertEquals(
        (await store.transitions(transitionRequest().correlation.instanceId)).length,
        2,
      );

      // Per-seam rollback: aborting inside withSpaces after all 5 ns_sagas writes rolls back every table.
      await reset();
      let injectedRollback = false;
      const failingDb = {
        spaces: db.spaces,
        withSpaces: (
          selectedSpaces: readonly unknown[],
          fn: (handles: Readonly<Record<string, unknown>>) => Promise<unknown>,
          options?: { readonly signal?: AbortSignal; readonly operationName?: string },
        ) =>
          db.withSpaces(selectedSpaces as never, async (handles) => {
            await fn(handles as Readonly<Record<string, unknown>>);
            injectedRollback = true;
            throw new Error('injected rollback after all 5 ns_sagas writes');
          }, options),
      };
      const failingStore = createDrizzlePostgresSagaTransitionStore(failingDb as never);
      await assertRejects(
        () => failingStore.commitTransition(transitionRequest()),
        Error,
      );
      assert(injectedRollback);
      assertEquals(await counts(), [0, 0, 0, 0, 0]);
      // Retrying the exact same inbound identity succeeds cleanly after rollback!
      assertEquals(await store.commitTransition(transitionRequest()), { committed: true });
      assertEquals(await counts(), [1, 1, 1, 1, 1]);

      // Compensation retry conformance across before-commit and after-commit faults and all statuses.
      for (
        const fault of [
          'before-commit',
          'after-commit',
        ] as const satisfies readonly CompensationFault[]
      ) {
        for (const status of COMPENSATION_RETRY_STATUSES) {
          await reset();
          let armed = false;
          let faults = 0;
          const open = (): CompensationTestStore => {
            const wrappedDb = fault === 'before-commit'
              ? {
                spaces: db.spaces,
                withSpaces: async (
                  selectedSpaces: readonly unknown[],
                  fn: (handles: Readonly<Record<string, unknown>>) => Promise<unknown>,
                  options?: { readonly signal?: AbortSignal; readonly operationName?: string },
                ) => {
                  const injectedError = new Error('injected compensation persistence failure');
                  let threwInjected = false;
                  try {
                    return await db.withSpaces(selectedSpaces as never, async (handles) => {
                      const res = await fn(handles as Readonly<Record<string, unknown>>);
                      if (armed) {
                        armed = false;
                        faults++;
                        threwInjected = true;
                        throw injectedError;
                      }
                      return res;
                    }, options);
                  } catch (error) {
                    if (threwInjected) throw injectedError;
                    throw error;
                  }
                },
              }
              : db;
            const canonical = createDrizzlePostgresSagaTransitionStore(wrappedDb as never);
            return new Proxy(canonical, {
              get(target, key) {
                if (key === 'commitTransition') {
                  return async (...args: Parameters<CompensationTestStore['commitTransition']>) => {
                    const result = await target.commitTransition(...args);
                    if (armed && fault === 'after-commit') {
                      assertEquals(result.committed, true);
                      armed = false;
                      faults++;
                      throw new Error('injected compensation persistence failure');
                    }
                    return result;
                  };
                }
                const member = Reflect.get(target, key);
                return typeof member === 'function' ? member.bind(target) : member;
              },
            });
          };
          await assertCompensationRetry({
            store: open(),
            status,
            fault,
            armFault() {
              armed = true;
            },
            faultCount() {
              return faults;
            },
            reopen() {
              return Promise.resolve(open());
            },
          });
          assertEquals(await counts(), [1, 0, 2, 1, 1]);
        }
      }
    });
  },
});

const schema = z.object({ documentId: z.string() });
const job = defineJob('document-job').payload(schema).handler(() => ({ success: true })).build();
const definition = defineSaga('document').durableWorkerCommands().state({ count: 0 })
  .on('start', (saga) => {
    saga.state = { count: saga.state.count + 1 };
    return [
      workerJobEffect(job, { documentId: 'one' }, { destination: 'workers', topic: 'document' }),
    ];
  }).build();
const instanceId = 'document:one' as SagaInstanceId;
const message = {
  type: 'start',
  payload: {},
  correlationKey: 'one' as SagaCorrelationKey,
  idempotencyKey: 'inbound-one',
  traceparent: '00-0123456789abcdef0123456789abcdef-0123456789abcdef-01',
  tracestate: 'tenant=value',
};
const acceptedAt = new Date('2026-01-01T00:00:00Z');

Deno.test({
  name:
    'saga command restart, acceptance crash, lease ownership, and worker stream recovery on Drizzle ns_sagas',
  ignore: !livePg,
  async fn() {
    await withSagasPostgresFixture(async ({ db, cmd, counts, reset }) => {
      let now = new Date();
      let generation = 0;
      const requests: WorkerJobCommandRequest[] = [];
      const rawRelay = () =>
        createPostgresCommandOutboxRelayStore(cmd.transactions, { transactionTimeoutMs: 5000 });
      const apply = async (request: WorkerJobCommandRequest) => {
        requests.push(request);
        assertEquals(request.jobId, job.id);
        assertEquals(schema.parse(request.payload), { documentId: 'one' });
        const rows = await cmd.root.$queryRawUnsafe<{ run_id: string; accepted_at: Date }[]>(
          'INSERT INTO consumer_worker_application (command_key,run_id,accepted_at) VALUES ($1,$2,$3) ON CONFLICT(command_key) DO UPDATE SET command_key=EXCLUDED.command_key RETURNING run_id,accepted_at',
          request.idempotencyKey,
          crypto.randomUUID(),
          acceptedAt,
        );
        return { jobId: job.id, runId: rows[0].run_id, acceptedAt: rows[0].accepted_at };
      };
      const sink = (trigger: (request: WorkerJobCommandRequest) => Promise<unknown> = apply) =>
        createWorkerCommandOutboxSink({
          id: 'workers',
          targets: new Map([['document', { kind: 'job' as const, id: job.id }]]),
          workers: {
            triggerJob: trigger,
            triggerTask: () => Promise.reject(new Error('unexpected task')),
          },
        });
      const relay = (store: CommandOutboxRelayStore, workerSink = sink()) =>
        createCommandOutboxRelay({
          store,
          sinks: new Map([['workers', workerSink]]),
          clock: { now: () => new Date(now) },
          ids: { next: () => `generation-${++generation}` },
          batchSize: 1,
          concurrency: 1,
          leaseMs: 100,
          maxAttempts: 5,
          maxRetryDelayMs: 1000,
          classify: () => 'unavailable',
          retryAt: (_attempt, instant) => new Date(instant.getTime() + 1),
        });
      const produce = async () => {
        const store = createDrizzlePostgresSagaTransitionStore(db);
        const engine = new SagaEngine({ store });
        engine.register([definition]);
        await engine.start();
        const result = await engine.handle(message);
        await engine.stop();
        assertEquals(result[0].state.count, 1);
        assertEquals((await store.load(instanceId))?.metadata.version, 1);
        const rows = await cmd.root.$queryRawUnsafe<
          {
            id: string;
            dedupe_key: string;
            correlation_id: string;
            traceparent: string;
            tracestate: string;
          }[]
        >('SELECT id,dedupe_key,correlation_id,traceparent,tracestate FROM netscript_command_outbox');
        assertEquals(rows.length, 1);
        assertEquals(rows[0].id, rows[0].dedupe_key);
        assertEquals(rows[0].correlation_id, 'one');
        assertEquals(rows[0].traceparent, message.traceparent);
        assertEquals(rows[0].tracestate, message.tracestate);
        return rows[0];
      };
      const outboxRow = async () =>
        (await cmd.root.$queryRawUnsafe<
          {
            published_at: Date | null;
            acceptance_identity: string | null;
            accepted_at: Date | null;
            claim_token: string | null;
            attempt_count: number;
            last_failure: string | null;
          }[]
        >(
          'SELECT published_at,acceptance_identity,accepted_at,claim_token,attempt_count,last_failure FROM netscript_command_outbox',
        ))[0];

      // 1. Restart + acceptance crash with C5 checked relay & worker sink.
      await reset();
      const refused = defineSaga('document').durableWorkerCommands().state({ count: 0 })
        .on('start', () => {
          return [
            // @ts-expect-error The selected job requires a string documentId.
            workerJobEffect(job, { documentId: 42 }, { destination: 'workers', topic: 'document' }),
          ];
        }).build();
      const invalidEngine = new SagaEngine({
        store: createDrizzlePostgresSagaTransitionStore(db),
      });
      invalidEngine.register([refused]);
      await invalidEngine.start();
      await assertRejects(() => invalidEngine.handle(message));
      await invalidEngine.stop();
      assertEquals(await counts(), [0, 0, 0, 0, 0]);

      const intent = await produce();
      assertEquals(requests.length, 0);
      const restarted = new SagaEngine({ store: createDrizzlePostgresSagaTransitionStore(db) });
      restarted.register([definition]);
      await restarted.start();
      await restarted.handle(message);
      await restarted.stop();
      assertEquals((await counts())[1], 1);

      const actual = rawRelay();
      let settlements = 0;
      const crashing: CommandOutboxRelayStore = {
        claim: actual.claim.bind(actual),
        release: actual.release.bind(actual),
        markPublished() {
          settlements++;
          return Promise.reject(new Error('crash after checked acceptance'));
        },
      };
      const interrupted = relay(crashing);
      now = new Date(now.getTime() + 1000);
      await assertRejects(() => interrupted.drainOnce());
      await interrupted.stop();
      assertEquals(settlements, 1);
      assertEquals(requests.length, 1);
      assertEquals((await outboxRow()).published_at, null);
      assert((await outboxRow()).claim_token);

      now = new Date(now.getTime() + 101);
      const recovered = relay(rawRelay());
      assertEquals(await recovered.drainOnce(), 1);
      await recovered.stop();
      assertEquals(requests.length, 2);
      assertEquals(requests.map((r) => r.idempotencyKey), [intent.id, intent.id]);
      const appCount = await cmd.root.$queryRawUnsafe<{ count: string | number | bigint }[]>(
        'SELECT count(*) AS count FROM consumer_worker_application',
      );
      assertEquals(Number(appCount[0].count), 1);
      const persisted = await outboxRow();
      assert(persisted.published_at instanceof Date);
      assert(persisted.acceptance_identity);
      assertEquals(persisted.accepted_at, acceptedAt);
      assertEquals(persisted.attempt_count, 2);

      // 2. Lease ownership, malformed receipt retry, target mismatch, and shutdown drain.
      await reset();
      requests.length = 0;
      await produce();
      now = new Date(now.getTime() + 1000);
      const leased = await actual.claim({ limit: 1, leaseMs: 100, now, claimToken: 'first' });
      assertEquals(leased.length, 1);
      now = new Date(now.getTime() + 101);
      const second = await actual.claim({ limit: 1, leaseMs: 100, now, claimToken: 'second' });
      assertEquals(second.length, 1);
      assertEquals(second[0].id, leased[0].id);
      assertEquals(
        await actual.markPublished({
          id: leased[0].id,
          claimToken: leased[0].claimToken,
          publishedAt: now,
          acceptance: { identity: 'stale', acceptedAt },
        }),
        false,
      );
      assertEquals(
        await actual.release({
          id: second[0].id,
          claimToken: second[0].claimToken,
          now,
          failure: 'unavailable',
          disposition: 'retry',
          retryAt: new Date(now.getTime() + 1),
        }),
        true,
      );
      now = new Date(now.getTime() + 2);
      const unchecked = relay(
        actual,
        sink((req) => {
          requests.push(req);
          return Promise.resolve({ queued: true });
        }),
      );
      assertEquals(await unchecked.drainOnce(), 0);
      await unchecked.stop();
      assertEquals((await outboxRow()).published_at, null);
      assertEquals((await outboxRow()).last_failure, 'invalid_response');
      assertEquals((await outboxRow()).acceptance_identity, null);
      now = new Date(now.getTime() + 2);
      const checkedRetry = relay(actual);
      assertEquals(await checkedRetry.drainOnce(), 1);
      await checkedRetry.stop();
      assert((await outboxRow()).acceptance_identity);

      await reset();
      requests.length = 0;
      await produce();
      now = new Date(now.getTime() + 1000);
      const mismatched = relay(
        rawRelay(),
        sink(() =>
          Promise.resolve({ jobId: 'another-definition', runId: 'unchecked', acceptedAt })
        ),
      );
      assertEquals(await mismatched.drainOnce(), 0);
      await mismatched.stop();
      assertEquals((await outboxRow()).acceptance_identity, null);
      assertEquals((await outboxRow()).published_at, null);
      now = new Date(now.getTime() + 2);
      const targetRetry = relay(rawRelay());
      assertEquals(await targetRetry.drainOnce(), 1);
      await targetRetry.stop();

      await reset();
      requests.length = 0;
      await produce();
      now = new Date(now.getTime() + 1000);
      const entered = Promise.withResolvers<void>();
      const releaseDrain = Promise.withResolvers<void>();
      const active = relay(
        rawRelay(),
        sink(async (req) => {
          entered.resolve();
          await releaseDrain.promise;
          return await apply(req);
        }),
      );
      const draining = active.drainOnce();
      await entered.promise;
      let stopped = false;
      const stopping = active.stop().then(() => {
        stopped = true;
      });
      await Promise.resolve();
      assertEquals(stopped, false);
      releaseDrain.resolve();
      await draining;
      await stopping;
      assertEquals(stopped, true);
      assertEquals((await outboxRow()).published_at, null);
      now = new Date(now.getTime() + 101);
      const recoveryRelay = relay(rawRelay());
      assertEquals(await recoveryRelay.drainOnce(), 1);
      await recoveryRelay.stop();
      assertEquals(new Set(requests.map((r) => r.idempotencyKey)).size, 1);
      assertEquals(requests.length, 2);
      assertEquals((await outboxRow()).published_at, now);
      assertEquals(await recoveryRelay.drainOnce(), 0);

      // 3. Worker recovery observes native durable progress and checked completion.
      const temp = await Deno.makeTempDir();
      let server = new DurableStreamTestServer({ dataDir: `${temp}/streams` });
      const previousUrl = Deno.env.get('DURABLE_STREAMS_URL');
      let kv = new DenoKvAdapter(await Deno.openKv(`${temp}/worker.sqlite`));
      let executions = new KvExecutionState({ kv, workerId: 'consumer-worker' });
      const pool = createWorkerPool();
      let producer: ReturnType<typeof createDurableStream<typeof workersStreamSchema>> | undefined;
      let handlerCalls = 0;
      let activeCommandKey = '';
      let rejectCompletion = true;
      const completionReceipts: Date[] = [];
      const bus = new SagaBusBridge({
        engine: new SagaEngine({ store: createDrizzlePostgresSagaTransitionStore(db) }),
      });
      const publisher: SagaPublisherPort = {
        id: 'consumer-completion',
        async publish(event, options) {
          if (rejectCompletion) {
            return {
              published: false,
              messageType: event.type,
              reason: 'consumer unavailable',
              retryable: true,
            };
          }
          await bus.publish(
            { ...event, correlationKey: options?.correlationKey ?? event.correlationKey },
            options,
          );
          return {
            published: true,
            messageType: event.type,
            correlationKey: options?.correlationKey ?? event.correlationKey,
            acceptedAt: new Date(),
          };
        },
        publishMany(events, options) {
          return Promise.all(events.map((event) => publisher.publish(event, options)));
        },
      };
      const selected = defineJob('document-job').payload(schema).handler(async (context) => {
        handlerCalls++;
        assertEquals(context.payload, { documentId: 'one' });
        const running = (await executions.listAll())[0];
        assert(running);
        assertEquals(running.status, 'running');
        await cmd.root.$queryRawUnsafe(
          'INSERT INTO consumer_worker_application (command_key,run_id,accepted_at) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
          activeCommandKey,
          running.id,
          new Date(running.triggeredAt),
        );
        return { success: true, data: { ok: true } };
      }).build();
      const nativeDefinition = defineSaga('document').durableWorkerCommands()
        .state({ count: 0, completed: false })
        .on('start', (saga) => {
          saga.state = { ...saga.state, count: saga.state.count + 1 };
          return [
            workerJobEffect(selected, { documentId: 'one' }, {
              destination: 'workers',
              topic: 'document',
            }),
          ];
        })
        .on('done', (saga) => {
          saga.state = { ...saga.state, completed: true };
          return [sagaComplete()];
        }).build();
      const runtimeJob: JobDefinition = {
        id: selected.id,
        enabled: true,
        executionType: 'deno',
        entrypoint: import.meta.url,
        handler: async (context) => {
          await context.reportProgress?.(25, 'starting');
          const result = await selected.handler!({
            ...context,
            payload: schema.parse(context.payload),
          });
          await context.reportProgress?.(75, 'finished');
          const receipt = await publishSagaOrThrow(
            publisher,
            { type: 'done', payload: { documentId: 'one' } },
            {
              correlationKey: 'one' as SagaCorrelationKey,
              idempotencyKey: activeCommandKey,
              traceparent: context.traceparent,
              tracestate: context.tracestate,
            },
          );
          assertEquals(receipt.published, true);
          completionReceipts.push(receipt.acceptedAt);
          return result;
        },
      };
      const dispatch = async (req: WorkerJobCommandRequest) => {
        requests.push(req);
        activeCommandKey = req.idempotencyKey;
        const context: WorkerDispatchContext = {
          workerId: 'consumer-worker',
          concurrency: 1,
          registry: { get: () => Promise.resolve(runtimeJob) },
          executionState: executions,
          idempotency: new KvWorkerIdempotencyStore({ kv }),
          workerPool: pool,
          jobsDir: '.',
          activeJobs: new Map(),
          workerSpan: null,
          taskRegistry: { get: () => Promise.resolve(undefined) },
          taskExecutor: { execute: () => Promise.reject(new Error('unexpected task')) },
        };
        await processWorkerJob(context, {
          jobId: req.jobId,
          payload: schema.parse(req.payload),
          topic: 'document',
          triggeredBy: 'manual',
          idempotencyKey: req.idempotencyKey,
          correlationId: req.correlationId,
          traceparent: req.traceparent,
          tracestate: req.tracestate,
        });
        const application =
          (await cmd.root.$queryRawUnsafe<{ run_id: string; accepted_at: Date }[]>(
            'SELECT run_id,accepted_at FROM consumer_worker_application WHERE command_key=$1',
            req.idempotencyKey,
          ))[0];
        assert(application);
        assertEquals((await executions.get(application.run_id))?.status, 'completed');
        return {
          jobId: selected.id,
          runId: application.run_id,
          acceptedAt: application.accepted_at,
        };
      };
      try {
        await reset();
        requests.length = 0;
        await pool.initialize();
        const url = await server.start();
        Deno.env.set('DURABLE_STREAMS_URL', url);
        const streamPath = '/workers/executions/consumer-proof';
        const producerId = 'consumer-worker';
        const stream = createWorkersStreamProducer({ streamPath, producerId });
        producer = createDurableStream({ streamPath, producerId, schema: workersStreamSchema });
        const hook = createStreamMutationHook(stream);
        executions.setMutationHook(hook);
        await bus.register([nativeDefinition]);
        await bus.start();
        await assertRejects(() =>
          publishSagaOrThrow(
            publisher,
            { type: 'done', payload: {} },
            { correlationKey: 'one' as SagaCorrelationKey },
          )
        );
        assertEquals((await counts())[4], 0);
        rejectCompletion = false;
        await bus.publish(message);
        assertEquals(requests.length, 0);
        assertEquals((await counts())[1], 1);
        const crash: CommandOutboxRelayStore = {
          claim: actual.claim.bind(actual),
          release: actual.release.bind(actual),
          markPublished: () => Promise.reject(new Error('acceptance crash')),
        };
        now = new Date(now.getTime() + 1000);
        const crashRelay = relay(crash, sink(dispatch));
        await assertRejects(() => crashRelay.drainOnce());
        await crashRelay.stop();
        await producer.flush();
        const record = (await executions.listAll())[0];
        assert(record);
        assertEquals(record.status, 'completed');
        assertEquals(record.progressPercent, 75);
        assertEquals(record.correlationId, 'one');
        assertEquals(record.traceparent, message.traceparent);
        assertEquals(record.tracestate, message.tracestate);
        assertEquals(handlerCalls, 1);
        assertEquals(completionReceipts.length, 1);
        assertEquals(
          (await createDrizzlePostgresSagaTransitionStore(db).load(instanceId))?.state,
          { count: 1, completed: true },
        );
        const response = await fetch(`${url}/v1/stream/netscript${streamPath}?offset=-1`);
        assertEquals(response.status, 200);
        const rawEvents = z.array(z.object({ key: z.string(), value: z.unknown() }).passthrough())
          .parse(await response.json());
        const events = rawEvents.map((event) => ({
          ...event,
          value: WorkerExecutionSchema.parse(event.value),
        }));
        assertEquals(new Set(events.map((event) => event.key)), new Set([record.id]));
        assertEquals(
          events.filter((e) => e.value.status === 'running' && e.value.progressPercent !== null)
            .map((e) => e.value.progressPercent),
          [25, 75],
        );
        assertEquals(events.at(-1)?.value.status, 'completed');
        await kv.close();
        kv = new DenoKvAdapter(await Deno.openKv(`${temp}/worker.sqlite`));
        executions = new KvExecutionState({ kv, workerId: 'restarted-worker' });
        executions.setMutationHook(hook);
        assertEquals((await executions.get(record.id))?.progressPercent, 75);
        now = new Date(now.getTime() + 101);
        const finalRelay = relay(rawRelay(), sink(dispatch));
        assertEquals(await finalRelay.drainOnce(), 1);
        await finalRelay.stop();
        assertEquals(handlerCalls, 1);
        assertEquals((await executions.listAll()).length, 1);
        assertEquals(requests.length, 2);
        assertEquals(requests[0].idempotencyKey, requests[1].idempotencyKey);
        assertEquals((await outboxRow()).acceptance_identity, record.id);
        assertEquals((await outboxRow()).accepted_at, new Date(record.triggeredAt));
        await producer.close();
        producer = undefined;
        await server.stop();
        server = new DurableStreamTestServer({ dataDir: `${temp}/streams` });
        const reopened = await server.start();
        const persistedRes = await fetch(`${reopened}/v1/stream/netscript${streamPath}?offset=-1`);
        assertEquals(persistedRes.status, 200);
        assertEquals(await persistedRes.json(), events);
      } finally {
        if (producer) await producer.close();
        await pool.shutdown();
        await kv.close();
        await bus.stop();
        await server.stop();
        if (previousUrl === undefined) Deno.env.delete('DURABLE_STREAMS_URL');
        else Deno.env.set('DURABLE_STREAMS_URL', previousUrl);
        await Deno.remove(temp, { recursive: true });
      }
    });
  },
});
