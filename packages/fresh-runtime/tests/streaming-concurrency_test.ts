import { channel } from 'node:diagnostics_channel';
import { assert, assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { Fragment, h, type VNode } from 'preact';
import { Suspense } from 'preact/compat';
import { App, Head, Partial } from '@netscript/fresh-runtime';
import { signal } from '@netscript/fresh-runtime/signals';

async function suspend(id: string, controller = new AbortController()) {
  const gate = Promise.withResolvers<void>();
  let ready = false;
  let retries = 0;
  const Item = Object.assign(({ title }: { title: string }) => h('b', null, title), {
    __FRESH_SERIALIZABLE_FUNCTION: { specifier: 'item', export: 'Item' },
  });
  const Later = () => {
    if (!ready) throw gate.promise;
    retries++;
    return h(
      Fragment,
      null,
      h(Head, null, h('title', null, 'later ' + id)),
      h(Item, { title: id }),
      h('input', { value: signal(id) }),
    );
  };
  const app = new App({
    stream: true,
    assets: { 'fresh/internal/client': '/' + id + '-boot.js', item: '/' + id + '-item.js' },
    createState: () => ({ secret: 'private-' + id }),
  }).route('/', {
    default: () =>
      h(
        'main',
        null,
        h(Head, null, h('title', null, 'early ' + id)),
        h(Suspense, { fallback: 'pending ' + id }, h(Later, null)),
      ),
  });
  const res = await app.fetch(new Request('https://example.org/', { signal: controller.signal }));
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  const first = decoder.decode((await reader.read()).value);
  assertStringIncludes(first, '<head><title>early ' + id + '</title></head>');
  assertStringIncludes(first, 'pending ' + id);
  assert(!first.includes('later') && !first.includes('boot.js'));
  return {
    reader,
    first,
    retries: () => retries,
    resume() {
      ready = true;
      gate.resolve();
    },
    async rest() {
      let out = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        out += decoder.decode(value);
      }
      return out;
    },
  };
}

Deno.test('two real Suspense streams complete in reverse order with isolated late head, assets, state and binding IDs', async () => {
  const a = await suspend('alpha');
  const b = await suspend('beta');
  try {
    for (const [job, own, other] of [[b, 'beta', 'alpha'], [a, 'alpha', 'beta']] as const) {
      job.resume();
      const html = await job.rest();
      assertEquals(job.retries(), 1);
      for (
        const expected of [
          '<template data-fresh-head><title>later ' + own + '</title></template>',
          '<!--fresh-island:0-->',
          'props:{title:"' + own + '"}',
          'f-s="{&quot;value&quot;:0}"',
          '/' + own + '-boot.js',
          '/' + own + '-item.js',
        ]
      ) assertStringIncludes(html, expected);
      assert(!html.includes(other) && !html.includes('private-'));
      assertEquals(html.match(/boot as /g)?.length, 1);
      assert(html.endsWith('</script></body></html>'));
    }
  } finally {
    a.resume();
    b.resume();
  }
});

Deno.test('request abort and locked reader cancellation both abandon suspended work', async () => {
  for (const abort of [true, false]) {
    const controller = new AbortController();
    const job = await suspend('cancelled', controller);
    if (abort) {
      controller.abort(new Error('gone'));
      await assertRejects(job.rest, Error, 'gone');
    } else {
      const pending = job.rest();
      await job.reader.cancel('downstream');
      await pending;
    }
    job.resume();
    await Promise.resolve();
    assertEquals(job.retries(), 0);
  }
});

const assets = { 'fresh/internal/client': '/boot.js', counter: '/counter.js' };
const Counter = Object.assign(({ id }: { id: string }) => h('b', null, id), {
  __FRESH_SERIALIZABLE_FUNCTION: { specifier: 'counter', export: 'Counter' },
});

function stream<P>(tree: VNode<P>) {
  return new App({ stream: true, assets }).route('/', { default: () => tree })
    .fetch(new Request('https://example.org/'));
}

Deno.test('suspending an island keeps later sibling islands, signals and partials independent', async () => {
  const gate = Promise.withResolvers<void>();
  let ready = false;
  const Async = Object.assign(({ id }: { id: string }) => {
    if (!ready) throw gate.promise;
    return h('span', null, id);
  }, { __FRESH_SERIALIZABLE_FUNCTION: { specifier: 'counter', export: 'Async' } });
  const island = h(Async, { id: 'deferred' });
  const response = await stream(
    h(
      'main',
      null,
      h(Suspense, { fallback: 'loading' }, island),
      h(Counter, { id: 'footer' }),
      h('input', { value: signal('outside') }),
      h(Partial, { name: 'news' }, 'news'),
    ),
  );
  ready = true;
  gate.resolve();
  const html = await response.text();
  assertStringIncludes(html, 'fresh-partial:replace:news');
  assertStringIncludes(html, 'f-s="{&quot;value&quot;:0}"');
  assertEquals(html.match(/<!--fresh-island:\d+-->/g)?.length, 2);
  assertEquals(html.match(/props:\{id:"deferred"\}/g)?.length, 1);
  assertStringIncludes(html, 'props:{id:"footer"}');
  assertEquals(html.split('<!--/fresh-island-->').length, 3);
  assertEquals(island.type, Async);
});

