import { assert, assertEquals } from '@std/assert';
import { deadline } from '@std/async';
import { FakeTime } from '@std/testing/time';
import { call } from '@orpc/server';
import { z } from 'zod';
import { closeKv, getKv, MemoryKvAdapter } from '@netscript/kv';
import '@netscript/kv/redis';
import type { SharedKvConfig } from '@netscript/kv';
import { KvJobRegistry, KvTaskRegistry } from '@netscript/plugin-workers-core/registry';
import { KvExecutionState } from '@netscript/plugin-workers-core/state';
import { KvWorkerIdempotencyStore } from '@netscript/plugin-workers-core/stores';
import { processWorkerJob } from '../../../worker/job-dispatcher.ts';
import { recoveryContext } from '../../../worker/test_utils/redis-worker-context.ts';
import { createWorkersServiceRuntime } from '../service-runtime.ts';
import type { WorkersServiceRuntime } from './router-context.ts';
import { subscribeHandlers } from './subscribe.ts';

const redisUrl = Deno.env.get('NETSCRIPT_TEST_REDIS_URL');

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
        await using stream = await open(createWorkersServiceRuntime(), { jobId });
        for (const type of ['heartbeat', 'jobs', 'executions']) {
          assertEquals((await stream.next()).type, type);
        }
        // The stream is still paused at its snapshot: nothing asked it for the next event.
        const created = await worker.create({ jobId, triggeredBy: 'api' });
        assertEquals((await stream.next()).data, parsed(created));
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
  const runtime = memoryRuntime(kv);
  const state = runtime.executionState;
  const known = await state.create({ jobId: 'import', topic: 'data', triggeredBy: 'api' });
  const foreign = await state.create({ jobId: 'mail', topic: 'mail', triggeredBy: 'api' });
  await using stream = await open(runtime, { jobId: 'import', topic: 'data' });
  await stream.next();
  await stream.next();
  assertEquals((await stream.next()).data, { executions: [parsed(known)] });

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
  const runtime = memoryRuntime(kv);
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
  const runtime = memoryRuntime(kv);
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

function memoryRuntime(kv: MemoryKvAdapter): WorkersServiceRuntime {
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
