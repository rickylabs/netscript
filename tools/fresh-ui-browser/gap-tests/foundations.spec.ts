import { expect, type Locator, type Page, test, type TestInfo } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';
import { fileURLToPath } from 'node:url';

// Issues #2612 (sidebar drawer keyboard/AT), #2629 (busy Button, Spinner box, forced colors) and
// #2621 (Icon non-scaling stroke and pluggable icon sets), on the real registry owners.

const schemeOf = (info: TestInfo) => info.project.name.startsWith('dark') ? 'dark' : 'light';
const isMobileProject = (info: TestInfo) => info.project.use.viewport?.width === 390;

async function openFixture(page: Page, info: TestInfo, width?: number): Promise<void> {
  if (width !== undefined) await page.setViewportSize({ width, height: 800 });
  await page.goto(`/?fixture=foundations&scheme=${schemeOf(info)}`);
  await expect(page.getByRole('heading', { name: 'Foundation fixtures' })).toBeVisible();
}

/**
 * Server-rendered foundations page: islands hydrate from serialized props as in Fresh. `off` never
 * loads the island script; `delayed` holds it until the returned release function is called.
 */
async function openServerRendered(
  page: Page,
  info: TestInfo,
  width: number,
  hydration: 'off' | 'delayed',
): Promise<() => void> {
  let release = () => {};
  if (hydration === 'delayed') {
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/fixture.js', async (route) => {
      await gate;
      await route.continue();
    });
  }
  await page.setViewportSize({ width, height: 800 });
  const off = hydration === 'off' ? '&hydrate=off' : '';
  // A held module script also holds DOMContentLoaded and load, so wait only for the response.
  await page.goto(`/?fixture=foundations&ssr=1${off}&scheme=${schemeOf(info)}`, {
    waitUntil: 'commit',
  });
  await expect(page.getByRole('heading', { name: 'Foundation fixtures' })).toBeVisible();
  return release;
}

/** Presses Tab `count` times and names each focus stop, prefixed `sidebar:` inside the drawer. */
async function tabStops(page: Page, count: number): Promise<string[]> {
  const stops: string[] = [];
  for (let stop = 0; stop < count; stop++) {
    await page.keyboard.press('Tab');
    stops.push(
      await page.evaluate(() => {
        const focused = document.activeElement;
        if (!focused || focused === document.body) return 'body';
        const name = focused.getAttribute('aria-label') ?? focused.textContent?.trim() ?? '';
        return `${focused.closest('[data-sidebar]') ? 'sidebar:' : ''}${name}`;
      }),
    );
  }
  return stops;
}

/** The focused element is the topmost element at its own centre: nothing, e.g. the drawer, covers it. */
async function expectFocusUncovered(page: Page): Promise<void> {
  await expect.poll(() =>
    page.evaluate(() => {
      const focused = document.activeElement;
      if (!focused || focused === document.body) return 'nothing focused';
      const box = focused.getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      if (hit?.closest('[data-part="brand-group"]') && !focused.closest('[data-sidebar]')) {
        return 'covered by the sidebar brand';
      }
      return hit !== null && focused.contains(hit) ? 'uncovered' : `covered by <${hit?.localName}>`;
    })
  ).toBe('uncovered');
}

/** Chromium's accessibility tree: links with this name that assistive technology can reach. */
async function exposedLinks(page: Page, name: string): Promise<number> {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('Accessibility.enable');
    const { result } = await cdp.send('Runtime.evaluate', { expression: 'document' });
    const { nodes } = await cdp.send('Accessibility.queryAXTree', {
      objectId: result.objectId,
      accessibleName: name,
    });
    return nodes.filter((node) => node.role?.value === 'link' && !node.ignored).length;
  } finally {
    await cdp.detach();
  }
}

const bodyOverflow = (page: Page) => page.evaluate(() => document.body.style.overflow);

async function expectHitTestable(target: Locator): Promise<void> {
  await expect(target).toBeInViewport();
  await expect.poll(() =>
    target.evaluate((element) => {
      const box = element.getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return hit !== null && element.contains(hit);
    })
  ).toBe(true);
}

function shell(page: Page) {
  return {
    sidebar: page.locator('[data-sidebar]'),
    backdrop: page.locator('[data-sidebar-backdrop]'),
    trigger: page.locator('[data-scope="sidebar-toggle"]'),
    overview: page.getByRole('link', { name: 'Overview' }),
    orders: page.getByRole('link', { name: 'Orders' }),
    settings: page.getByRole('link', { name: 'Settings' }),
    billing: page.getByRole('link', { name: 'Billing' }),
    help: page.getByRole('link', { name: 'Help' }),
  };
}

