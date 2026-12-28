import { assert, assertEquals } from '@std/assert';
import { deadline } from '@std/async';
import { FakeTime } from '@std/testing/time';
import { call } from '@orpc/server';
import { z } from 'zod';
import { Redis } from 'npm:ioredis@^6.2.0';
import { closeKv, DenoKvAdapter, getKv, MemoryKvAdapter } from '@netscript/kv';
import { RedisKvAdapter } from '@netscript/kv/redis';
import type { SharedKvConfig } from '@netscript/kv';
import { KvJobRegistry, KvTaskRegistry } from '@netscript/plugin-workers-core/registry';
import { KvExecutionState } from '@netscript/plugin-workers-core/state';
import { KvWorkerIdempotencyStore } from '@netscript/plugin-workers-core/stores';
import { processWorkerJob } from '../../../worker/job-dispatcher.ts';
import { recoveryContext } from '../../../worker/test_utils/redis-worker-context.ts';
import { createWorkersServiceRuntime } from '../service-runtime.ts';
import type { WorkersServiceRuntime } from './router-context.ts';
import { jobHandlers } from './jobs.ts';
import { executionHandlers } from './runs.ts';
import { subscribeHandlers } from './subscribe.ts';
import { taskHandlers } from './tasks.ts';

const redisUrl = Deno.env.get('NETSCRIPT_TEST_REDIS_URL');

type TestKv = MemoryKvAdapter | DenoKvAdapter | RedisKvAdapter;

interface Message {
  readonly type: string;
  readonly id?: string;
  readonly data: Record<string, unknown>;
}

/** Real stores behind the same runtime that the service composes. */
const backends: { name: string; config: (path: string) => SharedKvConfig; ignore?: boolean }[] = [
  {
    name: 'Deno KV',
    config: (path) => ({ provider: 'deno-kv', path, skipServiceDiscovery: true }),
  },
  {
    name: 'Redis',
    ignore: !redisUrl,
    config: () => ({ provider: 'redis', redisUrl, skipServiceDiscovery: true }),
  },
];

for (const { name, config, ignore } of backends) {
  Deno.test({
    name: `subscribe on ${name} streams a job that a worker runs after the subscription`,
    ignore,
    async fn() {
      const dir = await Deno.makeTempDir({ prefix: 'workers-subscribe-' });
      const jobId = `job-${crypto.randomUUID()}`;
      try {
        const kv = await getKv(config(`${dir}/kv.sqlite`));
        const runtime = createWorkersServiceRuntime();
        await using stream = await open(runtime, { jobId });
        assertEquals((await stream.next()).type, 'heartbeat');
        assertEquals((await stream.next()).type, 'jobs');
        assertEquals(await stream.next(), {
          type: 'executions',
          data: { executions: [] },
        });

        // The background process has its own store instance and writes no event for the stream.
        const worker = new KvExecutionState({ kv });
        await processWorkerJob(
          {
            ...recoveryContext(runtime.idempotency, {
              execute: () => Promise.resolve({ success: true, duration: 1, result: { ok: true } }),
            }),
            executionState: worker,
          },
          { jobId, topic: 'jobs', triggeredBy: 'api' },
        );

        let update = await stream.next();
        while (update.data.status !== 'completed') {
          assertEquals([update.type, update.data.jobId], ['execution.updated', jobId]);
          update = await stream.next();
        }
        assertEquals([update.type, update.data.jobId], ['execution.updated', jobId]);
        assertEquals(update.id, update.data.id);

        assert(await worker.delete(String(update.id)));
        assertEquals(await stream.next(), {
          type: 'execution.deleted',
          id: update.id,
          data: { id: update.id },
        });
      } finally {
        await closeKv();
        await Deno.remove(dir, { recursive: true });
      }
    },
  });

  Deno.test({
    name: `subscribe on ${name} loses no change that follows the snapshot at once`,
    ignore,
    async fn() {
      const dir = await Deno.makeTempDir({ prefix: 'workers-subscribe-' });
      const jobId = `job-${crypto.randomUUID()}`;
      try {
        const kv = await getKv(config(`${dir}/kv.sqlite`));
        const worker = new KvExecutionState({ kv });
        const runtime = createWorkersServiceRuntime();
        await using stream = await open(runtime, { jobId });
        for (const type of ['heartbeat', 'jobs', 'executions']) {
          assertEquals((await stream.next()).type, type);
        }
        // The stream is still paused at its snapshot: nothing asked it for the next event.
        const created = await worker.create({ jobId, triggeredBy: 'api' });
        assertEquals((await stream.next()).data, await route(runtime, created.id));
        await worker.delete(created.id);
      } finally {
        await closeKv();
        await Deno.remove(dir, { recursive: true });
      }
    },
  });
}

