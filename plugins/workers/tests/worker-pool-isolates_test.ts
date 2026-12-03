import { assertEquals, assertRejects, assertThrows } from '@std/assert';
import { join, toFileUrl } from '@std/path';
import type { JobDefinition, JobMessage } from '@netscript/plugin-workers-core/runtime';
import { createWorkerPool } from '../worker/job-runner-pool.ts';

function makeMessage(
  id: string,
  topic = 'jobs.isolate',
  payload: Record<string, unknown> = {},
): JobMessage {
  return {
    jobId: id,
    topic,
    triggeredBy: 'test',
    payload,
    attempt: 1,
    maxRetries: 0,
    correlationId: `corr-${id}`,
    createdAt: new Date(),
  };
}

Deno.test('WorkerPool stays backward-compatible in-process when workerUrl is omitted and validates poolSize', async () => {
  assertThrows(() => createWorkerPool({ poolSize: 0 }), RangeError);
  assertThrows(() => createWorkerPool({ poolSize: -2 }), RangeError);

  const pool = createWorkerPool({ poolSize: 4 });
  await pool.initialize();
  try {
    const progress: number[] = [];
    const jobDef: JobDefinition = {
      id: 'in-process-job',
      handler: (ctx) => {
        ctx.reportProgress?.(50, 'halfway');
        return Promise.resolve({ success: true, data: { sum: 3, payload: ctx.payload } });
      },
    };
    const res = await pool.executeJob(
      makeMessage('j-inproc', 'in-process-job', { v: 1 }),
      jobDef,
      'exec-inproc-1',
      (pct) => {
        progress.push(pct);
        return Promise.resolve();
      },
    );
    assertEquals(res.success, true);
    assertEquals(progress, [50]);
  } finally {
    await pool.shutdown();
  }
});

Deno.test('WorkerPool dispatches concurrent jobs across distinct Web Worker isolates and shuts down cleanly', async () => {
  const dir = await Deno.makeTempDir({ prefix: 'workers-isolate-pool-' });
  const workerPath = join(dir, 'test-worker.ts');
  await Deno.writeTextFile(
    workerPath,
    `const isolateId = crypto.randomUUID();
let cancelled = false;
self.onmessage = async (event) => {
  const msg = event.data;
  if (msg.type === 'terminate') {
    cancelled = true;
    return;
  }
  if (msg.type !== 'execute') return;
  cancelled = false;
  if (msg.payload?.fail) {
    self.postMessage({
      type: 'error',
      executionId: msg.executionId,
      jobId: msg.jobId,
      error: 'isolate failure',
      duration: 1,
    });
    return;
  }
  self.postMessage({
    type: 'progress',
    executionId: msg.executionId,
    jobId: msg.jobId,
    percent: 25,
    message: 'working',
  });
  await new Promise((resolve) => setTimeout(resolve, msg.payload?.delayMs ?? 15));
  if (cancelled) return;
  self.postMessage({
    type: 'progress',
    executionId: msg.executionId,
    jobId: msg.jobId,
    percent: 100,
    message: 'done',
  });
  self.postMessage({
    type: 'complete',
    executionId: msg.executionId,
    jobId: msg.jobId,
    result: {
      success: true,
      data: { isolateId, input: msg.payload?.value ?? null, topic: msg.topic },
    },
    duration: 5,
  });
};
`,
  );

  const pool = createWorkerPool({
    poolSize: 2,
    workerUrl: toFileUrl(workerPath).href,
    abortGracePeriodMs: 30,
  });
  await pool.initialize();

  try {
    const jobDef: JobDefinition = {
      id: 'cpu-job',
      topic: 'jobs.cpu',
      handler: () => Promise.resolve({ success: true }),
    };

    const p1Updates: number[] = [];
    const p2Updates: number[] = [];
    const [r1, r2, r3] = await Promise.all([
      pool.executeJob(
        makeMessage('j1', 'jobs.cpu', { value: 1, delayMs: 25 }),
        jobDef,
        'exec-1',
        (pct) => {
          p1Updates.push(pct);
          return Promise.resolve();
        },
      ),
      pool.executeJob(
        makeMessage('j2', 'jobs.cpu', { value: 2, delayMs: 25 }),
        jobDef,
        'exec-2',
        (pct) => {
          p2Updates.push(pct);
          return Promise.resolve();
        },
      ),
      pool.executeJob(
        makeMessage('j3', 'jobs.cpu', { value: 3, delayMs: 5 }),
        jobDef,
        'exec-3',
        () => Promise.resolve(),
      ),
    ]);

    assertEquals(r1.success, true);
    assertEquals(r2.success, true);
    assertEquals(r3.success, true);
    assertEquals(p1Updates, [25, 100]);
    assertEquals(p2Updates, [25, 100]);

    const id1 = (r1.data as { isolateId: string }).isolateId;
    const id2 = (r2.data as { isolateId: string }).isolateId;
    assertEquals(id1 !== id2, true);

    const errRes = await pool.executeJob(
      makeMessage('j-err', 'jobs.cpu', { fail: true }),
      jobDef,
      'exec-err',
      () => Promise.resolve(),
    );
    assertEquals(errRes, { success: false, error: 'isolate failure' });

    const abortController = new AbortController();
    const slowPromise = pool.executeJob(
      makeMessage('j-abort', 'jobs.cpu', { delayMs: 5_000 }),
      jobDef,
      'exec-abort',
      () => Promise.resolve(),
      abortController.signal,
    );
    abortController.abort(new Error('cancelled-by-test'));
    await assertRejects(() => slowPromise, Error, 'cancelled-by-test');
  } finally {
    await pool.shutdown();
    await Deno.remove(dir, { recursive: true });
  }
});