async function expectClosedDrawer(page: Page): Promise<void> {
  const { sidebar, backdrop, trigger } = shell(page);
  await expect(sidebar).toHaveAttribute('inert', '');
  await expect(sidebar).toHaveAttribute('data-state', 'rest');
  await expect(backdrop).toHaveAttribute('data-state', 'rest');
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  expect(await bodyOverflow(page)).toBe('');
  expect(await exposedLinks(page, 'Orders')).toBe(0);
}

for (const width of [320, 390, 1280]) {
  test(`sidebar/pre-hydration-${width}-closed-drawer-unreachable-desktop-navigable`, async ({
    page,
  }, info) => {
    const mobile = width <= 1024;
    test.skip(mobile !== isMobileProject(info), 'each width runs in its matching projects');
    const { sidebar, trigger, overview, orders } = shell(page);
    const visibility = () => sidebar.evaluate((element) => getComputedStyle(element).visibility);

    for (const hydration of ['off', 'delayed'] as const) {
      const release = await openServerRendered(page, info, width, hydration);
      // Nothing has hydrated: no island-owned state on the drawer yet.
      await expect(sidebar).not.toHaveAttribute('data-state');
      await expect(sidebar).not.toHaveAttribute('inert');
      if (mobile) {
        // CSS alone closes the drawer from first paint: hidden, unexposed and never a Tab stop.
        expect(await visibility()).toBe('hidden');
        await expect(overview).toBeHidden();
        await expect(orders).toHaveCount(0);
        expect(await exposedLinks(page, 'Orders')).toBe(0);
        await expect(trigger).toBeVisible();
        const stops = await tabStops(page, 3);
        expect(stops.slice(0, 2), hydration).toEqual(['Open sidebar', 'Help']);
        expect(stops.filter((stop) => stop.startsWith('sidebar:')), hydration).toEqual([]);
      } else {
        // Desktop navigation is visible, exposed and focusable; the mobile trigger is hidden.
        expect(await visibility()).toBe('visible');
        await expect(orders).toBeVisible();
        expect(await exposedLinks(page, 'Orders')).toBe(1);
        await expect(trigger).toBeHidden();
        expect(await tabStops(page, 5), hydration).toEqual([
          'sidebar:Overview',
          'sidebar:Orders',
          'sidebar:Settings',
          'sidebar:Billing',
          'Help',
        ]);
        await expectHitTestable(orders);
      }
      if (hydration === 'off') continue;

      // Hydration syncs `inert` onto the already-hidden mobile drawer and leaves desktop alone.
      release();
      await expect(sidebar).toHaveAttribute('data-state', 'rest');
      if (mobile) {
        await expectClosedDrawer(page);
        expect(await visibility()).toBe('hidden');
      } else {
        await expect(sidebar).not.toHaveAttribute('inert');
        await expect(trigger).toBeHidden();
        expect(await exposedLinks(page, 'Orders')).toBe(1);
      }
    }
  });
}

for (const width of [320, 390]) {
  test(`sidebar/mobile-${width}-closed-drawer-is-inert-and-escape-restores-focus`, async ({
    page,
  }, info) => {
    test.skip(!isMobileProject(info), 'mobile drawer cases run in the 390 projects');
    await openFixture(page, info, width);
    const { sidebar, trigger, overview, orders, help } = shell(page);
    await expectClosedDrawer(page);

    // Ordinary Tab navigation from the top: the closed drawer's links are not stops.
    await page.keyboard.press('Tab');
    await expect(trigger).toBeFocused();
    await expect(trigger).toBeInViewport();
    await page.keyboard.press('Tab');
    await expect(help).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(trigger).toBeFocused();

    // Open through the real trigger: focus enters visible, hit-testable navigation.
    await page.keyboard.press('Enter');
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await expect(sidebar).toHaveAttribute('data-state', 'open');
    await expect(sidebar).not.toHaveAttribute('inert');
    expect(await bodyOverflow(page)).toBe('hidden');
    await expect(overview).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(orders).toBeFocused();
    await expect(orders).toHaveAttribute('aria-current', 'page');
    await expectHitTestable(orders);
    expect(await exposedLinks(page, 'Orders')).toBe(1);
    expect(await orders.getAttribute('role')).toBeNull();
    await page.screenshot({ path: info.outputPath(`sidebar-open-${width}.png`) });

    // Escape from a navigation link: closed, scroll restored, focus on the visible trigger.
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    await expect(trigger).toBeInViewport();
    await expectClosedDrawer(page);
    await page.keyboard.press('Tab');
    await expect(help).toBeFocused();
  });
}

