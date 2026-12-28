import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname } from 'node:path';
import { chromium } from 'playwright-core';
import { AxeBuilder } from '@axe-core/playwright';

const dist = new URL('../../../apps/docs/dist/', import.meta.url);
const remote = process.env.DOCUMENTATION_BASE_URL;
const base = remote
  ? new URL(remote).pathname
  : (await readFile(new URL('index.html', dist), 'utf8')).match(/data-base="([^"]+)"/)[1];
const types = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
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
if (!remote) await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const url = (remote ?? ('http://127.0.0.1:' + server.address().port + base)) +
  'web-layer/builders/';
const browser = await chromium.launch();
try {
  if (!remote) {
    const cold = [], warm = [];
    for (let i = 0; i < 5; i++) {
      const sample = await browser.newPage();
      await sample.goto(url);
      const start = performance.now();
      await sample.keyboard.press('Control+k');
      const field = sample.locator('.ns-cmdk__input');
      await field.fill('createServiceClient');
      await sample.locator('a.ns-cmdk__item').first().waitFor();
      const next = performance.now();
      await field.fill('idempotency');
      await sample.locator('a.ns-cmdk__item').first().waitFor();
      cold.push(next - start);
      warm.push(performance.now() - next);
      await sample.close();
    }
    const median = (times) => times.sort((a, b) => a - b)[2];
    console.log('Median search time in ms', median(cold), median(warm));
    assert(median(cold) <= 500 && median(warm) <= 150);
  }
  const study = JSON.parse(await readFile(new URL('../tasks/search-study.json', dist), 'utf8'));
  assert.equal(study.symbols.length, 15);
  assert.equal(study.tasks.length, 27);
  const queries = [];
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  const downloads = [];
  // Pagefind also fetches shards from its worker. The window's resource timeline omits them.
  context.on('response', (response) => {
    const address = new URL(response.url());
    if (
      address.origin === new URL(url).origin && /\/pagefind\/|\/search[.-]/.test(address.pathname)
    ) {
      downloads.push(response.body().then((bytes) => ({ url: address.href, bytes: bytes.length })));
    }
  });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('response', (r) => {
    if (!r.ok()) errors.push(r.url());
  });
  await page.goto(url);
  assert(
    !await page.evaluate(() =>
      performance.getEntriesByType('resource').some((r) => /pagefind|search[.-]/.test(r.name))
    ),
  );
  await page.keyboard.press('Control+k');
  const input = page.locator('.ns-cmdk__input');
  const items = page.locator('a.ns-cmdk__item');
  for (const [cases, limit] of [[study.symbols, 1], [study.tasks, 3]]) {
    const misses = [];
    for (const [text, path] of cases) {
      await input.fill(text);
      await items.first().waitFor();
      await page.locator('.ns-cmdk__list:not([aria-busy=true])').waitFor();
      const urls = await items.evaluateAll((links) => links.map((a) => a.href));
      assert(
        urls.length &&
          urls.every((href) =>
            new URL(href).origin === new URL(url).origin && new URL(href).pathname.startsWith(base)
          ),
        text + ' mount escape ' + urls,
      );
      const destinations = urls.map((href) => new URL(href).pathname);
      queries.push({ text, limit, path, urls });
      if (limit === 1) {
        assert.equal(await items.first().locator('.ns-cmdk__item-label').textContent(), text);
      }
      if (!destinations.slice(0, limit).some((dest) => new RegExp(path).test(dest))) {
        misses.push(text);
      }
    }
    console.log('Browser', cases.length - misses.length, 'of', cases.length, 'missed', misses);
    assert.deepEqual(misses, []);
  }
  // A body-only result forces the worker to finish. A title or symbol hit alone cannot prove it.
  await page.getByLabel('Lane', { exact: true }).selectOption({ label: 'Start' });
  await input.fill('workspace changes that affect');
  await page.locator('a.ns-cmdk__item[href="' + base + 'upgrade/"]').waitFor();
  await page.getByLabel('Lane', { exact: true }).selectOption({ label: 'All pages' });
  await input.fill('definePage');
  await items.first().waitFor();
  await page.getByLabel('Lane', { exact: true }).selectOption({ label: 'Reference' });
  await page.waitForFunction((prefix) => {
    const links = [...document.querySelectorAll('a.ns-cmdk__item')];
    return links.length > 0 && links.every((a) => a.pathname.startsWith(prefix));
  }, base + 'reference/');
  assert(
    (await items.evaluateAll((links) => links.map((a) => a.pathname))).every((path) =>
      path.startsWith(base + 'reference/')
    ),
  );
  assert.match(await page.locator('.ns-cmdk__sr-only[aria-live=polite]').innerText(), /result/);
  const { violations } = await new AxeBuilder({ page }).include('[role=dialog]').analyze();
  assert.deepEqual(violations.map((v) => [v.id, v.nodes.map((n) => n.failureSummary)]), []);
  const deferred = await Promise.all(downloads);
  assert(deferred.some((r) => r.url.includes('/pagefind/fragment/')));
  if (process.env.DOCS_SEARCH_REPORT) {
    await writeFile(process.env.DOCS_SEARCH_REPORT, JSON.stringify({ queries, deferred }));
  }
  await input.press('ArrowDown');
  await input.press('Enter');
  await page.waitForURL('**/reference/fresh/**');
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  if (!remote) server.close();
}
