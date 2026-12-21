import { assert, assertEquals, assertInstanceOf, assertThrows } from '@std/assert';
import { AsyncIteratorClass, TimeoutError } from '@orpc/client';
import { os } from '@orpc/server';
import { SignalSyncHandlerPlugin } from '@orpc/server/plugins';
import { routeMeta } from '@netscript/contracts';
import { createOpenAPIHandler, createRPCHandler, createRPCPlugins, createService } from '../mod.ts';

function rpc(path: string, signal?: AbortSignal): Request {
  return new Request('https://test.invalid/api/rpc/' + path, {
    method: 'POST',
    headers: { 'X-NetScript-RPC-Protocol': 'orpc-v2', 'content-type': 'application/json' },
    body: '{}',
    signal,
  });
}

Deno.test('signal synchronization defaults on, supports an opt-out and respects existing plugins', () => {
  const sync = new SignalSyncHandlerPlugin<object>();
  const names = (plugins: ReturnType<typeof createRPCPlugins>) => plugins.map((p) => p.name);
  assertEquals(names(createRPCPlugins({})), ['~signal-sync']);
  assertEquals(names(createRPCPlugins({ signalSync: false })), []);
  assertEquals(createRPCPlugins({ plugins: [sync] }), [sync]);
  for (const value of [0, -1, Infinity, NaN, 0.5, 2 ** 31]) {
    assertThrows(() => createRPCPlugins({ timeout: value }), RangeError);
    assertThrows(() => createRPCPlugins({ streamingTimeout: value }), RangeError);
  }
});

Deno.test('first response timeout reaches the procedure signal on both HTTP projections', async () => {
  const reasons: unknown[] = [];
  const slow = os.meta(routeMeta({ method: 'GET', path: '/slow' })).handler(async ({ signal }) => {
    assert(signal);
    await new Promise<void>((resolve) =>
      signal.addEventListener('abort', () => resolve(), { once: true })
    );
    reasons.push(signal.reason);
    signal.throwIfAborted();
  });
  const app = createService({ slow }, { name: 'deadline' }).withRPC({ timeout: 40 }).build();
  for (const req of [rpc('slow'), new Request('https://test.invalid/api/slow')]) {
    const result = await app.request(req);
    const body = await result.text();
    assertInstanceOf(reasons.at(-1), TimeoutError);
    assertEquals(result.status, 504, body);
    assert(body.includes('GATEWAY_TIMEOUT'));
  }
  assertEquals(reasons.length, 2);
});

for (const mode of ['cancel', 'abort', 'timeout'] as const) {
  Deno.test(
    'stream teardown propagates ' + mode + ' even when the producer ignores its signal',
    async () => {
      const stopped = Promise.withResolvers<unknown>();
      const caller = new AbortController();
      let observed: AbortSignal | undefined;
      const feed = os.handler(({ signal }) => {
        observed = signal;
        return new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array([42]));
          },
          cancel(reason) {
            stopped.resolve(reason);
          },
        });
      });
      const app = createService({ feed }, { name: 'subscriptions' })
        .withRPC({ streamingTimeout: mode === 'timeout' ? 60 : 60_000 }).build();
      const result = await app.request(rpc('feed', caller.signal));
      assertEquals(result.status, 200);
      assert(result.body && observed);
      const reader = result.body.getReader();
      try {
        assertEquals((await reader.read()).value, new Uint8Array([42]));
        if (mode === 'cancel') await reader.cancel();
        if (mode === 'abort') caller.abort(new Error('caller stopped'));
        const reason = await stopped.promise;
        assert(observed.aborted);
        assertEquals(observed.reason, reason);
        if (mode === 'timeout') assertInstanceOf(reason, TimeoutError);
        if (mode === 'abort') assertEquals(reason, caller.signal.reason);
        if (mode === 'cancel') assertEquals(observed.reason.name, 'AbortError');
      } finally {
        reader.releaseLock();
      }
    },
  );
}

Deno.test('standalone handlers return 504 on a first-response timeout without telemetry', async () => {
  const router = {
    slow: os.meta(routeMeta({ method: 'GET', path: '/slow' })).handler(async ({ signal }) => {
      assert(signal);
      await new Promise<void>((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true })
      );
      signal.throwIfAborted();
    }),
  };
  for (
    const [handler, request, prefix] of [
      [createRPCHandler(router, { timeout: 35 }), rpc('slow'), '/api/rpc'],
      [
        createOpenAPIHandler(router, { timeout: 35 }),
        new Request('https://test.invalid/api/slow'),
        '/api',
      ],
    ] as const
  ) {
    const result = await handler.handle(request, { prefix });
    assert(result.matched);
    const text = await result.response.text();
    assertEquals(result.response.status, 504, text);
    assert(text.includes('GATEWAY_TIMEOUT'));
  }
});

Deno.test('cancelling an event response releases an iterator that ignores its signal', async () => {
  const stopped = Promise.withResolvers<void>();
  let signal: AbortSignal | undefined;
  const feed = os.handler((options) => {
    signal = options.signal;
    return new AsyncIteratorClass(
      () => Promise.resolve({ done: false as const, value: 'event' }),
      () => {
        stopped.resolve();
        return Promise.resolve();
      },
    );
  });
  const app = createService({ feed }, { name: 'events' }).withRPC({ streamingTimeout: 60_000 })
    .build();
  const response = await app.request(rpc('feed'));
  assert(response.body && signal);
  const reader = response.body.getReader();
  assert(!(await reader.read()).done);
  await reader.cancel();
  await stopped.promise;
  assert(signal.aborted);
});