test('sidebar/mobile-repeat-cycles-backdrop-focus-exit-and-route-cleanup', async ({
  page,
}, info) => {
  test.skip(!isMobileProject(info), 'mobile drawer cases run in the 390 projects');
  await openFixture(page, info);
  const { trigger, overview, settings, help } = shell(page);
  await page.keyboard.press('Tab');
  await expect(trigger).toBeFocused();

  for (let cycle = 0; cycle < 3; cycle++) {
    await page.keyboard.press('Enter');
    await expect(overview).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    await expectClosedDrawer(page);
  }

  // Backdrop click closes and returns focus to the trigger.
  await page.keyboard.press('Enter');
  await expect(overview).toBeFocused();
  await page.mouse.click(page.viewportSize()!.width - 8, 600);
  await expect(trigger).toBeFocused();
  await expectClosedDrawer(page);

  // Tabbing past the last drawer link lands on the trigger the open drawer covers: the drawer
  // closes, so the focused trigger is uncovered, and focus is never trapped.
  await page.keyboard.press('Enter');
  await expect(overview).toBeFocused();
  for (let stop = 0; stop < 4; stop++) await page.keyboard.press('Tab');
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expectClosedDrawer(page);
  await expectFocusUncovered(page);
  await page.keyboard.press('Tab');
  await expect(help).toBeFocused();

  // Following a drawer link navigates, closes the drawer and cleans up scroll locking.
  await trigger.click();
  await expect(overview).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(settings).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#settings$/);
  await expect(trigger).toBeFocused();
  await expectClosedDrawer(page);
});

for (const width of [320, 390]) {
  test(
    `sidebar/mobile-${width}-tabbing-through-the-drawer-never-focuses-a-covered-control`,
    async ({
      page,
    }, info) => {
      test.skip(!isMobileProject(info), 'mobile drawer cases run in the 390 projects');
      await openFixture(page, info, width);
      const { trigger, overview, help } = shell(page);
      await page.keyboard.press('Tab');
      await expect(trigger).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(overview).toBeFocused();

      const stops: string[] = [];
      for (let stop = 0; stop < 6; stop++) {
        if (stop > 0) stops.push(...await tabStops(page, 1));
        await expectFocusUncovered(page);
      }
      expect(stops).toEqual([
        'sidebar:Orders',
        'sidebar:Settings',
        'sidebar:Billing',
        'Open sidebar',
        'Help',
      ]);
      await expect(help).toBeFocused();
      await expectClosedDrawer(page);
    },
  );
}

test('sidebar/unmounting-the-toggle-resets-an-open-drawer-and-backdrop', async ({ page }, info) => {
  test.skip(!isMobileProject(info), 'mobile drawer cases run in the 390 projects');
  await openFixture(page, info);
  const { sidebar, backdrop, trigger, overview, help } = shell(page);
  await trigger.click();
  await expect(overview).toBeFocused();
  await expect(sidebar).toHaveAttribute('data-state', 'open');
  await expect(backdrop).toHaveAttribute('data-state', 'open');
  expect(await bodyOverflow(page)).toBe('hidden');

  // Drop only the toggle island; the shell (aside and backdrop) stays mounted.
  await page.evaluate(() => globalThis.dispatchEvent(new Event('fixture:unmount-sidebar-toggle')));
  await expect(trigger).toHaveCount(0);
  await expect(sidebar).toHaveCount(1);
  await expect(sidebar).toHaveAttribute('data-state', 'rest');
  await expect(backdrop).toHaveAttribute('data-state', 'rest');
  expect(await bodyOverflow(page)).toBe('');
  // Closed by CSS alone: hidden and unexposed on mobile, with no backdrop covering the page.
  await expect(overview).toBeHidden();
  expect(await exposedLinks(page, 'Orders')).toBe(0);
  await expectHitTestable(help);
  // No island-owned `inert` is left behind to strand the desktop layout.
  await expect(sidebar).not.toHaveAttribute('inert');
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(overview).toBeVisible();
  expect(await exposedLinks(page, 'Orders')).toBe(1);
});

