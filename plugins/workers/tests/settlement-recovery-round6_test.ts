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
import { getWorkerSettlementHealth } from '../src/runtime/settlement-recovery.ts';
import { processWorkerJob, processWorkerTask } from '../worker/job-dispatcher.ts';
import { recoveryContext } from '../worker/test_utils/redis-worker-context.ts';
import type { WorkerDispatchContext } from '../worker/worker-options.ts';

const isIdempotency = (key: KvKey, kind?: string) =>
  key[0] === 'workers' && key[1] === 'idempotency' && (kind === undefined || key[2] === kind);

/** Durable KV with switchable faults on the settlement writes and reads these orderings need. */
class Round6FaultKv extends DenoKvAdapter {
  /** Commit the next applied-mark transaction, then report failure and start a read outage. */
  loseMarkReply = false;
  readOutage = false;
  appliedFails = false;
  quarantineFails = false;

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
    if (this.quarantineFails && key[1] === 'executions' && status === 'quarantined') {
      return Promise.reject(new Error('quarantine row write refused'));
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

async function withKv(run: (raw: Deno.Kv, storage: Round6FaultKv) => Promise<void>) {
  const dir = await Deno.makeTempDir({ prefix: 'worker-kv-2667-r6-' });
  const raw = await Deno.openKv(`${dir}/kv.sqlite`);
  try {
    await run(raw, new Round6FaultKv(raw));
  } finally {
    raw.close();
    await Deno.remove(dir, { recursive: true });
  }
}

async function rows(raw: Deno.Kv, kind: string): Promise<number> {
  let count = 0;
  for await (const _ of raw.list({ prefix: ['workers', 'idempotency', kind] })) count += 1;
  return count;
}

async function until(check: () => boolean | Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 8_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('Condition did not hold before the deadline.');
    await delay(15);
  }
}

function receipt(messageId: string, deliveryCount = 1): MessageContext {
  return {
    messageId,
    deliveryCount,
    enqueuedAt: new Date(),
    headers: {},
    ack: () => Promise.resolve(),
    nack: () => Promise.resolve(),
  };
}

/** One worker process view over shared durable storage; the provider records each marker. */
function harness(
  storage: Round6FaultKv,
  concept: 'job' | 'task',
  options: Readonly<{ shutdownSignal?: AbortSignal; effect?: () => Promise<void> }> = {},
) {
  const calls: string[] = [];
  const id = `r6-${concept}`;
  const executionState = new KvExecutionState({ kv: storage, workerId: id });
  const open = () => {
    const idempotency = new KvWorkerIdempotencyStore({ kv: storage, appliedTtlMs: 0 });
    let current = '';
    const ctx: WorkerDispatchContext = {
      ...recoveryContext(idempotency, {
        execute: async () => {
          calls.push(current);
          await options.effect?.();
          return { success: true, duration: 1, result: { run: calls.length } };
        },
      }, options.shutdownSignal),
      executionState,
    };
    const deliver = (messageId: string, deliveryCount = 1): Promise<void> => {
      current = messageId;
      const idempotencyKey = `reusable-${concept}`;
      return concept === 'job'
        ? processWorkerJob(
          ctx,
          { jobId: id, topic: 'jobs', triggeredBy: 'queue', idempotencyKey },
          receipt(messageId, deliveryCount),
        )
        : processWorkerTask(
          ctx,
          { taskId: id, topic: 'tasks', triggeredBy: 'queue', idempotencyKey },
          receipt(messageId, deliveryCount),
        );
    };
    return { idempotency, deliver };
  };
  const completed = async () =>
    (await executionState.listByStatus('completed', { concept })).length;
  return { calls, open, completed };
}

for (const concept of ['job', 'task'] as const) {
  for (const resume of ['redelivery', 'pump'] as const) {
    Deno.test(`Round-6 Finding 1: a stale latch never quarantines a receipt a peer already settled (${concept}, ${resume})`, async () => {
      await withKv(async (raw, storage) => {
        const shutdown = new AbortController();
        try {
          const signal = resume === 'pump' ? shutdown.signal : undefined;
          const h = harness(storage, concept, { shutdownSignal: signal });
          const original = h.open();

          // The applied mark commits but its reply is lost and readback fails: the original store
          // cannot confirm it, cannot quarantine, and latches while keeping the receipt.
          storage.loseMarkReply = true;
          const error = await assertRejects(() => original.deliver('M'));
          assert(isQueueReceiptRetainedError(error));
          assertEquals(getWorkerSettlementHealth(original.idempotency).unpersistedEffectLatches, 1);

          // A peer process repairs M's row and records M's settled receipt.
          storage.readOutage = false;
          const peer = h.open();
          await peer.deliver('M');
          assertEquals(await h.completed(), 1);
          assertEquals(await rows(raw, 'settled-receipt'), 1);

          // The stale latch resumes with a healthy store: it must finish, not quarantine.
          if (resume === 'redelivery') await original.deliver('M');
          else {
            await until(() =>
              getWorkerSettlementHealth(original.idempotency).unpersistedEffectLatches === 0
            );
          }
          assertEquals(getWorkerSettlementHealth(original.idempotency).unpersistedEffectLatches, 0);
          assertEquals(await rows(raw, 'quarantined'), 0);

          await peer.deliver('N');
          assertEquals(h.calls, ['M', 'N'], `${concept}/${resume}: distinct N must run`);
          assertEquals(await h.completed(), 2);
          assertEquals(await rows(raw, 'quarantined'), 0);
        } finally {
          shutdown.abort();
        }
      });
    });
  }

  Deno.test(`Round-6 Finding 2: a higher-count redelivery of a running receipt never takes over its claim (${concept})`, async () => {
    await withKv(async (_raw, storage) => {
      const started = Promise.withResolvers<void>();
      const finish = Promise.withResolvers<void>();
      const h = harness(storage, concept, {
        effect: () => {
          started.resolve();
          return finish.promise;
        },
      });
      const worker = h.open();

      const first = worker.deliver('M', 1).catch((error: unknown) => error);
      await started.promise;
      // A newer broker generation of the same message arrives while the effect is still running.
      const redelivery = worker.deliver('M', 2).catch((error: unknown) => error);
      await delay(20);

      // The effect finishes while settlement writes fail, so the first delivery latches.
      storage.appliedFails = true;
      storage.quarantineFails = true;
      finish.resolve();
      assert(isQueueReceiptRetainedError(await first));
      assert(
        isQueueReceiptRetainedError(await redelivery),
        `${concept}: count 2 keeps its receipt`,
      );
      assertEquals(h.calls, ['M'], `${concept}: the provider ran once`);

      // Once the store recovers, the next delivery of M settles the latch without replay.
      storage.appliedFails = false;
      storage.quarantineFails = false;
      await worker.deliver('M', 3);
      assertEquals(h.calls, ['M']);
      assertEquals(await h.completed(), 1);
      assertEquals(getWorkerSettlementHealth(worker.idempotency).unpersistedEffectLatches, 0);
    });
  });
}
