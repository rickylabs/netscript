/** One outcome for every run id that the workers API gave out. @module */
import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { MemoryKvAdapter } from '@netscript/kv';
import type { JobMessage, TaskMessage } from '@netscript/plugin-workers-core/runtime';
import { type ExecutionRecord, KvExecutionState } from '@netscript/plugin-workers-core/state';
import {
  KvWorkerIdempotencyStore,
  type WorkerIdempotencyKvStore,
} from '@netscript/plugin-workers-core/stores';
import type { MessageContext } from '@netscript/queue';
import type { JobDeadLetterRecord } from './job-dead-letters.ts';
import { processWorkerJob, processWorkerTask } from './job-dispatcher.ts';
import { WorkerPool } from './job-runner-pool.ts';
import type { WorkerDispatchContext, WorkerTaskResult } from './worker-options.ts';

type Kind = 'job' | 'task';
type Step = WorkerTaskResult | Error | (() => Promise<WorkerTaskResult>);

const DAY_MS = 86_400_000;
const success: WorkerTaskResult = { success: true, duration: 1, result: { sent: true } };
const failure: WorkerTaskResult = { success: false, duration: 1, error: 'mail server said no' };

/** One worker with real stores. `deliver` tells whether the queue may forget the message. */
function fixture(kind: Kind, steps: Step[], appliedTtlMs?: number) {
  const kv = new MemoryKvAdapter();
  const faults = { registry: 0, row: 0, marker: 0, deadLetter: 0 };
  const fault = (name: keyof typeof faults) => {
    if (faults[name] === 0) return;
    faults[name]--;
    throw new Error(`${name} store is down`);
  };
  const state = new KvExecutionState({
    kv: {
      get: (key) => kv.get(key as string[]),
      set: (key, value, options) => {
        fault('row');
        return kv.set(key as string[], value, options);
      },
      delete: (key) => kv.delete(key as string[]),
      list: (selector) => kv.list(selector as Parameters<typeof kv.list>[0]),
      atomic: (checks, mutations) => {
        fault('row');
        return kv.atomic(checks, mutations);
      },
    },
  });
  const storage: WorkerIdempotencyKvStore = {
    get: (key) => kv.get(key),
    has: (key) => kv.has(key),
    set: (key, value, options) => kv.set(key, value, options),
    delete: (key) => kv.delete(key),
    atomic: (checks, mutations) => {
      if (mutations.some(({ key }) => key.includes('pending-complete'))) fault('marker');
      return kv.atomic(checks, mutations);
    },
  };
  const shutdown = new AbortController();
  const target = { enabled: true, present: true };
  const deadLetters: JobDeadLetterRecord[] = [];
  let runs = 0;
  const lookup = <T extends object>(definition: T): Promise<T | undefined> => {
    fault('registry');
    return Promise.resolve(target.present ? { ...definition, enabled: target.enabled } : undefined);
  };
  const context = (signal: AbortSignal): WorkerDispatchContext => ({
    workerId: 'accepted-run-test',
    concurrency: 1,
    registry: {
      get: (id) =>
        lookup({
          id,
          topic: 'jobs',
          executionType: 'python',
          entrypoint: './mail.py',
          maxRetries: 0,
        }),
    },
    taskRegistry: {
      get: (id) => lookup({ id, topic: 'tasks', type: 'deno', entrypoint: './mail.ts' }),
    },
    executionState: state,
    taskExecutor: {
      execute: async () => {
        const step = steps[runs++] ?? success;
        if (step instanceof Error) throw step;
        return typeof step === 'function' ? await step() : step;
      },
    },
    idempotency: new KvWorkerIdempotencyStore({ kv: storage, appliedTtlMs }),
    deadLetters: {
      // The real store drops a second record with the same message id as well.
      append: (record) => {
        fault('deadLetter');
        if (!deadLetters.some(({ messageId }) => messageId === record.messageId)) {
          deadLetters.push(record);
        }
        return Promise.resolve();
      },
      list: () => Promise.resolve(deadLetters),
      reprocess: () => Promise.resolve(0),
      depth: () => Promise.resolve(deadLetters.length),
    },
    workerPool: new WorkerPool(),
    jobsDir: '.',
    activeJobs: new Map(),
    workerSpan: null,
    shutdownSignal: signal,
  });

  return {
    state,
    faults,
    target,
    shutdown,
    deadLetters,
    runs: () => runs,
    async deliver(
      run: Partial<JobMessage> & { executionId?: string },
      messageId: string,
      deliveryCount = 1,
      signal = shutdown.signal,
    ): Promise<'done' | 'back'> {
      let settled: 'done' | 'back' = 'done';
      const receipt: MessageContext = {
        messageId,
        deliveryCount,
        enqueuedAt: new Date(),
        headers: {},
        ack: () => Promise.resolve(),
        nack: () => {
          settled = 'back';
          return Promise.resolve();
        },
      };
      const common = {
        topic: 'mail',
        triggeredBy: 'api',
        triggeredAt: '2026-01-01T00:00:00.000Z',
        payload: { invoice: 1 },
        ...run,
      };
      try {
        if (kind === 'job') {
          const message: JobMessage = { jobId: 'send-mail', ...common };
          await processWorkerJob(context(signal), message, receipt);
        } else {
          const message: TaskMessage = { taskId: 'send-mail', ...common };
          await processWorkerTask(context(signal), message, receipt);
        }
      } catch {
        // Every queue adapter returns the message of a handler that threw.
        settled = 'back';
      }
      return settled;
    },
    async outcome(id: string): Promise<Pick<ExecutionRecord, 'status' | 'error' | 'completedAt'>> {
      const record = await state.get(id);
      assert(record, `run ${id} has no record`);
      return { status: record.status, error: record.error, completedAt: record.completedAt };
    },
  };
}

