import { assertEquals, assertRejects, assertStringIncludes, assertThrows } from '@std/assert';
import { join, toFileUrl } from '@std/path';
import { createService } from '../mod.ts';
import { resolveClusterConfig } from '../src/builder/service-listener.ts';

interface CapturedServeOptions {
  hostname?: string;
  port?: number;
  reusePort?: boolean;
}

function stubServe(shouldThrow?: Error): {
  readonly restore: () => void;
  readonly capturedOptions: () => CapturedServeOptions | null;
} {
  const originalServe = Deno.serve;
  let captured: CapturedServeOptions | null = null;
  const fakeServer: Deno.HttpServer<Deno.NetAddr> = {
    addr: { hostname: '127.0.0.1', port: 9100, transport: 'tcp' },
    shutdown: () => Promise.resolve(),
    finished: Promise.resolve(),
    ref: () => {},
    unref: () => {},
    [Symbol.asyncDispose]: () => Promise.resolve(),
  };

  Deno.serve = ((options: unknown, _handler: unknown) => {
    captured = options as CapturedServeOptions;
    if (shouldThrow) {
      throw shouldThrow;
    }
    return fakeServer;
  }) as typeof Deno.serve;

  return {
    restore: () => {
      Deno.serve = originalServe;
    },
    capturedOptions: () => captured,
  };
}

Deno.test('resolveClusterConfig validates workers and activates reusePort only when workers > 1', () => {
  assertEquals(resolveClusterConfig(undefined), undefined);
  assertEquals(resolveClusterConfig({ cluster: { workers: 1 } }), {
    workers: 1,
    reusePort: false,
  });
  assertEquals(resolveClusterConfig({ cluster: { workers: 1, workerUrl: 'file:///worker.ts' } }), {
    workers: 1,
    reusePort: false,
    workerUrl: 'file:///worker.ts',
  });
  assertEquals(resolveClusterConfig({ cluster: { workers: 4 } }), {
    workers: 4,
    reusePort: true,
  });

  assertThrows(() => resolveClusterConfig({ cluster: { workers: 0 } }), RangeError);
  assertThrows(() => resolveClusterConfig({ cluster: { workers: -1 } }), RangeError);
  assertThrows(() => resolveClusterConfig({ cluster: { workers: 2.5 } }), RangeError);
});

Deno.test('serve forwards reusePort: true when cluster.workers > 1 and omits it by default', async () => {
  const defaultServe = stubServe();
  try {
    const runningDefault = await createService({}, { name: 'cluster-default' }).serve({
      port: 0,
      handleSignals: false,
    });
    assertEquals(defaultServe.capturedOptions()?.reusePort, undefined);
    await runningDefault.stop();
  } finally {
    defaultServe.restore();
  }

  const clusteredServe = stubServe();
  try {
    const runningClustered = await createService({}, { name: 'cluster-enabled' }).serve({
      port: 0,
      handleSignals: false,
      cluster: { workers: 4 },
    });
    assertEquals(clusteredServe.capturedOptions()?.reusePort, true);
    await runningClustered.stop();
  } finally {
    clusteredServe.restore();
  }
});

Deno.test('serve explains --unstable-net and --include when reusePort is unavailable and terminates sibling workers on failure or stop', async () => {
  const dir = await Deno.makeTempDir({ prefix: 'svc-cluster-worker-' });
  const workerPath = join(dir, 'cluster-sibling.ts');
  await Deno.writeTextFile(workerPath, `self.onmessage = () => {};`);

  const failingServe = stubServe(
    new Error(
      "Unstable API 'Deno.listen({ reusePort: true })'. The --unstable-net flag must be provided.",
    ),
  );
  try {
    const err = await assertRejects(
      () =>
        createService({}, { name: 'cluster-missing-flag' }).serve({
          port: 0,
          handleSignals: false,
          cluster: { workers: 2, workerUrl: toFileUrl(workerPath).href },
        }),
      Error,
    );
    assertStringIncludes(err.message, '--unstable-net');
    assertStringIncludes(err.message, '--include');
  } finally {
    failingServe.restore();
  }

  const okServe = stubServe();
  try {
    const running = await createService({}, { name: 'cluster-workers-ok' }).serve({
      port: 0,
      handleSignals: false,
      cluster: { workers: 2, workerUrl: toFileUrl(workerPath).href },
    });
    assertEquals(okServe.capturedOptions()?.reusePort, true);
    await running.stop();
  } finally {
    okServe.restore();
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test('serve shuts down primary server when sibling Worker constructor throws and drains sibling workers before terminating on stop', async () => {
  // WPun: Primary Deno.serve listener must be shut down when spawning a later sibling Worker fails.
  const originalServe = Deno.serve;
  const originalWorker = globalThis.Worker;
  let primaryShutdownCalls = 0;
  let terminatedSiblings = 0;
  let spawnedCount = 0;

  Deno.serve = ((_options: unknown, _handler: unknown) => ({
    addr: { hostname: '127.0.0.1', port: 9101, transport: 'tcp' as const },
    shutdown: () => {
      primaryShutdownCalls += 1;
      return Promise.resolve();
    },
    finished: Promise.resolve(),
    ref: () => {},
    unref: () => {},
    [Symbol.asyncDispose]: () => Promise.resolve(),
  })) as unknown as typeof Deno.serve;

  globalThis.Worker = class {
    postMessage(): void {}
    addEventListener(): void {}
    removeEventListener(): void {}
    terminate(): void {
      terminatedSiblings += 1;
    }
    constructor() {
      spawnedCount += 1;
      if (spawnedCount === 2) {
        throw new Error('sibling worker failed to construct');
      }
    }
  } as unknown as typeof Worker;

  try {
    await assertRejects(
      () =>
        createService({}, { name: 'cluster-rollback' }).serve({
          port: 0,
          handleSignals: false,
          cluster: { workers: 3, workerUrl: 'file:///fake-sibling.ts' },
        }),
      Error,
      'sibling worker failed to construct',
    );
    assertEquals(primaryShutdownCalls, 1);
    assertEquals(terminatedSiblings, 1);
  } finally {
    Deno.serve = originalServe;
    globalThis.Worker = originalWorker;
  }

  // WPur: stop() sends netscript:cluster:shutdown and waits for netscript:cluster:shutdown-complete before terminating.
  const dir = await Deno.makeTempDir({ prefix: 'svc-cluster-drain-' });
  const workerPath = join(dir, 'draining-sibling.ts');
  await Deno.writeTextFile(
    workerPath,
    `self.onmessage = (event) => {
  const msg = event.data;
  if (msg?.type === 'netscript:cluster:shutdown') {
    setTimeout(() => {
      self.postMessage({ type: 'netscript:cluster:shutdown-complete' });
    }, 30);
  }
};`,
  );
  const okServe = stubServe();
  try {
    const running = await createService({}, { name: 'cluster-drain-ok' }).serve({
      port: 0,
      handleSignals: false,
      drainTimeoutMs: 500,
      cluster: { workers: 2, workerUrl: toFileUrl(workerPath).href },
    });
    const startedAt = performance.now();
    await running.stop();
    const elapsedMs = performance.now() - startedAt;
    assertEquals(elapsedMs >= 20, true, `expected graceful drain wait >= 20ms, got ${elapsedMs}ms`);
  } finally {
    okServe.restore();
    await Deno.remove(dir, { recursive: true });
  }
});