Deno.test('retrying a partial restores the region once and keeps duplicate detection', async () => {
  const gate = Promise.withResolvers<void>();
  let ready = false;
  function Content() {
    if (!ready) throw gate.promise;
    return h(Counter, { id: 'recovered' });
  }
  const response = await stream(
    h(Suspense, { fallback: 'loading' }, h(Partial, { name: 'feed' }, h(Content, null))),
  );
  ready = true;
  gate.resolve();
  const html = await response.text();
  assertEquals(html.match(/<!--fresh-partial:replace:feed-->/g)?.length, 1);
  assertStringIncludes(html, 'props:{id:"recovered"}');
  const duplicate = await stream(
    h('div', null, h(Partial, { name: 'feed' }), h(Partial, { name: 'feed' })),
  );
  await assertRejects(() => duplicate.text(), TypeError, 'Duplicate partial');
});

Deno.test('a rejected boundary leaves healthy siblings able to boot', async () => {
  const gate = Promise.withResolvers<void>();
  const response = await stream(h(
    'main',
    null,
    h(
      Suspense,
      { fallback: 'unavailable' },
      h(() => {
        throw gate.promise;
      }, null),
    ),
    h(Counter, { id: 'sibling' }),
  ));
  const errors: unknown[] = [];
  const error = new Error('failed boundary');
  const reports = channel('netscript.fresh.render.error');
  const capture = (value: unknown) => errors.push(value);
  reports.subscribe(capture);
  let html: string;
  try {
    gate.reject(error);
    html = await response.text();
    assertEquals(errors, [error]);
  } finally {
    reports.unsubscribe(capture);
  }
  assertStringIncludes(html, 'unavailable');
  assertStringIncludes(html, 'props:{id:"sibling"}');
  assert(html.endsWith('</script></body></html>'));
});

Deno.test('a deferred script containing a closing body literal stays intact', async () => {
  const gate = Promise.withResolvers<void>();
  let ready = false;
  function Content() {
    if (!ready) throw gate.promise;
    return h('script', { dangerouslySetInnerHTML: { __html: 'const text="</body>✓";' } });
  }
  const response = await stream(h(Suspense, { fallback: 'waiting' }, h(Content, null)));
  ready = true;
  gate.resolve();
  const html = await response.text();
  assertStringIncludes(html, 'const text="</body>✓";</script>');
  assert(html.endsWith('</body></html>'));
});

Deno.test('shell and Head use the same metadata identities, including custom components', async () => {
  const Description = () => h('meta', { name: 'description', content: 'final' });
  const response = await new App({
    app: ({ children }) =>
      h(
        'html',
        null,
        h(
          'head',
          null,
          h('meta', { name: 'description', content: 'default' }),
          h('link', { rel: 'canonical', href: '/old' }),
          h('meta', { id: 'keep', content: 'stable' }),
        ),
        h('body', null, children),
      ),
  }).route('/', {
    default: () =>
      h(
        'main',
        null,
        h(
          Head,
          null,
          h('meta', { name: 'description', content: 'first' }),
          h(Description, null),
          h('link', { rel: 'canonical', href: '/next' }),
          h('meta', { 'http-equiv': 'refresh', content: '30' }),
          h('meta', { 'http-equiv': 'refresh', content: '60' }),
        ),
      ),
  })
    .fetch(new Request('https://example.org/'));
  const html = await response.text();
  assertStringIncludes(html, 'content="stable"');
  assertStringIncludes(html, 'content="final"');
  assertStringIncludes(html, 'href="/next"');
  assertStringIncludes(html, 'content="60"');
  assert(!/content="(first|default|30)"|href="\/old"/.test(html));
});

Deno.test('a deep suspension replaces the entire attempted region, including sibling bindings', async () => {
  const gate = Promise.withResolvers<void>();
  let ready = false;
  function Child() {
    if (!ready) throw gate.promise;
    return 'recovered';
  }
  function Wrapper() {
    return h('section', null, h(Child, null));
  }
  const response = await stream(
    h(
      'main',
      null,
      h(
        Suspense,
        { fallback: h(Counter, { id: 'loading' }) },
        h(
          Partial,
          { name: 'deep' },
          h(Counter, { id: 'before' }),
          h(Wrapper, null),
          h(Counter, { id: 'after' }),
        ),
      ),
      h(Counter, { id: 'outside' }),
    ),
  );
  ready = true;
  gate.resolve();
  const html = await response.text();
  assertEquals(html.match(/<!--fresh-partial:replace:deep-->/g)?.length, 1);
  assertStringIncludes(html, '<section>recovered</section>');
  for (const id of ['before', 'after', 'loading', 'outside']) {
    assertEquals(html.split('props:{id:"' + id + '"}').length, 2, id);
    assertEquals(html.split('<b>' + id + '</b>').length, 2, id);
  }
  assert(!html.includes('fresh-boundary'));
});

