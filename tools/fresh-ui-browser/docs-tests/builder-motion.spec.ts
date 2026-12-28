/** The theme builder with motion. The other tests of the page ask for less of it. */
import { expect, type Page } from '@playwright/test';
import {
  app,
  button,
  choices,
  chooseTheme,
  expectCode,
  expectInSight,
  isPhone,
  openBuilder,
  openCode,
  openGroup,
  openScreen,
  openWall,
  pick,
  root,
  row,
  test,
  wall,
} from './builder-controls.ts';
import { waitForCircle, withMotion } from './with-motion.ts';

const FRAME = 'iframe[data-editor]';
/** What moves in the app. */
const moving = (page: Page) =>
  root(page).evaluate((html) =>
    html.ownerDocument.getAnimations().filter(({ playState }) => playState === 'running').length
  );
const typed = (page: Page) =>
  app(page).locator('style').evaluateAll((styles) =>
    styles.filter(({ textContent }) => textContent!.includes('@property')).length
  );

let faults: string[] = [];
test.beforeEach(async ({ page }) => {
  faults = [];
  page.on('console', (message) => message.type() === 'error' && faults.push(message.text()));
  await withMotion(page);
});
test.afterEach(() => expect(faults).toEqual([]));

test('the first screen stands still, and the name of the next theme rises', async ({ page }) => {
  await page.addInitScript(() => {
    const started: string[] = [];
    Object.assign(globalThis, { started });
    document.addEventListener('animationstart', (event) => started.push(event.animationName));
  });
  const started = () =>
    page.evaluate(() => (globalThis as unknown as { started: string[] }).started);
  await openBuilder(page);
  await expect(page.locator('.name')).toBeVisible();
  // On a wide screen the front opens from the edge of the window. On a phone it is there at once.
  if (!isPhone(page)) await expect.poll(started).toContain('front-in');
  expect(await started()).not.toContain('name');
  await chooseTheme(page, 'Bloom');
  await expect.poll(started).toContain('name');
  if (isPhone(page)) expect(await started()).not.toContain('front-in');
});

test('a new look grows out of the last one, also while that one still moves', async ({ page }) => {
  await openBuilder(page);
  const radius = () =>
    app(page).locator('main .ns-btn[data-variant=primary]').first()
      .evaluate((node) => parseFloat(getComputedStyle(node).borderTopLeftRadius));
  const seen = root(page).evaluate(async () => {
    const node = document.querySelector('main .ns-btn[data-variant=primary]')!;
    const values = new Set<number>();
    const end = performance.now() + 2_500;
    while (performance.now() < end) {
      await new Promise((next) => requestAnimationFrame(next));
      values.add(parseFloat(getComputedStyle(node).borderTopLeftRadius));
    }
    return [...values];
  });
  await pick(page, 'corners', 'round');
  await expect.poll(radius).toBeGreaterThan(8);
  const steps = (await seen).sort((a, b) => a - b);
  const last = await radius();
  // Between the first corner and the last one there are others.
  expect(steps.filter((value) => value > 0 && value < last).length).toBeGreaterThan(2);
  // Many choices one after the other end at the last one.
  for (const value of ['sharp', 'large', 'sharp']) await pick(page, 'corners', value);
  await expect.poll(radius).toBe(0);
  // At rest no token has a type. A typed one without a value would take a part its size.
  await expect.poll(() => typed(page)).toBe(0);
});

test('a theme without all tokens keeps the sizes of its parts', async ({ page }) => {
  await openBuilder(page);
  await openCode(page, 'ns-one');
  await expect(root(page)).toHaveAttribute('data-preset', 'ns-one');
  await openScreen(page, 'Components');
  await expect(root(page)).toHaveAttribute('data-preview-ready', 'components');
  await pick(page, 'corners', 'large');
  const avatar = app(page).locator('main .ns-avatar').first();
  await expect.poll(async () => (await avatar.boundingBox())!.width).toBe(24);
  await expect.poll(() => typed(page)).toBe(0);
  expect((await avatar.boundingBox())!.width).toBe(24);
});

