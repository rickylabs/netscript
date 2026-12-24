import { AxeBuilder } from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { contrast } from './documentation-checks.ts';

const port = Number(process.env.DOCS_BROWSER_PORT || 4179) + 1;
const baseURL = process.env.DOCUMENTATION_BASE_URL ||
  `http://127.0.0.1:${port}/netscript/next/`;
test.use({ baseURL, hasTouch: true });

async function fits(page: Page, width: number) {
  await page.setViewportSize({ width, height: 960 });
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  if (width <= 390) {
    // On a phone the title of a panel, its choices and its drawing stand under each other.
    const duel = page.locator('.duel');
    const [title, tools, drawing] = await Promise.all(
      ['.top > :first-child', '.top > :last-child', '.drawing'].map((part) =>
        duel.locator(part).first().boundingBox()
      ),
    );
    expect(title!.y + title!.height).toBeLessThanOrEqual(tools!.y + 1);
    expect(tools!.y + tools!.height).toBeLessThanOrEqual(drawing!.y + 1);
    expect(tools!.x + tools!.width).toBeLessThanOrEqual(width);
  }
}
test('the controls stay under the header and comparison values clear the bars', async ({ page }) => {
  const phone = page.viewportSize()!.width < 768;
  await page.goto('benchmarks/');
  await expect(page.locator('.dashboard[data-ready]')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const duel = page.locator('.duel');
  for (const width of phone ? [390, 320] : [1024, 1440]) {
    await page.setViewportSize({ width, height: 960 });
    await duel.evaluate((panel) => scrollTo(0, panel.getBoundingClientRect().top + scrollY + 40));
    const bounds = await duel.evaluate((panel) => {
      const box = (el: Element) => el.getBoundingClientRect();
      const controls = box(document.querySelector('.controls')!);
      const root = document.documentElement;
      return {
        header: box(document.querySelector('header')!).bottom,
        top: controls.top,
        left: controls.left,
        right: controls.right,
        panel: box(panel).toJSON() as DOMRect,
        overflow: root.scrollWidth - root.clientWidth,
      };
    });
    expect(bounds.panel.top).toBeLessThan(0);
    expect(bounds.overflow).toBe(0);
    // A small screen keeps its height for the charts, so the controls scroll away there.
    if (width < 1240) expect(bounds.top).toBeLessThan(0);
    else {
      expect(Math.abs(bounds.top - bounds.header)).toBeLessThanOrEqual(1);
      expect(bounds.left).toBeLessThanOrEqual(bounds.panel.left);
      expect(bounds.right).toBeGreaterThanOrEqual(bounds.panel.right);
    }
    const pairs = duel.locator('.pair');
    await expect(pairs).toHaveCount(8);
    const overlaps = await pairs.evaluateAll((rows) =>
      rows.filter((row) => {
        const [left, firstBar, , secondBar, right] = Array.from(row.children);
        return left.scrollWidth > left.clientWidth || right.scrollWidth > right.clientWidth ||
          left.getBoundingClientRect().right > firstBar.getBoundingClientRect().left ||
          right.getBoundingClientRect().left < secondBar.getBoundingClientRect().right;
      }).map((row) => row.textContent)
    );
    expect(overlaps).toEqual([]);
  }
  // The border of a choice, the words of a switch and the line under the pressed one.
  const colors = await page.evaluate(() => {
    const style = (selector: string, part?: string) =>
      getComputedStyle(document.querySelector(selector)!, part);
    const ground = style('body').backgroundColor;
    const pressed = '.controls .switch button[aria-pressed=true]';
    return [
      [style('.controls select').borderTopColor, ground],
      [style(pressed, '::after').backgroundColor, ground],
      [style('.controls .switch button[aria-pressed=false]').color, ground],
      [style(pressed).color, ground],
    ] as [string, string][];
  });
  const [border, line, ...words] = await contrast(page, colors);
  expect(border).toBeGreaterThanOrEqual(3);
  expect(line).toBeGreaterThanOrEqual(3);
  for (const word of words) expect(word).toBeGreaterThanOrEqual(4.5);
});

test('traffic replays at normal and quarter speed', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('benchmarks/');
  const lane = page.locator('.hero .playing [data-part=lane]').first();
  await page.getByRole('button', { name: 'Replay', exact: true }).click();
  await expect(lane).toHaveCSS('animation-duration', '1s');
  await page.getByRole('button', { name: 'Replay at ¼ speed' }).click();
  await expect(lane).toHaveCSS('animation-duration', '4s');
});

