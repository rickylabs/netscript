import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { expectAccessible, preview } from './documentation-checks.ts';

const manual = new URL('../../../docs/site/_site/', import.meta.url);
const run = new URL('../../../apps/docs/content/benchmark-edition1.json', import.meta.url);

/** The section of each workload, and its first figure. */
const WORKLOADS = {
  'web-ssr-f1': '3,511',
  'streaming-ssr-f2': '8.9 ms',
  'interactive-ssr': '106',
  'desktop-linux': '180 MB',
  'cache-singleflight': '1 load',
  'cache-invalidation': '1.8 ms',
  'pg18-redis': '5,327',
  'rls-isolation': '8 of 8',
  'service-extraction': '0 lines',
  'mcp-surface': '3,450',
  'refactor-safety': '12 of 12',
  'durable-recovery': '1,040 of 1,040',
  'webhook-burst': '1,734',
};

test.describe('Benchmarks', () => {
  test.use({ baseURL: preview });

  test('the index leads to all 13 workloads, and each one shows its figure', async ({ page }) => {
    await page.goto('benchmarks/');
    const sections = page.locator('#workloads > section');
    expect(await sections.evaluateAll((all) => all.map(({ id }) => id)))
      .toEqual(Object.keys(WORKLOADS));
    const index = page.getByRole('navigation', { name: 'Workloads', exact: true });
    await expect(index.getByRole('link')).toHaveCount(13);
    for (const [id, figure] of Object.entries(WORKLOADS)) {
      const section = page.locator('#' + id);
      await index.locator(`a[href="#${id}"]`).click();
      expect(new URL(page.url()).hash).toBe('#' + id);
      await expect(section.getByRole('heading')).toBeInViewport();
      await expect(section.locator('big')).toHaveText(figure);
    }
    // The file of the run names some sections in its own way. Its links work too.
    const { tracks } = JSON.parse(await readFile(run, 'utf8'));
    for (const { anchor } of Object.values(tracks) as { anchor: string }[]) {
      await expect(page.locator('#' + anchor.split('#')[1])).toHaveCount(1);
    }
  });

  test('the page names one NetScript, without a version', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('benchmarks/');
    await expect(page.locator('.dashboard[data-ready]')).toBeVisible();
    const text = await page.locator('article').evaluate((article) => article.textContent!);
    expect(text).toContain('NetScript');
    expect(text).not.toMatch(
      /NetScript-|\bns-(next|stable)|prototype|not yet shipped|\bJSR\b|\b0\.0\.\d/i,
    );
    expect(errors).toEqual([]);
  });

  test('the ranges of a column share one linear scale', async ({ page }) => {
    await page.goto('benchmarks/');
    await expect(page.locator('.dashboard[data-ready]')).toBeVisible();
    const columns = await page.locator('.workload table').evaluateAll((tables) =>
      tables.flatMap((table) => {
        const rows = [...table.querySelectorAll('tr:has(td)')];
        return [...rows[0].querySelectorAll('td')].flatMap((_, column) => {
          const cells = rows.map((row) => row.querySelectorAll('td')[column]);
          if (!cells[0].querySelector('.mark')) return [];
          const number = (text: string) => Number(text.replaceAll(',', ''));
          return [cells.map((cell) => {
            const mark = cell.querySelector<HTMLElement>('.mark')!;
            const share = (name: string) => parseFloat(mark.style.getPropertyValue(name));
            const range = cell.querySelector('small')?.textContent?.split(/\s+to\s+/) ??
              [cell.firstChild!.textContent!, cell.firstChild!.textContent!];
            return {
              values: [range[0], cell.firstChild!.textContent!, range[1]].map(number),
              shares: ['--from', '--at', '--to'].map(share),
              width: Math.round(mark.getBoundingClientRect().width),
            };
          })];
        });
      })
    );
    expect(columns.length).toBeGreaterThanOrEqual(12);
    for (const cells of columns) {
      const top = Math.max(...cells.map(({ values }) => values[2]));
      expect(new Set(cells.map(({ width }) => width)).size).toBe(1);
      expect(cells[0].width).toBeGreaterThan(40);
      for (const { values, shares } of cells) {
        for (const i of [0, 1, 2]) {
          expect(Math.abs(shares[i] - 100 * values[i] / top)).toBeLessThanOrEqual(1);
        }
        expect(shares[0]).toBeLessThanOrEqual(shares[1]);
        expect(shares[1]).toBeLessThanOrEqual(shares[2]);
      }
    }
  });

  test('the workloads read well at every width and pass the accessibility check', async ({ page }) => {
    await page.goto('benchmarks/');
    await page.evaluate(() => document.fonts.ready);
    for (const width of page.viewportSize()!.width < 768 ? [320, 390] : [1101, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const layout = await page.evaluate(() => {
        return {
          page: document.documentElement.scrollWidth - innerWidth,
          sections: [...document.querySelectorAll('#workloads, #method')].map((section) =>
            section.scrollWidth - section.clientWidth
          ),
          // A table scrolls inside of its frame. Nothing else goes past the edge of its section.
          wide: [...document.querySelectorAll('.workload')].filter((section) =>
            [...section.querySelectorAll('h3, p, small, li, .scroll')].some((el) =>
              !el.parentElement!.closest('.scroll') &&
              el.getBoundingClientRect().right > section.getBoundingClientRect().right + 1
            )
          ).map(({ id }) => id),
        };
      });
      expect(layout, String(width)).toEqual({ page: 0, sections: [0, 0], wide: [] });
    }
    await expectAccessible(page, (axe) => axe.include('#workloads').include('#method'));
  });

  test('the workloads need no script, and the file of the run has every value', async ({ browser, viewport, colorScheme }) => {
    const page = await browser.newPage({
      javaScriptEnabled: false,
      baseURL: preview,
      viewport,
      colorScheme,
    });
    try {
      await page.goto('benchmarks/#durable-recovery');
      await expect(page.locator('#durable-recovery h3')).toBeInViewport();
      await expect(page.locator('.workload table')).toHaveCount(12);
      await expect(page.locator('#refactor-safety li')).toHaveCount(12);
      const link = page.getByRole('link', { name: 'All values as JSON' });
      const response = await page.request.get((await link.getAttribute('href'))!);
      expect(await response.text()).toBe(await readFile(run, 'utf8'));
    } finally {
      await page.close();
    }
  });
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
