import { App } from '@netscript/fresh-runtime';
import type { PageProps } from '@netscript/fresh-runtime/types';
import type { RuntimeFormState } from '../../../form/runtime/types.ts';
import { definePage, fallback, paginationSearchSchema, searchParamsToInput } from '../mod.ts';
import { z } from 'zod';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

function createRequestContext(overrides: Partial<{
  data: unknown;
  params: Record<string, string | undefined>;
  req: Request;
  url: URL;
}> = {}) {
  return {
    url: overrides.url ?? new URL('http://localhost/dashboard/users'),
    req: overrides.req ??
      new Request(overrides.url?.toString() ?? 'http://localhost/dashboard/users'),
    params: overrides.params ?? {},
    state: { requestId: 'req-1' },
    isPartial: false,
    data: overrides.data,
  };
}

Deno.test('paginationSearchSchema coerces values and computes offset', () => {
  const schema = paginationSearchSchema({
    defaultLimit: 12,
    defaultSort: 'createdAt',
    defaultOrder: 'desc',
  }).extend({
    role: fallback(z.enum(['admin', 'user']), 'user'),
    search: fallback(z.string(), ''),
  });

  const result = schema.safeParse({
    page: '3',
    limit: '12',
    sortBy: 'name',
    sortOrder: 'asc',
    role: 'admin',
    search: 'ricky',
  });

  assert(result.success, 'Expected pagination search parsing to succeed');
  assert(result.data.page === 3, `Unexpected page: ${result.data.page}`);
  assert(result.data.limit === 12, `Unexpected limit: ${result.data.limit}`);
  assert(result.data.offset === 24, `Unexpected offset: ${result.data.offset}`);
  assert(result.data.sortBy === 'name', `Unexpected sortBy: ${result.data.sortBy}`);
  assert(result.data.sortOrder === 'asc', `Unexpected sortOrder: ${result.data.sortOrder}`);
  assert(result.data.role === 'admin', `Unexpected role: ${result.data.role}`);
  assert(result.data.search === 'ricky', `Unexpected search: ${result.data.search}`);
});

Deno.test('searchParamsToInput preserves first and repeated query parameter values', () => {
  const input = searchParamsToInput(
    new URLSearchParams('page=2&tag=alpha&tag=beta&sortBy=duration'),
  );

  assert(input.page === '2', `Unexpected page value: ${String(input.page)}`);
  assert(Array.isArray(input.tag), 'Expected repeated params to stay as arrays');
  assert(input.tag[0] === 'alpha', `Unexpected first tag: ${String(input.tag[0])}`);
  assert(input.tag[1] === 'beta', `Unexpected second tag: ${String(input.tag[1])}`);
  assert(input.sortBy === 'duration', `Unexpected sortBy value: ${String(input.sortBy)}`);
});

Deno.test('definePage layer defer props include merged partial params and freshness settings', async () => {
  let capturedElement: unknown;

  const route = definePage<{ requestId: string }>()
    .withSearchParams(z.object({
      page: z.coerce.number().int().min(1).default(2),
    }))
    .withLayer('panel', () => <div />, {
      loader: () => ({ data: { label: 'cached' }, cachedAt: Date.now() }),
      partial: '/partials/dashboard/users/panel',
      params: () => ({ tab: 'activity' }),
      staleTime: 30_000,
      staleReloadMode: 'background',
    })
    .withLayout((slots) => {
      capturedElement = slots.panel();
      return <main />;
    })
    .build();

  await route.page(
    createRequestContext({ url: new URL('http://localhost/dashboard/users?page=2') }),
  );

  const deferElement = capturedElement as { props?: Record<string, unknown> };
  assert(!!deferElement?.props, 'Expected panel slot to render a DeferPage element');
  assert(
    deferElement.props.partial === '/partials/dashboard/users/panel',
    `Unexpected partial path: ${String(deferElement.props.partial)}`,
  );
  assert(deferElement.props.name === 'panel', 'Expected layer id to be the default partial name');
  assert(deferElement.props.staleTime === 30_000, 'Expected staleTime to flow into DeferPage');
  assert(
    deferElement.props.staleStrategy === 'server-prewarm',
    `Unexpected stale strategy: ${String(deferElement.props.staleStrategy)}`,
  );

  const partialSearchParams = new URLSearchParams(
    String(deferElement.props.partialSearchParams ?? ''),
  );
  assert(
    partialSearchParams.get('page') === '2',
    'Expected existing search params to be preserved',
  );
  assert(partialSearchParams.get('tab') === 'activity', 'Expected layer params to be appended');
});

