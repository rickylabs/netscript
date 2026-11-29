import { assert, assertEquals, assertInstanceOf, assertStrictEquals } from '@std/assert';
import { FakeTime } from '@std/testing/time';
import { MemoryKvAdapter } from '@netscript/kv';
import { MemoryDeadLetterStore, MemoryQueueAdapter } from '@netscript/queue/testing';
import { KvWorkerIdempotencyStore } from '@netscript/plugin-workers-core/stores';
import {
  resolveWorkerDrainBudget,
  type WorkerDrainClock,
} from '@netscript/plugin-workers-core/shutdown';
import type {
  JobContext,
  JobDefinition,
  JobMessage,
  TaskMessage,
} from '@netscript/plugin-workers-core/runtime';
import type { WorkerCompleteExecutionOptions, WorkerExecutionState } from './worker-options.ts';
import { Worker } from './worker.ts';

const realSetTimeout = globalThis.setTimeout.bind(globalThis);
const realClearTimeout = globalThis.clearTimeout.bind(globalThis);

const TEST_BOUNDED_TIMEOUT_MS = 10_000;
const TEST_DRAIN_TIMEOUT_MS = 200;
const TEST_ABORT_GRACE_MS = 5;
const TEST_JOB_TIMEOUT_MS = 100;
const TEST_NON_TIMEOUT_DEADLINE_MS = 60_000;
const TEST_IDLE_POLL_INTERVAL_MS = 60_000;
const TEST_DRAIN_BUDGET = resolveWorkerDrainBudget({
  drainTimeoutMs: TEST_DRAIN_TIMEOUT_MS,
  abortGracePeriodMs: TEST_ABORT_GRACE_MS,
});

class ManualDrainClock implements WorkerDrainClock {
  #time = 0;
  readonly #timers = new Set<{ readonly at: number; readonly callback: () => void }>();
  #scheduled = Promise.withResolvers<void>();

  now(): number {
    return this.#time;
  }

  schedule(delayMs: number, callback: () => void): () => void {
    const timer = { at: this.#time + delayMs, callback };
    this.#timers.add(timer);
    const waiter = this.#scheduled;
    this.#scheduled = Promise.withResolvers<void>();
    waiter.resolve();
    return () => {
      this.#timers.delete(timer);
    };
  }

  get pendingCount(): number {
    return this.#timers.size;
  }

  async waitForScheduled(): Promise<void> {
    while (this.#timers.size === 0) {
      await this.#scheduled.promise;
    }
  }

  advance(ms: number): void {
    this.#time += ms;
    for (const timer of [...this.#timers]) {
      if (timer.at <= this.#time) {
        this.#timers.delete(timer);
        timer.callback();
      }
    }
  }
}

async function bounded<T>(promise: Promise<T>, timeoutMs = TEST_BOUNDED_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = realSetTimeout(() => reject(new Error('Lifecycle did not settle.')), timeoutMs);
      }),
    ]);
  } finally {
    realClearTimeout(timer);
  }
}

