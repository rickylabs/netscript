import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { AA_TEXT_CONTRAST, contrastRatio } from '../../docs-site/contrast.ts';
import { TOKEN_PRESETS } from '../../../packages/fresh-ui/src/tokens/domain/token-presets.ts';

/** Radius of a card and of a menu, width of the line, and the distance to the button. */
const surfaces = {
  'ns-one': ['8px', '8px', '1px', 8],
  'studio-utility': ['0px', '0px', '1px', 8],
  'studio-cloud': ['20px', '16px', '0px', 8],
  'studio-playful': ['28px', '28px', '0px', 13],
  'cupertino': ['22px', '18px', '1px', 8],
  'tonal': ['28px', '20px', '0px', 13],
  'brutal': ['12px', '12px', '2px', 11],
  'terminal': ['8px', '8px', '1px', 18],
  'tactile': ['24px', '24px', '1px', 14],
} as const;

const look = (surface: Locator) =>
  surface.evaluate((node) => {
    const { backdropFilter, background, borderTop, borderRadius, boxShadow } = getComputedStyle(
      node,
    );
    return { backdropFilter, background, borderTop, borderRadius, boxShadow };
  });
const box = async (part: Locator) => (await part.boundingBox())!;
const menu = (page: Page, name: string) => page.getByRole('menu', { name, exact: true });
const button = (page: Page, name: string) => page.getByRole('menuitem', { name, exact: true });
const card = (page: Page) => page.getByRole('region', { name: 'Maya Rossi' });
const popover = (page: Page) => page.locator('[data-scope="popover"]:popover-open');

async function visit(page: Page, theme: string, more = ''): Promise<void> {
  const scheme = await page.evaluate(() =>
    matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  );
  await page.goto(`/?fixture=floating&preset=${theme}&scheme=${scheme}${more}`);
  await expect(page.getByRole('heading', { name: 'Floating surfaces' })).toBeVisible();
}

/** A surface with its whole box inside the page. */
async function expectOnScreen(page: Page, surface: Locator): Promise<void> {
  const { width, height } = page.viewportSize()!, at = await box(surface);
  expect(at.x).toBeGreaterThanOrEqual(0);
  expect(at.y).toBeGreaterThanOrEqual(0);
  expect(at.x + at.width).toBeLessThanOrEqual(width);
  expect(at.y + at.height).toBeLessThanOrEqual(height);
}

type Clip = { x: number; y: number; width: number; height: number };

/** Every color that the page paints in one place. */
async function colorsOf(page: Page, clip: Clip): Promise<string[]> {
  const picture = (await page.screenshot({ clip })).toString('base64');
  return page.evaluate(async (picture) => {
    const image = new Image();
    image.src = `data:image/png;base64,${picture}`;
    await image.decode();
    const canvas = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
    canvas.drawImage(image, 0, 0);
    const { data } = canvas.getImageData(0, 0, image.width, image.height),
      seen = new Set<string>();
    for (let at = 0; at < data.length; at += 4) {
      seen.add(`rgb(${data.slice(at, at + 3).join(', ')})`);
    }
    return [...seen];
  }, picture);
}

/** The contrast of the last words of a part with the worst point of what is painted behind them. */
async function contrastOf(page: Page, part: Locator): Promise<number> {
  const { ink, clip } = await part.evaluate((node: HTMLElement) => {
    const canvas = document.createElement('canvas').getContext('2d')!,
      words = document.createRange();
    canvas.fillStyle = getComputedStyle(node).color;
    canvas.fillRect(0, 0, 1, 1);
    words.selectNodeContents(node.lastChild!);
    const { x, y, width, height } = words.getBoundingClientRect();
    node.style.setProperty('-webkit-text-fill-color', 'transparent');
    return {
      ink: `rgb(${canvas.getImageData(0, 0, 1, 1).data.slice(0, 3).join(', ')})`,
      clip: { x, y, width, height },
    };
  });
  const grounds = await colorsOf(page, clip);
  await part.evaluate((node: HTMLElement) => node.removeAttribute('style'));
  return Math.min(...grounds.map((ground) => contrastRatio(ink, ground)));
}

