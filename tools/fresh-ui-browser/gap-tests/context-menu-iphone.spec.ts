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
      query.join(': ') === '-webkit-touch-callout: none' || supports(...query);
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

  test('context-menu-iphone/the-app-hears-the-event-of-every-browser', async ({ page }) => {
    const { down, move, up } = finger(await visit(page, { iphone: true }));
    const at = await pointIn(page.getByRole('link', { name: 'Open the order' }));
    await page.evaluate(() => {
      let start = 0;
      addEventListener('pointerdown', ({ timeStamp }) => start = timeStamp, true);
      addEventListener('contextmenu', (event) => {
        const { clientX, clientY, pointerType, pointerId, bubbles, cancelable, composed } =
          event as PointerEvent;
        const part = (event.target as Element).nodeName, late = event.timeStamp - start > 480;
        document.title = JSON.stringify([
          part,
          clientX,
          clientY,
          pointerType,
          `${pointerId}` ===
            document.documentElement.dataset.pointer,
          bubbles,
          cancelable,
          composed,
          late,
        ]);
      }, true);
    });
    await down(at);
    await move({ x: at.x + 6, y: at.y + 8 });
    await expect(menu(page, 'Outer context')).toBeVisible();
    await up();
    expect(JSON.parse(await page.title()))
      .toEqual(['A', at.x + 6, at.y + 8, 'touch', true, true, true, true, true]);
    // Chromium does not know this property, so its rule is only in the text of the style.
    const style = await page.locator('style').evaluateAll((all) =>
      all.map((node) => node.textContent).join('')
    );
    expect(style).toMatch(
      /pointer: coarse\)\s*\{\s*\.ns-context-menu\s*\{[^}]*-webkit-user-select: none;[^}]*-webkit-touch-callout: none;/,
    );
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
    for (const drag of [beside(11), { x: at.x, y: at.y + 11 }]) {
      await down(at);
      await move(drag);
      await nothing();
      await move(at);
      await nothing();
      await up();
    }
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
        const pointerId = Number(document.documentElement.dataset.pointer);
        node.addEventListener(end, (event) => event.stopPropagation());
        node.dispatchEvent(new PointerEvent(end, { bubbles: true, pointerId }));
      }, end);
      await page.waitForTimeout(600);
      expect(await heard(page)).toEqual([]);
      await up();
    });
  }

  test('context-menu-iphone/a-finger-never-rests-completely', async ({ page }) => {
    const { down, move, up } = finger(await visit(page, { iphone: true }));
    const link = page.getByRole('link', { name: 'Open the order' });
    for (const [part, name] of [[area(page, 'Order context'), 'Order'], [link, 'Outer']] as const) {
      await part.evaluate((node) => node.scrollIntoView({ block: 'center' }));
      const at = await pointIn(part), last = { x: at.x - 6, y: at.y - 5 };
      const opened = menu(page, `${name} context`);
      await down(at);
      // A mouse beside the finger changes nothing, also when it leaves the area.
      await page.mouse.move(at.x + 3, at.y + 40);
      await page.mouse.move(1, 1);
      await move({ x: at.x + 5, y: at.y + 5 });
      await move(last);
      // Safari sends the release to what holds the finger, also when the menu has opened under it.
      expect(await holds(part)).toBe(false);
      await expect(opened).toHaveCSS('left', `${last.x - 12}px`);
      await expect(opened).toHaveCSS('top', `${last.y - 12}px`);
      await up();
      expect(await isOpen(opened)).toBe(true);
      expect(await heard(page)).toEqual(['contextmenu']);
      await page.keyboard.press('Escape');
      await expect(opened).toBeHidden();
    }
  });

  test('context-menu-iphone/a-field-and-a-slider-keep-the-finger', async ({ page }) => {
    const { down, move, up } = finger(await visit(page, { iphone: true }));
    const region = area(page, 'Order context'), order = menu(page, 'Order context');
    await region.evaluate((node) => {
      node.insertAdjacentHTML(
        'beforeend',
        `<input aria-label="Note" value="Leave it"><textarea aria-label="Text"></textarea>
        <p contenteditable aria-label="Editor">Some <b>words</b></p>
        <div aria-label="Handle" style="touch-action: none; padding: 20px"><span aria-label="Grip">Drag</span></div>`,
      );
      node.querySelector('[aria-label=Handle]')!
        .addEventListener('pointermove', (event) => event.stopPropagation());
    });
    for (const name of ['Note', 'Text', 'Editor', 'Handle', 'Grip']) {
      const part = region.getByLabel(name, { exact: true }),
        at = await pointIn(part, 6, 6);
      await down(at);
      // The hidden inner part of a field has the finger.
      if (name === 'Handle' || name === 'Grip') expect(await holds(part), name).toBe(true);
      await page.waitForTimeout(600);
      expect(await heard(page), name).toEqual([]);
      await move({ x: at.x + 40, y: at.y + 40 });
      await up();
      await expect(order).toBeHidden();
    }
  });

  test('context-menu-iphone/a-part-that-takes-the-finger-keeps-it', async ({ page }) => {
    const { down, move, up } = finger(await visit(page, { iphone: true }));
    const link = page.getByRole('link', { name: 'Open the order' }), at = await pointIn(link);
    // A row that a finger can push aside takes the pointer when it goes down, and tells nobody.
    await link.evaluate((node) => {
      node.style.touchAction = 'pan-y';
      node.addEventListener('pointerdown', ({ pointerId }) => node.setPointerCapture(pointerId));
      node.addEventListener('pointermove', (event) => event.stopPropagation());
    });
    await down(at);
    await move({ x: at.x + 60, y: at.y });
    expect(await holds(link)).toBe(true);
    await page.waitForTimeout(600);
    expect(await heard(page)).toEqual([]);
    await up();
    // The browser still scrolls from this row, so a finger that rests on it asks for the menu.
    await down(at);
    await expect(menu(page, 'Outer context')).toBeVisible();
    await up();
  });

  test('context-menu-iphone/no-click-follows-while-a-finger-is-down', async ({ page }) => {
    const { down, up } = finger(await visit(page, { iphone: true }));
    const first = await pointIn(page.getByRole('link', { name: 'Open the order' }));
    // A place in the area that the menu does not cover.
    const second = await pointIn(area(page, 'Outer context'), 6, 6);
    await page.evaluate(() => {
      const part = document.querySelector('a[href="#order"]')!;
      // A part that keeps its touches to itself.
      part.addEventListener('touchend', (event) => event.stopPropagation());
      addEventListener('touchend', (event) => {
        setTimeout(() => document.title += event.defaultPrevented ? ' no click' : ' click');
      }, true);
      document.title = '';
    });
    await down(first);
    await expect(menu(page, 'Outer context')).toBeVisible();
    await down(first, second);
    // One finger leaves after the other.
    await up();
    await expect(page).toHaveTitle('no click no click');
    await down(second);
    await up();
    await expect(page).toHaveTitle('no click no click click');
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
    await page.getByRole('button', { name: 'Pay' }).tap();
    await expect(page.getByLabel('Area calls')).toHaveText(
      'asked, outer opens, outer closes, paid',
    );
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
    // An area without a menu leaves the finger alone.
    for (const name of ['Disabled context', 'Empty context']) {
      const without = area(page, name);
      await down(await pointIn(without));
      expect(await holds(without)).toBe(true);
      await page.waitForTimeout(600);
      await up();
      await expect.poll(() => heard(page)).toEqual(['click']);
      await expect(menu(page, name)).toBeHidden();
    }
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

test('context-menu-iphone/a-pencil-is-a-finger', async ({ page }) => {
  const session = await visit(page, { iphone: true });
  const { x, y } = await pointIn(area(page, 'Order context'), 60, 40);
  const pencil = (type: 'mousePressed' | 'mouseReleased') =>
    session.send('Input.dispatchMouseEvent', {
      type,
      x,
      y,
      button: 'left',
      clickCount: 1,
      pointerType: 'pen',
    });
  await pencil('mousePressed');
  await expect(menu(page, 'Order context')).toHaveCSS('left', `${x - 12}px`);
  await expect(menu(page, 'Order context')).toHaveCSS('top', `${y - 12}px`);
  await pencil('mouseReleased');
  expect(await isOpen(menu(page, 'Order context'))).toBe(true);
});
