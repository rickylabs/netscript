import { expect, test } from '@playwright/test';
import {
  app,
  leaveFullSize,
  openBuilder,
  openCode,
  openFullSize,
  openScreen,
} from './builder-controls.ts';

test('Terminal leaves room between each figure icon and the next label', async ({ page }, info) => {
  test.skip(info.project.use.viewport!.width === 390, 'The phone grid has its own gap.');
  await page.goto('assets/fresh-ui/preview/?component=overview&theme=terminal');
  await expect(page.locator('html')).toHaveAttribute('data-preview-ready', 'overview');
  for (const width of [1040, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const gaps = await page.locator('.ns-stats-grid__card').evaluateAll((cards) =>
      cards.slice(1).flatMap((card, index) => {
        const previous = cards[index].querySelector('.ns-stats-grid__icon')!
          .getBoundingClientRect();
        const next = card.querySelector('.ns-stats-grid__label')!.getBoundingClientRect();
        return next.top < previous.bottom ? [next.left - previous.right] : [];
      })
    );
    expect(gaps.length).toBeGreaterThan(0);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(12);
  }
});

for (const theme of ['liquid', 'tonal']) {
  test(`${theme} keeps the revenue headline and three figures on Orders`, async ({ page }) => {
    await page.goto(`assets/fresh-ui/preview/?component=orders&theme=${theme}`);
    await expect(page.locator('html')).toHaveAttribute('data-preview-ready', 'orders');
    const grid = page.locator('.shop-page > .ns-stats-grid');
    await expect(grid.locator('.shop-daily, .shop-due').filter({ visible: true })).toHaveCount(0);
    const [revenue, orders, average, refund] = await grid.locator('.ns-stats-grid__card')
      .evaluateAll((cards) => cards.map((card) => card.getBoundingClientRect().toJSON()));
    expect(revenue.width).toBeGreaterThan(orders.width);
    expect(orders.top).toBe(average.top);
    expect(orders.top).toBe(refund.top);
  });
}

test('Studio Cloud keeps the endpoint on each Trend', async ({ page }) => {
  await page.goto('assets/fresh-ui/preview/?component=overview&theme=studio-cloud');
  await expect(page.locator('html')).toHaveAttribute('data-preview-ready', 'overview');
  await expect(page.locator('.ns-stats-grid__sparkline [data-part=dot]:visible')).toHaveCount(4);
});

test('changing the preset replaces its component sheets and keeps the selected order', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openBuilder(page);
  await openScreen(page, 'Orders');
  const frame = app(page);
  const root = frame.locator('html');
  await expect(root).toHaveAttribute('data-preview-ready', 'orders');
  const layers = frame.locator('link[href*="/fresh-ui/presets/"]');
  await expect(layers).toHaveCount(1);
  const order = frame.getByRole('checkbox', { name: 'Select SO-10482' });
  await openFullSize(page);
  await order.press('Space');
  await expect(order).toBeChecked();
  const note = frame.getByRole('textbox', { name: 'Internal note' });
  await note.fill('Leave with the concierge.');
  await leaveFullSize(page);
  for (
    const theme of [
      'cupertino',
      'tonal',
      'fluent',
      'liquid',
      'bloom',
      'brutal',
      'tactile',
      'studio-utility',
    ]
  ) {
    await openCode(page, `ns2_${theme}`);
    await expect(root).toHaveAttribute('data-preset', theme);
    const shared = theme === 'studio-utility';
    const style = shared ? 'style-utility' : `style-${theme}`;
    await expect(root).toHaveAttribute('data-component-style', style);
    await expect(frame.locator('.shop-shortcuts')).toBeVisible({
      visible: theme === 'tonal' || theme === 'liquid' || theme === 'bloom',
    });
    await expect(frame.locator('.shop-order-summary')).toBeVisible({ visible: theme === 'bloom' });
    await expect(frame.locator('.shop-figure-action').first()).toBeVisible({
      visible: theme === 'bloom',
    });
    await expect(frame.locator('.ns-stats-grid__blockbars:visible')).toHaveCount(
      theme === 'brutal' ? 4 : 0,
    );
    await expect(frame.locator('.shop-editor-avatar')).toBeVisible({ visible: theme === 'tonal' });
    await expect(frame.locator('.shop-editor-status')).toBeVisible({
      visible: theme === 'fluent' || theme === 'liquid' || theme === 'brutal' ||
        theme === 'tactile',
    });
    await expect(page.locator('#take')).toContainText(`"style": "${style}"`);
    await expect(layers).toHaveCount(1);
    await expect(layers).toHaveAttribute('href', new RegExp('/' + theme + '[.]css$'));
    await expect(order).toBeChecked();
    await expect(note).toHaveValue('Leave with the concierge.');
    await expect(frame.locator('tbody tr[data-state="selected"]')).toHaveCount(1);
    expect(await root.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  await openFullSize(page);
  await frame.getByRole('button', { name: 'Clear selection (1)' }).press('Enter');
  await expect(order).not.toBeChecked();
  await expect(frame.locator('tbody tr[data-state="selected"]')).toHaveCount(0);
  await expect(frame.getByRole('form', { name: 'Edit order SO-10482' })).toHaveCount(0);
  expect(errors).toEqual([]);
});

for (const theme of ['cupertino', 'tonal']) {
  test(`${theme} edits only one visible order and keeps each draft with its order`, async ({ page }) => {
    await page.goto(`assets/fresh-ui/preview/?component=orders&theme=${theme}`);
    await expect(page.locator('html')).toHaveAttribute('data-preview-ready', 'orders');
    const editor = page.getByRole('form', { name: /^Edit order / });
    const select = (id: string) => page.getByRole('checkbox', { name: `Select ${id}` });
    const note = editor.getByRole('textbox', { name: 'Internal note' });
    const search = page.getByRole('searchbox', { name: 'Find an order' });
    await expect(editor).toHaveCount(0);
    await select('SO-10480').check();
    await expect(editor).toHaveAccessibleName('Edit order SO-10480');
    await expect(page.getByRole('link', { name: 'SO-10480' })).toHaveAttribute(
      'href',
      '?component=order',
    );
    await note.fill('Use the side entrance.');
    await select('SO-10482').check();
    await expect(editor).toHaveCount(0);
    await search.fill('Maya');
    await expect(editor).toHaveCount(0);
    await select('SO-10482').uncheck();
    await expect(editor).toHaveCount(0);
    await page.getByRole('button', { name: 'Show selected order' }).click();
    await expect(note).toHaveValue('Use the side entrance.');
    const discount = editor.getByRole('textbox', { name: 'Discount code' });
    const save = editor.getByRole('button', { name: 'Save changes' });
    await save.click();
    await expect(discount).toBeFocused();
    await expect(discount).toHaveAccessibleDescription(/expired/);
    await discount.clear();
    await save.click();
    await expect(editor.getByRole('status')).toHaveText('Saved in this preview.');
    await note.fill('Wrong address');
    await editor.getByRole('button', { name: 'Cancel' }).click();
    await expect(note).toHaveValue('Use the side entrance.');
    await page.getByRole('button', { name: 'Review orders' }).click();
    await expect(editor).toHaveCount(0);
    await expect(search).toBeFocused();
    await page.getByRole('button', { name: 'Clear selection (1)' }).click();
    await select('SO-10481').check();
    await expect(editor).toHaveAccessibleName('Edit order SO-10481');
    await expect(note).toHaveValue('');
    await search.fill('No matching customer');
    await expect(editor).toHaveCount(0);
    await page.getByRole('button', { name: 'Reset', exact: true }).click();
    await expect(editor).toHaveAccessibleName('Edit order SO-10481');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });

  test(
    `${theme} keeps the order shortcuts, activity and progress usable`,
    async ({ page }, info) => {
      await page.goto(`assets/fresh-ui/preview/?component=orders&theme=${theme}`);
      await expect(page.locator('html')).toHaveAttribute('data-preview-ready', 'orders');
      await page.getByRole('checkbox', { name: 'Select SO-10480' }).check();
      const progress = page.getByRole('progressbar', { name: 'Marketplace orders' });
      await expect(progress).toHaveAttribute('aria-valuenow', '214');
      await expect(progress).toHaveAttribute('aria-valuemax', '314');
      const bar = page.getByRole('group', { name: 'Shortcuts for SO-10480' });
      const add = bar.getByRole('button', { name: 'Add a note' });
      const phone = info.project.use.viewport!.width === 390;
      const method = page.getByRole('combobox', { name: 'Shipping method' });
      const review = page.getByRole('button', { name: 'Review orders' });
      const title = page.getByRole('heading', { name: 'Order SO-10480' });
      await expect(title).toHaveCSS('font-size', theme === 'tonal' ? '16px' : '17px');
      await expect(page.locator('#note')).toHaveCSS('text-align', 'start');
      const placeholder = await page.locator('#note').evaluate((el) =>
        getComputedStyle(el, '::placeholder').textAlign
      );
      expect(placeholder).toBe(theme === 'cupertino' && !phone ? 'end' : 'start');
      await expect(method).toHaveValue('express');
      await method.press('Home');
      await expect(method).toHaveValue('standard');
      await method.press('End');
      await expect(method).toHaveValue('express');
      if (theme === 'tonal') {
        const avatar = page.locator('.shop-editor-avatar');
        await expect(avatar).toHaveText('AT');
        await expect(avatar).toHaveCSS('width', '56px');
        await expect(avatar).toHaveCSS('clip-path', /^shape\(/);
        expect((await avatar.boundingBox())!.x).toBeLessThan((await title.boundingBox())!.x);
        await expect(method).toHaveCSS('border-inline-end-width', '14px');
        const shipping = page.locator('.ns-field:has(> .ns-field__control > #method)');
        await expect(shipping).toHaveCSS('height', '56px');
        await expect(page.locator('.ns-field:has(> .ns-field__control > #email)')).toHaveCSS(
          'height',
          '56px',
        );
        const line = shipping.locator('.ns-field__control');
        const thickness = () =>
          line.evaluate((el) => getComputedStyle(el, '::after').borderBottomWidth);
        expect(await thickness()).toBe('3px');
        await method.press('Tab');
        expect(await thickness()).toBe('1px');
        const lines = await page.locator('label[for=method]').evaluate((label) => {
          const text = document.createRange();
          text.selectNodeContents(label);
          return text.getBoundingClientRect().height /
            parseFloat(getComputedStyle(label).lineHeight);
        });
        expect(lines).toBeLessThan(1.5);
        await expect(review).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
        await expect(review).toHaveCSS('border-radius', '9999px');
        await expect(bar).toHaveCSS('position', phone ? 'static' : 'sticky');
        const wave = progress.locator('[data-part=bar]');
        expect(await wave.evaluate((el) => getComputedStyle(el, '::before').backgroundImage))
          .toContain('radial-gradient');
        const halves = await wave.evaluate((el) =>
          ['::before', '::after'].map((part) => getComputedStyle(el, part).maskPosition)
        );
        expect(halves).toEqual(['0px 0px', '14px 0px']);
        const track = await progress.locator('[data-part=track]').boundingBox();
        expect((await wave.boundingBox())!.width / track!.width).toBeCloseTo(214 / 314, 3);
        await expect(add).toHaveCSS('width', '64px');
        await expect(bar.locator('[data-part=actions] button').first()).toHaveCSS('width', '48px');
        if (!phone) await expect(bar).toHaveCSS('width', '292px');
      } else {
        await expect(page.locator('.shop-shortcuts')).toBeHidden();
        await expect(page.locator('.shop-editor-avatar')).toBeHidden();
        const legend = page.locator('.shop-editor legend').first();
        await expect(legend).toHaveCSS('text-transform', 'uppercase');
        await expect(page.locator('label[for=method]')).toHaveCSS('text-transform', 'none');
        await expect(page.locator('#email')).toHaveCSS('text-align', phone ? 'start' : 'end');
        await expect(review).toHaveCSS('padding-inline-start', '0px');
        if (phone) {
          const option = page.locator('.shop-tools .ns-toggle').nth(1);
          await expect(option).toContainText('Awaiting payment');
          await expect(option.locator('.ns-toggle-group__count')).toHaveText('118');
          const stacked = await option.locator('[data-part=label]').evaluate((label) => {
            const range = document.createRange();
            range.selectNodeContents(label.firstChild!);
            const count = label.querySelector('[data-part=count]')!;
            return count.getBoundingClientRect().top >= range.getBoundingClientRect().bottom - 1;
          });
          expect(stacked).toBe(true);
        }
        const off = page.locator('.ns-switch:not(:checked) + .ns-switch__track');
        const gray = await off.evaluate((el) => {
          const probe = document.createElement('span');
          el.append(probe);
          probe.style.background = 'var(--ns-input-border)';
          const value = getComputedStyle(probe).backgroundColor;
          probe.remove();
          return value;
        });
        await expect(off).toHaveCSS('background-color', gray);
      }
      const items = page.locator('.shop-editor .shop-item');
      await expect(items).toHaveCount(4);
      await page.getByRole('button', { name: 'View all', exact: true }).click();
      await expect(items).toHaveCount(7);
      await page.getByRole('button', { name: 'Show less', exact: true }).click();
      await expect(items).toHaveCount(4);
      if (theme !== 'tonal') return;
      for (
        const [label, target] of [
          ['Edit customer email', 'email'],
          ['Edit tracking number', 'tracking'],
          ['Edit discount code', 'discount'],
          ['Add a note', 'note'],
          ['Filter orders', 'order-search'],
        ]
      ) {
        await bar.getByRole('button', { name: label }).click();
        const field = page.locator(`#${target}`);
        await expect(field).toBeFocused();
        expect(
          await field.evaluate((el) => {
            const box = el.getBoundingClientRect();
            return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === el;
          }),
        ).toBe(true);
      }
    },
  );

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
        const bar = page.locator('.ns-dashboard__topbar');
        for (let i = 0; i < 10; i++) {
          await page.keyboard.press('Shift+Tab');
          const current = page.locator(':focus');
          const top = await current.evaluate((el) => el.getBoundingClientRect().top);
          expect(top).toBeGreaterThanOrEqual(
            await bar.evaluate((el) => el.getBoundingClientRect().bottom),
          );
          if (await search.evaluate((el) => el === document.activeElement)) break;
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
      const address = `assets/fresh-ui/preview/?component=overview&theme=${theme}`;
      await page.goto(address);
      const root = page.locator('html');
      await expect(root).toHaveAttribute('data-preview-ready', 'overview');
      await expect(root).toHaveAttribute('data-preset', theme);
      await page.evaluate(() => document.fonts.ready);
      const tonal = theme === 'tonal';
      const axes = page.locator('[data-chart=axes]');
      const ranking = page.locator('[data-chart=ranking]');
      await expect(axes).toHaveAttribute('data-status', 'ready');
      await expect(ranking).toHaveAttribute('data-status', 'ready');
      // Each theme draws its own form.
      await expect(axes).toHaveAttribute('data-form', tonal ? 'bars' : 'pills');
      await expect(ranking).toHaveAttribute('data-form', tonal ? 'trends' : 'rings');
      if (tonal) {
        await page.goto(address + '&chart-ranking=bars');
        await expect(ranking).toHaveAttribute('data-form', 'bars');
        await expect(ranking).toHaveAttribute('data-status', 'ready');
      }
      // Both charts begin with the same color.
      const bar = await axes.locator('[data-part=bar]:not([data-dim])').first().evaluate((el) =>
        getComputedStyle(el).backgroundColor
      );
      const first = ranking.locator(
        tonal ? '[data-part=reach]' : '[data-part=rings] [data-shape=arc]:not([data-part=track])',
      ).first();
      await expect(first).toHaveCSS('background-color', bar);
      if (info.project.use.viewport!.width === 390) {
        await expect(axes).toHaveCSS('--ns-chart-height', '12rem');
        for (const chart of [axes, ranking]) {
          const box = (await chart.boundingBox())!;
          expect(box.x + box.width).toBeLessThanOrEqual(390);
        }
      }
      if (tonal) {
        const cards = await page.locator('.ns-stats-grid__card').evaluateAll((cards) =>
          cards.map((card) => card.getBoundingClientRect().toJSON())
        );
        if (info.project.use.viewport!.width === 390) {
          expect(cards[0].width).toBeGreaterThan(3 * cards[1].width);
          expect(cards[1].top).toBe(cards[3].top);
        } else {
          expect(cards[0].height).toBeGreaterThan(cards[1].height);
          await expect(page.locator('.ns-stats-grid__header').nth(1)).toHaveCSS(
            'flex-direction',
            'row',
          );
        }
      }
      const trends = page.locator(
        '.ns-stats-grid__sparkline[inert][aria-hidden=true] .ns-plot[data-chart=trend][aria-hidden=true]',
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
      const lines = shown.locator('svg > path:not([data-part]):visible');
      await expect(lines).toHaveCount(tonal ? 1 : 4);
      const colors = await lines.evaluateAll((paths) =>
        paths.map((path) => {
          const probe = document.createElement('span');
          probe.style.color = 'var(--ns-tone-text)';
          path.closest('.ns-stats-grid__card')!.append(probe);
          const expected = getComputedStyle(probe).color;
          probe.remove();
          return { stroke: getComputedStyle(path).stroke, expected };
        })
      );
      for (const { stroke, expected } of colors) expect(stroke).toBe(expected);
      await expect(shown.locator('[data-part=under]:visible')).toHaveCount(tonal ? 1 : 0);
      await expect(shown.locator('[data-part=dot]:visible')).toHaveCount(0);
      await expect(
        shown.locator(
          ':is([data-part=frame], [data-part=axis-x], [data-part=axis-y], [data-part=grid])',
        ),
      ).toHaveCount(0);
      await expect(shown.first()).toHaveCSS('height', tonal ? '56px' : '28px');
      expect(await root.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      await page.screenshot({ path: info.outputPath(`${theme}-overview.png`), fullPage: true });
      if (tonal) {
        const plot = shown.first();
        const fill = plot.locator('[data-part=under]');
        const initial = await fill.evaluate((el) => getComputedStyle(el).fill);
        await plot.evaluate((el) => el.setAttribute('data-tone', '2'));
        await expect(fill).not.toHaveCSS('fill', initial);
      }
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
      const toolbar = page.locator('.shop-tools');
      await expect(toolbar.locator('[data-selected=true] .ns-toggle-group__count')).toHaveCSS(
        'opacity',
        '1',
      );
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
        const track = await toolbar.locator('[data-part=track]').boundingBox();
        const filters = await toolbar.locator('.shop-filters').boundingBox();
        expect(Math.abs(track!.x + track!.width - filters!.x - filters!.width)).toBeLessThan(2);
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

test(
  'Fluent keeps the editor beside the list only when both fit',
  async ({ page }, info) => {
    const phone = info.project.use.viewport!.width === 390;
    if (!phone) await page.setViewportSize({ width: 1520, height: 1100 });
    await page.goto('assets/fresh-ui/preview/?component=orders&theme=fluent');
    const root = page.locator('html');
    await expect(root).toHaveAttribute('data-preview-ready', 'orders');
    await expect(root).toHaveAttribute('data-component-style', 'style-fluent');
    await expect(page.locator('.ns-page-header__intro')).toHaveCSS('gap', '4px');
    await page.evaluate(() => document.fonts.ready);
    const choice = page.getByRole('checkbox', { name: 'Select SO-10480' });
    await choice.press('Space');
    const row = page.locator('tbody tr[data-state=selected]');
    await expect(row).toHaveCount(1);
    const marker = await row.locator('td').first().evaluate((cell) => {
      const style = getComputedStyle(cell, '::after');
      return [style.width, style.height, style.backgroundColor];
    });
    expect(marker.slice(0, 2)).toEqual(['3px', phone ? '32px' : '16px']);
    expect(marker[2]).not.toBe('rgba(0, 0, 0, 0)');
    if (!phone) {
      const nav = page.locator('[aria-current=page] .ns-dashboard__nav-marker');
      await expect(nav).toHaveCSS('background-color', marker[2]);
      await expect(nav).toHaveCSS('height', '16px');
    }
    const editor = page.getByRole('form', { name: 'Edit order SO-10480' });
    const list = page.locator('.shop-orders');
    const select = editor.getByRole('combobox', { name: 'Shipping method' });
    const edge = await select.evaluate((el) => getComputedStyle(el).borderLeftColor);
    await expect(select).toHaveCSS('border-bottom-color', edge);
    const status = editor.locator('.shop-editor-status');
    await expect(status).toContainText('Shipped');
    const heading = (await editor.getByRole('heading', { name: 'Order SO-10480' }).boundingBox())!;
    const badge = (await status.locator('.ns-badge').boundingBox())!;
    const price = (await status.locator('strong').boundingBox())!;
    const subtitle = (await editor.locator('.ns-card__description').boundingBox())!;
    expect(Math.abs(heading.x - subtitle.x)).toBeLessThan(1);
    expect(badge.x).toBeGreaterThan(heading.x + heading.width);
    expect(Math.abs(badge.y + badge.height / 2 - heading.y - heading.height / 2)).toBeLessThan(1);
    expect(price.x + price.width).toBeCloseTo(subtitle.x + subtitle.width, 0);
    const warning = await page.locator('.ns-alert[data-variant=warning]')
      .boundingBox();
    const summary = await page.locator('.shop-page > .ns-stats-grid').boundingBox();
    expect(warning!.y + warning!.height).toBeLessThan(summary!.y);
    const table = (await list.boundingBox())!;
    const form = (await editor.boundingBox())!;
    if (phone) {
      expect(form.y).toBeGreaterThan(table.y + table.height);
      for (const toggle of await page.locator('.shop-tools .ns-toggle').all()) {
        const box = (await toggle.boundingBox())!;
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.x + box.width).toBeLessThanOrEqual(390);
      }
    } else {
      expect(form.x).toBeGreaterThan(table.x + table.width);
      expect(form.y).toBeLessThan(table.y);
    }
    const field = editor.getByRole('textbox', { name: 'Tracking number' });
    await field.focus();
    await expect(field).toHaveCSS('border-bottom-color', marker[2]);
    await expect(field).toHaveCSS('box-shadow', /inset/);
    const switches = editor.locator('.ns-switch__track');
    await expect(switches.first()).toHaveCSS('width', '40px');
    await expect(switches.first()).toHaveCSS('height', '20px');
    const avatar = row.locator('.ns-avatar');
    const color = await avatar.evaluate((el) => getComputedStyle(el).backgroundColor);
    await expect(page.locator('.shop-item .ns-avatar').nth(2)).toHaveCSS(
      'background-color',
      color,
    );
    expect(await root.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
      true,
    );
    await page.screenshot({
      path: info.outputPath('fluent-orders.png'),
      fullPage: true,
    });
    await field.fill('ZX-129');
    if (!phone) {
      for (const width of [1360, 1280, 1100]) {
        await page.setViewportSize({ width, height: 900 });
        const bounds = await page.locator('.shop-tools .ns-toggle-group').evaluate((group) => {
          const last = group.querySelector('.ns-toggle:last-child')!;
          return [last.getBoundingClientRect().right, group.getBoundingClientRect().right];
        });
        expect(bounds[0]).toBeLessThanOrEqual(bounds[1]);
        const banner = await page.locator('.ns-alert[data-variant=warning]').boundingBox();
        expect(banner!.y).toBeLessThan(
          (await page.locator('.shop-page > .ns-stats-grid').boundingBox())!.y,
        );
        const fits = await page.locator('#order-search').evaluate((input: HTMLInputElement) => {
          const style = getComputedStyle(input);
          const ctx = document.createElement('canvas').getContext('2d')!;
          ctx.font = style.font;
          return ctx.measureText(input.placeholder).width <=
            input.getBoundingClientRect().width - parseFloat(style.paddingLeft) -
              parseFloat(style.paddingRight) - parseFloat(style.borderLeftWidth) -
              parseFloat(style.borderRightWidth);
        });
        expect(fits).toBe(true);
      }
      const stacked = (await list.boundingBox())!;
      expect((await editor.boundingBox())!.y).toBeGreaterThan(
        stacked.y + stacked.height,
      );
    }
    await page.locator('.shop-tools .ns-toggle').filter({ hasText: 'Shipped' })
      .click();
    await expect(field).toHaveValue('ZX-129');
    await expect(avatar).toHaveCSS('background-color', color);
  },
);

test('Fluent uses the chart palette, disabled accents and custom brand colors', async ({ page }) => {
  const root = page.locator('html');
  const brush = (name: string) =>
    root.evaluate((element, token) => {
      const probe = document.createElement('span');
      probe.style.color = 'var(' + token + ')';
      element.append(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    }, name);
  await page.goto('assets/fresh-ui/preview/?component=overview&theme=fluent');
  await expect(root).toHaveAttribute('data-preview-ready', 'overview');
  const ink = await brush('--ns-chart-1');
  await expect(page.locator('[data-chart=axes] [data-part=line] path').first()).toHaveCSS(
    'stroke',
    ink,
  );
  await expect(page.locator('[data-chart=ranking] [data-part=reach]').first()).toHaveCSS(
    'background-color',
    ink,
  );
  await page.goto('assets/fresh-ui/preview/?component=components&theme=fluent');
  await expect(root).toHaveAttribute('data-preview-ready', 'components');
  const disabled = page.locator('button[data-variant=primary]:disabled').filter(
    { hasText: 'Save' },
  );
  await expect(disabled.first()).toHaveCSS(
    'background-color',
    await brush('--ns-fluent-accent-disabled'),
  );
  await expect(disabled.first()).toHaveCSS('opacity', '1');
  const print = page.getByRole('button', { name: 'Print', exact: true }).and(
    page.locator(':disabled'),
  );
  await expect(print.first()).toHaveCSS(
    'background-color',
    await brush('--ns-fluent-control-disabled'),
  );
  await expect(print.first()).toHaveCSS('color', await brush('--ns-fluent-text-disabled'));

  for (const indicator of ['.ns-checkbox__indicator', '.ns-switch__track']) {
    const control = page.locator('.shop-states :disabled:checked + ' + indicator);
    await expect(control).toHaveCSS('background-color', await brush('--ns-fluent-accent-disabled'));
  }
  const input = page.locator('.shop-states .ns-input:disabled');
  await expect(input).toHaveCSS('background-color', await brush('--ns-fluent-control-disabled'));
  await expect(input).toHaveCSS('color', await brush('--ns-fluent-text-disabled'));
  const error = page.locator('.ns-field__control:has(#email)');
  expect(await error.evaluate((el) => getComputedStyle(el, '::after').content)).toContain('!');
  const save = page.getByRole('button', { name: 'Save customer', exact: true });
  await save.hover();
  await page.mouse.down();
  try {
    await expect(save).toHaveCSS('background-color', await brush('--ns-fluent-accent-tertiary'));
  } finally {
    await page.mouse.up();
  }

  await page.goto('assets/fresh-ui/preview/?component=orders&theme=fluent&primary=%23b31b68');
  await expect(root).toHaveAttribute('data-preview-ready', 'orders');
  const shipped = page.locator('tbody .ns-badge').filter({ hasText: 'Shipped' }).first();
  await expect(shipped).toHaveCSS('color', await brush('--ns-primary-text'));
  await expect(shipped).toHaveCSS('background-color', await brush('--ns-primary-subtle'));
  await expect(shipped).toHaveCSS('border-top-color', await brush('--ns-primary-border'));
});
