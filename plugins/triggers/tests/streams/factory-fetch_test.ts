import { assert, assertEquals, assertRejects } from 'jsr:@std/assert@^1';
import { createTriggersStreamDB } from '../../streams/factory.ts';

Deno.test('triggers stream factory sends every read with the fetch option', async () => {
  const urls: URL[] = [];
  const redirects: unknown[] = [];
  let polled!: () => void;
  const longPoll = new Promise<void>((resolve) => polled = resolve);
  const db = createTriggersStreamDB({
    baseUrl: 'https://streams.example.test',
    // Native browser fetch rejects any receiver except undefined and the global object.
    fetch: function (this: unknown, input: RequestInfo | URL, init?: RequestInit) {
      if (this !== undefined && this !== globalThis) throw new TypeError('Illegal invocation');
      const url = new URL(String(input));
      urls.push(url);
      redirects.push(init?.redirect);
      if (url.searchParams.get('live') === 'long-poll') {
        polled();
        return new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), {
            once: true,
          });
        });
      }
      return Promise.resolve(
        new Response('[]', {
          headers: {
            'content-type': 'application/json',
            'stream-next-offset': '0',
            'stream-up-to-date': 'true',
          },
        }),
      );
    },
  });
  const preload: unknown = Reflect.get(db, 'preload');
  const close: unknown = Reflect.get(db, 'close');
  assert(typeof preload === 'function' && typeof close === 'function');
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      Promise.resolve(preload.call(db)).then(() => longPoll),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('The fetch option received no read.')), 5_000);
      }),
    ]);
    assert(urls.every(({ pathname }) => pathname === '/v1/stream/netscript/triggers/events'));
    assertEquals(urls.map(({ searchParams }) => searchParams.get('live')), [null, 'long-poll']);
    assertEquals(redirects, ['manual', 'manual']);
  } finally {
    clearTimeout(timer);
    close.call(db);
  }
});

const REDIRECTS = {
  'status 302': () => new Response(null, { status: 302, headers: { location: '/sign-in' } }),
  // Browsers hide a manual redirect behind this type and the status 0.
  'opaque redirect': () =>
    Object.defineProperties(new Response(null), {
      type: { value: 'opaqueredirect' },
      status: { value: 0 },
      ok: { value: false },
    }),
};

for (const [name, answer] of Object.entries(REDIRECTS)) {
  Deno.test(`triggers stream factory ends its read at the first refused redirect: ${name}`, async () => {
    let requests = 0;
    const db = createTriggersStreamDB({
      baseUrl: 'https://streams.example.test',
      fetch() {
        requests++;
        return Promise.resolve(answer());
      },
    });
    const preload: unknown = Reflect.get(db, 'preload');
    const close: unknown = Reflect.get(db, 'close');
    assert(typeof preload === 'function' && typeof close === 'function');
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await assertRejects(
        () =>
          Promise.race([
            preload.call(db),
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => reject(new Error('The read did not end.')), 1_000);
            }),
          ]),
        Error,
        'answered with a redirect',
      );
      assertEquals(requests, 1);
    } finally {
      clearTimeout(timer);
      close.call(db);
    }
  });
}
