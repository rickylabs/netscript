import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { h, options } from 'preact';
import { App, Head, Partial } from '@netscript/fresh-runtime';
import { browserFixture } from '../scripts/browser-fixture.ts';

for (const shell of ['children', 'Component']) {
  Deno.test(
    'one Preact renderer pass with a nonempty ' + shell + ' shell and a synchronous head',
    async () => {
      // Preact's root hook runs once per renderToString, including metadata-only calls.
      const hooks: typeof options & { __?: (...args: unknown[]) => void } = options;
      const previous = hooks.__;
      let renderToStringCalls = 0;
      let pages = 0;
      hooks.__ = (...args) => {
        renderToStringCalls++;
        previous?.(...args);
      };
      try {
        const app = new App({
          app: ({ Component, children }) =>
            h(
              'html',
              null,
              h('head', null, h('title', null, 'shell')),
              h('body', null, shell === 'children' ? children : h(Component, null)),
            ),
        }).route('/', {
          default: () => {
            pages++;
            return h(
              'main',
              null,
              h(
                Head,
                null,
                h('title', null, 'A & B'),
                h('meta', { name: 'description', content: 'before' }),
              ),
              h(Head, null, h('meta', { name: 'description', content: 'after' })),
              'nonempty',
            );
          },
        });
        const html = await (await app.fetch(new Request('https://example.org/'))).text();
        assertEquals(renderToStringCalls, 1);
        assertEquals(pages, 1);
        assertStringIncludes(
          html,
          '<head><title>A &amp; B</title><meta name="description" content="after"/></head>',
        );
        assertStringIncludes(html, '<body><main>nonempty</main></body>');
      } finally {
        hooks.__ = previous;
      }
    },
  );
}

Deno.test('query fallback requires positive same-origin fetch metadata and varies with the header', async () => {
  const app = new App({ stream: true }).route('/', {
    default: () => h(Partial, { name: 'detail' }, 'ok'),
  });
  for (const site of ['same-origin', 'cross-site']) {
    const response = await app.fetch(
      new Request('https://example.org/?fresh-partial=true', {
        headers: {
          'Sec-Fetch-Site': site,
          'Sec-Fetch-Mode': 'cors',
          'Sec-Fetch-Dest': 'empty',
        },
      }),
    );
    assertStringIncludes(response.headers.get('vary')!, 'Fresh-Partial');
    assertEquals((await response.text()).startsWith('<!--fresh-head-->'), site === 'same-origin');
  }
});

Deno.test('withMeta renderer reaches the first head and late Suspense metadata reconciles once in Chromium', async () => {
  // Until S4, run the builder under its own Fresh 2 peer, then pass its resolved
  // descriptor to the same production renderHead module compiled against the new runtime.
  const builder = await new Deno.Command(Deno.execPath(), {
    cwd: new URL('../', import.meta.url),
    args: [
      'eval',
      '--frozen',
      `
      import {definePage} from '../fresh/src/application/builders/define-page/mod.ts';
      const route=definePage().withLayout(()=>'body').withMeta(ctx=>{
        const meta={title:ctx.url.pathname, description:'initial'};
        console.log(JSON.stringify(meta));
        return meta;
      }).build();
      const req=new Request('https://example.org/initial');
      await route.page({url:new URL(req.url),req,state:{},params:{},isPartial:false});
    `,
    ],
  }).output();
  assert(builder.success, new TextDecoder().decode(builder.stderr));
  const meta = JSON.parse(new TextDecoder().decode(builder.stdout));
  assertEquals(meta, { title: '/initial', description: 'initial' });
  await browserFixture(
    {
      'deno.json': JSON.stringify({
        // This isolated consumer imports the actual define-page implementation.
        // Its linked package manifests use the checkout's dependency catalog.
        catalog: JSON.parse(await Deno.readTextFile(new URL('../../../deno.json', import.meta.url)))
          .catalog,
        imports: {
          '@meta': new URL(
            '../../fresh/src/application/builders/define-page/runtime/render.tsx',
            import.meta.url,
          ).href,
        },
      }),
      'preload.ts': 'import "@meta"; import "@netscript/fresh-runtime";',
      'routes/(_islands)/Count.tsx': `
      import { useState } from 'preact/hooks';
      export default function Count({id}) {
        const [n, set] = useState(0);
        return <button id={id} onClick={() => set(n + 1)}>{n}</button>;
      }`,
      'entry.server.tsx': `
      import Count from './routes/(_islands)/Count.tsx';
      import { App,Head,Partial } from '@netscript/fresh-runtime';
      import {assets} from 'fresh:internal/islands';
      import {renderHead} from '@meta';
      import {Suspense} from 'preact/compat';
      export default new App({stream:true,assets}).route('/',{default:()=>{
        let ready=false;
        const gate=Promise.resolve().then(()=>{ready=true});
        function Later(){
          if(!ready)throw gate;
          return <><Head><title>final</title><meta name="description" content="late"/></Head><p>ready</p></>;
        }
        function Section(){return <section><Later/></section>}
        return <main>{renderHead(${
        JSON.stringify(meta)
      })}<Suspense fallback="waiting"><Partial name="feed"><Count id="inside"/><Section/></Partial></Suspense>
        <Count id="outside"/></main>;
      }});`,
    },
    `
    const response=await page.goto(url);
    const html=await response.text();
    assert.match(html,/<head><title>\\/initial<\\/title><meta name="description" content="initial"\\s*\\/?><\\/head>/);
    assert.ok(html.includes('<template data-fresh-head><title>final</title>'));
    assert.equal(await page.title(),'final');
    assert.equal(await page.locator('head title').count(),1);
    assert.deepEqual(await page.locator('head meta[name="description"]').evaluateAll(els=>els.map(e=>e.content)),['late']);
    assert.equal(await page.locator('template[data-fresh-head]').count(),0);
    await page.waitForSelector('main p');
    assert.equal(await page.locator('main button').count(),2);
    for (const id of ['inside','outside']) {
      const counter = page.locator('#'+id);
      await counter.click();
      assert.equal(await counter.textContent(),'1');
    }
    `,
    { installEntry: 'preload.ts' },
  );
});