test('sidebar/route-transition-replaces-the-shell-without-an-open-drawer', async ({
  page,
}, info) => {
  test.skip(!isMobileProject(info), 'mobile drawer cases run in the 390 projects');
  await openFixture(page, info);
  const { sidebar, trigger, overview, billing } = shell(page);
  const startUrl = page.url();

  // Follow a route link (not a fragment) from the open drawer: the router pushes a history entry
  // and replaces the whole shell, unmounting the open drawer's toggle island with it.
  await trigger.click();
  await expect(overview).toBeFocused();
  expect(await bodyOverflow(page)).toBe('hidden');
  await billing.click();
  await expect(page).toHaveURL(/\/\?fixture=foundations&page=billing$/);
  expect(new URL(page.url()).hash).toBe('');
  await expect(page.getByRole('heading', { level: 1, name: 'Billing' })).toBeVisible();
  await expect(sidebar).toHaveCount(1);
  await expectClosedDrawer(page);
  await expectHitTestable(trigger);

  // The new shell's toggle works, and a history transition while its drawer is open swaps the
  // shell back without leaving the drawer, backdrop or scroll lock behind.
  await trigger.click();
  await expect(sidebar).toHaveAttribute('data-state', 'open');
  await expect(billing).toHaveAttribute('aria-current', 'page');
  expect(await bodyOverflow(page)).toBe('hidden');
  await page.goBack();
  await expect(page).toHaveURL(startUrl);
  await expect(page.getByRole('heading', { level: 1, name: 'Foundation fixtures' })).toBeVisible();
  await expectClosedDrawer(page);
  await trigger.click();
  await expect(overview).toBeFocused();
  await page.keyboard.press('Escape');
  await expectClosedDrawer(page);
});

test('sidebar/desktop-is-never-inert-and-resize-resyncs', async ({ page }, info) => {
  test.skip(isMobileProject(info), 'desktop cases run in the 1280 projects');
  await openFixture(page, info);
  const { sidebar, trigger, overview, orders } = shell(page);
  await expect(sidebar).not.toHaveAttribute('inert');
  // Layout support loads after the component sheets, so the mobile trigger is hidden on desktop.
  await expect(trigger).toBeHidden();
  expect(await exposedLinks(page, 'Orders')).toBe(1);
  await page.keyboard.press('Tab');
  await expect(overview).toBeFocused();
  await expectHitTestable(orders);
  await page.keyboard.press('Escape');
  await expect(overview).toBeFocused();

  // Narrowing into the drawer layout moves focus to the trigger, then makes the drawer inert.
  await page.setViewportSize({ width: 390, height: 900 });
  await expect(trigger).toBeFocused();
  await expectClosedDrawer(page);

  // Widening with the drawer open never leaves it open, inert or scroll-locked on desktop.
  await page.keyboard.press('Enter');
  await expect(sidebar).toHaveAttribute('data-state', 'open');
  expect(await bodyOverflow(page)).toBe('hidden');
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(sidebar).toHaveAttribute('data-state', 'rest');
  await expect(sidebar).not.toHaveAttribute('inert');
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  expect(await bodyOverflow(page)).toBe('');
  await expectHitTestable(orders);

  await page.setViewportSize({ width: 390, height: 900 });
  await expectClosedDrawer(page);
});

test('sidebar/narrowing-a-frame-leaves-the-focus-on-the-page-around-it', async ({ page }, info) => {
  test.skip(isMobileProject(info), 'desktop cases run in the 1280 projects');
  await openFixture(page, info);
  await page.evaluate(() => {
    document.body.innerHTML = `<input aria-label="Search">
      <iframe src="${location.href}" style="width: 1200px; height: 600px"></iframe>`;
  });
  const search = page.getByRole('textbox', { name: 'Search' });
  const frame = page.locator('iframe');
  const app = frame.contentFrame();
  const trigger = app.locator('[data-scope="sidebar-toggle"]');
  const sidebar = app.locator('[data-sidebar]');
  await expect(sidebar).toHaveAttribute('data-state', 'rest');

  // A panel opens beside the frame and takes the focus. What somebody types arrives there.
  await app.getByRole('link', { name: 'Orders' }).focus();
  await frame.evaluate((element) => {
    element.style.width = '600px';
    document.querySelector('input')!.focus();
  });
  await expect(sidebar).toHaveAttribute('inert', '');
  await expect(search).toBeFocused();
  await page.keyboard.type('x');
  await expect(search).toHaveValue('x');

  // With the focus in the frame, its button takes the place of the hidden link.
  await frame.evaluate((element) => element.style.width = '1200px');
  await expect(sidebar).not.toHaveAttribute('inert');
  await app.getByRole('link', { name: 'Orders' }).focus();
  await frame.evaluate((element) => element.style.width = '600px');
  await expect(trigger).toBeFocused();
});

