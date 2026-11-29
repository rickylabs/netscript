import { assert, assertEquals, assertRejects } from '@std/assert';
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
import { KvExecutionState } from '@netscript/plugin-workers-core/state';
import { KvWorkerIdempotencyStore } from '@netscript/plugin-workers-core/stores';
import { getWorkerSettlementHealth } from '../src/runtime/settlement-recovery.ts';
import { processWorkerJob, processWorkerTask } from '../worker/job-dispatcher.ts';
import { recoveryContext } from '../worker/test_utils/redis-worker-context.ts';
import type { WorkerDispatchContext } from '../worker/worker-options.ts';

type Nack = { requeue?: boolean; preserveDeliveryCount?: boolean };
const HANDBACK: Nack = { requeue: true, preserveDeliveryCount: true };

async function withTempKv(run: (rawKv: Deno.Kv) => Promise<void>): Promise<void> {
  const dir = await Deno.makeTempDir({ prefix: 'worker-kv-2667-r4-' });
  const rawKv = await Deno.openKv(`${dir}/kv.sqlite`);
  try {
    await run(rawKv);
  } finally {
    rawKv.close();
    await Deno.remove(dir, { recursive: true });
  }
}

async function until(condition: () => boolean | Promise<boolean>, timeoutMs = 8_000) {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error('Condition did not hold before the deadline.');
    await delay(15);
  }
}

function delivery(messageId: string, nacks: Nack[] = []): MessageContext {
  return {
    messageId,
    deliveryCount: 1,
    enqueuedAt: new Date(),
    headers: {},
    ack: () => Promise.resolve(),
    nack: (opts = {}) => {
      nacks.push(opts);
      return Promise.resolve();
    },
  };
}

/** Durable KV with switchable faults on the exact settlement writes the Round-4 probes target. */
class Round4FaultKv extends DenoKvAdapter {
  failPendingDeletes = false;
  failComplete = false;
  failMarkApplied = false;
  failQuarantine = false;

  override set(key: KvKey, value: unknown, options?: KvSetOptions): Promise<void> {
    if (key[0] === 'workers' && key[1] === 'executions' && isStatus(value)) {
      if (this.failComplete && value.status === 'completed') {
        return Promise.reject(new Error('simulated executionState.complete write failure'));
      }
      if (this.failQuarantine && value.status === 'quarantined') {
        return Promise.reject(new Error('simulated quarantine row write failure'));
      }
    }
    return super.set(key, value, options);
  }

  override atomic(checks: AtomicCheck[], mutations: AtomicMutation[]): Promise<AtomicResult> {
    const touches = (type: 'set' | 'delete', kind: string) =>
      mutations.some((m) =>
        m.type === type && m.key[0] === 'workers' && m.key[1] === 'idempotency' && m.key[2] === kind
      );
    if (this.failPendingDeletes && touches('delete', 'pending-complete')) {
      return Promise.reject(new Error('simulated pending-complete cleanup failure'));
    }
    if (this.failMarkApplied && touches('set', 'pending-complete')) {
      return Promise.reject(new Error('simulated markApplied write failure'));
    }
    if (this.failQuarantine && touches('set', 'quarantined')) {
      return Promise.reject(new Error('simulated quarantine marker write failure'));
    }
    return super.atomic(checks, mutations);
  }
}

function isStatus(value: unknown): value is { status: string } {
  return typeof value === 'object' && value !== null && 'status' in value;
}

/** One worker process view (idempotency store + tracker) over shared durable storage. */
function harness(storage: Round4FaultKv, concept: 'job' | 'task', shutdownSignal?: AbortSignal) {
  const calls: string[] = [];
  const workerId = `r4-${concept}`;
  const executionState = new KvExecutionState({ kv: storage, workerId });
  const open = () => {
    const idempotency = new KvWorkerIdempotencyStore({ kv: storage, appliedTtlMs: 0 });
    let current = '';
    const ctx: WorkerDispatchContext = {
      ...recoveryContext(idempotency, {
        execute: () => {
          calls.push(current);
          return Promise.resolve({ success: true, duration: 1, result: { run: calls.length } });
        },
      }, shutdownSignal),
      executionState,
    };
    const deliver = (messageId: string, nacks: Nack[] = []): Promise<void> => {
      current = messageId;
      const id = `r4-${concept}`;
      const idempotencyKey = `reusable-${concept}`;
      return concept === 'job'
        ? processWorkerJob(
          ctx,
          { jobId: id, topic: 'jobs', triggeredBy: 'queue', idempotencyKey },
          delivery(messageId, nacks),
        )
        : processWorkerTask(
          ctx,
          { taskId: id, topic: 'tasks', triggeredBy: 'queue', idempotencyKey },
          delivery(messageId, nacks),
        );
    };
    return { idempotency, deliver };
  };
  const completedRows = async () =>
    (await executionState.listByStatus('completed', { concept })).length;
  return { calls, open, completedRows };
}

