import { expect, test } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';

test.beforeEach(async ({ page }, info) => {
  await page.goto(`/shop?scheme=${info.project.use.colorScheme === 'dark' ? 'dark' : 'light'}`);
  await expect(page.getByRole('heading', { name: 'Shop parts' })).toBeVisible();
});

test('quantity/number-field', async ({ page }) => {
  const product = page.getByRole('form', { name: 'Product' });
  const field = product.getByRole('spinbutton', { name: 'Oak stool' });
  const less = product.getByRole('button', { name: 'Remove one: Oak stool' });
  const more = product.getByRole('button', { name: 'Add one: Oak stool' });
  await more.click();
  await more.click();
  await expect(field).toHaveValue('4');
  // The button at the limit keeps the focus, and another press changes nothing.
  await expect(more).toBeFocused();
  await expect(more).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Enter');
  await expect(field).toHaveValue('4');
  await field.focus();
  await page.keyboard.press('ArrowDown');
  await expect(field).toHaveValue('3');
  await expect(more).not.toHaveAttribute('aria-disabled', 'true');
  await field.fill('');
  await field.pressSequentially('1');
  await expect(less).toHaveAttribute('aria-disabled', 'true');
  await product.getByRole('button', { name: 'Add to cart' }).click();
  await expect(page.getByLabel('Sent')).toHaveText('stools=1');
  await more.click();
  await product.getByRole('button', { name: 'Start again' }).click();
  await expect(field).toHaveValue('1');
});

test('quantity/each-button-sends-the-form', async ({ page }) => {
  const cart = page.getByRole('form', { name: 'Cart' });
  await expect(cart.getByRole('button', { name: 'Remove one: Desk lamp' })).toBeDisabled();
  await cart.getByRole('button', { name: 'Add one: Desk lamp' }).click();
  await expect(page.getByLabel('Sent')).toHaveText('lamps=2');
});

test('filter-form/folds-into-a-sheet-on-a-phone', async ({ page }) => {
  const filters = page.getByRole('form', { name: 'Filters' });
  const open = filters.getByRole('button', { name: /^Filters/ });
  const status = filters.getByRole('textbox', { name: 'Status' });
  await expect(filters.getByRole('searchbox', { name: 'Search orders' })).toBeVisible();
  if (page.viewportSize()!.width > 640) {
    await expect(open).toBeHidden();
    await expect(status).toBeVisible();
    await filters.getByRole('button', { name: 'Apply' }).click();
    await expect(page.getByLabel('Sent')).toHaveText('search=&status=paid');
    return;
  }
  await expect(status).toBeHidden();
  await open.click();
  await expect(status).toBeVisible();
  const sheet = (await page.locator('#orders-panel').boundingBox())!;
  expect(sheet.x).toBe(0);
  expect(sheet.width).toBe(page.viewportSize()!.width);
  expect(Math.round(sheet.y + sheet.height)).toBe(page.viewportSize()!.height);
  await page.keyboard.press('Escape');
  await expect(status).toBeHidden();
  await expect(open).toBeFocused();
  await open.click();
  // The open sheet stays a sheet when the phone turns.
  await page.setViewportSize({ width: 844, height: 390 });
  const turned = (await page.locator('#orders-panel').boundingBox())!;
  expect(turned.x).toBe(0);
  expect(turned.width).toBe(844);
  expect(Math.round(turned.y + turned.height)).toBe(390);
  await page.setViewportSize({ width: 390, height: 900 });
  await filters.getByRole('button', { name: 'Close filters' }).click();
  await expect(status).toBeHidden();
  await open.click();
  await filters.getByRole('button', { name: 'Apply' }).click();
  await expect(status).toBeHidden();
  await expect(page.getByLabel('Sent')).toHaveText('search=&status=paid');
});

test('filter-form/a-filter-in-use-can-be-removed', async ({ page }) => {
  await page.getByRole('button', { name: 'Remove filter: Status: Paid' }).click();
  await expect(page.getByLabel('Sent')).toHaveText('removed');
});

