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

Deno.test('WorkerPool cleans up partial spawn on initialize failure, recovers slots on DataCloneError, honors abortGracePeriodMs, and rejects active jobs on shutdown', async () => {
  // 1. initialize() rolls back partial workers on spawn error and allows retry.
  const OriginalWorker = globalThis.Worker;
  let spawnCalls = 0;
  let terminatedPartial = 0;
  try {
    globalThis.Worker = class MockPartialFailWorker {
      constructor(_specifier: string | URL, _options?: WorkerOptions) {
        spawnCalls += 1;
        if (spawnCalls === 2) {
          throw new Error('spawn-2-failed');
        }
      }
      terminate(): void {
        terminatedPartial += 1;
      }
      addEventListener(): void {}
      removeEventListener(): void {}
      postMessage(): void {}
    } as unknown as typeof Worker;

    const retryPool = createWorkerPool({
      poolSize: 2,
      workerUrl: 'file:///tmp/unused-worker.ts',
    });
    await assertRejects(() => retryPool.initialize(), Error, 'spawn-2-failed');
    assertEquals(terminatedPartial, 1);

    globalThis.Worker = OriginalWorker;
    const dirRetry = await Deno.makeTempDir({ prefix: 'workers-retry-pool-' });
    try {
      const okWorkerPath = join(dirRetry, 'ok-worker.ts');
      await Deno.writeTextFile(
        okWorkerPath,
        `self.onmessage = (event) => {
  const msg = event.data;
  if (msg.type !== 'execute') return;
  self.postMessage({ type: 'complete', executionId: msg.executionId, jobId: msg.jobId, result: { success: true, data: msg.payload }, duration: 1 });
};`,
      );
      const recoverablePool = createWorkerPool({
        poolSize: 2,
        workerUrl: toFileUrl(okWorkerPath).href,
        abortGracePeriodMs: 120,
      });

      // Inject 1 failure then restore real Worker using subclass swap.
      let failOnce = true;
      globalThis.Worker = function (url: string | URL, opts?: WorkerOptions) {
        if (failOnce) {
          failOnce = false;
          spawnCalls += 1;
          return new OriginalWorker(url, opts);
        }
        throw new Error('transient-spawn-err');
      } as unknown as typeof Worker;
      await assertRejects(() => recoverablePool.initialize(), Error, 'transient-spawn-err');

      globalThis.Worker = OriginalWorker;
      await recoverablePool.initialize();
      try {
        const jobDef: JobDefinition = {
          id: 'ok-job',
          topic: 'jobs.ok',
          handler: () => Promise.resolve({ success: true }),
        };

        // 2. Synchronous postMessage DataCloneError rejects Promise without leaking the slot.
        await assertRejects(
          () =>
            recoverablePool.executeJob(
              makeMessage('j-clone-err', 'jobs.ok', { uncloneable: () => 'fn' }),
              jobDef,
              'exec-clone-err',
              () => Promise.resolve(),
            ),
          Error,
        );
        const recovered = await Promise.all([
          recoverablePool.executeJob(
            makeMessage('j-after-1', 'jobs.ok', { n: 1 }),
            jobDef,
            'exec-after-1',
            () => Promise.resolve(),
          ),
          recoverablePool.executeJob(
            makeMessage('j-after-2', 'jobs.ok', { n: 2 }),
            jobDef,
            'exec-after-2',
            () => Promise.resolve(),
          ),
        ]);
        assertEquals(recovered.map((r) => r.success), [true, true]);
      } finally {
        await recoverablePool.shutdown();
      }
    } finally {
      await Deno.remove(dirRetry, { recursive: true });
    }
  } finally {
    globalThis.Worker = OriginalWorker;
  }

  // 3. abortGracePeriodMs > 50 ms is honored (not clamped to 50 ms) and shutdown rejects active jobs.
  const dir = await Deno.makeTempDir({ prefix: 'workers-abort-shutdown-' });
  const workerPath = join(dir, 'slow-worker.ts');
  await Deno.writeTextFile(
    workerPath,
    `self.onmessage = (_event) => {
  // Intentionally ignore terminate to exercise full abortGracePeriodMs wait.
};`,
  );
  const pool = createWorkerPool({
    poolSize: 2,
    workerUrl: toFileUrl(workerPath).href,
    abortGracePeriodMs: 120,
  });
  await pool.initialize();
  try {
    const jobDef: JobDefinition = {
      id: 'slow-job',
      topic: 'jobs.slow',
      handler: () => Promise.resolve({ success: true }),
    };

    const ac = new AbortController();
    const startMs = performance.now();
    const abortedJob = pool.executeJob(
      makeMessage('j-grace', 'jobs.slow'),
      jobDef,
      'exec-grace',
      () => Promise.resolve(),
      ac.signal,
    );
    setTimeout(() => ac.abort(new Error('grace-abort')), 5);
    await assertRejects(() => abortedJob, Error, 'grace-abort');
    const elapsedMs = performance.now() - startMs;
    assertEquals(elapsedMs >= 100, true, `expected >= 100ms grace delay, got ${elapsedMs}ms`);

    const active1 = pool.executeJob(
      makeMessage('j-shut-1', 'jobs.slow'),
      jobDef,
      'exec-shut-1',
      () => Promise.resolve(),
    );
    const active2 = pool.executeJob(
      makeMessage('j-shut-2', 'jobs.slow'),
      jobDef,
      'exec-shut-2',
      () => Promise.resolve(),
    );
    await pool.shutdown();
    await assertRejects(() => active1, Error, 'WorkerPool shut down.');
    await assertRejects(() => active2, Error, 'WorkerPool shut down.');
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test('WorkerPool survives real uncaught worker errors, honors abort during grace period, and handles replacement spawn failures', async () => {
  // WPt4: Real uncaught async worker error calls preventDefault() and does not crash host process.
  const dirErr = await Deno.makeTempDir({ prefix: 'workers-uncaught-err-' });
  const errWorkerPath = join(dirErr, 'throwing-worker.ts');
  await Deno.writeTextFile(
    errWorkerPath,
    `self.onmessage = () => {
  setTimeout(() => {
    throw new Error('real worker uncaught crash');
  }, 5);
};`,
  );
  const errPool = createWorkerPool({
    poolSize: 2,
    workerUrl: toFileUrl(errWorkerPath).href,
    abortGracePeriodMs: 100,
  });
  await errPool.initialize();
  try {
    await assertRejects(
      () =>
        errPool.executeJob(
          makeMessage('j-uncaught', 'jobs.crash'),
          { id: 'jobs.crash', handler: () => Promise.resolve({ success: true }) },
          'exec-uncaught',
          () => Promise.resolve(),
        ),
      Error,
      'real worker uncaught crash',
    );
  } finally {
    await errPool.shutdown();
    await Deno.remove(dirErr, { recursive: true });
  }

  // WPuZ: Worker emitting 'complete' during abortGracePeriodMs must still reject as aborted.
  const dirAbort = await Deno.makeTempDir({ prefix: 'workers-abort-complete-' });
  const abortWorkerPath = join(dirAbort, 'abort-complete-worker.ts');
  await Deno.writeTextFile(
    abortWorkerPath,
    `let currentExec = '';
let currentJob = '';
self.onmessage = (event) => {
  const msg = event.data;
  if (msg.type === 'execute') {
    currentExec = msg.executionId;
    currentJob = msg.jobId;
  } else if (msg.type === 'terminate') {
    self.postMessage({
      type: 'complete',
      executionId: currentExec,
      jobId: currentJob,
      result: { success: true, data: { unexpected: true } },
      duration: 1,
    });
  }
};`,
  );
  const abortPool = createWorkerPool({
    poolSize: 2,
    workerUrl: toFileUrl(abortWorkerPath).href,
    abortGracePeriodMs: 120,
  });
  await abortPool.initialize();
  try {
    const ac = new AbortController();
    const pending = abortPool.executeJob(
      makeMessage('j-abort-race', 'jobs.abort'),
      { id: 'jobs.abort', handler: () => Promise.resolve({ success: true }) },
      'exec-abort-race',
      () => Promise.resolve(),
      ac.signal,
    );
    setTimeout(() => ac.abort(new Error('caller-cancelled')), 10);
    await assertRejects(() => pending, Error, 'caller-cancelled');
  } finally {
    await abortPool.shutdown();
    await Deno.remove(dirAbort, { recursive: true });
  }

  // WPug: Replacement spawn failure must settle the failing job and reject/drain waiters without hanging.
  const OriginalWorker = globalThis.Worker;
  const dirSpawn = await Deno.makeTempDir({ prefix: 'workers-spawn-fail-' });
  const spawnWorkerPath = join(dirSpawn, 'ok-worker.ts');
  await Deno.writeTextFile(
    spawnWorkerPath,
    `self.onmessage = (event) => {
  const msg = event.data;
  if (msg.type === 'execute' && msg.jobId === 'j-stay-busy') {
    setTimeout(() => {
      self.postMessage({
        type: 'complete',
        executionId: msg.executionId,
        jobId: msg.jobId,
        result: { success: true },
        duration: 1,
      });
    }, 50);
  }
};`,
  );
  let spawns = 0;
  try {
    globalThis.Worker = class extends OriginalWorker {
      constructor(specifier: string | URL, options?: WorkerOptions) {
        spawns += 1;
        if (spawns > 2) {
          throw new Error('replacement spawn failed');
        }
        super(specifier, options);
      }
    } as typeof Worker;

    const pool = createWorkerPool({
      poolSize: 2,
      workerUrl: toFileUrl(spawnWorkerPath).href,
      abortGracePeriodMs: 100,
    });
    await pool.initialize();
    try {
      const ac1 = new AbortController();
      const job1 = pool.executeJob(
        makeMessage('j-fail-spawn-1', 'jobs.ok'),
        { id: 'jobs.ok', handler: () => Promise.resolve({ success: true }) },
        'exec-spawn-1',
        () => Promise.resolve(),
        ac1.signal,
      );
      const ac2 = new AbortController();
      const job2 = pool.executeJob(
        makeMessage('j-fail-spawn-2', 'jobs.ok'),
        { id: 'jobs.ok', handler: () => Promise.resolve({ success: true }) },
        'exec-spawn-2',
        () => Promise.resolve(),
        ac2.signal,
      );
      const queued = pool.executeJob(
        makeMessage('j-queued-3', 'jobs.ok'),
        { id: 'jobs.ok', handler: () => Promise.resolve({ success: true }) },
        'exec-spawn-3',
        () => Promise.resolve(),
      );
      ac1.abort(new Error('first-abort'));
      ac2.abort(new Error('second-abort'));
      await assertRejects(() => job1, Error, 'first-abort');
      await assertRejects(() => job2, Error, 'second-abort');
      await assertRejects(() => queued, Error, 'replacement spawn failed');
    } finally {
      await pool.shutdown();
    }
  } finally {
    globalThis.Worker = OriginalWorker;
    await Deno.remove(dirSpawn, { recursive: true });
  }
});

Deno.test('WorkerPool detects idle error on a replacement worker and respawns instead of stranding the next job', async () => {
  const dir = await Deno.makeTempDir({ prefix: 'workers-idle-replace-err-' });
  const flagPath = join(dir, 'mode.txt');
  const logPath = join(dir, 'spawns.log');
  const workerPath = join(dir, 'idle-crash-worker.ts');
  await Deno.writeTextFile(flagPath, 'healthy');
  await Deno.writeTextFile(logPath, '');
  await Deno.writeTextFile(
    workerPath,
    `const flagPath = ${JSON.stringify(flagPath)};
const logPath = ${JSON.stringify(logPath)};
const isolateId = crypto.randomUUID();
const mode = Deno.readTextFileSync(flagPath);
Deno.writeTextFileSync(logPath, isolateId + ':' + mode + '\\n', { append: true });
if (mode === 'crash-next') {
  Deno.writeTextFileSync(flagPath, 'healthy');
  setTimeout(() => {
    throw new Error('idle replacement crash');
  }, 15);
}
self.onmessage = (event) => {
  const msg = event.data;
  if (msg.type !== 'execute') return;
  if (msg.payload?.crashJob) {
    setTimeout(() => {
      throw new Error('initial worker crash');
    }, 5);
    return;
  }
  const complete = () => {
    self.postMessage({
      type: 'complete',
      executionId: msg.executionId,
      jobId: msg.jobId,
      result: { success: true, data: { isolateId } },
      duration: 1,
    });
  };
  if (typeof msg.payload?.holdMs === 'number' && msg.payload.holdMs > 0) {
    setTimeout(complete, msg.payload.holdMs);
    return;
  }
  complete();
};`,
  );

  const pool = createWorkerPool({
    poolSize: 2,
    workerUrl: toFileUrl(workerPath).href,
    abortGracePeriodMs: 100,
  });
  await pool.initialize();
  try {
    // Ensure both initial worker isolates are spawned and idle before arming 'crash-next'.
    await Promise.all([
      pool.executeJob(
        makeMessage('j-warm-1', 'jobs.ok', { holdMs: 40 }),
        { id: 'jobs.ok', handler: () => Promise.resolve({ success: true }) },
        'exec-warm-1',
        () => Promise.resolve(),
      ),
      pool.executeJob(
        makeMessage('j-warm-2', 'jobs.ok', { holdMs: 40 }),
        { id: 'jobs.ok', handler: () => Promise.resolve({ success: true }) },
        'exec-warm-2',
        () => Promise.resolve(),
      ),
    ]);

    // Next replacement worker (spawn #3 on the slot that handled j-crash) crashes while idle.
    await Deno.writeTextFile(flagPath, 'crash-next');
    await assertRejects(
      () =>
        pool.executeJob(
          makeMessage('j-crash', 'jobs.crash', { crashJob: true }),
          { id: 'jobs.crash', handler: () => Promise.resolve({ success: true }) },
          'exec-crash-1',
          () => Promise.resolve(),
        ),
      Error,
      'initial worker crash',
    );

    // Wait until replacement worker #3 starts, resets mode to healthy, and crashes while idle.
    const deadline = Date.now() + 2_000;
    while (
      Date.now() < deadline &&
      (Deno.readTextFileSync(flagPath) !== 'healthy' ||
        Deno.readTextFileSync(logPath).trim().split('\n').length < 3)
    ) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await new Promise((resolve) => setTimeout(resolve, 80));

    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    try {
      // Execute two concurrent jobs so both pool slots are exercised; the idle-crashed slot must respawn.
      const nextResults = await Promise.race([
        Promise.all([
          pool.executeJob(
            makeMessage('j-after-1', 'jobs.ok', { holdMs: 60 }),
            { id: 'jobs.ok', handler: () => Promise.resolve({ success: true }) },
            'exec-after-1',
            () => Promise.resolve(),
          ),
          pool.executeJob(
            makeMessage('j-after-2', 'jobs.ok', { holdMs: 60 }),
            { id: 'jobs.ok', handler: () => Promise.resolve({ success: true }) },
            'exec-after-2',
            () => Promise.resolve(),
          ),
        ]),
        new Promise<never>((_resolve, reject) => {
          timeoutId = setTimeout(
            () => reject(new Error('next job stranded on dead replacement worker')),
            2_000,
          );
        }),
      ]);
      assertEquals(nextResults.map((r) => r.success), [true, true]);
      const lines = Deno.readTextFileSync(logPath).trim().split('\n');
      assertEquals(lines.length, 4);
      const crashedReplacementId = lines[2].split(':')[0];
      const healthyReplacementId = lines[3].split(':')[0];
      const servedIds = nextResults.map((r) => (r.data as { isolateId: string }).isolateId);
      assertEquals(servedIds.includes(crashedReplacementId), false);
      assertEquals(servedIds.includes(healthyReplacementId), true);
    } finally {
      if (timeoutId !== undefined) {
        clearTimeout(timeoutId);
      }
    }
  } finally {
    await pool.shutdown();
    await Deno.remove(dir, { recursive: true });
  }
});
