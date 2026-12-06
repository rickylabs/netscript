/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
import { EXTERNAL_SERVER } from '../settings.ts';

/** WCAG contrast between an element's background and the composited surfaces behind it. */
function surfaceContrast(element: Element): number {
  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  const surfaces: string[] = [];
  for (let node = element.parentElement; node; node = node.parentElement) {
    surfaces.unshift(getComputedStyle(node).backgroundColor);
  }
  // Canvas converts any CSS color space to sRGB and composites translucent layers in order.
  const paint = (colors: readonly string[]) => {
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, 1, 1);
    for (const color of colors) {
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
    }
    return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
  };
  const luminance = (rgb: readonly number[]) => {
    const [r, g, b] = rgb.map((channel) => {
      const value = channel / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const behind = luminance(paint(surfaces));
  const front = luminance(paint([...surfaces, getComputedStyle(element).backgroundColor]));
  return (Math.max(behind, front) + 0.05) / (Math.min(behind, front) + 0.05);
}

test(
  'a failed server prefetch renders the page, and a keyboard retry loads the rows',
  async ({ page }, testInfo) => {
    test.skip(EXTERNAL_SERVER, 'Requires the owned scaffold with the generated query page');
    const started = Date.now();
    const response = await page.goto('/query-fixture');
    expect(response?.status()).toBe(200);
    // The route waited for the delayed prefetch to fail, then rendered instead of erroring.
    expect(Date.now() - started).toBeGreaterThanOrEqual(400);
    await expect(page.getByRole('heading', { level: 1, name: 'Query Fixture' })).toBeVisible();
    const alert = page.getByRole('alert');
    await expect(alert).toContainText('Unable to load records.');
    const result = page.locator('[data-query-result]');
    await expect(result).toHaveCount(0);
    await testInfo.attach('failure', { body: await page.screenshot(), contentType: 'image/png' });

    // Hold the client fetch so its pending state can be measured, then retry from the keyboard.
    await page.evaluate(() => {
      const control = globalThis as { __usersFixtureGate?: Promise<void>; __release?: () => void };
      control.__usersFixtureGate = new Promise<void>((resolve) => {
        control.__release = resolve;
      });
    });
    const retry = page.getByRole('button', { name: 'Try again' });
    const loading = page.locator('[role="status"][aria-busy="true"]');
    // Keys pressed before the island hydrates do nothing, so retry until the fetch starts.
    await expect.poll(async () => {
      if (await loading.count() === 0 && await retry.count() === 1) {
        await retry.focus();
        await page.keyboard.press('Enter');
      }
      return await loading.count();
    }).toBe(1);
    await expect(alert).toHaveCount(0);
    await expect(loading.locator('.sr-only')).toHaveText('Loading records…');
    const narrow = (page.viewportSize()?.width ?? 1280) <= 704;
    await expect(loading.locator("[data-variant='stats']")).toBeVisible({ visible: narrow });
    await expect(loading.locator("[data-variant='table']")).toBeVisible({ visible: !narrow });
    const bone = loading.locator("[data-scope='skeleton'][data-part='block']:visible").first();
    expect(await bone.evaluate(surfaceContrast)).toBeGreaterThanOrEqual(1.3);
    await testInfo.attach('loading', { body: await page.screenshot(), contentType: 'image/png' });

    await page.evaluate(() => (globalThis as { __release?: () => void }).__release?.());
    await expect(loading).toHaveCount(0);
    await expect(result).toContainText('ORD-1042');
    // The contract declares minor units, so 185279 USD reads as currency.
    await expect(result).toContainText('$1,852.79');
    await testInfo.attach('loaded', { body: await page.screenshot(), contentType: 'image/png' });
  },
);