for (const [theme, [cardRadius, menuRadius, line, distance]] of Object.entries(surfaces)) {
  test(`floating/${theme}-has-one-surface-for-every-part`, async ({ page }) => {
    await visit(page, theme);
    await page.getByRole('button', { name: 'Share' }).click();
    const surface = await look(popover(page));
    expect(surface.borderRadius).toBe(cardRadius);
    expect(surface.borderTop).toMatch(new RegExp(`^${line} `));
    await page.keyboard.press('Escape');
    await expect(popover(page)).toHaveCount(0);

    await page.getByRole('button', { name: 'Maya Rossi' }).hover();
    await expect(card(page)).toBeVisible();
    expect(await look(card(page))).toEqual(surface);

    const order = button(page, 'Order');
    await order.click();
    const opened = await look(menu(page, 'Order')), at = await box(order);
    // The rows of Tonal are tiles on the ground of the page.
    const { background } = theme === 'tonal' ? opened : surface;
    expect(opened).toEqual({ ...surface, background, borderRadius: menuRadius });
    const top = (await box(menu(page, 'Order'))).y;
    expect(Math.round(top - at.y - at.height)).toBe(distance);
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'SO-10479' }).click({ button: 'right' });
    expect(await look(menu(page, 'Order SO-10479'))).toEqual(opened);
  });
}