Deno.test('definePage defer layers allow partialName to differ from the layer id', async () => {
  let capturedElement: unknown;

  const route = definePage<{ requestId: string }>()
    .withPathParams(z.object({ id: z.string().min(1) }))
    .withLayer('header', () => <div />, {
      loader: () => ({ item: { id: '1' } }),
      partial: ({ path }) => `/partials/dashboard/users/${path.id}/header`,
      partialName: 'users-header',
    })
    .withLayout((slots) => {
      capturedElement = slots.header();
      return <main />;
    })
    .build();

  await route.page(createRequestContext({ params: { id: '1' } }));

  const deferElement = capturedElement as { props?: Record<string, unknown> };
  assert(!!deferElement?.props, 'Expected header slot to render a DeferPage element');
  assert(
    deferElement.props.name === 'users-header',
    `Unexpected partial name: ${String(deferElement.props.name)}`,
  );
});

Deno.test('definePage blocking stale mode hides stale cached payloads behind the fallback', async () => {
  let capturedElement: unknown;

  const route = definePage<{ requestId: string }>()
    .withLayer('panel', () => <div />, {
      loader: () => ({ data: { label: 'stale' }, cachedAt: Date.now() - 5_000 }),
      partial: '/partials/dashboard/users/panel',
      fallback: <p>Loading…</p>,
      staleTime: 1,
      staleReloadMode: 'blocking',
    })
    .withLayout((slots) => {
      capturedElement = slots.panel();
      return <main />;
    })
    .build();

  await route.page(createRequestContext());

  const deferElement = capturedElement as { props?: Record<string, unknown> };
  assert(!!deferElement?.props, 'Expected panel slot to render a DeferPage element');
  assert(
    deferElement.props.component === undefined,
    'Expected blocking stale mode to suppress the stale cached component',
  );
  assert(
    deferElement.props.cachedAt === undefined,
    'Expected blocking stale mode to drop stale cache metadata',
  );
});

Deno.test('definePage accepts telemetry configuration without breaking execution', async () => {
  let loaderRuns = 0;

  const route = definePage<{ requestId: string }>()
    .withTelemetry({ enabled: true, spanName: 'custom.page.render' })
    .withResource('settings', () => ({ theme: 'dark' }))
    .withLayer('panel', () => <div />, () => {
      loaderRuns += 1;
      return { ok: true };
    })
    .build();

  await route.page(createRequestContext());

  assert(loaderRuns === 1, `Unexpected loader run count: ${loaderRuns}`);
});

Deno.test('definePage withStreaming generates a chunked GET response without waiting on stream layers', async () => {
  let loaderRuns = 0;

  const route = definePage<{ requestId: string }>()
    .withStreaming()
    .withLayer('panel', (props: { value: string }) => <div>{props.value}</div>, {
      delivery: 'stream',
      fallback: <p>Loading panel…</p>,
      loader: async () => {
        loaderRuns += 1;
        await new Promise((resolve) => setTimeout(resolve, 25));
        return { value: 'ready' };
      },
    })
    .withLayout((slots) => <main>{slots.panel()}</main>)
    .build();

  assert(route.handler?.GET, 'Expected GET handler for streaming pages');

  const response = await route.handler.GET(createRequestContext());

  assert(response instanceof Response, 'Expected streaming GET handler to return a Response');
  assert(
    response.headers.get('Transfer-Encoding') === 'chunked',
    'Expected streaming response headers to be applied',
  );
  assert(loaderRuns === 1, `Expected stream layer loader to run once, got ${loaderRuns}`);
  await new Promise((resolve) => setTimeout(resolve, 30));
});