for (const reducedMotion of ['reduce', 'no-preference'] as const) {
  test(`sidebar/narrowing-a-window-in-the-background-focuses-the-toggle-${reducedMotion}`, async ({
    page,
  }, info) => {
    test.skip(isMobileProject(info), 'desktop cases run in the 1280 projects');
    await page.emulateMedia({ reducedMotion });
    // The headless browser always says that the window has the focus.
    await page.addInitScript(() => Document.prototype.hasFocus = () => false);
    await openFixture(page, info);
    const { sidebar, trigger, orders } = shell(page);
    await orders.focus();
    await page.setViewportSize({ width: 390, height: 900 });
    await expect(sidebar).toHaveAttribute('inert', '');
    await expect.poll(() => trigger.evaluate((element) => element === document.activeElement))
      .toBe(true);
  });

  test(`sidebar/a-frame-without-the-focus-does-not-take-it-${reducedMotion}`, async ({
    page,
  }, info) => {
    test.skip(isMobileProject(info), 'desktop cases run in the 1280 projects');
    await page.emulateMedia({ reducedMotion });
    // The link stays the active element of the frame, and the focus is somewhere else.
    await page.addInitScript(() => {
      if (self !== top) Document.prototype.hasFocus = () => false;
    });
    await openFixture(page, info);
    await page.evaluate(() => {
      document.body.innerHTML =
        `<iframe src="${location.href}" style="width: 1200px; height: 600px"></iframe>`;
    });
    const frame = page.locator('iframe');
    const app = frame.contentFrame();
    const sidebar = app.locator('[data-sidebar]');
    await expect(sidebar).toHaveAttribute('data-state', 'rest');
    await app.getByRole('link', { name: 'Orders' }).focus();
    await frame.evaluate((element) => element.style.width = '600px');
    await expect(sidebar).toHaveAttribute('inert', '');
    expect(
      await app.locator('[data-scope="sidebar-toggle"]')
        .evaluate((element) => element === document.activeElement),
    ).toBe(false);
  });
}

test('button/text-icon-and-loading-use-the-same-control-height', async ({ page }, info) => {
  await openFixture(page, info);
  // Signal has compact controls. Utility has its own size rules that can mask a base style error.
  const preset = new URL(
    '../../../packages/fresh-ui/registry/theme/presets/studio-signal.css',
    import.meta.url,
  );
  await page.addStyleTag({ path: fileURLToPath(preset) });
  await page.locator('html').evaluate((root) => root.dataset.flavor = 'signal');
  for (const [size, label] of [['sm', 'Apply'], ['md', 'Save'], ['lg', 'Create']]) {
    const button = page.getByRole('button', { name: label, exact: true });
    const height = await page.evaluate((size) => {
      const measure = document.createElement('div');
      measure.style.height = size === 'md'
        ? 'var(--ns-component-button-height)'
        : `var(--ns-control-height-${size})`;
      document.body.append(measure);
      const height = measure.getBoundingClientRect().height;
      measure.remove();
      return height;
    }, size);
    expect(height).toBeGreaterThan(0);
    const icon = button.locator('[data-part="icon-start"] > svg');
    await expect(icon).toBeVisible();
    await expect(button).toHaveCSS('height', `${height}px`);
    await icon.evaluate((svg) => svg.style.display = 'none');
    await expect(button).toHaveCSS('height', `${height}px`);
    await button.click();
    await expect(button.locator('.ns-btn__spinner')).toBeVisible();
    await expect(button).toHaveCSS('height', `${height}px`);
  }
});

