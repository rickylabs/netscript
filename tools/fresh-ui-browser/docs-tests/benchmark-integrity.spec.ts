import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const manual = new URL('../../../docs/site/_site/', import.meta.url);

test('benchmark list uses one linear scale per unit across both columns', async ({ page }) => {
  await page.goto('comparisons/benchmarks/');
  const matrix = page.locator('#ns-matrix');
  await matrix.getByRole('button', { name: 'List', exact: true }).click();
  for (const name of ['Images', 'CPU time', 'Startup', 'Traffic']) {
    await matrix.getByRole('button', { name, exact: true }).click();
    const readings = await matrix.locator('.pg-track').evaluateAll((tracks) =>
      tracks.map((track) => {
        const cell = track.parentElement!;
        const value = Number(cell.querySelector('strong')!.textContent!.replaceAll(',', ''));
        const at = parseFloat(getComputedStyle(track).getPropertyValue('--at'));
        return { value, at, width: track.getBoundingClientRect().width };
      })
    );
    expect(readings.length).toBeGreaterThan(2);
    const columns = name === 'Traffic' ? 2 : 1;
    for (let i = 0; i < columns; i++) {
      const entries = readings.filter((_, j) => j % columns === i);
      const ref = entries.reduce((a, b) => a.at > b.at ? a : b);
      for (const { value, width, at } of entries) {
        // Compare rendered distances to the printed units, allowing for rounding.
        const implied = (ref.value * at * width) / (ref.at * ref.width);
        expect(Math.abs(value - implied), name).toBeLessThan(name === 'CPU time' ? 0.0011 : 0.11);
      }
    }
  }
});

test('benchmark isolates missing budgets and counts only recorded fixed-rate trials', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('comparisons/benchmarks/');
  await page.evaluate(() => {
    const data = JSON.parse(document.querySelector('#pg18-data')!.textContent!);
    delete data.preview;
    data.cells = data.cells.filter((c: { id: string; cpu: string }) =>
      (c.id === 'netscript' && c.cpu === '1') || c.id === 'rails' || c.id === 'spring'
    );
    for (const c of data.cells) {
      if (c.id !== 'rails' || c.cpu !== '2') delete c.runs;
      else c.runs[0].steps.push({ kind: 'equal50', rate: 50, passed: false, flags: [], unsent: 3 });
    }
    const root = document.querySelector('#ns-matrix')!;
    const fresh = root.cloneNode(false);
    root.replaceWith(fresh);
    const api = globalThis as typeof globalThis & {
      renderNetScriptBench(root: Node, report: unknown): void;
    };
    api.renderNetScriptBench(fresh, data);
  });
  const matrix = page.locator('#ns-matrix');
  const press = (name: string) => matrix.getByRole('button', { name, exact: true }).click();
  await press('req/s');
  await matrix.locator('[data-control="cpu"] [value="2"]').click();
  await expect(matrix.locator('.pg-head')).toContainText('Pending');
  await expect(matrix.locator('.pg-figure .pg-evidence')).toHaveCount(0);
  await expect(matrix.locator('.pg-area svg')).toHaveAttribute('aria-hidden', 'true');
  await press('Fixed rates');
  await expect(matrix.locator('.pg-range')).toHaveCount(1);
  await expect(matrix.locator('.pg-result')).toContainText('1 of 2 passed at 50 req/s');
  await expect(matrix.locator('.pg-result')).toContainText('3 requests never sent');
  await expect(matrix.locator('.pg-pending')).toContainText([
    /Not measured yet at 2 vCPU.*NetScript/,
    /Run details unavailable.*Spring Boot/,
  ]);
  await press('List');
  await expect(matrix.getByRole('img', { name: '50 req/s, run 1 missed, run 2 passed' }))
    .toBeVisible();
  await press('Charts');
  await press('4 vCPU');
  await expect(matrix.locator('.pg-range, .pg-evidence')).toHaveCount(0);
  await expect(matrix.locator('.pg-result')).toContainText('Run details unavailable');
  expect(errors).toEqual([]);
});

test('benchmark pairs remain readable without scripts and in the Markdown manual', async ({ browser, baseURL, viewport, colorScheme }) => {
  const page = await browser.newPage({ javaScriptEnabled: false, baseURL, viewport, colorScheme });
  try {
    await page.goto('comparisons/benchmarks/');
    const summary = page.locator('#ns-matrix');
    await expect(summary.locator('tbody tr')).toHaveCount(78);
    await expect(summary).toContainText('preview, not shipped yet');
    await expect(summary).toContainText('Infrastructure limit');
    await expect.poll(() => summary.evaluate((m) => m.scrollWidth - m.clientWidth)).toBe(0);
    const markdown = await readFile(new URL('comparisons/benchmarks/index.md', manual), 'utf8');
    for (
      const text of ['64 connections', 'preview, not shipped yet', 'NetScript 0.0.11', 'p99 (ms)']
    ) {
      expect(markdown).toContain(text);
    }
    const { cells, preview } = JSON.parse(await page.locator('#pg18-data').textContent() ?? '{}');
    const rows = await summary.locator('section').evaluateAll((groups) =>
      groups.flatMap((group) =>
        [...group.querySelectorAll('tbody tr')].map((row) => [
          group.querySelector('h3')!.textContent,
          row.querySelector('th')!.firstChild!.textContent!.trim(),
          ...[...row.querySelectorAll('td')].map((td) => td.textContent),
        ])
      )
    );
    const format = new Intl.NumberFormat('en-US', {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    });
    for (const c of [...cells, ...preview]) {
      if (c.driverOnly) continue;
      const mode = c.mode === 'batteries' ? 'Full application' : 'Database routes';
      const rps = format.format(c.selected.throughput64Rps);
      const p99 = format.format(c.selected.p99MsAt64Connections);
      expect(rows).toContainEqual([mode + ' · ' + c.cpu + ' vCPU', c.label, rps, p99]);
      expect(markdown).toContain('| ' + rps + ' | ' + p99 + ' |');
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
