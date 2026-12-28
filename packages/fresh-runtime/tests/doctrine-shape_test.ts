import {
  assert,
  assertEquals,
  assertInstanceOf,
  assertMatch,
  assertRejects,
  assertStrictEquals,
} from '@std/assert';
import { join } from 'node:path';
import { runtimeManifest } from '../src/build/fs-routes.ts';
import { createDefine } from '../mod.ts';
import { verifyArchive } from '../scripts/check-upstream-delta.ts';
import { HttpError, MethodNotAllowedError, NotFoundError } from '../src/entrypoints/errors.ts';
import { add, setFromProp, setValue, toggle } from '../src/entrypoints/events.ts';
import { signal } from '../src/entrypoints/signals.ts';
import { bootScript } from '../src/server/serialization.ts';
import type { HandlerContext, RouteConfig } from '../src/entrypoints/types.ts';

const root = new URL('../', import.meta.url);

Deno.test('runtime stays lockstep, explicitly exported and fast-checkable', async () => {
  const manifest = JSON.parse(await Deno.readTextFile(new URL('deno.json', root)));
  const workspace = JSON.parse(await Deno.readTextFile(new URL('../../deno.json', root)));
  assertEquals(manifest.name, '@netscript/fresh-runtime');
  assertEquals(manifest.version, workspace.version);
  assertEquals(manifest.license, 'Apache-2.0');
  assertEquals(manifest.compilerOptions.isolatedDeclarations, true);
  assertEquals(manifest.exports, {
    '.': './mod.ts',
    './types': './src/entrypoints/types.ts',
    './errors': './src/entrypoints/errors.ts',
    './vite': './src/entrypoints/vite.ts',
    './runtime': './src/entrypoints/runtime.ts',
    './signals': './src/entrypoints/signals.ts',
    './events': './src/entrypoints/events.ts',
    './serializable': './src/entrypoints/serializable.ts',
    './nitro': './src/entrypoints/nitro.ts',
    './internal/client': './src/entrypoints/internal-client.ts',
    './internal/server': './src/entrypoints/internal-server.ts',
  });
  assert(manifest.publish.include.includes('THIRD_PARTY_NOTICES.md'));
  for (
    const [name, majorPattern] of Object.entries({
      '@prefresh/vite': /^\^?4\./,
      'magic-string': /^\^?1\./,
      nitro: /^3\./,
      preact: /^\^?11\./,
      'preact-render-to-string': /^\^?6\./,
      rolldown: /^\^?1\./,
      srvx: /^\^?1\./,
      vite: /^\^?8\./,
    })
  ) {
    assertMatch(workspace.catalog[name], majorPattern, name);
    assertEquals(manifest.imports[name], 'catalog:', name);
  }
  assertEquals(Object.keys(manifest.imports).filter((key) => key.startsWith('preact/')), []);
  assertMatch(manifest.imports.rou3, /^npm:rou3@\^1\./);
});

Deno.test('isolated stream consumers resolve Fresh member catalog imports', async () => {
  // Deno resolves workspace member imports against the consumer's own catalog
  // when a fixture points at local source, even with an empty workspace.
  const repo = new URL('../../', root);
  const workspace = JSON.parse(await Deno.readTextFile(new URL('deno.json', repo)));
  const types = [
    'packages/fresh/tests/type-fixtures/streamdb-consumer-deno.json',
    'packages/plugin-streams-core/tests/type-fixtures/producer-consumer-deno.json',
  ];
  const expo = 'resources/examples/expo-streams/deno.json';
  // The type fixtures mirror the full workspace ranges. The Expo app owns
  // its app dependencies and shares the runtime's build catalog.
  for (const member of ['fresh-runtime', 'fresh', 'fresh-ui']) {
    const url = new URL('packages/' + member + '/deno.json', repo);
    const manifest = JSON.parse(await Deno.readTextFile(url));
    for (const path of [...types, expo]) {
      const fixture = JSON.parse(await Deno.readTextFile(new URL(path, repo)));
      for (const [name, specifier] of Object.entries(manifest.imports)) {
        if (specifier !== 'catalog:') continue;
        const label = `${path} → ${name}`;
        assertEquals(typeof fixture.catalog[name], 'string', label);
        if (member === 'fresh-runtime' || types.includes(path)) {
          assertEquals(fixture.catalog[name], workspace.catalog[name], label);
        }
      }
    }
  }
});

