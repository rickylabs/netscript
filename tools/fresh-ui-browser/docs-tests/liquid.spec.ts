import { expect, test } from '@playwright/test';

test('Liquid shows one revenue trend above three figures', async ({ page }, info) => {
  await page.goto('assets/fresh-ui/preview/?component=overview&theme=liquid');
  const root = page.locator('html');
  await expect(root).toHaveAttribute('data-preview-ready', 'overview');
  await expect(root).toHaveAttribute('data-component-style', 'style-liquid');
  const grid = page.locator('.ns-stats-grid').first();
  const plot = grid.locator('[data-chart=trend]:visible');
  await expect(plot).toHaveCount(1);
  await expect(plot.locator('[data-part=under]')).toBeVisible();
  await expect(plot).toHaveCSS('height', '96px');
  await expect(plot.locator('[data-part=dot]')).toBeHidden();
  const [headline, orders, average, refunds] = await grid.locator('.ns-stats-grid__card')
    .evaluateAll((cards) => cards.map((card) => card.getBoundingClientRect().toJSON()));
  expect(headline.bottom).toBeLessThan(orders.top);
  expect(orders.top).toBe(average.top);
  expect(average.top).toBe(refunds.top);
  expect(headline.left).toBe(orders.left);
  expect(headline.right).toBeCloseTo(refunds.right, 0);
  await page.screenshot({ path: info.outputPath('liquid-overview.png'), fullPage: true });
});