test('themes and light and dark can change faster than they open', async ({ page }) => {
  test.skip(isPhone(page), 'A phone has no arrows beside the name.');
  await openBuilder(page);
  const press = (name: string) => button(page, name).evaluate((node: HTMLElement) => node.click());
  const pageScheme = () =>
    page.locator('[data-scheme-button]').evaluate((node: HTMLElement) => node.click());
  const before = await page.locator('html').getAttribute('data-scheme');
  for (let round = 0; round < 3; round++) {
    await press('Next theme');
    await waitForCircle(page, FRAME);
    // The page changes while the theme still opens, and changes back while it opens itself.
    await pageScheme();
    await waitForCircle(page);
    // Only the circle moves. Two pictures that also fade are gray in between.
    expect(
      await page.evaluate(() =>
        document.getAnimations().filter(({ effect }) =>
          (effect as KeyframeEffect).pseudoElement?.startsWith('::view-transition')
        ).length
      ),
    ).toBe(1);
    await pageScheme();
    await waitForCircle(page);
    await press('Undo');
    await press('App in dark');
    await waitForCircle(page, FRAME);
  }
  await expect(page.locator('html')).toHaveAttribute('data-scheme', before!);
  await expect.poll(() => page.evaluate(() => document.getAnimations().length)).toBe(0);
  await expect.poll(() => moving(page)).toBe(0);
  await press('Next theme');
  await press('Next theme');
  await expect.poll(() => moving(page)).toBe(0);
  await expect.poll(() => typed(page)).toBe(0);
});

test('a theme that is on its way opens together with the page', async ({ page }) => {
  test.skip(isPhone(page), 'A phone has no arrows beside the name.');
  await openBuilder(page);
  const { asked } = await page.evaluateHandle(() => {
    // The files of the theme arrive when the page has just begun to change.
    let ask = (): void => {};
    let arrive = (): void => {};
    const asked = new Promise<void>((resolve) => ask = resolve);
    const arrived = new Promise<void>((resolve) => arrive = resolve);
    const start = document.startViewTransition;
    document.startViewTransition = (update) => {
      const transition = start.call(document, update);
      arrive();
      return transition;
    };
    globalThis.fetch = async () => {
      ask();
      await arrived;
      return new Response();
    };
    return { asked };
  }).then(async (handle) => ({ asked: await handle.getProperty('asked') }));
  await button(page, 'Next theme').click();
  await asked.evaluate((promise) => promise);
  const before = await page.locator('html').getAttribute('data-scheme');
  await button(page, 'Page in light or dark').click();
  await waitForCircle(page);
  await expect(page.locator('html')).not.toHaveAttribute('data-scheme', before!);
  await expect(root(page)).not.toHaveAttribute('data-scheme', before!);
  await expect(root(page)).toHaveAttribute('data-preset', 'studio-cloud');
  await expect.poll(() => moving(page)).toBe(0);
});

