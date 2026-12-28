import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
  assertThrows,
} from '@std/assert';
import { installJsrConsumer, verifyJsrDevPartialLock } from '../scripts/jsr-fixture.ts';
import {
  build,
  verifyAliasGraph,
  verifyCacheWatch,
  verifyDevCommonJs,
  verifyDevPreact,
} from '../scripts/graph-fixture.ts';
import { nitroFetchEdgeCaseTests } from '../scripts/nitro-fetch-edge-cases.ts';
import { verifyDefaultBuildNotices } from '../scripts/nitro-fetch-fixture.ts';
import { nitroFetchTests, verifyFetchEntryBasics } from '../scripts/nitro-fetch-runtime.ts';
import { frameworkSources } from '../src/build/framework-sources.ts';
import { transformIsland } from '../src/build/island-transform.ts';
import { scanRoutes } from '../src/build/fs-routes.ts';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

interface Module {
  specifier: string;
  npmPackage?: string;
  dependencies?: { specifier: string; code?: { specifier: string } }[];
}

interface Graph {
  roots: string[];
  modules: Module[];
  redirects: Record<string, string>;
  npmPackages: Record<string, { dependencies: string[] }>;
}

async function info(relative: string): Promise<Graph> {
  const entry = new URL(relative, import.meta.url);
  const output = await new Deno.Command(Deno.execPath(), {
    args: ['info', '--json', '--frozen', entry.href],
  }).output();
  const decoder = new TextDecoder();
  assertEquals(output.code, 0, decoder.decode(output.stderr));
  const graph: Graph = JSON.parse(decoder.decode(output.stdout));
  assertEquals(graph.roots, [entry.href]);
  return graph;
}

// npmPackages is the workspace inventory. Only walk from the actual npm modules in the graph.
function reachable(graph: Graph): Set<string> {
  const ids = new Set(graph.modules.flatMap((mod) => mod.npmPackage ? [mod.npmPackage] : []));
  for (const id of ids) {
    assert(graph.npmPackages[id], id);
    for (const child of graph.npmPackages[id].dependencies) ids.add(child);
  }
  return ids;
}

function directRouters(graph: Graph, owner: string): string[] {
  const matches = new Set<string>();
  for (const mod of graph.modules) {
    if (!mod.specifier.includes('/packages/' + owner + '/')) continue;
    for (const dep of mod.dependencies ?? []) {
      if (dep.specifier !== 'rou3') continue;
      const spec = dep.code?.specifier;
      assert(spec);
      const target = graph.modules.find((m) => m.specifier === (graph.redirects[spec] ?? spec));
      assert(target?.npmPackage, spec);
      matches.add(target.npmPackage);
    }
  }
  return [...matches];
}

function verifyOwners(graph: Graph): void {
  const edges: Record<string, string[]> = {};
  for (const [id, pkg] of Object.entries(graph.npmPackages)) {
    if (/^rou3@0\.11\./.test(id)) throw new Error('Forbidden rou3 0.11 entry ' + id);
    const versions = pkg.dependencies.filter((dep) => dep.startsWith('rou3@'));
    if (versions.length) {
      const owner = id.slice(0, id.indexOf('@', 1));
      (edges[owner] ??= []).push(...versions);
    }
  }
  assertEquals(Object.keys(edges).sort(), ['better-call', 'h3', 'nitro']);
  assert(edges['better-call'].length === 1 && edges['better-call'][0].startsWith('rou3@0.9.'));
  assert(edges.h3.length === 1 && edges.h3[0].startsWith('rou3@1.'));
  assert(edges.nitro.length === 1 && edges.nitro[0].startsWith('rou3@1.'));
}

Deno.test('Vite alias updates preserve Deno scopes and cached HTTP sources', verifyAliasGraph);
Deno.test('Fresh dev ignores the Deno npm cache and respects user watches', verifyCacheWatch);
Deno.test('Fresh dev shares Preact across cache-only client imports', verifyDevPreact);
Deno.test('Fresh dev SSR loads relative CommonJS files behind npm ESM wrappers', verifyDevCommonJs);