Deno.test('Fresh, UI and the runtime share the Preact 11 and Vite 8 peer graph', async () => {
  // A fresh resolution can silently bind existing npm peers to the highest workspace major.
  for (const path of ['../../deno.lock', '../fresh-ui/deno.lock']) {
    const { specifiers } = JSON.parse(await Deno.readTextFile(new URL(path, root)));
    assertEquals(specifiers['npm:preact@^10.29.8'], undefined);
    assertEquals(specifiers['npm:vite@7.3.8'], undefined);
    const preactKey = Object.keys(specifiers).find((k) => k.startsWith('npm:preact@^11.'));
    assert(preactKey, path);
    assertMatch(specifiers[preactKey], /^11\./);
    const prefreshKey = Object.keys(specifiers).find((k) => k.startsWith('npm:@prefresh/vite@^4.'));
    assert(prefreshKey, path);
    assertMatch(specifiers[prefreshKey], /_preact@11\..*_vite@8\./);
    for (const [key, resolution] of Object.entries<string>(specifiers)) {
      if (
        /^npm:(@preact\/signals|@tanstack\/(ai-preact|preact-query)|preact-render-to-string)@/.test(
          key,
        )
      ) {
        assertMatch(resolution, /_preact@11\./, key);
      }
    }
  }
});

Deno.test('runtime root stays below fifteen exports, including type-only symbols', async () => {
  const entry = new URL('mod.ts', root);
  const result = await new Deno.Command(Deno.execPath(), {
    args: ['doc', '--json', '--frozen', entry.href],
  }).output();
  const decoder = new TextDecoder();
  assertEquals(result.code, 0, decoder.decode(result.stderr));
  const doc = JSON.parse(decoder.decode(result.stdout));
  assertEquals(doc.version, 2);
  const symbols: { name: string }[] = doc.nodes[entry.href].symbols;
  assert(symbols.length < 15, symbols.map(({ name }) => name).join(', '));
  assert(symbols.some(({ name }) => name === 'createDefine'));
  assertEquals(symbols.map(({ name }) => name).sort(), [
    'App',
    'Head',
    'IS_BROWSER',
    'Partial',
    'createDefine',
    'defineConfig',
    'navigating',
  ]);
});

Deno.test('the full public graph documents all references and publishes the route contracts under /types', async () => {
  const manifest = JSON.parse(await Deno.readTextFile(new URL('deno.json', root)));
  const entries = Object.values<string>(manifest.exports);
  const lint = await new Deno.Command(Deno.execPath(), {
    cwd: root,
    args: ['doc', '--lint', '--frozen', ...entries],
  }).output();
  const decoder = new TextDecoder();
  assertEquals(lint.code, 0, decoder.decode(lint.stderr));

  const types = new URL(manifest.exports['./types'], root);
  const result = await new Deno.Command(Deno.execPath(), {
    args: ['doc', '--json', '--frozen', types.href],
  }).output();
  assertEquals(result.code, 0, decoder.decode(result.stderr));
  const symbols: { name: string }[] =
    JSON.parse(decoder.decode(result.stdout)).nodes[types.href].symbols;
  assertEquals(symbols.map(({ name }) => name).sort(), [
    'AppConfig',
    'Define',
    'Handler',
    'HandlerContext',
    'HandlerResult',
    'HandlerReturn',
    'HttpMethod',
    'Middleware',
    'PageComponent',
    'PageContent',
    'PageData',
    'PageProps',
    'PartialProps',
    'RequestHandler',
    'RouteConfig',
    'RouteModule',
  ]);
});

Deno.test('runtime enforces file, directory, depth and barrel limits', async () => {
  async function inspect(dir: URL, depth: number) {
    assert(depth <= 4, dir.pathname);
    let children = 0;
    for await (const entry of Deno.readDir(dir)) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      children++;
      const url = new URL(entry.name + (entry.isDirectory ? '/' : ''), dir);
      if (entry.isDirectory) {
        assert(!['utils', 'helpers', 'common', 'interfaces'].includes(entry.name), url.pathname);
        await inspect(url, depth + 1);
      } else if (/\.[jt]sx?$/.test(entry.name)) {
        assert(!(depth > 0 && entry.name === 'mod.ts'), url.pathname);
        const lines = (await Deno.readTextFile(url)).split(/\r?\n/).length;
        const limit = /\/domain\/|(?:types|schemas)\.tsx?$/.test(url.pathname) ? 300 : 500;
        assert(lines <= limit, `${url.pathname} has ${lines} lines, limit ${limit}`);
      }
    }
    assert(children <= 12, `${dir.pathname} has ${children} children`);
  }
  await inspect(root, 0);
});

