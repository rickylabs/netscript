import { expect, test } from '@playwright/test';
import { openCode } from './builder-controls.ts';
import { preview, setPreviewSize } from './documentation-checks.ts';

test.use({ baseURL: preview });
test.beforeEach(setPreviewSize);

test('keyboard navigation, xref, theme, redirect and 200% zoom stay in the preview', async ({ page }) => {
  await page.goto('web-layer/builders/');
  const mobile = page.viewportSize()!.width === 390;
  const theme = page.getByRole('button', { name: 'Switch between light and dark' });
  const before = await page.locator('html').getAttribute('data-scheme');
  await theme.press('Enter');
  await expect(page.locator('html')).toHaveAttribute(
    'data-scheme',
    before === 'light' ? 'dark' : 'light',
  );
  if (mobile) await page.locator('.docs-mobile > details > summary').press('Enter');
  const path = 'web-layer/partials/';
  await page.locator('a[href="' + new URL(preview).pathname + path + '"]:visible').first().press(
    'Enter',
  );
  await expect(page).toHaveURL(preview + path);
  await page.goto('orchestration-runtime/cli-scaffold/');
  await page.locator('article a.ns-xref').first().click();
  await expect(page).toHaveURL(preview + 'quickstart/');
  await page.goto('capabilities/sdk/');
  await expect(page).toHaveURL(preview + 'services-sdk/sdk/');
  await page.evaluate(() => {
    document.documentElement.style.zoom = '200%';
  });
  await expect(page.locator('article h1').first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('Create imports and exports a theme code and a mounted share link', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('create/');
  await expect(page.locator('html')).toHaveAttribute('data-builder-ready', 'true');
  const code = 'ns2_studio-ledger.icons-minimal';
  await openCode(page, code);
  await expect(page.locator('[data-preset-code]')).toHaveValue(code);
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  await page.getByRole('button', { name: 'Copy code', exact: true }).click();
  await expect.poll(clipboard).toBe(code);
  await page.getByRole('button', { name: 'Copy link', exact: true }).click();
  await expect.poll(clipboard).toBe(page.url());
  expect(new URL(page.url()).origin + new URL(page.url()).pathname).toBe(preview + 'create/');
  await page.goto(await clipboard());
  await expect(page.locator('[data-preset-code]')).toHaveValue(code);
});