Deno.test('definePage withStreaming preserves app shell, layouts, islands, and isolates failing regions', async () => {
  const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const Panel = (props: { value: string }) => <section>{props.value}</section>;
  const Counter = Object.assign(
    (props: { start: number }) => <button type='button'>{props.start}</button>,
    { __FRESH_SERIALIZABLE_FUNCTION: { specifier: 'counter', export: 'Counter' } },
  );

  const buildStreamingPage = (failing: boolean) =>
    definePage()
      .withStreaming()
      .withLayer('fast', Panel, {
        delivery: 'stream',
        fallback: <p>fast-loading</p>,
        loader: async () => {
          await wait(10);
          return { value: 'fast-ready' };
        },
      })
      .withLayer('slow', Panel, {
        delivery: 'stream',
        fallback: <p>slow-loading</p>,
        loader: async () => {
          await wait(25);
          if (failing) throw new Error('slow layer failed');
          return { value: 'slow-ready' };
        },
      })
      .withLayer('last', Panel, {
        delivery: 'stream',
        fallback: <p>last-loading</p>,
        loader: async () => {
          await wait(45);
          return { value: 'last-ready' };
        },
      })
      .withLayout((slots) => (
        <main>
          <Counter start={1} />
          {slots.fast()}
          {slots.slow()}
          {slots.last()}
        </main>
      ))
      .build();

  const app = new App({
    assets: { 'fresh/internal/client': '/boot.js', counter: '/counter.js' },
    app: ({ Component }: PageProps<unknown, Record<string, unknown>>) => (
      <html lang='en'>
        <head>
          <link rel='stylesheet' href='/app.css' />
        </head>
        <body>
          <Component />
        </body>
      </html>
    ),
  });
  const layouts = [
    ({ Component }: PageProps<unknown, Record<string, unknown>>) => (
      <div id='site-layout'>
        <Component />
      </div>
    ),
  ];

  const healthy = buildStreamingPage(false);
  const failing = buildStreamingPage(true);
  app.route('/ok', { default: healthy.default, handlers: healthy.handler, layouts } as never);
  app.route('/fail', { default: failing.default, handlers: failing.handler, layouts } as never);

  // Healthy route flushes shell immediately and streams all three regions with shell/layout/islands.
  const okRes = await app.fetch(new Request('http://localhost/ok'));
  assert(okRes.status === 200, `Expected 200, got ${okRes.status}`);
  const okReader = okRes.body!.getReader();
  const decoder = new TextDecoder();
  const firstChunk = decoder.decode((await okReader.read()).value);
  assert(firstChunk.includes('<html lang="en">'), 'Expected document shell in first chunk');
  assert(firstChunk.includes('/app.css'), 'Expected stylesheet in first chunk');
  assert(firstChunk.includes('site-layout'), 'Expected route layout in first chunk');
  assert(firstChunk.includes('fast-loading'), 'Expected fallback in first chunk');
  assert(!firstChunk.includes('last-ready'), 'Expected slow regions to stream after initial shell');
  let okHtml = firstChunk;
  for (;;) {
    const { done, value } = await okReader.read();
    if (done) break;
    okHtml += decoder.decode(value);
  }
  assert(okHtml.includes('/boot.js'), 'Expected island boot script in streamed document');
  assert(okHtml.includes('fast-ready'), 'Expected fast region');
  assert(okHtml.includes('slow-ready'), 'Expected slow region');
  assert(okHtml.includes('last-ready'), 'Expected last region');

  // Failing region stays isolated; sibling regions and island boot still complete cleanly.
  const failRes = await app.fetch(new Request('http://localhost/fail'));
  assert(failRes.status === 200, `Expected 200 on partial region failure, got ${failRes.status}`);
  const failHtml = await failRes.text();
  assert(failHtml.includes('<html lang="en">'), 'Expected document shell on region failure');
  assert(failHtml.includes('/app.css'), 'Expected stylesheet on region failure');
  assert(failHtml.includes('site-layout'), 'Expected layout on region failure');
  assert(failHtml.includes('/boot.js'), 'Expected island boot script on region failure');
  assert(failHtml.includes('fast-ready'), 'Expected fast region to survive failure');
  assert(!failHtml.includes('slow-ready'), 'Expected failed slow region to remain absent');
  assert(failHtml.includes('last-ready'), 'Expected later region to stream after sibling failure');
});

