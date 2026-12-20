import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('assets/fresh-ui/preview/?component=orders&theme=brutal');
  await expect(page.locator('html')).toHaveAttribute('data-preview-ready', 'orders');
  await expect(page.locator('html')).toHaveAttribute('data-component-style', 'style-brutal');
  await page.evaluate(() => document.fonts.ready);
});

test('Brutal draws five weekly bars in the ink of each figure', async ({ page }) => {
  const cards = page.locator('.shop-page > .ns-stats-grid .ns-stats-grid__card');
  await expect(cards).toHaveCount(4);
  for (const [index, color] of ['yellow', 'blue', 'pink', 'green'].entries()) {
    const card = cards.nth(index);
    const slot = card.locator('[data-part=blockbars][aria-hidden=true][inert]');
    const bars = slot.locator('[data-chart=trend][data-form=bars] > [data-fill]');
    await expect(bars).toHaveCount(5);
    await expect(bars.first()).toBeVisible();
    await expect(card.locator('[data-part=sparkline]')).toBeHidden();
    await expect(card).toHaveCSS('border-top-width', '2px');
    await expect(card).toHaveCSS('box-shadow', /6px 6px 0px/);
    const expected = await card.evaluate((el, color) => {
      const sample = document.createElement('span');
      sample.style.backgroundColor = 'var(--ns-block-' + color + ')';
      sample.style.color = 'var(--ns-block-fg)';
      el.append(sample);
      const { backgroundColor, color: ink } = getComputedStyle(sample);
      sample.remove();
      return { backgroundColor, ink };
    }, color);
    await expect(card).toHaveCSS('background-color', expected.backgroundColor);
    await expect(bars.first()).toHaveCSS('background-color', expected.ink);
    await expect(bars.last()).toHaveCSS('background-color', expected.ink);
    await expect(bars.first()).toHaveCSS('opacity', '1');
  }
});

test(
  'Brutal keeps order numbers, status filters and the selected row readable',
  async ({ page }, info) => {
    const phone = info.project.use.viewport!.width === 390;
    await page.getByRole('checkbox', { name: 'Select SO-10480' }).press('Space');
    const row = page.locator('tbody tr[data-state=selected]');
    const yellow = await page.locator('.ns-stats-grid__card').first().evaluate((el) =>
      getComputedStyle(el).backgroundColor
    );
    const editor = page.getByRole('form', { name: 'Edit order SO-10480' });
    const tracking = editor.locator('#tracking');
    await tracking.focus();
    await expect(tracking).toHaveCSS('box-shadow', /4px 4px 0px/);
    const invalid = editor.locator('#discount');
    await expect(invalid).toHaveCSS('box-shadow', /4px 4px 0px/);
    expect(await invalid.evaluate((el) => getComputedStyle(el).boxShadow)).not.toBe(
      await tracking.evaluate((el) => getComputedStyle(el).boxShadow),
    );
    await page.screenshot({ path: info.outputPath('brutal-orders.png'), fullPage: true });
    const filters = page.getByRole('toolbar', { name: 'Order status' });
    await expect(filters.getByRole('button')).toHaveCount(6);
    for (const width of phone ? [390, 320] : [1280, 1120, 1025, 1024, 800]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(phone ? row : row.locator('td').first()).toHaveCSS('background-color', yellow);
      expect(await filters.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      expect(await page.locator('html').evaluate((el) => el.scrollWidth)).toBe(width);
      // A long payment badge must not squeeze the order link into several lines.
      const link = page.getByRole('link', { name: 'SO-10481' });
      expect(
        await link.evaluate((el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          return range.getClientRects().length;
        }),
      ).toBe(1);
      if (width >= 1025) {
        const nav = page.getByRole('navigation', { name: 'Acme' });
        expect(await nav.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      }
      if (phone) {
        const pages = page.getByRole('navigation', { name: 'Order pages' });
        const lines = await pages.locator('[data-part=key]').evaluateAll((keys) =>
          new Set(keys.map((el) => el.getBoundingClientRect().top)).size
        );
        expect(lines).toBe(1);
      }
    }
  },
);

test('Brutal presses the label and icon without moving the button or its hit target', async ({ page }) => {
  const button = page.getByRole('button', { name: 'New order', exact: true });
  const label = button.locator('[data-part=label]');
  const icon = button.locator('svg');
  const initial = await button.boundingBox();
  for (const reducedMotion of ['reduce', 'no-preference'] as const) {
    await page.emulateMedia({ reducedMotion });
    await button.hover();
    await expect(button).toHaveCSS('box-shadow', /4px 4px 0px/);
    await page.mouse.down();
    try {
      await expect(button).toHaveCSS('box-shadow', 'none');
      expect(await button.boundingBox()).toEqual(initial);
      const offset = reducedMotion === 'reduce' ? 'none' : '4px 4px';
      await expect(label).toHaveCSS('translate', offset);
      await expect(icon).toHaveCSS('translate', offset);
    } finally {
      await page.mouse.move(0, 0);
      await page.mouse.up();
    }
  }
});
