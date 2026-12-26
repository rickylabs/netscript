import { expect, test } from '@playwright/test';
import type { CDPSession, Locator, Page } from '@playwright/test';

type Point = { x: number; y: number };

/** What the page heard since the last look, without the noise of a finger. */
const heard = (page: Page): Promise<string[]> =>
  page.evaluate(() => (globalThis as unknown as { heard: string[] }).heard.splice(0));

/** Chromium stands in for Safari on iOS: a finger that rests sends no `contextmenu` event here
 * either, because Chromium without a window has no long press. */
async function visit(page: Page, { iphone }: { iphone: boolean }): Promise<CDPSession> {
  await page.addInitScript((iphone) => {
    const heard: string[] = [];
    Object.assign(globalThis, { heard });
    for (const type of ['contextmenu', 'click']) {
      addEventListener(type, () => heard.push(type), true);
    }
    addEventListener('pointerdown', ({ pointerId }) => {
      document.documentElement.dataset.pointer = `${pointerId}`;
    }, true);
    if (!iphone) return;
    const supports = CSS.supports.bind(CSS) as (...query: string[]) => boolean;
    CSS.supports = (...query: string[]) =>
      query[0] === '-webkit-touch-callout' || supports(...query);
  }, iphone);
  await page.goto('/?scheme=light');
  await expect(page.getByRole('heading', { name: 'Overlay components' })).toBeVisible();
  return page.context().newCDPSession(page);
}

const area = (page: Page, name: string) => page.getByRole('group', { name, exact: true });
const menu = (page: Page, name: string) => page.getByRole('menu', { name, exact: true });
/** The browser closes a menu in the release itself. The menu is still visible while it fades. */
const isOpen = (menu: Locator) =>
  menu.evaluate((node) =>
    new Promise((resolve) => requestAnimationFrame(() => resolve(node.matches(':popover-open'))))
  );
/** This part gets what the last pressed finger does. */
const holds = (part: Locator) =>
  part.evaluate((node) => node.hasPointerCapture(Number(document.documentElement.dataset.pointer)));

/** The place belongs to the menu, also at its round corner. */
const isUnder = (menu: Locator, { x, y }: Point) =>
  menu.evaluate((node, [x, y]) => node.contains(document.elementFromPoint(x, y)), [x, y]);

async function pointIn(part: Locator, left = 20, top = 10): Promise<Point> {
  await part.scrollIntoViewIfNeeded();
  const { x, y } = (await part.boundingBox())!;
  return { x: Math.ceil(x) + left, y: Math.ceil(y) + top };
}

/** One or more fingers. The list names every finger that is down. */
const finger = (session: CDPSession) => ({
  down: (...touchPoints: Point[]) =>
    session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints }),
  move: (...touchPoints: Point[]) =>
    session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints }),
  up: () => session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }),
  cancel: () => session.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] }),
});