test('floating/the-card-of-bloom-has-a-notch-for-the-picture', async ({ page }) => {
  await visit(page, 'bloom');
  await page.getByRole('button', { name: 'Maya Rossi' }).hover();
  const picture = await box(card(page).locator('[data-part="avatar"]')), at = await box(card(page));
  expect(at.x + at.width - picture.x - picture.width).toBeCloseTo(2, 0);
  // The picture is large and has the first color of the theme.
  expect(picture.width).toBeGreaterThan(40);
  await expect(card(page).locator('.ns-avatar')).toHaveAttribute('data-color', '1');
  expect(await card(page).evaluate((node) => getComputedStyle(node, '::after').clipPath)).toMatch(
    /^shape\(/,
  );

  // The other corners follow the theme, also when a theme of the builder has sharp ones.
  const corner = { x: at.x, y: at.y + at.height - 3, width: 3, height: 3 };
  const inside = { ...corner, x: at.x + 60, y: at.y + at.height - 12 };
  expect(await colorsOf(page, corner)).not.toEqual(await colorsOf(page, inside));
  await page.locator('html').evaluate((root) => root.style.setProperty('--ns-radius-card', '0px'));
  expect(await colorsOf(page, corner)).toEqual(await colorsOf(page, inside));

  // A card with little text keeps the space that the notch needs.
  await card(page).evaluate((node) => {
    node.querySelector('[data-part="meta"]')!.remove();
    node.querySelector('[data-part="description"]')!.textContent = 'Hi';
  });
  expect((await box(card(page))).height).toBeGreaterThanOrEqual(100);
});

test('floating/the-text-around-the-button-does-not-change-the-look', async ({ page }) => {
  const text = (surface: Locator) =>
    surface.evaluate((node) => {
      const parts = [node, ...node.querySelectorAll('*')].filter((part) =>
        [...part.childNodes].some((child) => child.nodeType === Node.TEXT_NODE)
      );
      return [node, ...parts].map((part) => {
        const { width, height } = part.getBoundingClientRect(), style = getComputedStyle(part);
        const { fontStyle, fontWeight, letterSpacing, textAlign, textTransform } = style;
        return { width, height, fontStyle, fontWeight, letterSpacing, textAlign, textTransform };
      });
    });
  for (const theme of ['studio-cloud', 'filigrane', 'cupertino']) {
    const seen: unknown[] = [];
    for (const around of ['', 'italic 700 1rem / 3 serif']) {
      await visit(page, theme);
      await page.locator('main').evaluate((main, font) => {
        if (!font) return;
        main.style.cssText = `font: ${font}; letter-spacing: 0.1em; text-align: end;
          text-transform: uppercase; white-space: nowrap`;
      }, around);
      await page.getByRole('button', { name: 'Maya Rossi' }).hover();
      const shown = [await text(card(page))];
      await page.mouse.move(0, 0);
      await expect(card(page)).toHaveCount(0);
      await page.getByRole('button', { name: 'Share' }).click();
      // What an app puts between the title and the button keeps the line height of the page.
      shown.push((await text(popover(page))).slice(1));
      await page.keyboard.press('Escape');
      await button(page, 'Order').click();
      shown.push(await text(menu(page, 'Order')));
      seen.push(shown);
    }
    expect(seen[1], theme).toEqual(seen[0]);
  }
  // The small icons have the thin line of small icons.
  await expect(menu(page, 'Order').locator('svg').first()).toHaveCSS('stroke-width', '1.4px');
});

test('floating/menus-stay-with-their-button-and-on-the-page', async ({ page }) => {
  for (const direction of ['ltr', 'rtl']) {
    await visit(page, 'studio-cloud', `&dir=${direction}`);
    const order = button(page, 'Order');
    await order.click();
    const at = await box(order), opened = await box(menu(page, 'Order'));
    if (direction === 'ltr') expect(opened.x).toBeCloseTo(at.x, 0);
    else expect(opened.x + opened.width).toBeCloseTo(at.x + at.width, 0);
    await expectOnScreen(page, menu(page, 'Order'));

    const row = button(page, 'Send to');
    await row.press(direction === 'ltr' ? 'ArrowRight' : 'ArrowLeft');
    await expect(button(page, 'Warehouse')).toBeFocused();
    const submenu = await box(menu(page, 'Send to')), from = await box(menu(page, 'Order'));
    // A narrow page has no space beside the row.
    if (page.viewportSize()!.width > 700) {
      const space = direction === 'ltr'
        ? submenu.x - from.x - from.width
        : from.x - submenu.x - submenu.width;
      expect(space).toBeCloseTo(8, 0);
      expect((await box(button(page, 'Warehouse'))).y).toBeCloseTo((await box(row)).y, 0);
    } else expect(submenu.x).toBe(from.x);
    await expectOnScreen(page, menu(page, 'Send to'));
    await expect(row).toHaveCSS(
      'background-color',
      await button(page, 'Warehouse').evaluate((node) => getComputedStyle(node).backgroundColor),
    );
  }

  // The width comes from the names and not from the space beside the pointer.
  await visit(page, 'studio-atelier');
  const area = page.getByRole('group', { name: 'Order SO-10479' }), { width } = await box(area);
  await area.click({ button: 'right', position: { x: width - 8, y: 8 } });
  await expectOnScreen(page, menu(page, 'Order SO-10479'));
  const name = (text: string) => box(menu(page, 'Order SO-10479').getByText(text));
  expect((await name('Print packing slip')).height).toBe((await name('Edit order')).height);
});

test('floating/the-ring-of-a-menu-leaves-the-line-of-the-bar', async ({ page }) => {
  const rings: string[] = [];
  for (const { id } of TOKEN_PRESETS) {
    await visit(page, id);
    for (const edge of ['top', 'bottom']) {
      const bar = page.getByRole('menubar');
      await bar.evaluate((node, edge) => {
        node.style.cssText = `position: fixed; left: 16px; ${edge}: 16px`;
      }, edge);
      await button(page, 'Order').click();
      const opened = menu(page, 'Order'), at = await box(bar), { y, height } = await box(opened);
      // A shadow without an offset and a blur is a ring.
      const ring = await opened.evaluate((node) =>
        Number(/ 0px 0px 0px (\d+)px/.exec(getComputedStyle(node).boxShadow)?.[1] ?? 0)
      );
      const space = edge === 'top' ? y - at.y - at.height : at.y - y - height;
      expect(space, `${id}, bar at the ${edge}`).toBeGreaterThan(ring);
      if (ring > 1) rings.push(id);
      await page.keyboard.press('Escape');
    }
  }
  expect(new Set(rings)).toEqual(new Set(['studio-playful', 'tonal', 'bloom', 'tactile']));
});

test('floating/a-menu-keeps-the-row-of-a-fast-reader', async ({ page }) => {
  await visit(page, 'studio-utility');
  await button(page, 'Order').press('ArrowDown');
  await expect(button(page, 'Edit order')).toBeFocused();
  await page.keyboard.press('End');
  // The browser can say that the menu is open after the first keys.
  await menu(page, 'Order').dispatchEvent('toggle');
  await expect(button(page, 'Cancel order')).toBeFocused();

  // Arrow up opens at the last row, also when only that late event brings the focus.
  await page.keyboard.press('Escape');
  await button(page, 'Order').press('ArrowUp');
  await expect(button(page, 'Cancel order')).toBeFocused();
  await button(page, 'Order').focus();
  await menu(page, 'Order').dispatchEvent('toggle');
  await expect(button(page, 'Cancel order')).toBeFocused();
});

for (const theme of ['studio-utility', 'tonal', 'terminal']) {
  test(`floating/a-long-menu-in-${theme}-scrolls-inside`, async ({ page }) => {
    await visit(page, theme);
    await button(page, 'Customers').click();
    const customers = menu(page, 'Customers');
    await expectOnScreen(page, customers);
    // As much space above it as below.
    const { y, height } = await box(customers);
    expect(page.viewportSize()!.height - y - height).toBeCloseTo(y, 0);
    await page.keyboard.press('End');
    const last = button(page, 'Customer 60');
    await expect(last).toBeFocused();
    await expect(last).toBeInViewport({ ratio: 1 });
    expect(await customers.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
    if (theme !== 'terminal') return;
    // The title stays in the frame, also when the rows below it move.
    const title = await box(customers.getByText('All customers')), at = await box(customers);
    expect(title.y + title.height / 2).toBeCloseTo(at.y, 0);
  });
}

test('floating/every-theme-marks-the-row-with-the-focus', async ({ page }) => {
  const state = (row: Locator) =>
    row.evaluate((node) => {
      const { background, outlineStyle, opacity } = getComputedStyle(node);
      const line = getComputedStyle(node.children[1]).textDecorationLine;
      return { mark: background + line, outlineStyle, opacity };
    });
  for (const { id: theme } of TOKEN_PRESETS) {
    await visit(page, theme);
    await button(page, 'Order').press('ArrowDown');
    const row = button(page, 'Edit order');
    await expect(row).toBeFocused();
    const resting = await state(button(page, 'Send to')), focused = await state(row);
    expect(focused.mark, theme).not.toBe(resting.mark);
    expect(focused.outlineStyle, theme).toBe('solid');

    // A row that does nothing goes back, and the pointer does not light it.
    const off = button(page, 'Print packing slip');
    await expect(off).toBeDisabled();
    await off.hover({ force: true });
    const disabled = await state(off);
    expect(disabled.mark, theme).toBe(resting.mark);
    const faint = await off.evaluate((node) =>
      Number(getComputedStyle(node).opacity) * Number(getComputedStyle(node.children[1]).opacity)
    );
    expect(faint, theme).toBeLessThan(0.5);
  }
});

test('floating/small-words-are-readable-on-the-ground-of-the-theme', async ({ page }) => {
  const readable = async (name: string, part: Locator) =>
    expect(await contrastOf(page, part), name).toBeGreaterThanOrEqual(AA_TEXT_CONTRAST);
  const last = button(page, 'Cancel order');

  // The menu forms of the theme builder change the ground of the marked row.
  await page.emulateMedia({ colorScheme: 'dark' });
  for (const form of ['', 'band', 'caret', 'index', 'inset', 'sheet']) {
    await visit(page, 'ns-one');
    if (form) {
      const file = `../../../packages/fresh-ui/registry/forms/menus/${form}.css`;
      await page.addStyleTag({ content: readFileSync(new URL(file, import.meta.url), 'utf8') });
      await page.locator('html').evaluate((root, form) => {
        root.dataset.formMenus = form;
      }, form);
    }
    await button(page, 'Order').click();
    await last.hover();
    await readable(`marked row ${form}`, last.getByText('Cancel order'));
  }

  // The ground of Tactile gets darker towards the end of a surface.
  await page.emulateMedia({ colorScheme: 'light' });
  await visit(page, 'tactile');
  await page.getByRole('button', { name: 'Maya Rossi' }).hover();
  await readable('details', card(page).locator('[data-part="meta"]'));
  await page.mouse.move(0, 0);
  await button(page, 'Order').click();
  await readable('shortcut', last.locator('kbd'));
  // A marked row is pressed in, so its dark end is where a long shortcut starts.
  await last.locator('kbd').evaluate((node) => {
    node.textContent = 'Control Option Shift Command Delete';
  });
  await last.hover();
  await readable('shortcut of the marked row', last.locator('kbd'));
});

// These themes have a ground, a ring or a frame of their own.
for (
  const theme of [
    'studio-playful',
    'studio-signal',
    'glass',
    'macos-27',
    'terminal',
    'pixel',
    'tonal',
    'bloom',
    'cupertino',
    'liquid',
    'fluent',
    'brutal',
    'tactile',
  ]
) {
  test(`floating/high-contrast-in-${theme}-shows-the-ground-the-line-and-the-chosen-row`, async ({ page }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await visit(page, theme);
    const system = await page.evaluate(() => {
      const probe = document.body.appendChild(document.createElement('p'));
      probe.style.cssText = `forced-color-adjust: none; color: Highlight; background: CanvasText;
        border-color: Canvas`;
      const { color, backgroundColor, borderTopColor } = getComputedStyle(probe);
      return { chosen: color, line: backgroundColor, ground: borderTopColor };
    });
    const line = new RegExp(`^1px solid ${system.line.replace(/[()]/g, '\\$&')}$`);
    const surface = async (part: Locator) => {
      await expect(part).toHaveCSS('border-top', line);
      await expect(part).toHaveCSS('background-color', system.ground);
    };
    await page.getByRole('button', { name: 'Maya Rossi' }).hover();
    await surface(card(page));
    if (theme === 'bloom') {
      expect(await card(page).evaluate((node) => getComputedStyle(node, '::before').content))
        .toBe('none');
    }
    await page.mouse.move(0, 0);
    await expect(card(page)).toHaveCount(0);
    await page.getByRole('button', { name: 'Share' }).click();
    await surface(popover(page));
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'SO-10479' }).click({ button: 'right' });
    await surface(menu(page, 'Order SO-10479'));
    await page.keyboard.press('Escape');
    await page.mouse.move(0, 0);
    await button(page, 'Order').press('ArrowDown');
    await surface(menu(page, 'Order'));
    await expect(button(page, 'Edit order')).toHaveCSS('background-color', system.chosen);
    await expect(button(page, 'Send to')).not.toHaveCSS('background-color', system.chosen);
    // The dot of the chosen row is a line, because a ground would go away.
    await expect(menu(page, 'Order').locator('.ns-menu-items__dot')).toHaveCSS(
      'border-top',
      /^3px solid/,
    );
  });
}

