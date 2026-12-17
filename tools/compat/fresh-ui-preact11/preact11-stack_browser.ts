import assert from 'node:assert/strict';
import { chromium, type Page } from 'playwright-core';
import { join } from 'node:path';
import { createMcpSandboxHandler } from '../../../packages/fresh/src/runtime/ai/mcp-sandbox-handler.ts';

async function hydration(page: Page, url: string) {
  const scripts = Promise.withResolvers<void>();
  await page.route('**/*.js', async (route) => {
    await scripts.promise;
    await route.continue();
  });
  try {
    const response = await page.goto(url, { waitUntil: 'commit' });
    assert.equal(response?.status(), 200);
    await page.locator('header[data-hydrated=false]').waitFor();
    assert.equal(await page.evaluate(() => document.compatMode), 'CSS1Compat');
    assert.equal(await page.locator('#db').textContent(), 'First');
    assert.equal(await page.locator('#query').textContent(), 'Server data');
    assert.match(await page.locator('#surface').innerText(), /Initial/);
    assert.equal(await page.locator('.ns-badge').textContent(), 'Healthy');
    assert.equal(await page.locator('[data-mcp-app-state=waiting-resource]').count(), 1);
    assert.equal(await page.locator('[data-mcp-app-state=blocked]').count(), 1);
    assert.equal(await page.locator('iframe').count(), 0);
    const draft = page.getByLabel('Draft');
    await draft.fill('before boot');
    await draft.evaluate((el) => {
      if (el instanceof HTMLInputElement) el.setSelectionRange(2, 6);
    });
    const nodes = await page.locator('#db, #query, .ns-badge, input[aria-label=Draft]')
      .elementHandles();
    assert.equal(nodes.length, 4);
    scripts.resolve();
    await page.locator('header[data-hydrated=true]').waitFor();
    assert.deepEqual(
      await draft.evaluate((el) =>
        el instanceof HTMLInputElement &&
        [el === document.activeElement, el.value, el.selectionStart, el.selectionEnd]
      ),
      [true, 'before boot', 2, 6],
    );
    assert.equal(await page.locator('#db').textContent(), 'First');
    assert.equal(await page.locator('#query').textContent(), 'Server data');
    await draft.fill('after boot');
    await page.click('#db');
    await page.click('#update');
    await page.waitForFunction(() =>
      document.querySelector('#db')?.textContent === 'First,Second' &&
      document.querySelector('#surface')?.textContent?.includes('Updated')
    );
    assert.equal(await page.locator('#query').textContent(), 'Server data');
    await page.click('#query');
    await page.waitForFunction(() => document.querySelector('#query')?.textContent === 'Refetched');
    assert.equal(await draft.inputValue(), 'after boot');
    for (const node of nodes) assert(await node.evaluate((el) => el.isConnected));
    console.log(
      'SSR → hydration retained ui:add Button and Fresh catalog Badge. LiveQuery insertion, A2UI binding and Query refetch passed.',
    );
  } finally {
    scripts.resolve();
    await page.unroute('**/*.js');
  }
}

async function modals(page: Page) {
  // Replicate the 6 × 8 hit test and backdrop probe in fresh-ui-modal_browser.ts.
  for (const kind of ['dialog', 'sheet', 'drawer']) {
    const trigger = page.locator('#' + kind + '-trigger');
    const modal = page.locator('#' + kind);
    for (const method of ['escape', 'backdrop']) {
      await trigger.click();
      await page.locator('#' + kind + ':modal').waitFor();
      const hits = await modal.evaluate((dialog) => {
        const rect = dialog.getBoundingClientRect();
        let misses = 0;
        for (let row = 0; row < 6; row++) {
          for (let col = 0; col < 8; col++) {
            const hit = document.elementFromPoint(
              rect.left + rect.width * (col + 0.5) / 8,
              rect.top + rect.height * (row + 0.5) / 6,
            );
            if (!hit || !dialog.contains(hit)) misses++;
          }
        }
        return {
          open: dialog instanceof HTMLDialogElement && dialog.open,
          inside: dialog.contains(document.activeElement),
          misses,
          backdrop: document.elementFromPoint(2, innerHeight - 2) === dialog &&
            getComputedStyle(dialog, '::backdrop').backgroundColor === 'rgb(10, 20, 30)',
        };
      });
      assert.deepEqual(hits, { open: true, inside: true, misses: 0, backdrop: true });
      if (method === 'escape') await page.keyboard.press('Escape');
      else await page.mouse.click(2, 798);
      await modal.waitFor({ state: 'hidden' });
      assert.equal(await trigger.getAttribute('data-state'), 'closed');
      assert(await trigger.evaluate((el) => el === document.activeElement));
    }
  }
  await page.click('#nonmodal-trigger');
  await page.locator('#nonmodal[open]').waitFor();
  assert.equal(await page.locator('#nonmodal:modal').count(), 0);
  await page.locator('#nonmodal-close').dispatchEvent('click');
  await page.locator('#nonmodal').waitFor({ state: 'hidden' });
  console.log(
    'Dialog, Sheet, Drawer passed top-layer, hit testing, Escape, backdrop and focus return. Nonmodal control stayed outside the top layer.',
  );
}

