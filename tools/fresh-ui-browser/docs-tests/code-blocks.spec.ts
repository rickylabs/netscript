import { expect, test } from '@playwright/test';
import { contrast, preview, setPreviewSize, TABS_ARTICLE } from './documentation-checks.ts';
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

const BLOCKS = '.ns-code-block:not(.is-command)';

test('a code block scrolls until its button wraps the long lines', async ({ page }) => {
  await page.goto('quickstart/');
  const block = page.locator('#how-the-database-contract-is-derived ~ ' + BLOCKS).first();
  const pre = block.locator('pre');
  const wrap = block.getByRole('button', { name: 'Wrap long lines' });
  const line = block.locator('.ln').first();
  const state = () =>
    pre.evaluate((pre) => {
      const lines = [...pre.querySelectorAll('.ln')];
      return {
        white: [...new Set(lines.map((line) => getComputedStyle(line).whiteSpace))],
        overflow: getComputedStyle(pre).overflowX,
        scrolls: pre.scrollWidth > pre.clientWidth,
      };
    });
  const pageOverflow = () =>
    page.evaluate(() =>
      document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
  const { height } = page.viewportSize()!;

  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height });
    await expect(wrap).toHaveAttribute('aria-pressed', 'false');
    expect(await state()).toEqual({ white: ['pre'], overflow: 'auto', scrolls: true });
    expect(await pageOverflow(), `scrolled at ${width}`).toBe(0);
    // The buttons stand above the first line, also in a block without a name.
    const top = (await line.boundingBox())!.y;
    for (const button of await block.locator('.ns-code-header button').all()) {
      const icon = (await button.locator('svg:visible').boundingBox())!;
      expect(icon.y + icon.height).toBeLessThanOrEqual(top);
    }

    await wrap.click();
    await expect(wrap).toHaveAttribute('aria-pressed', 'true');
    await expect(block).toHaveAttribute('data-wrapped', 'true');
    expect(await state()).toEqual({ white: ['pre-wrap'], overflow: 'auto', scrolls: false });
    // A line that goes on stands four characters to the right of its start.
    expect(await line.evaluate((line) => parseFloat(getComputedStyle(line).textIndent)))
      .toBeLessThan(0);
    expect(await pageOverflow(), `wrapped at ${width}`).toBe(0);

    await wrap.click();
    await expect(wrap).toHaveAttribute('aria-pressed', 'false');
    await expect(block).not.toHaveAttribute('data-wrapped');
    expect((await state()).white).toEqual(['pre']);
  }
  await wrap.focus();
  await page.keyboard.press('Enter');
  await expect(wrap).toHaveAttribute('aria-pressed', 'true');
});

test('every block has a wrap button beside its copy button, and commands wrap without one', async ({ page }) => {
  await page.goto('quickstart/');
  const blocks = page.locator('article ' + BLOCKS);
  const count = await blocks.count();
  expect(count).toBeGreaterThan(3);
  const both = '.ns-code-header > [data-code-wrap] + [data-code-copy]';
  await expect(blocks.filter({ has: page.locator(both) })).toHaveCount(count);
  const commands = page.locator('article .ns-code-block.is-command');
  expect(await commands.count()).toBeGreaterThan(0);
  await expect(commands.locator('[data-code-wrap]')).toHaveCount(0);
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const cutoffs = await commands.locator('pre').evaluateAll((pres) =>
      pres.filter((pre) => pre.scrollWidth > pre.clientWidth + 1).length
    );
    expect(cutoffs, `cut off commands at ${width}`).toBe(0);
  }
});

test('the usage of a component is formatted and declares only what it reads', async ({ page }) => {
  await page.goto('design-system/components/search/');
  const usage = page.locator('#usage-and-examples ~ ' + BLOCKS).first();
  const code = (await usage.locator('pre code').textContent())!;
  expect(code).toContain('export function Example() {');
  expect(code.split('\n').length).toBeGreaterThan(10);
  expect(code).toMatch(/^\s+<Search$/m);
  expect(code).not.toContain('<><div><Search');
  expect(code).not.toContain(`useState('standard')`);
  expect(code).not.toContain('useState(false)');
});

test('code in a sentence has a ground of its own, and paragraphs avoid a last word alone', async ({ page }) => {
  await page.goto('quickstart/');
  const paragraph = page.locator('.ns-prose p:has(> code)').first();
  await expect(paragraph).toHaveCSS('text-wrap', 'pretty');
  await expect(page.locator('.ns-prose h2').first()).toHaveCSS('text-wrap', 'balance');
  const paint = (selector: string) =>
    page.locator(selector).first().evaluate((code) => {
      const style = getComputedStyle(code);
      return {
        ink: style.color,
        ground: style.backgroundColor,
        side: parseFloat(style.paddingLeft) + parseFloat(style.paddingRight),
      };
    });
  const chips = [await paint('.ns-prose p > code')];
  await page.goto('tutorials/');
  chips.push(await paint('.ns-card__body code'));
  for (const chip of chips) {
    expect(chip.ground).not.toBe('rgba(0, 0, 0, 0)');
    expect(chip.side).toBeGreaterThan(0);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('quickstart/');
  const overruns = await page.locator('.ns-prose p > code').evaluateAll((codes) =>
    codes.filter((code) => {
      const parent = code.parentElement?.getBoundingClientRect();
      return parent ? code.getBoundingClientRect().right > parent.right + 1 : false;
    }).length
  );
  expect(overruns).toBe(0);
  for (const ratio of await contrast(page, chips.map(({ ink, ground }) => [ink, ground]))) {
    expect(ratio).toBeGreaterThanOrEqual(4.5);
  }
  // A link has its line, so its code needs no ground.
  await page.goto('web-layer/builders/');
  expect((await paint('.ns-prose p a code')).ground).toBe('rgba(0, 0, 0, 0)');
});
