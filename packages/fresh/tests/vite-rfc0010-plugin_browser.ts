import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { dirname, fromFileUrl, join } from '@std/path';
import { cp, glob } from 'node:fs/promises';
import { findPackageJSON } from 'node:module';
import {
  reservePort,
  runPlaywright,
  startLockedVite,
  stopVite,
  waitForServer,
  withBuiltFixture,
} from './_fixtures/browser-runtime.ts';

const fixture = fromFileUrl(new URL('./fixtures/vite-rfc0010/', import.meta.url));
const prelude = '@layer ns-plugins, ns-app;';
const hostColor = 'rgb(22, 163, 74)';
const pluginColor = 'rgb(220, 38, 38)';
const pluginOnlyColor = 'rgb(37, 99, 235)';

type Styles = 'host stylesheet first' | 'plugin stylesheet first' | 'host first without prelude';

/** Stage the app and a plugin checkout that carries its own installed Signals core. */
async function withApp(styles: Styles, exercise: (app: string) => Promise<void>) {
  // The fixture's deno.json would make Deno treat the app as a separate workspace.
  // A sibling directory without it uses the Fresh member's frozen dependency graph.
  const app = await Deno.makeTempDir({ dir: dirname(fixture), prefix: '.vite-rfc0010-' });
  try {
    await cp(fixture, app, {
      recursive: true,
      filter: (file) =>
        file !== join(fixture, 'deno.json') && !/[\\/]\.fresh(?:[\\/]|$)/.test(file),
    });
    if (styles === 'host first without prelude') {
      const file = join(app, 'assets/app.css');
      const css = await Deno.readTextFile(file);
      assert(css.startsWith(prelude));
      await Deno.writeTextFile(file, css.slice(prelude.length));
    }
    if (styles === 'plugin stylesheet first') {
      const file = join(app, 'styles.ts');
      const imports = (await Deno.readTextFile(file)).trimEnd().split('\n');
      assertEquals(imports.length, 2);
      await Deno.writeTextFile(file, imports.reverse().join('\n') + '\n');
    }
    // Same version, different path: without appRoot resolution the bundle gets two runtimes.
    const signals = import.meta.resolve('@preact/signals');
    const core = findPackageJSON('@preact/signals-core', signals);
    assert(core);
    await cp(dirname(core), join(app, 'plugin/node_modules/@preact/signals-core'), {
      recursive: true,
    });
    await exercise(app);
  } finally {
    await Deno.remove(app, { recursive: true });
  }
}

/** Drive the served app and compare everything the browser observed in one report. */
async function exercise(origin: string, session: string, output: string, styles: Styles) {
  const index = await fetch(origin);
  const html = await index.text();
  assertEquals(index.status, 200, html.slice(0, 512));
  const route = await fetch(origin + '/plugins/jobs');
  assertStringIncludes(await route.text(), '<h1>Jobs plugin route</h1>');
  assertEquals(route.status, 200);

  await runPlaywright(['-s', session, 'open', 'about:blank'], output);
  const result = await runPlaywright([
    '--raw',
    '-s',
    session,
    'run-code',
    `async page => {
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
      await page.route('**/favicon.ico', route => route.fulfill({ status: 204 }));
      await page.goto(${JSON.stringify(origin)});
      const badge = page.locator('#plugin');
      // Report the last text instead of throwing, so a split runtime shows where updates stop.
      const seen = async text => {
        await page.waitForFunction(text => document.querySelector('#plugin').textContent === text,
          text, { timeout: 5000 }).catch(() => {});
        return await badge.textContent();
      };
      const plugin = [await seen('Plugin jobs: 10 / 20')];
      for (const next of [11, 12]) {
        await page.locator('#host').click();
        plugin.push(await seen('Plugin jobs: ' + next + ' / ' + next * 2));
      }
      const colors = await page.evaluate(() => ['overridden', 'plugin-only'].map(id =>
        getComputedStyle(document.getElementById(id)).color));
      const layers = await page.evaluate(() => [...new Set([...document.styleSheets]
        .flatMap(sheet => [...sheet.cssRules])
        .flatMap(rule => rule instanceof CSSLayerStatementRule ? [...rule.nameList]
          : rule instanceof CSSLayerBlockRule ? [rule.name] : []))]);
      return {
        plugin,
        host: await page.locator('#host').textContent(),
        sharedInBrowser: await badge.getAttribute('data-shared'),
        colors,
        layers,
        errors,
      };
    }`,
  ], output);
  const layered = styles !== 'host first without prelude';
  assertEquals({ sharedInSsr: html.includes('data-ssr-shared="true"'), ...JSON.parse(result) }, {
    sharedInSsr: true,
    plugin: ['Plugin jobs: 10 / 20', 'Plugin jobs: 11 / 22', 'Plugin jobs: 12 / 24'],
    host: 'Host jobs: 12',
    sharedInBrowser: 'true',
    // The control fails over to the plugin rule. The uncontested plugin rule always applies.
    colors: [layered ? hostColor : pluginColor, pluginOnlyColor],
    layers: layered ? ['ns-plugins', 'ns-app'] : ['ns-app', 'ns-plugins'],
    errors: [],
  });
}

/** Count the Signals core copies that Rolldown kept in an emitted directory. */
async function signalsCores(dir: string): Promise<number> {
  let copies = 0;
  for await (const file of glob('**/*.{js,mjs}', { cwd: dir })) {
    copies += (await Deno.readTextFile(join(dir, file))).split('Out-of-order effect').length - 1;
  }
  return copies;
}

for (
  const styles of [
    'host stylesheet first',
    'plugin stylesheet first',
    'host first without prelude',
  ] as const
) {
  Deno.test(`production .output shares one Signals core across the plugin alias: ${styles}`, async () => {
    await withApp(styles, async (app) => {
      const session = 'rfc0010-' + crypto.randomUUID().slice(0, 8);
      await withBuiltFixture(app, session, '/', async ({ origin, output }) => {
        await exercise(origin, session, output, styles);
        for (const part of ['public', 'server']) {
          assertEquals(await signalsCores(join(output, '.output', part)), 1, part);
        }
      });
    });
  });
}

Deno.test('Vite dev shares one Signals core across the plugin alias', async () => {
  const styles = 'host stylesheet first';
  await withApp(styles, async (app) => {
    const session = 'rfc0010-' + crypto.randomUUID().slice(0, 8);
    const output = await Deno.makeTempDir({ prefix: 'rfc0010-' });
    const port = reservePort();
    const origin = 'http://127.0.0.1:' + port;
    const server = startLockedVite(app, port);
    try {
      await waitForServer(origin, server);
      await exercise(origin, session, output, styles);
    } finally {
      try {
        await runPlaywright(['-s', session, 'close'], output, false);
      } finally {
        await stopVite(server);
        await Deno.remove(output, { recursive: true });
      }
    }
  });
});
