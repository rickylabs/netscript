import { expect, test } from '@playwright/test';

test.describe('Tactile Orders', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('assets/fresh-ui/preview/?component=orders&theme=tactile');
    await expect(page.locator('html')).toHaveAttribute('data-preview-ready', 'orders');
    await expect(page.locator('html')).toHaveAttribute('data-component-style', 'style-tactile');
    await page.evaluate(() => document.fonts.ready);
  });

  test('a single raised surface holds three trends and the refund limit', async ({ page }) => {
    const figures = page.locator('.shop-page > .ns-stats-grid');
    await expect(figures).toHaveCSS('box-shadow', /18px 18px 44px/);
    const bars = figures.locator('[data-part=blockbars]:visible [data-chart=trend] > [data-fill]');
    await expect(bars).toHaveCount(15);
    for (const bar of await bars.all()) {
      await expect(bar).toBeVisible();
      expect((await bar.boundingBox())!.width).toBeLessThanOrEqual(8);
    }
    const refund = figures.locator('.ns-stats-grid__card').last();
    const ring = refund.locator('[data-part=ticks][inert][aria-hidden=true] [data-form=ring]');
    const meter = ring.locator('[role=meter]');
    await expect(meter).toHaveAttribute('aria-valuenow', '1.8');
    await expect(meter).toHaveAttribute('aria-valuemax', '2.5');
    await expect(meter).toHaveAttribute('aria-valuetext', /72%/);
    await expect(refund.locator('.shop-limit')).toHaveText('Limit 2.5%');
    const reach = meter.locator('[data-part=reach]');
    await expect(reach).toBeVisible();
    expect((await reach.boundingBox())!.height).toBeGreaterThan(72);
    await expect(reach).toHaveCSS('mask-image', /repeating-conic-gradient\(.*15deg/);
    await expect(meter).toHaveCSS('filter', /drop-shadow/);
    const value = refund.locator('[data-part=value]');
    await expect(value).toHaveText('1.8%');
    const label = (await value.boundingBox())!;
    const dial = (await meter.boundingBox())!;
    expect(Math.abs(label.x + label.width / 2 - dial.x - dial.width / 2)).toBeLessThan(2);
    expect(Math.abs(label.y + label.height / 2 - dial.y - dial.height / 2)).toBeLessThan(2);
  });

  test('a pressed key changes depth without moving its hit target', async ({ page }) => {
    const key = page.getByRole('button', { name: 'New order', exact: true });
    const label = key.locator('[data-part=label]');
    await expect(key).toHaveCSS('height', '48px');
    for (const reducedMotion of ['reduce', 'no-preference'] as const) {
      await page.emulateMedia({ reducedMotion });
      await key.hover();
      await expect(key).toHaveCSS('box-shadow', /6px 16px/);
      const box = await key.boundingBox();
      await page.mouse.down();
      try {
        await expect(key).toHaveCSS('box-shadow', /inset/);
        await expect(key).not.toHaveCSS('box-shadow', /6px 16px/);
        expect(await key.boundingBox()).toEqual(box);
        await expect(label).toHaveCSS('translate', reducedMotion === 'reduce' ? 'none' : '1px 1px');
      } finally {
        await page.mouse.move(0, 0);
        await page.mouse.up();
      }
    }
  });

  test(
    'selection, validation and focus stay visible as the table stacks',
    async ({ page }, info) => {
      const filters = page.getByRole('toolbar', { name: 'Order status' });
      await expect(filters.getByRole('button')).toHaveCount(6);
      await expect(filters.locator('[aria-pressed=true]')).toHaveCSS('box-shadow', /inset/);
      await expect(filters.locator('[aria-pressed=false]').first()).not.toHaveCSS(
        'box-shadow',
        /inset/,
      );
      const checkbox = page.getByRole('checkbox', { name: 'Select SO-10480' });
      const cells = page.locator('tbody tr').filter({ has: checkbox }).locator('td');
      // A selection shadow on tr::before would add an anonymous cell and shift all six columns.
      const columns = () =>
        cells.evaluateAll((items) =>
          items.map((cell) => {
            const { x, width } = cell.getBoundingClientRect();
            return { x, width };
          })
        );
      const colors = () =>
        cells.evaluateAll((items) => items.map((cell) => getComputedStyle(cell).color));
      const rest = await colors();
      const before = await columns();
      expect(before).toHaveLength(6);
      await checkbox.press('Space');
      const row = page.locator('tbody tr[data-state=selected]');
      await expect(row).toBeVisible();
      expect(await columns()).toEqual(before);
      const selected = await colors();
      expect(selected[1]).not.toEqual(rest[1]);
      expect(selected.slice(2)).toEqual(rest.slice(2));
      const highlight = row.locator('.ns-responsive-table__cell-value').first();
      const field = page.locator('#tracking');
      await field.focus();
      await expect(field).toHaveCSS('height', '52px');
      await expect(field).toHaveCSS('box-shadow', /inset/);
      await expect(field).toHaveCSS('outline-offset', '2px');
      await expect(field).toHaveCSS('outline-width', '2px');
      const indicator = page.locator('.ns-field__control:has(> #discount)');
      const light = () => indicator.evaluate((el) => getComputedStyle(el, '::after').boxShadow);
      expect(await light()).toContain('10px');
      await page.screenshot({ path: info.outputPath('tactile-orders.png'), fullPage: true });
      const phone = info.project.use.viewport!.width === 390;
      if (!phone) {
        const buttons = filters.getByRole('button');
        const first = (await buttons.first().boundingBox())!;
        expect(first.width).toBeLessThan(144);
        expect((await buttons.last().boundingBox())!.y).toBe(first.y);
      }
      for (const width of phone ? [390, 320] : [1440, 1280, 1100, 1025, 1024, 800]) {
        await page.setViewportSize({ width, height: 900 });
        expect(await highlight.evaluate((el) => getComputedStyle(el, '::before').boxShadow))
          .toContain(
            'inset',
          );
        expect(await highlight.evaluate((el) => getComputedStyle(el, '::after').width)).toBe('4px');
        if (phone) {
          const keys = page.locator('.ns-pagination__key:visible');
          const boxes = await keys.evaluateAll((links) =>
            links.map((key) => {
              const { width, height, y } = key.getBoundingClientRect();
              return { width, height, y };
            })
          );
          expect(boxes).toHaveLength(width === 320 ? 5 : 6);
          for (const box of boxes) expect(box).toEqual({ width: 44, height: 44, y: boxes[0].y });
        }
        if (width >= 800) {
          const mark = row.locator('.ns-checkbox__indicator');
          const edge = await highlight.evaluate((el) => {
            const style = getComputedStyle(el, '::after');
            return parseFloat(style.insetInlineStart) + parseFloat(style.width);
          });
          expect((await mark.boundingBox())!.x - (await row.boundingBox())!.x - edge)
            .toBeGreaterThanOrEqual(4);
        }
        expect(await filters.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
        expect(await page.locator('html').evaluate((el) => el.scrollWidth)).toBe(width);
      }
      await page.locator('#discount').fill('');
      expect(await light()).toBe('none');
    },
  );
});

