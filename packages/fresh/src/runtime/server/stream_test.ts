import { assertEquals, assertRejects } from '@std/assert';
import { h } from 'preact';
import { Suspense } from 'preact/compat';
import {
  createIncrementalStreamingResponse,
  renderToStream,
  type StreamingRenderable,
  type StreamingRenderer,
  type StreamingRenderStream,
} from './stream.ts';

Deno.test('renderToStream cancels the renderer stream when the signal aborts', () => {
  const controller = new AbortController();
  let canceled = false;
  let renderedContext: Record<string, unknown> | undefined;

  const renderer: StreamingRenderer = (
    _vnode: StreamingRenderable,
    context?: Record<string, unknown>,
  ) => {
    renderedContext = context;

    const stream = new ReadableStream<Uint8Array>();
    return Object.assign(stream, {
      allReady: Promise.resolve(),
      cancel() {
        canceled = true;
        return Promise.resolve();
      },
    }) as StreamingRenderStream;
  };

  renderToStream({ type: 'page' }, {
    context: { requestId: 'stream-test' },
    renderer,
    signal: controller.signal,
  });

  controller.abort();

  assertEquals(canceled, true);
  assertEquals(renderedContext, { requestId: 'stream-test' });
});

Deno.test('renderToStream cancels immediately when the signal is already aborted', () => {
  const controller = new AbortController();
  controller.abort();
  let canceled = false;

  const renderer: StreamingRenderer = () => {
    const stream = new ReadableStream<Uint8Array>();
    return Object.assign(stream, {
      allReady: Promise.resolve(),
      cancel() {
        canceled = true;
        return Promise.resolve();
      },
    }) as StreamingRenderStream;
  };

  renderToStream({ type: 'page' }, {
    renderer,
    signal: controller.signal,
  });

  assertEquals(canceled, true);
});

Deno.test('request abort cancels a locked response, forwards the reason once and ends a pending read', async () => {
  const request = new AbortController();
  const reasons: unknown[] = [];
  const source = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array([42]));
    },
    cancel(reason) {
      reasons.push(reason);
    },
  });
  const { stream, allReady } = renderToStream({}, {
    signal: request.signal,
    renderer: () => Object.assign(source, { allReady: Promise.resolve() }),
  });
  const reader = new Response(stream).body!.getReader();
  assertEquals((await reader.read()).value, new Uint8Array([42]));
  await allReady;
  const pending = reader.read();
  request.abort('disconnect');
  assertEquals(await pending, { done: true, value: undefined });
  await reader.cancel('duplicate');
  assertEquals(reasons, ['disconnect']);
  assertEquals(source.locked, false);
});

Deno.test('consumer cancellation releases the source and detaches request abort', async () => {
  const request = new AbortController();
  const reasons: unknown[] = [];
  const source = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array([7]));
    },
    cancel(reason) {
      reasons.push(reason);
    },
  });
  const { stream } = renderToStream({}, {
    signal: request.signal,
    renderer: () => Object.assign(source, { allReady: Promise.resolve() }),
  });
  const reader = stream.getReader();
  await reader.read();
  await reader.cancel('left page');
  request.abort('shutdown');
  assertEquals(reasons, ['left page']);
  assertEquals(source.locked, false);
});

Deno.test('an asynchronous abort cleanup failure reaches onError without rejecting the reader', async () => {
  const request = new AbortController();
  const failure = new Error('cleanup failed');
  const errors: unknown[] = [];
  const source = new ReadableStream<Uint8Array>({
    cancel: () => Promise.reject(failure),
  });
  const { stream } = renderToStream({}, {
    signal: request.signal,
    renderer: () => Object.assign(source, { allReady: Promise.resolve() }),
    onError: (error) => errors.push(error),
  });
  const reader = stream.getReader();
  const pending = reader.read();
  request.abort();
  assertEquals((await pending).done, true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assertEquals(errors, [failure]);
  assertEquals(source.locked, false);
});

Deno.test('native Suspense rendering settles on request abort and consumer cancellation', async () => {
  for (const abortRequest of [true, false]) {
    const request = new AbortController();
    const suspended = Promise.withResolvers<void>();
    let ready = 0;
    const Pending = () => {
      throw suspended.promise;
    };
    const { stream, allReady } = renderToStream(
      h(Suspense, { fallback: 'pending' }, h(Pending, {})),
      {
        signal: request.signal,
        onAllReady: () => ready++,
        onError(error) {
          throw error;
        },
      },
    );
    const reader = stream.getReader();
    try {
      assertEquals(new TextDecoder().decode((await reader.read()).value).includes('pending'), true);
      if (abortRequest) request.abort();
      else await reader.cancel('left page');
      assertEquals((await reader.read()).done, true);
      await allReady;
      assertEquals(ready, 0);
    } finally {
      suspended.resolve();
      reader.releaseLock();
    }
  }
});

Deno.test('normal completion and renderer failures release the lock before a late abort', async () => {
  for (const fail of [false, true]) {
    const request = new AbortController();
    const source = new ReadableStream<Uint8Array>({
      start(controller) {
        if (fail) controller.error(new Error('renderer failed'));
        else controller.close();
      },
    });
    const { stream } = renderToStream({}, {
      signal: request.signal,
      renderer: () => Object.assign(source, { allReady: Promise.resolve() }),
    });
    if (fail) await assertRejects(() => new Response(stream).text(), Error, 'renderer failed');
    else assertEquals(await new Response(stream).text(), '');
    assertEquals(source.locked, false);
    request.abort();
  }
});

Deno.test('createIncrementalStreamingResponse isolates a failing chunk and streams remaining chunks', async () => {
  const errors: unknown[] = [];
  const res = createIncrementalStreamingResponse(
    h('main', null, h('div', { id: 'a' }), h('div', { id: 'b' }), h('div', { id: 'c' })),
    [
      { slotId: 'a', render: () => Promise.resolve('<p>first</p>') },
      { slotId: 'b', render: () => Promise.reject(new Error('middle boom')) },
      {
        slotId: 'c',
        render: async () => {
          await new Promise((resolve) => setTimeout(resolve, 15));
          return '<p>last</p>';
        },
      },
    ],
    {
      onError: (error) => errors.push(error),
    },
  );

  const html = await res.text();
  assertEquals(errors.length, 1);
  assertEquals((errors[0] as Error).message, 'middle boom');
  assertEquals(html.includes('<p>first</p>'), true);
  assertEquals(html.includes('<p>last</p>'), true);
});

Deno.test('createIncrementalStreamingResponse isolates a synchronous chunk.render() throw', async () => {
  const errors: unknown[] = [];
  const res = createIncrementalStreamingResponse(
    h('main', null, h('div', { id: 'a' }), h('div', { id: 'b' })),
    [
      {
        slotId: 'a',
        render: () => {
          throw new Error('sync render boom');
        },
      },
      { slotId: 'b', render: () => Promise.resolve('<p>survivor</p>') },
    ],
    {
      onError: (error) => errors.push(error),
    },
  );

  const html = await res.text();
  assertEquals(errors.length, 1);
  assertEquals((errors[0] as Error).message, 'sync render boom');
  assertEquals(html.includes('<p>survivor</p>'), true);
});