const accepted = (idempotencyKey?: string) => ({
  executionId: crypto.randomUUID() as string,
  idempotencyKey,
  acceptedUntil: new Date(Date.now() + 7 * DAY_MS).toISOString(),
});

for (const kind of ['job', 'task'] as const) {
  for (const key of ['invoice-1', undefined]) {
    const name = `${kind} ${key ? 'with' : 'without'} a key`;

    Deno.test(`a second message never starts a failed ${name} again`, async () => {
      const worker = fixture(kind, [failure, success]);
      const run = accepted(key);

      assertEquals(await worker.deliver(run, 'first'), 'done');
      const stored = await worker.outcome(run.executionId);
      assertEquals([stored.status, stored.error], ['failed', 'mail server said no']);

      assertEquals(await worker.deliver(run, 'second'), 'done');
      assertEquals(worker.runs(), 1);
      assertEquals(await worker.outcome(run.executionId), stored);
    });
  }

  Deno.test(`a ${kind} whose handler threw keeps that outcome`, async () => {
    const worker = fixture(kind, [new Error('cannot start'), success]);
    const run = accepted('invoice-1');

    assertEquals(await worker.deliver(run, 'first'), 'done');
    assertEquals(await worker.deliver(run, 'second'), 'done');

    assertEquals(worker.runs(), 1);
    assertEquals((await worker.outcome(run.executionId)).error, 'cannot start');
  });

  Deno.test(`the outcome of a ${kind} is known as long as its key gives the receipt`, async () => {
    for (const result of [success, failure]) {
      const worker = fixture(kind, [result, success], 1);
      const run = accepted('invoice-1');

      await worker.deliver(run, 'first');
      // The record of the execution has a shorter life than the receipt.
      await worker.state.delete(run.executionId);
      await new Promise((resolve) => setTimeout(resolve, 10));

      assertEquals(await worker.deliver(run, 'second'), 'done');
      assertEquals(worker.runs(), 1);
    }
  });

  Deno.test(`a registry fault never changes a finished ${kind}`, async () => {
    const worker = fixture(kind, [success]);
    const run = accepted('invoice-1');
    await worker.deliver(run, 'first');
    const stored = await worker.outcome(run.executionId);
    assertEquals(stored.status, 'completed');

    worker.faults.registry = 1;
    await worker.deliver(run, 'second');

    assertEquals(await worker.outcome(run.executionId), stored);
    assertEquals(worker.runs(), 1);
  });

  Deno.test(`a registry fault is no refusal of a ${kind}`, async () => {
    for (const run of [accepted('invoice-1'), {}]) {
      const worker = fixture(kind, [success]);
      worker.faults.registry = 1;

      assertEquals(await worker.deliver(run, 'first'), 'back');
      assertEquals([worker.runs(), worker.deadLetters.length], [0, 0]);
      assertEquals(await worker.state.countAll(), 0);

      assertEquals(await worker.deliver(run, 'first', 2), 'done');
      assertEquals((await worker.state.listAll()).map(({ status }) => status), ['completed']);
    }
  });

  Deno.test(`a refused ${kind} is acknowledged only with its outcome`, async () => {
    const worker = fixture(kind, []);
    worker.target.enabled = false;
    const run = accepted('invoice-1');

    worker.faults.row = 1;
    assertEquals(await worker.deliver(run, 'first'), 'back');
    assertEquals(await worker.state.get(run.executionId), null);

    worker.faults.marker = 1;
    assertEquals(await worker.deliver(run, 'first', 2), 'back');
    const stored = await worker.outcome(run.executionId);
    const label = kind === 'job' ? 'Job' : 'Task';
    assertEquals([stored.status, stored.error], ['failed', `${label} 'send-mail' is disabled`]);

    // The target is back, but the run already has its outcome.
    worker.target.enabled = true;
    assertEquals(await worker.deliver(run, 'first', 3), 'done');
    assertEquals(await worker.deliver(run, 'second'), 'done');
    assertEquals(await worker.outcome(run.executionId), stored);
    assertEquals(worker.runs(), 0);
    assertEquals(worker.deadLetters.length, kind === 'job' ? 1 : 0);
  });

  Deno.test(`a ${kind} left at running is refused when its target is gone`, async () => {
    const worker = fixture(kind, []);
    worker.target.present = false;
    const run = accepted('invoice-1');
    const triggeredBy = 'api';
    await worker.state.create({
      id: run.executionId,
      concept: kind,
      jobId: 'send-mail',
      triggeredBy,
    });
    await worker.state.start(run.executionId);

    assertEquals(await worker.deliver(run, 'first', 2), 'done');

    const stored = await worker.outcome(run.executionId);
    const label = kind === 'job' ? 'Job' : 'Task';
    assertEquals([stored.status, stored.error], [
      'failed',
      `${label} 'send-mail' not found in registry`,
    ]);
    assert(stored.completedAt);
  });

  Deno.test(`a ${kind} left at running by a crash runs again`, async () => {
    const worker = fixture(kind, [success]);
    const run = accepted('invoice-1');
    const triggeredBy = 'api';
    await worker.state.create({
      id: run.executionId,
      concept: kind,
      jobId: 'send-mail',
      triggeredBy,
    });
    await worker.state.start(run.executionId);

    assertEquals(await worker.deliver(run, 'first', 2), 'done');

    assertEquals(worker.runs(), 1);
    assertEquals((await worker.outcome(run.executionId)).status, 'completed');
  });

  Deno.test(`a ${kind} interrupted by a shutdown has no outcome yet`, async () => {
    const worker = fixture(kind, [
      () => {
        worker.shutdown.abort();
        return Promise.resolve({ success: false, status: 'cancelled', duration: 1 });
      },
      success,
    ]);
    const run = accepted('invoice-1');

    assertEquals(await worker.deliver(run, 'first'), 'back');
    assertEquals((await worker.outcome(run.executionId)).status, 'running');

    const next = new AbortController().signal;
    assertEquals(await worker.deliver(run, 'first', 2, next), 'done');
    assertEquals((await worker.outcome(run.executionId)).status, 'completed');
  });

  Deno.test(`a failed ${kind} is acknowledged only with its outcome`, async () => {
    // The marker is lost: nothing tells that the handler ran, so it runs again.
    const unmarked = fixture(kind, [failure, failure]);
    const first = accepted('invoice-1');
    unmarked.faults.marker = 1;
    assertEquals(await unmarked.deliver(first, 'first'), 'back');
    assertEquals((await unmarked.outcome(first.executionId)).status, 'running');
    assertEquals(await unmarked.deliver(first, 'first', 2), 'done');
    assertEquals((await unmarked.outcome(first.executionId)).status, 'failed');
    assertEquals(unmarked.deadLetters.length, kind === 'job' ? 1 : 0);

    // The record is lost: the marker has the outcome, and the next delivery writes it down.
    const unrecorded = fixture(kind, [
      () => {
        unrecorded.faults.row = 1;
        return Promise.resolve(failure);
      },
    ]);
    const second = accepted('invoice-1');
    assertEquals(await unrecorded.deliver(second, 'first'), 'back');
    assertEquals(await unrecorded.deliver(second, 'first', 2), 'done');
    const stored = await unrecorded.outcome(second.executionId);
    assertEquals([stored.status, stored.error], ['failed', 'mail server said no']);
    assertEquals(unrecorded.runs(), 1);
  });

  Deno.test(`a ${kind} whose key belongs to another run says so`, async () => {
    const worker = fixture(kind, [success]);
    const [first, late] = [accepted('invoice-1'), accepted('invoice-1')];
    await worker.deliver(first, 'first');

    worker.faults.row = 1;
    assertEquals(await worker.deliver(late, 'late'), 'back');
    assertEquals(await worker.deliver(late, 'late', 2), 'done');

    const stored = await worker.outcome(late.executionId);
    assertEquals(stored.status, 'failed');
    assertStringIncludes(stored.error ?? '', first.executionId);
    assertEquals((await worker.outcome(first.executionId)).status, 'completed');
    assertEquals(worker.runs(), 1);
  });
}

Deno.test('a job that timed out keeps that outcome', async () => {
  const worker = fixture('job', [{ ...failure, status: 'timeout', error: 'too slow' }]);
  const run = accepted('invoice-1');

  assertEquals(await worker.deliver(run, 'first'), 'done');
  assertEquals(await worker.deliver(run, 'second'), 'done');

  const stored = await worker.outcome(run.executionId);
  assertEquals([stored.status, stored.error, worker.runs()], ['timeout', 'too slow', 1]);
});

Deno.test('a replayed dead letter is a new run', async () => {
  const worker = fixture('job', [failure, success]);
  const run = accepted('invoice-1');
  await worker.deliver(run, 'first');
  const [letter] = worker.deadLetters;
  assertEquals(letter.messageId, run.executionId);
  assertEquals(letter.payload.executionId, undefined);

  assertEquals(
    await worker.deliver({ ...letter.payload, executionId: undefined }, 'replay'),
    'done',
  );

  assertEquals(worker.runs(), 2);
  assertEquals((await worker.outcome(run.executionId)).status, 'failed');
  const statuses = (await worker.state.listAll()).map(({ status }) => status).sort();
  assertEquals(statuses, ['completed', 'failed']);
});