test('the wall rises, sinks and gives the theme to the app', async ({ page }) => {
  await openBuilder(page);
  await openWall(page);
  const shape = () =>
    wall(page).evaluate((node) => getComputedStyle(node.closest('.wall')!).clipPath);
  await expect.poll(shape).toMatch(/^inset\(0(?:%|px)/);
  await wall(page).getByRole('button', { name: 'Bloom', exact: true }).click();
  await expect(wall(page)).toBeHidden();
  await expect(root(page)).toHaveAttribute('data-preset', 'bloom');
  await expectCode(page, 'ns2_bloom');
  // It opens again at once, and Escape closes it while it still rises.
  await openWall(page);
  await page.keyboard.press('Escape');
  await expect(wall(page)).toBeHidden();
  await chooseTheme(page, 'Terminal');
  await expect(root(page)).toHaveAttribute('data-preset', 'terminal');
  await expect.poll(() => moving(page)).toBe(0);
});

test('a wall that closes before its pictures are there does not come back', async ({ page }) => {
  await page.addInitScript(() => {
    HTMLImageElement.prototype.decode = () => new Promise(() => {});
    const shapes: string[] = [];
    Object.assign(globalThis, { shapes });
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (this: Element, ...[frames, options]) {
      const { clipPath } = frames as { clipPath?: string[] };
      if (this.matches('.wall') && clipPath) {
        shapes.push(clipPath.at(-1)!);
        // The wall waits now. A test that waits for it would be too late on a slow machine.
        if (shapes.length === 1) {
          setTimeout(() =>
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
          );
        }
      }
      return animate.call(this, frames, options);
    };
  });
  await openBuilder(page);
  const shapes = () => page.evaluate(() => (globalThis as unknown as { shapes: string[] }).shapes);
  await page.locator('.name').click();
  await expect.poll(async () => (await shapes()).length).toBeGreaterThan(0);
  await expect(wall(page)).toBeHidden();
  await expect(page.locator('.name')).toBeFocused();
  // Longer than the wall waits for its pictures.
  await page.waitForTimeout(900);
  expect(new Set(await shapes()).size).toBe(1);
  await openWall(page);
  await expect.poll(async () => new Set(await shapes()).size).toBe(2);
});

test('a choice while another theme opens stands still in its picture', async ({ page }) => {
  test.skip(isPhone(page), 'A phone has no arrows beside the name.');
  await openBuilder(page);
  // The files of the choice are there.
  await pick(page, 'corners', 'round');
  await button(page, 'Undo').click();
  await expect.poll(() => typed(page)).toBe(0);
  const types = root(page).evaluate((html) => {
    let count = 0;
    new MutationObserver((changes) => {
      for (const { addedNodes } of changes) {
        for (const node of addedNodes) if (node.textContent?.includes('@property')) count++;
      }
    }).observe(html, { childList: true, subtree: true });
    return new Promise<number>((resolve) => setTimeout(() => resolve(count), 2_000));
  });
  await button(page, 'Next theme').click();
  await waitForCircle(page, FRAME);
  await row(page, 'corners').locator('input[value=round]')
    .evaluate((node: HTMLElement) => node.click());
  await expectCode(page, /\.corners-round$/);
  expect(await types).toBe(0);
});

test('undo, redo and shuffle in a row end at the look of the code', async ({ page }) => {
  await openBuilder(page);
  if (isPhone(page)) await openGroup(page, 'color');
  for (let round = 0; round < 4; round++) await button(page, 'Shuffle').click();
  for (let round = 0; round < 4; round++) await button(page, 'Undo').click();
  await expectCode(page, 'ns2_studio-utility');
  await expect(root(page)).toHaveAttribute('data-preset', 'studio-utility');
  for (let round = 0; round < 4; round++) await button(page, 'Redo').click();
  for (let round = 0; round < 4; round++) await button(page, 'Undo').click();
  await expect(root(page)).toHaveAttribute('data-preset', 'studio-utility');
  await expect.poll(() => typed(page)).toBe(0);
});

test('the window of the sidebar stands beside it again when the phone view has grown back', async ({ page }) => {
  test.skip(isPhone(page), 'A phone has no sidebar beside the app.');
  await page.setViewportSize({ width: 1440, height: 700 });
  await openBuilder(page);
  await app(page).locator('.ns-dashboard__sidebar-header').click();
  await expect(choices(page)).toHaveAttribute('data-setting', 'sidebar');
  await expect(choices(page)).toHaveAttribute('data-side', 'right');
  await button(page, 'App on a phone').click();
  await expect(choices(page)).toHaveAttribute('data-side', 'dock');
  await expectInSight(page, 'on a phone');
  await button(page, 'App on a phone').click();
  await expect(choices(page)).toHaveAttribute('data-side', 'right');
  await expect(app(page).locator('.tb-arm path')).toHaveAttribute('d', /^M/);
});