Deno.test('packed runtime includes its SSR dependency and all three verbatim notices', async () => {
  const tmp = await Deno.makeTempDir();
  try {
    const archive = `${tmp}/fresh-runtime.tgz`;
    const decoder = new TextDecoder();
    const pack = await new Deno.Command(Deno.execPath(), {
      cwd: root,
      args: ['pack', '--allow-dirty', '--output', archive],
    }).output();
    assertEquals(pack.code, 0, decoder.decode(pack.stderr));
    const metadata = await new Deno.Command('tar', {
      args: ['-xOzf', archive, 'package/package.json'],
    }).output();
    assertEquals(metadata.code, 0, decoder.decode(metadata.stderr));
    const { dependencies, exports } = JSON.parse(decoder.decode(metadata.stdout));
    const manifest = JSON.parse(await Deno.readTextFile(new URL('deno.json', root)));
    assertEquals(Object.keys(exports).sort(), Object.keys(manifest.exports).sort());
    for (
      const dep of ['vite', 'nitro', 'rolldown', 'magic-string', '@prefresh/vite', 'preact', 'rou3']
    ) {
      assert(dependencies[dep], 'Missing build dependency ' + dep);
    }
    const contents = await new Deno.Command('tar', { args: ['-tzf', archive] }).output();
    assertEquals(contents.code, 0);
    const paths = new Set(decoder.decode(contents.stdout).split('\n'));
    for (const entry of Object.values<{ types: string; import: string }>(exports)) {
      for (const path of [entry.import, entry.types]) {
        assert(paths.has('package/' + path.slice(2)), path);
      }
    }
    assert(dependencies['preact-render-to-string'], 'SSR must install the optional Preact peer');

    const tar = await new Deno.Command('tar', {
      args: ['-xOzf', archive, 'package/THIRD_PARTY_NOTICES.md'],
    }).output();
    assertEquals(tar.code, 0, decoder.decode(tar.stderr));
    assertEquals(tar.stdout, await Deno.readFile(new URL('THIRD_PARTY_NOTICES.md', root)));
    const texts = [...decoder.decode(tar.stdout).matchAll(/^```text\n([\s\S]+?)^```$/gm)];
    // SHA-256 of the original license files in UPSTREAM.md order, including final newlines.
    const digests = await Promise.all(texts.map(async ([, text]) => {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
      return new Uint8Array(digest).toHex();
    }));
    assertEquals(digests, [
      '6cf82da87633234016265dfe73a0fc6281b6c9425a72a4f59f53f8bdb85fde58',
      'e399db7e952e45cae84f1b53d72ba8dbad2daaa7ab8cd1f0ab72fea5ab73b225',
      '1fe6958409c8c257a70c587a18b6f7f412b179b456630790d30b2ec9a8e4b7d4',
    ]);
  } finally {
    await Deno.remove(tmp, { recursive: true });
  }
});

Deno.test('definitions preserve state, method data inference and callback identity', async () => {
  type State = { name: string };
  const define = createDefine<State>();
  const config: RouteConfig = { skipAppWrapper: true, skipInheritedLayouts: true };
  const handlers = define.handlers({
    GET(ctx) {
      return { data: { name: ctx.state.name } };
    },
    POST: () => new Response(null, { status: 204 }),
  });
  const page = define.page<typeof handlers>(({ data }) => data.name.toUpperCase());
  const middleware = define.middleware((ctx) => ctx.next());
  const layout = define.layout(({ Component }) => Component());
  assertStrictEquals(define.handlers(handlers), handlers);
  assertStrictEquals(define.middleware(middleware), middleware);
  assertStrictEquals(define.layout(layout), layout);
  const req = new Request('https://example.org/');
  const ctx: HandlerContext<State> & Parameters<typeof handlers.GET>[0] = {
    req,
    url: new URL(req.url),
    params: {},
    state: { name: 'Ada' },
    isPartial: false,
    next: () => Promise.resolve(handlers.POST()),
    redirect: (url) => Response.redirect(url),
    waitUntil: () => {},
    render: () => {
      throw new Error('data handlers must not render');
    },
  };
  assertEquals((await middleware(ctx)).status, 204);
  const props = { ...ctx, ...handlers.GET(ctx), Component: () => 'child' };
  assertEquals(await page(props), 'ADA');
  assertEquals(await layout(props), 'child');
  assertEquals(config.skipAppWrapper, true);
});