test('button/loading-keeps-focus-blocks-reactivation-and-keeps-the-icon-slot', async ({
  page,
}, info) => {
  await openFixture(page, info);
  const form = page.locator('#loading-buttons form');
  await form.evaluate((element) => {
    element.addEventListener('submit', () => {
      element.dataset.submits = String(Number(element.dataset.submits ?? '0') + 1);
    });
  });
  const submits = () => form.evaluate((element) => Number(element.dataset.submits ?? '0'));
  for (
    const [index, [label, iconSize]] of ([['Save', 16], ['Apply', 14], ['Create', 20]] as const)
      .entries()
  ) {
    const button = page.getByRole('button', { name: label, exact: true });
    const labelPart = button.locator('[data-part="label"]');
    const activations = page.getByLabel(`${label} activations`);
    // The idle icon is a default-size <Icon> (no `size` prop): it fills the same token slot.
    const icon = button.locator('[data-part="icon-start"] > svg[data-scope="icon"]');
    await expect(icon).toHaveAttribute('width', '1em');
    const layoutSize = (target: Locator) =>
      target.evaluate((element) => {
        const { width, height } = getComputedStyle(element);
        return { width: Number.parseFloat(width), height: Number.parseFloat(height) };
      });
    expect(await layoutSize(icon)).toEqual({ width: iconSize, height: iconSize });
    const idleWidth = (await button.boundingBox())!.width;
    const idleLabelX = (await labelPart.boundingBox())!.x;

    await button.focus();
    await page.keyboard.press('Enter');
    await expect(activations).toHaveText('1');
    await expect(button).toHaveAttribute('aria-busy', 'true');
    await expect(button).toHaveAttribute('aria-disabled', 'true');
    // Still the form's submit button: the activation guard, not `type`, blocks resubmission.
    await expect(button).toHaveAttribute('type', 'submit');
    await expect(button).not.toHaveAttribute('disabled');
    await expect(button).toBeFocused();
    expect(await submits()).toBe(index + 1);

    // A second press by keyboard or a real pointer click changes nothing and keeps focus. Playwright
    // treats aria-disabled as not enabled, so `force` skips that wait; the click is still a real
    // mouse press at the button's centre, which pointer-events: none would let fall through.
    await page.keyboard.press('Enter');
    await page.keyboard.press('Space');
    await button.click({ force: true });
    await button.click({ force: true });
    await expect(activations).toHaveText('1');
    await expect(button).toBeFocused();
    expect(await page.evaluate(() => document.activeElement?.textContent?.trim())).toBe(label);
    expect(await submits()).toBe(index + 1);

    // The spinner takes the exact slot of the idle icon: no label movement, no width change. Layout
    // size, not the bounding box, which grows while the spinner rotates.
    expect(await layoutSize(button.locator('.ns-btn__spinner'))).toEqual({
      width: iconSize,
      height: iconSize,
    });
    expect(Math.abs((await labelPart.boundingBox())!.x - idleLabelX)).toBeLessThan(0.5);
    expect(Math.abs((await button.boundingBox())!.width - idleWidth)).toBeLessThan(0.5);

    await page.getByRole('button', { name: `Finish ${label}` }).click();
    await expect(button).not.toHaveAttribute('aria-busy');
    await expect(button).toHaveAttribute('type', 'submit');
    expect(Math.abs((await labelPart.boundingBox())!.x - idleLabelX)).toBeLessThan(0.5);
    expect(Math.abs((await button.boundingBox())!.width - idleWidth)).toBeLessThan(0.5);
  }
});

test('button/busy-submit-blocks-implicit-form-submission', async ({ page }, info) => {
  await openFixture(page, info);
  const form = page.getByRole('form', { name: 'Find order' });
  const field = page.getByLabel('Order number');
  const submit = page.getByRole('button', { name: 'Find order', exact: true });
  // Count real submit events, whatever their source.
  await form.evaluate((element) => {
    element.addEventListener('submit', () => {
      element.dataset.submits = String(Number(element.dataset.submits ?? '0') + 1);
    });
  });
  const submits = () => form.evaluate((element) => Number(element.dataset.submits ?? '0'));

  await page.getByRole('button', { name: 'Start finding' }).click();
  await expect(submit).toHaveAttribute('aria-busy', 'true');
  // Enter in the single text field fires implicit submission at the busy default button.
  await field.fill('A-1042');
  await field.press('Enter');
  await field.press('Enter');
  await submit.click({ force: true });
  await expect(field).toHaveValue('A-1042');
  expect(await submits()).toBe(0);
  // It stayed the form's submit button throughout: the canceled click, not `type`, blocked it.
  await expect(submit).toHaveAttribute('type', 'submit');

  await page.getByRole('button', { name: 'Finish finding' }).click();
  await expect(submit).not.toHaveAttribute('aria-busy');
  await field.press('Enter');
  await expect.poll(submits).toBe(1);
});

test('spinner/forced-colors-keeps-track-and-arc-distinct', async ({ page }, info) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await openFixture(page, info);
  const save = page.getByRole('button', { name: 'Save', exact: true });
  await save.click();
  for (
    const spinner of [
      page.getByRole('status', { name: 'Loading report' }).locator('.ns-spinner'),
      save.locator('.ns-spinner'),
    ]
  ) {
    const colors = await spinner.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        adjust: style.forcedColorAdjust,
        top: style.borderTopColor,
        right: style.borderRightColor,
        bottom: style.borderBottomColor,
        left: style.borderLeftColor,
      };
    });
    expect(colors.adjust).toBe('none');
    expect(colors.right).toBe(colors.top);
    expect(colors.bottom).toBe(colors.left);
    expect(colors.top).not.toBe(colors.left);
  }
});

