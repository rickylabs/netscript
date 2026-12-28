import { assert, assertEquals, assertRejects } from '@std/assert';
import { delay } from '@std/async';
import {
  type AtomicCheck,
  type AtomicMutation,
  type AtomicResult,
  DenoKvAdapter,
  type KvEntry,
  type KvKey,
  type KvSetOptions,
} from '@netscript/kv';
import { isQueueReceiptRetainedError, type MessageContext } from '@netscript/queue';
import { KvExecutionState } from '@netscript/plugin-workers-core/state';
import { KvWorkerIdempotencyStore } from '@netscript/plugin-workers-core/stores';
import {
  getWorkerSettlementHealth,
  getWorkerSettlementRecoveryTracker,
} from '../src/runtime/settlement-recovery.ts';
import { processWorkerJob, processWorkerTask } from '../worker/job-dispatcher.ts';
import { recoveryContext } from '../worker/test_utils/redis-worker-context.ts';
import type { WorkerDispatchContext } from '../worker/worker-options.ts';

const isIdempotency = (key: KvKey, kind?: string) =>
  key[0] === 'workers' && key[1] === 'idempotency' && (kind === undefined || key[2] === kind);

/** How long a refused completion stays open after it is counted, so its pass outlives the count. */
const REFUSAL_REPLY_MS = 50;

/** Durable KV with switchable settlement faults and a bounded count of failing completions. */
class Round8FaultKv extends DenoKvAdapter {
  loseMarkReply = false;
  readOutage = false;
  appliedFails = false;
  quarantineFails = false;
  failCompletions = 0;
  completionFailures = 0;

  override get<T = unknown>(key: KvKey): Promise<KvEntry<T> | null> {
    if (this.readOutage && isIdempotency(key)) {
      return Promise.reject(new Error('connection unavailable during readback'));
    }
    return super.get<T>(key);
  }

  override set(key: KvKey, value: unknown, options?: KvSetOptions): Promise<void> {
    const status = typeof value === 'object' && value !== null && 'status' in value
      ? value.status
      : undefined;
    if (key[1] === 'executions') {
      if (this.quarantineFails && status === 'quarantined') {
        return Promise.reject(new Error('quarantine row write refused'));
      }
      if (status === 'completed' && this.failCompletions > 0) {
        this.failCompletions -= 1;
        this.completionFailures += 1;
        return delay(REFUSAL_REPLY_MS).then(() => {
          throw new Error('execution completion refused');
        });
      }
    }
    return super.set(key, value, options);
  }

  override async atomic(checks: AtomicCheck[], mutations: AtomicMutation[]): Promise<AtomicResult> {
    const sets = (kind: string) =>
      mutations.some((m) => m.type === 'set' && isIdempotency(m.key, kind));
    if (this.appliedFails && sets('pending-complete')) throw new Error('applied mark refused');
    if (this.quarantineFails && sets('quarantined')) throw new Error('quarantine refused');
    const result = await super.atomic(checks, mutations);
    if (result.ok && this.loseMarkReply && sets('pending-complete')) {
      this.loseMarkReply = false;
      this.readOutage = true;
      throw new Error('applied mark reply lost');
    }
    return result;
  }
}

async function withKv(run: (storage: Round8FaultKv, raw: Deno.Kv) => Promise<void>) {
  const dir = await Deno.makeTempDir({ prefix: 'worker-kv-2667-r8-' });
  const raw = await Deno.openKv(`${dir}/kv.sqlite`);
  try {
    await run(new Round8FaultKv(raw), raw);
  } finally {
    raw.close();
    await Deno.remove(dir, { recursive: true });
  }
}

async function until(check: () => boolean | Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 8_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('Condition did not hold before the deadline.');
    await delay(10);
  }
}

/** Whether no pass is settling a latch that `idempotency` can see. */
function latchesIdle(idempotency: KvWorkerIdempotencyStore): boolean {
  const { unpersistedEffects } = getWorkerSettlementRecoveryTracker(idempotency);
  return [...unpersistedEffects.values()].every((latch) => latch.inFlight === undefined);
}

function receipt(messageId: string, deliveryCount: number): MessageContext {
  return {
    messageId,
    deliveryCount,
    enqueuedAt: new Date(),
    headers: {},
    ack: () => Promise.resolve(),
    nack: () => Promise.resolve(),
  };
}

type HarnessOptions = Readonly<{
  shutdownSignal?: AbortSignal;
  effect?: (marker: string) => Promise<void>;
}>;

