import {
  assert,
  assertEquals,
  assertMatch,
  assertRejects,
  assertStrictEquals,
  assertThrows,
} from '@std/assert';
import { App, createDefine, defineConfig } from '../mod.ts';
import { HttpError, NotFoundError } from '../src/entrypoints/errors.ts';

function request(path: string, method = 'GET'): Request {
  return new Request('https://example.org' + path, { method });
}

Deno.test('both owners use the current Service rou3 v1 range and resolve 1.x', async () => {
  const ranges: string[] = [];
  for (const path of ['../deno.json', '../../service/deno.json']) {
    const member = JSON.parse(await Deno.readTextFile(new URL(path, import.meta.url)));
    assertMatch(member.imports.rou3, /^npm:rou3@\^1\./);
    ranges.push(member.imports.rou3);
  }
  assertEquals(ranges[0], ranges[1]);
  const resolved = JSON.parse(
    await Deno.readTextFile(new URL('../package.json', import.meta.resolve('rou3'))),
  );
  assertEquals(resolved.name, 'rou3');
  assertMatch(resolved.version, /^1\./);
  const lock = JSON.parse(await Deno.readTextFile(new URL('../../../deno.lock', import.meta.url)));
  const rou3Spec = lock.specifiers['npm:rou3@1'] ?? lock.specifiers[ranges[0]];
  assert(typeof rou3Spec === 'string');
  assertMatch(rou3Spec, /^1\./);
});

for (const reverse of [false, true]) {
  Deno.test(`rou3 resolves static, constrained, nested, optional and catch-all paths (reverse=${reverse})`, async () => {
    const patterns = [
      '/**:all',
      '/items/**:tail',
      '/items/:id',
      '/items/:id(\\d+)',
      '/items/admin',
      '/items/:id/parts/:part',
      '/items/:id/parts/main',
      '/items/:id?/info',
    ];
    const app = new App();
    for (const pattern of reverse ? patterns.toReversed() : patterns) {
      app.get(pattern, (ctx) => new Response(pattern + ' ' + JSON.stringify(ctx.params)));
    }
    const cases: [string, number, Record<string, string>][] = [
      ['/items/admin?debug=1', 4, {}],
      ['/items/admin/', 4, {}],
      ['/items/42', 3, { id: '42' }],
      ['/items/4a', 2, { id: '4a' }],
      ['/items/A%2FB%2520+C', 2, { id: 'A/B%20+C' }],
      ['/items/admin/parts/main', 6, { id: 'admin' }],
      ['/items/admin/parts/42', 5, { id: 'admin', part: '42' }],
      ['/items/info', 7, {}],
      ['/items/lab/info', 7, { id: 'lab' }],
      ['/items/42/details', 1, { tail: '42/details' }],
      ['/other/42', 0, { all: 'other/42' }],
    ];
    for (const [path, index, params] of cases) {
      const response = await app.fetch(request(path));
      assertEquals(await response.text(), patterns[index] + ' ' + JSON.stringify(params), path);
    }
    assertEquals((await app.fetch(request('/items/%FF'))).status, 400);
  });
}

Deno.test('path selection precedes methods, explicit HEAD beats GET, GET beats all', async () => {
  const app = new App()
    .all('/**:rest', () => new Response('fallback'))
    .post('/items/:id', () => new Response('write'))
    .get('/items/new', () => new Response('create', { headers: { 'x-source': 'GET' } }))
    .all('/same', () => new Response('any'))
    .get('/same', () => new Response('read'))
    .post('/same', () => new Response('write'))
    .route('/same', { handlers: { HEAD: () => new Response('hidden', { status: 202 }) } });
  const unsupported = await app.fetch(request('/items/new', 'POST'));
  assertEquals(unsupported.status, 405);
  assertEquals(unsupported.headers.get('Allow'), 'GET, HEAD');
  const head = await app.fetch(request('/items/new', 'HEAD'));
  assertEquals(head.headers.get('x-source'), 'GET');
  assertEquals(head.body, null);
  const explicit = await app.fetch(request('/same', 'HEAD'));
  assertEquals([explicit.status, explicit.body], [202, null]);
  for (const [method, result] of [['GET', 'read'], ['POST', 'write'], ['PATCH', 'any']]) {
    assertEquals(await (await app.handler()(request('/same', method))).text(), result);
  }
  assertThrows(() => app.get('/same/', () => new Response()), TypeError, 'Duplicate');
  assertEquals((await new App().fetch(request('/missing'))).status, 404);
});