test.describe('a context menu on an iPhone', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  const errors: string[] = [];
  test.beforeEach(({ page }) => {
    errors.length = 0;
    page.on('pageerror', ({ message }) => errors.push(message));
  });
  test.afterEach(() => expect(errors).toEqual([]));

  test('context-menu-iphone/opens-by-a-long-press', async ({ page }) => {
    const { down, up } = finger(await visit(page, { iphone: true }));
    const region = area(page, 'Order context'), order = menu(page, 'Order context');
    const first = order.getByRole('menuitem', { name: 'Open order', exact: true });
    // The second press is beside the menu of the first one.
    for (const [left, top] of [[60, 40], [8, 6]]) {
      const at = await pointIn(region, left, top);
      await down(at);
      await expect(first).toBeFocused();
      // Safari gives the release to what is under the finger, so that is the menu.
      await expect(order).toHaveCSS('left', `${at.x - 12}px`);
      await expect(order).toHaveCSS('top', `${at.y - 12}px`);
      expect(await isUnder(order, at)).toBe(true);
      expect(await holds(order)).toBe(true);
      // Safari would mark the first word of the menu.
      await expect(order).toHaveCSS('user-select', 'none');
      await up();
      expect(await isOpen(order)).toBe(true);
      expect(await heard(page)).toEqual(['contextmenu']);
    }
    // A tap on a row works, and a tap beside the menu closes it.
    await order.getByRole('menuitem', { name: 'Copy ID', exact: true }).tap();
    await expect(order).toBeHidden();
    await expect(page.getByLabel('Context action')).toHaveText('copy');
    await down(await pointIn(region, 60, 40));
    await expect(first).toBeFocused();
    await up();
    const { x, y } = await pointIn(region, 4, 4);
    await page.touchscreen.tap(x, y);
    await expect(order).toBeHidden();
  });

  test('context-menu-iphone/a-tap-a-scroll-and-a-drag-open-nothing', async ({ page }) => {
    const { down, move, up, cancel } = finger(await visit(page, { iphone: true }));
    const at = await pointIn(area(page, 'Order context'), 60, 40),
      order = menu(page, 'Order context');
    const beside = (by: number) => ({ x: at.x + by, y: at.y });
    const nothing = async () => {
      await page.waitForTimeout(600);
      expect(await heard(page)).not.toContain('contextmenu');
      await expect(order).toBeHidden();
    };
    await down(at);
    await page.waitForTimeout(250);
    await up();
    await nothing();
    await down(at);
    await move(beside(12));
    await nothing();
    await move(at);
    await nothing();
    await up();
    // The browser takes the finger for a scroll.
    await down(at);
    await cancel();
    await nothing();
    // Two fingers zoom.
    await down(at);
    await down(at, beside(80));
    await nothing();
    await up();
    // The finger leaves the area in one step.
    const edge = await pointIn(area(page, 'Order context'), 4, 40);
    await down(edge);
    await move({ x: edge.x - 9, y: edge.y });
    await nothing();
    await up();
  });

  for (const end of ['pointerup', 'pointercancel']) {
    test(`context-menu-iphone/${end}-ends-the-press`, async ({ page }) => {
      const { down, up } = finger(await visit(page, { iphone: true }));
      const link = page.getByRole('link', { name: 'Open the order' });
      await down(await pointIn(link));
      // Safari tells only the touched part that the finger has left, so the area hears this one.
      await link.evaluate((node, end) => {
        node.dispatchEvent(new PointerEvent(end, { bubbles: true }));
      }, end);
      await page.waitForTimeout(600);
      expect(await heard(page)).toEqual([]);
      await up();
    });
  }

  test('context-menu-iphone/a-finger-never-rests-completely', async ({ page }) => {
    const { down, move, up } = finger(await visit(page, { iphone: true }));
    const region = area(page, 'Order context'), order = menu(page, 'Order context');
    const at = await pointIn(region, 60, 40), last = { x: at.x - 6, y: at.y - 5 };
    await down(at);
    await move({ x: at.x + 5, y: at.y + 5 });
    await move(last);
    // Safari sends the release to what holds the finger, also when the menu has opened under it.
    expect(await holds(region)).toBe(false);
    await expect(order).toHaveCSS('left', `${last.x - 12}px`);
    await expect(order).toHaveCSS('top', `${last.y - 12}px`);
    await up();
    expect(await isOpen(order)).toBe(true);
    expect(await heard(page)).toEqual(['contextmenu']);
  });

  test('context-menu-iphone/a-part-that-takes-the-finger-keeps-it', async ({ page }) => {
    const { down, move, up } = finger(await visit(page, { iphone: true }));
    const link = page.getByRole('link', { name: 'Open the order' }), at = await pointIn(link);
    // A slider takes the pointer when it goes down.
    await link.evaluate((node) => {
      node.style.touchAction = 'none';
      node.addEventListener('pointerdown', ({ pointerId }) => node.setPointerCapture(pointerId));
    });
    await down(at);
    await move({ x: at.x, y: at.y + 60 });
    expect(await holds(link)).toBe(true);
    await page.waitForTimeout(600);
    expect(await heard(page)).toEqual([]);
    await up();
  });

  test('context-menu-iphone/a-link-in-the-area-still-works', async ({ page }) => {
    const { down, up } = finger(await visit(page, { iphone: true }));
    const link = page.getByRole('link', { name: 'Open the order' }),
      outer = menu(page, 'Outer context');
    await down(await pointIn(link));
    await expect(outer).toBeVisible();
    await up();
    expect(await heard(page)).toEqual(['contextmenu']);
    await page.keyboard.press('Escape');
    await expect(outer).toBeHidden();
    await link.tap();
    await expect(page).toHaveURL(/#order$/);
    expect(await heard(page)).toEqual(['click']);
  });

  test('context-menu-iphone/one-press-opens-one-menu', async ({ page }) => {
    const { down, up } = finger(await visit(page, { iphone: true }));
    await down(await pointIn(area(page, 'Inner context')));
    await expect(menu(page, 'Inner context')).toBeVisible();
    await page.waitForTimeout(200);
    await up();
    await expect(page.getByLabel('Area calls')).toHaveText('inner opens, asked');
    expect(await heard(page)).toEqual(['contextmenu']);
  });

  test('context-menu-iphone/an-area-that-leaves-asks-for-nothing', async ({ page }) => {
    const { down, up } = finger(await visit(page, { iphone: true }));
    await down(await pointIn(area(page, 'Inner context')));
    await page.locator('#area-leaves').evaluate((button: HTMLElement) => button.click());
    await expect(area(page, 'Outer context')).toBeHidden();
    await page.waitForTimeout(600);
    await up();
    await expect(page.getByLabel('Area calls')).toHaveText('');
  });

  test('context-menu-iphone/the-app-can-refuse', async ({ page }) => {
    const { down, up } = finger(await visit(page, { iphone: true }));
    const link = page.getByRole('link', { name: 'Open the order' });
    // The app has its own answer to the press, so the link does not open.
    await page.evaluate(() =>
      addEventListener('contextmenu', (event) => {
        event.preventDefault();
        event.stopPropagation();
      }, { capture: true, once: true })
    );
    await down(await pointIn(link));
    await page.waitForTimeout(600);
    await up();
    await page.waitForTimeout(50);
    expect(await heard(page)).toEqual(['contextmenu']);
    await expect(page.getByLabel('Area calls')).toHaveText('');
    // Nothing answers in an area without a menu, so the press ends as a tap.
    await down(await pointIn(area(page, 'Disabled context')));
    await page.waitForTimeout(600);
    await up();
    await expect.poll(() => heard(page)).toEqual(['contextmenu', 'click']);
    await expect(menu(page, 'Disabled context')).toBeHidden();
  });

  test('context-menu-iphone/other-browsers-send-the-event-themselves', async ({ page }) => {
    const { down, up } = finger(await visit(page, { iphone: false }));
    const region = area(page, 'Order context'), order = menu(page, 'Order context');
    const at = await pointIn(region, 60, 40);
    await down(at);
    await page.waitForTimeout(700);
    await up();
    expect(await heard(page)).not.toContain('contextmenu');
    await expect(order).toBeHidden();
    // Android gives the release to the menu that holds the finger, so its corner is at the finger.
    await region.evaluate((node, { x: clientX, y: clientY }) => {
      const pointerType = 'touch', bubbles = true, cancelable = true;
      node.dispatchEvent(
        new PointerEvent('contextmenu', { bubbles, cancelable, clientX, clientY, pointerType }),
      );
    }, at);
    await expect(order).toHaveCSS('left', `${at.x}px`);
    await expect(order).toHaveCSS('top', `${at.y}px`);
  });
});

test('context-menu-iphone/a-mouse-opens-with-its-right-button', async ({ page }) => {
  await visit(page, { iphone: true });
  const { x, y } = await pointIn(area(page, 'Order context'), 60, 40);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.waitForTimeout(700);
  await page.mouse.up();
  expect(await heard(page)).not.toContain('contextmenu');
  // The right button opens the menu with its corner at the pointer, as on every computer.
  await page.mouse.click(x, y, { button: 'right' });
  await expect(menu(page, 'Order context')).toHaveCSS('left', `${x}px`);
  await expect(menu(page, 'Order context')).toHaveCSS('top', `${y}px`);
});