Deno.test('subscribe sends only matching executions and reports only removals of known ones', async () => {
  await using kv = new MemoryKvAdapter();
  const runtime = runtimeOf(kv);
  const state = runtime.executionState;
  const known = await state.create({ jobId: 'import', topic: 'data', triggeredBy: 'api' });
  const foreign = await state.create({ jobId: 'mail', topic: 'mail', triggeredBy: 'api' });
  await using stream = await open(runtime, { jobId: 'import', topic: 'data' });
  await stream.next();
  await stream.next();
  assertEquals((await stream.next()).data, { executions: [await route(runtime, known.id)] });

  await state.start(foreign.id);
  await state.delete(foreign.id);
  await state.create({ jobId: 'import', topic: 'data', triggeredBy: 'api', concept: 'task' });
  await state.create({ jobId: 'import', topic: 'other', triggeredBy: 'api' });
  await state.delete(known.id);

  assertEquals(await stream.next(), {
    type: 'execution.deleted',
    id: known.id,
    data: { id: known.id },
  });
});

Deno.test('subscribe sends a heartbeat after 30 seconds without a message', async () => {
  using time = new FakeTime();
  await using kv = new MemoryKvAdapter();
  const runtime = runtimeOf(kv);
  const abort = new AbortController();
  const stream = await call(subscribeHandlers.subscribe, {}, {
    context: { db: undefined, workers: runtime },
    signal: abort.signal,
  });
  const iterator = stream[Symbol.asyncIterator]();
  for (let index = 0; index < 3; index++) await iterator.next();

  let received: Message | undefined;
  const read = async () => {
    received = undefined;
    received = (await iterator.next()).value as Message;
  };
  let pending = read();
  await time.tickAsync(20_000);
  // An execution that the filter holds back is no message for this subscriber.
  await runtime.executionState.create({ jobId: 'resize', triggeredBy: 'api', concept: 'task' });
  await time.tickAsync(500);
  assertEquals(received, undefined);
  await time.tickAsync(9_500);
  await pending;
  assertEquals(received?.type, 'heartbeat');

  pending = read();
  await time.tickAsync(29_000);
  await runtime.executionState.create({ jobId: 'import', triggeredBy: 'api' });
  await time.tickAsync(500);
  await pending;
  assertEquals(received?.type, 'execution.updated');

  pending = read();
  await time.tickAsync(29_000);
  assertEquals(received, undefined);
  await time.tickAsync(1_000);
  await pending;
  assertEquals(received?.type, 'heartbeat');

  const end = iterator.next();
  abort.abort();
  await time.tickAsync(1_000);
  assertEquals((await end).done, true);
});

Deno.test('subscribe leaves payload validators out of the job and task snapshots', async () => {
  await using kv = new MemoryKvAdapter();
  const runtime = runtimeOf(kv);
  const payloadSchema = z.object({ email: z.email() });
  await runtime.jobRegistry.registerJob({
    id: 'mail',
    name: 'Mail',
    entrypoint: './mail.ts',
    payloadSchema,
  });
  const task = await runtime.taskRegistry.registerTask({
    id: 'resize',
    name: 'Resize',
    type: 'deno',
    entrypoint: './resize.ts',
  });
  await kv.set(['workers', 'tasks', 'resize'], { ...task, payloadSchema });

  for (const [concept, id] of [['job', 'mail'], ['task', 'resize']] as const) {
    await using stream = await open(runtime, { concept });
    await stream.next();
    const snapshot = await stream.next();
    const [definition] = snapshot.data[`${concept}s`] as Record<string, unknown>[];
    assertEquals(definition.id, id);
    assertEquals('payloadSchema' in definition, false);
  }
  assert((await runtime.jobRegistry.get('mail'))?.payloadSchema, 'the service keeps its validator');
});