Deno.test('mounted routes share root state and a trie, while middleware stays inside its prefix', async () => {
  type State = { steps: string[] };
  const child = new App<State>().use((ctx) => {
    ctx.state.steps.push('child');
    return ctx.next();
  }).get('/', () => new Response('index')).get(
    '/:id',
    ({ state, params }) => new Response([...state.steps, params.id].join('/')),
  );
  const app = new App(defineConfig<State>({ createState: () => ({ steps: [] }) }))
    .use((ctx) => {
      ctx.state.steps.push('root');
      return ctx.next();
    })
    .use('/api', (ctx) => {
      ctx.state.steps.push('prefix');
      return ctx.next();
    })
    .all('/**:any', ({ state }) => new Response(state.steps.join('/')))
    .use('/api', child)
    .get('/api/admin', ({ state }) => new Response(state.steps.join('/')));
  for (
    const [path, expected] of [
      ['/api', 'index'],
      ['/api/a', 'root/prefix/child/a'],
      ['/api/admin', 'root/prefix'],
      ['/api/a/b', 'root/prefix'],
      ['/apix/a', 'root'],
    ]
  ) assertEquals(await (await app.fetch(request(path))).text(), expected, path);
});

Deno.test('overlapping requests isolate state, params and next(state) across awaits and unwind', async () => {
  type State = { original?: string; replaced?: string };
  const enter = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const states = new Set<State>();
  const app = new App<State>().use(async (ctx) => {
    states.add(ctx.state);
    assertEquals(ctx.state, {});
    ctx.state.original = ctx.params.id;
    const result = await ctx.next();
    assertEquals(ctx.state, { replaced: ctx.params.id });
    return result;
  }).use(async (ctx) => {
    if (ctx.params.id === 'a') {
      enter.resolve();
      await release.promise;
    }
    return ctx.next({ replaced: ctx.state.original });
  }).get('/:id', (ctx) => new Response(ctx.state.replaced));
  const first = app.fetch(request('/a'));
  await enter.promise;
  try {
    assertEquals(await (await app.fetch(request('/b'))).text(), 'b');
  } finally {
    release.resolve();
  }
  assertEquals(await (await first).text(), 'a');
  assertEquals(states.size, 2);
});

Deno.test('middleware short-circuits, intercepts errors and cannot dispatch twice', async () => {
  let hits = 0;
  const app = new App().use(async (ctx) => {
    if (ctx.url.pathname === '/stop') return new Response(null, { status: 204 });
    try {
      const result = await ctx.next();
      await assertRejects(() => ctx.next(), Error, 'already called');
      return result;
    } catch (error) {
      if (error instanceof NotFoundError) return new Response('custom', { status: 404 });
      throw error;
    }
  }).get('/stop', () => {
    throw new Error('unreachable');
  })
    .get('/once', () => new Response(String(++hits)))
    .get('/denied', () => {
      throw new HttpError(403);
    });
  assertEquals((await app.fetch(request('/stop'))).status, 204);
  assertEquals(await (await app.fetch(request('/once'))).text(), '1');
  assertEquals(hits, 1);
  assertEquals(await (await app.fetch(request('/no'))).text(), 'custom');
  assertEquals((await app.fetch(request('/denied'))).status, 403);
});

