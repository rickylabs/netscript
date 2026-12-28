import { assert, assertEquals, assertRejects } from '@std/assert';
import { delay } from '@std/async';
import { stub } from '@std/testing/mock';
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
import { getWorkerSettlementMetricInstruments } from '@netscript/telemetry/instrumentation';
import {
  getWorkerSettlementHealth,
  WORKER_SETTLEMENT_QUARANTINE_REASON,
} from '../../src/runtime/settlement-recovery.ts';
import { processWorkerJob, processWorkerTask } from '../../worker/job-dispatcher.ts';
import { recoveryContext } from '../../worker/test_utils/redis-worker-context.ts';
import { Worker } from '../../worker/worker.ts';
import type { WorkerDispatchContext } from '../../worker/worker-options.ts';

async function withTempKvPath(run: (path: string) => Promise<void>): Promise<void> {
  const dir = await Deno.makeTempDir({ prefix: 'worker-kv-2667-' });
  try {
    await run(`${dir}/kv.sqlite`);
  } finally {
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

function isIdempotencyWrite(mutations: AtomicMutation[], kind: 'applied' | 'quarantined'): boolean {
  return mutations.some((m) =>
    m.type === 'set' && m.key[0] === 'workers' && m.key[1] === 'idempotency' && m.key[2] === kind
  );
}

function isExecutionStatusWrite(key: KvKey, value: unknown, status: string): boolean {
  return key[0] === 'workers' && key[1] === 'executions' &&
    typeof value === 'object' && value !== null && 'status' in value && value.status === status;
}

function extractDeliveryCount(value: unknown): number | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const candidate = '__fedify_payload__' in value
    ? (value as { __fedify_payload__?: unknown }).__fedify_payload__
    : value;
  if (typeof candidate === 'object' && candidate !== null && 'deliveryCount' in candidate) {
    return Number((candidate as { deliveryCount?: unknown }).deliveryCount);
  }
  return undefined;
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

function enqueueConcept(
  concept: 'job' | 'task',
  jobQueue: QueueDenoKvAdapter<JobMessage>,
  taskQueue: QueueDenoKvAdapter<TaskMessage>,
  id: string,
  idempotencyKey: string,
): Promise<void> {
  return concept === 'job'
    ? jobQueue.enqueue({ jobId: id, topic: 'jobs', triggeredBy: 'queue', idempotencyKey })
    : taskQueue.enqueue({ taskId: id, topic: 'tasks', triggeredBy: 'queue', idempotencyKey });
}

function spyDelivery(messageId: string, deliveryCount: number) {
  let acks = 0;
  const nacks: Array<Record<string, unknown> | undefined> = [];
  const context: MessageContext = {
    messageId,
    deliveryCount,
    enqueuedAt: new Date(),
    headers: {},
    ack: () => {
      acks += 1;
      return Promise.resolve();
    },
    nack: (opts) => {
      nacks.push(opts as Record<string, unknown> | undefined);
      return Promise.resolve();
    },
  };
  return { context, acks: () => acks, nacks };
}

Deno.test('Case (a): applied marker links stranded execution id and redelivery finishes running -> completed without provider replay (jobs and tasks, including fresh store)', async () => {
  for (const concept of ['job', 'task'] as const) {
    await withTempKvPath(async (path) => {
      const rawKv = await Deno.openKv(path);
      try {
        let failFirstComplete = true;
        class CompleteFaultOnceKv extends DenoKvAdapter {
          override set(key: KvKey, value: unknown, options?: KvSetOptions): Promise<void> {
            if (isExecutionStatusWrite(key, value, 'completed') && failFirstComplete) {
              failFirstComplete = false;
              return Promise.reject(new Error('SQLITE_IOERR_WRITE: completion write refused'));
            }
            return super.set(key, value, options);
          }
        }

        const storage = new CompleteFaultOnceKv(rawKv);
        const executionState = new KvExecutionState({ kv: storage, workerId: `case-a-${concept}` });
        const idempotency = new KvWorkerIdempotencyStore({ kv: storage });
        const deadLetters = new KvDeadLetterStore<JobMessage>({
          kv: storage,
          queueName: `case-a-${concept}-dlq`,
        });
        let providerEffects = 0;
        const jobQueue = QueueDenoKvAdapter.withKv<JobMessage>(rawKv, `case-a-${concept}-jobs`);
        const taskQueue = QueueDenoKvAdapter.withKv<TaskMessage>(rawKv, `case-a-${concept}-tasks`);
        const dispatch = recoveryContext(idempotency, {
          execute: () => {
            providerEffects += 1;
            return Promise.resolve({ success: true, duration: 1, result: { ok: concept } });
          },
        });
        const worker = new Worker({
          ...dispatch,
          workerId: `case-a-${concept}`,
          queueName: `case-a-${concept}-jobs`,
          concurrency: 1,
          queue: jobQueue,
          taskQueue,
          executionState,
          deadLetters,
        });
        const started = worker.start();
        void started.catch(() => {});

        try {
          await enqueueConcept(concept, jobQueue, taskQueue, `case-a-${concept}`, 'case-a-k1');
          await until(async () =>
            (await executionState.listByStatus('completed', { concept })).length === 1
          );
          await delay(80);
          assertEquals(providerEffects, 1, `${concept}: provider must execute exactly once`);
          assertEquals((await executionState.listByStatus('running', { concept })).length, 0);
          assertEquals((await executionState.listByStatus('failed', { concept })).length, 0);
          assertEquals(await deadLetters.depth(), 0);
          assertEquals((await executionState.listByStatus('completed', { concept }))[0].result, {
            ok: concept,
          });
          assertEquals(worker.healthStatus.settlement?.repairedCompletions, 1);

          // Cross-process / restart proof: repair using ONLY durable appliedExecutionId in KV.
          failFirstComplete = true;
          const first = spyDelivery(`cross-${concept}`, 1);
          await invokeConcept(
            concept,
            { ...dispatch, executionState, deadLetters },
            'case-a-cross',
            'case-a-cross-k',
            first.context,
          );
          assertEquals(first.acks(), 0, `${concept}: Case (a) must not silently ack while running`);
          assertEquals(first.nacks, [{ requeue: true, preserveDeliveryCount: true }]);
          assertEquals((await executionState.listByStatus('running', { concept })).length, 1);

          const restartedStore = new KvWorkerIdempotencyStore({ kv: storage });
          const restartedCtx = {
            ...recoveryContext(restartedStore, {
              execute: () => {
                providerEffects += 1;
                return Promise.resolve({ success: true, duration: 1 });
              },
            }),
            executionState,
            deadLetters,
          };
          const redelivery = spyDelivery(`cross-${concept}`, 1);
          await invokeConcept(
            concept,
            restartedCtx,
            'case-a-cross',
            'case-a-cross-k',
            redelivery.context,
          );
          assertEquals(redelivery.nacks.length, 0);
          assertEquals(providerEffects, 2, `${concept}: cross-process repair must not replay`);
          assertEquals((await executionState.listByStatus('running', { concept })).length, 0);
          assertEquals((await executionState.listByStatus('completed', { concept })).length, 2);
        } finally {
          await worker.stop();
          await started;
        }
      } finally {
        rawKv.close();
      }
    });
  }
});

Deno.test('Case (b): unconfirmed markApplied durably quarantines job and task deliveries and blocks Option 2 live-claim takeover replay', async () => {
  for (const concept of ['job', 'task'] as const) {
    await withTempKvPath(async (path) => {
      const rawKv = await Deno.openKv(path);
      try {
        class MarkAppliedFailingKv extends DenoKvAdapter {
          override atomic(
            checks: AtomicCheck[],
            mutations: AtomicMutation[],
          ): Promise<AtomicResult> {
            if (isIdempotencyWrite(mutations, 'applied')) {
              return Promise.reject(new Error('SQLITE_IOERR_FSYNC: markApplied unconfirmed'));
            }
            return super.atomic(checks, mutations);
          }
        }

        const storage = new MarkAppliedFailingKv(rawKv);
        const executionState = new KvExecutionState({ kv: storage, workerId: `case-b-${concept}` });
        const idempotency = new KvWorkerIdempotencyStore({ kv: storage, activeTtlMs: 25 });
        const deadLetters = new KvDeadLetterStore<JobMessage>({
          kv: storage,
          queueName: `case-b-${concept}-dlq`,
        });
        let providerEffects = 0;
        const context = {
          ...recoveryContext(idempotency, {
            execute: () => {
              providerEffects += 1;
              return Promise.resolve({ success: true, duration: 1, result: { charged: true } });
            },
          }),
          executionState,
          deadLetters,
        };

        const d1 = spyDelivery(`msg-b-${concept}`, 1);
        await invokeConcept(concept, context, 'case-b-work', `case-b-key-${concept}`, d1.context);
        assertEquals(providerEffects, 1);
        assertEquals(d1.nacks.length, 0, 'durable quarantine must not issue a counted requeue');
        assertEquals(await deadLetters.depth(), 0);
        assertEquals((await executionState.listByStatus('running', { concept })).length, 0);
        assertEquals((await executionState.listByStatus('completed', { concept })).length, 0);
        assertEquals((await executionState.listByStatus('failed', { concept })).length, 0);

        const quarantinedRows = await executionState.listByStatus('quarantined', { concept });
        assertEquals(quarantinedRows.length, 1);
        assert(quarantinedRows[0].error?.includes(WORKER_SETTLEMENT_QUARANTINE_REASON));

        const key = `${concept}:case-b-work:case-b-key-${concept}`;
        const marker = await idempotency.getQuarantined(key);
        assertEquals(marker?.reason, WORKER_SETTLEMENT_QUARANTINE_REASON);
        assertEquals(marker?.executionId, quarantinedRows[0].id);

        // Option 2 negative proof: higher deliveryCount + activeTtlMs expiry + fresh store.
        await delay(40);
        const freshCtx = {
          ...context,
          idempotency: new KvWorkerIdempotencyStore({ kv: storage, activeTtlMs: 25 }),
        };
        const d2 = spyDelivery(`msg-b-${concept}`, 2);
        const d3 = spyDelivery(`msg-b-${concept}`, 3);
        await invokeConcept(concept, freshCtx, 'case-b-work', `case-b-key-${concept}`, d2.context);
        await invokeConcept(concept, freshCtx, 'case-b-work', `case-b-key-${concept}`, d3.context);
        assertEquals(providerEffects, 1, `${concept}: quarantined delivery must never auto-replay`);
        assertEquals(d2.nacks.length + d3.nacks.length, 0);
        assertEquals(getWorkerSettlementHealth(idempotency).quarantinedDeliveries, 1);
      } finally {
        rawKv.close();
      }
    });
  }
});

Deno.test('Case (b) quarantine-write failure: retains native receipt without ack or counted requeue, holds in-process latch blocking claim takeover, emits KV-independent health/metrics/logs, and settles on recovery (jobs and tasks)', async () => {
  for (const concept of ['job', 'task'] as const) {
    await withTempKvPath(async (path) => {
      const rawKv = await Deno.openKv(path);
      try {
        let blockMarkApplied = true;
        let blockQuarantine = true;
        let quarantineWriteAttempts = 0;

        class OutageKv extends DenoKvAdapter {
          override atomic(
            checks: AtomicCheck[],
            mutations: AtomicMutation[],
          ): Promise<AtomicResult> {
            if (blockMarkApplied && isIdempotencyWrite(mutations, 'applied')) {
              return Promise.reject(new Error('SQLITE_IOERR_WRITE: markApplied refused'));
            }
            if (blockQuarantine && isIdempotencyWrite(mutations, 'quarantined')) {
              quarantineWriteAttempts += 1;
              return Promise.reject(new Error('SQLITE_IOERR_WRITE: quarantine write refused'));
            }
            return super.atomic(checks, mutations);
          }
        }

        const storage = new OutageKv(rawKv);
        const executionState = new KvExecutionState({ kv: storage, workerId: `latch-${concept}` });
        const idempotency = new KvWorkerIdempotencyStore({ kv: storage });
        const deadLetters = new KvDeadLetterStore<JobMessage>({
          kv: storage,
          queueName: `latch-${concept}-dlq`,
        });

        let claimCalls = 0;
        const origClaim = idempotency.claim.bind(idempotency);
        using _claimStub = stub(idempotency, 'claim', (input) => {
          claimCalls += 1;
          return origClaim(input);
        });

        let otelQuarantineFailures = 0;
        const instruments = getWorkerSettlementMetricInstruments();
        const origAdd = instruments.settlementQuarantineFailures.add.bind(
          instruments.settlementQuarantineFailures,
        );
        using _metricStub = stub(instruments.settlementQuarantineFailures, 'add', (val, attrs) => {
          otelQuarantineFailures += val;
          return origAdd(val, attrs);
        });

        const loggedErrors: string[] = [];
        const origErr = console.error;
        using _logStub = stub(console, 'error', (...args: unknown[]) => {
          loggedErrors.push(args.map(String).join(' '));
          origErr(...args);
        });

        const enqueuedDeliveryCounts: number[] = [];
        const queueKv = new Proxy(rawKv, {
          get(target, prop, receiver) {
            if (prop === 'enqueue') {
              return (value: unknown, options?: { delay?: number }) => {
                const count = extractDeliveryCount(value);
                if (count !== undefined) enqueuedDeliveryCounts.push(count);
                return target.enqueue(value, options);
              };
            }
            const member = Reflect.get(target, prop, receiver);
            return typeof member === 'function' ? member.bind(target) : member;
          },
        });

        let providerEffects = 0;
        const jobQueue = QueueDenoKvAdapter.withKv<JobMessage>(queueKv, `latch-${concept}-jobs`);
        const taskQueue = QueueDenoKvAdapter.withKv<TaskMessage>(queueKv, `latch-${concept}-tasks`);
        const dispatch = recoveryContext(idempotency, {
          execute: () => {
            providerEffects += 1;
            return Promise.resolve({ success: true, duration: 1, result: { sideEffect: 1 } });
          },
        });
        const worker = new Worker({
          ...dispatch,
          workerId: `latch-${concept}`,
          queueName: `latch-${concept}-jobs`,
          concurrency: 1,
          queue: jobQueue,
          taskQueue,
          executionState,
          deadLetters,
        });

        // 1. Direct queued-context check + Option 2 deliveryCount=2 takeover probe.
        const directDispatch = { ...dispatch, executionState, deadLetters };
        const d1 = spyDelivery(`direct-latch-${concept}`, 1);
        const err1 = await assertRejects(() =>
          invokeConcept(
            concept,
            directDispatch,
            'latch-direct',
            `latch-direct-${concept}`,
            d1.context,
          )
        );
        assert(isQueueReceiptRetainedError(err1));
        assertEquals(d1.acks(), 0);
        assertEquals(d1.nacks.length, 0);
        assertEquals(providerEffects, 1);
        assertEquals(claimCalls, 1);
        assertEquals(worker.healthStatus.status, 'degraded');
        assertEquals(worker.healthStatus.childHealth.dependencyReady, false);
        assertEquals(worker.healthStatus.settlement?.unpersistedEffectLatches, 1);
        assertEquals(worker.healthStatus.settlement?.quarantineWriteFailures, 1);
        assertEquals(otelQuarantineFailures, 1);
        assert(
          loggedErrors.some((line) => line.includes('worker.settlement.quarantine_write_failed')),
        );

        const d2 = spyDelivery(`direct-latch-${concept}`, 2);
        const err2 = await assertRejects(() =>
          invokeConcept(
            concept,
            directDispatch,
            'latch-direct',
            `latch-direct-${concept}`,
            d2.context,
          )
        );
        assert(isQueueReceiptRetainedError(err2));
        assertEquals(claimCalls, 1, 'latched redelivery must never re-enter idempotency.claim()');
        assertEquals(providerEffects, 1, 'latched redelivery must never replay external provider');
        assertEquals(d2.acks(), 0);
        assertEquals(d2.nacks.length, 0);
        assertEquals(worker.healthStatus.settlement?.quarantineWriteFailures, 2);

        blockQuarantine = false;
        await invokeConcept(
          concept,
          directDispatch,
          'latch-direct',
          `latch-direct-${concept}`,
          d2.context,
        );
        assertEquals(claimCalls, 1);
        assertEquals(providerEffects, 1);
        assertEquals(worker.healthStatus.settlement?.unpersistedEffectLatches, 0);
        assertEquals((await executionState.listByStatus('quarantined', { concept })).length, 1);

        // 2. Real file-backed DenoKvAdapter + Worker native receipt retention & recovery.
        blockMarkApplied = true;
        blockQuarantine = true;
        quarantineWriteAttempts = 0;
        const started = worker.start();
        void started.catch(() => {});
        try {
          await enqueueConcept(concept, jobQueue, taskQueue, 'latch-e2e', `latch-e2e-${concept}`);
          await until(() => quarantineWriteAttempts >= 2, 8_000);
          assertEquals(
            enqueuedDeliveryCounts,
            [0],
            `${concept}: DenoKvAdapter must retain native receipt with zero counted requeues`,
          );
          assertEquals(providerEffects, 2);
          assertEquals(claimCalls, 2);
          assertEquals(worker.healthStatus.status, 'degraded');
          assertEquals(worker.healthStatus.settlement?.unpersistedEffectLatches, 1);

          // The next attempt completes markApplied + executionState cleanly. The quarantine write
          // stays refused: a running attempt whose markApplied has just failed would quarantine.
          blockMarkApplied = false;
          await until(async () =>
            (await executionState.listByStatus('completed', { concept })).length === 1 &&
            worker.healthStatus.settlement?.unpersistedEffectLatches === 0 &&
            worker.healthStatus.status === 'healthy'
          );
          assertEquals(providerEffects, 2);
          assertEquals(claimCalls, 2);
          assertEquals(enqueuedDeliveryCounts, [0]);
          assertEquals(worker.healthStatus.settlement?.unpersistedEffectLatches, 0);
          assertEquals(worker.healthStatus.status, 'healthy');
          assertEquals(await deadLetters.depth(), 0);
        } finally {
          await worker.stop();
          await started;
        }
      } finally {
        rawKv.close();
      }
    });
  }
});
