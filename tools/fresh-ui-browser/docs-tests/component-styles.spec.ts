import { expect, test } from '@playwright/test';
import { pick } from './builder-controls.ts';

test('changing the preset replaces its component sheets and keeps the selected order', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('create/');
  await expect(page.locator('html')).toHaveAttribute('data-builder-ready', 'true');
  await pick(page, 'screen', 'orders');
  const frame = page.frameLocator('[data-component-preview]');
  const root = frame.locator('html');
  await expect(root).toHaveAttribute('data-preview-ready', 'orders');
  const layers = frame.locator('link[href*="/fresh-ui/presets/"]');
  await expect(layers).toHaveCount(1);
  const order = frame.getByRole('checkbox', { name: 'Select SO-10482' });
  await order.press('Space');
  await expect(order).toBeChecked();
  for (const theme of ['cupertino', 'tonal', 'studio-utility']) {
    await pick(page, 'theme', theme);
    await expect(root).toHaveAttribute('data-preset', theme);
    const shared = theme === 'studio-utility';
    const style = shared ? 'style-utility' : `style-${theme}`;
    await expect(page.locator('[data-written-config]')).toContainText(`"style": "${style}"`);
    await expect(layers).toHaveCount(1);
    await expect(layers).toHaveAttribute('href', new RegExp('/' + theme + '[.]css$'));
    await expect(order).toBeChecked();
    await expect(frame.locator('tbody tr[data-state="selected"]')).toHaveCount(1);
    expect(await root.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  await frame.getByRole('button', { name: 'Clear selection (1)' }).press('Enter');
  await expect(order).not.toBeChecked();
  await expect(frame.locator('tbody tr[data-state="selected"]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

for (const theme of ['cupertino', 'tonal']) {
  test(
    `${theme} keeps keyboard focus below the sticky bar on the way back to filters`,
    async ({ page }, info) => {
      test.skip(info.project.use.viewport!.width !== 390, 'The narrow order toolbar wraps.');
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 844 });
        await page.goto(`assets/fresh-ui/preview/?component=orders&theme=${theme}`);
        await expect(page.locator('html')).toHaveAttribute('data-preview-ready', 'orders');
        await page.evaluate(() => document.fonts.ready);
        await page.getByRole('checkbox', { name: 'Select SO-10480' }).check();
        const search = page.getByRole('searchbox', { name: 'Find an order' });
        const filter = page.getByRole('button', { name: 'Filter', exact: true });
        const bar = page.locator('.ns-dashboard__topbar');
        for (let i = 0; i < 10; i++) {
          await page.keyboard.press('Shift+Tab');
          const current = page.locator(':focus');
          const top = await current.evaluate((el) => el.getBoundingClientRect().top);
          expect(top).toBeGreaterThanOrEqual(
            await bar.evaluate((el) => el.getBoundingClientRect().bottom),
          );
          if (await filter.evaluate((el) => el === document.activeElement)) {
            await page.keyboard.press('Shift+Tab');
            break;
          }
        }
        await expect(search).toBeFocused();
        expect(await search.evaluate((el) => el.getBoundingClientRect().top))
          .toBeGreaterThanOrEqual(
            await bar.evaluate((el) => el.getBoundingClientRect().bottom),
          );
      }
    },
  );

  test(
    `${theme} overview trends show just the marks in the figure slots`,
    async ({ page }, info) => {
      await page.goto(`assets/fresh-ui/preview/?component=overview&theme=${theme}`);
      const root = page.locator('html');
      await expect(root).toHaveAttribute('data-preview-ready', 'overview');
      await expect(root).toHaveAttribute('data-preset', theme);
      await page.evaluate(() => document.fonts.ready);
      const tonal = theme === 'tonal';
      // A2UI is also loaded in the preview. Its chart rules must stay on its own charts.
      const columnColor = await page.locator('.ns-colchart__bar').first().evaluate((el) =>
        getComputedStyle(el).backgroundColor
      );
      await expect(page.locator('.ns-chart__bar').first()).toHaveCSS(
        'background-color',
        columnColor,
      );
      await expect(page.locator('.ns-chart').first()).toHaveCSS('padding', '0px');
      if (tonal) {
        const heights = await page.locator('.ns-stats-grid__card').evaluateAll((cards) =>
          cards.map((card) => card.getBoundingClientRect().height)
        );
        expect(heights[0]).toBeGreaterThan(heights[1]);
      }
      const trends = page.locator(
        '.ns-stats-grid__sparkline[inert][aria-hidden=true] .ns-plot[data-form=trend]',
      );
      await expect(trends).toHaveCount(4);
      const shown = trends.filter({ visible: true });
      await expect(shown).toHaveCount(tonal ? 1 : 4);
      if (!tonal) {
        const bottoms = await shown.evaluateAll((plots) =>
          plots.map((plot) => plot.getBoundingClientRect().bottom)
        );
        expect(bottoms[0]).toEqual(bottoms[1]);
        expect(bottoms[2]).toEqual(bottoms[3]);
      }
      await expect(shown.locator('[data-part=line]:visible')).toHaveCount(tonal ? 1 : 4);
      await expect(shown.locator('[data-part=area]:visible')).toHaveCount(tonal ? 1 : 0);
      await expect(
        shown.locator(
          ':is([data-part=header], [data-part=axis-x], [data-part=axis-y], [data-part=grid], [data-part=over]):visible',
        ),
      ).toHaveCount(0);
      await expect(shown.first().locator('[data-part=frame]')).toHaveCSS(
        'height',
        tonal ? '56px' : '28px',
      );
      expect(await root.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      await page.screenshot({ path: info.outputPath(`${theme}-overview.png`), fullPage: true });
    },
  );

  test(
    `${theme} keeps the selected surface, filters and navigation at each width`,
    async ({ page }, info) => {
      await page.goto(`assets/fresh-ui/preview/?component=orders&theme=${theme}`);
      await expect(page.locator('html')).toHaveAttribute('data-preview-ready', 'orders');
      const narrow = info.project.use.viewport!.width === 390;
      const tonal = theme === 'tonal';
      const order = page.getByRole('checkbox', { name: 'Select SO-10482' });
      await order.check();
      await page.evaluate(() => document.fonts.ready);
      const row = page.locator('tbody tr[data-state="selected"]');
      await expect(row).toHaveCount(1);
      await expect(row.locator('.ns-badge__dot')).toBeVisible({ visible: !tonal });
      await expect(row.locator('.ns-badge__icon')).toBeVisible({ visible: tonal });
      const actual = await row.evaluate((element, tonal) => {
        const cell = element.querySelector('td')!;
        const box = getComputedStyle(element).display === 'grid' ? element : cell;
        const probe = document.createElement('span');
        document.body.append(probe);
        probe.style.backgroundColor = tonal ? 'var(--ns-primary-container)' : 'var(--ns-primary)';
        probe.style.color = tonal ? 'var(--ns-primary-on-container)' : 'var(--ns-primary-fg)';
        const expected = [getComputedStyle(probe).backgroundColor, getComputedStyle(probe).color];
        probe.remove();
        return {
          expected,
          colors: [getComputedStyle(box).backgroundColor, getComputedStyle(cell).color],
          height: element.getBoundingClientRect().height,
          radius: getComputedStyle(box).borderTopLeftRadius,
          overflow: document.documentElement.scrollWidth - innerWidth,
          filters: [...document.querySelectorAll<HTMLElement>('.shop-tools .ns-toggle')]
            .filter((button) =>
              button.scrollWidth > button.clientWidth + 1 ||
              button.getBoundingClientRect().right > innerWidth
            ).map((button) => button.innerText),
        };
      }, tonal);
      expect(actual.colors).toEqual(actual.expected);
      expect(actual.overflow).toBeLessThanOrEqual(0);
      expect(actual.filters).toEqual([]);
      if (narrow) {
        expect(actual.height).toBeLessThan(180);
        const toolbar = page.locator('.shop-tools');
        await expect(toolbar.locator('[data-selected=true] .ns-toggle-group__count')).toHaveCSS(
          'opacity',
          '1',
        );
        const last = await toolbar.locator('.ns-toggle').last().boundingBox();
        const filters = await toolbar.locator('.shop-filters').boundingBox();
        expect(Math.abs(last!.x + last!.width - filters!.x - filters!.width)).toBeLessThan(2);
        await expect(row.locator('.shop-select')).toHaveCSS('min-height', '44px');
        await expect(row.getByRole('link')).toHaveCSS('min-height', '44px');
      } else {
        await expect(page.locator('aside[data-sidebar]')).toHaveCSS(
          'width',
          tonal ? '96px' : '248px',
        );
        expect(actual.height).toBe(tonal ? 72 : 52);
        if (!tonal) expect(actual.radius).toBe('12px');
      }
      await page.evaluate(() => globalThis.scrollTo({ top: 0, behavior: 'instant' }));
      await page.screenshot({ path: info.outputPath(`${theme}-orders.png`), fullPage: true });
      await order.press('Space');
      await expect(row).toHaveCount(0);
    },
  );
}
