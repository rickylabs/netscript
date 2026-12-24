import { expect, test } from '@playwright/test';
import { preview, setPreviewSize, TABS_ARTICLE } from './documentation-checks.ts';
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
    // The card has the signature, what the name does and where it comes from.
    await expect(card.locator('pre').first()).toContainText((await token.textContent())!);
    await expect(card.locator('pre').last()).toHaveText(/^from '@netscript\//);
    await expect(token).toHaveAttribute('aria-describedby', (await card.getAttribute('id'))!);
    await page.keyboard.press('Escape');
    await expect(card).toBeHidden();
  }
  const button = page.locator('[data-code-copy]').first();
  await button.click();
  await expect(button.locator('svg')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    await page.locator('article pre code').first().textContent(),
  );
  await page.goto(TABS_ARTICLE);
  const group = page.locator('.ns-tabbed').first();
  await group.locator('[role=tab]').first().press('ArrowRight');
  await expect(group.locator('[role=tab]').nth(1)).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(group.locator('[role=tabpanel]:visible')).toHaveCount(1);
  await group.locator('.ns-code__copy:visible').first().click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    await group.locator('[role=tabpanel]:visible pre code').first()
      .textContent(),
  );

  // Clicking a tab positioned inside the scroll-padding-top zone must select on the first click.
  const thirdTab = group.locator('[role=tab]').nth(2);
  await thirdTab.evaluate((el) => {
    // On a phone the row of tabs is wider than the screen.
    el.scrollIntoView({ inline: 'center' });
    scrollTo(0, el.getBoundingClientRect().top + scrollY - 62);
  });
  const box = (await thirdTab.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + 6);
  await expect(thirdTab).toHaveAttribute('aria-selected', 'true');

  // Inline highlighted code must keep WCAG AA (>= 4.5:1) contrast on the ground that is painted behind it.
  for (const path of ['ai/mcp/', 'reference/fresh/']) {
    await page.goto(path);
    const minRatio = await page.evaluate(() => {
      const ctx = document.createElement('canvas').getContext('2d')!;
      const rgb = (value: string) => {
        ctx.fillStyle = value;
        ctx.fillRect(0, 0, 1, 1);
        return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
      };
      const lum = (c: number[]) =>
        c.map((v) => v / 255).map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
          .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0.05);
      const ratio = (a: string, b: string) => {
        const [x, y] = [lum(rgb(a)), lum(rgb(b))];
        return Math.max(x / y, y / x);
      };
      const ground = (element: Element | null): string => {
        for (; element; element = element.parentElement) {
          const color = getComputedStyle(element).backgroundColor;
          if (color !== 'rgba(0, 0, 0, 0)') return color;
        }
        return 'white';
      };
      let min = Infinity;
      for (
        const span of document.querySelectorAll(':not(pre) > code.hljs span')
      ) {
        min = Math.min(min, ratio(getComputedStyle(span).color, ground(span)));
      }
      return min;
    });
    expect(minRatio, path).toBeGreaterThanOrEqual(4.5);
  }
});
