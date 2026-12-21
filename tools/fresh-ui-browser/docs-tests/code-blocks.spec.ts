import { expect, test } from '@playwright/test';
import { preview, setPreviewSize } from './documentation-checks.ts';
test.use({ baseURL: preview, hasTouch: true });
test.beforeEach(setPreviewSize);
test('syntax, type signatures and clipboard feedback use the active example', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('web-layer/builders/');
  const token = page.locator('.ns-code [data-type-card]').first();
  await expect(token).toHaveCSS('font-variant-ligatures', 'none');
  const card = page.locator('.docs-type');
  await token.scrollIntoViewIfNeeded();
  for (const action of ['hover', 'focus', 'tap'] as const) {
    await token[action]();
    await expect(card).toBeVisible();
    await expect(card).toHaveText((await token.getAttribute('data-type-card'))!);
    await page.keyboard.press('Escape');
    await expect(card).toBeHidden();
  }
  const button = page.locator('[data-code-copy]').first();
  await button.click();
  await expect(button.locator('svg')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    await page.locator('article pre code').first().textContent(),
  );
  await page.goto('');
  const group = page.locator('.ns-tabbed').first();
  await group.locator('[role=tab]').first().press('ArrowRight');
  await expect(group.locator('[role=tab]').nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(group.locator('[role=tabpanel]:visible')).toHaveCount(1);
  await group.locator('.ns-code__copy:visible').first().click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    await group.locator('[role=tabpanel]:visible pre code').first().textContent(),
  );
});
