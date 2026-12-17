import { assertEquals } from '@std/assert';
import { createService } from '@netscript/service';
import { defineFreshApp } from '@netscript/fresh/server';
import { context, propagation, SpanKind, trace } from 'npm:@opentelemetry/api@^1.9.1';
import { AsyncLocalStorageContextManager } from 'npm:@opentelemetry/context-async-hooks@^2.9.0';
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from 'npm:@opentelemetry/sdk-trace-base@^2.5.0';
import { W3CTraceContextPropagator } from 'npm:@opentelemetry/core@^2.7.1';
import { ordersServiceBuilder } from './fixtures/unified-runtime-composition/orders.ts';
import { caller } from './fixtures/unified-runtime-composition/utils.ts';

const rpc = '/api/rpc/v1/orders-rpc';
const rest = '/api/orders';

Deno.test('REST mount rejects reserved RPC segments and malformed paths before dispatch', async () => {
  let calls = 0;
  const handle = await createService({}, { name: 'orders' }).route('get', '*', (c) => {
    calls++;
    return new Response(new URL(c.req.raw.url).pathname);
  }).start();
  await using app = defineFreshApp({
    unifiedServices: { orders: { handle } },
    staticFiles: () => new Response('static'),
  });
  const get = (path: string) => app.fetch(new Request('https://app.test/api/orders/' + path));
  for (const path of ['rpc', 'rpc/custom', '%72pc/custom', 'r%70%63', 'rpc%2Fcustom']) {
    const response = await get(path);
    assertEquals(response.status, 404, path);
    await response.body?.cancel();
  }
  for (const path of ['%', '%zz', 'item/%C0']) {
    const response = await get(path);
    assertEquals(response.status, 400, path);
    await response.body?.cancel();
  }
  assertEquals(calls, 0);
  // Classification must not rewrite the resource passed to the service.
  assertEquals(await (await get('rpc2/a%2Fb/%25')).text(), '/api/rpc2/a%2Fb/%25');
  assertEquals(calls, 1);
  assertEquals(
    await (await app.fetch(new Request('https://app.test/api/orders-old'))).text(),
    'static',
  );
});

Deno.test('direct RPC and REST retain standalone service context and server span ancestry', async () => {
  const exporter = new InMemorySpanExporter();
  const provider = new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] });
  const manager = new AsyncLocalStorageContextManager().enable();
  context.setGlobalContextManager(manager);
  propagation.setGlobalPropagator(new W3CTraceContextPropagator());
  trace.setGlobalTracerProvider(provider);
  try {
    const handle = await ordersServiceBuilder.start();
    await using app = defineFreshApp({
      unifiedServices: { orders: { handle, routerName: 'orders-rpc' } },
      middleware: [(ctx) => caller.run('fresh-only', () => ctx.next())],
    });
    const traceId = 'a'.repeat(32);
    const parent = 'b'.repeat(16);
    for (const isRpc of [true, false]) {
      for (const propagated of [false, true]) {
        const path = isRpc ? rpc + '/read' : '/api/item';
        const headers = new Headers({
          authorization: 'Bearer alice',
          'content-type': 'application/json',
        });
        if (propagated) headers.set('traceparent', '00-' + traceId + '-' + parent + '-01');
        const input = { id: 'direct' };
        const body = JSON.stringify(isRpc ? { json: input } : input);
        const observe = async (mounted: boolean) => {
          exporter.reset();
          const url = 'https://app.test' + (mounted && !isRpc ? rest + '/item' : path);
          const req = new Request(url, { method: 'POST', headers, body });
          const response = mounted ? await app.fetch(req) : await handle.app.fetch(req);
          const data = await response.json();
          assertEquals(response.status, 200);
          await provider.forceFlush();
          const spans = exporter.getFinishedSpans().filter((span) => span.kind === SpanKind.SERVER);
          return {
            ambient: (isRpc ? data.json : data).ambient,
            server: spans.map((span) => ({
              name: span.name,
              parent: span.parentSpanContext?.spanId,
              forwarded: span.spanContext().traceId === traceId,
            })),
          };
        };
        const standalone = await observe(false);
        assertEquals(standalone.ambient, null);
        assertEquals(standalone.server.length, 1);
        assertEquals(standalone.server[0].parent, propagated ? parent : undefined);
        assertEquals(standalone.server[0].forwarded, propagated);
        assertEquals(await observe(true), standalone);
      }
    }
  } finally {
    trace.disable();
    propagation.disable();
    context.disable();
    manager.disable();
    await provider.shutdown();
  }
});