function harness(storage: Round8FaultKv, concept: 'job' | 'task', options: HarnessOptions = {}) {
  const calls: string[] = [];
  const id = `r8-${concept}`;
  const executionState = new KvExecutionState({ kv: storage, workerId: id });
  const open = () => {
    const idempotency = new KvWorkerIdempotencyStore({ kv: storage, appliedTtlMs: 0 });
    const ctx: WorkerDispatchContext = {
      ...recoveryContext(idempotency, {
        execute: async (_def, opts) => {
          const env = opts.env as Record<string, string> | undefined;
          const encoded = env?.TASK_PAYLOAD ?? env?.JOB_PAYLOAD;
          const marker = encoded ? (JSON.parse(encoded) as { marker: string }).marker : '?';
          calls.push(marker);
          await options.effect?.(marker);
          return { success: true, duration: 1, result: { marker } };
        },
      }, options.shutdownSignal),
      executionState,
    };
    const deliver = (messageId: string, deliveryCount = 1) => {
      const common = {
        topic: `${concept}s`,
        triggeredBy: 'queue',
        idempotencyKey: `reusable-${concept}`,
        payload: { marker: messageId },
      } as const;
      return concept === 'job'
        ? processWorkerJob(ctx, { ...common, jobId: id }, receipt(messageId, deliveryCount))
        : processWorkerTask(ctx, { ...common, taskId: id }, receipt(messageId, deliveryCount));
    };
    return { idempotency, deliver };
  };
  const byStatus = (status: 'running' | 'completed' | 'quarantined') =>
    executionState.listByStatus(status, { concept });
  return { calls, open, byStatus, executionState };
}

const retained = (delivery: Promise<void>) =>
  delivery.then(() => false, isQueueReceiptRetainedError);

for (const concept of ['job', 'task'] as const) {
  Deno.test(`Round-8 Finding 1: two unresolved claims on one key each keep their own latch (${concept})`, async () => {
    await withKv(async (storage, raw) => {
      const releaseM = Promise.withResolvers<void>();
      const mStarted = Promise.withResolvers<void>();
      const h = harness(storage, concept, {
        effect: async (marker) => {
          if (marker !== 'M') return;
          mStarted.resolve();
          await releaseM.promise;
        },
      });
      const worker = h.open();
      const m = retained(worker.deliver('M'));
      await mStarted.promise;
      // M's handler outlives its active claim: model that claim's expiry, as Redis would.
      for await (const row of raw.list({ prefix: ['workers', 'idempotency', 'active'] })) {
        await raw.delete(row.key);
      }

      storage.appliedFails = true;
      storage.quarantineFails = true;
      assert(await retained(worker.deliver('N')), `${concept}: N keeps its receipt`);
      releaseM.resolve();
      assert(await m, `${concept}: M keeps its receipt`);
      assertEquals(getWorkerSettlementHealth(worker.idempotency).unpersistedEffectLatches, 2);

      storage.appliedFails = false;
      storage.quarantineFails = false;
      await worker.deliver('N');
      await worker.deliver('M');
      assertEquals(h.calls, ['M', 'N'], `${concept}: M must not run again`);
      assertEquals(getWorkerSettlementHealth(worker.idempotency).unpersistedEffectLatches, 0);
      assertEquals((await h.byStatus('running')).length, 0, `${concept}: no row left running`);
    });
  });

  Deno.test(`Round-8 Finding 2: stores over the same KV namespace share one latch (${concept})`, async () => {
    await withKv(async (storage) => {
      const h = harness(storage, concept);
      const first = h.open();
      const second = h.open();
      assert(first.idempotency !== second.idempotency);

      storage.appliedFails = true;
      storage.quarantineFails = true;
      assert(await retained(first.deliver('M')));
      assertEquals(getWorkerSettlementHealth(second.idempotency).unpersistedEffectLatches, 1);
      assert(await retained(second.deliver('M', 2)), `${concept}: count 2 keeps its receipt`);
      assertEquals(h.calls, ['M'], `${concept}: the second store must not run M again`);

      storage.appliedFails = false;
      storage.quarantineFails = false;
      await second.deliver('M', 3);
      assertEquals(h.calls, ['M']);
      assertEquals((await h.byStatus('completed')).length, 1);
      assertEquals((await h.byStatus('running')).length, 0);
    });
  });

  Deno.test(`Round-8 Finding 3: a stale latch with a cached applied state never rewrites a row a peer completed (${concept})`, async () => {
    await withKv(async (storage) => {
      const shutdown = new AbortController();
      try {
        const h = harness(storage, concept, { shutdownSignal: shutdown.signal });
        const original = h.open();
        const peer = h.open();

        // The applied mark commits but its reply is lost: the original store latches.
        storage.loseMarkReply = true;
        const error = await assertRejects(() => original.deliver('M'));
        assert(isQueueReceiptRetainedError(error));
        // Reads recover; the background pass rediscovers the applied mark but its completion fails.
        storage.failCompletions = 1;
        storage.readOutage = false;
        // The count rises inside that pass. A delivery that meets the pass keeps its receipt, so
        // wait until the pass has ended.
        await until(() => storage.completionFailures === 1 && latchesIdle(original.idempotency));

        // A peer completes M before the background pass retries.
        await peer.deliver('M');
        const [completed] = await h.byStatus('completed');
        assert(completed, 'M completed by the peer');

        await until(() =>
          getWorkerSettlementHealth(original.idempotency).unpersistedEffectLatches === 0
        );
        const after = await h.executionState.get(completed.id);
        assertEquals(after?.completedAt, completed.completedAt, `${concept}: row rewritten`);
        assertEquals(after?.duration, completed.duration);
        assertEquals(h.calls, ['M']);
      } finally {
        shutdown.abort();
      }
    });
  });
}