Deno.test('subscribe sends the response shapes of the list and get routes', async () => {
  await using kv = new MemoryKvAdapter();
  const runtime = runtimeOf(kv);
  const context = { db: undefined, workers: runtime };
  await runtime.jobRegistry.registerJob({ id: 'mail', name: 'Mail', entrypoint: './mail.ts' });
  await runtime.taskRegistry.registerTask({
    id: 'resize',
    name: 'Resize',
    type: 'deno',
    entrypoint: './resize.ts',
  });
  const { jobs } = await call(jobHandlers.listJobs, { limit: 50, offset: 0 }, { context });
  const { tasks } = await call(taskHandlers.listTasks, { limit: 50, offset: 0 }, { context });

  for (const concept of ['job', 'task'] as const) {
    const jobId = concept === 'job' ? 'mail' : 'resize';
    const state = runtime.executionState;
    const stored = await state.create({ jobId, triggeredBy: 'api', concept });
    await using stream = await open(runtime, { concept, jobId });
    await stream.next();
    assertEquals(
      (await stream.next()).data,
      concept === 'job' ? parsed({ jobs }) : parsed({ tasks }),
    );
    assertEquals((await stream.next()).data, { executions: [await route(runtime, stored.id)] });
    await state.complete(stored.id, { status: 'completed', result: { sent: 1 } });
    assertEquals((await stream.next()).data, await route(runtime, stored.id));
  }
});

Deno.test('subscribe never goes back behind the snapshot or repeats its state', async () => {
  await using kv = new MemoryKvAdapter();
  const runtime = runtimeOf(kv);
  const state = runtime.executionState;
  await using stream = await open(runtime, {});
  await stream.next();
  assertEquals((await stream.next()).type, 'jobs');
  // The watch is active, and the snapshot of the executions has not been read yet.
  const ended = await state.create({ jobId: 'import', triggeredBy: 'api' });
  await state.start(ended.id);
  await state.complete(ended.id, { status: 'completed' });
  assertEquals((await stream.next()).data, { executions: [await route(runtime, ended.id)] });

  const later = await state.create({ jobId: 'import', triggeredBy: 'api' });
  assertEquals((await stream.next()).id, later.id);
});

Deno.test('subscribe reports a removal once, also when changes of the execution are waiting', async () => {
  await using kv = new MemoryKvAdapter();
  const runtime = runtimeOf(kv);
  const state = runtime.executionState;
  const removed = await state.create({ jobId: 'import', triggeredBy: 'api' });
  await using stream = await open(runtime, {});
  for (let index = 0; index < 3; index++) await stream.next();
  await state.start(removed.id);
  await state.delete(removed.id);
  const later = await state.create({ jobId: 'import', triggeredBy: 'api' });

  const messages = [await stream.next(), await stream.next()];
  assertEquals(messages.map(({ type, id }) => [type, id]), [
    ['execution.deleted', removed.id],
    ['execution.updated', later.id],
  ]);
});

Deno.test('subscribe remembers a limited number of executions', async () => {
  await using kv = new MemoryKvAdapter();
  const runtime = runtimeOf(kv);
  const state = runtime.executionState;
  const oldest = await state.create({ jobId: 'import', triggeredBy: 'api' });
  await using stream = await open(runtime, {});
  for (let index = 0; index < 3; index++) await stream.next();
  let newest = oldest;
  for (let index = 0; index < 10_000; index++) {
    newest = await state.create({ jobId: 'import', triggeredBy: 'api' });
    await stream.next();
  }
  await state.delete(oldest.id);
  await state.delete(newest.id);
  assertEquals(await stream.next(), {
    type: 'execution.deleted',
    id: newest.id,
    data: { id: newest.id },
  });
});

Deno.test('subscribe reads no snapshot for a client that left while the watch started', async () => {
  await using kv = new MemoryKvAdapter();
  const runtime = runtimeOf(kv);
  const abort = new AbortController();
  const watchPrefix = kv.watchPrefix.bind(kv);
  kv.watchPrefix = (prefix, options) => {
    abort.abort();
    return watchPrefix(prefix, options);
  };
  let reads = 0;
  const list = runtime.jobRegistry.list.bind(runtime.jobRegistry);
  runtime.jobRegistry.list = (options) => {
    reads++;
    return list(options);
  };
  const stream = await call(subscribeHandlers.subscribe, {}, {
    context: { db: undefined, workers: runtime },
    signal: abort.signal,
  });
  const iterator = stream[Symbol.asyncIterator]();
  await iterator.next();
  assertEquals((await deadline(iterator.next(), 5_000)).done, true);
  assertEquals(reads, 0);
});

