import { routeMeta } from '@netscript/contracts';
import { assertEquals } from '@std/assert';
import { implement, os } from '@orpc/server';
import { Hono } from 'hono';
import { z } from 'zod';
import { createBodyLimitMiddleware, createService } from '../mod.ts';
import { readJsonFast } from '../src/primitives/request-json.ts';
import { createOpenAPIHandler, createRPCHandler } from '../src/primitives/handlers.ts';
import { wireRpc } from '../src/builder/service-rpc.ts';

const contract = {
  search: os
    .meta(routeMeta({ method: 'GET', path: '/items' }))
    .input(z.object({ limit: z.number().int() }))
    .output(z.object({ limit: z.number().int() })),
  echo: os
    .meta(routeMeta({ method: 'POST', path: '/items' }))
    .input(z.object({ count: z.number().int() }))
    .output(z.object({ count: z.number().int() })),
};

const implemented = implement(contract);
const router = implemented.router({
  search: implemented.search.handler(({ input }) => ({ limit: input.limit })),
  echo: implemented.echo.handler(({ input }) => ({ count: input.count })),
});

Deno.test('wireRpc defaults to smart coercion and requires explicit CORS', async () => {
  const defaultApp = new Hono();
  wireRpc(defaultApp, router, 'catalog', () => ({}));

  const defaultPreflight = await defaultApp.request('/api/items?limit=15', {
    method: 'OPTIONS',
    headers: {
      origin: 'https://example.com',
      'access-control-request-method': 'GET',
    },
  });
  assertEquals(defaultPreflight.headers.get('access-control-allow-origin'), null);

  const coercedRes = await defaultApp.request('/api/items?limit=15');
  assertEquals(coercedRes.status, 200);
  assertEquals(await coercedRes.json(), { limit: 15 });

  const fastApp = new Hono();
  wireRpc(fastApp, router, 'catalog', () => ({}), {
    cors: false,
    smartCoercion: false,
  });

  const optOutQueryRes = await fastApp.request('/api/items?limit=15', {
    headers: { origin: 'https://example.com' },
  });
  assertEquals(optOutQueryRes.status, 400);
  assertEquals(optOutQueryRes.headers.get('access-control-allow-origin'), null);

  const optOutPostRes = await fastApp.request('/api/items', {
    method: 'POST',
    headers: {
      origin: 'https://example.com',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ count: 7 }),
  });
  assertEquals(optOutPostRes.status, 200);
  assertEquals(optOutPostRes.headers.get('access-control-allow-origin'), null);
  assertEquals(await optOutPostRes.json(), { count: 7 });
});

Deno.test('createRPCHandler, createOpenAPIHandler, and ServiceBuilder.withRPC accept cors and smartCoercion opt-outs', async () => {
  const rpcWithCors = createRPCHandler(router, {
    serviceName: 'catalog',
    cors: { origin: 'https://example.com' },
  });
  const rpcOptOut = createRPCHandler(router, { serviceName: 'catalog', cors: false });

  const defaultPreflight = await rpcWithCors.handle(
    new Request('http://localhost/api/rpc/echo', {
      method: 'OPTIONS',
      headers: {
        origin: 'https://example.com',
        'access-control-request-method': 'POST',
      },
    }),
    { prefix: '/api/rpc', context: {} },
  );
  assertEquals(
    defaultPreflight.response?.headers.get('access-control-allow-origin'),
    'https://example.com',
  );

  const optOutPreflight = await rpcOptOut.handle(
    new Request('http://localhost/api/rpc/echo', {
      method: 'POST',
      headers: {
        origin: 'https://example.com',
        'X-NetScript-RPC-Protocol': 'orpc-v2',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ json: { count: 3 } }),
    }),
    { prefix: '/api/rpc', context: {} },
  );
  assertEquals(
    optOutPreflight.response?.headers.get('access-control-allow-origin'),
    null,
  );
  assertEquals(await optOutPreflight.response?.json(), { json: { count: 3 } });

  const openApiOptOut = createOpenAPIHandler(router, {
    serviceName: 'catalog',
    cors: false,
    smartCoercion: false,
  });
  const uncoerced = await openApiOptOut.handle(
    new Request('http://localhost/api/items?limit=15'),
    { prefix: '/api', context: {} },
  );
  assertEquals(uncoerced.response?.status, 400);

  const builderApp = createService(router, { name: 'catalog' })
    .withRPC({ cors: false, smartCoercion: false })
    .build();
  const builderRes = await builderApp.request('/api/items?limit=15');
  assertEquals(builderRes.status, 400);
});

Deno.test('readJsonFast parses bounded bodies safely downstream of createBodyLimitMiddleware', async () => {
  const app = new Hono();
  let handlerReached = 0;

  app.use('/json/*', createBodyLimitMiddleware({ maxBytes: 128 }));
  app.post('/json/fast', async (c) => {
    handlerReached += 1;
    const payload = await readJsonFast<{ name: string; count: number }>(c);
    return c.json(payload);
  });

  const validContentLength = JSON.stringify({ name: 'alpha', count: 4 });
  const validRes = await app.request('/json/fast', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'content-length': String(new TextEncoder().encode(validContentLength).byteLength),
    },
    body: validContentLength,
  });
  assertEquals(validRes.status, 200);
  assertEquals(await validRes.json(), { name: 'alpha', count: 4 });
  assertEquals(handlerReached, 1);

  const validStream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(JSON.stringify({ name: 'chunked', count: 9 })));
      controller.close();
    },
  });
  const validChunkedRes = await app.request('/json/fast', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: validStream,
  });
  assertEquals(validChunkedRes.status, 200);
  assertEquals(await validChunkedRes.json(), { name: 'chunked', count: 9 });
  assertEquals(handlerReached, 2);

  const oversized = JSON.stringify({ name: 'x'.repeat(256), count: 1 });
  const rejectedRes = await app.request('/json/fast', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'content-length': String(new TextEncoder().encode(oversized).byteLength),
    },
    body: oversized,
  });
  assertEquals(rejectedRes.status, 413);
  assertEquals((await rejectedRes.json()).error, 'PAYLOAD_TOO_LARGE');
  assertEquals(handlerReached, 2);

  const direct = await readJsonFast<{ direct: boolean }>(
    new Request('http://localhost/json/fast', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ direct: true }),
    }),
  );
  assertEquals(direct, { direct: true });
});
