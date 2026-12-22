import {
  assert,
  assertEquals,
  assertMatch,
  assertRejects,
  assertStringIncludes,
  assertThrows,
} from '@std/assert';
import { Fragment, h } from 'preact';
import { useState } from 'preact/hooks';
import { renderToString } from 'preact/compat/server';
import { App, Head, IS_BROWSER, navigating, Partial } from '../mod.ts';
import { ServerRenderContext, withRenderContext } from '../src/server/render-hooks.ts';
import { bootScript } from '../src/server/serialization.ts';
import { uneval } from '../src/vendor/devalue/uneval.js';

const assets = { counter: '/counter.js', 'fresh/internal/client': '/runtime.js' };
const partial = { 'Fresh-Partial': 'true' };

function req(path = '/', headers: HeadersInit = {}): Request {
  return new Request('https://example.org' + path, { headers });
}

function mark<T>(fn: T, name: string) {
  return Object.assign(fn as T & object, {
    __FRESH_SERIALIZABLE_FUNCTION: { specifier: 'counter', export: name },
  });
}

const Counter = mark(({ label }: { label: string }) => h('b', null, label), 'Counter');

Deno.test('a file update reuses the entry without mutating earlier routes or assets', async () => {
  type State = { trace: string };
  const child = new App<State>().use((ctx) => {
    ctx.state.trace += '/child';
    return ctx.next();
  }).get('/', (ctx) => new Response(ctx.state.trace));
  const entry = new App<State>({ assets, createState: () => ({ trace: 'init' }) })
    .fsRoutes('/files')
    .use((ctx) => {
      ctx.state.trace += '/root';
      return ctx.next();
    })
    .get('/', (ctx) => ctx.render(h(Counter, { label: ctx.state.trace })))
    .use('/api', child);

  const generations = ['first', 'second'].map((label) => {
    const { app, prefix } = entry.bindAssets({ counter: '/' + label + '.js' });
    assert(prefix === '/files');
    const files = new App<State>().get('/', () => new Response(label));
    app.use(prefix, files);
    assertThrows(() => app.use(prefix, files), TypeError, 'Duplicate route');
    return { app, label };
  });
  for (const { app, label } of generations) {
    assertEquals(await (await app.fetch(req('/files'))).text(), label);
    assertEquals(await (await app.fetch(req('/api'))).text(), 'init/root/child');
    const html = await (await app.fetch(req())).text();
    assertStringIncludes(html, '/' + label + '.js');
    assertStringIncludes(html, '<b>init/root</b>');
  }
  assertEquals((await entry.fetch(req('/files'))).status, 404);
  assertStringIncludes(await (await entry.fetch(req())).text(), '/counter.js');
});

for (const stream of [false, true]) {
  Deno.test(`renders page, layout and document once with a buffered head (stream=${stream})`, async () => {
    const steps: string[] = [];
    const app = new App({
      stream,
      app: ({ children }) =>
        h('html', null, h('head', null, h('title', null, 'default')), h('body', null, children)),
    }).route('/:id', {
      middleware: (ctx) => {
        steps.push('middleware');
        return ctx.next();
      },
      handler: {
        GET: (ctx) => {
          steps.push('handler');
          return {
            data: ctx.params.id,
            status: 201,
            headers: { Vary: 'Accept', 'x-id': ctx.params.id },
          };
        },
      },
      layouts: [
        ({ Component }) =>
          h('main', null, h(Head, null, h('title', null, 'layout')), h(Component, null)),
        ({ children }) => h('article', null, children),
      ],
      page: async ({ data }) => {
        await Promise.resolve();
        steps.push('page');
        return h(
          Fragment,
          null,
          h(Head, null, h('title', null, data), h('meta', { name: 'x', content: 'old' })),
          h(Head, null, h('meta', { name: 'x', content: 'new' })),
          h(() => {
            steps.push('render');
            assertEquals([IS_BROWSER, navigating().value, navigating.use().value], [
              false,
              false,
              false,
            ]);
            return h('p', { 'f-client-nav': false }, data);
          }, null),
        );
      },
    });
    const response = await app.fetch(req('/Ada'));
    assertEquals(response.status, 201);
    assertEquals(response.headers.get('x-id'), 'Ada');
    assertEquals(response.headers.get('content-type'), 'text/html; charset=utf-8');
    assertEquals(
      response.headers.get('vary'),
      'Accept, Fresh-Partial, Sec-Fetch-Dest, Sec-Fetch-Site, Sec-Fetch-Mode',
    );
    const html = await response.text();
    assertMatch(
      html,
      /^<!DOCTYPE html><html><head><title>Ada<\/title><meta name="x" content="new"\s*\/?><\/head>/,
    );
    assertStringIncludes(
      html,
      '<body><main><article><p f-client-nav="false">Ada</p></article></main></body>',
    );
    assertEquals(steps, ['middleware', 'handler', 'page', 'render']);
  });
}