async function mcp(page: Page, url: string, proxyOrigin: string) {
  await page.click('#load');
  const proxy = page.locator('iframe[data-mcp-app-origin]');
  assert.equal(await proxy.getAttribute('sandbox'), 'allow-scripts allow-same-origin');
  assert.equal(await proxy.getAttribute('referrerpolicy'), 'no-referrer');
  assert.equal(await proxy.getAttribute('data-mcp-app-origin'), proxyOrigin);
  const guest = page.frameLocator('iframe').frameLocator('iframe');
  await guest.getByText('Guest ready').waitFor();
  await page.locator('[data-mcp-app-state=initialized]').waitFor();
  assert.equal(await page.locator('[data-mcp-app-state=blocked] iframe').count(), 0);
  assert.equal(
    await page.frameLocator('iframe').locator('iframe').getAttribute('sandbox'),
    'allow-scripts',
  );
  const security = await guest.locator('body').evaluate(() => {
    let cookie = false, parent = false;
    try {
      void document.cookie;
    } catch {
      cookie = true;
    }
    try {
      void globalThis.top?.document;
    } catch {
      parent = true;
    }
    return { origin: globalThis.origin, cookie, parent };
  });
  assert.deepEqual(security, { origin: 'null', cookie: true, parent: true });
  assert.equal(page.url(), url);
  assert.equal(page.context().pages().length, 1);
  console.log(
    'McpAppFrame initialized through the two-origin sandbox. Opaque guest denied cookies and parent DOM. Same-origin frame blocked.',
  );
}

// Run the actual Nitro entry with the generated start task's arguments. Let the
// kernel choose a free port, and scope process lifetime to the browser scenario.
await using app = new Deno.Command(Deno.execPath(), {
  args: ['run', '-A', '--unstable-no-legacy-abort', './server/index.mjs'],
  cwd: join(Deno.args[0], '.output'),
  stdout: 'piped',
  env: { NITRO_HOST: '127.0.0.1', NITRO_PORT: '0', TEST: '' },
}).spawn();
const startup = app.stdout.pipeThrough(new TextDecoderStream(), {
  signal: AbortSignal.timeout(15000),
});
let output = '';
for await (const chunk of startup.values({ preventCancel: true })) {
  output += chunk;
  if (/http:\/\/127\.0\.0\.1:\d+\/?\s/.test(output)) break;
}
const host = output.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
assert(host, 'Nitro did not report a loopback origin: ' + output);
console.log('Deployed deno-server listening on', host);
await using proxy = Deno.serve(
  { port: 0, hostname: '127.0.0.1', onListen() {} },
  createMcpSandboxHandler({ mode: 'proxy', allowedHostOrigins: [host] }),
);
const proxyOrigin = 'http://127.0.0.1:' + proxy.addr.port;
assert.notEqual(proxyOrigin, host);
const url = host + '/?proxy=' + encodeURIComponent(proxyOrigin + '/sandbox');
const browser = await chromium.launch({ executablePath: Deno.env.get('CHROMIUM') });
try {
  console.log('Chromium', browser.version());
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(7000);
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('response', (r) => {
    if (!r.ok()) errors.push(r.status() + ' ' + r.url());
  });
  try {
    await hydration(page, url);
    await modals(page);
    await mcp(page, url, proxyOrigin);
    await page.locator('#mount-actions').dispatchEvent('click');
    const actions = page.locator('#actions');
    await actions.waitFor();
    const styles = await actions.locator(':scope > span').evaluateAll((nodes) =>
      nodes.map((node) => {
        const style = getComputedStyle(node);
        return [style.width, style.height, style.marginTop];
      })
    );
    const blocked = await actions.evaluate((el) =>
      Array.from(
        el.querySelectorAll(':scope > button,:scope > a'),
        (target) =>
          !target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })),
      )
    );
    await page.waitForFunction(() =>
      document.querySelector('#actions output')?.textContent?.endsWith('3')
    );
    const hits = await actions.locator('output').textContent();
    assert.deepEqual({ styles, blocked, hits }, {
      styles: Array(2).fill(['1px', '1px', '-1px']),
      blocked: [true, true, true, false, false, false],
      hits: 'bs3',
    });
    console.log('Client-only hidden labels and single activation handlers passed.');
  } finally {
    assert.deepEqual(errors, []);
  }
} finally {
  await browser.close();
}