/** The adapters with a count of the watches that they still serve. */
const watched: {
  name: string;
  ignore?: boolean;
  make(): Promise<{ kv: TestKv; watches(): Promise<number>; close(): Promise<void> }>;
}[] = [
  {
    name: 'memory',
    make() {
      const kv = new MemoryKvAdapter();
      return Promise.resolve({
        kv,
        watches: () => Promise.resolve(kv['prefixWatchers'].size),
        close: () => kv.close(),
      });
    },
  },
  {
    // It has no subscription. A poll that goes on leaves a timer, which the sanitizer reports.
    name: 'Deno KV',
    async make() {
      const kv = new DenoKvAdapter(await Deno.openKv(':memory:'));
      return { kv, watches: () => Promise.resolve(0), close: () => kv.close() };
    },
  },
  {
    name: 'Redis',
    ignore: !redisUrl,
    make() {
      const namespace = `subscribe-end-${crypto.randomUUID()}`;
      const kv = new RedisKvAdapter({ url: redisUrl!, namespace });
      const client = new Redis(redisUrl!);
      return Promise.resolve({
        kv,
        async watches() {
          const [, count] = await client.pubsub('NUMSUB', `${namespace}:__watch__`);
          return Number(count);
        },
        async close() {
          await kv.close();
          await client.quit();
        },
      });
    },
  },
];

/** Moments at which a client leaves, with the messages that it has read before. */
const moments = [
  { moment: 'during the snapshot', messages: 2 },
  { moment: 'after an event', messages: 4 },
  { moment: 'while idle', messages: 3 },
];

for (const { name, make, ignore } of watched) {
  for (const { moment, messages } of moments) {
    Deno.test({
      name: `subscribe on ${name} leaves no watch, subscription or timer behind ${moment}`,
      ignore,
      sanitizeOps: true,
      sanitizeResources: true,
      async fn() {
        const { kv, watches, close } = await make();
        try {
          const runtime = runtimeOf(kv);
          const execution = await runtime.executionState.create({
            jobId: 'import',
            triggeredBy: 'api',
          });
          const abort = new AbortController();
          const stream = await call(subscribeHandlers.subscribe, {}, {
            context: { db: undefined, workers: runtime },
            signal: abort.signal,
          });
          const iterator = stream[Symbol.asyncIterator]();
          for (let index = 0; index < messages; index++) {
            if (index === 3) await runtime.executionState.start(execution.id);
            await deadline(iterator.next(), 10_000);
          }
          // A write settles the first read of the watch while the stream stands at its snapshot.
          if (messages === 2) await runtime.executionState.start(execution.id);
          const idle = messages === 3 ? iterator.next() : undefined;
          abort.abort();
          await deadline(Promise.all([idle, iterator.return?.()]), 10_000);
          assertEquals(await watches(), 0);
        } finally {
          await close();
        }
      },
    });
  }
}

/** The answer of the get route in the form a client reads it. */
async function route(workers: WorkersServiceRuntime, executionId: string) {
  const execution = await workers.executionState.get(executionId);
  assert(execution);
  const input = { executionId, jobId: execution.jobId };
  const context = { db: undefined, workers };
  return parsed(await call(executionHandlers.getExecution, input, { context }));
}

function runtimeOf(kv: TestKv): WorkersServiceRuntime {
  return {
    executionState: new KvExecutionState({ kv }),
    jobRegistry: new KvJobRegistry({ kv }),
    taskRegistry: new KvTaskRegistry({ kv }),
    idempotency: new KvWorkerIdempotencyStore({ kv }),
  };
}

type SubscribeInput = { jobId?: string; topic?: string; concept?: 'job' | 'task' };

async function open(workers: WorkersServiceRuntime, input: SubscribeInput) {
  const abort = new AbortController();
  const stream = await call(subscribeHandlers.subscribe, input, {
    context: { db: undefined, workers },
    signal: abort.signal,
  });
  const iterator = stream[Symbol.asyncIterator]();
  return {
    /** Next message in the form a client reads it. */
    async next(): Promise<Message> {
      const result = await deadline(iterator.next(), 10_000);
      assert(!result.done, 'the stream ended');
      const { timestamp: _timestamp, ...message } = parsed(result.value);
      return message;
    },
    async [Symbol.asyncDispose](): Promise<void> {
      abort.abort();
      await iterator.return?.();
    },
  };
}

// deno-lint-ignore no-explicit-any -- JSON from the wire has no static type.
function parsed(value: unknown): any {
  return JSON.parse(JSON.stringify(value));
}
