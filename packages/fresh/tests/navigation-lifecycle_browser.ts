import { assertEquals } from '@std/assert';
import { fromFileUrl } from '@std/path';
import {
  reservePort,
  runPlaywright,
  startLockedVite,
  stopVite,
  waitForServer,
} from './_fixtures/browser-runtime.ts';

Deno.test({
  name: 'browser: public navigation observes redirects, native entries and finite drains',
  sanitizeOps: false,
  sanitizeResources: false,
  async fn() {
    const port = reservePort();
    const url = `http://127.0.0.1:${port}/b?phase=first`;
    const fixture = fromFileUrl(new URL('./fixtures/partial-navigation-browser/', import.meta.url));
    const output = await Deno.makeTempDir({ prefix: 'netscript-navigation-lifecycle-' });
    const session = 'netscript-navigation-lifecycle';
    const vite = startLockedVite(fixture, port);
    try {
      await waitForServer(url, vite);
      await runPlaywright(['-s', session, 'open', url], output);
      const result = await runPlaywright([
        '--raw',
        '-s',
        session,
        'run-code',
        `async page => {
          const errors = [];
          page.on('pageerror', error => errors.push(error.message));
          await page.goto(${JSON.stringify(url)});
          await page.waitForFunction(() => !!globalThis.__partialNavigation);
          const first = await page.evaluate(() => {
            globalThis.__partialNavigation.navigate('/');
            return globalThis.__nativeMethodsIntact();
          });
          await page.getByRole('heading', { name: 'Page A initial' }).waitFor();
          const redirected = page.url();
          await page.evaluate(async () => {
            history.pushState({ tab: 1 }, '', '?tab=1');
            history.replaceState({ tab: 2 }, '', '?tab=2');
            await navigation.back().finished;
            await navigation.forward().finished;
          });
          await page.getByRole('button', { name: 'Start stale A region' }).click();
          await page.waitForFunction(async () =>
            (await (await fetch('/control/state')).json())['old-region'].arrived === 1);
          const drain = await page.evaluate(async () => {
            let done = false;
            const disposing = globalThis.__partialNavigation.dispose().then(() => done = true);
            // Keep the response open for a browser task after releasing the observer.
            await new Promise(resolve => requestAnimationFrame(resolve));
            const waited = !done;
            await fetch('/control/release/old-region', { method: 'POST' });
            await disposing;
            history.pushState({}, '', '?disposed');
            const state = (await (await fetch('/control/state')).json())['old-region'];
            return { waited, completed: state.completed, cancelled: state.cancelled };
          });
          return {
            first, redirected, errors, drain,
            after: await page.evaluate(() => globalThis.__nativeMethodsIntact()),
            events: await page.evaluate(() => globalThis.__partialNavigationEvents),
          };
        }`,
      ], output);
      assertEquals(JSON.parse(result.trim()), {
        first: true,
        redirected: new URL('/a', url).href,
        errors: [],
        drain: { waited: true, completed: 1, cancelled: 0 },
        after: true,
        events: [
          'push:/',
          'replace:/a',
          'push:/a?tab=1',
          'replace:/a?tab=2',
          'pop:/a',
          'pop:/a?tab=2',
        ],
      });
    } finally {
      await runPlaywright(['-s', session, 'close'], output, false);
      await stopVite(vite);
      await Deno.remove(output, { recursive: true });
    }
  },
});
