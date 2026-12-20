import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname } from 'node:path';
import { chromium } from 'playwright-core';
import { AxeBuilder } from '@axe-core/playwright';

const dist = new URL('../../../apps/docs/dist/', import.meta.url);
const base = (await readFile(new URL('index.html', dist), 'utf8')).match(/data-base="([^"]+)"/)[1];
const types = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.json': 'application/json',
};
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  try {
    assert(path.startsWith(base));
    const file = path.slice(base.length) + (path.endsWith('/') ? 'index.html' : '');
    const bytes = await readFile(new URL(file, dist));
    res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' }).end(
      bytes,
    );
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const url = 'http://127.0.0.1:' + server.address().port + base + 'guides/apis/define-a-contract/';
const browser = await chromium.launch();
try {
  const cold = [], warm = [];
  for (let i = 0; i < 5; i++) {
    const page = await browser.newPage();
    await page.goto(url);
    assert.equal(
      await page.evaluate(() =>
        performance.getEntriesByType('resource').some((r) => /pagefind|search[.-]/.test(r.name))
      ),
      false,
    );
    const [first, later] = await page.evaluate(async () => {
      const measure = async (query) => {
        const start = performance.now();
        if (!document.querySelector('dialog.search[open]')) {
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }));
        }
        while (!document.querySelector('.search textarea')) {
          if (performance.now() - start > 3000) throw Error('Search did not open');
          await new Promise(requestAnimationFrame);
        }
        const input = document.querySelector('.search textarea');
        input.value = query;
        input.dispatchEvent(new Event('input'));
        while (!document.querySelector('#matches a')) {
          if (performance.now() - start > 3000) {
            throw Error(document.querySelector('.search').innerText);
          }
          await new Promise(requestAnimationFrame);
        }
        return performance.now() - start;
      };
      return [await measure('createServiceClient'), await measure('idempotency')];
    });
    cold.push(first);
    warm.push(later);
    await page.close();
  }
  const median = (values) => values.sort((a, b) => a - b)[2];
  console.log('Median search time in ms', median(cold), median(warm));
  assert(median(cold) <= 500 && median(warm) <= 150);
  // Repeat the build queries through the dialog, including Pagefind and real link targets.
  const study = JSON.parse(await readFile(new URL('../tasks/search-study.json', dist), 'utf8'));
  const lookup = await browser.newPage();
  await lookup.goto(url);
  await lookup.keyboard.press('Control+k');
  const query = lookup.locator('.search textarea');
  for (const [cases, limit, minimum] of [[study.symbols, 1, 15], [study.tasks, 3, 24]]) {
    const misses = [];
    for (const [text, path] of cases) {
      await query.fill(text);
      await lookup.waitForFunction(
        () =>
          /^(No page matches|\d+ result)/.test(
            document.querySelector('.search [role=status]').textContent,
          ),
        null,
        { timeout: 5000 },
      );
      const destinations = await lookup.locator('#matches a').evaluateAll((rows) =>
        rows.map((a) => new URL(a.href).pathname)
      );
      if (!destinations.slice(0, limit).some((url) => new RegExp(path).test(url))) {
        misses.push(text);
      }
    }
    console.log('Browser', cases.length - misses.length, 'of', cases.length, 'missed', misses);
    assert(cases.length - misses.length >= minimum);
  }
  await lookup.close();
  for (const width of [1440, 390]) {
    for (const colorScheme of ['light', 'dark']) {
      const context = await browser.newContext({
        viewport: { width, height: width === 390 ? 844 : 900 },
        colorScheme,
        reducedMotion: 'reduce',
      });
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      page.on('pageerror', console.error);
      await page.goto(url);
      const capture = async (state) => {
        if (process.env.DOCS_SCREENSHOTS) {
          await page.screenshot({
            path: process.env.DOCS_SCREENSHOTS + '/' + width + '-' + colorScheme + '-' + state +
              '.png',
          });
        }
        const { violations } = await new AxeBuilder({ page }).include(
          state === 'closed' ? '.docs-header' : 'dialog.search',
        ).analyze();
        assert.deepEqual(violations.map((v) => [v.id, v.nodes.map((n) => n.failureSummary)]), []);
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      };
      await capture('closed');
      if (width === 390) await page.locator('[data-sheet=menu]').click();
      const trigger = page.locator(
        width === 390 ? '#menu .docs-search' : '.docs-header__inner > .docs-search',
      );
      await trigger.click();
      const input = page.locator('.search textarea');
      const first = page.locator('#matches a').first();
      await first.waitFor();
      await capture('empty');
      assert(
        await page.locator('.search-scopes button').evaluateAll((buttons) =>
          buttons.every((b) => b.scrollWidth <= b.clientWidth)
        ),
      );
      await input.fill('service');
      await first.waitFor();
      await input.press('ArrowDown');
      assert.equal(await input.getAttribute('aria-activedescendant'), 'match-1');
      await input.press('ArrowUp');
      await capture('word');
      await input.fill(
        'Service URL not found for "orders" (http). Expected environment variable: services__orders__http__0',
      );
      await first.waitFor();
      assert.match(await first.innerText(), /Error/);
      await capture('error');
      await input.fill('zzzzzzzzz');
      await page.getByText(/No page matches/).waitFor();
      await capture('none');
      if (width === 1440) {
        // Clicking the backdrop outside the dialog closes it.
        await page.mouse.click(4, 4);
        assert.equal(await page.locator('dialog.search[open]').count(), 0);
        await trigger.click();
        await first.waitFor();
      }
      await input.press('Escape');
      assert(await trigger.evaluate((e) => e === document.activeElement));
      if (width === 390) await page.keyboard.press('Escape');
      await page.keyboard.press('/');
      await input.fill('W3C traceparent');
      await first.waitFor();
      assert.match(await first.innerText(), /Text/);
      assert((await first.getAttribute('href')).startsWith(base));
      await page.emulateMedia({ forcedColors: 'active' });
      await capture('forced');
      await input.fill('createServiceClient');
      await first.waitFor();
      await input.press('Enter');
      await page.waitForURL('**/reference/sdk/client/#createserviceclient');
      await page.keyboard.press('Meta+k');
      await page.getByText('Clear recent pages').click();
      await page.getByText('Suggested pages').waitFor();
      await context.close();
    }
  }
  const page = await browser.newPage({ javaScriptEnabled: false });
  await page.goto(url);
  assert.equal(await page.locator('.docs-search:visible').count(), 0);
  await page.close();
} finally {
  await browser.close();
  server.close();
}