Deno.test('Fresh and Service graphs use only rou3 v1 after the OpenAPI upgrade', async () => {
  const workspace = JSON.parse(
    await Deno.readTextFile(new URL('../../../deno.json', import.meta.url)),
  );
  const expectedNitro = `nitro@${workspace.catalog.nitro}`;
  const [service, runtime, vite] = await Promise.all([
    info('../../service/mod.ts'),
    info('../mod.ts'),
    info('../src/entrypoints/vite.ts'),
  ]);
  for (const graph of [service, runtime, vite]) verifyOwners(graph);
  const v1 = (ids: string[]) => assert(ids.length === 1 && ids[0].startsWith('rou3@1.'), `${ids}`);
  v1(directRouters(service, 'service'));
  v1(directRouters(runtime, 'fresh-runtime'));
  v1(directRouters(vite, 'fresh-runtime'));
  const routes = (g: Graph) => [...reachable(g)].filter((id) => id.startsWith('rou3@')).sort();
  v1(routes(service));
  assert([...reachable(service)].some((id) => id.startsWith('@orpc/openapi@')));
  v1(routes(runtime));
  v1(routes(vite));
  assert(reachable(vite).has(expectedNitro), expectedNitro);
  assert([...reachable(vite)].some((id) => /^vite@8\./.test(id)), 'expected vite@8.x');
  const drift = structuredClone(vite);
  drift.npmPackages['rou3@0.11.0'] = { dependencies: [] };
  assertThrows(() => verifyOwners(drift), Error, 'Forbidden rou3');
  const auth = Object.keys(vite.npmPackages).find((k) => k.startsWith('better-call@'));
  assert(auth);
  vite.npmPackages[auth].dependencies.push('rou3@1.0.0');
  assertThrows(() => verifyOwners(vite));
});

Deno.test('browser entrypoints import only client or shared code and the scoped Preact runtime', async () => {
  for (const name of ['runtime', 'signals', 'events', 'serializable', 'internal-client']) {
    const graph = await info('../src/entrypoints/' + name + '.ts');
    for (const mod of graph.modules) {
      if (mod.npmPackage) {
        assert(mod.npmPackage.startsWith('preact@11.'), mod.npmPackage);
      } else {
        assert(
          /\/fresh-runtime\/src\/(client|entrypoints|runtime|domain)\//.test(mod.specifier),
          mod.specifier,
        );
      }
      for (const dep of mod.dependencies ?? []) {
        if (dep.code) {
          assert(!/^(?:node:|preact\/compat\/server)/.test(dep.specifier), dep.specifier);
        }
      }
    }
  }
});

const root = new URL('../', import.meta.url);

async function fixture(dir: string) {
  const files: Record<string, string> = {
    'deno.json': JSON.stringify({ imports: { '@app/': './lib/' } }),
    'server/api/demo.ts': "export default () => 'custom-server-dir'",
    'lib/data.ts': 'export const initial = 42;',
    'entry.server.tsx': `import { App } from '@netscript/fresh-runtime';
      export default new App({
        stream:true,
        app: ({children}) => <html><head/><body data-shell="entry">{children}</body></html>,
      }).get('/ping', () => new Response('pong'));`,
    // A nested export must keep the selected package and choose the environment's branch.
    'node_modules/@fixture/codec/package.json': JSON.stringify({
      name: '@fixture/codec',
      exports: {
        './label': { browser: { import: './browser.mjs' }, node: './node.cjs' },
      },
    }),
    'node_modules/@fixture/codec/browser.mjs': 'export default "browser-codec"',
    'node_modules/@fixture/codec/node.cjs': `
      const { randomUUID } = require("node:crypto");
      let option = "absent";
      try { option = require("@fixture/missing-optional"); } catch {}
      module.exports = "node-codec-" + option + "-" + randomUUID();`,
    'entry.client.ts':
      'import label from "@fixture/codec/label";console.log("entry.client", label)',
    'routes/codec.ts': `import label from '@fixture/codec/label';
      export const handlers = { GET: () => new Response(label) };`,
    'routes/_middleware.ts':
      "export default ctx => { ctx.state.label='middleware';return ctx.next(); };",
    'routes/_layout.tsx': 'export default ({Component}) => <main><Component/></main>',
    'routes/(_islands)/Counter.tsx': `import {useState} from 'preact/hooks';
      export default function Counter({initial}: {initial:number}) {
        const [n,change]=useState(initial);
        return <button onClick={()=>change(n+1)}>Value {n}</button>;
      }`,
    'routes/stream.tsx': `import { Suspense } from 'preact/compat';
      export default function Stream() {
        let ready = false;
        const pending = Promise.resolve().then(() => { ready = true; });
        function Later() {
          if (!ready) throw pending;
          return <strong>stream complete</strong>;
        }
        return <Suspense fallback="pending"><Later/></Suspense>;
      }`,
    'routes/theme.css': 'button { color: green; }',
    'routes/[id].tsx': `import Counter from './(_islands)/Counter.tsx';
      import {initial} from '@app/data.ts';
      import {signal} from '@netscript/fresh-runtime/signals';
      import {add} from '@netscript/fresh-runtime/events';
      import {Head} from '@netscript/fresh-runtime/runtime';
      import './theme.css';
      export default function Page({state,params}) {
        const cell=signal(5);
        return <><Head><title>{params.id}</title></Head><p>{state.label}</p>
          <Counter initial={initial}/><button onClick={add(cell,1)}>{cell}</button></>;
      }`,
    'routes/meta.ts':
      `import {handlers as define} from './$meta.ts';import manifest from 'fresh:internal/runtime-manifest';
      export const handlers = define({GET:()=> Response.json(manifest)});`,
    'extra/acme/[...path].ts': `export const handlers = {GET:ctx=> new Response(ctx.params.path)};`,
    'appsettings.json': JSON.stringify({
      NetScript: { Services: { orders: { Enabled: true, Password: 'do-not-embed' } } },
    }),
    'plugins/jobs/scaffold.plugin.json': JSON.stringify({
      linking: { canonicalName: 'workers', resourceConfigKey: 'jobs' },
    }),
  };
  for (const [path, contents] of Object.entries(files)) {
    const file = join(dir, path);
    await Deno.mkdir(dirname(file), { recursive: true });
    await Deno.writeTextFile(file, contents);
  }
}

