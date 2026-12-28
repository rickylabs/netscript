/** What the theme builder loads before a visitor asks for it, and how the front and the app change together. */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, type Page } from '@playwright/test';
import {
  button,
  expectCode,
  isPhone,
  lock,
  openBuilder,
  openWall,
  root,
  savesData,
  test,
  wall,
} from './builder-controls.ts';
import { withMotion } from './with-motion.ts';

/** The docs site with the cache of a real server. It can hold its answers back, and go on. */
class Site {
  /** Every address that the browser has asked for. */
  readonly asked: string[] = [];
  #waiting = 0;
  readonly #held: { files: RegExp; open: Promise<void>; goOn: () => void }[] = [];
  readonly #server;

  constructor(origin: string) {
    this.#server = createServer(async (request, response) => {
      this.asked.push(request.url!);
      this.#waiting++;
      try {
        for (const { files, open } of this.#held) if (files.test(request.url!)) await open;
        const answer = await fetch(new URL(request.url!, origin));
        response.writeHead(answer.status, {
          'content-type': answer.headers.get('content-type') ?? 'application/octet-stream',
          'cache-control': 'max-age=600',
        });
        response.end(new Uint8Array(await answer.arrayBuffer()));
      } finally {
        this.#waiting--;
      }
    });
  }

  async start(): Promise<string> {
    await new Promise<void>((resolve) => this.#server.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(this.#server.address() as AddressInfo).port}`;
  }

  /** Wait until the page has asked for everything that it wants by itself, and has it. */
  async quiet(page: Page): Promise<void> {
    await expect(root(page)).toHaveAttribute('data-edit');
    await page.waitForLoadState('load');
    // The page loads ahead when it is idle, and plans a Shuffle a moment later. This waits behind it.
    await page.evaluate(async () => {
      const idle = () => new Promise((resolve) => requestIdleCallback(resolve));
      await idle();
      await new Promise((resolve) => setTimeout(resolve, 400));
      await idle();
    });
    await expect.poll(async () => {
      const { length } = this.asked;
      await page.waitForTimeout(800);
      return this.#waiting + this.asked.length - length;
    }).toBe(0);
  }

  /** Hold back these files, or all of them. The result lets them go on. */
  hold(files = /^/): () => void {
    let goOn = () => {};
    const open = new Promise<void>((resolve) => goOn = resolve);
    this.#held.push({ files, open, goOn });
    return goOn;
  }

  /** Nothing is held back any more. */
  goOn(): void {
    for (const { goOn } of this.#held.splice(0)) goOn();
  }

  close(): void {
    this.goOn();
    this.#server.closeAllConnections();
    this.#server.close();
  }
}

let site: Site;
test.use({
  baseURL: async ({ baseURL }, use) => {
    const { origin, pathname } = new URL(baseURL!);
    site = new Site(origin);
    await use(await site.start() + pathname);
    site.close();
  },
});

/** What brings another theme. A phone has no arrows. */
const changes = (page: Page) => isPhone(page) ? ['Shuffle'] : ['Shuffle', 'Next theme'];
const title = (page: Page) => page.locator('.name');
/** Open the page without its app. */
async function openEarly(page: Page, query = ''): Promise<void> {
  await page.goto('create/' + query, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('html')).toHaveAttribute('data-builder-ready', 'true');
}
const themeOfApp = (page: Page) => root(page).getAttribute('data-preset');

/** Press light or dark of the page. The result is the new one. */
async function changeScheme(page: Page): Promise<string> {
  const html = page.locator('html');
  const next = await html.getAttribute('data-scheme') === 'dark' ? 'light' : 'dark';
  await page.locator('[data-scheme-button]').click();
  await expect(html).toHaveAttribute('data-scheme', next);
  return next;
}

test('the first change needs nothing more from the server', async ({ page }) => {
  for (const change of changes(page)) {
    await openBuilder(page);
    await site.quiet(page);
    const before = (await title(page).textContent())!;
    expect(await themeOfApp(page)).toBe('studio-utility');
    site.hold();
    await button(page, change).click();
    await expect(root(page)).not.toHaveAttribute('data-preset', 'studio-utility');
    await expect(title(page)).not.toHaveText(before);
    await expect(title(page)).toHaveAttribute('aria-busy', 'false');
    await expect(page.locator('.notice')).toBeEmpty();
    site.goOn();
  }
});

/**
 * Follow the front and the app from frame to frame. The circle of a new theme covers the app, so
 * with motion a person sees the theme from its start.
 */
const watch = (page: Page, withCircle = false) =>
  page.evaluate((withCircle) => {
    const app = document.querySelector<HTMLIFrameElement>('iframe[data-editor]')!.contentDocument!;
    const name = document.querySelector<HTMLElement>('.name')!;
    const [title, theme] = [name.textContent, app.documentElement.dataset.preset];
    let isOpen = !withCircle;
    const html = app.documentElement;
    const animate = html.animate.bind(html);
    html.animate = (frames, options) => {
      const { pseudoElement } = options as KeyframeAnimationOptions;
      if (pseudoElement === '::view-transition-new(root)') isOpen = true;
      return animate(frames, options);
    };
    const seen: string[] = [];
    Object.assign(globalThis, { seen });
    const look = () => {
      const state = [
        name.textContent === title ? 'old name' : 'new name',
        isOpen && app.documentElement.dataset.preset !== theme ? 'new app' : 'old app',
        name.ariaBusy === 'true' ? 'busy' : 'ready',
      ].join(', ');
      if (seen.at(-1) !== state) seen.push(state);
      requestAnimationFrame(look);
    };
    look();
  }, withCircle);
/** The app has the new theme, and at no time the front had it alone without a sign. */
async function expectTogether(page: Page): Promise<void> {
  const seen = () => page.evaluate(() => (globalThis as unknown as { seen: string[] }).seen);
  await expect.poll(async () => (await seen()).at(-1)).toBe('new name, new app, ready');
  expect(await seen()).not.toContain('new name, old app, ready');
}

for (const withCircle of [false, true]) {
  test(`the name and the app change together${withCircle ? ', with motion' : ''}`, async ({ page }) => {
    if (withCircle) await withMotion(page);
    for (const change of changes(page)) {
      await openBuilder(page);
      await site.quiet(page);
      await watch(page, withCircle);
      await button(page, change).click();
      await expectTogether(page);
    }
  });
}

test('a name whose app is not there yet says so', async ({ page }) => {
  // Nothing loads ahead for this visitor.
  await savesData(page);
  await openBuilder(page);
  await site.quiet(page);
  await page.clock.install();
  await watch(page);
  site.hold(/\/presets\//);
  await button(page, changes(page).at(-1)!).click();
  await expect(title(page)).toHaveAttribute('aria-busy', 'true');
  expect(await themeOfApp(page)).toBe('studio-utility');
  // The sign stays as long as this is true, and after a while a message says how to go on.
  const notice = page.locator('.notice');
  await page.clock.runFor(10_000);
  await expect(title(page)).toHaveAttribute('aria-busy', 'true');
  await expect(notice).toBeEmpty();
  await page.clock.runFor(11_000);
  const stillLoading = /^The app is still loading this theme\. Reload the page/;
  await expect(notice).toHaveText(stillLoading);
  expect(await themeOfApp(page)).toBe('studio-utility');
  // A change of one value does not make the app faster.
  await page.keyboard.press('d');
  await page.clock.runFor(1_000);
  await expect(notice).toHaveText(stillLoading);
  await expect(title(page)).toHaveAttribute('aria-busy', 'true');
  site.goOn();
  await expectTogether(page);
  await expect(notice).toBeEmpty();
});

test('a file that hangs does not stop the next change', async ({ page }) => {
  test.skip(isPhone(page), 'A phone has no arrows beside the name.');
  // With files ahead, chance decides which theme is there already.
  await savesData(page);
  await openBuilder(page, '?preset=ns2_studio-cloud');
  await site.quiet(page);
  const before = (await title(page).textContent())!;
  site.hold(/\/presets\//);
  await button(page, 'Next theme').click();
  await expect(title(page)).toHaveAttribute('aria-busy', 'true');
  await expect(title(page)).not.toHaveText(before);
  await button(page, 'Undo').click();
  await expect(title(page)).toHaveText(before);
  await expect(title(page)).toHaveAttribute('aria-busy', 'false');
  expect(await themeOfApp(page)).toBe('studio-cloud');
});

test('an app that opens late does not start with a theme that hangs', async ({ page }) => {
  await savesData(page);
  const openApp = site.hold(/\/js\/preview\.js$/);
  await openEarly(page);
  const before = (await title(page).textContent())!;
  site.hold(/\/presets\/(?!studio-utility)[^/]+\.css$/);
  await button(page, changes(page).at(-1)!).click();
  await expect(title(page)).toHaveAttribute('aria-busy', 'true');
  openApp();
  await expect(root(page)).toHaveAttribute('data-preview-ready', 'overview');
  await button(page, 'Undo').click();
  await expect(title(page)).toHaveText(before);
  await expect(title(page)).toHaveAttribute('aria-busy', 'false');
  expect(await themeOfApp(page)).toBe('studio-utility');
});

for (const withCircle of [false, true]) {
  test(`light or dark of the page does not wait for a theme that hangs${withCircle ? ', with motion' : ''}`, async ({ page }) => {
    if (withCircle) await withMotion(page);
    await savesData(page);
    await openBuilder(page);
    await site.quiet(page);
    site.hold(/\/presets\//);
    await button(page, changes(page).at(-1)!).click();
    await expect(title(page)).toHaveAttribute('aria-busy', 'true');
    const next = await changeScheme(page);
    // The app changes in the look that it has, and the name still says that it is behind.
    await expect(root(page)).toHaveAttribute('data-scheme', next, { timeout: 2_000 });
    expect(await themeOfApp(page)).toBe('studio-utility');
    await expect(title(page)).toHaveAttribute('aria-busy', 'true');
    site.goOn();
    await expect(root(page)).not.toHaveAttribute('data-preset', 'studio-utility');
    await expect(root(page)).toHaveAttribute('data-scheme', next);
    await expect(title(page)).toHaveAttribute('aria-busy', 'false');
  });
}

test('light or dark of the page does not show the app of a link before its theme', async ({ page }) => {
  site.hold(/\/presets\/bloom\.css$/);
  await openEarly(page, '?preset=ns2_bloom');
  await expect(root(page)).toHaveAttribute('data-preview-ready', 'overview');
  const next = await changeScheme(page);
  await expect(root(page)).toHaveAttribute('data-scheme', next);
  await expect(root(page)).toHaveAttribute('data-preview-wait', 'builder');
  site.goOn();
  await expect(root(page)).toHaveAttribute('data-preset', 'bloom');
  await expect(root(page)).toHaveAttribute('data-scheme', next);
  await expect(root(page)).not.toHaveAttribute('data-preview-wait');
});

test('light or dark of the page counts for an app that still opens', async ({ page }) => {
  // The app has taken light or dark from the page, and has not drawn yet.
  site.hold(/\/presets\.json$/);
  await openEarly(page);
  await expect.poll(() => site.asked.some((path) => path.endsWith('/presets.json'))).toBe(true);
  const next = await changeScheme(page);
  site.goOn();
  await expect(root(page)).toHaveAttribute('data-preview-ready', 'overview');
  await expect(root(page)).toHaveAttribute('data-scheme', next);
});

test('the system changes to light or dark while the theme of a link loads', async ({ page }) => {
  const goOn = site.hold(/\/js\/create\.js$/);
  site.hold(/\/presets\/bloom\.css$/);
  await page.goto('create/?preset=ns2_bloom', { waitUntil: 'commit' });
  await expect(root(page)).toHaveAttribute('data-preview-ready', 'overview');
  goOn();
  await expect.poll(() => site.asked.some((path) => path.endsWith('/bloom.css'))).toBe(true);
  // Now the look waits for its stylesheet, and the page waits for the look.
  await page.waitForTimeout(400);
  const html = page.locator('html');
  await expect(html).not.toHaveAttribute('data-builder-ready');
  const next = await html.getAttribute('data-scheme') === 'dark' ? 'light' : 'dark';
  await page.emulateMedia({ colorScheme: next });
  await expect(html).toHaveAttribute('data-scheme', next);
  site.goOn();
  await expect(root(page)).toHaveAttribute('data-preset', 'bloom');
  await expect(root(page)).toHaveAttribute('data-scheme', next);
});

for (const first of ['page', 'app'] as const) {
  test(`a link whose theme hangs opens the page and says so, with the ${first} there first`, async ({ page }) => {
    const goOn = site.hold(first === 'app' ? /\/js\/create\.js$/ : /\/js\/preview\.js$/);
    site.hold(/\/presets\/bloom\.css$/);
    await page.goto('create/?preset=ns2_bloom', { waitUntil: 'commit' });
    const isOpen = [page.locator('html'), 'data-builder-ready', 'true'] as const;
    const hasApp = [root(page), 'data-preview-ready', 'overview'] as const;
    const [one, two] = first === 'app' ? [hasApp, isOpen] : [isOpen, hasApp];
    await expect(one[0]).toHaveAttribute(one[1], one[2]);
    goOn();
    await expect(two[0]).toHaveAttribute(two[1], two[2]);
    await expect(title(page)).toHaveText('Bloom');
    await expect(title(page)).toHaveAttribute('aria-busy', 'true');
    // Another theme does not wait for this one. A Shuffle can choose Utility, which the app has now.
    await button(page, changes(page).at(-1)!).click();
    await expect(title(page)).not.toHaveText('Bloom');
    await expect(title(page)).toHaveAttribute('aria-busy', 'false');
    expect(await themeOfApp(page)).not.toBe('bloom');
    await button(page, 'Undo').click();
    await expect(title(page)).toHaveText('Bloom');
    await expect(title(page)).toHaveAttribute('aria-busy', 'true');
    site.goOn();
    await expect(root(page)).toHaveAttribute('data-preset', 'bloom');
    await expect(title(page)).toHaveAttribute('aria-busy', 'false');
  });
}

test('a part of the app that is missing does not take the sign away', async ({ page, errors }) => {
  await savesData(page);
  // The editor in the app does not come. With each look, the app asks for it again.
  let refused = 0;
  await page.route(/\/js\/mode-[^/]+\.js$/, (route) => {
    refused++;
    return route.fulfill({ status: 503 });
  });
  await openEarly(page);
  const notice = page.locator('.notice');
  await expect(notice).toHaveText(/^A part of the app did not load/);
  const atStart = refused;
  // The app has the files of the theme, and not yet the scripts for its parts.
  site.hold(/\/js\/(live|overview)-/);
  await button(page, changes(page).at(-1)!).click();
  await expect.poll(() => refused).toBe(atStart + 2);
  await expect(notice).toHaveText(/^A part of the app did not load/);
  await page.waitForTimeout(300);
  await expect(title(page)).toHaveAttribute('aria-busy', 'true');
  expect(await themeOfApp(page)).toBe('studio-utility');
  site.goOn();
  await expect(title(page)).toHaveAttribute('aria-busy', 'false');
  expect(await themeOfApp(page)).not.toBe('studio-utility');
  // The app reports the file that did not come, and nothing else.
  expect(errors.splice(0).filter((text) => !/\/js\/mode-/.test(text))).toEqual([]);
});

test('an app that does not open is behind until it does', async ({ page }) => {
  await savesData(page);
  site.hold(/\/js\/preview\.js$/);
  await openEarly(page);
  await page.clock.install();
  await button(page, changes(page).at(-1)!).click();
  await expect(title(page)).toHaveAttribute('aria-busy', 'true');
  await page.clock.runFor(10_000);
  await expect(title(page)).toHaveAttribute('aria-busy', 'true');
  site.goOn();
  await expect(root(page)).toHaveAttribute('data-preview-ready', 'overview');
  await expect(title(page)).toHaveAttribute('aria-busy', 'false');
  expect(await themeOfApp(page)).not.toBe('studio-utility');
});

test('a wall that closes before the app has the theme leaves a sign', async ({ page }) => {
  await savesData(page);
  await openBuilder(page);
  await openWall(page);
  await site.quiet(page);
  await watch(page);
  site.hold();
  await wall(page).getByRole('button', { name: 'Cloud', exact: true }).click();
  // The wall does not wait any longer.
  await expect(wall(page)).toBeHidden();
  await expect(title(page)).toHaveAttribute('aria-busy', 'true');
  expect(await themeOfApp(page)).toBe('studio-utility');
  site.goOn();
  await expectTogether(page);
});

test('a contact before the app is there still loads its scripts ahead', async ({ page }) => {
  site.hold(/\/screens\//);
  await openEarly(page);
  await title(page).hover();
  const isAsked = (file: RegExp) => () => site.asked.some((path) => file.test(path));
  await expect.poll(isAsked(/\/js\/builder-shuffle-/)).toBe(true);
  site.goOn();
  await site.quiet(page);
  for (const file of [/\/js\/live-/, /\/js\/overview-/, /\/js\/preview-overrides-/]) {
    expect(isAsked(file)(), String(file)).toBe(true);
  }
});

test('a contact while a link opens loads nothing for another theme', async ({ page }) => {
  site.hold(/\/js\/preset-/);
  await page.goto('create/?preset=ns2_bloom', { waitUntil: 'domcontentloaded' });
  await title(page).dispatchEvent('pointerenter');
  await page.locator('.front').dispatchEvent('pointerenter');
  await expect.poll(() => site.asked.some((path) => /\/js\/builder-shuffle-/.test(path))).toBe(
    true,
  );
  await page.waitForTimeout(900);
  const themes = () => site.asked.filter((path) => /\/presets\//.test(path));
  expect(themes().filter((path) => !path.includes('studio-utility'))).toEqual([]);
  site.goOn();
  await site.quiet(page);
  expect(themes().some((path) => path.includes('bloom.css'))).toBe(true);
});

test('a Shuffle that was planned without colors is not used with them', async ({ page }) => {
  // The dark shade of an own color is known only with the theme function.
  const refused = /\/js\/brand-[^/]+\.js$/;
  await page.route(refused, (route) => route.fulfill({ status: 503 }));
  await openBuilder(page, '?preset=ns2_studio-cloud.primary-b91c1c');
  const notice = page.locator('.notice');
  await expect(notice).toHaveText(/^The colors did not load/);
  await lock(page, 'primary-dark');
  await page.keyboard.press('Escape');
  await page.keyboard.press('d');
  // The next Shuffle is planned now.
  await page.waitForTimeout(2_000);
  const color = () =>
    root(page).evaluate((html) => getComputedStyle(html).getPropertyValue('--ns-primary'));
  const ofTheme = await color();
  await page.unroute(refused);
  await notice.getByRole('button', { name: 'Try again' }).click();
  await expect.poll(color).not.toBe(ofTheme);
  await button(page, 'Shuffle').click();
  await expectCode(page, /^ns2_(?!studio-cloud).*\.primary-dark-/);
});