Deno.test('definePage withStreaming survives a fast-failing loader on the first request in a fresh process', async () => {
  const definePageUrl = new URL('../mod.ts', import.meta.url).href;
  const packageRoot = new URL('../../../../..', import.meta.url);
  const script = `
    import { h } from 'preact';
    import { App } from '@netscript/fresh-runtime';
    import { definePage } from ${JSON.stringify(definePageUrl)};

    const route = definePage()
      .withStreaming()
      .withLayer('boomSync', () => h('p', null, 'boom-sync'), {
        delivery: 'stream',
        fallback: h('p', null, 'boom-sync-fallback'),
        loader: () => {
          throw new Error('sync loader failure');
        },
      })
      .withLayer('boomAsync', () => h('p', null, 'boom-async'), {
        delivery: 'stream',
        fallback: h('p', null, 'boom-async-fallback'),
        loader: () => Promise.reject(new Error('immediate async loader failure')),
      })
      .withLayer('ok', (props: { label: string }) => h('p', null, props.label), {
        delivery: 'stream',
        fallback: h('p', null, 'ok-fallback'),
        loader: async () => {
          await new Promise((r) => setTimeout(r, 10));
          return { label: 'ok-ready' };
        },
      })
      .withLayout((slots) => h('main', null, slots.boomSync(), slots.boomAsync(), slots.ok()))
      .build();

    const app = new App({
      app: ({ Component }: { Component: () => unknown }) =>
        h('html', null, h('body', null, h(Component, null))),
    });
    app.use(async (ctx) => {
      await new Promise((r) => setTimeout(r, 5));
      return await ctx.next();
    });
    app.route('/race', { default: route.default, handlers: route.handler } as never);

    const res = await app.fetch(new Request('http://localhost/race'));
    const html = await res.text();
    if (res.status !== 200) throw new Error('expected 200, got ' + res.status);
    if (!html.includes('<html><body>')) throw new Error('missing shell');
    if (!html.includes('ok-ready')) throw new Error('missing healthy sibling');
    if (html.includes('boom-sync</p>') || html.includes('boom-async</p>')) {
      throw new Error('failed regions should not render resolved content');
    }
  `;

  const output = await new Deno.Command(Deno.execPath(), {
    args: ['eval', script],
    cwd: packageRoot,
    stdout: 'piped',
    stderr: 'piped',
  }).output();

  const stderr = new TextDecoder().decode(output.stderr);
  assert(
    output.success,
    `Expected fresh process to exit cleanly without unhandled rejection (code ${output.code}): ${stderr}`,
  );
});

Deno.test('definePage withStreaming re-renders cleanly on invalid withForm POST and withHandler POST', async () => {
  const schema = z.object({
    name: z.string().min(2, 'Name too short'),
  });

  function OrderForm(props: RuntimeFormState<z.input<typeof schema>>) {
    return (
      <form>
        <span data-error='name'>{props.fieldErrors.name?.[0] ?? ''}</span>
      </form>
    );
  }

  const formRoute = definePage()
    .withStreaming()
    .withLayer('staticPanel', () => <aside>static-stream-content</aside>, {
      delivery: 'stream',
      fallback: <p>static-stream-fallback</p>,
    })
    .withLayer('loadedPanel', (props: { label: string }) => <section>{props.label}</section>, {
      delivery: 'stream',
      fallback: <p>loaded-stream-fallback</p>,
      loader: async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        return { label: 'loaded-stream-content' };
      },
    })
    .withForm('form', OrderForm, {
      schema,
      csrf: false,
      mutate: () => ({ id: 1 }),
    })
    .withLayout((slots) => (
      <main>
        {slots.staticPanel()}
        {slots.loadedPanel()}
        {slots.form()}
      </main>
    ))
    .build();

  const handlerRoute = definePage()
    .withStreaming()
    .withLayer('staticPanel', () => <aside>handler-static-content</aside>, {
      delivery: 'stream',
      fallback: <p>handler-static-fallback</p>,
    })
    .withLayer('loadedPanel', (props: { label: string }) => <section>{props.label}</section>, {
      delivery: 'stream',
      fallback: <p>handler-loaded-fallback</p>,
      loader: async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        return { label: 'handler-loaded-content' };
      },
    })
    .withHandler('POST', () => ({ data: { submitted: true } }))
    .withLayout((slots) => (
      <main>
        {slots.staticPanel()}
        {slots.loadedPanel()}
      </main>
    ))
    .build();

  const app = new App({
    app: ({ Component }: PageProps<unknown, Record<string, unknown>>) => (
      <html>
        <body>
          <Component />
        </body>
      </html>
    ),
  });
  app.route('/form', { default: formRoute.default, handlers: formRoute.handler } as never);
  app.route('/post', { default: handlerRoute.default, handlers: handlerRoute.handler } as never);

  const formData = new FormData();
  formData.set('name', 'A');
  const formRes = await app.fetch(
    new Request('http://localhost/form', { method: 'POST', body: formData }),
  );
  assert(formRes.status === 200, `Expected 200 on invalid form POST, got ${formRes.status}`);
  const formHtml = await formRes.text();
  assert(formHtml.includes('Name too short'), 'Expected form validation error in POST re-render');
  assert(
    formHtml.includes('static-stream-content'),
    'Expected loaderless stream layer to render on POST re-render',
  );
  assert(
    !formHtml.includes('static-stream-fallback'),
    'Expected loaderless stream layer not to stay on fallback on POST re-render',
  );
  assert(
    formHtml.includes('loaded-stream-content'),
    'Expected loaded stream layer to render on POST re-render',
  );

  const postRes = await app.fetch(new Request('http://localhost/post', { method: 'POST' }));
  assert(postRes.status === 200, `Expected 200 on withHandler POST, got ${postRes.status}`);
  const postHtml = await postRes.text();
  assert(
    postHtml.includes('handler-static-content'),
    'Expected loaderless stream layer to render after withHandler POST',
  );
  assert(
    postHtml.includes('handler-loaded-content'),
    'Expected loaded stream layer to render after withHandler POST',
  );
});

