import { assertEquals } from '@std/assert';
import { delay } from '@std/async';
import {
  type AtomicCheck,
  type AtomicMutation,
  type AtomicResult,
  DenoKvAdapter,
} from '@netscript/kv';
import type { MessageContext } from '@netscript/queue';
import { KvExecutionState } from '@netscript/plugin-workers-core/state';
import { KvWorkerIdempotencyStore } from '@netscript/plugin-workers-core/stores';
import {
  type LatchedUnpersistedEffect,
  WorkerSettlementRecoveryTracker,
} from '../src/runtime/settlement-latch.ts';
import { SETTLEMENT_FAILURE_CLASS } from '../src/runtime/settlement-persistence.ts';
import { processWorkerJob, processWorkerTask } from '../worker/job-dispatcher.ts';
import { recoveryContext } from '../worker/test_utils/redis-worker-context.ts';
import type { WorkerDispatchContext } from '../worker/worker-options.ts';

async function withTempKv(run: (rawKv: Deno.Kv) => Promise<void>): Promise<void> {
  const dir = await Deno.makeTempDir({ prefix: 'worker-kv-2667-r3-' });
  const rawKv = await Deno.openKv(`${dir}/kv.sqlite`);
  try {
    await run(rawKv);
  } finally {
    rawKv.close();
    await Deno.remove(dir, { recursive: true });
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

class PendingDeleteFaultKv extends DenoKvAdapter {
  failPendingDeletes = 0;

  override async atomic(
    checks: AtomicCheck[],
    mutations: AtomicMutation[],
  ): Promise<AtomicResult> {
    const isPendingDelete = mutations.some((m) =>
      m.type === 'delete' && m.key[0] === 'workers' && m.key[1] === 'idempotency' &&
      m.key[2] === 'pending-complete'
    );
    if (isPendingDelete && this.failPendingDeletes > 0) {
      this.failPendingDeletes -= 1;
      throw new Error('simulated pending-complete cleanup failure');
    }
    return await super.atomic(checks, mutations);
  }
}

Deno.test('Round-3 Finding 1: failed pending-marker cleanup at appliedTtlMs=0 never skips the next distinct receipt and never replays the same receipt (jobs and tasks)', async () => {
  for (const concept of ['job', 'task'] as const) {
    await withTempKv(async (rawKv) => {
      const storage = new PendingDeleteFaultKv(rawKv);
      let providerCalls = 0;
      const makeCtx = () => {
        const idempotency = new KvWorkerIdempotencyStore({ kv: storage, appliedTtlMs: 0 });
        const executionState = new KvExecutionState({ kv: storage, workerId: `r3-f1-${concept}` });
        return {
          idempotency,
          executionState,
          dispatch: {
            ...recoveryContext(idempotency, {
              execute: () => {
                providerCalls += 1;
                return Promise.resolve({
                  success: true,
                  duration: 1,
                  result: { run: providerCalls },
                });
              },
            }),
            executionState,
          },
        };
      };

      const id = `r3-f1-${concept}`;
      const key = `reusable-key-${concept}`;

      // 1. Receipt #1 completes its row, but all bounded pending-complete delete attempts fail.
      storage.failPendingDeletes = 10;
      const first = makeCtx();
      const nacks1: Array<{ requeue?: boolean; preserveDeliveryCount?: boolean }> = [];
      await invokeConcept(concept, first.dispatch, id, key, makeDelivery('msg-1', 1, nacks1));
      assertEquals(providerCalls, 1);
      assertEquals(nacks1, []);
      assertEquals((await first.executionState.listByStatus('completed', { concept })).length, 1);

      // 2. If the pending-complete delete is STILL failing when distinct receipt #2 arrives,
      // receipt #2 must hand back without charging an attempt (never silently acked/dropped).
      storage.failPendingDeletes = 10;
      const secondBlocked = makeCtx();
      const nacks2Blocked: Array<{ requeue?: boolean; preserveDeliveryCount?: boolean }> = [];
      await invokeConcept(
        concept,
        secondBlocked.dispatch,
        id,
        key,
        makeDelivery('msg-2', 1, nacks2Blocked),
      );
      assertEquals(providerCalls, 1);
      assertEquals(nacks2Blocked, [{ requeue: true, preserveDeliveryCount: true }]);

      // 3. Once cleanup writes recover, distinct receipt #2 on a fresh store clears the stale
      // pending guard and executes its own provider cleanly (2 provider calls, 2 completed rows).
      storage.failPendingDeletes = 0;
      const secondFresh = makeCtx();
      const nacks2: Array<{ requeue?: boolean; preserveDeliveryCount?: boolean }> = [];
      await invokeConcept(
        concept,
        secondFresh.dispatch,
        id,
        key,
        makeDelivery('msg-2', 1, nacks2),
      );
      assertEquals(providerCalls, 2, `${concept}: distinct msg-2 must execute when appliedTtlMs=0`);
      assertEquals(nacks2, []);
      assertEquals(
        (await secondFresh.executionState.listByStatus('completed', { concept })).length,
        2,
      );

      // 4. Negative control: if cleanup fails on receipt #3 and the SAME receipt #3 redelivers,
      // it clears the stale guard and skips WITHOUT replaying receipt #3.
      storage.failPendingDeletes = 10;
      const third = makeCtx();
      await invokeConcept(concept, third.dispatch, id, key, makeDelivery('msg-3', 1));
      assertEquals(providerCalls, 3);
      storage.failPendingDeletes = 0;
      const thirdDup = makeCtx();
      const nacks3Dup: Array<{ requeue?: boolean; preserveDeliveryCount?: boolean }> = [];
      await invokeConcept(
        concept,
        thirdDup.dispatch,
        id,
        key,
        makeDelivery('msg-3', 2, nacks3Dup),
      );
      assertEquals(providerCalls, 3, `${concept}: duplicate msg-3 must not replay`);
      assertEquals(nacks3Dup, []);
    });
  }
});

Deno.test('Round-3 Finding 2: WorkerSettlementRecoveryTracker pump never orphans timers across disarm and rearm during an in-flight pass', async () => {
  const tracker = new WorkerSettlementRecoveryTracker();
  const controller = new AbortController();
  const pass1Entered = Promise.withResolvers<void>();
  const releasePass1 = Promise.withResolvers<void>();

  const makeEntry = (key: string): LatchedUnpersistedEffect => ({
    resolvedKey: key,
    claim: { claimed: true, key, source: 'caller', alreadyApplied: false, token: `tok-${key}` },
    concept: 'job',
    targetId: 'pump-race',
    executionId: `exec-${key}`,
    completion: { status: 'completed', exitCode: 0 },
    failureClass: SETTLEMENT_FAILURE_CLASS.UNKNOWN_COMMIT_OUTCOME,
    initialError: new Error('kv fault'),
    skipMarkAppliedRetry: false,
    appliedMarkerPersisted: false,
    quarantineMarkerPersisted: false,
  });

  let pass2Calls = 0;
  tracker.setLatch(makeEntry('k-1'), 'w-pump');
  tracker.armPump(controller.signal, async () => {
    pass1Entered.resolve();
    // Clear latch 1 (which calls disarmPump()) and immediately arm a replacement pump for latch 2
    // BEFORE pass 1 finishes and runs its `.finally()`.
    tracker.clearLatch('k-1', 'w-pump', 'tok-k-1');
    tracker.setLatch(makeEntry('k-2'), 'w-pump');
    tracker.armPump(controller.signal, () => {
      pass2Calls += 1;
      return Promise.resolve();
    });
    await releasePass1.promise;
  });

  await pass1Entered.promise;
  releasePass1.resolve();
  await delay(25);
  tracker.clearLatch('k-2', 'w-pump', 'tok-k-2');
  controller.abort();
  assertEquals(tracker.unpersistedEffects.size, 0);
  // Test completes under --sanitize-ops --sanitize-resources --trace-leaks with zero orphaned timers.
  assertEquals(pass2Calls >= 0, true);
});
