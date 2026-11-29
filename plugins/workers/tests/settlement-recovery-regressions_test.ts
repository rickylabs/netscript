import { assert, assertEquals } from '@std/assert';
import { delay } from '@std/async';
import {
  type AtomicCheck,
  type AtomicMutation,
  type AtomicResult,
  DenoKvAdapter,
  type KvKey,
  type KvSetOptions,
} from '@netscript/kv';
import { isQueueReceiptRetainedError, type MessageContext } from '@netscript/queue';
import { DenoKvAdapter as QueueDenoKvAdapter } from '@netscript/queue/adapters/deno-kv';
import { KvDeadLetterStore } from '@netscript/queue/adapters/kv-dead-letter-store';
import { KvExecutionState } from '@netscript/plugin-workers-core/state';
import { KvWorkerIdempotencyStore } from '@netscript/plugin-workers-core/stores';
import type { JobMessage, TaskMessage } from '@netscript/plugin-workers-core/runtime';
import { getWorkerSettlementHealth } from '../src/runtime/settlement-recovery.ts';
import { processWorkerJob, processWorkerTask } from '../worker/job-dispatcher.ts';
import { recoveryContext } from '../worker/test_utils/redis-worker-context.ts';
import { Worker } from '../worker/worker.ts';
import type { WorkerDispatchContext } from '../worker/worker-options.ts';

async function withTempKv(run: (rawKv: Deno.Kv, path: string) => Promise<void>): Promise<void> {
  const dir = await Deno.makeTempDir({ prefix: 'worker-kv-2667-reg-' });
  const path = `${dir}/kv.sqlite`;
  const rawKv = await Deno.openKv(path);
  try {
    await run(rawKv, path);
  } finally {
    rawKv.close();
    await Deno.remove(dir, { recursive: true });
  }
}

async function until(
  condition: () => boolean | Promise<boolean>,
  timeoutMs = 8_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error('Condition did not hold before the deadline.');
    await delay(15);
  }
}

function makeDelivery(
  messageId: string,
  deliveryCount: number,
  nacks: Array<{ requeue?: boolean; preserveDeliveryCount?: boolean }> = [],
): MessageContext {
  return {
    messageId,
    deliveryCount,
    enqueuedAt: new Date(),
    headers: {},
    ack: () => Promise.resolve(),
    nack: (opts = {}) => {
      nacks.push(opts);
      return Promise.resolve();
    },
  };
}

function invokeConcept(
  concept: 'job' | 'task',
  ctx: WorkerDispatchContext,
  id: string,
  idempotencyKey: string,
  delivery: MessageContext,
): Promise<void> {
  return concept === 'job'
    ? processWorkerJob(
      ctx,
      { jobId: id, topic: 'jobs', triggeredBy: 'queue', idempotencyKey },
      delivery,
    )
    : processWorkerTask(
      ctx,
      { taskId: id, topic: 'tasks', triggeredBy: 'queue', idempotencyKey },
      delivery,
    );
}

class FaultingRegKv extends DenoKvAdapter {
  failComplete = false;
  failMarkApplied = false;
  failQuarantine = false;
  onQuarantineStart?: () => Promise<void>;

  override set(key: KvKey, value: unknown, options?: KvSetOptions): Promise<void> {
    if (
      key[0] === 'workers' && key[1] === 'executions' &&
      typeof value === 'object' && value !== null && 'status' in value
    ) {
      if (this.failComplete && value.status === 'completed') {
        return Promise.reject(new Error('simulated executionState.complete write failure'));
      }
      if (this.failQuarantine && value.status === 'quarantined') {
        return Promise.reject(new Error('simulated quarantine row write failure'));
      }
    }
    return super.set(key, value, options);
  }

  override async atomic(
    checks: AtomicCheck[],
    mutations: AtomicMutation[],
  ): Promise<AtomicResult> {
    const isApplied = mutations.some((m) =>
      m.type === 'set' && m.key[0] === 'workers' && m.key[1] === 'idempotency' &&
      (m.key[2] === 'applied' || m.key[2] === 'pending-complete')
    );
    if (this.failMarkApplied && isApplied) {
      throw new Error('simulated markApplied write failure');
    }
    const isQuarantine = mutations.some((m) =>
      m.type === 'set' && m.key[0] === 'workers' && m.key[1] === 'idempotency' &&
      m.key[2] === 'quarantined'
    );
    if (isQuarantine) {
      if (this.onQuarantineStart) await this.onQuarantineStart();
      if (this.failQuarantine) throw new Error('simulated quarantine marker write failure');
    }
    return await super.atomic(checks, mutations);
  }
}

