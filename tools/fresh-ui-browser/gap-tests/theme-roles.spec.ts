import { AxeBuilder } from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

test.beforeEach(async ({ page }, info) => {
  await page.goto(
    `/theme-roles?scheme=${info.project.use.colorScheme === 'dark' ? 'dark' : 'light'}`,
  );
  await expect(page.getByRole('heading', { name: 'Theme roles' })).toBeVisible();
});

/** Gives the page another theme, with the roles that matter for the test. */
const setTheme = (page: Page, theme: string, roles: Record<string, string> = {}) =>
  page.evaluate(([theme, roles]) => {
    document.documentElement.dataset.theme = theme;
    delete document.documentElement.dataset.flavor;
    for (const [name, value] of Object.entries(roles)) {
      document.documentElement.style.setProperty(name, value);
    }
  }, [theme, roles] as const);

test('tabs/a-thick-line-keeps-the-height-of-the-row', async ({ page }) => {
  await setTheme(page, 'cupertino', {
    '--ns-deco-marker': '0',
    '--ns-tabs-idle-stroke': '1px',
    '--ns-tabs-sel-box': '3px',
    '--ns-tabs-sel-bottom': '3px',
    '--ns-tabs-sel-border': 'rgb(200, 0, 0)',
  });
  for (
    const [row, item] of [
      [
        page.getByRole('tablist', { name: 'Sections' }),
        page.getByRole('tab', { name: 'Orders' }),
      ],
      [
        page.getByRole('toolbar', { name: 'Status' }),
        page.getByRole('button', { name: /^Awaiting payment/ }),
      ],
    ]
  ) {
    const heights = () =>
      Promise.all([row, item].map(async (part) => (await part.boundingBox())!.height));
    const before = await heights();
    await item.click();
    await expect(item).toHaveCSS('border-top-color', 'rgb(200, 0, 0)');
    await expect(item).toHaveCSS('box-shadow', /rgb\(200, 0, 0\) 0px 0px 0px 2px inset/);
    expect(await heights()).toEqual(before);
  }
});

test('toggle-group/a-joined-row-scrolls-in-a-narrow-place', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 900 });
  const row = page.getByRole('toolbar', { name: 'Status' });
  expect(await row.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  const last = row.getByRole('button', { name: /^Shipped/ });
  await last.focus();
  const [frame, item] = await Promise.all([row.boundingBox(), last.boundingBox()]);
  expect(item!.x).toBeGreaterThanOrEqual(frame!.x);
  expect(item!.x + item!.width).toBeLessThanOrEqual(frame!.x + frame!.width + 0.5);
});

test('tables/rows-take-distance-and-corners-from-the-theme', async ({ page }) => {
  await setTheme(page, 'bloom', {
    '--ns-table-row-gap': '6px',
    '--ns-table-row-radius': '10px',
    '--ns-table-row-bg': 'rgb(1, 2, 3)',
    '--ns-table-zebra': 'rgb(4, 5, 6)',
  });
  for (
    const rows of [
      page.getByRole('region', { name: 'Orders', exact: true }).locator(
        '[data-part=row]:not([data-type=header])',
      ),
      page.getByRole('region', { name: 'Items', exact: true }).locator(
        '.ns-responsive-table__body > .ns-responsive-table__row',
      ),
    ]
  ) {
    await expect(rows).toHaveCount(3);
    const boxes = await rows.evaluateAll((nodes) =>
      nodes.map((node) => node.getBoundingClientRect()).map(({ top, bottom }) => [top, bottom])
    );
    expect(Math.round(boxes[1][0] - boxes[0][1])).toBe(6);
    expect(Math.round(boxes[2][0] - boxes[1][1])).toBe(6);
  }
});

test('data-grid/the-header-of-numbers-stands-above-them', async ({ page }) => {
  test.skip(page.viewportSize()!.width < 700, 'On a phone each cell has its own label.');
  const grid = page.getByRole('table', { name: 'Latest orders' });
  const ends = await grid.locator('[data-variant=num]').evaluateAll((cells) =>
    cells.map((cell) => {
      const text = document.createRange();
      text.selectNodeContents(cell);
      return Math.round(Math.max(...[...text.getClientRects()].map((box) => box.right)));
    })
  );
  expect(ends).toHaveLength(4);
  expect(new Set(ends).size).toBe(1);
});

test('data-grid/rows-show-their-state-in-every-theme', async ({ page }) => {
  await setTheme(page, 'bloom', {
    '--ns-deco-marker': '0',
    '--ns-table-hover': 'rgb(7, 8, 9)',
    '--ns-selected': 'rgb(10, 11, 12)',
  });
  const rows = page.getByRole('table', { name: 'Latest orders' }).locator('tbody tr');
  await rows.first().hover();
  await expect(rows.first()).toHaveCSS('background-color', 'rgb(7, 8, 9)');
  await expect(rows.last()).toHaveCSS('background-color', 'rgb(10, 11, 12)');
  // The bar at the start of a chosen row belongs to themes with a marker.
  await expect(rows.last()).toHaveCSS('box-shadow', / 0px 0px 0px 0px inset$/);
  await setTheme(page, 'bloom', { '--ns-deco-marker': '1' });
  await expect(rows.last()).toHaveCSS('box-shadow', / 2px 0px 0px 0px inset$/);
});

test('card/one-surface-except-in-studio', async ({ page }) => {
  const footer = page.getByRole('region', { name: 'Card' }).locator('.ns-card__footer');
  await expect(footer).toHaveCSS('border-top-style', 'solid');
  await setTheme(page, 'tonal');
  await expect(footer).toHaveCSS('border-top-width', '0px');
  await expect(footer).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
});

test('theme-roles/accessibility', async ({ page }) => {
  expect((await new AxeBuilder({ page }).include('main').analyze()).violations).toEqual([]);
});