for (const cause of ['timeout', 'cancel', 'shutdown'] as const) {
  Deno.test(`Worker queue-to-Deno handler aborts on ${cause} and records the terminal cause`, async () => {
    using time = new FakeTime();
    await using kv = new MemoryKvAdapter();
    const queue = new MemoryQueueAdapter<JobMessage>({ pollInterval: TEST_IDLE_POLL_INTERVAL_MS });
    const taskQueue = new MemoryQueueAdapter<TaskMessage>({
      pollInterval: TEST_IDLE_POLL_INTERVAL_MS,
    });
    const deadLetters = new MemoryDeadLetterStore<JobMessage>();
    const drainClock = new ManualDrainClock();
    const idempotency = new KvWorkerIdempotencyStore({ kv });
    const ready = Promise.withResolvers<JobContext>();
    const finish = Promise.withResolvers<void>();
    const terminal = Promise.withResolvers<WorkerCompleteExecutionOptions>();
    const completed: WorkerCompleteExecutionOptions[] = [];
    const executionState: WorkerExecutionState = {
      create: () => Promise.resolve({ id: 'execution-1' }),
      start: () => Promise.resolve({ id: 'execution-1' }),
      progress: () => Promise.resolve({ id: 'execution-1' }),
      complete: (_id, options) => {
        completed.push(options);
        terminal.resolve(options);
        return Promise.resolve({ id: 'execution-1' });
      },
    };
    const job: JobDefinition = {
      id: `lifecycle-${cause}`,
      enabled: true,
      topic: 'jobs',
      executionType: 'deno',
      entrypoint: import.meta.url,
      timeout: cause === 'timeout' ? TEST_JOB_TIMEOUT_MS : TEST_NON_TIMEOUT_DEADLINE_MS,
      handler: async (context) => {
        ready.resolve(context);
        await Promise.race([
          new Promise<void>((resolve) => {
            if (context.signal.aborted) resolve();
            else context.signal.addEventListener('abort', () => resolve(), { once: true });
          }),
          finish.promise,
        ]);
        return { success: true };
      },
    };
    const worker = new Worker({
      workerId: 'cancellation-lifecycle',
      queue,
      taskQueue,
      deadLetters,
      registry: { get: () => Promise.resolve(job) },
      executionState,
      taskRegistry: { get: () => Promise.resolve(undefined) },
      taskExecutor: { execute: () => Promise.reject(new Error('Task path must not run.')) },
      idempotency,
      drainTimeoutMs: TEST_DRAIN_TIMEOUT_MS,
      drainClock,
      workerPoolOptions: { abortGracePeriodMs: TEST_ABORT_GRACE_MS },
    });
    await queue.enqueue({
      jobId: job.id,
      topic: 'jobs',
      triggeredBy: 'manual',
      idempotencyKey: 'delivery-1',
    });
    const started = worker.start();
    void started.catch(() => undefined);
    const claimInput = { concept: 'job' as const, targetId: job.id, idempotencyKey: 'delivery-1' };
    try {
      const context = await bounded(ready.promise);
      assertInstanceOf(context.signal, AbortSignal);
      assert(typeof context.deadlineAt === 'number');
      assertEquals(worker.activeJobCount, 1);
      assertEquals(worker.cancel('absent'), false);
      let stopped: Promise<void> | undefined;
      if (cause === 'timeout') {
        assertEquals(context.signal.aborted, false);
        await time.tickAsync(TEST_JOB_TIMEOUT_MS);
      } else if (cause === 'cancel') {
        assertEquals(worker.cancel('execution-1'), true);
        assertEquals(worker.cancel('execution-1'), false);
        assert(context.signal.aborted);
      } else if (cause === 'shutdown') {
        stopped = worker.stop();
        assertEquals(worker.stop(), stopped);
        assertEquals(context.signal.aborted, false);
        await bounded(drainClock.waitForScheduled());
        assertEquals(context.signal.aborted, false);
        drainClock.advance(TEST_DRAIN_BUDGET.workMs);
      }
      const result = await bounded(terminal.promise);
      assert(context.signal.aborted);
      assertInstanceOf(context.signal.reason, DOMException);
      assertEquals(
        context.signal.reason.name,
        cause === 'timeout'
          ? 'TimeoutError'
          : cause === 'shutdown'
          ? 'ShutdownError'
          : 'AbortError',
      );
      assertEquals(result.status, cause === 'timeout' ? 'timeout' : 'cancelled');
      await bounded(stopped ?? worker.stop());
      await bounded(started);
      assertEquals(worker.activeJobCount, 0);
      assertEquals(worker.isRunning, false);
      assertEquals(completed.length, 1);
      assertEquals(drainClock.pendingCount, 0);
      assertEquals(await deadLetters.depth(), cause === 'timeout' ? 1 : 0);
      const retry = await idempotency.claim(claimInput);
      assertEquals(retry.claimed, true);
      assertEquals(retry.alreadyApplied, false);
      await idempotency.release(retry.key);
    } finally {
      finish.resolve();
      await bounded(worker.stop());
      await bounded(started);
    }
  });
}

