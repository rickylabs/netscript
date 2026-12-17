import { assert, assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { fromFileUrl, join } from '@std/path';
import { glob } from 'node:fs/promises';
import { reservePort, runPlaywright, stopVite, waitForServer } from './browser-runtime.ts';
import { startRegistry } from './generated-registry.ts';

const repository: string = fromFileUrl(new URL('../../../../', import.meta.url));

async function command(
  cwd: string,
  args: string[],
  env: Record<string, string> = {},
): Promise<void> {
  const result = await new Deno.Command(Deno.execPath(), { cwd, args, env }).output();
  const decoder = new TextDecoder();
  const output = decoder.decode(result.stdout);
  if (!result.success) {
    throw new Error(
      'deno ' + args.join(' ') + '\n' + output.slice(-1500) + '\n' +
        decoder.decode(result.stderr).slice(-4500),
    );
  }
}

async function extend(root: string, app: string, imports: Record<string, string>) {
  const plugins = join(root, 'plugins');
  const manifest = join(plugins, 'deno.json');
  const config = JSON.parse(await Deno.readTextFile(manifest));
  config.exports = { '.': config.exports, './counter': './Counter.tsx' };
  config.imports = {
    preact: imports.preact,
    '@preact/signals': imports['@preact/signals'],
    '@preact/signals-core': 'npm:@preact/signals-core@^1',
  };
  config.compilerOptions = { jsx: 'react-jsx', jsxImportSource: 'preact', lib: ['dom', 'deno.ns'] };
  await Deno.writeTextFile(manifest, JSON.stringify(config));
  await Deno.writeTextFile(
    join(plugins, 'Counter.tsx'),
    `
import { Signal } from '@preact/signals-core';
import { useSignal } from '@preact/signals';

export const pluginCore = { Signal };
export function Counter({ label }: { label: string }) {
  const count = useSignal(0);
  return <button id="plugin" type="button" data-core={String(count instanceof Signal)}
    onClick={() => count.value++}>{label}: {count.value}</button>;
}
`,
  );
  const vite = join(app, 'vite.config.ts');
  const source = await Deno.readTextFile(vite);
  const defer = "'@netscript/fresh/defer/island'";
  assertStringIncludes(source, defer);
  await Deno.writeTextFile(vite, source.replace(defer, defer + ", '@resolver/plugins/counter'"));
  // A missing declaration sidecar would otherwise silently widen these JS imports.
  await Deno.writeTextFile(
    join(app, 'contracts.ts'),
    `
import { installPartialNavigationCoordinator } from '@netscript/fresh/navigation';
import { DeferComponent } from '@netscript/fresh/defer/island';
import { Partial } from '@netscript/fresh-runtime/runtime';

type Coordinator = ReturnType<typeof installPartialNavigationCoordinator>;
type Rejects<T extends false> = T;
export type InvalidArguments = [
  Rejects<number extends Parameters<Coordinator['navigate']>[0] ? true : false>,
  Rejects<{ action: string } extends Parameters<typeof DeferComponent>[0] ? true : false>,
  Rejects<{ name: number } extends Parameters<typeof Partial>[0] ? true : false>,
];
`,
  );
  await Deno.writeTextFile(join(app, 'lib/marker.ts'), "export const label = 'Plugin island';\n");
  await Deno.writeTextFile(
    join(app, 'client.ts'),
    `
import { installPartialNavigationCoordinator } from '@netscript/fresh/navigation';
import { IS_BROWSER } from '@netscript/fresh-runtime/runtime';
import { Signal } from '@preact/signals';
import { pluginCore } from '@resolver/plugins/counter';
import { label } from '@app/lib/marker.ts';
const coordinator = installPartialNavigationCoordinator();
const changes: string[] = [];
coordinator.subscribe(({ kind, url }) => changes.push(kind + ':' + url.pathname));
Object.assign(globalThis, { probe: {
  coordinator, changes, label, browser: IS_BROWSER, shared: Signal === pluginCore.Signal,
} });
`,
    { append: true },
  );
  await Deno.writeTextFile(
    join(app, 'routes/resolver.tsx'),
    `
import { define } from '@app/utils.ts';
import { label } from '@app/lib/marker.ts';
import { Counter } from '@resolver/plugins/counter';
import { DeferComponent } from '@netscript/fresh/defer/island';
import { Partial } from '@netscript/fresh-runtime/runtime';
export default define.page(function Resolver() {
  return <main><h1>Resolver page</h1><Counter label={label}/>
    <Partial name="details"><p>Waiting for details</p>
      <DeferComponent action="/resolver" partial="/details" searchParams="filter=ready" />
    </Partial>
  </main>;
});
`,
  );
  await Deno.writeTextFile(
    join(app, 'routes/details.tsx'),
    `
import { define } from '@app/utils.ts';
import { Partial } from '@netscript/fresh-runtime/runtime';
export const config = { skipInheritedLayouts: true, skipAppWrapper: true };
export default define.page(function Details() {
  return <Partial name="details"><p>Deferred content arrived</p></Partial>;
});
`,
  );
  await Deno.writeTextFile(
    join(app, 'routes/destination.tsx'),
    `
import { define } from '@app/utils.ts';
export default define.page(function Destination() {
  return <h1>Destination page</h1>;
});
`,
  );
  await Deno.writeTextFile(
    join(app, 'routes/(design)/design/private-probe.tsx'),
    'export default function PrivateDesign() { return <p>design-only-sentinel</p>; }\n',
  );
}

async function exercise(
  app: string,
  dir: string,
  mode: 'local' | 'jsr',
  phase: 'dev' | 'production',
  env: Record<string, string>,
) {
  const dev = phase === 'dev';
  const boot = mode === 'local' ? 'internal-client.ts' : 'internal-client.js';
  const port = reservePort();
  const url = 'http://127.0.0.1:' + port + '/resolver';
  const session = 'resolver-' + mode + '-' + crypto.randomUUID().slice(0, 8);
  const server = new Deno.Command(Deno.execPath(), {
    args: [
      'run',
      '--cached-only',
      '--frozen',
      '--unstable-no-legacy-abort',
      '-A',
      '--config=deno.json',
      ...dev
        ? [
          'vite',
          '--configLoader',
          'native',
          '--host',
          '127.0.0.1',
          '--port',
          String(port),
          '--strictPort',
        ]
        : ['.output/server/index.mjs'],
    ],
    cwd: app,
    env: { ...env, PORT: String(port), HOST: '127.0.0.1' },
    stdout: 'null',
    stderr: 'piped',
  }).spawn();
  // Vite can still hydrate after abandoning dependency optimization.
  const diagnostics = new Response(server.stderr).text();
  try {
    await waitForServer(url, server);
    const response = await fetch(url);
    const html = await response.text();
    assertEquals(response.status, 200, html.slice(0, 512));
    for (
      const text of [
        'Resolver page',
        'Plugin island',
        'Waiting for details',
        'data-core="true"',
        'DeferComponent as ',
        'Counter as ',
        dev ? '/entrypoints/' + boot : 'fresh.boot-',
        '<!--fresh-island:',
      ]
    ) assertStringIncludes(html, text);
    for (
      const path of dev ? [] : [
        '/design',
        '/design/components',
        '/design/tokens',
        '/design/composition',
        '/design/private-probe',
      ]
    ) {
      const res = await fetch(new URL(path, url));
      await res.body?.cancel();
      assertEquals(res.status, 404, path);
    }
    await runPlaywright(['-s', session, 'open', 'about:blank'], dir);
    const result = await runPlaywright([
      '--raw',
      '-s',
      session,
      'run-code',
      `async page => {
        const errors = [];
        const requests = [];
        page.on('pageerror', err => errors.push(err.message));
        page.on('console', msg => {
          if (['error', 'warning'].includes(msg.type())) errors.push(msg.text());
        });
        page.on('response', res => { if (res.status() >= 400) errors.push(res.url()); });
        page.on('requestfailed', req => errors.push(req.url()));
        page.on('request', req => {
          const url = req.url();
          if (req.headers()['fresh-partial'] === 'true' || url.includes('fresh-partial=')) {
            requests.push({
              path: url.split('?')[0].split('/').at(-1),
              filtered: url.includes('filter=ready'),
            });
          }
        });
        try {
          await page.goto(${JSON.stringify(url)}, { waitUntil: 'domcontentloaded' });
          await page.getByText('Deferred content arrived', { exact: true }).waitFor({ timeout: 10000 });
          const button = page.locator('#plugin');
          await button.click({ timeout: 5000 });
          const label = await button.textContent();
          const before = await page.evaluate(() => {
            globalThis.initialDocument = document;
            const { coordinator, label, shared, browser } = globalThis.probe;
            coordinator.navigate('/destination');
            return { label, shared, browser };
          });
          await page.getByRole('heading', { name: 'Destination page' }).waitFor({ timeout: 10000 });
          const after = await page.evaluate(async () => {
            const { coordinator, changes } = globalThis.probe;
            await coordinator.dispose();
            return {
              sameDocument: document === globalThis.initialDocument,
              path: location.pathname,
              changes,
            };
          });
          return { errors, requests, label, before, after };
        } catch (error) {
          throw Error(JSON.stringify({ errors, requests, error: error.message }));
        }
      }`,
    ], dir);
    assertEquals(JSON.parse(result.trim()), {
      errors: [],
      requests: [{ path: 'details', filtered: true }, { path: 'destination', filtered: false }],
      label: 'Plugin island: 1',
      before: { label: 'Plugin island', shared: true, browser: true },
      after: { sameDocument: true, path: '/destination', changes: ['push:/destination'] },
    });
  } finally {
    try {
      await runPlaywright(['-s', session, 'close'], dir, false);
    } finally {
      await stopVite(server);
      const output = await diagnostics;
      if (output) console.error(output);
    }
  }
  assert(
    !(await diagnostics).includes('Failed to run dependency scan'),
    'Vite skipped the dependency scan',
  );
}

async function assertProductionRoutes(app: string) {
  // A 404 alone could come from the design middleware even if the route shipped.
  let found = false;
  for await (const file of glob('.output/**/*.{js,mjs}', { cwd: app })) {
    const text = await Deno.readTextFile(join(app, file));
    assert(!text.includes('design-only-sentinel'), file);
    if (text.includes('Destination page')) found = true;
  }
  assert(found, 'missing production SSR route');
}

/** Build the generated dashboard and exercise its real Nitro server in Chromium. */
export async function generatedApp(mode: 'local' | 'jsr'): Promise<void> {
  const parent = join(repository, '.llm/tmp');
  await Deno.mkdir(parent, { recursive: true });
  const dir = await Deno.makeTempDir({ dir: parent, prefix: 'resolver-' + mode + '-' });
  const root = join(dir, 'resolver');
  const app = join(root, 'apps/dashboard');
  try {
    await command(repository, [
      'run',
      '--frozen',
      '-A',
      'packages/cli/bin/' + (mode === 'local' ? 'netscript-dev' : 'netscript') + '.ts',
      'init',
      'resolver',
      '--path',
      dir,
      '--app-name',
      'dashboard',
      '--db',
      'none',
      '--no-aspire',
      '--no-git',
      '--editor',
      'none',
      '--ci',
      '--yes',
      '--force',
    ]);
    const pkg = await Deno.readTextFile(join(root, 'package.json'));
    // The scaffold has an engine-only root. Neither the web app nor the
    // plugin may depend on a new package.json or an override to resolve imports.
    assertEquals(Object.keys(JSON.parse(pkg)).sort(), ['engines', 'private']);
    assertEquals(JSON.parse(pkg).private, true);
    const imports = JSON.parse(await Deno.readTextFile(join(app, 'deno.json'))).imports;
    for (
      const name of [
        '@netscript/fresh',
        '@netscript/fresh/defer/island',
        '@netscript/fresh-runtime',
      ]
    ) {
      assert(
        imports[name].startsWith(mode === 'local' ? '../../packages/' : 'jsr:@netscript/'),
        name,
      );
    }
    // Start without installed packages or builds. Reuse the README consumer's
    // reviewed versions so a newly published npm version cannot trip Deno's age gate.
    for (const file of [join(root, 'node_modules'), join(app, '.output')]) {
      await assertRejects(() => Deno.lstat(file), Deno.errors.NotFound);
    }
    await Deno.copyFile(
      join(repository, 'packages/cli/e2e/fixtures/clean-clone-readme/deno.lock'),
      join(root, 'deno.lock'),
    );
    await extend(root, app, imports);
    const files = [
      'main.ts',
      'client.ts',
      'vite.config.ts',
      '../../netscript.config.ts',
      'contracts.ts',
    ];
    for await (const file of glob('{islands,routes}/**/*.{ts,tsx}', { cwd: app })) files.push(file);
    const registry = mode === 'jsr' ? await startRegistry(repository, dir, root) : undefined;
    const installEnv = registry?.env ?? {};
    const allow = registry ? ['--allow-import=' + new URL(registry.env.JSR_URL).host] : [];
    try {
      await command(app, ['install', '--entrypoint', ...allow, ...files], installEnv);
      registry?.verify();
    } finally {
      await registry?.close();
    }
    // Point package manager proxies at the retired listener as well. The
    // generated build task runs Vite under --frozen without --cached-only.
    const offline = registry && new URL(registry.env.JSR_URL).origin;
    const env = offline
      ? { ...installEnv, HTTP_PROXY: offline, HTTPS_PROXY: offline, NO_PROXY: '127.0.0.1' }
      : installEnv;
    const path = join(root, 'deno.lock');
    const lock = await Deno.readTextFile(path);
    await command(app, ['install', '--entrypoint', '--cached-only', '--frozen', ...files], env);
    await command(app, ['check', '--cached-only', '--frozen', '--unstable-kv', ...files], env);
    // Dev resolution must share one Preact instance even when the boot entry is virtual.
    await exercise(app, dir, mode, 'dev', env);
    assertEquals(await Deno.readTextFile(path), lock);
    await command(app, ['task', 'build'], env);
    await assertProductionRoutes(app);
    assertEquals(await Deno.readTextFile(path), lock);
    assertEquals(await Deno.readTextFile(join(root, 'package.json')), pkg);
    for (const subdir of [app, join(root, 'plugins')]) {
      await assertRejects(() => Deno.lstat(join(subdir, 'package.json')), Deno.errors.NotFound);
    }
    await exercise(app, dir, mode, 'production', env);
    assertEquals(await Deno.readTextFile(path), lock);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}
