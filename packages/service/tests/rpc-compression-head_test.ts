import { assert, assertEquals, assertThrows } from '@std/assert';
import { routeMeta } from '@netscript/contracts';
import { os } from '@orpc/server';
import { createOpenAPIHandler, createRPCHandler, createService } from '../mod.ts';

const protocol = { 'X-NetScript-RPC-Protocol': 'orpc-v2' };
const origin = 'https://client.example';
const message = 'hello'.repeat(1000);
const router = {
  read: os.meta(routeMeta({ method: 'GET', path: '/read' })).handler(() => ({ message })),
  small: os.meta(routeMeta({ method: 'GET', path: '/small' })).handler(() => ({ message: 'ok' })),
  write: os.meta(routeMeta({ method: 'POST', path: '/write' })).handler(({ input }) => input),
  feed: os.meta(routeMeta({ method: 'GET', path: '/feed' })).handler(async function* () {
    yield { message };
  }),
};
function vary(response: Response) {
  return response.headers.get('vary')?.toLowerCase().split(/,\s*/) ?? [];
}
function compress(text: string) {
  return new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip')))
    .arrayBuffer();
}

for (const rpc of [true, false]) {
  const prefix = rpc ? '/api/rpc' : '/api';
  const handler = rpc ? createRPCHandler : createOpenAPIHandler;
  Deno.test('HEAD uses only matching GET procedures via ' + prefix, async () => {
    const api = handler(router);
    const run = (method: string, path: string, extra = {}) =>
      api.handle(
        new Request('http://example.test' + prefix + '/' + path, {
          method,
          headers: { ...protocol, ...extra },
        }),
        { prefix },
      );
    const read = await run('GET', 'read');
    assert(read.matched);
    const bytes = await read.response.arrayBuffer();
    const head = await run('HEAD', 'read');
    assert(head.matched);
    assertEquals(head.response.status, 200);
    assertEquals(
      head.response.headers.get('content-type'),
      read.response.headers.get('content-type'),
    );
    assertEquals(head.response.headers.get('content-length'), String(bytes.byteLength));
    assertEquals(await head.response.text(), '');
    for (const path of ['write', 'missing']) assertEquals((await run('HEAD', path)).matched, false);
    if (rpc) {
      const stale = await run('HEAD', 'read', { 'X-NetScript-RPC-Protocol': 'orpc-v1' });
      assertEquals(stale.response?.status, 426);
      assertEquals(await stale.response?.text(), '');
      const disabled = createRPCHandler(router, { allowGetRpc: false });
      assertEquals(
        (await disabled.handle(
          new Request('http://example.test/api/rpc/read', { method: 'HEAD', headers: protocol }),
          { prefix },
        )).matched,
        false,
      );
      const cross = await run('HEAD', 'read', {
        'sec-fetch-site': 'cross-site',
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'document',
      });
      assertEquals(cross.response?.status, 403);
      assertEquals(await cross.response?.text(), '');
    }
  });
  Deno.test(
    'compression negotiates unary JSON without changing CORS, HEAD or SSE via ' + prefix,
    async () => {
      const app = createService(router, { name: 'example' }).withCors({ origin: [origin] }).withRPC(
        { responseCompression: { threshold: 128 } },
      ).build();
      const get = (path: string, method = 'GET', gzip = true) =>
        app.request(prefix + '/' + path, {
          method,
          headers: { ...protocol, origin, ...(gzip ? { 'accept-encoding': 'gzip' } : {}) },
        });
      const compressed = await get('read');
      assertEquals(compressed.status, 200);
      assertEquals(compressed.headers.get('content-encoding'), 'gzip');
      assertEquals(compressed.headers.get('access-control-allow-origin'), origin);
      for (
        const key of ['origin', 'accept-encoding', ...(rpc ? ['x-netscript-rpc-protocol'] : [])]
      ) assert(vary(compressed).includes(key), key);
      assert(compressed.body);
      const body = await new Response(compressed.body.pipeThrough(new DecompressionStream('gzip')))
        .json();
      assertEquals(rpc ? body.json : body, { message });
      const head = await get('read', 'HEAD');
      assertEquals(head.status, 200);
      assertEquals(head.headers.get('content-encoding'), 'gzip');
      assertEquals(await head.text(), '');
      const plain = await get('read', 'GET', false);
      assert(vary(plain).includes('accept-encoding'));
      assertEquals(plain.headers.get('content-encoding'), null);
      await plain.arrayBuffer();
      const small = await get('small');
      assertEquals(small.headers.get('content-encoding'), null);
      await small.arrayBuffer();
      const feed = await get('feed');
      assertEquals(feed.headers.get('content-encoding'), null);
      assert(feed.headers.get('content-type')?.startsWith('text/event-stream'));
      assert((await feed.text()).includes('hello'));
    },
  );
  Deno.test('compressed requests respect the decoded size limit via ' + prefix, async () => {
    const app = createService(router, { name: 'example' }).withRPC({
      requestCompression: { maxBodySize: 1024 },
    }).build();
    for (const size of [64, 2048]) {
      const data = { text: 'x'.repeat(size) };
      const response = await app.request(prefix + '/write', {
        method: 'POST',
        headers: { ...protocol, 'content-type': 'application/json', 'content-encoding': 'gzip' },
        body: await compress(JSON.stringify(rpc ? { json: data } : data)),
      });
      const body = await response.json();
      assertEquals(response.status, size === 64 ? 200 : 413);
      if (size === 64) assertEquals(rpc ? body.json : body, data);
    }
  });
}
Deno.test('handler compression settings reject invalid budgets', () => {
  for (const threshold of [-1, 0.25, Infinity, NaN]) {
    assertThrows(
      () => createRPCHandler(router, { responseCompression: { threshold } }),
      RangeError,
    );
    assertThrows(
      () => createOpenAPIHandler(router, { requestCompression: { maxBodySize: threshold } }),
      RangeError,
    );
  }
});