test('the dashboard fits the viewport and exposes the measured values', async ({ page }, info) => {
  const phone = page.viewportSize()!.width < 768;
  await page.goto('benchmarks/');
  await expect(page.locator('.dashboard[data-ready]')).toBeVisible();
  const folder = process.env.DOCS_BENCHMARK_SCREENSHOTS;
  for (const width of phone ? [390] : [1024, 1440]) {
    await fits(page, width);
    if (folder) {
      await page.screenshot({
        path: folder + '/' + info.project.use.colorScheme + '-' + width + '.png',
        fullPage: true,
      });
    }
  }
  await expect(page.locator('figure[data-status=ready]')).toHaveCount(15);
  await expect(page.locator('.matrix tbody tr')).toHaveCount(11);
  await expect(page.locator('.hero big').first()).toHaveText('4,616');
  await expect(page.locator('.axes strong')).toHaveText([
    '1,069',
    '30.1 ms',
    '4 MiB',
    '32.1 MiB',
    '511 ms',
    '153 MB',
  ]);
  await page.locator('.runtime select').selectOption('Deno');
  await expect(page.locator('.axes strong').first()).toHaveText('1,007');
  if (phone) {
    await page.locator('.matrix select').selectOption({ label: 'Outbox' });
    await expect(page.locator('.matrix thead [data-feature]')).toHaveText('Outbox');
  }
  const slider = page.locator('[data-chart=scatter] input[data-part=keys]');
  await slider.press('ArrowRight');
  await expect(page.locator('[data-chart=scatter] [data-part=readout]')).toBeVisible();
  await slider.press('Escape');
  await expect(page.locator('[data-chart=scatter] [data-part=readout]')).toHaveCount(0);
  await page.evaluate(() => scrollTo(0, 0));
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(
    violations.map((v) => [v.id, v.nodes.slice(0, 3).map((n) => [n.target, n.failureSummary])]),
  ).toEqual([]);
  await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' });
  expect(await page.locator('article').evaluate((e) => e.getAnimations({ subtree: true }).length))
    .toBe(0);
  await fits(page, 320);
});

test('one selection drives charts, browser history, filters and share links', async ({ page, context }) => {
  const phone = page.viewportSize()!.width < 768;
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('benchmarks/?vs=rails&mode=batteries&cpu=2&group=all');
  const duel = page.locator('.duel');
  await expect(duel.locator('strong').first()).toHaveText('NetScript-next vs. Rails');
  await page.locator('.hero li').filter({ hasText: 'Gin + GORM' }).click();
  await expect(page).toHaveURL(/vs=go-gin-gorm/);
  await expect(duel.locator('select')).toHaveValue('go-gin-gorm');
  await expect(page.getByText(/averaged 7,813/)).toBeVisible();
  await duel.getByRole('button', { name: 'Change' }).click();
  await expect(duel.locator('.pair').first()).toContainText('%');
  await duel.locator('select').selectOption('nestjs');
  await expect(page.locator('[data-chart=radar] [data-part=legend]')).toContainText('NestJS');
  await page.getByRole('region', { name: 'Cache requests' }).getByRole('button', { name: 'NestJS' })
    .click();
  await expect(page.getByText('No cache counts for this stack')).toBeVisible();
  await page.locator('[data-chart=scatter] [data-part=point]').first().click({ force: true });
  await expect(page).toHaveURL(/vs=go-gin-gorm/);
  await page.locator('[data-form=ring] li').nth(1).click();
  await expect(page.locator('[data-form=ring] [data-part=centre]')).toContainText('PostgreSQL');
  await page.getByRole('button', { name: '50 req/s' }).click();
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  const percentile = page.getByRole('group', { name: 'Percentile' });
  const list = page.locator('.heat tbody tr').filter({ hasText: 'NetScript-next' }).locator('td')
    .first();
  await expect(percentile.getByRole('button', { name: 'p99' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(list).toHaveText('25');
  await percentile.getByRole('button', { name: 'p95' }).click();
  await expect(list).toHaveText('14');
  await percentile.getByRole('button', { name: 'p50' }).click();
  await expect(list).toHaveText('9.1');
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  await expect(page.locator('[data-chart=rows][data-form=share]')).toBeVisible();
  const controls = page.locator('.controls');
  await controls.getByRole('button', { name: '1 vCPU' }).click();
  await controls.getByLabel('Rival').selectOption('axum-seaorm');
  await expect(page.getByText(/No 2-vCPU warm-up sample/)).toBeAttached();
  await controls.getByRole('button', { name: 'Database only' }).click();
  await controls.getByLabel('Stack group').selectOption({ label: 'TypeScript' });
  await expect(page).toHaveURL(/cpu=1&mode=raw&group=typescript/);
  await expect(page.locator('.hero big').first()).toHaveText('6,050');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await controls.getByRole('button', { name: 'Copy link' }).click();
  await expect(controls.getByText('Copied')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(page.url());
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
  await controls.locator('.copy').click();
  await expect(controls.locator('input')).toHaveValue(page.url());
  await page.reload();
  await expect(page.locator('.hero big').first()).toHaveText('6,050');
  if (phone) await fits(page, 390);
  expect(errors).toEqual([]);
});
for (const javaScriptEnabled of [false, true]) {
  test.describe(javaScriptEnabled ? 'Hydrated' : 'Static', () => {
    test.use({ javaScriptEnabled });
    test('every value table opens and closes by keyboard and touch', async ({ page }) => {
      await page.goto('benchmarks/');
      if (javaScriptEnabled) await expect(page.locator('.dashboard[data-ready]')).toBeVisible();
      const tables = page.locator('.panel > details');
      await expect(tables).toHaveCount(24);
      for (const details of await tables.all()) {
        const summary = details.locator('summary');
        await summary.press('Enter');
        await expect(details.locator('table')).toBeVisible();
        await summary.press('Space');
        await expect(details.locator('table')).toBeHidden();
      }
      const first = tables.first();
      await first.locator('summary').tap();
      await expect(first.locator('table')).toBeVisible();
      await page.setViewportSize({ width: 320, height: 800 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    });
  });
}
