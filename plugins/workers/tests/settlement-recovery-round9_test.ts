import { assert, assertEquals } from '@std/assert';
import { metrics } from 'npm:@opentelemetry/api@^1.9.1';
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
import { WorkerAttributes } from '@netscript/telemetry/attributes';
import { createWorkerSettlementMetricInstruments } from '@netscript/telemetry/instrumentation';
import {
  type LatchedUnpersistedEffect,
  WorkerSettlementRecoveryTracker,
} from '../src/runtime/settlement-latch.ts';
import {
  SETTLEMENT_FAILURE_CLASS,
  settleRecoveredCompletion,
} from '../src/runtime/settlement-persistence.ts';
import { getWorkerSettlementHealth } from '../src/runtime/settlement-recovery.ts';
import { processWorkerJob, processWorkerTask } from '../worker/job-dispatcher.ts';
import { recoveryContext } from '../worker/test_utils/redis-worker-context.ts';
import type { WorkerDispatchContext, WorkerExecutionState } from '../worker/worker-options.ts';

type Nack = { requeue?: boolean; preserveDeliveryCount?: boolean };
const HANDBACK: Nack = { requeue: true, preserveDeliveryCount: true };
const isIdempotency = (key: KvKey, kind?: string) =>
  key[0] === 'workers' && key[1] === 'idempotency' && (kind === undefined || key[2] === kind);

