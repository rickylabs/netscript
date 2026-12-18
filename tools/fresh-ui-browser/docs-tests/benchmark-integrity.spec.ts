import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const manual = new URL('../../../docs/site/_site/', import.meta.url);

test('benchmark rank panels use one linear scale per workload and CPU budget', async ({ page }) => {
  await page.goto('comparisons/benchmarks/');
  const layers = page.locator('.ns-bench-rank-layer');
  await expect(layers).toHaveCount(6);
  for (const layer of await layers.all()) {
    const readings = await layer.locator('.ns-bench-rank-row').evaluateAll((rows) =>
      rows.map((row) => {
        const cells = [...row.querySelectorAll('td')];
        const value = Number(cells[1].textContent!.replaceAll(',', ''));
        const at = parseFloat((row.querySelector('.ns-bench-fill') as HTMLElement).style.width);
        return { value, at };
      })
    );
    expect(readings.length).toBe(13);
    const ref = readings.reduce((a, b) => a.value > b.value ? a : b);
    expect(ref.at).toBeCloseTo(100, 1);
    for (const { value, at } of readings) {
      const expectedAt = Math.max(2, (value / ref.value) * 100);
      expect(Math.abs(at - expectedAt)).toBeLessThan(0.06);
    }
  }
  const runtimeReadings = await page.locator('.ns-bench-grid-asymmetric .ns-bench-rank-row')
    .evaluateAll((rows) =>
      rows.map((row) => {
        const cells = [...row.querySelectorAll('td')];
        const value = Number(cells[1].textContent!.replaceAll(',', ''));
        const at = parseFloat((row.querySelector('.ns-bench-fill') as HTMLElement).style.width);
        return { value, at };
      })
    );
  expect(runtimeReadings.length).toBe(5);
  for (const { value, at } of runtimeReadings) {
    const expectedAt = Math.max(2, (value / 1150) * 100);
    expect(Math.abs(at - expectedAt)).toBeLessThan(0.06);
  }
});

test('benchmark removes previous NetScript versions and keeps two series', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('comparisons/benchmarks/');
  const root = page.locator('.ns-bench-page');
  const html = await root.innerHTML();
  const text = await root.innerText();
  for (const stale of ['0.0.11', '0.0.10', '0.0.9', 'pg18-features', 'ns-matrix', 'pg18-data']) {
    expect(html).not.toContain(stale);
  }
  expect(text).not.toContain('0.0.11');
  const legend = root.locator('.ns-bench-legend--hero').first();
  await expect(legend.locator('.ns-bench-legend__item')).toHaveCount(2);
  await expect(legend).toContainText('NetScript Next');
  await expect(legend).toContainText('NetScript 0.0.12');
  await expect(root.locator('.ns-bench-eyebrow')).toHaveText([
    'NETSCRIPT / PERFORMANCE',
    '01 / POSTGRESQL 18 MATRIX',
    '02 / FRESH 3 WEB & MULTI-RUNTIME',
    '03 / IMPLEMENTATIONS',
    '04 / GENERATIONAL LEAP',
  ]);
  const markdown = await readFile(new URL('comparisons/benchmarks/index.md', manual), 'utf8');
  for (const stale of ['0.0.11', '0.0.10', 'pg18-features']) {
    expect(markdown).not.toContain(stale);
  }
  for (
    const expected of ['NetScript Next', 'NetScript 0.0.12', 'Latest Stable', '5,934', '15,218']
  ) {
    expect(markdown).toContain(expected);
  }
  expect(errors).toEqual([]);
});

test('benchmark remains readable without scripts and in the Markdown manual', async ({ browser, baseURL, viewport, colorScheme }) => {
  const page = await browser.newPage({ javaScriptEnabled: false, baseURL, viewport, colorScheme });
  try {
    await page.goto('comparisons/benchmarks/');
    const root = page.locator('.ns-bench-page');
    await expect(root.locator('.ns-bench-kpi')).toHaveCount(4);
    await expect(root.locator('.ns-bench-rank-layer[data-layer="batteries-4v"]')).toBeVisible();
    await expect(root.locator('.ns-bench-rank-layer[data-layer="batteries-1v"]')).toBeHidden();
    await expect(root.locator('[data-layer="batteries-4v"] tbody tr')).toHaveCount(13);
    await expect(root.locator('svg.ns-bench-svg')).toBeVisible();
    await expect(root.locator('.ns-bench-grid-asymmetric .ns-bench-rank-table tbody tr'))
      .toHaveCount(
        5,
      );
    await expect(root.locator('.ns-bench-db-table tbody tr')).toHaveCount(6);
    await expect.poll(() => root.evaluate((m) => m.scrollWidth - m.clientWidth)).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    const markdown = await readFile(new URL('comparisons/benchmarks/index.md', manual), 'utf8');
    for (
      const text of [
        '01 / POSTGRESQL 18 MATRIX',
        '02 / FRESH 3 WEB & MULTI-RUNTIME',
        '03 / IMPLEMENTATIONS',
        '04 / GENERATIONAL LEAP',
        '**Full application · 1 vCPU**',
        '**Database routes · 4 vCPU**',
        '| 15,218 | 10.4 |',
        '| 1,069 |',
        '130 ms',
        '385 ms',
        '99 / 100 · 100',
      ]
    ) {
      expect(markdown).toContain(text);
    }
    const rows = await root.locator('.ns-bench-rank-layer tbody tr').evaluateAll((trs) =>
      trs.map((tr) => {
        const cells = [...tr.querySelectorAll('td')];
        return {
          stack: tr.querySelector('th')!.textContent!.trim(),
          rps: cells[1].textContent!.trim(),
          p99: cells[2].textContent!.trim(),
        };
      })
    );
    expect(rows).toHaveLength(78);
    for (const row of rows) {
      expect(markdown).toContain('| ' + row.stack.replace('*', '\\*') + ' |');
      expect(markdown).toContain('| ' + row.rps + ' | ' + row.p99 + ' |');
    }
  } finally {
    await page.close();
  }
});

test('offline tour links every preset to a real manual page and section', async ({ page }) => {
  await page.goto(new URL('../../presentation/index.html#create', manual).href);
  const select = page.locator('#preset');
  await expect(select).toBeVisible();
  const presets = await select.locator('option').allTextContents();
  expect(presets).toHaveLength(24);
  for (const id of presets) {
    await select.selectOption(id);
    const links = await page.locator('#install a, #themePreview a').evaluateAll((anchors) =>
      anchors.map((a) => (a as HTMLAnchorElement).href)
    );
    expect(links.some((href) => href.endsWith('/create/?preset=' + id))).toBe(true);
    for (const href of links) {
      const { pathname, hash } = new URL(href);
      const path = pathname.replace(/^\/netscript\//, '');
      const file = await readFile(new URL(path + 'index.html', manual), 'utf8');
      if (hash) expect(file.includes('id="' + hash.slice(1) + '"'), href).toBe(true);
    }
  }
});
