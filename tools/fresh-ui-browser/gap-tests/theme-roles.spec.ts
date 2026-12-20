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
const setTheme = (page: Page, name: string, roles: Record<string, string> = {}) =>
  page.evaluate(([name, roles]) => {
    const [theme, flavor] = name.split('/');
    document.documentElement.dataset.theme = theme;
    delete document.documentElement.dataset.flavor;
    if (flavor) document.documentElement.dataset.flavor = flavor;
    for (const [name, value] of Object.entries(roles)) {
      document.documentElement.style.setProperty(name, value);
    }
  }, [name, roles] as const);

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

test('tabs/a-column-starts-on-one-line', async ({ page }) => {
  await setTheme(page, 'brutal', { '--ns-tabs-gap': '-2px', '--ns-deco-marker': '0' });
  const tabs = page.getByRole('tablist', { name: 'Settings' }).getByRole('tab');
  const starts = await tabs.evaluateAll((nodes) =>
    nodes.map((node) => {
      const text = document.createRange();
      text.selectNodeContents(node);
      return [node.getBoundingClientRect().left, text.getBoundingClientRect().left].map(Math.round);
    })
  );
  expect(starts[1]).toEqual(starts[0]);
});

test('tabs/fluent-marks-the-choice-with-a-line', async ({ page }) => {
  await setTheme(page, 'fluent', { '--ns-marker': 'rgb(0, 90, 200)' });
  for (
    const [choice, place, size] of [
      [page.getByRole('tab', { name: 'Overview' }), '50% 100%', /px 3px/],
      [page.getByRole('button', { name: /^All/ }), '50% 100%', /px 3px/],
      [page.getByRole('tab', { name: 'Profile' }), '0px 50%', /^3px /],
    ] as const
  ) {
    await expect(choice).toHaveCSS('background-image', /rgb\(0, 90, 200\)/);
    await expect(choice).toHaveCSS('background-position', new RegExp(`^${place}`));
    await expect(choice).toHaveCSS('background-size', size);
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

test('button/filled-buttons-take-the-hover-colors-of-the-theme', async ({ page }) => {
  await setTheme(page, 'studio/cloud', {
    '--ns-secondary-hover': 'rgb(1, 2, 3)',
    '--ns-secondary-border': 'rgb(4, 5, 6)',
    '--ns-destructive-hover': 'rgb(7, 8, 9)',
  });
  const secondary = page.getByRole('button', { name: 'Duplicate' });
  await secondary.hover();
  await expect(secondary).toHaveCSS('background-color', 'rgb(1, 2, 3)');
  await expect(secondary).toHaveCSS('border-top-color', 'rgb(4, 5, 6)');
  const destructive = page.getByRole('button', { name: 'Delete' });
  await destructive.hover();
  await expect(destructive).toHaveCSS('background-color', 'rgb(7, 8, 9)');
  // NS One keeps its light hover of a secondary button.
  await setTheme(page, 'ns-one', { '--ns-secondary': 'rgb(0, 0, 0)' });
  await secondary.hover();
  await expect(secondary).toHaveCSS('background-color', /0 0 0 \/ 0\.1\)|rgba\(0, 0, 0, 0\.1\)/);
});

test('data-grid/rows-show-their-state-in-every-theme', async ({ page }) => {
  await setTheme(page, 'bloom', {
    '--ns-deco-marker': '0',
    '--ns-table-hover': 'rgb(7, 8, 9)',
    '--ns-selected': 'rgb(10, 11, 12)',
  });
  const rows = page.getByRole('table', { name: 'Latest orders' }).locator('tbody tr');
  await rows.first().hover();
  await expect(rows.first()).toHaveCSS('background-image', /rgb\(7, 8, 9\)/);
  await expect(rows.last()).toHaveCSS('background-color', 'rgb(10, 11, 12)');
  // The bar at the start of a chosen row belongs to themes with a marker.
  await expect(rows.last()).toHaveCSS('box-shadow', / 0px 0px 0px 0px inset$/);
  await setTheme(page, 'bloom', { '--ns-deco-marker': '1' });
  await expect(rows.last()).toHaveCSS('box-shadow', / 2px 0px 0px 0px inset$/);
});

test('data-grid/a-theme-without-a-hover-color', async ({ page }) => {
  await setTheme(page, 'studio/ledger', {
    '--ns-table-hover': '#00000000',
    '--ns-state-hover-opacity': '12',
    '--ns-fg': 'rgb(0, 0, 0)',
    '--ns-table-zebra': 'rgb(4, 5, 6)',
  });
  const rows = page.getByRole('table', { name: 'Latest orders' }).locator('tbody tr');
  // The first row opens an order, the second one only shows it. The stripe stays below the tint.
  await rows.first().hover();
  await expect(rows.first()).toHaveCSS('background-image', /0 0 0 \/ 0\.096\)/);
  await rows.nth(1).hover();
  await expect(rows.nth(1)).toHaveCSS('background-image', /0 0 0 \/ 0\.06\)/);
  await expect(rows.nth(1)).toHaveCSS('background-color', 'rgb(4, 5, 6)');
  const item = page.getByRole('region', { name: 'Items', exact: true }).locator('tbody tr').first();
  await item.hover();
  expect(await item.evaluate((row) => getComputedStyle(row).getPropertyValue('--ns-table-tint')))
    .toContain('0.5%');
  // Playful tints with the color of its focus ring.
  await setTheme(page, 'studio/playful', { '--ns-ring': 'rgb(0, 0, 255)' });
  await rows.first().hover();
  await expect(rows.first()).toHaveCSS('background-image', /0 0 1 \/ 0\.24\)/);
  await rows.nth(1).hover();
  await expect(rows.nth(1)).toHaveCSS('background-image', /0 0 1 \/ 0\.18\)/);
});