test('Liquid keeps the inspector and all order filters within reach', async ({ page }, info) => {
  const phone = info.project.use.viewport!.width === 390;
  await page.goto('assets/fresh-ui/preview/?component=orders&theme=liquid');
  await expect(page.locator('html')).toHaveAttribute('data-preview-ready', 'orders');
  await page.getByRole('checkbox', { name: 'Select SO-10480' }).press('Space');
  const editor = page.getByRole('form', { name: 'Edit order SO-10480' });
  const bar = page.getByRole('group', { name: 'Shortcuts for SO-10480' });
  await expect(bar.locator('[data-part=count]')).toHaveText('1 selected');
  await expect(bar).toHaveCSS('position', phone ? 'static' : 'sticky');
  await expect(editor.locator(':scope > .ns-card')).toHaveCSS('backdrop-filter', /blur\(/);
  await expect(editor.locator('legend').first()).toHaveCSS('text-transform', 'uppercase');
  await expect(editor.locator('.ns-switch__track').first()).toHaveCSS('width', '46px');
  const tracking = editor.getByRole('textbox', { name: 'Tracking number' });
  await bar.getByRole('button', { name: 'Edit tracking number' }).press('Enter');
  await expect(tracking).toBeFocused();
  await expect(tracking).toHaveCSS('outline-width', '2px');
  const heading = (await editor.getByRole('heading', { name: 'Order SO-10480' }).boundingBox())!;
  const price = (await editor.locator('.shop-editor-status strong').boundingBox())!;
  expect(price.x).toBeCloseTo(heading.x, 0);
  await page.screenshot({ path: info.outputPath('liquid-orders.png'), fullPage: true });

  for (const width of phone ? [390, 320] : [1280, 1216, 1440, 1100]) {
    await page.setViewportSize({ width, height: 960 });
    const list = (await page.locator('.shop-orders').boundingBox())!;
    const form = (await editor.boundingBox())!;
    if (width >= 1216) {
      expect(form.x).toBeGreaterThan(list.x + list.width);
      const activity =
        (await page.locator('.ns-detail-layout__aside > .shop-widget').boundingBox())!;
      expect(activity.x).toBeCloseTo(form.x, 0);
      expect(activity.y - form.y - form.height).toBeCloseTo(16, 0);
    } else {
      expect(form.y).toBeGreaterThan(list.y + list.height);
    }
    const filters = page.locator('.shop-tools .ns-toggle-group');
    const buttons = filters.locator('.ns-toggle');
    await expect(buttons).toHaveCount(6);
    const track = (await filters.boundingBox())!;
    for (const button of await buttons.all()) {
      const rect = (await button.boundingBox())!;
      expect(rect.x).toBeGreaterThanOrEqual(track.x);
      expect(rect.x + rect.width).toBeLessThanOrEqual(track.x + track.width);
      if (phone) expect(rect.height).toBeGreaterThanOrEqual(44);
    }
    const warning = (await page.locator('.ns-alert[data-variant=warning]').boundingBox())!;
    expect(warning.y + warning.height).toBeLessThan(track.y);
    if (phone) {
      const note = editor.getByRole('textbox', { name: 'Internal note' });
      const field = (await note.boundingBox())!;
      const label = (await editor.locator('label[for=note]').boundingBox())!;
      expect(field.y).toBeGreaterThanOrEqual(label.y + label.height);
      expect(field.height).toBeGreaterThanOrEqual(80);
      expect(await note.evaluate((el) => getComputedStyle(el, '::placeholder').textAlign)).toBe(
        'start',
      );
      await expect(note).toHaveCSS('resize', 'vertical');
      const action = (await page.getByRole('button', { name: 'Review orders' }).boundingBox())!;
      const copy = (await page.locator('.ns-alert[data-variant=warning] .ns-alert__description')
        .boundingBox())!;
      expect(action.x).toBeCloseTo(copy.x, 0);
      expect(action.y - copy.y - copy.height).toBeLessThanOrEqual(4);

      const activity =
        (await page.locator('.ns-detail-layout__aside > .shop-widget').boundingBox())!;
      const surface = (await bar.boundingBox())!;
      expect(surface.y).toBeGreaterThan(activity.y + activity.height);
      const main = (await bar.getByRole('button', { name: 'Add a note' }).boundingBox())!;
      for (const button of await bar.getByRole('button').all()) {
        const box = (await button.boundingBox())!;
        expect(box.y).toBeCloseTo(main.y, 0);
        expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
        expect(box.x + box.width).toBeLessThanOrEqual(surface.x + surface.width);
      }
      if (width === 390) expect(surface.height).toBeLessThanOrEqual(56);
    } else {
      expect(warning.height).toBeLessThan(72);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
  await page.getByRole('checkbox', { name: 'Select SO-10482' }).check();
  await expect(editor).toHaveCount(0);
  await expect(bar).toHaveCount(0);
});

test('Liquid keeps the same switch colors in the inspector and on standalone controls', async ({ page }) => {
  const token = (role: string) =>
    page.evaluate((name) => {
      const probe = document.createElement('span');
      probe.style.color = 'var(--ns-' + name + ')';
      document.body.append(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    }, role);
  await page.goto('assets/fresh-ui/preview/?component=orders&theme=liquid');
  await expect(page.locator('html')).toHaveAttribute('data-preview-ready', 'orders');
  await page.getByRole('checkbox', { name: 'Select SO-10480' }).check();
  const on = await token('liquid-switch-on-track');
  const off = await token('material-track');
  const track = page.locator('.ns-switch__track').first();
  const control = page.getByRole('switch').first();
  await expect(track).toHaveCSS('background-color', on);
  await control.press('Space');
  await expect(track).toHaveCSS('background-color', off);
  await expect(track.locator('.ns-switch__thumb')).toHaveCSS(
    'background-color',
    await token('switch-thumb'),
  );

  const shipped = page.locator('.shop-editor-status .ns-badge');
  await expect(shipped).toHaveCSS('height', '24px');
  await expect(shipped).toHaveCSS('color', await token('liquid-status-shipped-fg'));
  const dot = shipped.locator('[data-part=dot]');
  await expect(dot).toBeVisible();
  await expect(dot).toHaveCSS('width', '7px');
  await expect(page.locator('.shop-tools .ns-toggle[data-selected=true]')).toHaveCSS(
    'box-shadow',
    /0px 0px 0px 1px inset/,
  );
  const warning = page.locator('.ns-alert[data-variant=warning]');
  await expect(warning).toHaveCSS('background-color', await token('warning-subtle'));
  await expect(warning.locator('.ns-alert__icon')).toHaveCSS(
    'color',
    await token('liquid-warning-text'),
  );
  await page.goto('assets/fresh-ui/preview/?component=components&theme=liquid');
  await expect(page.locator('html')).toHaveAttribute('data-preview-ready', 'components');
  const standalone = page.locator('.ns-switch:checked + .ns-switch__track');
  await expect(standalone.first()).toBeVisible();
  for (const item of await standalone.all()) await expect(item).toHaveCSS('background-color', on);
});