Deno.test('Finding 1: concurrent count-2 redelivery during paused quarantine write never steals claim or replays provider (jobs and tasks)', async () => {
  for (const concept of ['job', 'task'] as const) {
    await withTempKv(async (rawKv) => {
      const storage = new FaultingRegKv(rawKv);
      const idempotency = new KvWorkerIdempotencyStore({ kv: storage });
      const executionState = new KvExecutionState({ kv: storage, workerId: `f1-${concept}` });
      const deadLetters = new KvDeadLetterStore<JobMessage>({
        kv: storage,
        queueName: `f1-${concept}`,
      });
      let providerCalls = 0;
      const dispatch = {
        ...recoveryContext(idempotency, {
          execute: () => {
            providerCalls += 1;
            return Promise.resolve({ success: true, duration: 1, result: { charged: true } });
          },
        }),
        executionState,
        deadLetters,
      };

      const quarantineEntered = Promise.withResolvers<void>();
      const releaseQuarantine = Promise.withResolvers<void>();
      let entered = false;
      storage.failMarkApplied = true;
      storage.failQuarantine = true;
      storage.onQuarantineStart = async () => {
        if (!entered) {
          entered = true;
          quarantineEntered.resolve();
          await releaseQuarantine.promise;
        }
      };

      const id = `f1-${concept}`;
      const key = `f1-key-${concept}`;
      const first = invokeConcept(concept, dispatch, id, key, makeDelivery(`msg-f1-${concept}`, 1));
      await quarantineEntered.promise;

      // Deliver concurrent count-2 receipt while delivery #1 is still awaiting its initial quarantine write.
      const second = invokeConcept(
        concept,
        dispatch,
        id,
        key,
        makeDelivery(`msg-f1-${concept}`, 2),
      );
      await delay(30);
      releaseQuarantine.resolve();

      const [r1, r2] = await Promise.allSettled([first, second]);
      assertEquals(r1.status, 'rejected');
      assertEquals(r2.status, 'rejected');
      if (r1.status === 'rejected') assert(isQueueReceiptRetainedError(r1.reason));
      if (r2.status === 'rejected') assert(isQueueReceiptRetainedError(r2.reason));

      assertEquals(providerCalls, 1, `${concept} provider must never be replayed concurrently`);
      const rows = await executionState.listByStatus('running', { concept });
      assertEquals(rows.length, 1, `${concept} must never create a second execution row`);
      assertEquals(getWorkerSettlementHealth(idempotency).unpersistedEffectLatches, 1);
    });
  }
});

Deno.test('Finding 2: Case (a) completion failure at appliedTtlMs=0 never replays provider and repairs across fresh store (jobs and tasks)', async () => {
  for (const concept of ['job', 'task'] as const) {
    await withTempKv(async (rawKv) => {
      const storage = new FaultingRegKv(rawKv);
      const idempotency = new KvWorkerIdempotencyStore({ kv: storage, appliedTtlMs: 0 });
      const executionState = new KvExecutionState({ kv: storage, workerId: `f2-${concept}` });
      let providerCalls = 0;
      const makeCtx = (idem: KvWorkerIdempotencyStore, state: KvExecutionState) => ({
        ...recoveryContext(idem, {
          execute: () => {
            providerCalls += 1;
            return Promise.resolve({ success: true, duration: 1, result: { paid: 1 } });
          },
        }),
        executionState: state,
      });

      storage.failComplete = true;
      const id = `f2-${concept}`;
      const key = `f2-key-${concept}`;
      const nacks: Array<{ requeue?: boolean; preserveDeliveryCount?: boolean }> = [];
      await invokeConcept(
        concept,
        makeCtx(idempotency, executionState),
        id,
        key,
        makeDelivery(`msg-f2-${concept}`, 1, nacks),
      );
      assertEquals(providerCalls, 1);
      assertEquals(nacks, [{ requeue: true, preserveDeliveryCount: true }]);
      assertEquals((await executionState.listByStatus('running', { concept })).length, 1);

      // Recover via a brand-new KvWorkerIdempotencyStore instance (fresh process / empty in-memory maps).
      storage.failComplete = false;
      const freshIdem = new KvWorkerIdempotencyStore({ kv: storage, appliedTtlMs: 0 });
      const freshState = new KvExecutionState({ kv: storage, workerId: `f2-${concept}-2` });
      await invokeConcept(
        concept,
        makeCtx(freshIdem, freshState),
        id,
        key,
        makeDelivery(`msg-f2-${concept}`, 1),
      );
      assertEquals(providerCalls, 1, `${concept} must not replay when appliedTtlMs=0`);
      assertEquals((await freshState.listByStatus('running', { concept })).length, 0);
      assertEquals((await freshState.listByStatus('completed', { concept })).length, 1);
      assertEquals(
        await freshIdem.inspect({ concept, targetId: id, idempotencyKey: key }),
        null,
        'no-TTL pending completion guard must clear after repair commits',
      );
    });
  }
});