Deno.test('definePage withStreaming renders loaderless stream layers on partial navigation', async () => {
  const route = definePage()
    .withStreaming()
    .withLayer('staticStream', () => <div id='static-stream'>rendered-without-loader</div>, {
      delivery: 'stream',
      fallback: <p>static-stream-loading</p>,
    })
    .withLayer('loadedStream', (props: { count: number }) => <p>count:{props.count}</p>, {
      delivery: 'stream',
      fallback: <p>loaded-stream-loading</p>,
      loader: async () => {
        await Promise.resolve();
        return { count: 7 };
      },
    })
    .withLayout((slots) => (
      <main>
        {slots.staticStream()}
        {slots.loadedStream()}
      </main>
    ))
    .build();

  const app = new App({
    app: ({ Component }: PageProps<unknown, Record<string, unknown>>) => (
      <html>
        <body>
          <Component />
        </body>
      </html>
    ),
  });
  app.route('/partial-stream', { default: route.default, handlers: route.handler } as never);

  const res = await app.fetch(
    new Request('http://localhost/partial-stream', {
      headers: { 'Fresh-Partial': 'true' },
    }),
  );
  assert(res.status === 200, `Expected 200 on partial navigation, got ${res.status}`);
  const html = await res.text();
  assert(
    html.includes('rendered-without-loader'),
    `Expected loaderless stream layer component on partial navigation, got: ${html}`,
  );
  assert(
    !html.includes('static-stream-loading'),
    'Expected loaderless stream layer not to remain on fallback during partial navigation',
  );
  assert(html.includes('count:7'), 'Expected loaded stream layer on partial navigation');
});

Deno.test('definePage withStreaming renders fallback for blocking-stale stream layers on partial and POST re-renders', async () => {
  const route = definePage()
    .withStreaming()
    .withLayer('staleStream', (props: { title: string }) => <p>{props.title.toUpperCase()}</p>, {
      delivery: 'stream',
      fallback: <p>stale-stream-fallback</p>,
      staleTime: 1_000,
      staleReloadMode: 'blocking',
      loader: () =>
        Promise.resolve({
          data: { title: 'expired' },
          cachedAt: Date.now() - 60_000,
        }),
    })
    .withHandler('POST', () => ({ data: { submitted: true } }))
    .withLayout((slots) => <main>{slots.staleStream()}</main>)
    .build();

  const app = new App({
    app: ({ Component }: PageProps<unknown, Record<string, unknown>>) => (
      <html>
        <body>
          <Component />
        </body>
      </html>
    ),
  });
  app.route('/stale-stream', { default: route.default, handlers: route.handler } as never);

  const partialRes = await app.fetch(
    new Request('http://localhost/stale-stream', {
      headers: { 'Fresh-Partial': 'true' },
    }),
  );
  assert(partialRes.status === 200, `Expected 200 on partial navigation, got ${partialRes.status}`);
  const partialHtml = await partialRes.text();
  assert(
    partialHtml.includes('stale-stream-fallback'),
    `Expected fallback for blocking-stale stream layer on partial navigation, got: ${partialHtml}`,
  );

  const postRes = await app.fetch(new Request('http://localhost/stale-stream', { method: 'POST' }));
  assert(postRes.status === 200, `Expected 200 on POST re-render, got ${postRes.status}`);
  const postHtml = await postRes.text();
  assert(
    postHtml.includes('stale-stream-fallback'),
    `Expected fallback for blocking-stale stream layer on POST re-render, got: ${postHtml}`,
  );
});