test('floating/reduced-transparency-closes-the-ground', async ({ page }) => {
  const ground = (part: Locator) =>
    part.evaluate((node) => {
      const { backdropFilter, backgroundColor } = getComputedStyle(node);
      return { blur: backdropFilter !== 'none', clear: / \/ |rgba/.test(backgroundColor) };
    });
  const session = await page.context().newCDPSession(page);
  for (const theme of ['glass', 'apple-classic', 'macos-27', 'cupertino', 'liquid', 'fluent']) {
    for (const value of ['no-preference', 'reduce']) {
      await session.send('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-reduced-transparency', value }],
      });
      await visit(page, theme);
      const blur = value !== 'reduce';
      await page.getByRole('button', { name: 'Maya Rossi' }).hover();
      expect(await ground(card(page)), `${theme} card ${value}`).toMatchObject({ blur });
      if (!blur) expect((await ground(card(page))).clear, theme).toBe(false);
      await page.mouse.move(0, 0);
      await button(page, 'Order').click();
      expect(await ground(menu(page, 'Order')), `${theme} menu ${value}`).toMatchObject({ blur });
      if (!blur) expect((await ground(menu(page, 'Order'))).clear, theme).toBe(false);
    }
  }
});

test('floating/motion-follows-the-theme-and-the-reader', async ({ page }) => {
  for (
    const [motion, theme, name, timing] of [
      ['reduce', 'studio-cloud', 'none', /./],
      ['no-preference', 'studio-cloud', 'ns-floating-in', /^(?!steps)/],
      ['no-preference', 'pixel', 'ns-floating-in', /^steps\(2\)$/],
      ['no-preference', 'terminal', 'none', /./],
    ] as const
  ) {
    await page.emulateMedia({ reducedMotion: motion });
    await visit(page, theme);
    await button(page, 'Order').click();
    await expect(menu(page, 'Order')).toHaveCSS('animation-name', name);
    await expect(menu(page, 'Order')).toHaveCSS('animation-timing-function', timing);
    await page.keyboard.press('Escape');
    await expect(menu(page, 'Order')).toHaveCount(0);
  }
});