Deno.test('Finding 3: oversized 96 KiB result repairs on the very first same-process redelivery (jobs and tasks)', async () => {
  const huge = 'x'.repeat(96 * 1024);
  for (const concept of ['job', 'task'] as const) {
    await withTempKv(async (rawKv) => {
      const storage = new DenoKvAdapter(rawKv);
      const idempotency = new KvWorkerIdempotencyStore({ kv: storage });
      const executionState = new KvExecutionState({ kv: storage, workerId: `f3-${concept}` });
      let providerCalls = 0;
      const dispatch = {
        ...recoveryContext(idempotency, {
          execute: () => {
            providerCalls += 1;
            return Promise.resolve({ success: true, duration: 1, result: { blob: huge } });
          },
        }),
        executionState,
      };

      const id = `f3-${concept}`;
      const key = `f3-key-${concept}`;
      const nacks: Array<{ requeue?: boolean; preserveDeliveryCount?: boolean }> = [];
      await invokeConcept(concept, dispatch, id, key, makeDelivery(`msg-f3-${concept}`, 1, nacks));
      assertEquals(providerCalls, 1);
      assertEquals(nacks, [{ requeue: true, preserveDeliveryCount: true }]);
      assertEquals((await executionState.listByStatus('running', { concept })).length, 1);

      // Same-process redelivery must immediately finalize using bounded durable metadata.
      const repairNacks: Array<{ requeue?: boolean; preserveDeliveryCount?: boolean }> = [];
      await invokeConcept(
        concept,
        dispatch,
        id,
        key,
        makeDelivery(`msg-f3-${concept}`, 1, repairNacks),
      );
      assertEquals(providerCalls, 1);
      assertEquals(repairNacks, []);
      assertEquals((await executionState.listByStatus('running', { concept })).length, 0);
      assertEquals((await executionState.listByStatus('completed', { concept })).length, 1);
    });
  }
});

Deno.test('Finding 4: missing or disabled registry entry still repairs Case (a) without false DLQ or failure (jobs and tasks)', async () => {
  for (const mode of ['removed', 'disabled'] as const) {
    for (const concept of ['job', 'task'] as const) {
      await withTempKv(async (rawKv) => {
        const storage = new FaultingRegKv(rawKv);
        const idempotency = new KvWorkerIdempotencyStore({ kv: storage });
        const executionState = new KvExecutionState({
          kv: storage,
          workerId: `f4-${mode}-${concept}`,
        });
        const deadLetters = new KvDeadLetterStore<JobMessage>({
          kv: storage,
          queueName: `f4-${mode}-${concept}`,
        });
        let providerCalls = 0;
        const base = recoveryContext(idempotency, {
          execute: () => {
            providerCalls += 1;
            return Promise.resolve({ success: true, duration: 1, result: { ok: true } });
          },
        });
        const id = `f4-${mode}-${concept}`;
        const key = `f4-key-${mode}-${concept}`;

        storage.failComplete = true;
        await invokeConcept(
          concept,
          { ...base, executionState, deadLetters },
          id,
          key,
          makeDelivery(`msg-f4-${mode}-${concept}`, 1),
        );
        assertEquals(providerCalls, 1);
        assertEquals((await executionState.listByStatus('running', { concept })).length, 1);

        // Remove or disable registry entry before redelivery; repair must still complete cleanly.
        storage.failComplete = false;
        const freshIdem = new KvWorkerIdempotencyStore({ kv: storage });
        const freshBase = recoveryContext(freshIdem, {
          execute: () => {
            providerCalls += 1;
            return Promise.resolve({ success: true, duration: 1, result: { ok: true } });
          },
        });
        const disabledJob = {
          id,
          name: id,
          topic: 'jobs',
          entrypoint: `${id}.ts`,
          enabled: false,
        };
        const disabledTask = { id, name: id, type: 'shell', command: 'echo', enabled: false };
        const mutatedCtx: WorkerDispatchContext = {
          ...freshBase,
          executionState,
          deadLetters,
          registry: {
            ...freshBase.registry,
            get: () => Promise.resolve(mode === 'disabled' ? disabledJob : undefined),
          },
          taskRegistry: {
            ...freshBase.taskRegistry,
            get: () => Promise.resolve(mode === 'disabled' ? disabledTask : undefined),
          },
        };

        await invokeConcept(
          concept,
          mutatedCtx,
          id,
          key,
          makeDelivery(`msg-f4-${mode}-${concept}`, 1),
        );
        assertEquals(providerCalls, 1);
        assertEquals((await executionState.listByStatus('running', { concept })).length, 0);
        assertEquals((await executionState.listByStatus('completed', { concept })).length, 1);
        assertEquals(await deadLetters.depth(), 0, 'repaired missing/disabled job must not DLQ');

        // Negative control: a brand-new message for a missing/disabled target still hits the
        // normal rejection path (job dead-letters; neither creates a claim or invokes provider).
        await invokeConcept(
          concept,
          mutatedCtx,
          id,
          `brand-new-${mode}-${concept}`,
          makeDelivery(`msg-new-${mode}-${concept}`, 1),
        );
        assertEquals(providerCalls, 1);
        assertEquals(await deadLetters.depth(), concept === 'job' ? 1 : 0);
        assertEquals(
          await freshIdem.inspect({
            concept,
            targetId: id,
            idempotencyKey: `brand-new-${mode}-${concept}`,
          }),
          null,
        );
      });
    }
  }
});

