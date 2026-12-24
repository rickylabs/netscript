import { deepStrictEqual as assertEquals, ok as assert } from 'node:assert';
import { h } from 'preact';
import { App } from '../mod.ts';
import { Partial } from '../src/entrypoints/runtime.ts';

const FIELDS = {
  'Fresh-Partial': [undefined, 'true', 'false', ''],
  'Sec-Fetch-Dest': [undefined, 'document', 'empty', 'iframe'],
  'Sec-Fetch-Site': [undefined, 'none', 'same-origin', 'same-site', 'cross-site'],
  'Sec-Fetch-Mode': [undefined, 'navigate', 'cors', 'same-origin', 'no-cors'],
};

/** Every combination of the values that these request headers can have. */
function* requestHeaders(names: (keyof typeof FIELDS)[]): Generator<Record<string, string>> {
  const [name, ...rest] = names;
  if (!name) return yield {};
  for (const value of FIELDS[name]) {
    for (const others of requestHeaders(rest)) {
      yield value === undefined ? others : { [name]: value, ...others };
    }
  }
}

const app = new App({
  app: ({ children }) => h('html', null, h('head', null), h('body', null, children)),
}).route('/', {
  default: () => h('main', null, 'Shell', h(Partial, { name: 'content' }, 'Content')),
});

async function answer(path: string, headers: Record<string, string>) {
  const response = await app.fetch(new Request(new URL(path, 'http://x'), { headers }));
  return { body: await response.text(), headers: Object.fromEntries(response.headers) };
}
type Answer = Awaited<ReturnType<typeof answer>>;

/** RFC 9111, section 4.1: a stored answer fits when every header that it names is the same. */
function fits(stored: { asked: Headers; answer: Answer }, asked: Headers): boolean {
  return stored.answer.headers.vary.split(/\s*,\s*/)
    .every((name) => stored.asked.get(name) === asked.get(name));
}

Deno.test('fetch metadata never changes an answer to a request without a partial form', async () => {
  const metadata = [...requestHeaders(['Sec-Fetch-Dest', 'Sec-Fetch-Site', 'Sec-Fetch-Mode'])];
  assertEquals(metadata.length, 100);
  const page = await answer('/', {});
  assertEquals(page.headers.vary, 'Fresh-Partial');
  assert(page.body.startsWith('<!DOCTYPE html><html>'));
  for (const headers of metadata) assertEquals(await answer('/', headers), page);
});

for (const path of ['/', '/?fresh-partial=true']) {
  Deno.test(`a shared cache never gives one form for the other: ${path}`, async () => {
    const all = await Promise.all(
      [...requestHeaders(['Fresh-Partial', 'Sec-Fetch-Dest', 'Sec-Fetch-Site', 'Sec-Fetch-Mode'])]
        .map(async (headers) => ({
          asked: new Headers(headers),
          answer: await answer(path, headers),
        })),
    );
    const isPage = ({ answer }: typeof all[number]) => answer.body.startsWith('<!DOCTYPE html>');
    assert(all.some(isPage) && !all.every(isPage));
    let reused = 0;
    // Each answer is the first one in the cache once, so every pair runs in both orders.
    for (const stored of all) {
      for (const next of all) {
        if (!fits(stored, next.asked)) continue;
        reused++;
        assertEquals(next.answer.body, stored.answer.body);
      }
    }
    // The plain page serves all requests that name no form. The other answers are for one each.
    assert(reused >= all.length);
  });
}

Deno.test('an app keeps every header that it varies on', async () => {
  const vary = async (own: string, headers = {}) => {
    const app = new App().route('/', {
      handlers: () => ({ data: null, headers: { Vary: own } }),
      default: () => h('p', null, 'Page'),
    });
    return (await app.fetch(new Request('http://x/', { headers }))).headers.get('Vary');
  };
  assertEquals(await vary('Cookie, Sec-Fetch-Site'), 'Cookie, Sec-Fetch-Site, Fresh-Partial');
  assertEquals(
    await vary('Cookie, sec-fetch-site', { 'Fresh-Partial': 'true' }),
    'Cookie, sec-fetch-site, Fresh-Partial, Sec-Fetch-Dest, Sec-Fetch-Mode',
  );
  assertEquals(await vary('*'), '*');
});
