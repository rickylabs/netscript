import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { AA_TEXT_CONTRAST, contrastRatio } from '../../docs-site/contrast.ts';
import { TOKEN_PRESETS } from '../../../packages/fresh-ui/src/tokens/domain/token-presets.ts';

/** The space between the parts of a menu, and between a menu and a submenu beside it. */
const spaces = {
  'ns-one': [4, 8],
  tonal: [6, 8],
  'studio-workshop': [8, 8],
  brutal: [10, 11],
  terminal: [6, 8],
  tactile: [10, 14],
} as const;
const FORMS = ['band', 'caret', 'index', 'ink', 'inset', 'sheet', 'tiles'];

/** Where a part is, after the page has drawn what the last step changed. */
async function box(part: Locator) {
  await part.page().evaluate(() =>
    new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  );
  return (await part.boundingBox())!;
}
const menu = (page: Page, name: string) => page.getByRole('menu', { name, exact: true });
/** Every menu has its rows in the page. The ones of closed menus do not count. */
const row = (page: Page, name: string) =>
  page.getByRole('menuitem', { name, exact: true }).filter({ visible: true });
const part = (page: Page, side: 'above' | 'below') =>
  page.locator(`.ns-menu-items__part[data-side="${side}"]`).first();
/** The menu in the layer above the page. */
const layer = (page: Page) => page.locator('.ns-menu-items__content:popover-open').first();
const ground = (part: Locator) =>
  part.evaluate((node) => {
    const { backgroundColor, backgroundImage } = getComputedStyle(node);
    return `${backgroundColor} ${backgroundImage}`;
  });

async function visit(page: Page, theme = 'ns-one', more = ''): Promise<void> {
  const scheme = await page.evaluate(() =>
    matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  );
  await page.goto(
    `/?fixture=nested-menus&preset=${encodeURIComponent(theme)}&scheme=${scheme}${more}`,
  );
  await expect(page.getByRole('heading', { name: 'Nested menus' })).toBeVisible();
}

/** Nothing in the page moves. */
const atRest = (page: Page) =>
  expect.poll(() => page.evaluate(() => document.getAnimations().length)).toBe(0);

/** The bar moves down, so the window has less space below it. */
const moveBar = (page: Page, down: number) =>
  page.locator('main').evaluate((main, down) => {
    main.style.cssText = `position: fixed; inset: ${down}px 0 auto`;
  }, down);

/** Rows that something else covers, of all rows inside their menu. */
const coveredRows = (page: Page) =>
  page.evaluate(() => {
    const frame = document.querySelector('.ns-menu-items__content:popover-open')!
      .getBoundingClientRect();
    return [...document.querySelectorAll<HTMLElement>('.ns-menu-items__item')].filter((row) => {
      const { x, y, width, height } = row.getBoundingClientRect();
      if (!width || y < frame.top || y + height > frame.bottom) return false;
      return [0.1, 0.5, 0.9].some((down) =>
        document.elementFromPoint(x + width / 2, y + height * down)?.closest('button') !== row
      );
    }).map((row) => row.textContent);
  });

/** The whole layer is in the window. */
async function expectInWindow(page: Page): Promise<void> {
  const { width, height } = page.viewportSize()!, at = await box(layer(page));
  expect(at.x).toBeGreaterThanOrEqual(0);
  expect(at.y).toBeGreaterThanOrEqual(0);
  expect(at.x + at.width).toBeLessThanOrEqual(width);
  expect(at.y + at.height).toBeLessThanOrEqual(height);
}

