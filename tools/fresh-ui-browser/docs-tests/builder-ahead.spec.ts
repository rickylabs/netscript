/** What the theme builder loads before a visitor asks for it, and how the front and the app change together. */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, type Page } from '@playwright/test';
import {
  button,
  isPhone,
  openBuilder,
  openWall,
  root,
  savesData,
  test,
  wall,
} from './builder-controls.ts';
import { withMotion } from './with-motion.ts';

/** The docs site with the cache of a real server. It can stop to answer, and go on. */
class Site {
  /** Every address that the browser has asked for. */
  readonly asked: string[] = [];
  #waiting = 0;
  #goOn: () => void = () => {};
  #open: Promise<void> = Promise.resolve();
  readonly #server;

  constructor(origin: string) {
    this.#server = createServer(async (request, response) => {
      this.asked.push(request.url!);
      this.#waiting++;
      await this.#open;
      const answer = await fetch(new URL(request.url!, origin));
      response.writeHead(answer.status, {
        'content-type': answer.headers.get('content-type') ?? 'application/octet-stream',
        'cache-control': 'max-age=600',
      });
      response.end(new Uint8Array(await answer.arrayBuffer()));
      this.#waiting--;
    });
  }

  async start(): Promise<string> {
    await new Promise<void>((resolve) => this.#server.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(this.#server.address() as AddressInfo).port}`;
  }

  /** Wait until the browser has what it wanted. */
  async quiet(page: Page): Promise<void> {
    await expect.poll(async () => {
      const { length } = this.asked;
      await page.waitForTimeout(800);
      return this.#waiting + this.asked.length - length;
    }).toBe(0);
  }

  stop(): void {
    this.#open = new Promise((resolve) => this.#goOn = resolve);
  }

  goOn(): void {
    this.#goOn();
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
const themeOfApp = (page: Page) => root(page).getAttribute('data-preset');

test('the first change needs nothing more from the server', async ({ page }) => {
  for (const change of changes(page)) {
    await openBuilder(page);
    await site.quiet(page);
    const before = (await title(page).textContent())!;
    expect(await themeOfApp(page)).toBe('studio-utility');
    site.stop();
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
    const seen: string[] = [];
    Object.assign(globalThis, { seen });
    const look = () => {
      isOpen ||= app.getAnimations().some(({ effect }) =>
        (effect as KeyframeEffect).pseudoElement === '::view-transition-new(root)'
      );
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
  await watch(page);
  // The scripts of Shuffle come with the press, so its name is there a little later.
  site.stop();
  await button(page, changes(page).at(-1)!).click();
  if (isPhone(page)) site.goOn();
  else {
    await expect(title(page)).toHaveAttribute('aria-busy', 'true');
    await expect(title(page)).toHaveText(/Cloud/);
    expect(await themeOfApp(page)).toBe('studio-utility');
    site.goOn();
  }
  await expectTogether(page);
});

test('a wall that closes before the app has the theme leaves a sign', async ({ page }) => {
  await savesData(page);
  await openBuilder(page);
  await openWall(page);
  await site.quiet(page);
  await watch(page);
  site.stop();
  await wall(page).getByRole('button', { name: 'Cloud', exact: true }).click();
  // The wall does not wait any longer.
  await expect(wall(page)).toBeHidden();
  await expect(title(page)).toHaveAttribute('aria-busy', 'true');
  expect(await themeOfApp(page)).toBe('studio-utility');
  site.goOn();
  await expectTogether(page);
});
