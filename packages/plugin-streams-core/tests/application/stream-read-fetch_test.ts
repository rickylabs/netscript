import { assert, assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { FetchError } from '@durable-streams/client';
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

async function refusal(read: typeof globalThis.fetch, url: string): Promise<FetchError> {
  const error = await assertRejects(
    () => read(url, { headers: { 'x-reader-key': 'fixture' } }),
    FetchError,
    'answered with a redirect',
  );
  assertEquals(error.status, 403);
  assertStringIncludes(error.message, '`baseUrl`');
  return error;
}

Deno.test('stream read fetch rejects a redirect and sends nothing to its target', async () => {
  let reached = 0;
  const listen = { hostname: '127.0.0.1', port: 0, onListen() {} };
  const target = Deno.serve(listen, () => {
    reached++;
    return new Response('[]');
  });
  const address = `http://127.0.0.1:${target.addr.port}/?ticket=redirect-target`;
  const source = Deno.serve(
    listen,
    ({ url }) =>
      new Response('moved', {
        status: Number(new URL(url).searchParams.get('status')),
        headers: { location: address },
      }),
  );
  try {
    for (const status of [301, 302, 303, 307, 308]) {
      const url = `http://127.0.0.1:${source.addr.port}/?status=${status}`;
      const error = await refusal(createStreamReadFetch(), url);
      assertEquals(error.url, url);
      assert(!Deno.inspect(error).includes('redirect-target'));
    }
    assertEquals(reached, 0);
  } finally {
    await Promise.all([source.shutdown(), target.shutdown()]);
  }
});

Deno.test('stream read fetch rejects the hidden redirect response of a browser', async () => {
  // Browsers answer a manual redirect with this type, the status 0 and no body.
  const hidden = Object.defineProperties(new Response(null), {
    type: { value: 'opaqueredirect' },
    status: { value: 0 },
    ok: { value: false },
  });
  await refusal(
    createStreamReadFetch(() => Promise.resolve(hidden)),
    'https://streams.example.test/',
  );
});

Deno.test('stream read fetch cancels the body of a redirect and reports the redirect', async () => {
  let canceled = 0;
  const read = createStreamReadFetch(() =>
    Promise.resolve(
      new Response(
        new ReadableStream({
          cancel() {
            canceled++;
            throw new Error('cancel failed');
          },
        }),
        { status: 302 },
      ),
    )
  );
  await refusal(read, 'https://streams.example.test/');
  assertEquals(canceled, 1);
});

Deno.test('stream read fetch returns answers that are not redirects', async () => {
  for (const status of [200, 204, 304, 401, 503]) {
    const answer = new Response(null, { status });
    const read = createStreamReadFetch(() => Promise.resolve(answer));
    assert(await read('https://streams.example.test/') === answer);
  }
});