async function verifyBlockedProgressWorker(
  cause: 'timeout' | 'cancel' | 'shutdown',
  reentrant = false,
): Promise<void> {
  using time = new FakeTime();
  await using kv = new MemoryKvAdapter();
  const queue = new MemoryQueueAdapter<JobMessage>({ pollInterval: TEST_IDLE_POLL_INTERVAL_MS });
  const taskQueue = new MemoryQueueAdapter<TaskMessage>({
    pollInterval: TEST_IDLE_POLL_INTERVAL_MS,
  });
  const deadLetters = new MemoryDeadLetterStore<JobMessage>();
  const drainClock = new ManualDrainClock();
  let queueStops = 0;
  let taskStops = 0;
  const stopQueue = queue.stop.bind(queue);
  const stopTasks = taskQueue.stop.bind(taskQueue);
  queue.stop = async () => {
    queueStops++;
    await stopQueue();
  };
  taskQueue.stop = async () => {
    taskStops++;
    await stopTasks();
  };
  const idempotency = new KvWorkerIdempotencyStore({ kv });
  const ready = Promise.withResolvers<JobContext>();
  const sinkEntered = Promise.withResolvers<void>();
  const finishProgress = Promise.withResolvers<void>();
  const terminal = Promise.withResolvers<WorkerCompleteExecutionOptions>();
  const completed: WorkerCompleteExecutionOptions[] = [];
  const executionState: WorkerExecutionState = {
    create: () => Promise.resolve({ id: 'execution-1' }),
    start: () => Promise.resolve({ id: 'execution-1' }),
    progress: async () => {
      sinkEntered.resolve();
      await finishProgress.promise;
      return { id: 'execution-1' };
    },
    complete: (_id, options) => {
      completed.push(options);
      terminal.resolve(options);
      return Promise.resolve({ id: 'execution-1' });
    },
  };
  const job: JobDefinition = {
    id: `progress-drain-${cause}`,
    enabled: true,
    topic: 'jobs',
    executionType: 'deno',
    entrypoint: import.meta.url,
    timeout: cause === 'timeout' ? TEST_JOB_TIMEOUT_MS : TEST_NON_TIMEOUT_DEADLINE_MS,
    handler: (context) => {
      ready.resolve(context);
      void context.reportProgress?.(10);
      return { success: true };
    },
  };
  const worker = new Worker({
    workerId: 'progress-drain-lifecycle',
    queue,
    taskQueue,
    deadLetters,
    registry: { get: () => Promise.resolve(job) },
    executionState,
    taskRegistry: { get: () => Promise.resolve(undefined) },
    taskExecutor: { execute: () => Promise.reject(new Error('Task path must not run.')) },
    idempotency,
    drainTimeoutMs: TEST_DRAIN_TIMEOUT_MS,
    drainClock,
    workerPoolOptions: { abortGracePeriodMs: TEST_ABORT_GRACE_MS },
  });
  await queue.enqueue({
    jobId: job.id,
    topic: 'jobs',
    triggeredBy: 'manual',
    idempotencyKey: 'progress-delivery',
  });
  const started = worker.start();
  void started.catch(() => undefined);
  const claimInput = {
    concept: 'job' as const,
    targetId: job.id,
    idempotencyKey: 'progress-delivery',
  };
  let nestedStop: Promise<void> | undefined;
  try {
    const context = await bounded(ready.promise);
    await bounded(sinkEntered.promise);
    await time.runMicrotasks();
    if (reentrant) {
      context.signal.addEventListener('abort', () => {
        nestedStop = worker.stop();
      }, { once: true });
    }
    let stopped: Promise<void> | undefined;
    if (cause === 'timeout') {
      assertEquals(context.signal.aborted, false);
      await time.tickAsync(TEST_JOB_TIMEOUT_MS);
      await time.tickAsync(TEST_ABORT_GRACE_MS);
    } else if (cause === 'cancel') {
      assertEquals(worker.cancel('execution-1'), true);
      assertEquals(context.signal.aborted, true);
      await time.tickAsync(TEST_ABORT_GRACE_MS);
    } else if (cause === 'shutdown') {
      stopped = worker.stop();
      assertEquals(worker.stop(), stopped);
      assertEquals(context.signal.aborted, false);
      await bounded(drainClock.waitForScheduled());
      assertEquals(context.signal.aborted, false);
      drainClock.advance(TEST_DRAIN_BUDGET.workMs);
      await time.tickAsync(TEST_ABORT_GRACE_MS);
    }
    const result = await bounded(terminal.promise);
    if (reentrant) assertStrictEquals(nestedStop, stopped);
    assertEquals(context.signal.aborted, true);
    assertInstanceOf(context.signal.reason, DOMException);
    assertEquals(
      context.signal.reason.name,
      cause === 'cancel' ? 'AbortError' : cause === 'timeout' ? 'TimeoutError' : 'ShutdownError',
    );
    assertEquals(result.status, cause === 'timeout' ? 'timeout' : 'cancelled');
    // Neither stop nor claim release waits indefinitely on the still-blocked sink.
    await bounded(stopped ?? worker.stop());
    await bounded(started);
    assertEquals(worker.activeJobCount, 0);
    assertEquals(worker.isRunning, false);
    assertEquals(completed.length, 1);
    assertEquals(queueStops, 1);
    assertEquals(taskStops, 1);
    assertEquals(drainClock.pendingCount, 0);
    assertEquals(await deadLetters.depth(), cause === 'timeout' ? 1 : 0);
    const retry = await idempotency.claim(claimInput);
    assertEquals(retry.claimed, true);
    assertEquals(retry.alreadyApplied, false);
    await idempotency.release(retry.key);
  } finally {
    finishProgress.resolve();
    await bounded(worker.stop());
    if (nestedStop) await bounded(nestedStop);
    await bounded(started);
  }
}

for (const cause of ['timeout', 'cancel', 'shutdown'] as const) {
  Deno.test(`Worker cancellation during unawaited progress drain retains ${cause} ownership`, () =>
    verifyBlockedProgressWorker(cause));
}
Deno.test('Worker reentrant stop from abort listener shares completion and cleanup', () =>
  verifyBlockedProgressWorker('shutdown', true));
