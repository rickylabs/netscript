import { AxeBuilder } from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

const port = Number(process.env.DOCS_BROWSER_PORT || 4179) + 1;
const baseURL = process.env.DOCUMENTATION_BASE_URL ||
  `http://127.0.0.1:${port}/netscript/next/preview/`;
test.use({ baseURL, hasTouch: true });

async function fits(page: Page, width: number) {
  await page.setViewportSize({ width, height: 960 });
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  if (width <= 390) {
    const top = page.locator('.duel .top');
    const boxes = await top.locator(':scope > *').evaluateAll((nodes) =>
      nodes.map((n) => n.getBoundingClientRect().toJSON())
    );
    expect(boxes).toHaveLength(3);
    expect(boxes[0].bottom).toBeLessThanOrEqual(boxes[1].top);
    expect(boxes[1].bottom).toBeLessThanOrEqual(boxes[2].top);
    expect(boxes[2].right).toBeLessThan(width);
  }
}
test('sticky controls cover panel shadows and comparison values clear the bars', async ({ page }) => {
  const phone = page.viewportSize()!.width < 768;
  await page.goto('benchmarks/');
  await expect(page.locator('.dashboard[data-ready]')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const duel = page.locator('.duel');
  for (const width of phone ? [390, 320] : [1024, 1440]) {
    await page.setViewportSize({ width, height: 960 });
    await duel.evaluate((panel) => scrollTo(0, panel.getBoundingClientRect().top + scrollY + 40));
    const bounds = await duel.evaluate((panel) => {
      const controls = document.querySelector('.controls')!.getBoundingClientRect();
      const box = panel.getBoundingClientRect();
      const root = document.documentElement;
      return {
        top: controls.top,
        left: controls.left,
        right: controls.right,
        panelTop: box.top,
        shadowLeft: box.left - 5,
        panelRight: box.right,
        overflow: root.scrollWidth - root.clientWidth,
      };
    });
    expect(bounds.top).toBe(0);
    expect(bounds.panelTop).toBeLessThan(0);
    expect(bounds.left).toBeLessThanOrEqual(bounds.shadowLeft);
    expect(bounds.right).toBeGreaterThanOrEqual(bounds.panelRight);
    expect(bounds.overflow).toBe(0);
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
  const controlRatios = await page.evaluate(() => {
    const ctx = document.createElement('canvas').getContext('2d')!;
    const rgb = (value: string) => {
      ctx.fillStyle = value;
      ctx.fillRect(0, 0, 1, 1);
      return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
    };
    const lum = (c: number[]) =>
      c.map((v) => v / 255).map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
        .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0.05);
    const ratio = (a: string, b: string) => {
      const [x, y] = [lum(rgb(a)), lum(rgb(b))];
      return Math.max(x / y, y / x);
    };
    const bg = getComputedStyle(document.documentElement).backgroundColor;
    const select = getComputedStyle(document.querySelector('.controls .picker select')!);
    const pressed = getComputedStyle(
      document.querySelector('.controls .switch button[aria-pressed=true]')!,
    );
    const track = getComputedStyle(document.querySelector('.controls .switch')!).backgroundColor;
    return {
      selectBorder: ratio(select.borderTopColor, bg),
      pressedBorder: ratio(pressed.borderTopColor, track),
    };
  });
  expect(controlRatios.selectBorder).toBeGreaterThanOrEqual(3);
  expect(controlRatios.pressedBorder).toBeGreaterThanOrEqual(3);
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
    await page.locator('.matrix select').selectOption('Outbox');
    await expect(page.locator('.matrix thead [data-feature]')).toHaveText('Outbox');
    await page.locator('.duel').evaluate((el) =>
      scrollTo(0, el.getBoundingClientRect().top + scrollY - 220)
    );
    await expect(page.locator('.compact')).toBeVisible();
    if (folder) {
      await page.screenshot({
        path: folder + '/' + info.project.use.colorScheme + '-sticky-phone.png',
      });
    }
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
  if (phone) await page.getByRole('button', { name: 'Filters' }).click();
  const controls = page.locator('.controls');
  await controls.getByRole('button', { name: '1 vCPU' }).click();
  await controls.locator('select').selectOption('axum-seaorm');
  await expect(page.getByText(/No 2-vCPU warm-up sample/)).toBeAttached();
  await controls.getByRole('button', { name: 'Database only' }).click();
  await controls.getByRole('button', { name: 'TypeScript' }).click();
  await expect(page).toHaveURL(/cpu=1&mode=raw&group=typescript/);
  await expect(page.locator('.hero big').first()).toHaveText('6,050');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await controls.getByRole('button', { name: 'Copy comparison link' }).click();
  await expect(controls.getByText('Copied')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(page.url());
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
  await controls.locator('.bottom button').click();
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