test('icon-button/sizes-and-finished-action', async ({ page }) => {
  const group = page.getByRole('region', { name: 'Icon buttons' });
  const heights: number[] = [];
  for (const size of ['xs', 'sm', 'md', 'lg']) {
    const box = (await group.getByRole('button', { name: `Open ${size}` }).boundingBox())!;
    expect(box.width).toBe(box.height);
    heights.push(box.height);
  }
  expect(heights).toEqual([...heights].sort((a, b) => a - b));
  expect(new Set(heights).size).toBe(4);
  const copy = group.getByRole('button', { name: 'Copy' });
  await copy.click();
  await expect(copy).toHaveAttribute('data-done', 'true');
  await expect(group.getByRole('status')).toHaveText('Copied');
  await expect(copy).toBeFocused();
  await expect(copy).not.toHaveAttribute('data-done', 'true');
  await expect(group.getByRole('status')).toHaveText('');
});

test('product-list/fits-a-phone', async ({ page }) => {
  const phone = page.viewportSize()!.width <= 640;
  const pages = page.getByRole('navigation', { name: 'Pages of products' });
  const next = pages.getByRole('link', { name: 'Next' });
  await expect(next).toBeVisible();
  // A phone keeps the arrow and the name of the link, and all pages stand in one row.
  expect((await next.boundingBox())!.width > 50).toBe(!phone);
  const tops = await pages.locator('.ns-pagination__key').evaluateAll((keys) =>
    keys.map((key) => Math.round(key.getBoundingClientRect().top))
  );
  expect(new Set(tops).size).toBe(1);
  if (!phone) return;
  // The values of a row stand in one line, right after the longest label.
  const products = page.getByRole('table', { name: 'Products' });
  const values = products.locator('.ns-responsive-table__cell-value');
  const starts = await values.evaluateAll((cells) =>
    cells.map((cell) => Math.round(cell.getBoundingClientRect().left))
  );
  expect(new Set(starts).size).toBe(1);
  expect(starts[0]).toBeLessThan(page.viewportSize()!.width / 2);
});

test('long values stay inside a narrow column', async ({ page }) => {
  const column = page.getByRole('region', { name: 'Narrow parts' });
  // A range, not the boxes: text that leaves its own box counts too.
  const outside = await column.evaluate((root) => {
    const edge = root.getBoundingClientRect().right + 1;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const found: string[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.parentElement!.closest('.sr-only, .ns-pagination__label')) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      if (range.getBoundingClientRect().right > edge) found.push(node.textContent!);
    }
    return found;
  });
  expect(outside).toEqual([]);
  expect(await column.evaluate((root) => root.scrollWidth - root.clientWidth)).toBe(0);
  const name = (await column.locator('.ns-product-card [data-part="name"]').boundingBox())!;
  expect(name.width).toBeGreaterThan(100);
  // The label of a narrow row ends before its value.
  const label = await column.locator('.ns-responsive-table__cell').evaluate((cell) =>
    parseFloat(getComputedStyle(cell, '::before').inlineSize)
  );
  expect(label).toBeLessThanOrEqual(272 / 2);
});

test('icon-button/keeps-the-end-of-a-group', async ({ page }) => {
  const group = page.getByRole('group', { name: 'Share' });
  const corners = await group.getByRole('button').evaluateAll((buttons) =>
    buttons.map((button) => {
      const style = getComputedStyle(button);
      return [style.borderStartStartRadius, style.borderEndEndRadius];
    })
  );
  expect(corners).toEqual([['6px', '0px'], ['0px', '6px']]);
});

for (const [name, label] of [['icon-button', 'Open xs'], ['quantity', 'Add one: Desk lamp']]) {
  test(`${name}/reacts-on-the-size-of-a-finger @touch`, async ({ page }) => {
    const button = page.getByRole('button', { name: label });
    const box = (await button.boundingBox())!;
    expect(box.height).toBeLessThan(44);
    const hit = await page.evaluate(
      ([x, y]) => document.elementFromPoint(x, y)?.getAttribute('aria-label'),
      [box.x + box.width / 2, box.y - (44 - box.height) / 2 + 1],
    );
    expect(hit).toBe(label);
  });
}

test('quantity/the-first-button-reacts-beside-its-edge @touch', async ({ page }) => {
  const label = 'Remove one: Oak stool';
  const box = (await page.getByRole('button', { name: label }).boundingBox())!;
  const hit = await page.evaluate(
    ([x, y]) => document.elementFromPoint(x, y)?.getAttribute('aria-label'),
    [box.x - 3, box.y + box.height / 2],
  );
  expect(hit).toBe(label);
});

test('shop parts have no accessibility findings', async ({ page }) => {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});
