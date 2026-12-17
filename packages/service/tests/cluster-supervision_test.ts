import { assert, assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { FakeTime } from '@std/testing/time';
import { startServiceListener } from '../src/builder/service-listener.ts';

interface Listen {
  type: 'netscript:cluster:listen';
  hostname: string;
  port: number;
  workers: number;
  workerIndex: number;
  reusePort: boolean;
  accepting: Int32Array;
}

// Keep the actual Web Worker message and close/error paths. Only the primary
// socket is stubbed, so these controls also run without --unstable-net.
const source = `
let index;
self.onmessage = ({ data }) => {
  const type = data.type;
  if (type === 'netscript:cluster:listen') {
    index = data.workerIndex;
    self.postMessage(data);
  } else if (type === 'ready') {
    self.postMessage({ type: 'netscript:cluster:ready', workerIndex: data.index ?? index });
  } else if (type === 'netscript:cluster:ping') {
    self.postMessage({ ...data, type: 'netscript:cluster:pong', workerIndex: index });
  } else if (type === 'close') {
    self.postMessage({ type: 'closing' });
    self.close();
  } else if (type === 'crash') {
    throw new Error('sibling crashed');
  } else if (type === 'netscript:cluster:shutdown') {
    self.postMessage({ type: 'draining' });
  } else if (type === 'drained') {
    self.postMessage({ type: 'netscript:cluster:shutdown-complete' });
  }
};`;
const moduleUrl = 'data:text/javascript,' + encodeURIComponent(source);
const workerUrl = new URL(moduleUrl + '#netscript-cluster-v1');

function receive<T>(worker: Worker): Promise<T> {
  return new Promise((resolve) => {
    worker.addEventListener('message', (event) => resolve(event.data), { once: true });
  });
}

function fixture(workers = 2, drainTimeoutMs = 500, signal?: AbortSignal) {
  const originalWorker = globalThis.Worker;
  const originalServe = Deno.serve;
  const siblings: Worker[] = [];
  const listen: Promise<Listen>[] = [];
  const urls: string[] = [];
  let shutdowns = 0;
  let hooks = 0;
  let dispatched = 0;
  let terminated = 0;
  let handler!: (
    request: Request,
    info: { remoteAddr: Deno.NetAddr },
  ) => Response | Promise<Response>;
  const addr: Deno.NetAddr = { hostname: '127.0.0.1', port: 9102, transport: 'tcp' };
  const server: Deno.HttpServer<Deno.NetAddr> = {
    addr,
    shutdown() {
      shutdowns++;
      return Promise.resolve();
    },
    finished: Promise.resolve(),
    ref() {},
    unref() {},
    [Symbol.asyncDispose]: () => Promise.resolve(),
  };
  Deno.serve = ((_options: unknown, serveHandler: typeof handler) => {
    handler = serveHandler;
    return server;
  }) as typeof Deno.serve;
  globalThis.Worker = class extends originalWorker {
    constructor(url: string | URL, options?: WorkerOptions) {
      super(url, options);
      urls.push(String(url));
      siblings.push(this);
      listen.push(receive(this));
    }
    override terminate() {
      terminated++;
      super.terminate();
    }
  };
  const ready = startServiceListener(
    {
      fetch() {
        dispatched++;
        return new Response('accepted');
      },
      request() {
        throw new Error('unexpected in-memory request');
      },
    },
    'cluster-control',
    0,
    {
      cluster: { workers, workerUrl },
      handleSignals: false,
      raiseNofileLimit: false,
      drainTimeoutMs,
      signal,
    },
    [() => {
      hooks++;
    }],
  );
  return {
    siblings,
    ready,
    listen,
    urls,
    counts: () => ({ shutdowns, hooks, dispatched, terminated }),
    async request(path = '/health/ready') {
      const response = await handler(new Request('http://localhost' + path), { remoteAddr: addr });
      return response.status;
    },
    [Symbol.dispose]() {
      Deno.serve = originalServe;
      globalThis.Worker = originalWorker;
      for (const worker of siblings) originalWorker.prototype.terminate.call(worker);
    },
  };
}

Deno.test('cluster admission waits for every indexed sibling and closes before drain', async () => {
  using cluster = fixture(3);
  const [first, second] = cluster.siblings;
  const [a, b] = await Promise.all(cluster.listen);
  assertEquals(cluster.urls, [moduleUrl, moduleUrl]);
  assertEquals([a.workerIndex, b.workerIndex], [1, 2]);
  for (const msg of [a, b]) {
    assertEquals(msg.type, 'netscript:cluster:listen');
    assertEquals(msg.workers, 3);
    assertEquals(msg.hostname, '127.0.0.1');
    assertEquals(msg.port, 9102);
    assertEquals(msg.reusePort, true);
    assertEquals(Atomics.load(msg.accepting, 0), 0);
  }
  let resolved = false;
  void cluster.ready.then(() => {
    resolved = true;
  });
  first.postMessage({ type: 'ready' });
  await receive(first);
  first.postMessage({ type: 'ready' });
  await receive(first);
  assertEquals(await cluster.request(), 503);
  assertEquals(await cluster.request('/work'), 503);
  assertEquals(resolved, false);
  assertEquals(cluster.counts().dispatched, 0);
  second.postMessage({ type: 'ready' });
  const running = await cluster.ready;
  for (const msg of [a, b]) assertEquals(Atomics.load(msg.accepting, 0), 1);
  assertEquals(await cluster.request(), 200);
  const draining = cluster.siblings.map(receive);
  const stopped = running.stop();
  for (const msg of [a, b]) assertEquals(Atomics.load(msg.accepting, 0), 0);
  assertEquals(await cluster.request('/work'), 503);
  await Promise.all(draining);
  assertEquals(cluster.counts().hooks, 0);
  for (const worker of cluster.siblings) worker.postMessage({ type: 'drained' });
  await Promise.all([stopped, running.stop()]);
  assertEquals(cluster.counts(), { shutdowns: 1, hooks: 1, dispatched: 1, terminated: 2 });
});

Deno.test('cluster rejects cross-index readiness and rolls back every listener', async () => {
  using cluster = fixture(3);
  const [a] = await Promise.all(cluster.listen);
  cluster.siblings[0].postMessage({ type: 'ready', index: 2 });
  const error = await assertRejects(() => cluster.ready, Error, 'Cluster worker 1');
  assertStringIncludes(error.message, 'workerIndex mismatch');
  assertEquals(Atomics.load(a.accepting, 0), 0);
  assertEquals(await cluster.request(), 503);
  assertEquals(cluster.counts(), { shutdowns: 1, hooks: 1, dispatched: 0, terminated: 2 });
});

Deno.test('cluster startup has a deadline and never downgrades to the legacy protocol', async () => {
  using clock = new FakeTime();
  using cluster = fixture();
  await Promise.all(cluster.listen);
  clock.tick(10_000);
  const error = await assertRejects(() => cluster.ready, Error, 'Cluster worker 1');
  assertStringIncludes(error.message, 'netscript:cluster:ready');
  assertEquals(await cluster.request('/work'), 503);
  assertEquals(cluster.counts().shutdowns, 1);
  assertEquals(cluster.counts().terminated, 1);
});

Deno.test('worker exception during startup rejects serve with the failing index', async () => {
  using cluster = fixture(3);
  await Promise.all(cluster.listen);
  cluster.siblings[1].postMessage({ type: 'crash' });
  const error = await assertRejects(() => cluster.ready, Error, 'Cluster worker 2');
  assertStringIncludes(error.message, 'sibling crashed');
  assertEquals(cluster.counts().shutdowns, 1);
  assertEquals(cluster.counts().terminated, 2);
});

Deno.test('abort during startup closes both sides even with zero work budget', async () => {
  const controller = new AbortController();
  using cluster = fixture(2, 0, controller.signal);
  const [a] = await Promise.all(cluster.listen);
  controller.abort();
  await assertRejects(() => cluster.ready, Error, 'shutdown during worker startup');
  assertEquals(Atomics.load(a.accepting, 0), 0);
  assertEquals(await cluster.request(), 503);
  assertEquals(cluster.counts(), { shutdowns: 1, hooks: 0, dispatched: 0, terminated: 1 });
});

Deno.test('cluster runtime exception revokes readiness and starts shutdown without a manual stop', async () => {
  using cluster = fixture();
  const [a] = await Promise.all(cluster.listen);
  const [worker] = cluster.siblings;
  worker.postMessage({ type: 'ready' });
  const running = await cluster.ready;
  const failed = new Promise<ErrorEvent>((resolve) => {
    worker.addEventListener('error', resolve, { once: true });
  });
  worker.postMessage({ type: 'crash' });
  assert((await failed).defaultPrevented);
  assertEquals(Atomics.load(a.accepting, 0), 0);
  assertEquals(cluster.counts().shutdowns, 1);
  assertEquals(await cluster.request(), 503);
  assertEquals(await cluster.request('/work'), 503);
  await running.stop();
  assertEquals(cluster.counts(), { shutdowns: 1, hooks: 1, dispatched: 0, terminated: 1 });
});

Deno.test('silent exit is detected even when another sibling answers and a stale pong arrives', async () => {
  using clock = new FakeTime();
  using cluster = fixture(3);
  const [a, b] = await Promise.all(cluster.listen);
  const [first, second] = cluster.siblings;
  for (const worker of cluster.siblings) worker.postMessage({ type: 'ready' });
  const running = await cluster.ready;
  const closing = receive(first);
  first.postMessage({ type: 'close' });
  await closing;
  const pong = receive<{ probe: number }>(second);
  clock.tick(1_000);
  assertEquals((await pong).probe, 2);
  first.dispatchEvent(
    new MessageEvent('message', {
      data: { type: 'netscript:cluster:pong', workerIndex: 1, probe: 1 },
    }),
  );
  const draining = receive<{ type: string }>(second);
  clock.tick(3_000);
  assertEquals(cluster.counts().shutdowns, 1);
  for (const msg of [a, b]) assertEquals(Atomics.load(msg.accepting, 0), 0);
  assertEquals(await cluster.request(), 503);
  assertEquals(await cluster.request('/work'), 503);
  assertEquals((await draining).type, 'draining');
  assertEquals(cluster.counts().hooks, 0);
  second.postMessage({ type: 'drained' });
  await running.stop();
  assertEquals(cluster.counts(), { shutdowns: 1, hooks: 1, dispatched: 0, terminated: 2 });
});

Deno.test('cluster drain bounds a missing shutdown acknowledgement and cancels liveness', async () => {
  using clock = new FakeTime();
  using cluster = fixture(2, 100);
  await Promise.all(cluster.listen);
  cluster.siblings[0].postMessage({ type: 'ready' });
  const running = await cluster.ready;
  const stopped = running.stop();
  assertEquals(cluster.counts().terminated, 0);
  clock.tick(100);
  await stopped;
  clock.tick(30_000);
  assertEquals(cluster.counts().terminated, 1);
  assertEquals(cluster.counts().shutdowns, 1);
  assertEquals(await cluster.request(), 503);
});

Deno.test('a managed sibling cannot recursively start a cluster', async () => {
  const runtime = new URL('../src/runtime/cluster-listener.ts', import.meta.url);
  const recursive = `
    import { ClusterListeners } from ${JSON.stringify(runtime.href)};
    new ClusterListeners('file:///worker.ts', 2, () => {});
    self.postMessage('unexpected recursive cluster');
  `;
  const worker = new Worker('data:text/javascript,' + encodeURIComponent(recursive), {
    type: 'module',
    name: 'netscript:cluster:1',
  });
  try {
    const failure = await new Promise<string>((resolve) => {
      worker.onerror = (event) => {
        event.preventDefault();
        resolve(event.message);
      };
      worker.onmessage = () => resolve('unexpected recursive cluster');
    });
    assertStringIncludes(failure, 'Omit cluster.workerUrl');
  } finally {
    worker.terminate();
  }
});

Deno.test('ready then silent exit during startup cannot open admission', async () => {
  using clock = new FakeTime();
  using cluster = fixture(3);
  const [a, b] = await Promise.all(cluster.listen);
  const [first, second] = cluster.siblings;
  first.postMessage({ type: 'ready' });
  await receive(first);
  first.postMessage({ type: 'close' });
  await receive(first);
  second.postMessage({ type: 'ready' });
  await receive(second);
  assertEquals(await cluster.request(), 503);
  clock.tick(3_000);
  const error = await assertRejects(() => cluster.ready, Error, 'Cluster worker 1');
  assertStringIncludes(error.message, 'netscript:cluster:pong');
  for (const msg of [a, b]) assertEquals(Atomics.load(msg.accepting, 0), 0);
  assertEquals(cluster.counts().dispatched, 0);
});