test.describe('on a phone', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 360, height: 780 } });

  for (const [theme, [space]] of Object.entries(spaces)) {
    test(`nested-menus/${theme}-opens-a-submenu-below-its-row @touch`, async ({ page }) => {
      await visit(page, theme);
      await row(page, 'Order 1042').tap();
      const closed = await box(layer(page)), next = await box(row(page, 'Status'));
      await row(page, 'Send to').tap();

      // Three parts with the same space between them.
      const submenu = await box(menu(page, 'Send to'));
      const above = await box(part(page, 'above')), below = await box(part(page, 'below'));
      expect(submenu.y - above.y - above.height).toBeCloseTo(space, 0);
      expect(below.y - submenu.y - submenu.height).toBeCloseTo(space, 0);
      expect([submenu.x, submenu.width]).toEqual([closed.x, closed.width]);
      expect((await box(row(page, 'Status'))).y).toBeGreaterThan(next.y + 60);
      expect(await coveredRows(page)).toEqual([]);
      await expectInWindow(page);
      const gap = menu(page, 'Send to').locator('..');
      expect(
        await gap.evaluate((node) => getComputedStyle(node, '::before').backgroundColor),
      ).not.toBe('rgba(0, 0, 0, 0)');
      await expect(menu(page, 'Send to')).toBeVisible();
      await expect(row(page, 'Send to')).toHaveAttribute('aria-expanded', 'true');

      // A second tap closes it, and everything is as before.
      await row(page, 'Send to').tap();
      await expect(menu(page, 'Send to')).toBeHidden();
      await expect(row(page, 'Send to')).toHaveAttribute('aria-expanded', 'false');
      expect(await box(layer(page))).toEqual(closed);
      expect(await box(row(page, 'Status'))).toEqual(next);
      expect(await ground(row(page, 'Send to'))).toBe(await ground(row(page, 'Status')));
    });
  }

  test('nested-menus/one-submenu-makes-room-for-the-next @touch', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await visit(page, 'cupertino');
    await row(page, 'Order 1042').tap();
    await row(page, 'Send to').tap();
    await expect(page.locator('[data-dark][data-open]')).toHaveCount(1);
    // The first level stays dark, never two submenus are there at a time, and the row of each one
    // keeps its color until it has closed.
    await page.evaluate(() => {
      const seen: string[] = [];
      Object.assign(globalThis, { seen });
      const look = () => {
        const shown = document.querySelectorAll('[data-shown]');
        const { color } = getComputedStyle(shown[0].firstElementChild!);
        seen.push(`${shown.length} ${shown[0].hasAttribute('data-dark')} ${color}`);
        requestAnimationFrame(look);
      };
      look();
    });
    await row(page, 'Status').tap();
    await expect(page.getByRole('menuitemradio', { name: 'Packed' })).toBeVisible();
    await expect(menu(page, 'Send to')).toBeHidden();
    await expect(page.locator('[data-dark][data-open]')).toHaveCount(1);
    // The gap takes the place of the line after this row.
    const line = page.locator('[data-open] + hr');
    await expect(line).toHaveCSS('opacity', '0');
    await expect(line).toHaveCSS('height', '0px');
    const color = await row(page, 'Status').evaluate((node) => getComputedStyle(node).color);
    expect(color).not.toBe(
      await row(page, 'Send to').evaluate((node) => getComputedStyle(node).color),
    );
    expect(
      await page.evaluate(() => [...new Set((globalThis as unknown as { seen: string[] }).seen)]),
    ).toEqual([`1 true ${color}`]);
  });

  test('nested-menus/a-tap-leaves-no-row-lit @touch', async ({ page }) => {
    for (const theme of ['ns-one', ...FORMS.map((form) => `ns-one ${form}`)]) {
      await visit(page, theme);
      await row(page, 'Order 1042').tap();
      const mine = page.getByRole('menuitemcheckbox', { name: 'Assign to me' });
      await mine.tap();
      await expect(mine).toHaveAttribute('aria-checked', 'false');
      expect(await ground(mine), theme).toBe(await ground(row(page, 'Edit order')));
    }
  });

  test('nested-menus/an-action-closes-the-family-and-a-choice-does-not @touch', async ({ page }) => {
    await visit(page);
    await row(page, 'Order 1042').tap();
    await row(page, 'Status').tap();
    const packed = page.getByRole('menuitemradio', { name: 'Packed' });
    await packed.tap();
    await expect(packed).toHaveAttribute('aria-checked', 'true');
    await expect(menu(page, 'Status')).toBeVisible();
    await row(page, 'Send to').tap();
    await row(page, 'Carrier').tap();
    await expect(page.getByText('Last action: Carrier')).toBeVisible();
    await expect(page.locator('.ns-menu-items__content:popover-open')).toHaveCount(0);
    // The next time the menu starts without an open submenu.
    await row(page, 'Order 1042').tap();
    await expect(menu(page, 'Order 1042')).toBeVisible();
    await expect(menu(page, 'Send to')).toBeHidden();
  });

  test('nested-menus/a-third-level-opens-in-the-second @touch', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    for (const theme of ['ns-one', 'tonal', 'brutal'] as const) {
      await visit(page, theme);
      await row(page, 'Send').tap();
      await row(page, 'Send to').tap();
      const color = (name: string) =>
        row(page, name).evaluate((node) => getComputedStyle(node).color);
      const bright = await color('Accounting'), dark = await color('Print');
      expect(bright).not.toBe(dark);
      await atRest(page);
      await row(page, 'Warehouse').tap();
      await expect(menu(page, 'Warehouse')).toBeVisible();
      await atRest(page);
      expect([await color('Accounting'), await color('Basel')]).toEqual([dark, bright]);
      expect(await coveredRows(page)).toEqual([]);
      await expectInWindow(page);
      const [first, second, third] = await Promise.all(
        ['Send', 'Send to', 'Warehouse'].map((name) => box(menu(page, name))),
      );
      // The last row of the second level opens the third, and the space below is the same.
      const rest = await box(part(page, 'below')), [space] = spaces[theme];
      expect(rest.y - third.y - third.height, theme).toBeCloseTo(space, 0);
      expect(third.x).toBe(second.x);
      expect(third.width).toBe(first.width);
      // The second level does not cut the shadow of the third.
      await expect(menu(page, 'Send to')).toHaveCSS('overflow', 'visible');
      // The first level closes both.
      await row(page, 'Send to').tap();
      await expect(menu(page, 'Warehouse')).toBeHidden();
      await expect(menu(page, 'Send to')).toBeHidden();
    }
  });

  test('nested-menus/a-third-level-scrolls-in-a-low-window @touch', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 330 });
    await visit(page);
    await row(page, 'Send').tap();
    await row(page, 'Send to').tap();
    await row(page, 'Warehouse').tap();
    await expect(row(page, 'Zurich')).toBeInViewport({ ratio: 1 });
    await expect(row(page, 'Warehouse')).toBeInViewport({ ratio: 1 });
    await expectInWindow(page);
    expect(await coveredRows(page)).toEqual([]);
  });
});

