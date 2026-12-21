import { expect, test } from '@playwright/test';
import {
  expectAccessible,
  expectSquareCorners,
  preview,
  setPreviewSize,
} from './documentation-checks.ts';

test.use({ baseURL: preview });
test.beforeEach(setPreviewSize);
const mount = new URL(preview).pathname;
test('compiled articles, catalog frames, builder and agent files stay in the preview', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('response', (r) => {
    if (
      r.url().startsWith(new URL(preview).origin) &&
      (!r.url().startsWith(preview) || r.status() >= 400)
    ) errors.push(r.url());
  });
  for (
    const path of [
      '',
      'quickstart/',
      'web-layer/builders/',
      'web-layer/partials/',
      'design-system/components/button/',
      'tutorials/chat/03-chat-ui/',
      'upgrade/',
      'create/',
    ]
  ) {
    await page.goto(path);
    await expect(page.locator('article.ns-prose h1').first()).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), path)
      .toBe(true);
    const twin = page.locator('aside .docs-twin');
    await expect(twin).toHaveAttribute('href', mount + path + 'index.md');
    expect((await page.request.get((await twin.getAttribute('href'))!)).ok()).toBe(true);
    if (path === 'web-layer/builders/' || path === 'upgrade/') {
      await expectSquareCorners(page);
      await expectAccessible(page);
    }
    if (path === 'design-system/components/button/') {
      const iframe = page.locator('article iframe').first();
      await iframe.scrollIntoViewIfNeeded();
      await expect(iframe.contentFrame().locator('body')).not.toBeEmpty();
    }
    if (path === 'create/') {
      for (const link of ['design-system/token-contract/', 'web-layer/how-to/theme-your-app/']) {
        await expect(page.locator('article a[href="' + mount + link + '"]').first()).toBeAttached();
      }
      await expect(page.locator('article iframe').first()).toBeVisible();
    }
  }
  expect(errors).toEqual([]);
});
test('the current branch expands and closing the bottom sheet returns focus', async ({ page }) => {
  await page.goto('web-layer/builders/');
  const current = 'a[aria-current=page][href="' + mount + 'web-layer/builders/"]';
  if (page.viewportSize()!.width === 390) {
    const trigger = page.locator('.docs-mobile > details > summary');
    await trigger.click();
    const sheet = page.getByRole('dialog', { name: 'Menu' });
    await expect(sheet).toBeVisible();
    await expect(sheet.locator(current)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    await page.locator('.docs-mobile-toc summary').click();
    await page.locator('dialog[open] nav a').first().click();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
  } else await expect(page.locator('.ns-dashboard__sidebar ' + current)).toBeVisible();
});
test('search filters the mounted index and loads Pagefind for body text', async ({ page }) => {
  await page.goto('web-layer/partials/');
  await page.locator('.docs-search').click();
  const query = page.locator('.ns-cmdk__input');
  await query.fill('definePage');
  const first = page.locator('a.ns-cmdk__item').first();
  await expect(first).toHaveAttribute('href', mount + 'reference/fresh/');
  const lane = page.getByLabel('Lane', { exact: true });
  await lane.selectOption({ label: 'Build' });
  await expect(first).toHaveAttribute('href', new RegExp('^' + mount + 'web-layer/'));
  await expect(page.locator('.ns-cmdk__sr-only[aria-live=polite]')).toContainText('result');
  // Exercise full-text results on both sides of a lane change.
  await query.fill('workspace changes that affect');
  await expect(first.locator('.ns-cmdk__item-kind')).toHaveText('Text');
  for (
    const href of await page.locator('a.ns-cmdk__item').evaluateAll((nodes) =>
      nodes.map((node) => (node as HTMLAnchorElement).href)
    )
  ) {
    expect(href.startsWith(preview)).toBe(true);
    expect(await (await page.request.get(href)).text()).toContain(
      'data-pagefind-filter="lane:Build"',
    );
  }
  await lane.selectOption({ label: 'Start' });
  await expect(first).toHaveAttribute('href', mount + 'upgrade/');
  await query.press('Enter');
  await expect(page).toHaveURL(preview + 'upgrade/');
});
test.describe('static reader', () => {
  test.use({ javaScriptEnabled: false });
  test('articles, deep navigation and all example variants remain available', async ({ page }) => {
    await page.goto('web-layer/builders/');
    await expect(page.locator('article pre').first()).toBeVisible();
    await expect(page.locator('.docs-search')).toBeHidden();
    await expect(page.locator('[data-code-copy]:visible')).toHaveCount(0);
    if (page.viewportSize()!.width === 390) {
      await page.locator('.docs-mobile > details > summary').click();
      await expect(page.locator('.docs-menu [aria-current=page]')).toBeVisible();
    }
    await page.goto('');
    await page.locator('article details:not([open]) > summary').first().click();
    const panels = page.locator('article [role=tabpanel]');
    expect(await panels.count()).toBeGreaterThan(1);
    for (const panel of await panels.all()) await expect(panel).toBeVisible();
  });
});