test('data-grid/lines-between-columns-fill-the-row', async ({ page }) => {
  test.skip(page.viewportSize()!.width < 900, 'A narrow grid has no columns.');
  await setTheme(page, 'studio/signal', {
    '--ns-table-cell-rule-width': '1px',
    '--ns-table-cell-rule': 'rgb(1, 2, 3)',
  });
  const row = page.getByRole('table', { name: 'Latest orders' }).locator('tbody tr').nth(1);
  const cells = row.locator('> *');
  await expect(cells.first()).toHaveCSS('border-right-color', 'rgb(1, 2, 3)');
  await expect(cells.first()).toHaveCSS('border-right-width', '1px');
  await expect(cells.last()).toHaveCSS('border-right-width', '0px');
  const [line, whole, next] = await Promise.all(
    [cells.first(), row, cells.nth(1)].map((part) => part.boundingBox()),
  );
  expect(Math.round(line!.height)).toBe(Math.round(whole!.height));
  expect(Math.round(line!.x + line!.width)).toBe(Math.round(next!.x));
});

test('tables/lines-and-choices-stay-with-forced-colors', async ({ page }) => {
  await setTheme(page, 'cupertino', { '--ns-border-width': '1px' });
  const grid = page.getByRole('table', { name: 'Latest orders' }).locator('tbody tr');
  await expect(grid.first()).toHaveCSS('border-bottom-width', '0px');
  await page.emulateMedia({ forcedColors: 'active' });
  await expect(grid.first()).toHaveCSS('border-bottom-width', '1px');
  await expect(grid.last()).toHaveCSS('outline-style', 'solid');
  for (
    const [choice, other] of [
      [page.getByRole('tab', { name: 'Overview' }), page.getByRole('tab', { name: 'Orders' })],
      [page.getByRole('button', { name: /^All/ }), page.getByRole('button', { name: /^Paid/ })],
    ]
  ) {
    const [a, b] = await Promise.all(
      [choice, other].map((part) =>
        part.evaluate((node) => getComputedStyle(node).backgroundColor)
      ),
    );
    expect(a).not.toBe(b);
  }
});