Deno.test('Finding 5: live Worker recovers latched post-effect delivery even after native Deno KV retries exhaust', async () => {
  await withTempKv(async (rawKv) => {
    const storage = new FaultingRegKv(rawKv);
    const shortScheduleKv = new Proxy(rawKv, {
      get(target, prop, receiver) {
        if (prop === 'enqueue') {
          return (value: unknown, options?: Record<string, unknown>) =>
            target.enqueue(value, { ...options, backoffSchedule: [15] });
        }
        const member = Reflect.get(target, prop, receiver);
        return typeof member === 'function' ? member.bind(target) : member;
      },
    });
    const queue = QueueDenoKvAdapter.withKv<JobMessage>(shortScheduleKv, 'f5-live-pump');
    const taskQueue = QueueDenoKvAdapter.withKv<TaskMessage>(shortScheduleKv, 'f5-live-pump-tasks');
    const idempotency = new KvWorkerIdempotencyStore({ kv: storage });
    const executionState = new KvExecutionState({ kv: storage, workerId: 'w-f5-live' });
    const deadLetters = new KvDeadLetterStore<JobMessage>({
      kv: storage,
      queueName: 'f5-live-pump-dlq',
    });
    let providerCalls = 0;

    storage.failMarkApplied = true;
    storage.failQuarantine = true;

    const dispatch = recoveryContext(idempotency, {
      execute: () => {
        providerCalls += 1;
        return Promise.resolve({ success: true, duration: 1, result: { sent: true } });
      },
    });
    const worker = new Worker({
      ...dispatch,
      workerId: 'w-f5-live',
      queueName: 'f5-live-pump',
      concurrency: 1,
      queue,
      taskQueue,
      executionState,
      deadLetters,
    });
    const running = worker.start();
    void running.catch(() => {});
    try {
      await until(() => worker.healthStatus.status === 'healthy');
      await queue.enqueue({
        jobId: 'pump-job',
        topic: 'jobs',
        triggeredBy: 'queue',
        idempotencyKey: 'pump-key-1',
      });

      // Wait until latch is active and native [15] backoff schedule has had time to exhaust.
      await until(() => worker.healthStatus.settlement?.unpersistedEffectLatches === 1);
      assertEquals(worker.healthStatus.status, 'degraded');
      assertEquals(worker.healthStatus.childHealth.dependencyReady, false);
      await delay(120);

      // Re-enable quarantine writes (keep markApplied failing) while the Worker stays alive.
      storage.failQuarantine = false;
      await until(() => worker.healthStatus.settlement?.unpersistedEffectLatches === 0, 8_000);
      assertEquals(worker.healthStatus.status, 'healthy');
      assertEquals(providerCalls, 1);
      assertEquals((await executionState.listByStatus('running', { concept: 'job' })).length, 0);
      assertEquals(
        (await executionState.listByStatus('quarantined', { concept: 'job' })).length,
        1,
      );
      assertEquals(await deadLetters.depth(), 0);
    } finally {
      await worker.stop();
      await running;
      await queue.stop();
      await taskQueue.stop();
    }
  });
});
