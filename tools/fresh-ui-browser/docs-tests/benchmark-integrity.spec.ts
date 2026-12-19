import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const manual = new URL('../../../docs/site/_site/', import.meta.url);

test('benchmark bars use one linear scale per chart', async ({ page, viewport }) => {
  await page.goto('comparisons/benchmarks/');
  const root = page.locator('.ns-bench-page');
  const tables = root.locator('.ns-bench-rank-table');
  // Six ranking layers, two web panels and the runtime chart.
  await expect(tables).toHaveCount(9);
  const phone = viewport!.width <= 600;
  for (const table of await tables.all()) {
    const visible = await table.isVisible();
    const readings = await table.locator('.ns-bench-rank-row').evaluateAll(
      (rows, phone) =>
        rows.map((row) => {
          const value = Number(row.querySelector('.num')!.textContent!.replaceAll(',', ''));
          const share = Number((row as HTMLElement).style.getPropertyValue('--bar'));
          const bar = phone
            ? parseFloat(getComputedStyle(row.querySelector('th')!, '::after').width)
            : row.querySelector('.ns-bench-fill')!.getBoundingClientRect().width;
          return { value, share, bar };
        }),
      phone,
    );
    const ref = readings.reduce((a, b) => a.value > b.value ? a : b);
    expect(ref.share).toBe(1);
    for (const { value, share, bar } of readings) {
      expect(Math.abs(share - Math.max(0.005, value / ref.value))).toBeLessThan(0.002);
      if (visible) expect(Math.abs(bar - ref.bar * share)).toBeLessThan(1);
    }
    if (visible) expect(ref.bar).toBeGreaterThan(80);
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
  await expect(legend).toContainText('NetScript-next');
  await expect(legend).toContainText('NetScript-stable');
  // Only the method section names the measured build.
  expect(text.match(/0\.\d+\.\d+-canary\.\d+/g)).toHaveLength(1);
  expect(text).not.toMatch(/NetScript v?\d/);
  await expect(root.locator('.ns-bench-eyebrow')).toHaveText([
    'NETSCRIPT / PERFORMANCE',
    '01 / POSTGRESQL 18 MATRIX',
    '02 / FRESH 3 WEB',
    '03 / RUNTIMES & FOOTPRINT',
    '04 / GENERATIONAL LEAP',
    '05 / BUILT IN',
    '06 / METHOD',
  ]);
  const markdown = await readFile(new URL('comparisons/benchmarks/index.md', manual), 'utf8');
  for (const stale of ['0.0.11', '0.0.10', 'pg18-features']) {
    expect(markdown).not.toContain(stale);
  }
  for (
    const expected of ['NetScript-next', 'NetScript-stable', '5,934', '15,218']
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
    // The language filter needs the script, so it stays out of sight without it.
    await expect(root.locator('[data-cohort-filters]')).toBeHidden();
    await expect(root.locator('.ns-bench-scaling svg:visible')).toHaveCount(1);
    await expect(root.locator('.ns-bench-memory svg:visible')).toHaveCount(1);
    await expect(root.locator('.ns-bench-runtimes tbody tr')).toHaveCount(5);
    await expect(root.locator('.ns-bench-db-table tbody tr')).toHaveCount(6);
    await expect.poll(() => root.evaluate((m) => m.scrollWidth - m.clientWidth)).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    const markdown = await readFile(new URL('comparisons/benchmarks/index.md', manual), 'utf8');
    for (
      const text of [
        '01 / POSTGRESQL 18 MATRIX',
        '02 / FRESH 3 WEB',
        '03 / RUNTIMES & FOOTPRINT',
        '04 / GENERATIONAL LEAP',
        '05 / BUILT IN',
        '06 / METHOD',
        '**Full application · 1 vCPU**',
        '**Database only · 4 vCPU**',
        '| 15,218 | 10.4 | 119 |',
        '| 1,069 | 30.1 |',
        '| 134.4 | 1,119 |',
        '130 ms',
        '385 ms',
        '99 / 100',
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
          peak: cells[3].textContent!.trim(),
        };
      })
    );
    expect(rows).toHaveLength(96);
    for (const row of rows) {
      expect(markdown).toContain('| ' + row.stack.replace('*', '\\*') + ' |');
      expect(markdown).toContain('| ' + row.rps + ' | ' + row.p99 + ' | ' + row.peak + ' |');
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