test.describe('without room beside the menu', () => {
  test.skip(({ viewport }) => viewport!.width > 700, 'A wide window has room beside the menu.');

  test('nested-menus/keys-stay-in-their-level', async ({ page }) => {
    await visit(page);
    await row(page, 'Order 1042').press('ArrowDown');
    await expect(row(page, 'Edit order')).toBeFocused();
    await row(page, 'Send to').press('ArrowRight');
    await expect(row(page, 'Warehouse')).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(row(page, 'Accounting')).toBeFocused();
    // No row of this level starts with E, and the first level does not answer.
    await page.keyboard.press('e');
    await expect(row(page, 'Accounting')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(row(page, 'Warehouse')).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(menu(page, 'Send to')).toBeHidden();
    await expect(row(page, 'Send to')).toBeFocused();

    await page.keyboard.press('Enter');
    await expect(row(page, 'Warehouse')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu(page, 'Send to')).toBeHidden();
    await expect(menu(page, 'Order 1042')).toBeVisible();
    await expect(row(page, 'Send to')).toBeFocused();

    // An open submenu is no part of the way through the first level.
    await page.keyboard.press('Enter');
    await row(page, 'Send to').focus();
    await page.keyboard.press('ArrowDown');
    await expect(row(page, 'Status')).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('menuitemradio', { name: 'Paid' })).toBeFocused();
    await expect(menu(page, 'Send to')).toBeHidden();
  });

  test('nested-menus/a-menu-near-the-end-of-the-window-stays-at-its-button', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 600 });
    for (const [down, side] of [[170, 'below'], [270, 'above']] as const) {
      await visit(page);
      await moveBar(page, down);
      const button = await box(row(page, 'Order 1042'));
      await row(page, 'Order 1042').click();
      const closed = await box(layer(page));
      expect(closed.y > button.y).toBe(side === 'below');
      await row(page, 'Send to').click();
      await expect(row(page, 'Accounting')).toBeInViewport({ ratio: 1 });
      await expect(row(page, 'Send to')).toBeInViewport({ ratio: 1 });
      await expectInWindow(page);
      expect(await coveredRows(page)).toEqual([]);
      // The edge at the button does not move, and the menu grows on the other side.
      const open = await box(layer(page));
      if (side === 'below') expect(open.y).toBe(closed.y);
      else expect(open.y + open.height).toBeCloseTo(closed.y + closed.height, 0);
      expect(open.height).toBeGreaterThan(closed.height);
      // A menu that is longer than its room keeps the space below its last row.
      const last = await box(row(page, 'Cancel order')), rest = await box(part(page, 'below'));
      expect(rest.y + rest.height).toBeGreaterThanOrEqual(last.y + last.height + 4);
      await expect(layer(page)).toHaveAttribute('data-framed');
      await row(page, 'Send to').click();
      await expect(menu(page, 'Send to')).toBeHidden();
      expect(await box(layer(page))).toEqual(closed);
      await expect(layer(page)).not.toHaveAttribute('data-framed');
    }
  });

  test('nested-menus/an-open-menu-keeps-its-room-in-a-lower-window', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 780 });
    await visit(page);
    await moveBar(page, 300);
    const button = await box(row(page, 'Order 1042'));
    await row(page, 'Order 1042').click();
    const closed = await box(layer(page));
    await row(page, 'Send to').click();
    const open = await box(layer(page));
    // The bar of a phone browser comes back: the menu stays on its side and scrolls.
    await page.setViewportSize({ width: 390, height: 724 });
    await expect(layer(page)).toHaveAttribute('data-framed');
    expect((await box(layer(page))).y).toBe(open.y);
    // Almost no room is left below the button, so the menu goes to the other side.
    await page.setViewportSize({ width: 390, height: 420 });
    await expect.poll(async () => (await box(layer(page))).y).toBeLessThan(button.y);
    expect((await box(layer(page))).height).toBeGreaterThan(closed.height);
    await expectInWindow(page);
    expect(await coveredRows(page)).toEqual([]);
  });

  test('nested-menus/a-menu-that-scrolls-keeps-its-frame', async ({ page }) => {
    for (const theme of ['ns-one', 'bloom', 'brutal', 'tactile']) {
      await visit(page, theme);
      await row(page, 'All').click();
      const shadow = await layer(page).evaluate((node) => getComputedStyle(node).boxShadow);
      await row(page, 'More orders').click();
      await expect(row(page, 'Shipped')).toBeInViewport({ ratio: 1 });
      await expect(row(page, 'More orders')).toBeInViewport({ ratio: 1 });
      await expectInWindow(page);
      expect(shadow).not.toBe('none');
      await expect(layer(page)).toHaveCSS('box-shadow', shadow);
      // The third part goes on until the last row.
      await row(page, 'Order 1040').scrollIntoViewIfNeeded();
      const last = await box(row(page, 'Order 1040')), rest = await box(part(page, 'below'));
      expect(rest.y + rest.height).toBeGreaterThanOrEqual(last.y + last.height);
      expect(await coveredRows(page)).toEqual([]);
    }
  });

  test('nested-menus/a-submenu-longer-than-the-window-keeps-its-row-in-view', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 150 });
    await visit(page);
    await moveBar(page, 0);
    await row(page, 'All').click();
    await row(page, 'More orders').click();
    await expect(row(page, 'More orders')).toBeInViewport({ ratio: 1 });
    await expect(row(page, 'Paid')).toBeInViewport({ ratio: 1 });
  });

  test('nested-menus/an-app-takes-the-open-row-away', async ({ page }) => {
    const without = (...ids: string[]) =>
      page.evaluate((detail) => dispatchEvent(new CustomEvent('without', { detail })), ids);
    await page.setViewportSize({ width: 390, height: 600 });
    await visit(page);
    await moveBar(page, 170);
    await row(page, 'Order 1042').click();
    await without('state');
    const one = await box(layer(page));
    await without('send', 'state');
    const none = await box(layer(page));
    // The menu has the same size and place as one that never had an open submenu.
    for (const [gone, size] of [[['state'], one], [['send', 'state'], none]] as const) {
      await without();
      await row(page, 'Status').click();
      await expect(menu(page, 'Status')).toBeVisible();
      await row(page, 'Edit order').focus();
      await without(...gone);
      await expect(page.locator('[data-shown]')).toHaveCount(0);
      expect(await box(layer(page))).toEqual(size);
      expect(await layer(page).getAttribute('style')).not.toContain('max-block-size');
      // The row comes back closed.
      await without();
      await expect(row(page, 'Status')).toHaveAttribute('aria-expanded', 'false');
      await expect(menu(page, 'Status')).toBeHidden();
    }
  });

  test('nested-menus/a-context-menu-grows-in-the-window', async ({ page }) => {
    await visit(page);
    const { height } = page.viewportSize()!, area = page.getByRole('group', { name: /SO-/ });
    await moveBar(page, height - 420);
    const y = Math.floor((await box(area)).y);
    await page.mouse.click(40, y + 5, { button: 'right' });
    const closed = await box(layer(page));
    expect([closed.x, closed.y]).toEqual([40, y + 5]);
    await row(page, 'Send to').click();
    const open = await box(layer(page));
    expect([open.x, open.y + open.height]).toEqual([40, height]);
    expect(await coveredRows(page)).toEqual([]);
    await row(page, 'Send to').click();
    await expect(menu(page, 'Send to')).toBeHidden();
    expect(await box(layer(page))).toEqual(closed);
  });

  test('nested-menus/every-form-shows-the-open-row', async ({ page }) => {
    for (const theme of ['ns-one', 'tonal']) {
      for (const form of FORMS) {
        await visit(page, `${theme} ${form}`);
        await row(page, 'Order 1042').click();
        const closed = await look(row(page, 'Send to'));
        await row(page, 'Send to').click();
        await page.mouse.move(0, 0);
        // A checked row does not look like the chosen one.
        const mine = page.getByRole('menuitemcheckbox', { name: 'Assign to me' });
        expect(await look(mine), `${theme} ${form}`).not.toEqual(await look(row(page, 'Send to')));
        expect(await look(row(page, 'Send to')), `${theme} ${form}`).not.toEqual(closed);
        expect(await painted(row(page, 'Send to')), `${theme} ${form}`)
          .not.toBe(await painted(row(page, 'Edit order')));
        expect(await coveredRows(page)).toEqual([]);
        // One arrow in the row, from the menu or from the form.
        const drawn = await row(page, 'Send to').evaluate((node) => {
          const { content, display } = getComputedStyle(node, '::after');
          return content !== 'none' && display !== 'none';
        });
        expect(drawn, `${theme} ${form}`).toBe(false);
        const [above, submenu] = await Promise.all([part(page, 'above'), menu(page, 'Send to')]
          .map(box));
        const [space] = spaces[theme as 'ns-one' | 'tonal'];
        expect(submenu.y - above.y - above.height, `${theme} ${form}`).toBeCloseTo(space, 0);
      }
    }
  });

  test('nested-menus/both-levels-are-readable', async ({ page }) => {
    test.setTimeout(60_000);
    for (const { id } of TOKEN_PRESETS) {
      await visit(page, id);
      await row(page, 'Send').click();
      await row(page, 'Send to').click();
      await row(page, 'Warehouse').click();
      await page.mouse.move(0, 0);
      expect(await lowestContrast(page), id).toBeGreaterThanOrEqual(AA_TEXT_CONTRAST);
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      await row(page, 'Order 1042').click();
      await row(page, 'Send to').click();
      await page.mouse.move(0, 0);
      expect(await lowestContrast(page), id).toBeGreaterThanOrEqual(AA_TEXT_CONTRAST);
    }
  });

  test('nested-menus/high-contrast-draws-every-part', async ({ page }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    for (const theme of ['ns-one', 'tonal', 'tactile']) {
      await visit(page, theme);
      await row(page, 'Order 1042').click();
      await row(page, 'Send to').click();
      await page.mouse.move(0, 0);
      for (const side of ['above', 'below'] as const) {
        const style = await part(page, side).evaluate((node) => {
          const { borderTopWidth, borderTopStyle } = getComputedStyle(node);
          return [borderTopWidth, borderTopStyle];
        });
        expect(style, theme).toEqual(['1px', 'solid']);
      }
      const highlight = await page.evaluate(() => {
        const probe = document.body.appendChild(document.createElement('i'));
        probe.style.cssText = 'forced-color-adjust: none; background-color: Highlight';
        return getComputedStyle(probe).backgroundColor;
      });
      await expect(row(page, 'Send to')).toHaveCSS('background-color', highlight);
    }
  });

  test('nested-menus/motion-follows-the-theme-and-the-reader', async ({ page }) => {
    const moves = () =>
      menu(page, 'Send to').evaluate((node) =>
        [
          ...new Set(
            node.parentElement!.getAnimations().map(({ effect }) => {
              const { duration, easing } = effect!.getTiming();
              return `${duration} ${easing}`;
            }),
          ),
        ].join()
      );
    for (
      const [motion, theme, timing] of [
        ['reduce', 'ns-one', ''],
        ['no-preference', 'ns-one', '260 cubic-bezier(0.2, 0.8, 0.2, 1)'],
        ['no-preference', 'pixel', '260 steps(4)'],
        ['no-preference', 'terminal', ''],
      ] as const
    ) {
      await page.emulateMedia({ reducedMotion: motion });
      await visit(page, theme);
      await row(page, 'Order 1042').click();
      // The rows below move down with the submenu, and never faster than it grows.
      await page.evaluate(() => {
        const spaces: number[] = [];
        Object.assign(globalThis, { spaces });
        const look = () => {
          const submenu = document.querySelector('[data-shown] [role="menu"]');
          const rest = document.querySelector('[data-shown] > [data-side="below"]');
          if (submenu && rest) {
            spaces.push(rest.getBoundingClientRect().top - submenu.getBoundingClientRect().bottom);
          }
          requestAnimationFrame(look);
        };
        look();
      });
      await row(page, 'Send to').click();
      await expect(menu(page, 'Send to')).toBeVisible();
      expect(await moves(), `${motion} ${theme}`).toBe(timing);
      await expect.poll(moves).toBe('');
      const seen = await page.evaluate(() =>
        (globalThis as unknown as { spaces: number[] }).spaces
      );
      expect(Math.min(...seen)).toBeGreaterThanOrEqual(-1);
      expect(seen).toEqual(seen.toSorted((a, b) => a - b));
    }
  });
});