for (const preset of ['deno-server', 'node-server', 'bun']) {
  Deno.test(`Vite + ${preset} compile the generated router, isolated client and verbatim notices`, async () => {
    const dir = await Deno.makeTempDir();
    try {
      await fixture(dir);
      const fileShell = preset === 'deno-server';
      if (fileShell) {
        await Deno.writeTextFile(
          join(dir, 'routes/_app.tsx'),
          `
          export default async function Shell({Component}) {
            const name = await Promise.resolve("file");
            return <html><head/><body data-shell={name}><Component/></body></html>;
          }`,
        );
      }
      const result = await build(dir, preset);
      assert(result.success, result.log);
      const out = join(dir, '.output');
      const notices = await Deno.readFile(new URL('THIRD_PARTY_NOTICES.md', root));
      assert(notices.length > 0);
      const read = (path: string) => Deno.readTextFile(join(out, path));
      const metadata = JSON.parse(await read('nitro.json'));
      assertEquals([metadata.preset, metadata.serverEntry], [preset, 'server/index.mjs']);
      const raw = await read('public/.vite/manifest.json');
      assertStringIncludes(raw, 'Counter.tsx');
      assert(!raw.includes('../') && !raw.includes(root.pathname));
      const manifest: Record<string, { name?: string; file: string; imports?: string[] }> = JSON
        .parse(raw);
      const boot = Object.values(manifest).find((chunk) => chunk.name === 'fresh.boot');
      assert(boot);
      const entry = manifest['entry.client.ts'];
      assert(entry, raw);
      assertStringIncludes(await read('public/' + entry.file), 'browser-codec');
      for (const chunk of Object.values(manifest)) {
        for (const edge of chunk.imports ?? []) assert(Object.hasOwn(manifest, edge), edge);
      }
      assertStringIncludes(await read('server/_routes/api/demo.mjs'), 'custom-server-dir');
      const workspace = JSON.parse(await Deno.readTextFile(new URL('../../deno.json', root)));
      assertEquals(metadata.framework.version, workspace.catalog.nitro);
      await verifyDefaultBuildNotices(out, notices);
      const withFetch = await build(dir, preset, { fetchEntry: true });
      assert(withFetch.success, withFetch.log);
      await verifyFetchEntryBasics(out, notices, true);
      if (preset === 'deno-server') {
        assertStringIncludes(await read('deno.json'), '--unstable-no-legacy-abort');
      } else if (preset === 'bun') {
        assertStringIncludes(await read('package.json'), 'bun run ./server/index.mjs');
      } else assertStringIncludes(await read('package.json'), 'node ./server/index.mjs');
      assertStringIncludes(
        await Deno.readTextFile(join(dir, '.fresh/types/routes/$[id].ts')),
        '"id": string',
      );
      assertStringIncludes(
        await Deno.readTextFile(join(dir, '.fresh/types/routes/$codec.ts')),
        'export type Params = Record<PropertyKey, never>;',
      );
      assertEquals(
        JSON.parse(await Deno.readTextFile(join(dir, '.fresh/tsconfig.json'))).compilerOptions
          .jsxImportSource,
        'preact',
      );
      const chunk = join(out, 'server/_ssr/ssr.mjs');
      assert(!(await Deno.readTextFile(chunk)).includes('do-not-embed'));
      const server = (await import(pathToFileURL(chunk).href)).default;
      const fetchPage = (path: string): Promise<Response> =>
        server.fetch(new Request('https://example.org' + path));
      assertEquals(await (await fetchPage('/ping')).text(), 'pong');
      assertStringIncludes(await (await fetchPage('/codec')).text(), 'node-codec-absent-');
      assertEquals(await (await fetchPage('/acme/docs/topic')).text(), 'docs/topic');
      assertEquals(await (await fetchPage('/meta')).json(), {
        resources: [{ group: 'Services', name: 'orders', enabled: true }],
        plugins: [{ name: 'workers', key: 'jobs' }],
      });
      assertEquals((await fetchPage('/(_islands)/Counter')).status, 404);
      const streamed = await (await fetchPage('/stream')).text();
      assertStringIncludes(streamed, 'pending');
      assertStringIncludes(streamed, '<preact-island hidden');
      assertStringIncludes(streamed, '<strong>stream complete</strong>');
      const page = await fetchPage('/test');
      assertEquals(page.status, 200);
      const html = await page.text();
      assertStringIncludes(html, '<body data-shell="' + (fileShell ? 'file' : 'entry') + '">');
      assertEquals([html.match(/<html>/g)?.length, html.match(/<main>/g)?.length], [1, 1]);
      for (
        const text of [
          '<title>test</title>',
          '<main><p>middleware</p>',
          '<!--fresh-island:0--><button>Value 42</button>',
          'props:{initial:42}',
          'f-eh="0"',
          '<!--fresh-signal:0-->5',
          'boot as ',
          'add as ',
          'entry.client-',
          'rel="stylesheet"',
        ]
      ) {
        assertStringIncludes(html, text);
      }
      const urls = Array.from(html.matchAll(/"(\/assets\/[^"]+)"/g), (match) => match[1]);
      assertEquals(urls.length, 5, html);
      assert(urls.includes('/' + boot.file));
      for (const url of urls) assert((await read('public' + url)).length > 0, url);
      for await (const file of Deno.readDir(join(out, 'public/assets'))) {
        const code = await read('public/assets/' + file.name);
        assert(
          !/node:|__FRESH_SERIALIZABLE_FUNCTION\s*=|AsyncLocalStorage|do-not-embed|preact-render-to-string|fresh:internal/
            .test(code),
          file.name,
        );
      }
    } finally {
      await Deno.remove(dir, { recursive: true });
    }
  });
}