Deno.test('a page that the browser loads ahead never leads to another origin', async () => {
  const PAGE = 'https://example.org/orders';
  const load = (location: string, headers: HeadersInit, status = 302, page = PAGE) =>
    new App().get(
      '/orders',
      () =>
        new Response('moved', {
          status,
          headers: {
            Location: location,
            'Set-Cookie': 'session=123',
            'Set-Login': 'logged-in',
            Refresh: `0; ${location}`,
          },
        }),
    ).fetch(new Request(page, { headers }));
  const ahead = { 'Sec-Purpose': 'prefetch;prerender' };
  for (const status of [301, 302, 303, 307, 308]) {
    const reply = await load('https://accounts.test/sign-in', ahead, status);
    assertEquals([reply.status, reply.body], [503, null]);
    // The browser keeps cookies also from an answer that it gives up, so nothing of the app is in it.
    assertEquals([...reply.headers], [['cache-control', 'no-store']]);
  }
  for (const purpose of ['prefetch', 'other, prefetch', 'other;a=1 , prefetch;prerender']) {
    const reply = await load('https://accounts.test/', { 'Sec-Purpose': purpose });
    assertEquals(reply.status, 503, purpose);
  }
  for (const purpose of ['other', 'prefetch-other', 'other;prefetch', '']) {
    const reply = await load('https://accounts.test/', { 'Sec-Purpose': purpose });
    assertEquals(reply.status, 302, purpose);
  }
  for (const other of ['//accounts.test/', 'https://example.org:9443/', 'http://example.org/']) {
    assertEquals((await load(other, ahead)).status, 503);
  }
  // The click follows the redirect with everything that belongs to it. A cache keeps both apart.
  const click = await load('https://accounts.test/sign-in', {});
  assertEquals([click.status, await click.text()], [302, 'moved']);
  assertEquals(click.headers.getSetCookie(), ['session=123']);
  assertEquals(click.headers.get('Vary'), 'Sec-Purpose');
  // A prefetch that stays here goes on, also behind a proxy that ends TLS.
  for (const own of ['/sign-in', 'https://example.org/sign-in']) {
    for (const page of [PAGE, 'http://example.org/orders']) {
      const reply = await load(own, ahead, 302, page);
      assertEquals([reply.headers.get('Location'), reply.headers.get('Vary')], [own, null]);
    }
  }
  assertEquals((await load('https://accounts.test/', ahead, 201)).status, 201);
});

Deno.test('request preserves the host receiver, abort signal and safe redirect location', async () => {
  const work = Promise.resolve();
  let tracked = false;
  const req = Object.assign(request('/'), {
    runtime: { region: 'local' },
    waitUntil(promise: Promise<unknown>) {
      assertStrictEquals(this, req);
      assertStrictEquals(work, promise);
      tracked = true;
    },
  });
  const app = new App().get('/', (ctx) => {
    assertStrictEquals(ctx.req.signal, req.signal);
    assertStrictEquals(ctx.runtime, req.runtime);
    ctx.waitUntil(work);
    return ctx.redirect(' /\\/example.org/path?x=//a#f', 307);
  });
  const response = await app.fetch(req);
  assertEquals(tracked, true);
  assertEquals([response.status, response.headers.get('location')], [
    307,
    '/example.org/path?x=//a#f',
  ]);
  const cancelled = new Request(req, { signal: AbortSignal.abort(new Error('cancelled')) });
  await assertRejects(() => app.fetch(cancelled), Error, 'cancelled');
});

Deno.test('module validation rejects ambiguous exports and invalid middleware before dispatch', () => {
  const app = new App();
  const fn = () => new Response();
  assertThrows(() => app.route('/', { handlers: fn, handler: fn }), TypeError, 'Choose');
  assertThrows(() => app.route('/', { default: () => '', page: () => '' }), TypeError, 'Choose');
  assertThrows(() => app.route('/', { handlers: {} }), TypeError, 'method table');
  assertThrows(() => app.route('/', {}), TypeError, 'handler or page');
  for (
    const input of [{ layouts: [null] }, { middleware: 42 }, { handlers: { get: fn } }, {
      config: { skipAppWrapper: 1 },
    }, { default: true }]
  ) {
    assertThrows(() => app.route('/', Object.assign({ handlers: fn }, input)), TypeError);
  }
});