test('responsive-table/a-short-list-keeps-its-columns', async ({ page }) => {
  await setTheme(page, 'cupertino');
  await page.setViewportSize({ width: 360, height: 900 });
  const cards = page.getByRole('region', { name: 'Items', exact: true });
  await expect(cards.locator('thead')).toBeHidden();
  const list = page.getByRole('region', { name: 'Ranking' });
  await expect(list.locator('thead')).toBeVisible();
  const [name, total] = await Promise.all(
    [0, 1].map((index) => list.locator('tbody tr').first().locator('td').nth(index).boundingBox()),
  );
  expect(total!.y).toBe(name!.y);
  expect(total!.x).toBeGreaterThan(name!.x);
});

test('card/a-title-stands-in-the-middle-of-its-action', async ({ page }) => {
  const header = page.getByRole('region', { name: 'Card' }).locator('.ns-card__header');
  const middles = await header.locator('.ns-card__title, .ns-card__action').evaluateAll((nodes) =>
    nodes.map((node) => node.getBoundingClientRect()).map((box) => box.top + box.height / 2)
  );
  expect(Math.abs(middles[0] - middles[1])).toBeLessThanOrEqual(0.5);
});

test('tables/playful-has-rows-on-a-tinted-ground', async ({ page }) => {
  await setTheme(page, 'studio/playful', {
    '--ns-studio-table-bg': 'rgb(4, 5, 6)',
    '--ns-card-bg': 'rgb(1, 2, 3)',
  });
  await expect(page.locator('.ns-card.ns-data-table')).toHaveCSS(
    'background-color',
    'rgb(4, 5, 6)',
  );
  await expect(
    page.getByRole('region', { name: 'Items', exact: true }).locator('.ns-responsive-table'),
  )
    .toHaveCSS('background-color', 'rgb(4, 5, 6)');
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

test('local colors for badges and quiet buttons', async ({ page }) => {
  await setTheme(page, 'ns-one', { '--ns-success-text': 'rgb(1, 2, 3)' });
  const area = page.getByRole('region', { name: 'Local colors' });
  await expect(area.getByText('Paid in full')).toHaveCSS('color', 'rgb(1, 2, 3)');
  await area.evaluate((node) => {
    node.style.setProperty('--ns-button-quiet-hover', 'rgb(4, 5, 6)');
    node.style.setProperty('--ns-button-quiet-active', 'rgb(7, 8, 9)');
  });
  for (const theme of ['studio/workshop', 'studio/utility']) {
    await setTheme(page, theme);
    for (const button of await area.getByRole('button').all()) {
      await button.hover();
      await expect(button).toHaveCSS('background-color', 'rgb(4, 5, 6)');
      await page.mouse.down();
      await expect(button).toHaveCSS('background-color', 'rgb(7, 8, 9)');
      await page.mouse.up();
    }
  }
});

test('menu and sidebar keep keyboard focus visible on hover without ring dimensions', async ({ page }) => {
  await setTheme(page, 'ns-one', {
    '--ns-focus-ring-width': 'initial',
    '--ns-focus-ring-offset': 'initial',
    '--ns-ring': 'rgb(8, 70, 220)',
  });
  const area = page.getByRole('region', { name: 'Local colors' });
  // The menu and sidebar normally live on separate pages. Test their shared rules on one surface.
  await area.evaluate((node) => {
    for (const name of ['ns-menu-items__item', 'ns-dashboard__nav-item']) {
      const button = document.createElement('button');
      button.className = name;
      button.textContent = name;
      node.append(button);
    }
  });
  await area.getByRole('button', { name: 'Download' }).focus();
  for (
    const [name, offset] of [
      ['ns-menu-items__item', '-2px'],
      ['ns-dashboard__nav-item', '2px'],
    ]
  ) {
    await page.keyboard.press('Tab');
    const item = area.getByRole('button', { name });
    await expect(item).toBeFocused();
    await item.hover();
    await expect(item).toHaveCSS('outline-style', 'solid');
    await expect(item).toHaveCSS('outline-color', 'rgb(8, 70, 220)');
    await expect(item).toHaveCSS('outline-width', '2px');
    await expect(item).toHaveCSS('outline-offset', offset);
  }
});