test.describe('with room beside the menu', () => {
  test.skip(({ viewport }) => viewport!.width < 700, 'A narrow window has no room for this.');

  for (const [theme, [, space]] of Object.entries(spaces)) {
    test(`nested-menus/${theme}-opens-a-submenu-beside-its-row`, async ({ page }) => {
      for (const direction of ['ltr', 'rtl']) {
        await visit(page, theme, `&dir=${direction}`);
        await row(page, 'Send').click();
        await row(page, 'Send to').press(direction === 'ltr' ? 'ArrowRight' : 'ArrowLeft');
        await expect(row(page, 'Carrier')).toBeFocused();
        await row(page, 'Warehouse').press(direction === 'ltr' ? 'ArrowRight' : 'ArrowLeft');
        await expect(row(page, 'Basel')).toBeFocused();
        for (
          const [outer, name, first] of [
            ['Send', 'Send to', 'Carrier'],
            ['Send to', 'Warehouse', 'Basel'],
          ]
        ) {
          const from = await box(menu(page, outer)), to = await box(menu(page, name));
          const away = direction === 'ltr' ? to.x - from.x - from.width : from.x - to.x - to.width;
          expect(away, `${name} ${direction}`).toBeCloseTo(space, 0);
          expect((await box(row(page, first))).y).toBeCloseTo((await box(row(page, name))).y, 0);
        }
        await page.keyboard.press(direction === 'ltr' ? 'ArrowLeft' : 'ArrowRight');
        await expect(row(page, 'Warehouse')).toBeFocused();
        await expect(menu(page, 'Send to')).toBeVisible();
      }
    });
  }

  test('nested-menus/a-mouse-opens-a-submenu-by-resting-on-its-row', async ({ page }) => {
    await visit(page);
    await row(page, 'Order 1042').click();
    await expect(row(page, 'Edit order')).toBeFocused();
    await row(page, 'Send to').hover();
    await expect(menu(page, 'Send to')).toBeVisible();
    // The focus stays, and a click does not close what the mouse has opened.
    await expect(row(page, 'Edit order')).toBeFocused();
    await row(page, 'Send to').click();
    await expect(menu(page, 'Send to')).toBeVisible();

    // The way to the submenu goes over the next row.
    const from = await box(row(page, 'Status')), to = await box(row(page, 'Accounting'));
    await page.mouse.move(from.x + from.width - 20, from.y + 4);
    await page.waitForTimeout(100);
    await page.mouse.move(to.x + 20, to.y + 10, { steps: 3 });
    await page.waitForTimeout(300);
    await expect(menu(page, 'Send to')).toBeVisible();
    await expect(menu(page, 'Status')).toBeHidden();

    // Resting on it opens its own submenu.
    await row(page, 'Status').hover();
    await expect(menu(page, 'Status')).toBeVisible();
    await expect(menu(page, 'Send to')).toBeHidden();
    // A row without a submenu closes it.
    await row(page, 'Edit order').hover();
    await expect(menu(page, 'Status')).toBeHidden();
  });

  test('nested-menus/a-row-that-moves-to-a-resting-mouse-asks-nothing', async ({ page }) => {
    await visit(page);
    await moveBar(page, 100);
    await row(page, 'Send').click();
    await row(page, 'Send to').click();
    await expect(row(page, 'Carrier')).toBeFocused();
    // The next row is now under the mouse.
    const { height } = await box(row(page, 'Send to'));
    await moveBar(page, 100 - height);
    await expect.poll(() => row(page, 'Archive').evaluate((node) => node.matches(':hover')))
      .toBe(true);
    await page.waitForTimeout(300);
    await expect(menu(page, 'Send to')).toBeVisible();
    await expect(row(page, 'Carrier')).toBeFocused();
    // One step of the mouse, and it counts.
    const { x, y } = await box(row(page, 'Archive'));
    await page.mouse.move(x + 30, y + 10);
    await expect(menu(page, 'Send to')).toBeHidden();

    // The row comes back while its submenu is open. After a key has closed it, one step opens it.
    await row(page, 'Send to').press('ArrowRight');
    await moveBar(page, 100);
    await expect.poll(() => row(page, 'Send to').evaluate((node) => node.matches(':hover')))
      .toBe(true);
    await page.keyboard.press('ArrowLeft');
    await expect(menu(page, 'Send to')).toBeHidden();
    await page.mouse.move(x + 32, y + 10);
    await expect(menu(page, 'Send to')).toBeVisible();
  });

  test('nested-menus/a-submenu-moves-when-the-window-changes', async ({ page }) => {
    await visit(page);
    await row(page, 'Order 1042').click();
    await row(page, 'Send to').press('ArrowRight');
    const beside = await box(menu(page, 'Send to')), outer = await box(menu(page, 'Order 1042'));
    expect(beside.x).toBeGreaterThan(outer.x + outer.width);
    await page.setViewportSize({ width: 390, height: 780 });
    await expect(part(page, 'above')).toBeVisible();
    expect((await box(menu(page, 'Send to'))).x).toBe((await box(menu(page, 'Order 1042'))).x);
    expect(await coveredRows(page)).toEqual([]);
    await page.setViewportSize({ width: 1280, height: 780 });
    await expect(part(page, 'above')).toHaveCount(0);
    expect(await box(menu(page, 'Send to'))).toEqual(beside);
  });

  test('nested-menus/three-levels-move-when-the-window-changes', async ({ page }) => {
    const wide = 1280, middle = 660, narrow = 390;
    // From the first menu, which the browser can leave at the other edge of its button.
    const places = async () => {
      const [first, ...inner] = await Promise.all(
        ['Send', 'Send to', 'Warehouse'].map((name) => box(menu(page, name))),
      );
      return [first, ...inner].map((at) => ({ ...at, x: at.x - first.x, y: at.y - first.y }));
    };
    for (const widths of [[wide, middle, narrow, wide], [narrow, wide, narrow]]) {
      await page.setViewportSize({ width: widths[0], height: 780 });
      await visit(page);
      await row(page, 'Send').click();
      await row(page, 'Send to').press('ArrowRight');
      await row(page, 'Warehouse').press('ArrowRight');
      await expect(row(page, 'Basel')).toBeFocused();
      const before = await places();
      for (const width of widths.slice(1)) {
        await page.setViewportSize({ width, height: 780 });
        // The second level stands beside the first one, and only the third has no room there.
        const second = page.locator('.ns-menu-items__submenu', { has: row(page, 'Send to') });
        await expect(second).toHaveAttribute('data-place', width === narrow ? 'below' : 'beside');
        await expect(row(page, width === middle ? 'Basel' : 'Carrier')).toBeFocused();
        await expect(part(page, 'above')).toHaveCount(width === wide ? 0 : 1);
        // Only a menu with an open submenu in it holds its place.
        const held = [];
        for (const name of ['Send', 'Send to']) {
          const style = await menu(page, name).getAttribute('style');
          if (style?.includes('max-block-size')) held.push(name);
        }
        expect(held, `${width}`)
          .toEqual(width === wide ? [] : width === middle ? ['Send to'] : ['Send']);
      }
      // The third level opens again where it was.
      await expect(menu(page, 'Warehouse')).toBeHidden();
      await row(page, 'Warehouse').press('ArrowRight');
      await expect(row(page, 'Basel')).toBeFocused();
      expect(await places()).toEqual(before);
    }
  });

  test('nested-menus/a-submenu-beside-its-menu-keeps-off-the-edge', async ({ page }) => {
    await visit(page);
    await row(page, 'Order 1042').click();
    await row(page, 'Send to').press('ArrowRight');
    const seen = new Set<string>();
    for (let width = 460; width > 380; width -= 4) {
      await page.setViewportSize({ width, height: 780 });
      await expect(row(page, 'Warehouse')).toBeFocused();
      const outer = await box(menu(page, 'Order 1042')), inner = await box(menu(page, 'Send to'));
      if (inner.x === outer.x) {
        seen.add('below');
        continue;
      }
      seen.add('beside');
      expect(inner.x + inner.width, `${width}`).toBeLessThanOrEqual(width - 8);
    }
    expect([...seen]).toEqual(['beside', 'below']);
  });
});

