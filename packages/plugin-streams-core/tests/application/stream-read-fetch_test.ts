import { assertEquals } from '@std/assert';
import { createStreamReadFetch } from '../../src/public/config.ts';

/** Native browser fetch accepts only an undefined or global receiver. */
function browserFetch(calls: RequestInit[]): typeof globalThis.fetch {
  return function (this: unknown, _input: unknown, init?: RequestInit) {
    if (this !== undefined && this !== globalThis) throw new TypeError('Illegal invocation');
    calls.push(init ?? {});
    return Promise.resolve(new Response('[]'));
  };
}

Deno.test('stream read fetch can be called as a method of its owner', async () => {
  const calls: RequestInit[] = [];
  const owner = { fetch: createStreamReadFetch(browserFetch(calls)) };
  await owner.fetch('https://streams.example.test', { method: 'GET' });
  assertEquals(calls, [{ method: 'GET', redirect: 'manual' }]);
});

Deno.test('stream read fetch without an argument uses the current global fetch', async () => {
  const original = globalThis.fetch;
  const read = createStreamReadFetch();
  const calls: RequestInit[] = [];
  try {
    globalThis.fetch = browserFetch(calls);
    await ({ read }).read('https://streams.example.test');
  } finally {
    globalThis.fetch = original;
  }
  assertEquals(calls, [{ redirect: 'manual' }]);
});

Deno.test('stream read fetch keeps headers and cookies away from a redirect target', async () => {
  let reached = 0;
  const listen = { hostname: '127.0.0.1', port: 0, onListen() {} };
  const target = Deno.serve(listen, () => {
    reached++;
    return new Response('[]');
  });
  const source = Deno.serve(
    listen,
    () => Response.redirect(`http://127.0.0.1:${target.addr.port}/`, 302),
  );
  try {
    const read = createStreamReadFetch();
    const response = await read(`http://127.0.0.1:${source.addr.port}/`, {
      headers: { 'x-reader-key': 'fixture' },
    });
    await response.body?.cancel();
    assertEquals([response.status, reached], [302, 0]);
  } finally {
    await Promise.all([source.shutdown(), target.shutdown()]);
  }
});