Deno.test('Round-4 Finding 1: a repeated same-process distinct delivery is handed back, never acknowledged, while pending-guard cleanup keeps failing (jobs and tasks)', async () => {
  for (const concept of ['job', 'task'] as const) {
    await withTempKv(async (rawKv) => {
      const storage = new Round4FaultKv(rawKv);
      const h = harness(storage, concept);
      const worker = h.open();

      storage.failPendingDeletes = true;
      await worker.deliver('msg-1');
      assertEquals(h.calls, ['msg-1']);

      // Two attempts of distinct msg-2 through the SAME store while guard deletes still fail.
      const firstAttempt: Nack[] = [];
      await worker.deliver('msg-2', firstAttempt);
      const secondAttempt: Nack[] = [];
      await worker.deliver('msg-2', secondAttempt);
      assertEquals(firstAttempt, [HANDBACK], `${concept}: first msg-2 attempt must hand back`);
      assertEquals(secondAttempt, [HANDBACK], `${concept}: repeated msg-2 must not be acked`);
      assertEquals(h.calls, ['msg-1']);

      // Once cleanup recovers, the preserved msg-2 claims and runs its own effect exactly once.
      storage.failPendingDeletes = false;
      const recovered: Nack[] = [];
      await worker.deliver('msg-2', recovered);
      assertEquals(recovered, []);
      assertEquals(h.calls, ['msg-1', 'msg-2']);
      assertEquals(await h.completedRows(), 2);
    });
  }
});

Deno.test('Round-4 Finding 2: the retained Case (a) receipt never replays after a distinct receipt repairs its row and reuses the key (jobs and tasks, fresh and original store)', async () => {
  for (const concept of ['job', 'task'] as const) {
    for (const redeliverVia of ['fresh', 'original'] as const) {
      await withTempKv(async (rawKv) => {
        const storage = new Round4FaultKv(rawKv);
        const h = harness(storage, concept);
        const original = h.open();

        storage.failComplete = true;
        const handback: Nack[] = [];
        await original.deliver('msg-1', handback);
        assertEquals(handback, [HANDBACK], `${concept}: msg-1 must hand back uncounted`);
        storage.failComplete = false;

        // Distinct msg-2 on another process repairs msg-1's row, clears the key guard, and runs.
        await h.open().deliver('msg-2');
        assertEquals(h.calls, ['msg-1', 'msg-2']);
        assertEquals(await h.completedRows(), 2);

        // The retained original msg-1 returns with its original message id and count.
        const replay: Nack[] = [];
        await (redeliverVia === 'fresh' ? h.open() : original).deliver('msg-1', replay);
        assertEquals(replay, []);
        assertEquals(h.calls, ['msg-1', 'msg-2'], `${concept}/${redeliverVia}: msg-1 replayed`);
        assertEquals(await h.completedRows(), 2);
      });
    }
  }
});

Deno.test('Round-4 Finding 3: background pump settlement of a Case (b) latch keeps receipt proof so the retained receipt never replays (jobs and tasks)', async () => {
  for (const concept of ['job', 'task'] as const) {
    await withTempKv(async (rawKv) => {
      const storage = new Round4FaultKv(rawKv);
      const shutdown = new AbortController();
      try {
        const h = harness(storage, concept, shutdown.signal);
        const worker = h.open();

        storage.failMarkApplied = true;
        storage.failQuarantine = true;
        const error = await assertRejects(() => worker.deliver('msg-1'));
        assert(isQueueReceiptRetainedError(error), `${concept}: receipt must be retained`);
        assertEquals(getWorkerSettlementHealth(worker.idempotency).unpersistedEffectLatches, 1);

        // KV recovers before the receipt returns; the pump settles without the receipt in hand.
        storage.failMarkApplied = false;
        storage.failQuarantine = false;
        await until(async () =>
          getWorkerSettlementHealth(worker.idempotency).unpersistedEffectLatches === 0 &&
          await h.completedRows() === 1
        );

        const replay: Nack[] = [];
        await worker.deliver('msg-1', replay);
        assertEquals(replay, []);
        assertEquals(h.calls, ['msg-1'], `${concept}: retained msg-1 replayed after pump`);
        assertEquals(await h.completedRows(), 1);
      } finally {
        shutdown.abort();
      }
    });
  }
});

Deno.test("Round-4: a distinct receipt that settles another receipt's latched effect still runs its own work, and the latched receipt never replays (jobs and tasks)", async () => {
  for (const concept of ['job', 'task'] as const) {
    await withTempKv(async (rawKv) => {
      const storage = new Round4FaultKv(rawKv);
      // No shutdown signal: the pump stays disarmed so msg-2 is the delivery that settles msg-1.
      const h = harness(storage, concept);
      const worker = h.open();

      storage.failMarkApplied = true;
      storage.failQuarantine = true;
      await assertRejects(() => worker.deliver('msg-1'));
      assertEquals(getWorkerSettlementHealth(worker.idempotency).unpersistedEffectLatches, 1);
      storage.failMarkApplied = false;
      storage.failQuarantine = false;

      const distinct: Nack[] = [];
      await worker.deliver('msg-2', distinct);
      assertEquals(distinct, []);
      assertEquals(getWorkerSettlementHealth(worker.idempotency).unpersistedEffectLatches, 0);
      assertEquals(h.calls, ['msg-1', 'msg-2'], `${concept}: msg-2 must run its own effect`);

      await worker.deliver('msg-1');
      assertEquals(h.calls, ['msg-1', 'msg-2'], `${concept}: latched msg-1 replayed`);
      assertEquals(await h.completedRows(), 2);
    });
  }
});
