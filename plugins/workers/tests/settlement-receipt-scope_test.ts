/**
 * Round-5 receipt-scoped settlement proof regressions for #2667.
 *
 * Every scenario runs for both jobs and tasks on the in-memory KV adapter with fault injection.
 * Provider calls are attributed to the queue message ID that was in hand when the provider ran,
 * so a replay of the original receipt is visible as a repeated message ID.
 */
import { assertEquals } from '@std/assert';
import { delay } from '@std/async';
import {
  type AtomicCheck,
  type AtomicMutation,
  type AtomicResult,
  type KvKey,
  type KvSetOptions,
  MemoryKvAdapter,
} from '@netscript/kv';
import { isQueueReceiptRetainedError, type MessageContext } from '@netscript/queue';
import { KvExecutionState } from '@netscript/plugin-workers-core/state';
import { KvWorkerIdempotencyStore } from '@netscript/plugin-workers-core/stores';
import { getWorkerSettlementHealth } from '../src/runtime/settlement-recovery.ts';
import { processWorkerJob, processWorkerTask } from '../worker/job-dispatcher.ts';
import { recoveryContext } from '../worker/test_utils/redis-worker-context.ts';
import type { WorkerDispatchContext } from '../worker/worker-options.ts';

type Concept = 'job' | 'task';
type Nack = { requeue?: boolean; preserveDeliveryCount?: boolean };
type Attempt = Readonly<{ outcome: 'acked' | 'handback' | 'retained' | 'failed'; nacks: Nack[] }>;
const HANDBACK: Nack = { requeue: true, preserveDeliveryCount: true };

/** In-memory KV with targeted settlement fault switches. */
class FaultingMemoryKv extends MemoryKvAdapter {
  failPendingDeletes = false;
  failComplete = false;
  failMarkApplied = false;
  failQuarantine = false;
  /** Optional pause hook awaited before a markApplied commit (applied or pending-complete set). */
  beforeMarkApplied?: () => Promise<void>;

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
    const touches = (type: 'set' | 'delete', segment: string): boolean =>
      mutations.some((m) =>
        m.type === type && m.key[0] === 'workers' && m.key[1] === 'idempotency' &&
        m.key[2] === segment
      );
    if (this.failPendingDeletes && touches('delete', 'pending-complete')) {
      throw new Error('simulated pending-complete cleanup failure');
    }
    const markApplied = touches('set', 'applied') || touches('set', 'pending-complete');
    if (markApplied && this.beforeMarkApplied) await this.beforeMarkApplied();
    if (this.failMarkApplied && markApplied) {
      throw new Error('simulated markApplied write failure');
    }
    if (this.failQuarantine && touches('set', 'quarantined')) {
      throw new Error('simulated quarantine marker write failure');
    }
    return await super.atomic(checks, mutations);
  }
}

/** One simulated worker process: its own idempotency store, execution state, and provider log. */
class Harness {
  readonly calls: string[] = [];
  readonly kv = new FaultingMemoryKv();
  current = '';

  constructor(readonly concept: Concept, readonly appliedTtlMs: number) {}

  process(shutdownSignal?: AbortSignal): Readonly<{
    idempotency: KvWorkerIdempotencyStore;
    executionState: KvExecutionState;
    dispatch: WorkerDispatchContext;
  }> {
    const idempotency = new KvWorkerIdempotencyStore({
      kv: this.kv,
      appliedTtlMs: this.appliedTtlMs,
    });
    const executionState = new KvExecutionState({ kv: this.kv, workerId: `r5-${this.concept}` });
    const dispatch = {
      ...recoveryContext(idempotency, {
        execute: () => {
          this.calls.push(this.current);
          return Promise.resolve({ success: true, duration: 1, result: { by: this.current } });
        },
      }, shutdownSignal),
      executionState,
    };
    return { idempotency, executionState, dispatch };
  }