Deno.test('skip flags independently remove the user app or inherited layouts', async () => {
  const app = new App({ app: ({ Component }) => h('footer', null, h(Component, null)) });
  for (const skipAppWrapper of [false, true]) {
    for (const skipInheritedLayouts of [false, true]) {
      const path = `/${skipAppWrapper}-${skipInheritedLayouts}`;
      app.route(path, {
        config: { skipAppWrapper, skipInheritedLayouts },
        layouts: [({ Component }) => h('section', null, h(Component, null))],
        default: () => 'page',
      });
      const html = await (await app.fetch(req(path))).text();
      assertEquals(html.includes('<footer>'), !skipAppWrapper);
      assertEquals(html.includes('<section>'), !skipInheritedLayouts);
      assertStringIncludes(html, 'page');
    }
  }
});

Deno.test('partial metadata must be consistent with same-origin fetch, and query flags alone are ignored', async () => {
  const app = new App().get('/', ({ isPartial }) => new Response(String(isPartial)));
  for (
    const [headers, expected] of [
      [{}, false],
      [partial, true],
      [{ 'Fresh-Partial': 'false' }, false],
      [{
        'Fresh-Partial': 'false',
        'Sec-Fetch-Mode': 'cors',
        'Sec-Fetch-Site': 'same-origin',
        'Sec-Fetch-Dest': 'empty',
      }, false],
      [{
        ...partial,
        'Sec-Fetch-Dest': 'empty',
        'Sec-Fetch-Mode': 'cors',
        'Sec-Fetch-Site': 'same-origin',
      }, true],
      [{ ...partial, 'Sec-Fetch-Site': 'cross-site' }, false],
      [{ ...partial, 'Sec-Fetch-Dest': 'document' }, false],
      [{ ...partial, 'Sec-Fetch-Mode': 'navigate' }, false],
    ] as const
  ) {
    assertEquals(
      await (await app.fetch(req('/?fresh-partial=true', headers))).text(),
      String(expected),
    );
  }
});

Deno.test('partial response emits only outer regions, head delta and region-local bindings', async () => {
  const app = new App({ assets, stream: true }).route('/', {
    default: () =>
      h(
        'div',
        null,
        h(Head, null, h('title', null, 'next')),
        h(Counter, { label: 'outside' }),
        h(
          Partial,
          { name: 'panel' },
          h(Partial, { name: 'list', mode: 'append' }, h(Counter, { label: 'inside' })),
        ),
        h(Partial, { name: 'status', mode: 'prepend' }, 'ready'),
      ),
  });
  const full = await (await app.fetch(req())).text();
  assertStringIncludes(full, '<!--fresh-island:1--><b>inside</b>');
  assertStringIncludes(full, 'boot as');
  const html = await (await app.fetch(req('/', partial))).text();
  assert(html.startsWith('<!--fresh-head--><title>next</title><!--/fresh-head-->'));
  assertStringIncludes(
    html,
    '<!--fresh-partial:replace:panel--><!--fresh-partial:append:list--><!--fresh-island:0-->',
  );
  assertStringIncludes(html, '<!--fresh-partial:prepend:status-->ready<!--/fresh-partial-->');
  assertStringIncludes(html, '<script type="module" data-fresh-partial>');
  assertStringIncludes(html, 'props:{label:"inside"}');
  assertEquals(html.match(/<b>inside<\/b>/g)?.length, 1);
  assert(!/outside|boot as|<html|fresh-island:1/.test(html));
});