Deno.test('HTTP errors expose status and allowed methods', () => {
  const missing = new NotFoundError();
  assertInstanceOf(missing, HttpError);
  assertEquals([missing.status, missing.message], [404, 'Not Found']);
  const unsupported = new MethodNotAllowedError(['GET'], 'Read only');
  assertEquals([unsupported.status, unsupported.message, unsupported.allowed], [405, 'Read only', [
    'GET',
  ]]);
});

Deno.test('upstream comparison rejects unverified bytes before invoking tar', async () => {
  await assertRejects(
    () => verifyArchive(new Uint8Array([31, 139, 8])),
    Error,
    'integrity mismatch',
  );
});

Deno.test('live event factories update, unsubscribe and serialize through the public bindings', () => {
  const count = signal(3);
  const updates: number[] = [];
  const stop = count.subscribe((value) => updates.push(value));
  const click = new Event('click');
  const step = add(count, 2, { max: 4 });
  step(click);
  step(click);
  stop();
  setValue(count, 9)(click);
  assertEquals(updates, [3, 4]);
  assertEquals(count.peek(), 9);
  const checked = signal(false);
  toggle(checked)(click);
  assertEquals(checked.value, true);
  const input = Object.assign(new EventTarget(), { value: '15' });
  input.addEventListener('input', setFromProp(count, 'value'));
  input.dispatchEvent(new Event('input'));
  assertEquals(count.value, 15);
  const script = bootScript({
    islands: [],
    signals: [count],
    events: [[{ event: 'onClick', handler: step }]],
  }, { 'fresh/internal/client': '/boot.js', '@netscript/fresh-runtime/events': '/events.js' });
  assertMatch(script, /import \{add as _\d+\} from "\/events.js"/);
  assertMatch(script, /signal as _\d+/);
});

Deno.test('runtime inventory includes only enabled state, plugin references and linked names', async () => {
  const root = await Deno.makeTempDir();
  try {
    const plugin = join(root, 'plugins', 'renamed');
    await Deno.mkdir(plugin, { recursive: true });
    await Deno.writeTextFile(
      join(root, 'appsettings.json'),
      JSON.stringify({
        NetScript: {
          Apps: {
            web: { PluginReferences: ['events'], Environment: { INTERNAL: 'do-not-embed' } },
          },
          Services: { orders: { PluginReferences: ['events'], Workdir: 'do-not-embed' } },
          Plugins: { events: { Enabled: false, Port: 1234 } },
        },
        ConnectionStrings: { main: 'do-not-embed' },
      }),
    );
    await Deno.writeTextFile(
      join(plugin, 'scaffold.plugin.json'),
      JSON.stringify({
        linking: {
          canonicalName: 'streams',
          resourceConfigKey: 'events',
          consumers: { apps: ['web'], metadata: 'do-not-embed' },
        },
      }),
    );
    assertEquals(await runtimeManifest(root), {
      apps: [{ name: 'web', references: ['events'] }],
      resources: [
        { group: 'Services', name: 'orders', enabled: true, references: ['events'] },
        { group: 'Plugins', name: 'events', enabled: false },
      ],
      plugins: [{ name: 'streams', key: 'events', consumers: ['web'] }],
    });
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('runtime inventory falls back to the legacy host only when root settings are absent', async () => {
  const root = await Deno.makeTempDir();
  try {
    const host = join(root, 'dotnet/AppHost');
    await Deno.mkdir(host, { recursive: true });
    await Deno.writeTextFile(
      join(host, 'appsettings.json'),
      JSON.stringify({ NetScript: { Services: { orders: {} } } }),
    );
    assertEquals(await runtimeManifest(join(root, 'apps/web')), {
      resources: [{ group: 'Services', name: 'orders', enabled: true }],
      plugins: [],
    });
    await Deno.writeTextFile(join(root, 'appsettings.json'), '{}');
    assertEquals(await runtimeManifest(join(root, 'apps/web')), { resources: [], plugins: [] });
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