test('icon/stroke-stays-in-screen-pixels-at-14-16-20-24', async ({ page }, info) => {
  await openFixture(page, info);
  const glyphs = page.locator('svg[data-scope="icon"] [data-scope="icon"][data-part="glyph"]');
  expect(await glyphs.count()).toBeGreaterThan(0);
  expect(
    new Set(
      await glyphs.evaluateAll((paths) => paths.map((path) => getComputedStyle(path).vectorEffect)),
    ),
  ).toEqual(new Set(['non-scaling-stroke']));

  // Rasterize each rendered icon at its CSS size with its computed token stroke and sum the
  // antialiased coverage across the horizontal stroke: the drawn thickness in CSS pixels. Drawing
  // at 1:1 matters: a non-scaling stroke ignores any canvas upscale, so supersampling would hide it.
  const measured = await page.evaluate(async () => {
    async function thickness(svg: SVGSVGElement, keepVectorEffect: boolean): Promise<number> {
      const size = Number(svg.getAttribute('width'));
      const clone = svg.cloneNode(true) as SVGSVGElement;
      clone.setAttribute('stroke-width', getComputedStyle(svg.querySelector('path')!).strokeWidth);
      clone.setAttribute('stroke', 'black');
      if (!keepVectorEffect) {
        clone.querySelectorAll('path').forEach((path) => path.removeAttribute('vector-effect'));
      }
      const image = new Image();
      image.src = `data:image/svg+xml;charset=utf-8,${
        encodeURIComponent(new XMLSerializer().serializeToString(clone))
      }`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = size;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const column = context.getImageData(canvas.width / 2, 0, 1, canvas.height).data;
      let coverage = 0;
      for (let index = 3; index < column.length; index += 4) coverage += column[index] / 255;
      return coverage;
    }
    const hosts = [...document.querySelectorAll<HTMLElement>('[data-stroke-size]')];
    const token = getComputedStyle(hosts[0].querySelector('path')!).strokeWidth;
    return {
      token,
      sizes: await Promise.all(hosts.map(async (host) => ({
        size: Number(host.dataset.strokeSize),
        drawn: await thickness(host.querySelector('svg')!, true),
        scaling: await thickness(host.querySelector('svg')!, false),
      }))),
    };
  });
  const token = Number.parseFloat(measured.token);
  expect(measured.token).toBe('1.5px');
  expect(measured.sizes.map(({ size }) => size)).toEqual([14, 16, 20, 24]);
  for (const { size, drawn, scaling } of measured.sizes) {
    expect(Math.abs(drawn - token), `drawn stroke at ${size}px`).toBeLessThan(0.15);
    // Negative control: without the non-scaling stroke the token shrinks with size / viewBox.
    expect(Math.abs(scaling - token * size / 24), `scaling control at ${size}px`).toBeLessThan(
      0.15,
    );
  }
});

test('icon/custom-sets-keep-the-icon-contract', async ({ page }, info) => {
  await openFixture(page, info);
  const icons = page.locator('#icon-sets svg');
  expect(await icons.count()).toBe(6);
  for (const icon of await icons.all()) {
    await expect(icon).toHaveAttribute('data-scope', 'icon');
    await expect(icon).toHaveAttribute('data-part', 'root');
    for (const path of await icon.locator('path').all()) {
      await expect(path).toHaveAttribute('data-part', 'glyph');
      await expect(path).toHaveAttribute('vector-effect', 'non-scaling-stroke');
    }
  }
  const style = (icon: Locator) =>
    icon.evaluate((svg) => {
      const path = svg.querySelector('path')!;
      return {
        viewBox: svg.getAttribute('viewBox'),
        d: path.getAttribute('d'),
        cap: getComputedStyle(path).strokeLinecap,
        join: getComputedStyle(path).strokeLinejoin,
      };
    });
  expect(await style(page.getByRole('img', { name: 'Default check' }))).toEqual({
    viewBox: '0 0 24 24',
    d: 'M20 6 9 17l-5-5',
    cap: 'round',
    join: 'round',
  });
  expect(await style(page.getByRole('img', { name: 'Sharp check' }))).toMatchObject({
    d: 'M20 6 9 17l-5-5',
    cap: 'square',
    join: 'miter',
  });
  expect(await style(page.getByRole('img', { name: 'App check' }))).toEqual({
    viewBox: '0 0 16 16',
    d: 'M2.5 8.5 6 12l7.5-8',
    cap: 'butt',
    join: 'miter',
  });
  expect(await style(page.getByRole('img', { name: 'Fallback search' }))).toMatchObject({
    viewBox: '0 0 24 24',
    cap: 'round',
  });
  expect(await style(page.getByRole('img', { name: 'Geometric check' }))).toMatchObject({
    viewBox: '0 0 24 24',
    cap: 'butt',
    join: 'miter',
  });
  const decorative = page.getByTestId('decorative-bell');
  await expect(decorative).toHaveAttribute('aria-hidden', 'true');
  expect(await decorative.getAttribute('role')).toBeNull();
});