Deno.test('handler data without a page is JSON, direct responses bypass rendering', async () => {
  const define = createDefine<{ name: string }>();
  const handlers = define.handlers({
    GET: (ctx) => ({ data: { name: ctx.state.name }, status: 201, headers: { 'x-route': 'json' } }),
    POST: () => new Response(null, { status: 204 }),
  });
  const app = new App({ createState: () => ({ name: 'Ada' }) })
    .route('/json', { handlers })
    .route('/page', { handlers, default: define.page<typeof handlers>(({ data }) => data.name) });
  const json = await app.fetch(request('/json'));
  assertEquals([json.status, json.headers.get('x-route'), await json.json()], [201, 'json', {
    name: 'Ada',
  }]);
  assertEquals((await app.fetch(request('/page', 'POST'))).status, 204);
  assertEquals(
    await (await app.fetch(request('/page'))).text(),
    '<!DOCTYPE html><html><head></head><body>Ada</body></html>',
  );
});

Deno.test('nested mounts rebase the child guard and preserve the original request URL', async () => {
  const child = new App().use('/private', () => new Response('denied', { status: 403 }))
    .get('/:id', (ctx) => new Response(ctx.url.pathname));
  const app = new App().use('/api', new App().use('/v1', child));
  assertEquals((await app.fetch(request('/api/v1/private'))).status, 403);
  assertEquals(await (await app.fetch(request('/api/v1/privateer'))).text(), '/api/v1/privateer');
});

Deno.test('managed POST converts only local 302 and 303 replies after middleware', async () => {
  const endpoint = 'https://example.org/pay/submit';
  const managed = { 'Fresh-Partial': 'true' };
  const submit = (app: App, headers: HeadersInit = managed, method = 'POST') =>
    app.fetch(new Request(endpoint, { method, headers }));
  for (const status of [302, 303]) {
    let disposed = false;
    const app = new App().use(async (ctx) => {
      const result = await ctx.next();
      assertEquals(result.status, status);
      result.headers.append('Set-Cookie', 'flash=paid; Secure; HttpOnly');
      return result;
    }).post('/pay/submit', () =>
      new Response(
        new ReadableStream({
          cancel() {
            disposed = true;
          },
        }),
        {
          status,
          headers: {
            Location: '../receipt?order=1#paid',
            'Content-Length': '42',
            'Content-Type': 'text/html',
            'Set-Cookie': 'session=123; Secure; HttpOnly',
          },
        },
      ));
    const reply = await submit(app);
    assertEquals(reply.status, 204);
    assertEquals(reply.body, null);
    assertEquals(disposed, true);
    assertEquals(reply.headers.get('Fresh-Redirect'), 'https://example.org/receipt?order=1#paid');
    assertEquals(reply.headers.getSetCookie(), [
      'session=123; Secure; HttpOnly',
      'flash=paid; Secure; HttpOnly',
    ]);
    for (const header of ['Location', 'Content-Length', 'Content-Type']) {
      assertEquals(reply.headers.has(header), false);
    }
  }
  const ordinary = new App().all(
    '/pay/submit',
    () => Response.redirect('https://example.org/done', 303),
  );
  assertEquals((await submit(ordinary)).status, 204);
  const native: HeadersInit[] = [
    {},
    { 'Fresh-Partial': 'false' },
    { ...managed, 'Sec-Fetch-Site': 'cross-site' },
    { ...managed, 'Sec-Fetch-Mode': 'navigate' },
    { ...managed, Origin: 'https://other.test' },
  ];
  for (const headers of native) {
    assertEquals((await submit(ordinary, headers)).status, 303);
  }
  for (const method of ['GET', 'PUT', 'PATCH', 'DELETE']) {
    assertEquals((await submit(ordinary, managed, method)).status, 303);
  }
  for (const status of [301, 307, 308]) {
    const app = new App().post('/pay/submit', (ctx) => ctx.redirect('/done', status));
    assertEquals((await submit(app)).status, status);
  }
  for (
    const location of [
      '',
      'https://example.org:9443/done',
      'https://user@example.org/x',
      '//other.test',
      'http://[',
      'data:text/plain,a',
    ]
  ) {
    const app = new App().post(
      '/pay/submit',
      () => new Response(null, { status: 303, headers: { location } }),
    );
    const reply = await submit(app);
    assertEquals(reply.status, 303, location);
    assertEquals(reply.headers.has('Fresh-Redirect'), false);
  }
});
