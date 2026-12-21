import { expect, test } from '@playwright/test';

test('Bloom shows the five weeks behind each figure', async ({ page }, info) => {
  await page.goto('assets/fresh-ui/preview/?component=orders&theme=bloom');
  await expect(page.locator('html')).toHaveAttribute('data-preview-ready', 'orders');
  await expect(page.locator('html')).toHaveAttribute('data-component-style', 'style-bloom');
  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading).toHaveText('Orders (3,182)', { useInnerText: true });
  await expect(heading).toHaveAccessibleName('Orders (3,182)');
  const cards = page.locator('.shop-page > .ns-stats-grid .ns-stats-grid__card');
  await expect(cards).toHaveCount(4);
  for (const [index, label] of ['Revenue', 'Orders', 'Average order', 'Refund rate'].entries()) {
    const card = cards.nth(index);
    const trigger = card.getByRole('button');
    const bounds = (await card.boundingBox())!;
    const button = (await trigger.boundingBox())!;
    expect(button.x + button.width).toBeLessThanOrEqual(bounds.x + bounds.width);
    expect(button.width).toBeGreaterThanOrEqual(44);
    const icon = await card.locator('.ns-stats-grid__icon').boundingBox();
    if (icon) expect(icon.x + icon.width).toBeLessThanOrEqual(button.x);
    await trigger.press('Enter');
    const panel = page.getByRole('group', { name: label + ' by week' });
    await expect(panel.locator('[data-chart=trend] svg')).toBeVisible();
    await expect(panel.locator('.shop-row')).toHaveCount(5);
    if (index === 1) {
      await expect(panel.locator('.shop-row').last()).toContainText('608');
      await page.screenshot({ path: info.outputPath('bloom-weeks.png') });
      await panel.getByRole('button', { name: 'Close breakdown' }).click();
    } else {
      await page.keyboard.press('Escape');
    }
    await expect(panel).toBeHidden();
  }
});

test(
  'Bloom keeps order selection, editing and shortcuts usable at each width',
  async ({ page }, info) => {
    const phone = info.project.use.viewport!.width === 390;
    await page.goto('assets/fresh-ui/preview/?component=orders&theme=bloom');
    await expect(page.locator('html')).toHaveAttribute('data-preview-ready', 'orders');
    await page.getByRole('checkbox', { name: 'Select SO-10480' }).press('Space');
    const editor = page.getByRole('form', { name: 'Edit order SO-10480' });
    const bar = page.getByRole('group', { name: 'Shortcuts for SO-10480' });
    await expect(bar.locator('[data-part=count]')).toHaveText('1 selected');
    await expect(bar).toHaveCSS('position', phone ? 'static' : 'sticky');
    const ink = await bar.evaluate((el) => getComputedStyle(el).color);
    await expect(bar.locator('[data-part=count]')).toHaveCSS('color', ink);
    await expect(bar.getByRole('button', { name: 'Filter orders' })).toHaveCSS('color', ink);
    const summary = editor.locator('.shop-order-summary');
    await expect(summary).toContainText('$342.50');
    await summary.getByRole('button', { name: 'Edit discount' }).press('Enter');
    await expect(editor.locator('#discount')).toBeFocused();
    await summary.getByRole('button', { name: 'Edit tracking' }).press('Enter');
    const tracking = editor.locator('#tracking');
    await expect(tracking).toBeFocused();
    await expect(editor.locator('.ns-switch__track').first()).toHaveCSS('border-radius', '50%');
    await page.screenshot({ path: info.outputPath('bloom-orders.png'), fullPage: true });
    await tracking.fill('Parcel 52');
    await expect(summary).toContainText('Parcel 52');
    for (const width of phone ? [390, 320] : [1280, 1120, 1024]) {
      await page.setViewportSize({ width, height: 960 });
      const list = (await page.locator('.shop-orders').boundingBox())!;
      const form = (await editor.boundingBox())!;
      const cards = page.locator('.shop-page > .ns-stats-grid .ns-stats-grid__card');
      const last = cards.last();
      const value = last.locator('.ns-stats-grid__value');
      await value.scrollIntoViewIfNeeded();
      // A positioned background must never paint over the refund figure.
      expect(
        await value.evaluate((node) => {
          const box = node.getBoundingClientRect();
          return document.elementFromPoint(box.x + 2, box.y + 2) === node;
        }),
      ).toBe(true);
      if (width >= 1120) {
        expect(form.x).toBeGreaterThan(list.x + list.width);
        const average = cards.nth(2);
        expect((await last.boundingBox())!.y).toBeLessThan((await average.boundingBox())!.y);
        await expect(average.locator('.ns-stats-grid__body')).toHaveCSS('padding-block', '6px');
        await expect(value).toHaveCSS('font-size', '48px');
        const figure = (await value.boundingBox())!;
        const label = (await last.locator('.ns-stats-grid__label').boundingBox())!;
        expect(figure.y + figure.height).toBeLessThanOrEqual(label.y);
        await expect(last.locator('.ns-stats-grid__detail')).toHaveCSS('grid-column-end', '-1');
      } else {
        expect(form.y).toBeGreaterThan(list.y + list.height);
      }
      expect(await page.locator('html').evaluate((el) => el.scrollWidth)).toBe(width);
    }
  },
);
