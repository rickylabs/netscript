import { assertStringIncludes } from '@std/assert';
import { fromFileUrl } from '@std/path';
import {
  reservePort,
  runPlaywright,
  startLockedVite,
  stopVite,
  waitForServer,
} from './_fixtures/browser-runtime.ts';

Deno.test({
  name:
    'browser: Fresh uses serialized query state during render and applies newer props once on commit',
  sanitizeOps: false,
  sanitizeResources: false,
  async fn() {
    const port = reservePort();
    const url = 'http://127.0.0.1:' + port + '/boundary';
    const cwd = await Deno.makeTempDir({ prefix: 'netscript-hydration-boundary-' });
    const session = ['-s', 'netscript-fresh-boundary'];
    const fixture = fromFileUrl(
      new URL('./fixtures/query-hydration-age-browser/', import.meta.url),
    );
    const vite = startLockedVite(fixture, port);
    try {
      await waitForServer(url, vite);
      const response = await fetch(url);
      assertStringIncludes(await response.text(), 'data-first="200"');
      await runPlaywright([...session, 'open', url], cwd);
      const result = await runPlaywright([
        '--raw',
        ...session,
        'run-code',
        `async page => {
        const button=page.getByRole('button',{name:'Apply properties'});
        await page.locator('output[data-mutations="1"]').waitFor({timeout:10000});
        const value=page.locator('output');
        if (await value.textContent() !== '100')throw new Error('script was not applied at render time');
        for(const step of [1,2]){
          await button.click();
          await page.waitForFunction((expected)=>{
            const el=document.querySelector('output');
            return el.dataset.step===String(expected) && el.textContent==='200';
          },step,{timeout:5000});
        }
        if (await value.getAttribute('data-mutations')!=='1')throw new Error('duplicated paused mutation');
        return 'hydrated-once';
      }`,
      ], cwd);
      assertStringIncludes(result, 'hydrated-once');
    } finally {
      await runPlaywright([...session, 'close'], cwd, false);
      await stopVite(vite);
      await Deno.remove(cwd, { recursive: true });
    }
  },
});