test('icon/geometric-dot-glyphs-paint-a-visible-dot-under-butt-caps', async ({ page }, info) => {
  await openFixture(page, info);
  const icon = page.getByRole('img', { name: 'Geometric info' });
  await expect(icon).toHaveAttribute('stroke-linecap', 'butt');
  // Rasterize at the rendered size with the computed token stroke and sum the coverage in a small
  // window around the dot centre (12, 8 on the 24-unit grid), next to the zero-length control.
  const coverage = await icon.evaluate(async (svg) => {
    async function dotCoverage(dot: string | undefined): Promise<number> {
      const clone = svg.cloneNode(true) as SVGSVGElement;
      clone.setAttribute('stroke-width', getComputedStyle(svg.querySelector('path')!).strokeWidth);
      clone.setAttribute('stroke', 'black');
      if (dot !== undefined) clone.querySelectorAll('path')[1].setAttribute('d', dot);
      const image = new Image();
      image.src = `data:image/svg+xml;charset=utf-8,${
        encodeURIComponent(new XMLSerializer().serializeToString(clone))
      }`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 24;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0, 24, 24);
      const window = context.getImageData(10, 6, 4, 4).data;
      let total = 0;
      for (let index = 3; index < window.length; index += 4) total += window[index] / 255;
      return total;
    }
    return { square: await dotCoverage(undefined), zeroLength: await dotCoverage('M12 8h.01') };
  });
  // A ~2px dot covers about four pixels; the zero-length butt-capped dot covers none.
  expect(coverage.square).toBeGreaterThan(2);
  expect(coverage.zeroLength).toBeLessThan(0.1);
});

test('icon/provider-inside-an-island-survives-ssr-and-hydration', async ({ page }, info) => {
  const width = info.project.use.viewport!.width;
  const shape = (name: string) =>
    page.getByRole('img', { name }).evaluate((svg) => ({
      viewBox: svg.getAttribute('viewBox'),
      cap: svg.getAttribute('stroke-linecap'),
      d: svg.querySelector('path')?.getAttribute('d'),
    }));
  const app = { viewBox: '0 0 16 16', cap: 'butt', d: 'M2.5 8.5 6 12l7.5-8' };
  const lucide = { viewBox: '0 0 24 24', cap: 'round', d: 'M20 6 9 17l-5-5' };

  // Server markup: the page-level provider reaches every island during SSR.
  await openServerRendered(page, info, width, 'off');
  expect(await shape('Prop set server check')).toEqual(app);
  expect(await shape('Context only server check')).toEqual(app);

  // Hydrated islands keep rendering from the set they provide themselves, passed as a
  // serializable prop; context from the server tree does not cross the island boundary.
  await openServerRendered(page, info, width, 'delayed').then((release) => release());
  await expect(shell(page).sidebar).toHaveAttribute('data-state', 'rest');
  await page.getByRole('button', { name: 'Render Prop set icon' }).click();
  await page.getByRole('button', { name: 'Render Context only icon' }).click();
  expect(await shape('Prop set server check')).toEqual(app);
  expect(await shape('Prop set client check')).toEqual(app);
  expect(await shape('Context only client check')).toEqual(lucide);
});

test('foundations/strict-accessibility-closed-and-open', async ({ page }, info) => {
  await openFixture(page, info);
  const blocking = async () =>
    (await new AxeBuilder({ page }).analyze()).violations.filter((violation) =>
      violation.impact === 'serious' || violation.impact === 'critical'
    );
  expect(await blocking()).toEqual([]);
  if (isMobileProject(info)) {
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await expect(shell(page).sidebar).toHaveAttribute('data-state', 'open');
    expect(await blocking()).toEqual([]);
  }
  await page.screenshot({ path: info.outputPath('foundations-local-linux.png'), fullPage: true });
});