test.describe('a context menu that opens before the release', () => {
  const name = 'Order SO-10479';
  const region = (page: Page) => page.getByRole('group', { name, exact: true });
  const errors: string[] = [];
  test.beforeEach(({ page }) => {
    errors.length = 0;
    page.on('pageerror', ({ message }) => errors.push(message));
  });
  test.afterEach(() => expect(errors).toEqual([]));

  /** Shows the page, and returns the corner of the area. */
  async function open(page: Page, theme: string) {
    await visit(page, theme);
    await page.evaluate(() => {
      addEventListener('pointerdown', (event) => {
        document.body.dataset.pointer = `${event.pointerId}`;
      }, true);
    });
    const { x, y } = await box(region(page));
    return { x: Math.ceil(x), y: Math.ceil(y), order: menu(page, name) };
  }
  /** The menu takes what the last pressed pointer does. */
  const holds = (page: Page) =>
    page.locator('.ns-context-menu__content').evaluate((node) =>
      node.hasPointerCapture(Number(document.body.dataset.pointer))
    );
  /** The component knows that its menu is closed. The browser says so a moment after it. */
  const expectClosed = async (page: Page) => {
    await expect(menu(page, name)).toBeHidden();
    await expect(page.locator('.ns-context-menu')).toHaveAttribute('data-open', 'false');
  };
  /** The browser closes a menu in the release itself. The menu is still visible while it fades. */
  const isOpen = (order: Locator) =>
    order.evaluate((node) =>
      new Promise((resolve) => requestAnimationFrame(() => resolve(node.matches(':popover-open'))))
    );

  // The corner of Bloom is round, and the menu of Studio Utility moves in from below the pointer.
  // Chromium keeps such a menu since version 156. Firefox, WebKit and older versions close it, unless
  // the menu holds the pointer.
  for (const theme of ['bloom', 'studio-utility']) {
    test(`floating/${theme}-keeps-a-context-menu-after-a-right-click`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      const { x, y, order } = await open(page, theme);
      // The next clicks are in the same area, beside the open menu.
      for (const [left, top] of [[x + 70, y + 16], [x + 40, y + 12], [x + 8, y + 4]]) {
        await page.mouse.move(left, top);
        await page.mouse.down({ button: 'right' });
        await expect(order).toBeVisible();
        expect(await holds(page)).toBe(true);
        await page.mouse.up({ button: 'right' });
        expect(await isOpen(order)).toBe(true);
        await expect(order).toHaveCSS('left', `${left}px`);
        await expect(order).toHaveCSS('top', `${top}px`);
        await expect(order.getByRole('menuitem').first()).toBeFocused();
        // The menu starts again, so the submenu of the round before is closed.
        await expect(menu(page, 'Send to')).toBeHidden();
        await order.getByRole('menuitem', { name: 'Send to' }).click();
        await expect(menu(page, 'Send to')).toBeVisible();
      }
      // The next click beside the menu closes it, and a click on a row still works.
      await page.mouse.click(x + 4, y + 2);
      await expectClosed(page);
      await page.mouse.click(x + 8, y + 4, { button: 'right' });
      await order.getByRole('menuitem', { name: 'Edit order' }).click();
      await expectClosed(page);
    });
  }

  /** A canvas or an editor often does this. The focus then stays in the open menu. */
  const takeNoFocus = (page: Page) =>
    region(page).evaluate((node) =>
      node.addEventListener('mousedown', (event) => event.preventDefault())
    );

  test('floating/a-context-menu-moves-where-the-area-takes-no-focus', async ({ page }) => {
    const { x, y, order } = await open(page, 'bloom');
    await takeNoFocus(page);
    for (const [left, top] of [[x + 40, y + 12], [x + 8, y + 4]]) {
      await page.mouse.click(left, top, { button: 'right' });
      expect(await isOpen(order)).toBe(true);
      await expect(order).toHaveCSS('left', `${left}px`);
      await expect(order).toHaveCSS('top', `${top}px`);
      await expect(order.getByRole('menuitem').first()).toBeFocused();
    }
    await expect(page.locator('.ns-context-menu')).toHaveAttribute('data-open', 'true');
  });

  test('floating/a-context-menu-moves-when-the-event-follows-the-release', async ({ page }) => {
    const { x, y, order } = await open(page, 'bloom');
    // Windows sends the event after the release, in the same task. Firefox, WebKit and Chromium
    // before version 156 have closed the menu of the first click by then, and say so later.
    await page.evaluate(() => {
      const stop = (event: Event) => {
        event.preventDefault();
        event.stopPropagation();
      };
      addEventListener('contextmenu', stop, true);
      addEventListener('mouseup', ({ button, target, clientX, clientY }) => {
        if (button !== 2) return;
        removeEventListener('contextmenu', stop, true);
        document.querySelector<HTMLElement>('.ns-context-menu__content:popover-open')
          ?.hidePopover();
        target!.dispatchEvent(
          new PointerEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            clientX,
            clientY,
            pointerId: Number(document.body.dataset.pointer),
            pointerType: 'mouse',
          }),
        );
        addEventListener('contextmenu', stop, true);
      });
    });
    for (const [left, top] of [[x + 40, y + 12], [x + 8, y + 4]]) {
      await page.mouse.click(left, top, { button: 'right' });
      await expect(order).toHaveCSS('left', `${left}px`);
      await expect(order).toHaveCSS('top', `${top}px`);
      expect(await isOpen(order)).toBe(true);
      await expect(order.getByRole('menuitem').first()).toBeFocused();
      expect(await holds(page)).toBe(false);
    }
    await page.mouse.click(x + 4, y + 2);
    await expectClosed(page);
  });

  test('floating/a-context-menu-leaves-the-page-where-it-is', async ({ page }) => {
    const { order } = await open(page, 'bloom');
    await takeNoFocus(page);
    // The top of the area is above the window.
    await page.addStyleTag({
      content: '.ns-context-menu__trigger { min-block-size: 900px; margin-block-end: 900px }',
    });
    await region(page).evaluate((node) =>
      scrollTo(0, Math.round(node.getBoundingClientRect().top + 200))
    );
    const { x } = await box(region(page)), scroll = await page.evaluate(() => scrollY);
    for (const [left, top] of [[x + 60, 60], [x + 20, 40]]) {
      await page.mouse.click(left, top, { button: 'right' });
      await expect(order.getByRole('menuitem').first()).toBeFocused();
      expect(await page.evaluate(() => scrollY)).toBe(scroll);
    }
    await page.keyboard.press('Escape');
    await expectClosed(page);
    await expect(region(page)).toBeFocused();
    expect(await page.evaluate(() => scrollY)).toBe(scroll);
  });

  test('floating/a-context-menu-holds-only-the-pointer-that-opened-it', async ({ page }) => {
    const { x, y, order } = await open(page, 'bloom');
    await page.mouse.move(x + 8, y + 4);
    // The keyboard opens it while the left button is down.
    await page.mouse.down();
    await page.keyboard.press('Shift+F10');
    await expect(order).toBeVisible();
    expect(await holds(page)).toBe(false);
    await page.mouse.up();
    await page.keyboard.press('Escape');
    await expectClosed(page);
    // It closes while the right button is still down.
    await page.mouse.down({ button: 'right' });
    await expect(order).toBeVisible();
    await page.keyboard.press('Escape');
    await expectClosed(page);
    expect(await holds(page)).toBe(false);
    await page.mouse.up({ button: 'right' });
  });

  for (
    const [name, button, buttons, ctrlKey] of [
      ['a-drag', 'left', 1, false],
      ['a-drag-with-the-middle-button', 'middle', 4, false],
      ['a-click-with-control', 'left', 1, true],
    ] as const
  ) {
    test(`floating/a-context-menu-and-${name}`, async ({ page }) => {
      const { x, y, order } = await open(page, 'bloom');
      // On Windows, the right button is up before the event, and another one can still drag. On a
      // Mac, Control and the left button open the menu.
      await page.mouse.move(x + 8, y + 4);
      await page.mouse.down({ button });
      await region(page).evaluate(
        (node, { buttons, ctrlKey, clientX, clientY }) =>
          node.dispatchEvent(
            new PointerEvent('contextmenu', {
              bubbles: true,
              cancelable: true,
              clientX,
              clientY,
              ctrlKey,
              button: 2,
              buttons,
              pointerId: Number(document.body.dataset.pointer),
              pointerType: 'mouse',
            }),
          ),
        { buttons, ctrlKey, clientX: x + 8, clientY: y + 4 },
      );
      await expect(order).toBeVisible();
      expect(await holds(page)).toBe(ctrlKey);
      await page.mouse.up({ button });
    });
  }

  test.describe('on a phone', () => {
    test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

    test('floating/a-context-menu-stays-after-a-long-press', async ({ page }) => {
      const { x, y, order } = await open(page, 'bloom');
      // Each place is beside the menu that opened at the place before it.
      const at = { x: x + 60, y: y + 16 }, next = { x: x + 40, y: y + 12 };
      const last = { x: x + 8, y: y + 4 };
      const session = await page.context().newCDPSession(page);
      const touch = (type: 'touchStart' | 'touchEnd', touchPoints: { x: number; y: number }[]) =>
        session.send('Input.dispatchTouchEvent', { type, touchPoints });
      /** Chromium without a window has no long press. On Android, the event comes while the finger
       * is down, and no click follows. */
      const hold = ({ x, y }: { x: number; y: number }) =>
        page.evaluate(({ x, y }) => {
          addEventListener('touchend', (event) => event.preventDefault(), {
            once: true,
            passive: false,
          });
          document.elementFromPoint(x, y)!.dispatchEvent(
            new PointerEvent('contextmenu', {
              bubbles: true,
              cancelable: true,
              clientX: x,
              clientY: y,
              pointerId: Number(document.body.dataset.pointer),
              pointerType: 'touch',
              // A finger that is down can count as the left button.
              buttons: 1,
            }),
          );
        }, { x, y });
      const pointer = () => page.evaluate(() => Number(document.body.dataset.pointer));
      await touch('touchStart', [at]);
      await hold(at);
      await expect(order).toBeVisible();
      expect(await holds(page)).toBe(true);
      await touch('touchEnd', []);
      expect(await isOpen(order)).toBe(true);
      await expect(order.getByRole('menuitem').first()).toBeFocused();
      // Android would mark the word under the finger.
      await expect(region(page)).toHaveCSS('user-select', 'none');
      // Two fingers beside the menu: it follows the one that asked last, and gives the other back.
      await touch('touchStart', [next]);
      await hold(next);
      const before = await pointer();
      expect(await holds(page)).toBe(true);
      await touch('touchStart', [next, last]);
      await hold(last);
      expect(await pointer()).not.toBe(before);
      expect(await holds(page)).toBe(true);
      expect(await order.evaluate((node, id) => node.hasPointerCapture(id), before)).toBe(false);
      await touch('touchEnd', []);
      await page.keyboard.press('Escape');
      await expectClosed(page);
      // A tap beside the menu closes it.
      await touch('touchStart', [at]);
      await hold(at);
      await touch('touchEnd', []);
      expect(await isOpen(order)).toBe(true);
      await page.touchscreen.tap(x + 4, y + 2);
      await expectClosed(page);
    });
  });

  test('floating/a-context-menu-area-leaves-its-text-to-a-mouse', async ({ page }) => {
    await open(page, 'bloom');
    await expect(region(page)).toHaveCSS('user-select', 'auto');
  });
});