test('Tactile keeps disabled controls flat and raises the switch thumb', async ({ page }) => {
  await page.goto('assets/fresh-ui/preview/?component=components&theme=tactile');
  await expect(page.locator('html')).toHaveAttribute('data-preview-ready', 'components');
  const states = page.locator('.shop-states');
  const flat = states.locator(
    '[data-label=Disabled] :is(.ns-btn,.ns-input,.ns-checkbox__indicator,.ns-switch__track,.ns-switch__thumb)',
  );
  await expect(flat).toHaveCount(7);
  for (const control of await flat.all()) {
    await expect(control).toHaveCSS('box-shadow', 'none');
    await expect(control).toHaveCSS('opacity', '1');
    await expect(control).toHaveCSS('background-image', 'none');
  }
  const invalid = page.locator('.ns-field__control:has(.ns-input-frame > #email)');
  await expect(invalid).toHaveCount(1);
  expect(await invalid.evaluate((el) => getComputedStyle(el, '::after').boxShadow)).toContain(
    '10px',
  );
  const disabled = states.locator('[data-label=Disabled] .ns-switch__track');
  await expect(disabled.locator('.ns-switch__thumb')).toHaveCSS(
    'background-color',
    await disabled.evaluate((el) => getComputedStyle(el).backgroundColor),
  );
  const track = states.locator('[data-label=Normal] .ns-switch__track');
  await expect(track).toHaveCSS('width', '60px');
  await expect(track).toHaveCSS('height', '34px');
  await expect(track).toHaveCSS('box-shadow', /inset/);
  const thumb = track.locator('.ns-switch__thumb');
  await expect(thumb).toHaveCSS('width', '28px');
  await expect(thumb).toHaveCSS('box-shadow', /10px/);
  const on = (await thumb.boundingBox())!;
  await states.locator('[data-label=Normal] input.ns-switch').press('Space');
  await expect(thumb).not.toHaveCSS('box-shadow', /10px/);
  expect((await thumb.boundingBox())!.x).toBeLessThan(on.x);
});