/** Durable KV with switchable settlement faults. */
class Round9FaultKv extends DenoKvAdapter {
  loseMarkReply = false;
  readOutage = false;
  appliedFails = false;
  quarantineFails = false;
  completeFails = false;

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

async function withKv(
  run: (storage: Round9FaultKv, raw: Deno.Kv, other: Round9FaultKv) => Promise<void>,
) {
  const dir = await Deno.makeTempDir({ prefix: 'worker-kv-2667-r9-' });
  const raw = await Deno.openKv(`${dir}/kv.sqlite`);
  const otherRaw = await Deno.openKv(`${dir}/other.sqlite`);
  try {
    await run(new Round9FaultKv(raw), raw, new Round9FaultKv(otherRaw));
  } finally {
    raw.close();
    otherRaw.close();
    await Deno.remove(dir, { recursive: true });
  }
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

/** One worker: its own idempotency store over `idempotencyKv` and its own execution store. */
function worker(
  concept: 'job' | 'task',
  idempotencyKv: Round9FaultKv,
  executionKv: Round9FaultKv,
  calls: string[],
  options: Readonly<{ appliedTtlMs?: number; effect?: (marker: string) => Promise<void> }> = {},
) {
  const id = `r9-${concept}`;
  const idempotency = new KvWorkerIdempotencyStore({
    kv: idempotencyKv,
    appliedTtlMs: options.appliedTtlMs ?? 0,
  });
  const executionState = new KvExecutionState({ kv: executionKv, workerId: id });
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
      : processWorkerTask(ctx, { ...common, taskId: id }, receipt(messageId, deliveryCount, nacks));
  };
  const rows = (status: 'running' | 'completed' | 'quarantined') =>
    executionState.listByStatus(status, { concept });
  return { idempotency, executionState, deliver, rows };
}

const retained = (delivery: Promise<void>) =>
  delivery.then(() => false, isQueueReceiptRetainedError);

async function count(raw: Deno.Kv, kind: string): Promise<number> {
  let rows = 0;
  for await (const _ of raw.list({ prefix: ['workers', 'idempotency', kind] })) rows += 1;
  return rows;
}

for (const concept of ['job', 'task'] as const) {
  Deno.test(`Round-9 Finding 1: a helper settles a latch through the originating worker's stores (${concept})`, async () => {
    await withKv(async (storage, _raw, otherKv) => {
      const calls: string[] = [];
      const a = worker(concept, storage, storage, calls, { appliedTtlMs: 60_000 });
      const b = worker(concept, storage, otherKv, calls, { appliedTtlMs: 0 });

      storage.appliedFails = true;
      storage.quarantineFails = true;
      assert(await retained(a.deliver('M')));
      storage.appliedFails = false;
      storage.quarantineFails = false;

      // B shares A's idempotency namespace, so it sees A's latch, but its execution store differs.
      await b.deliver('M', 2);
      assertEquals(getWorkerSettlementHealth(a.idempotency).unpersistedEffectLatches, 0);
      assertEquals((await a.rows('completed')).length, 1, `${concept}: A's row must complete`);
      assertEquals((await a.rows('running')).length, 0);
      assertEquals((await b.rows('completed')).length, 0, `${concept}: B's store is untouched`);

      // A's 60 s applied window still deduplicates distinct N on the same caller key.
      await a.deliver('N');
      assertEquals(calls, ['M'], `${concept}: N must be deduplicated by A's applied marker`);
    });
  });

  Deno.test(`Round-9 Finding 1: a helper that cannot see the row never records settlement (${concept})`, async () => {
    await withKv(async (storage, raw, otherKv) => {
      const calls: string[] = [];
      const a = worker(concept, storage, storage, calls);
      const b = worker(concept, storage, otherKv, calls);

      // Case (a): A's applied mark is durable but its completion fails, so A hands M back.
      storage.completeFails = true;
      const aHandback: Nack[] = [];
      await a.deliver('M', 1, aHandback);
      assertEquals(aHandback, [HANDBACK]);
      storage.completeFails = false;

      const bHandback: Nack[] = [];
      await b.deliver('M', 1, bHandback);
      assertEquals(bHandback, [HANDBACK], `${concept}: B must hand back, not acknowledge`);
      assertEquals(await count(raw, 'settled-receipt'), 0, `${concept}: no settlement recorded`);
      assertEquals((await a.rows('running')).length, 1);

      await a.deliver('M');
      assertEquals((await a.rows('completed')).length, 1);
      assertEquals(calls, ['M']);
    });
  });

  Deno.test(`Round-9 Finding 3: a helper tries every foreign latch so one blocked latch never starves the key (${concept})`, async () => {
    await withKv(async (storage, raw) => {
      const calls: string[] = [];
      const gates = new Map(['M', 'N'].map((m) => [m, {
        started: Promise.withResolvers<void>(),
        release: Promise.withResolvers<void>(),
      }]));
      const w = worker(concept, storage, storage, calls, {
        effect: async (marker) => {
          const gate = gates.get(marker);
          if (!gate) return;
          gate.started.resolve();
          await gate.release.promise;
        },
      });

      // M's claim expires while its handler runs, so N claims the key and runs alongside it.
      const m = retained(w.deliver('M'));
      await gates.get('M')!.started.promise;
      for await (const row of raw.list({ prefix: ['workers', 'idempotency', 'active'] })) {
        await raw.delete(row.key);
      }
      const n = retained(w.deliver('N'));
      await gates.get('N')!.started.promise;

      // M latches first with both writes failing.
      storage.appliedFails = true;
      storage.quarantineFails = true;
      gates.get('M')!.release.resolve();
      assert(await m, `${concept}: M keeps its receipt`);
      // N then commits its pending marker, loses the reply, and latches too.
      storage.appliedFails = false;
      storage.quarantineFails = false;
      storage.loseMarkReply = true;
      gates.get('N')!.release.resolve();
      assert(await n, `${concept}: N keeps its receipt`);
      assertEquals(getWorkerSettlementHealth(w.idempotency).unpersistedEffectLatches, 2);
      storage.readOutage = false;

      // M's quarantine is fenced by N's guard; settling N first unblocks M in the same delivery.
      await w.deliver('R');
      assertEquals(getWorkerSettlementHealth(w.idempotency).unpersistedEffectLatches, 0);
      assertEquals(calls, ['M', 'N'], `${concept}: no effect ran twice`);
      assertEquals((await w.rows('running')).length, 0);
    });
  });
}

Deno.test('Round-9 Finding 5: a failed status read defers recovery without writing the row', async () => {
  let completes = 0;
  const executionState = {
    create: () => Promise.reject(new Error('unused')),
    start: () => Promise.resolve(null),
    progress: () => Promise.resolve(null),
    complete: () => {
      completes += 1;
      return Promise.resolve(null);
    },
    get: () => Promise.reject(new Error('status read unavailable')),
  } as unknown as WorkerExecutionState;
  const outcome = await settleRecoveredCompletion(executionState, 'row-1', {
    status: 'completed',
    exitCode: 0,
  });
  assertEquals(outcome.settled, false);
  assertEquals(completes, 0, 'no completion was written over an unread row');
});

Deno.test('Round-9 Finding 8: the owning worker latch gauge drops when another worker settles it', () => {
  const callbacks: Array<
    (result: { observe(value: number, attributes?: Record<string, unknown>): void }) => void
  > = [];
  const fakeMeter = {
    createObservableGauge: () => ({
      addCallback: (cb: (typeof callbacks)[number]) => callbacks.push(cb),
    }),
    createCounter: () => ({ add: () => {} }),
  };
  const originalGetMeter = metrics.getMeter;
  (metrics as { getMeter: unknown }).getMeter = () => fakeMeter;
  try {
    createWorkerSettlementMetricInstruments();
    const observed = () => {
      const values: Array<{ value: number; workerId: unknown }> = [];
      callbacks.at(-1)!({
        observe: (value, attributes) =>
          values.push({ value, workerId: attributes?.[WorkerAttributes.WORKER_ID] }),
      });
      return values;
    };
    const tracker = new WorkerSettlementRecoveryTracker();
    const entry: LatchedUnpersistedEffect = {
      resolvedKey: 'job:gauge:key',
      claim: {
        claimed: true,
        key: 'job:gauge:key',
        source: 'caller',
        alreadyApplied: false,
        token: 'tok-a',
      },
      concept: 'job',
      targetId: 'gauge',
      executionId: 'row-a',
      completion: { status: 'completed', exitCode: 0 },
      failureClass: SETTLEMENT_FAILURE_CLASS.UNKNOWN_COMMIT_OUTCOME,
      initialError: new Error('kv fault'),
      skipMarkAppliedRetry: false,
      appliedMarkerPersisted: false,
      quarantineMarkerPersisted: false,
      origin: {
        workerId: 'gauge-worker-a',
        idempotency: {} as never,
        executionState: {} as never,
      },
    };
    tracker.setLatch(entry, 'gauge-worker-a');
    assertEquals(observed().filter((o) => o.workerId === 'gauge-worker-a'), [
      { value: 1, workerId: 'gauge-worker-a' },
    ]);
    tracker.clearLatch(entry.resolvedKey, 'gauge-worker-b', 'tok-a');
    assertEquals(observed().filter((o) => o.workerId === 'gauge-worker-a'), []);
  } finally {
    (metrics as { getMeter: unknown }).getMeter = originalGetMeter;
  }
});