Deno.test('errors outside a boundary still fail the stream', async () => {
  const response = await stream(h(() => {
    throw new Error('shell failed');
  }, null));
  await assertRejects(() => response.text(), Error, 'shell failed');
});

Deno.test('a second suspension preserves the first fallback and never re-registers it', async () => {
  let attempt = 0;
  const fallback = h(Counter, { id: 'wait' });
  function Later() {
    if (++attempt < 3) throw Promise.resolve();
    return h(Counter, { id: 'done' });
  }
  const response = await stream(h(Suspense, { fallback }, h(Later, null)));
  const html = await response.text();
  assertEquals(attempt, 3);
  assertEquals(html.split('props:{id:"wait"}').length, 2);
  assertEquals(html.split('props:{id:"done"}').length, 2);
  assertStringIncludes(html, '<!--fresh-island:1--><b>done</b><!--/fresh-island-->');
});

Deno.test('two siblings suspending in the shell preserve the one visible fallback and its bindings', async () => {
  for (const outside of [false, true]) {
    const a = Promise.withResolvers<void>();
    const b = Promise.withResolvers<void>();
    const waiting = (gate: Promise<void>) =>
      h(() =>
        h(() => {
          throw gate;
        }, null), null);
    const response = await stream(
      h(
        'main',
        null,
        h(
          Suspense,
          { fallback: h(Counter, { id: 'loading' }) },
          waiting(a.promise),
          h(Counter, { id: 'abandoned' }),
          waiting(b.promise),
        ),
        outside && h(Counter, { id: 'outside' }),
      ),
    );
    a.reject(new Error('unavailable'));
    b.reject(new Error('unavailable'));
    const html = await response.text();
    assertStringIncludes(html, '<!--fresh-island:0--><b>loading</b>');
    assertStringIncludes(html, 'props:{id:"loading"}');
    assert(!html.includes('abandoned'));
    if (outside) {
      assertStringIncludes(html, '<!--fresh-island:1--><b>outside</b>');
      assertStringIncludes(html, 'props:{id:"outside"}');
    }
    assertEquals(html.match(/<!--fresh-island:/g)?.length, outside ? 2 : 1);
  }
});

Deno.test('a failed retry cannot serialize abandoned props or erase a separate boundary', async () => {
  const gate = Promise.withResolvers<void>();
  let ready = false;
  function Flaky(): never {
    if (!ready) throw gate.promise;
    throw new Error('retry failed');
  }
  const response = await stream(
    h(
      'main',
      null,
      h(
        Suspense,
        { fallback: h(Counter, { id: 'loading' }) },
        h(Counter, { id: 'leaked-before' }),
        h(() => h(Flaky, null), null),
        h(Counter, { id: 'leaked-after' }),
      ),
      h(Counter, { id: 'outside' }),
    ),
  );
  ready = true;
  gate.resolve();
  const html = await response.text();
  assertStringIncludes(html, 'props:{id:"loading"}');
  assertStringIncludes(html, 'props:{id:"outside"}');
  assertEquals(html.match(/<!--fresh-island:/g)?.length, 2);
  assert(!html.includes('leaked-'), html.slice(-400));
});

Deno.test('ctx.render({ stream: true }) and route config.stream enable Suspense streaming per route', async () => {
  const gate = Promise.withResolvers<void>();
  let ready = false;
  function Deferred() {
    if (!ready) throw gate.promise;
    return h('section', null, 'streamed-body');
  }
  const app = new App({
    assets,
    app: ({ Component }) =>
      h(
        'html',
        null,
        h('head', null, h('link', { rel: 'stylesheet', href: '/site.css' })),
        h('body', null, h(Component, null)),
      ),
  })
    .route('/render-opt-in', {
      handlers: {
        GET: (ctx) =>
          ctx.render(
            h(
              'main',
              null,
              h(Counter, { id: 'opt-in' }),
              h(Suspense, { fallback: 'wait' }, h(Deferred, null)),
            ),
            { stream: true },
          ),
      },
    })
    .route('/config-opt-in', {
      config: { stream: true },
      default: () => h('main', null, h(Suspense, { fallback: 'wait' }, h(Deferred, null))),
    });

  const res = await app.fetch(new Request('https://example.org/render-opt-in'));
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  const first = decoder.decode((await reader.read()).value);
  assertStringIncludes(first, '/site.css');
  assertStringIncludes(first, 'wait');
  assert(!first.includes('streamed-body'));
  ready = true;
  gate.resolve();
  let html = first;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    html += decoder.decode(value);
  }
  assertStringIncludes(html, 'streamed-body');
  assertStringIncludes(html, '/boot.js');

  const configHtml = await (await app.fetch(new Request('https://example.org/config-opt-in')))
    .text();
  assertStringIncludes(configHtml, '/site.css');
  assertStringIncludes(configHtml, 'streamed-body');
});