Deno.test('missing partial regions fall back to a full document with bindings without rerendering', async () => {
  let count = 0;
  const app = new App({ assets }).route('/', {
    default: () => {
      count++;
      return h(Counter, { label: 'fallback' });
    },
  });
  const html = await (await app.fetch(req('/', partial))).text();
  assertEquals(count, 1);
  assertStringIncludes(html, '<html>');
  assertStringIncludes(html, '<!--fresh-island:0--><b>fallback</b>');
  assertStringIncludes(html, 'boot as');
});

Deno.test('partial marker names reject corruption, duplicates and regions owned by an island', async () => {
  const BadIsland = mark(() => h(Partial, { name: 'hidden' }), 'BadIsland');
  for (
    const [tree, message] of [
      [h(Partial, { name: '' }), 'Invalid partial name'],
      [h(Partial, { name: 'x--><b>' }), 'Invalid partial name'],
      [
        h('div', null, h(Partial, { name: 'dup' }), h(Partial, { name: 'dup' })),
        'Duplicate partial',
      ],
      [h(BadIsland, null), 'inside an island'],
    ] as const
  ) {
    const app = new App({ assets }).route('/', { default: () => tree });
    await assertRejects(() => app.fetch(req()), TypeError, message);
  }
});

Deno.test('a suspended render retains its own hook storage, even when another render finishes first', async () => {
  const entered = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const a = new ServerRenderContext(false);
  const b = new ServerRenderContext(false);
  const first = withRenderContext(a, async () => {
    entered.resolve();
    await resume.promise;
    return renderToString(h(Counter, { label: 'a' }));
  });
  await entered.promise;
  try {
    withRenderContext(b, () => renderToString(h(Counter, { label: 'b' })));
  } finally {
    resume.resolve();
  }
  assertStringIncludes(await first, '<!--fresh-island:0-->');
  assertEquals(a.page.islands.map((i) => i.props), [{ label: 'a' }]);
  assertEquals(b.page.islands.map((i) => i.props), [{ label: 'b' }]);
  assertEquals(renderToString(h(Counter, { label: 'plain' })), '<b>plain</b>');
});

Deno.test('concurrent pages isolate titles, island props, asset mappings and private state', async () => {
  const entered = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const render = (id: string) =>
    new App({
      stream: true,
      assets: { ...assets, counter: '/' + id + '.js' },
      createState: () => ({ private: 'private-' + id }),
    }).route('/', {
      handlers: () => ({ data: 'not-for-islands' }),
      default: async () => {
        if (id === 'alpha') {
          entered.resolve();
          await resume.promise;
        }
        return h('main', null, h(Head, null, h('title', null, id)), h(Counter, { label: id }));
      },
    }).fetch(req()).then((response) => response.text());
  const alpha = render('alpha');
  await entered.promise;
  let beta: string;
  try {
    beta = await render('beta');
  } finally {
    resume.resolve();
  }
  for (const [html, own, other] of [[await alpha, 'alpha', 'beta'], [beta, 'beta', 'alpha']]) {
    assertStringIncludes(html, `<title>${own}</title>`);
    assertStringIncludes(html, `props:{label:"${own}"}`);
    assertStringIncludes(html, `from "/${own}.js"`);
    assert(
      !html.includes(other) && !html.includes('private-') && !html.includes('not-for-islands'),
    );
  }
});