Deno.test('an uncached Fresh origin fails without requesting network access', async () => {
  const dir = await Deno.makeTempDir();
  let hits = 0;
  const registry = Deno.serve({ hostname: '127.0.0.1', port: 0, onListen() {} }, () => {
    hits++;
    return new Response('export {};', { headers: { 'content-type': 'application/typescript' } });
  });
  try {
    const entry = new URL(
      `http://127.0.0.1:${registry.addr.port}/${crypto.randomUUID()}/src/entrypoints/vite.ts`,
    );
    await assertRejects(
      () => frameworkSources(dir, entry),
      Error,
      'Cannot read installed Fresh runtime',
    );
    assertEquals(hits, 0);
  } finally {
    await registry.shutdown();
    await Deno.remove(dir, { recursive: true });
  }
});

for (const format of ['source', 'pack'] as const) {
  Deno.test(`JSR /vite builds offline from the installed ${format} graph`, async () => {
    const dir = await Deno.makeTempDir();
    try {
      await fixture(dir);
      const buildApp = await installJsrConsumer(dir, format);
      const client = join(dir, 'entry.client.ts');
      await Deno.writeTextFile(client, "import challenge from 'challenge';console.log(challenge);");
      const lock = await Deno.readTextFile(join(dir, 'deno.lock'));
      await buildApp();
      assertEquals(await Deno.readTextFile(join(dir, 'deno.lock')), lock);
      const out = join(dir, '.output');
      const read = (path: string) => Deno.readTextFile(join(out, path));
      const manifestText = await read('public/.vite/manifest.json');
      assert(!/127\.0\.0\.1|https?:|denoCacheMetadata/.test(manifestText));
      const manifest = JSON.parse(manifestText);
      const entry = await read('public/' + manifest['entry.client.ts'].file);
      assert(entry.includes('globalThis.crypto') && !entry.includes('node:crypto'));
      const server = (await import(pathToFileURL(join(out, 'server/_ssr/ssr.mjs')).href)).default;
      const response = await server.fetch(new Request('https://example.org/test'));
      assertEquals(response.status, 200);
      const html = await response.text();
      assertStringIncludes(html, '<!--fresh-island:0--><button>Value 42</button>');
      assertStringIncludes(html, '<title>test</title>');
      assertStringIncludes(html, 'fresh.boot-');
      for (const [, path] of html.matchAll(/"(\/assets\/[^"]+)"/g)) {
        assert((await read('public' + path)).length > 0, path);
      }
      const notices = await Deno.readFile(new URL('THIRD_PARTY_NOTICES.md', root));
      await verifyDefaultBuildNotices(out, notices);
      if (format === 'source') {
        await Deno.writeTextFile(
          client,
          "import '@app/../.fresh/runtime/src/entrypoints/internal-server.ts';",
        );
        await assertRejects(
          buildApp,
          Error,
          'Server-only import in Fresh client: src/entrypoints/internal-server.ts',
        );
      }
      await Deno.writeTextFile(client, "import 'npm:preact@11.3.0/compat/server';");
      await assertRejects(buildApp, Error, 'Server-only import in Fresh client: npm:preact@');
    } finally {
      await Deno.remove(dir, { recursive: true });
    }
  });
}

