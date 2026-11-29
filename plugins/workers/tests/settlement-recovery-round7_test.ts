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

type Nack = { requeue?: boolean; preserveDeliveryCount?: boolean };
const HANDBACK: Nack = { requeue: true, preserveDeliveryCount: true };
const isIdempotency = (key: KvKey, kind?: string) =>
  key[0] === 'workers' && key[1] === 'idempotency' && (kind === undefined || key[2] === kind);

/** Durable KV with switchable settlement faults and a hook before a receipt's claim commits. */
class Round7FaultKv extends DenoKvAdapter {
  loseMarkReply = false;
  readOutage = false;
  appliedFails = false;
  quarantineFails = false;
  completeFails = false;
  beforeClaimCommit?: (messageId: string) => Promise<void>;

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
      if (this.completeFails && status === 'completed') {
        return Promise.reject(new Error('execution completion refused'));
      }
    }
    return super.set(key, value, options);
  }

  override async atomic(checks: AtomicCheck[], mutations: AtomicMutation[]): Promise<AtomicResult> {
    const setOf = (kind: string) =>
      mutations.find((m) => m.type === 'set' && isIdempotency(m.key, kind));
    const claim = setOf('active');
    if (claim?.type === 'set' && this.beforeClaimCommit) {
      await this.beforeClaimCommit((claim.value as { messageId?: string }).messageId ?? '');
    }
    if (this.appliedFails && setOf('pending-complete')) throw new Error('applied mark refused');
    if (this.quarantineFails && setOf('quarantined')) throw new Error('quarantine refused');
    const result = await super.atomic(checks, mutations);
    if (result.ok && this.loseMarkReply && setOf('pending-complete')) {
      this.loseMarkReply = false;
      this.readOutage = true;
      throw new Error('applied mark reply lost');
    }
    return result;
  }
}

async function withKv(run: (raw: Deno.Kv, storage: Round7FaultKv) => Promise<void>) {
  const dir = await Deno.makeTempDir({ prefix: 'worker-kv-2667-r7-' });
  const raw = await Deno.openKv(`${dir}/kv.sqlite`);
  try {
    await run(raw, new Round7FaultKv(raw));
  } finally {
    raw.close();
    await Deno.remove(dir, { recursive: true });
  }
}

async function guardOwners(raw: Deno.Kv): Promise<string[]> {
  const owners: string[] = [];
  for await (
    const row of raw.list<{ messageId?: string }>({
      prefix: ['workers', 'idempotency', 'pending-complete'],
    })
  ) owners.push(row.value.messageId ?? '?');
  return owners;
}

function receipt(messageId: string, deliveryCount: number, nacks: Nack[]): MessageContext {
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

function harness(
  storage: Round7FaultKv,
  concept: 'job' | 'task',
  effect?: (messageId: string) => Promise<void>,
) {
  const calls: string[] = [];
  const id = `r7-${concept}`;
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
          await effect?.(marker);
          return { success: true, duration: 1, result: { marker } };
        },
      }),
      executionState,
    };
    const deliver = (messageId: string, deliveryCount = 1, nacks: Nack[] = []) => {
      const common = {
        topic: `${concept}s`,
        triggeredBy: 'queue',
        idempotencyKey: `reusable-${concept}`,
        payload: { marker: messageId },
      } as const;
      return concept === 'job'
        ? processWorkerJob(ctx, { ...common, jobId: id }, receipt(messageId, deliveryCount, nacks))
        : processWorkerTask(
          ctx,
          { ...common, taskId: id },
          receipt(messageId, deliveryCount, nacks),
        );
    };
    return { idempotency, deliver };
  };
  const completed = () => executionState.listByStatus('completed', { concept });
  return { calls, open, completed, executionState };
}

for (const concept of ['job', 'task'] as const) {
  Deno.test(`Round-7 Finding 1: a receipt admitted first never leaves another receipt's redeliveries unguarded (${concept})`, async () => {
    await withKv(async (_raw, storage) => {
      const aAtClaim = Promise.withResolvers<void>();
      const releaseA = Promise.withResolvers<void>();
      const mEffect = Promise.withResolvers<void>();
      const releaseM = Promise.withResolvers<void>();
      storage.beforeClaimCommit = async (messageId) => {
        if (messageId !== 'A') return;
        aAtClaim.resolve();
        await releaseA.promise;
      };
      const h = harness(storage, concept, async (marker) => {
        if (marker !== 'M') return;
        mEffect.resolve();
        await releaseM.promise;
      });
      const worker = h.open();
      const a = worker.deliver('A').catch((error: unknown) => error);
      let first: Promise<unknown> | undefined;
      let redelivery: Promise<unknown> | undefined;
      try {
        // A is admitted and paused at its claim commit; M wins the durable claim and runs.
        await aAtClaim.promise;
        first = worker.deliver('M').catch((error: unknown) => error);
        await mEffect.promise;
        // A newer broker generation of M arrives while M's effect is still running.
        redelivery = worker.deliver('M', 2).catch((error: unknown) => error);
        await delay(30);
        storage.appliedFails = true;
        storage.quarantineFails = true;
        releaseM.resolve();
        assert(isQueueReceiptRetainedError(await first));
        assertEquals(getWorkerSettlementHealth(worker.idempotency).unpersistedEffectLatches, 1);
        assert(
          isQueueReceiptRetainedError(await redelivery),
          `${concept}: count 2 keeps its receipt`,
        );
        assertEquals(h.calls, ['M'], `${concept}: M's provider ran once`);
      } finally {
        releaseA.resolve();
        releaseM.resolve();
        await Promise.allSettled([a, first, redelivery]);
      }
      assertEquals(h.calls.filter((call) => call === 'M'), ['M']);
    });
  });

  Deno.test(`Round-7 Finding 2: a stale latch for a settled receipt never adopts another receipt's guard or rewrites its own row (${concept})`, async () => {
    for (const foreignGuard of [true, false]) {
      await withKv(async (raw, storage) => {
        const h = harness(storage, concept);
        const original = h.open();
        const peer = h.open();

        storage.loseMarkReply = true;
        const error = await assertRejects(() => original.deliver('M'));
        assert(isQueueReceiptRetainedError(error));
        storage.readOutage = false;
        await peer.deliver('M');
        const [settled] = await h.completed();
        assert(settled, 'M completed by the peer');

        if (foreignGuard) {
          // Distinct N is now pending completion on the same key.
          storage.completeFails = true;
          const nHandback: Nack[] = [];
          await peer.deliver('N', 1, nHandback);
          assertEquals(nHandback, [HANDBACK]);
        }
        await delay(40);

        const ownHandback: Nack[] = [];
        await original.deliver('M', 1, ownHandback);
        assertEquals(ownHandback, [], `${concept}: settled M must not wait on another receipt`);
        assertEquals(getWorkerSettlementHealth(original.idempotency).unpersistedEffectLatches, 0);
        assertEquals(await guardOwners(raw), foreignGuard ? ['N'] : []);
        const after = await h.executionState.get(settled.id);
        assertEquals(after?.status, 'completed');
        assertEquals(after?.completedAt, settled.completedAt, `${concept}: M's row was rewritten`);
        assertEquals(after?.duration, settled.duration);
        let quarantines = 0;
        for await (const _ of raw.list({ prefix: ['workers', 'idempotency', 'quarantined'] })) {
          quarantines += 1;
        }
        assertEquals(quarantines, 0, `${concept}: settled M must not be quarantined`);
      });
    }
  });
}