Deno.test('signal props, text and an event factory share identity and escape inline script content', async () => {
  const value = { brand: Symbol.for('preact-signals'), peek: () => '</script><b>' };
  const click = Object.assign(() => {}, {
    __FRESH_FROM_FACTORY: { factory: mark(() => {}, 'makeClick'), args: [value] },
  });
  const app = new App({ assets }).route('/', {
    default: () => h('button', { title: value, onClick: click }, value),
  });
  const html = await (await app.fetch(req())).text();
  assertStringIncludes(html, 'f-eh="0"');
  assertStringIncludes(html, 'f-s="{&quot;title&quot;:0}"');
  assertStringIncludes(html, '<!--fresh-signal:1-->');
  assertEquals(html.match(/<\/script>/g)?.length, 1);
  assertStringIncludes(html, '\\u003C/script>');
  assertMatch(html, /handler:\(_\d+\)\(a\).*signals:\[a,a\]/);
  assertEquals(html.match(/signal as /g)?.length, 1);
});

Deno.test('serialization rejects unmarked callbacks, missing entries, computed signals and invalid exports', async () => {
  const app = new App().route('/', { default: () => h('button', { onClick: () => {} }, 'oops') });
  await assertRejects(() => app.fetch(req()), TypeError, 'Unmarked');
  const data = { islands: [{ Component: Counter, props: {} }], signals: [], events: [] };
  assertThrows(() => bootScript(data), TypeError, 'Missing client entry');
  assertThrows(
    () =>
      bootScript(
        { ...data, islands: [{ Component: mark(() => {}, 'x} from "bad"'), props: {} }] },
        assets,
      ),
    TypeError,
    'Invalid client export',
  );
  const signal = { brand: Symbol.for('preact-signals'), peek: () => 1, x: () => 1 };
  assertThrows(() => bootScript({ ...data, signals: [signal] }, assets), TypeError, 'Computed');
  assertThrows(() => uneval({ call: () => {} }), Error, 'Cannot stringify a function');
  assertThrows(() => uneval(JSON.parse('{"__proto__":{}}')), Error, '__proto__');
});

Deno.test('vendored serializer preserves cycles, dates, negative zero and bigint', () => {
  const shared = { number: 3n, date: new Date(12), negative: -0 };
  const array: unknown[] = [shared, shared];
  array.push(array);
  const source = uneval(array);
  assertStringIncludes(source, 'new Date(12)');
  assertStringIncludes(source, '3n');
  assertStringIncludes(source, '-0');
  assertMatch(source, /([a-z])\[2\]=\1/);
});

Deno.test('direct pages and layouts run as Preact components, async callbacks still resolve', async () => {
  const app = new App().route('/hooks', {
    layouts: [({ Component }) => h('main', null, useState('layout')[0], h(Component, null))],
    default: () => h('b', null, useState('page')[0], String(navigating.use().value)),
  }).route('/callback', { page: () => Promise.resolve('async page') });
  assertStringIncludes(
    await (await app.fetch(req('/hooks'))).text(),
    '<main>layout<b>pagefalse</b></main>',
  );
  assertStringIncludes(await (await app.fetch(req('/callback'))).text(), 'async page');
});

Deno.test('response metadata preserves custom content type and varies each field once', async () => {
  const app = new App().route('/', {
    handlers: () => ({
      data: null,
      headers: { Vary: 'Accept, fresh-partial', 'Content-Type': 'application/xhtml+xml' },
    }),
    default: () => h('p', null, 'hi'),
  });
  const response = await app.fetch(req());
  assertEquals(response.headers.get('Content-Type'), 'application/xhtml+xml');
  assertEquals(
    response.headers.get('Vary'),
    'Accept, fresh-partial, Sec-Fetch-Dest, Sec-Fetch-Site, Sec-Fetch-Mode',
  );
});

