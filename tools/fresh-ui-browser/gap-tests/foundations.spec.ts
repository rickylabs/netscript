import { expect, type Locator, type Page, test, type TestInfo } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';

// Issues #2612 (sidebar drawer keyboard/AT), #2629 (busy Button, Spinner box, forced colors) and
// #2621 (Icon non-scaling stroke and pluggable icon sets), on the real registry owners.

const schemeOf = (info: TestInfo) => info.project.name.startsWith('dark') ? 'dark' : 'light';
const isMobileProject = (info: TestInfo) => info.project.use.viewport?.width === 390;

async function openFixture(page: Page, info: TestInfo, width?: number): Promise<void> {
  if (width !== undefined) await page.setViewportSize({ width, height: 800 });
  await page.goto(`/?fixture=foundations&scheme=${schemeOf(info)}`);
  await expect(page.getByRole('heading', { name: 'Foundation fixtures' })).toBeVisible();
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

  // Tabbing out of the drawer past the trigger closes it without trapping focus.
  await page.keyboard.press('Enter');
  await expect(overview).toBeFocused();
  for (let stop = 0; stop < 3; stop++) await page.keyboard.press('Tab');
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Tab');
  await expect(help).toBeFocused();
  await expectClosedDrawer(page);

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

test('sidebar/desktop-is-never-inert-and-resize-resyncs', async ({ page }, info) => {
  test.skip(isMobileProject(info), 'desktop cases run in the 1280 projects');
  await openFixture(page, info);
  const { sidebar, trigger, overview, orders } = shell(page);
  await expect(sidebar).not.toHaveAttribute('inert');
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

test('button/loading-keeps-focus-blocks-reactivation-and-keeps-width', async ({ page }, info) => {
  await openFixture(page, info);
  for (const [label, iconSize] of [['Save', 16], ['Apply', 14]] as const) {
    const button = page.getByRole('button', { name: label, exact: true });
    const activations = page.getByLabel(`${label} activations`);
    const idleWidth = (await button.boundingBox())!.width;
    await button.focus();
    await page.keyboard.press('Enter');
    await expect(activations).toHaveText('1');
    await expect(button).toHaveAttribute('aria-busy', 'true');
    await expect(button).toHaveAttribute('aria-disabled', 'true');
    await expect(button).toHaveAttribute('type', 'button');
    await expect(button).not.toHaveAttribute('disabled');
    await expect(button).toBeFocused();

    // A second press by keyboard or pointer changes nothing.
    await page.keyboard.press('Enter');
    await page.keyboard.press('Space');
    await button.dispatchEvent('click');
    await expect(activations).toHaveText('1');
    await expect(button).toBeFocused();

    // The spinner takes the token icon box it replaces: no label movement. Layout size, not the
    // bounding box, which grows while the spinner rotates.
    const spinnerBox = await button.locator('.ns-spinner').evaluate((element) => {
      const { width, height } = getComputedStyle(element);
      return { width: Number.parseFloat(width), height: Number.parseFloat(height) };
    });
    expect(spinnerBox).toEqual({ width: iconSize, height: iconSize });
    expect((await button.boundingBox())!.width).toBeCloseTo(idleWidth, 1);

    await page.getByRole('button', { name: `Finish ${label}` }).click();
    await expect(button).not.toHaveAttribute('aria-busy');
    await expect(button).toHaveAttribute('type', 'submit');
    expect((await button.boundingBox())!.width).toBeCloseTo(idleWidth, 1);
  }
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