Deno.test(
  'JSR /vite dev resolves framework deps and updates a partial lockfile while build stays frozen',
  verifyJsrDevPartialLock,
);

Deno.test('client build refuses a server module even when the import would be tree-shaken', async () => {
  const dir = await Deno.makeTempDir();
  try {
    await fixture(dir);
    await Deno.writeTextFile(
      join(dir, 'entry.client.ts'),
      "import '@netscript/fresh-runtime/internal/server';",
    );
    const result = await build(dir, 'deno-server');
    assert(!result.success);
    assertStringIncludes(
      result.log,
      'Unsupported Fresh import: @netscript/fresh-runtime/internal/server',
    );
    await Deno.writeTextFile(join(dir, 'entry.client.ts'), "import 'rou3';");
    const router = await build(dir, 'deno-server');
    assert(!router.success);
    assertStringIncludes(router.log, 'Server-only import in Fresh client: rou3');
    await Deno.writeTextFile(join(dir, 'entry.client.ts'), "import 'node:crypto';");
    const builtin = await build(dir, 'deno-server');
    assert(!builtin.success);
    assertStringIncludes(builtin.log, 'Server-only import in Fresh client: node:crypto');
    await Deno.writeTextFile(
      join(dir, 'deno.json'),
      JSON.stringify({ imports: { renderer: 'npm:preact@11.3.0/compat/server' } }),
    );
    await Deno.writeTextFile(join(dir, 'entry.client.ts'), "import 'renderer';");
    const install = await new Deno.Command(Deno.execPath(), {
      cwd: dir,
      args: ['install', '--cached-only', '--entrypoint', 'entry.client.ts'],
    }).output();
    assert(install.success, new TextDecoder().decode(install.stderr));
    const lock = await Deno.readTextFile(join(dir, 'deno.lock'));
    const alias = await build(dir, 'deno-server');
    assert(!alias.success);
    assertStringIncludes(alias.log, 'Server-only import in Fresh client: renderer');
    assertEquals(await Deno.readTextFile(join(dir, 'deno.lock')), lock);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test('SSR transform handles anonymous components, aliases and erased types without string matching', async () => {
  const source =
    '/* 🥭 export const Fake = 0 */ export type Props = {}; export default function () {return 42} const fn = () => 2; export {fn as step};';
  const result = transformIsland(source, 'Counter.tsx', 'routes/(_islands)/Counter.tsx');
  assertEquals(JSON.parse(result.map).sources, ['Counter.tsx']);
  const js = result.code.replace('export type Props = {};', '');
  const module = await import('data:text/javascript,' + encodeURIComponent(js));
  assertEquals(module.default(), 42);
  for (const name of ['default', 'step']) {
    assertEquals(module[name].__FRESH_SERIALIZABLE_FUNCTION, {
      specifier: 'routes/(_islands)/Counter.tsx',
      export: name,
    });
  }
  assertThrows(
    () => transformIsland('export * from "./nested.ts"', 'bad.ts', 'bad.ts'),
    TypeError,
    'wildcard',
  );
});

Deno.test('scan rejects ambiguous patterns across route groups and additional roots', async () => {
  const dir = await Deno.makeTempDir();
  try {
    await fixture(dir);
    await Deno.mkdir(join(dir, 'extra/(admin)'));
    await Deno.writeTextFile(join(dir, 'extra/(admin)/[slug].tsx'), 'export default () => null;');
    await assertRejects(() => scanRoutes(dir, ['extra']), Error, 'Duplicate route');
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

for (const [name, fn] of [...nitroFetchTests, ...nitroFetchEdgeCaseTests]) Deno.test(name, fn);