Deno.test('NETSCRIPT_FRESH_SSR_PASSES=2 benchmark seam runs two passes without eager preact/compat and rejects invalid values', async () => {
  const probe = `
    import { createContext, h, options } from 'preact';
    import { useContext } from 'preact/hooks';
    const vnodeBefore = typeof options.vnode;
    const { App, Head } = await import('@netscript/fresh-runtime');
    const vnodeAfter = typeof options.vnode;
    const hooks = options;
    const prev = hooks.__;
    let calls = 0;
    hooks.__ = (...args) => { calls++; prev?.(...args); };
    const Theme = createContext('DEFAULT');
    const app = new App({
      app: ({ Component }) => h('html', null, h('head', null, h('title', null, 'shell')), h('body', null, h(Component, null))),
    }).route('/', {
      default: () => h('main', null, h(Head, null, h('title', null, 'A & B'), h('meta', { name: 'description', content: 'after' })), 'nonempty'),
    });
    const html = await (await app.fetch(new Request('https://example.org/'))).text();
    const ctxApp = new App({
      app: ({ Component }) => h(Theme.Provider, { value: 'FROM_SHELL' }, h('html', null, h('head', null), h('body', null, h(Component, null)))),
    }).route('/', {
      default: () => h('p', null, useContext(Theme)),
    });
    const ctxHtml = await (await ctxApp.fetch(new Request('https://example.org/'))).text();
    const dupShellApp = new App({
      app: ({ Component, children }) => h('html', null, h('head', null), h('body', null, children, h(Component, null))),
    }).route('/', {
      default: () => h('span', null, 'ok'),
    });
    const dupHtml = await (await dupShellApp.fetch(new Request('https://example.org/'))).text();
    console.log(JSON.stringify({ calls, html, ctxHtml, dupHtml, vnodeBefore, vnodeAfter }));
  `;
  const run = async (value: string) => {
    const out = await new Deno.Command(Deno.execPath(), {
      cwd: new URL('../', import.meta.url),
      args: ['eval', '--frozen', probe],
      env: { ...Deno.env.toObject(), NETSCRIPT_FRESH_SSR_PASSES: value },
    }).output();
    return {
      code: out.code,
      stdout: new TextDecoder().decode(out.stdout),
      stderr: new TextDecoder().decode(out.stderr),
    };
  };
  const one = await run('1');
  assertEquals(one.code, 0, one.stderr);
  const two = await run('2');
  assertEquals(two.code, 0, two.stderr);
  const parsedOne = JSON.parse(one.stdout.trim()) as {
    calls: number;
    html: string;
    ctxHtml: string;
    dupHtml: string;
    vnodeBefore: string;
    vnodeAfter: string;
  };
  const parsedTwo = JSON.parse(two.stdout.trim()) as {
    calls: number;
    html: string;
    ctxHtml: string;
    dupHtml: string;
    vnodeBefore: string;
    vnodeAfter: string;
  };
  // Verify importing @netscript/fresh-runtime does not eagerly install preact/compat's options.vnode hook.
  assertEquals(parsedOne.vnodeBefore, 'undefined');
  assertEquals(parsedOne.vnodeAfter, 'undefined');
  assertEquals(parsedTwo.vnodeAfter, 'undefined');
  // 3 routes rendered: 1 pass each (3) vs 2 passes each (6).
  assertEquals(parsedOne.calls, 3);
  assertEquals(parsedTwo.calls, 6);
  // Byte-identical HTML for provider-free / shell-island-free apps.
  assertEquals(parsedTwo.html, parsedOne.html);
  // Single-pass production path preserves shell-owned Context.Provider values.
  assertStringIncludes(parsedOne.ctxHtml, '<p>FROM_SHELL</p>');
  // Dual-slot shell never leaks raw two-pass sentinel strings.
  assert(!parsedTwo.dupHtml.includes('__NETSCRIPT_FRESH_TWO_PASS_BODY_'));

  const invalid = await run('3');
  assert(invalid.code !== 0, 'invalid NETSCRIPT_FRESH_SSR_PASSES must fail');
  assertStringIncludes(invalid.stderr, 'NETSCRIPT_FRESH_SSR_PASSES');
});

Deno.test('ServerRenderContext.extract registers nested valid partial marker after malformed prefix', async () => {
  const { ServerRenderContext } = await import('../src/server/render-hooks.ts');
  const ctx = new ServerRenderContext(false);
  ctx.extract('<!--fresh-partial:replace:foo<!--fresh-partial:append:bar-->');
  assertEquals([...ctx.regions], ['bar']);
});
