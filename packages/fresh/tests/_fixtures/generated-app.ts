import { assert, assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { fromFileUrl, join } from '@std/path';
import { cp, glob } from 'node:fs/promises';
import { reservePort, runPlaywright, stopVite, waitForServer } from './browser-runtime.ts';
import { startRegistry, stylesheetPackage } from './generated-registry.ts';

const repository: string = fromFileUrl(new URL('../../../../', import.meta.url));
const pageColor = 'rgb(37, 99, 235)';
const changedColor = 'rgb(22, 163, 74)';
// The check mark, the backtick and the dollar sign cover each character that the module escapes.
const badgeStyle = ' ' + pageColor + ' "✓`${x}"';
// The form and the text come from the app shell, and the layout from the stylesheet of the package.
const chart = ' bars Werte als Tabelle grid ';
const stylesheetModule = 'packages/stylesheet-fixture/styles/badge.sheet.ts';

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

/** Add every entry of a package to the import map of an app, from the workspace or from JSR. */
async function importPackage(
  folder: string,
  mode: 'local' | 'jsr',
  source: string,
  directory: string,
) {
  const { name, version, exports } = JSON.parse(await Deno.readTextFile(join(source, 'deno.json')));
  const file = join(folder, 'deno.json');
  const config = JSON.parse(await Deno.readTextFile(file));
  for (const [key, path] of Object.entries<string>(exports)) {
    config.imports[name + key.slice(1)] = mode === 'local'
      ? '../../packages/' + directory + '/' + path.slice(2)
      : 'jsr:' + name + '@' + version + key.slice(1);
  }
  await Deno.writeTextFile(file, JSON.stringify(config));
}

/** Install a package that brings its styles as a generated module, from the workspace or from JSR. */
async function addStylesheetPackage(root: string, app: string, mode: 'local' | 'jsr') {
  const folder = join(root, 'packages/stylesheet-fixture');
  if (mode === 'local') {
    await cp(stylesheetPackage, folder, { recursive: true });
    const workspace = join(root, 'deno.json');
    const project = JSON.parse(await Deno.readTextFile(workspace));
    project.workspace.push('./packages/stylesheet-fixture');
    await Deno.writeTextFile(workspace, JSON.stringify(project));
  }
  await importPackage(app, mode, stylesheetPackage, 'stylesheet-fixture');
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
  await Deno.writeTextFile(
    vite,
    source.replace(
      defer,
      defer + ", '@resolver/plugins/counter', '@netscript/stylesheet-fixture/island'",
    ),
  );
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
import { Badge } from '@netscript/stylesheet-fixture/badge';
import BadgeIsland from '@netscript/stylesheet-fixture/island';
import { DeferComponent } from '@netscript/fresh/defer/island';
import { Partial } from '@netscript/fresh-runtime/runtime';
import { OverTime } from '@netscript/charts/over-time';
import { days } from '@app/lib/charts.ts';
import Sent from '@app/islands/Sent.tsx';
export default define.page(function Resolver() {
  return <main><h1>Resolver page</h1><Counter label={label}/>
    <OverTime title="Page" data={days} x="day" y="sent" label="Sent" />
    <Sent title="Island" days={days} />
    <Badge id="page-badge">In a page</Badge><BadgeIsland />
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
import { ChartScope } from '@netscript/charts';
import { Partial } from '@netscript/fresh-runtime/runtime';
import { chartOptions, days } from '@app/lib/charts.ts';
import { appTheme, themeCharts } from '@app/lib/theme.ts';
import Sent from '@app/islands/Sent.tsx';
export const config = { skipInheritedLayouts: true, skipAppWrapper: true };
// The server renders this part without the app shell, so it needs the settings of the shell.
export default define.page(function Details() {
  return <Partial name="details"><p>Deferred content arrived</p>
    <ChartScope settings={themeCharts(appTheme().preset)} {...chartOptions}>
      <Sent title="Deferred" days={days} />
    </ChartScope></Partial>;
});
`,
  );
  await Deno.writeTextFile(
    join(app, 'routes/destination.tsx'),
    `
import { define } from '@app/utils.ts';
import { days } from '@app/lib/charts.ts';
import Sent from '@app/islands/Sent.tsx';
export default define.page(function Destination() {
  return <><h1>Destination page</h1><Sent title="Destination" days={days} /></>;
});
`,
  );
  await Deno.writeTextFile(
    join(app, 'routes/(design)/design/private-probe.tsx'),
    'export default function PrivateDesign() { return <p>design-only-sentinel</p>; }\n',
  );
}

/**
 * Charts in a page, in islands, in a deferred part and on a page that a navigation opens. The app
 * shell sets a form and a text that differ from the defaults, so a chart that misses them is seen.
 */
async function addCharts(app: string) {
  await Deno.writeTextFile(
    join(app, 'lib/charts.ts'),
    `
import type { ChartProviderProps } from '@netscript/charts';
export const chartOptions: Omit<ChartProviderProps, 'children'> = {
  locale: 'de-CH',
  messages: { table: 'Werte als Tabelle' },
};
export const days: { day: Date; sent: number }[] = [12, 18, 9, 24].map((sent, i) => ({
  day: new Date(Date.UTC(2026, 4, 4 + i)), sent,
}));
`,
  );
  await Deno.writeTextFile(
    join(app, 'islands/Sent.tsx'),
    `
import { OverTime } from '@netscript/charts/over-time';
export default function Sent({ title, days }: { title: string; days: { day: Date; sent: number }[] }) {
  return <OverTime title={title} data={days} x="day" y="sent" label="Sent" />;
}
`,
  );
  const shell = join(app, 'routes/_app.tsx');
  const source = await Deno.readTextFile(shell);
  // Keep the provider and settings that init wrote. Only the translations belong to this fixture.
  const provider = '<ChartProvider settings={themeCharts(preset)}';
  assertEquals(source.match(/<ChartProvider\b/g)?.length, 1);
  assertStringIncludes(source, provider);
  await Deno.writeTextFile(
    shell,
    "import { chartOptions } from '@app/lib/charts.ts';\n" +
      source.replace(provider, provider + ' {...chartOptions}'),
  );
}

/** Edit the stylesheet module of the workspace package and expect the open page to follow. */
async function editStylesheet(root: string, dir: string, session: string, url: string) {
  const colors = `page.evaluate(() => ['page-badge', 'island-badge'].map(id =>
    getComputedStyle(document.getElementById(id)).color))`;
  await runPlaywright([
    '--raw',
    '-s',
    session,
    'run-code',
    `async page => {
      await page.goto(${JSON.stringify(url)});
      await page.getByText('In an island').waitFor({ timeout: 10000 });
      await page.evaluate(() => { globalThis.openedDocument = true; });
    }`,
  ], dir);
  const file = join(root, stylesheetModule);
  const source = await Deno.readTextFile(file);
  assertStringIncludes(source, pageColor);
  await Deno.writeTextFile(file, source.replace(pageColor, changedColor));
  const result = await runPlaywright([
    '--raw',
    '-s',
    session,
    'run-code',
    `async page => {
      await page.waitForFunction(color => ['page-badge', 'island-badge'].every(id =>
        getComputedStyle(document.getElementById(id)).color === color),
        ${JSON.stringify(changedColor)}, { timeout: 10000 }).catch(() => {});
      return { colors: await ${colors},
        sameDocument: await page.evaluate(() => globalThis.openedDocument === true) };
    }`,
  ], dir);
  assertEquals(JSON.parse(result), { colors: [changedColor, changedColor], sameDocument: true });
  const response = await fetch(url);
  const links = [...(await response.text()).matchAll(/href="([^"]*stylesheet-fixture[^"]*)"/g)];
  assertEquals(links.length, 1);
  const css = await fetch(new URL(links[0][1], url), { headers: { accept: 'text/css' } });
  assertStringIncludes(await css.text(), changedColor);
  await Deno.writeTextFile(file, source);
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
        'data-chart-marks="hatch"',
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
        const badges = target => target.evaluate(() => ['page-badge', 'island-badge'].map(id => {
          const element = document.getElementById(id);
          return [element.textContent, getComputedStyle(element).color,
            getComputedStyle(element, '::after').content].join(' ');
        }));
        // The grid shows that the stylesheet of the package applies.
        const charts = target => target.evaluate(() =>
          [...document.querySelectorAll('[data-scope="plot"]')].map(chart => [
            chart.querySelector('[data-part="title"]').textContent,
            chart.dataset.form,
            chart.querySelector('summary').textContent,
            getComputedStyle(chart.querySelector('[data-part="frame"]')).display,
            chart.querySelector('[data-part="keys"]') ? 'keys' : 'still',
          ].join(' ')));
        const keys = title => page.locator('figure', { hasText: title })
          .locator('[data-part="keys"]').waitFor({ timeout: 10000 });
        const plain = await page.context().browser().newContext({ javaScriptEnabled: false });
        const page2 = await plain.newPage();
        await page2.goto(${JSON.stringify(url)});
        const withoutScript = [...await badges(page2), ...await charts(page2)];
        await plain.close();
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
          await page.getByText('In an island').waitFor({ timeout: 5000 });
          await keys('Island');
          await keys('Deferred');
          const withScript = [...await badges(page), ...await charts(page)];
          const before = await page.evaluate(() => {
            globalThis.initialDocument = document;
            const { coordinator, label, shared, browser } = globalThis.probe;
            coordinator.navigate('/destination');
            return { label, shared, browser };
          });
          await page.getByRole('heading', { name: 'Destination page' }).waitFor({ timeout: 10000 });
          await keys('Destination');
          const destination = await charts(page);
          const after = await page.evaluate(async () => {
            const { coordinator, changes } = globalThis.probe;
            await coordinator.dispose();
            return {
              sameDocument: document === globalThis.initialDocument,
              path: location.pathname,
              changes,
            };
          });
          return { errors, requests, label, before, after, withoutScript, withScript, destination };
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
      withoutScript: [
        ...['In a page', 'On the server'].map((text) => text + badgeStyle),
        'Page' + chart + 'still',
        'Island' + chart + 'still',
      ],
      withScript: [
        ...['In a page', 'In an island'].map((text) => text + badgeStyle),
        'Page' + chart + 'still',
        'Island' + chart + 'keys',
        'Deferred' + chart + 'keys',
      ],
      destination: ['Destination' + chart + 'keys'],
    });
    if (dev && mode === 'local') await editStylesheet(join(app, '../..'), dir, session, url);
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

/** The stylesheet belongs into a CSS asset. Its text must not stay in a script. */
async function assertProductionStyles(app: string) {
  const found = { css: 0, script: 0 };
  for await (const file of glob('.output/**/*.{css,js,mjs}', { cwd: app })) {
    if (!(await Deno.readTextFile(join(app, file))).includes('.fixture-badge')) continue;
    found[file.endsWith('.css') ? 'css' : 'script']++;
  }
  assert(found.css > 0, 'missing package stylesheet');
  assertEquals(found.script, 0, 'CSS text in a script');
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
      '--preset',
      'ns2_studio-utility.chart-marks-hatch.chart-time-bars',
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
        '@netscript/charts',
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
    await addStylesheetPackage(root, app, mode);
    await extend(root, app, imports);
    await addCharts(app);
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
    await assertProductionStyles(app);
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
