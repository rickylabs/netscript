import { assertEquals, assertMatch, assertThrows } from '@std/assert';
import {
  computeSafeConcurrencyLimit,
  isEmfileError,
  parseProcSelfLimitsNofile,
  raiseNofileLimit,
} from '../src/builder/runtime-limits.ts';
import { createService } from '../src/builder/service-builder.ts';
import { createErrorHandler } from '../src/primitives/handlers.ts';
import { Hono } from 'hono';

Deno.test('parseProcSelfLimitsNofile extracts finite and unlimited descriptors', () => {
  const finite = parseProcSelfLimitsNofile([
    'Limit                     Soft Limit           Hard Limit           Units',
    'Max cpu time              unlimited            unlimited            seconds',
    'Max open files            1024                 524288               files',
  ].join('\n'));
  assertEquals(finite, { softLimit: 1024, hardLimit: 524288 });

  const unlimited = parseProcSelfLimitsNofile(
    'Max open files            unlimited            unlimited            files\n',
  );
  assertEquals(unlimited, { softLimit: Infinity, hardLimit: Infinity });
});

Deno.test('computeSafeConcurrencyLimit protects low-FD environments without throttling high-FD hosts', () => {
  assertEquals(
    computeSafeConcurrencyLimit({
      platform: 'linux',
      softLimit: 1024,
      hardLimit: 1024,
      raised: false,
    }),
    512,
  );
  assertEquals(
    computeSafeConcurrencyLimit({
      platform: 'linux',
      softLimit: 524288,
      hardLimit: 524288,
      raised: true,
    }),
    393216,
  );
  assertEquals(
    computeSafeConcurrencyLimit(
      { platform: 'linux', softLimit: 1024, hardLimit: 1024, raised: false },
      42,
    ),
    42,
  );
  for (const invalid of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, 1.5]) {
    assertThrows(
      () =>
        computeSafeConcurrencyLimit(
          { platform: 'linux', softLimit: 1024, hardLimit: 1024, raised: false },
          invalid,
        ),
      RangeError,
      'Invalid maxConcurrentRequests override',
    );
  }
});

Deno.test('isEmfileError matches EMFILE codes, errno 24, and nested causes', () => {
  assertEquals(isEmfileError(new Error('Too many open files (os error 24)')), true);
  assertEquals(isEmfileError(Object.assign(new Error('open failed'), { code: 'EMFILE' })), true);
  assertEquals(
    isEmfileError(new Error('outer', { cause: Object.assign(new Error('boom'), { errno: 24 }) })),
    true,
  );
  assertEquals(isEmfileError(new Error('Connection refused')), false);
});

Deno.test('createErrorHandler maps EMFILE errors to HTTP 503 with Retry-After and Connection: close', async () => {
  const app = new Hono();
  app.onError(createErrorHandler('emfile-test'));
  app.get('/open', () => {
    throw new Error('Http: Too many open files (os error 24)');
  });

  const res = await app.request('http://localhost/open');
  assertEquals(res.status, 503);
  assertEquals(res.headers.get('retry-after'), '1');
  assertEquals(res.headers.get('connection'), 'close');
  const body = await res.json();
  assertEquals(body.code, 'FD_EXHAUSTION');
});

Deno.test('service listener sheds concurrent overload with 503 while keeping /health available', async () => {
  let releaseFirst!: () => void;
  const firstEntered = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  let unblockFirst!: () => void;
  const holdOpen = new Promise<void>((resolve) => {
    unblockFirst = resolve;
  });

  const running = await createService({}, { name: 'shed-test' })
    .withHealth()
    .use(async (c, next) => {
      if (c.req.path === '/slow') {
        releaseFirst();
        await holdOpen;
        return c.json({ ok: true });
      }
      return await next();
    })
    .serve({
      port: 0,
      hostname: '127.0.0.1',
      handleSignals: false,
      exitOnSignal: false,
      maxConcurrentRequests: 1,
    });

  try {
    const base = `http://127.0.0.1:${running.addr.port}`;
    const slowReq = fetch(`${base}/slow`);
    await firstEntered;

    const shedRes = await fetch(`${base}/shed`);
    assertEquals(shedRes.status, 503);
    assertEquals(shedRes.headers.get('retry-after'), '1');
    const shedJson = await shedRes.json();
    assertEquals(shedJson.code, 'OVERLOAD_SHEDDING');

    // Liveness probes bypass overload shedding so orchestrators can inspect health.
    const healthRes = await fetch(`${base}/health`);
    assertEquals(healthRes.status, 200);
    await healthRes.body?.cancel();

    unblockFirst();
    const slowRes = await slowReq;
    // `/slow` wasn't matched as an oRPC route once next isn't called; verify handler resolved cleanly.
    assertEquals(slowRes.status, 200);
    await slowRes.body?.cancel();
  } finally {
    await running.stop();
  }
});

Deno.test('service listener keeps maxConcurrentRequests slot occupied until streaming response body finishes', async () => {
  let controllerRef: ReadableStreamDefaultController<Uint8Array> | undefined;
  let streamStartedResolve!: () => void;
  const streamStarted = new Promise<void>((resolve) => {
    streamStartedResolve = resolve;
  });

  const running = await createService({}, { name: 'shed-stream-test' })
    .withHealth()
    .use(async (c, next) => {
      if (c.req.path === '/stream') {
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controllerRef = controller;
            controller.enqueue(new TextEncoder().encode('data: open\n\n'));
            streamStartedResolve();
          },
        });
        return new Response(body, {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        });
      }
      if (c.req.path === '/quick') {
        return c.json({ ok: true });
      }
      return await next();
    })
    .serve({
      port: 0,
      hostname: '127.0.0.1',
      handleSignals: false,
      exitOnSignal: false,
      maxConcurrentRequests: 1,
    });

  try {
    const base = `http://127.0.0.1:${running.addr.port}`;
    const streamRes = await fetch(`${base}/stream`);
    assertEquals(streamRes.status, 200);
    await streamStarted;

    const reader = streamRes.body!.getReader();
    const first = await reader.read();
    assertEquals(first.done, false);

    // Even after headers arrived and first chunk was received, stream still holds the concurrency slot.
    const shedRes = await fetch(`${base}/quick`);
    assertEquals(shedRes.status, 503);
    const shedBody = await shedRes.json();
    assertEquals(shedBody.code, 'OVERLOAD_SHEDDING');

    // Close the stream and cancel reader; slot must be released for subsequent requests.
    controllerRef?.close();
    await reader.cancel();
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const probe = await fetch(`${base}/quick`);
      await probe.body?.cancel();
      if (probe.status === 200) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const finalRes = await fetch(`${base}/quick`);
    assertEquals(finalRes.status, 200);
    await finalRes.body?.cancel();
  } finally {
    await running.stop();
  }
});

Deno.test('raiseNofileLimit returns structured status without throwing', () => {
  const status = raiseNofileLimit();
  assertMatch(status.platform, /^[a-z0-9]+$/);
});