  async deliver(
    dispatch: WorkerDispatchContext,
    messageId: string,
    deliveryCount = 1,
    key = `r5-key-${this.concept}`,
  ): Promise<Attempt> {
    this.current = messageId;
    const nacks: Nack[] = [];
    const delivery: MessageContext = {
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
    const id = `r5-${this.concept}`;
    try {
      await (this.concept === 'job'
        ? processWorkerJob(dispatch, {
          jobId: id,
          topic: 'jobs',
          triggeredBy: 'queue',
          idempotencyKey: key,
        }, delivery)
        : processWorkerTask(dispatch, {
          taskId: id,
          topic: 'tasks',
          triggeredBy: 'queue',
          idempotencyKey: key,
        }, delivery));
    } catch (error) {
      return { outcome: isQueueReceiptRetainedError(error) ? 'retained' : 'failed', nacks };
    }
    return { outcome: nacks.length === 0 ? 'acked' : 'handback', nacks };
  }

  /** Dispatch without any queue receipt (direct invocation); resolves `false` when it throws. */
  async direct(dispatch: WorkerDispatchContext, key = `r5-key-${this.concept}`): Promise<boolean> {
    this.current = 'direct';
    const id = `r5-${this.concept}`;
    try {
      await (this.concept === 'job'
        ? processWorkerJob(dispatch, {
          jobId: id,
          topic: 'jobs',
          triggeredBy: 'queue',
          idempotencyKey: key,
        })
        : processWorkerTask(dispatch, {
          taskId: id,
          topic: 'tasks',
          triggeredBy: 'queue',
          idempotencyKey: key,
        }));
      return true;
    } catch {
      return false;
    }
  }

  async rows(state: KvExecutionState, status: 'completed' | 'running'): Promise<number> {
    return (await state.listByStatus(status, { concept: this.concept })).length;
  }
}

async function forEachConcept(
  appliedTtlMs: number,
  run: (h: Harness) => Promise<void>,
): Promise<void> {
  for (const concept of ['job', 'task'] as const) {
    const harness = new Harness(concept, appliedTtlMs);
    try {
      await run(harness);
    } finally {
      await harness.kv.close();
    }
  }
}

Deno.test("Round-4 F1: repeated same-process delivery of a distinct receipt is never acked from another receipt's pending guard (TTL 0, jobs and tasks)", async () => {
  await forEachConcept(0, async (h) => {
    const p = h.process();
    h.kv.failPendingDeletes = true;
    assertEquals((await h.deliver(p.dispatch, 'msg-1')).outcome, 'acked');
    assertEquals(h.calls, ['msg-1']);

    // While msg-1's guard cannot be cleared, every msg-2 attempt hands back without a charge.
    for (let attempt = 0; attempt < 3; attempt++) {
      const blocked = await h.deliver(p.dispatch, 'msg-2');
      assertEquals(blocked, { outcome: 'handback', nacks: [HANDBACK] }, `${h.concept} #${attempt}`);
    }
    assertEquals(h.calls, ['msg-1'], `${h.concept}: msg-2 must not be synthesized as applied`);

    h.kv.failPendingDeletes = false;
    assertEquals((await h.deliver(p.dispatch, 'msg-2')).outcome, 'acked');
    assertEquals(h.calls, ['msg-1', 'msg-2']);
    assertEquals(await h.rows(p.executionState, 'completed'), 2);

    // The original receipt still never replays.
    assertEquals((await h.deliver(h.process().dispatch, 'msg-1', 2)).outcome, 'acked');
    assertEquals(h.calls, ['msg-1', 'msg-2']);
  });
});

for (const variant of ['ttl-0', 'ttl-expired', 'ttl-live-then-expired'] as const) {
  Deno.test(`Round-4 F2: Case (a) original receipt never replays after a distinct receipt repairs its row (${variant}, jobs and tasks)`, async () => {
    const ttl = variant === 'ttl-0' ? 0 : 20;
    await forEachConcept(ttl, async (h) => {
      const original = h.process();
      h.kv.failComplete = true;
      assertEquals(await h.deliver(original.dispatch, 'msg-1'), {
        outcome: 'handback',
        nacks: [HANDBACK],
      });
      h.kv.failComplete = false;
      if (variant === 'ttl-expired') await delay(40);

      // A distinct receipt reusing the caller key repairs msg-1's exact row first.
      const other = h.process();
      assertEquals((await h.deliver(other.dispatch, 'msg-2')).outcome, 'acked');
      const expectedCalls = variant === 'ttl-live-then-expired' ? ['msg-1'] : ['msg-1', 'msg-2'];
      assertEquals(h.calls, expectedCalls, `${h.concept}: msg-2 runs only without a live marker`);
      assertEquals(await h.rows(other.executionState, 'running'), 0);
      // Let every applied marker (msg-1's and msg-2's) expire before the original redelivers.
      if (variant !== 'ttl-0') await delay(40);

      // The retained original receipt redelivers with its original ID and count: no replay,
      // whether it lands on the original process or a fresh one.
      assertEquals((await h.deliver(h.process().dispatch, 'msg-1')).outcome, 'acked');
      assertEquals((await h.deliver(original.dispatch, 'msg-1')).outcome, 'acked');
      assertEquals(h.calls, expectedCalls, `${h.concept}: original receipt must not replay`);
      assertEquals(await h.rows(other.executionState, 'completed'), expectedCalls.length);
    });
  });
}

Deno.test('Round-4 F3: Case (b) background pump settlement never lets the retained receipt replay (TTL 0, jobs and tasks)', async () => {
  await forEachConcept(0, async (h) => {
    const shutdown = new AbortController();
    try {
      const p = h.process(shutdown.signal);
      h.kv.failMarkApplied = true;
      h.kv.failQuarantine = true;
      assertEquals((await h.deliver(p.dispatch, 'msg-1')).outcome, 'retained');
      assertEquals(getWorkerSettlementHealth(p.idempotency).unpersistedEffectLatches, 1);

      // KV recovers before the receipt redelivers; the background pass settles the row.
      h.kv.failMarkApplied = false;
      h.kv.failQuarantine = false;
      const deadline = Date.now() + 5_000;
      while (getWorkerSettlementHealth(p.idempotency).unpersistedEffectLatches > 0) {
        if (Date.now() > deadline) throw new Error('pump did not settle the latch');
        await delay(15);
      }
      assertEquals(await h.rows(p.executionState, 'completed'), 1);

      // The original receipt redelivers on the same process and on a fresh one: no replay.
      assertEquals((await h.deliver(p.dispatch, 'msg-1')).outcome, 'acked');
      assertEquals((await h.deliver(h.process().dispatch, 'msg-1')).outcome, 'acked');
      assertEquals(h.calls, ['msg-1']);
      assertEquals(await h.rows(p.executionState, 'completed'), 1);

      // A distinct receipt reusing the caller key still runs its own effect at TTL 0.
      assertEquals((await h.deliver(p.dispatch, 'msg-2')).outcome, 'acked');
      assertEquals(h.calls, ['msg-1', 'msg-2']);
    } finally {
      shutdown.abort();
    }
  });
});

Deno.test("Round-5 audit: a distinct receipt that meets another receipt's in-process latch is neither acked from it nor lets it replay (TTL 0, jobs and tasks)", async () => {
  await forEachConcept(0, async (h) => {
    const p = h.process();
    h.kv.failMarkApplied = true;
    h.kv.failQuarantine = true;
    assertEquals((await h.deliver(p.dispatch, 'msg-1')).outcome, 'retained');

    // While settlement still fails, the distinct receipt keeps its native receipt uncharged.
    assertEquals((await h.deliver(p.dispatch, 'msg-2')).outcome, 'retained');
    assertEquals(h.calls, ['msg-1']);

    // KV recovers: msg-2 settles msg-1's latch on the way through, then runs its own effect.
    h.kv.failMarkApplied = false;
    h.kv.failQuarantine = false;
    assertEquals((await h.deliver(p.dispatch, 'msg-2')).outcome, 'acked');
    assertEquals(h.calls, ['msg-1', 'msg-2'], `${h.concept}: msg-2 must run its own effect`);
    assertEquals(getWorkerSettlementHealth(p.idempotency).unpersistedEffectLatches, 0);

    // The original receipt acks without replay on either process.
    assertEquals((await h.deliver(p.dispatch, 'msg-1')).outcome, 'acked');
    assertEquals((await h.deliver(h.process().dispatch, 'msg-1')).outcome, 'acked');
    assertEquals(h.calls, ['msg-1', 'msg-2']);
    assertEquals(await h.rows(p.executionState, 'completed'), 2);
  });
});

Deno.test('Round-5 audit: a concurrent duplicate of the same receipt that waits on in-flight settlement never replays (TTL 0, jobs and tasks)', async () => {
  await forEachConcept(0, async (h) => {
    const p = h.process();
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    h.kv.beforeMarkApplied = async () => {
      h.kv.beforeMarkApplied = undefined;
      entered.resolve();
      await release.promise;
    };
    const first = h.deliver(p.dispatch, 'msg-1', 1);
    await entered.promise;
    // The broker redelivers the same receipt while delivery #1 is still settling.
    const second = h.deliver(p.dispatch, 'msg-1', 2);
    await delay(20);
    release.resolve();
    const [a, b] = await Promise.all([first, second]);
    assertEquals([a.outcome, b.outcome], ['acked', 'acked']);
    assertEquals(h.calls, ['msg-1'], `${h.concept}: same receipt must not replay`);
    assertEquals(await h.rows(p.executionState, 'completed'), 1);
  });
});

Deno.test("Round-5 audit: a queue receipt that repairs a direct dispatch's stranded row still runs its own effect (TTL 0, jobs and tasks)", async () => {
  await forEachConcept(0, async (h) => {
    const p = h.process();
    h.kv.failComplete = true;
    assertEquals(await h.direct(p.dispatch), false, 'direct Case (a) surfaces the failure');
    h.kv.failComplete = false;
    assertEquals(await h.rows(p.executionState, 'running'), 1);

    assertEquals((await h.deliver(h.process().dispatch, 'msg-q')).outcome, 'acked');
    assertEquals(h.calls, ['direct', 'msg-q'], `${h.concept}: queue receipt must run its effect`);
    assertEquals(await h.rows(p.executionState, 'running'), 0);
    assertEquals(await h.rows(p.executionState, 'completed'), 2);
  });
});