Deno.test('a shared factory closes over the same revived signal across repeated events', async () => {
  const value = { brand: Symbol.for('preact-signals'), peek: () => 42 };
  const handler = Object.assign(() => {}, {
    __FRESH_FROM_FACTORY: { factory: mark(() => {}, 'makeClick'), args: [value] },
  });
  const data = {
    islands: [],
    signals: [value],
    events: [[{ event: 'onClick', handler }], [{ event: 'onClick', handler }]],
  };
  const module = (source: string) => 'data:text/javascript,' + encodeURIComponent(source);
  const script = bootScript(data, {
    'fresh/internal/client': module('export const signal = value => ({ value })'),
    counter: module('export const makeClick = signal => () => signal'),
  }, true);
  // Execute the generated module against local, deterministic client fixtures.
  const body = script.slice(script.indexOf('>') + 1, -'</script>'.length);
  const { result } = await import(module(body + 'export const result = data;'));
  const click = result.events[0][0].handler;
  assert(click === result.events[1][0].handler);
  assert(click() === result.signals[0]);
  assertEquals(click().value, 42);
});

Deno.test('programmatic responses wrap fragments once and preserve explicit documents', async () => {
  for (const stream of [false, true]) {
    const app = new App({ stream });
    app.get('/fragment', (ctx) => ctx.render(h('div', null, 'Hello')));
    app.get(
      '/document',
      (ctx) =>
        ctx.render(
          h(() => h('html', { lang: 'fr' }, h('head', null), h('body', null, 'Bonjour')), null),
        ),
    );
    app.get(
      '/document-head',
      (ctx) =>
        ctx.render(
          h(
            () =>
              h(
                'html',
                { lang: 'fr' },
                h('head', null),
                h('body', null, h(Head, null, h('title', null, 'Salut')), 'Bonjour'),
              ),
            null,
          ),
        ),
    );
    assertEquals(
      await (await app.fetch(req('/fragment'))).text(),
      '<!DOCTYPE html><html><head></head><body><div>Hello</div></body></html>',
    );
    assertEquals(
      await (await app.fetch(req('/document'))).text(),
      '<!DOCTYPE html><html lang="fr"><head></head><body>Bonjour</body></html>',
    );
    assertEquals(
      await (await app.fetch(req('/document-head'))).text(),
      '<!DOCTYPE html><html lang="fr"><head><title>Salut</title></head><body>Bonjour</body></html>',
    );
  }
});

Deno.test('programmatic documents and file handlers share SSR, headers and partial metadata', async () => {
  const app = new App();
  app.get(
    '/direct',
    (ctx) =>
      ctx.render(
        h(
          'html',
          null,
          h('head', null, h('title', null, 'Direct')),
          h('body', null, h(Partial, { name: 'panel' }, 'Content')),
        ),
      ),
  );
  app.route('/file', {
    handler: {
      GET: (ctx) =>
        ctx.render(h('p', null, 'Ready'), {
          status: 201,
          headers: { vary: 'Accept', 'x-ready': 'yes' },
        }),
    },
    layouts: [({ children }) => h('section', null, children)],
    page: () => {
      throw new Error('must not render the page twice');
    },
  });
  const html = await (await app.fetch(req('/direct'))).text();
  assertEquals(html.match(/<html>/g)?.length, 1);
  const fragment = await (await app.fetch(req('/direct', partial))).text();
  assertStringIncludes(fragment, '<!--fresh-head--><title>Direct</title>');
  assertStringIncludes(fragment, '<!--fresh-partial:replace:panel-->Content');
  const file = await app.fetch(req('/file'));
  assertEquals(file.status, 201);
  assertEquals(file.headers.get('x-ready'), 'yes');
  assertStringIncludes(file.headers.get('vary') ?? '', 'Accept, Fresh-Partial');
  assertStringIncludes(await file.text(), '<section><p>Ready</p></section>');
});