/** What marks a row: its ground, line, text and what stands before and after it. */
function look(part: Locator): Promise<string[]> {
  return part.evaluate((node) => {
    const own = getComputedStyle(node), after = getComputedStyle(node, '::after');
    return [
      own.backgroundColor,
      own.backgroundImage,
      own.borderColor,
      own.color,
      own.textDecorationLine,
      after.content,
    ];
  });
}

/** The ground of a row on the screen: the colour of most of its points. */
async function painted(row: Locator): Promise<string> {
  const picture = (await row.screenshot()).toString('base64');
  return row.evaluate(async (_, picture) => {
    const image = new Image();
    image.src = `data:image/png;base64,${picture}`;
    await image.decode();
    const canvas = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
    canvas.drawImage(image, 0, 0);
    const points = new Uint32Array(
      canvas.getImageData(0, 0, image.width, image.height).data.buffer,
    );
    const count = new Map<number, number>();
    for (const point of points) count.set(point, (count.get(point) ?? 0) + 1);
    return [...count].sort((a, b) => b[1] - a[1])[0][0].toString(16);
  }, picture);
}

/** The lowest contrast of a text in the open menus with the worst point of its ground. */
async function lowestContrast(page: Page): Promise<number> {
  const words = await layer(page).evaluate((menu) => {
    const canvas = document.createElement('canvas').getContext('2d')!;
    const texts = document.createTreeWalker(menu, NodeFilter.SHOW_TEXT), words = [];
    for (let text = texts.nextNode(); text; text = texts.nextNode()) {
      const range = document.createRange();
      range.selectNodeContents(text);
      const { x, y, width, height } = range.getBoundingClientRect();
      if (!width) continue;
      canvas.fillStyle = getComputedStyle(text.parentElement!).color;
      canvas.fillRect(0, 0, 1, 1);
      const [red, green, blue] = canvas.getImageData(0, 0, 1, 1).data;
      words.push({ ink: `rgb(${red}, ${green}, ${blue})`, x, y, width, height });
    }
    menu.style.setProperty('-webkit-text-fill-color', 'transparent');
    return words;
  });
  const picture = (await page.screenshot()).toString('base64');
  await layer(page).evaluate((menu) => menu.style.removeProperty('-webkit-text-fill-color'));
  const grounds = await page.evaluate(async ({ picture, words }) => {
    const image = new Image();
    image.src = `data:image/png;base64,${picture}`;
    await image.decode();
    const canvas = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
    canvas.drawImage(image, 0, 0);
    return words.map(({ ink, x, y, width, height }) => {
      const { data } = canvas.getImageData(x, y, width, height), seen = new Set<string>();
      for (let at = 0; at < data.length; at += 4) {
        seen.add(`rgb(${data[at]}, ${data[at + 1]}, ${data[at + 2]})`);
      }
      return { ink, grounds: [...seen] };
    });
  }, { picture, words });
  return Math.min(
    ...grounds.flatMap(({ ink, grounds }) => grounds.map((ground) => contrastRatio(ink, ground))),
  );
}
