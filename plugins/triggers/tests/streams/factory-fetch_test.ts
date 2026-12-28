import { assert, assertEquals } from 'jsr:@std/assert@^1';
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
