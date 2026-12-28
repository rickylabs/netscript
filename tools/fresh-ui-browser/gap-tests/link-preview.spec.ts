import { createServer } from 'node:http';
import { AxeBuilder } from '@axe-core/playwright';
import { expect, type Locator, type Page, test, type TestInfo } from '@playwright/test';

const shown = (page: Page) => page.locator('.ns-link-preview:popover-open');
const title = (page: Page) => shown(page).locator('.ns-link-preview__title');
const text = (page: Page) => shown(page).locator('.ns-link-preview__text');
const preview = (page: Page) => page.locator('.ns-link-preview');
const isClosed = (page: Page) => expect(preview(page)).toHaveAttribute('hidden');

let key = '';
/** Each test has its own key, so its pages count their own readers. */
async function open(page: Page, info: TestInfo, query = ''): Promise<void> {
  key = crypto.randomUUID();
  const scheme = info.project.name.startsWith('dark') ? 'dark' : 'light';
  await page.goto(`/?fixture=link-preview&scheme=${scheme}&key=${key}${query}`);
  await expect(page.getByRole('heading', { name: 'Handbook' })).toBeVisible();
}

/** Who asked the server for the linked pages. The answers of the cache are not here. */
async function reads(page: Page): Promise<{ page: string; by: string }[]> {
  return await (await page.request.get(`/linked/reads?key=${key}`)).json();
}

/**
 * With one step the pointer jumps over the links on its way. An open card covers the lines below
 * its link, so it has to go before the pointer can reach a link there.
 */
async function pointAt(link: Locator, steps = 3): Promise<void> {
  await link.scrollIntoViewIfNeeded();
  const [x, y, isCovered] = await link.evaluate((element) => {
    const { left, top, width, height } = element.getClientRects()[0];
    const [x, y] = [left + width / 2, top + height / 2];
    return [x, y, document.elementFromPoint(x, y)?.closest('.ns-link-preview') != null] as const;
  });
  if (isCovered) {
    await pointAway(link.page());
    await isClosed(link.page());
  }
  await link.page().mouse.move(x, y, { steps });
}

/** One more link comes into the text, and its island renders again. */
async function addLink(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Add a link' }).evaluate((it: HTMLElement) => it.click());
  await expect(page.locator('#arrives')).toBeAttached();
}

const pointAway = (page: Page) => page.mouse.move(2, 2);
/** The time after which a preview would be there. */
const settle = (page: Page) => page.waitForTimeout(400);

test(
  'link-preview/shows-the-section-behind-the-link',
  async ({ page }, info) => {
    await open(page, info);
    await expect(preview(page)).toHaveCount(0);
    // The code is here before the pointer is on the link. A page comes with the link.
    await page.locator('#first').hover({ position: { x: 4, y: 8 } });
    await expect(preview(page)).toHaveCount(1);
    expect(await reads(page)).toEqual([]);
    const link = page.locator('#states');
    await pointAt(link);
    await expect(title(page)).toHaveText('States of an order');
    await expect(shown(page).locator('.ns-link-preview__place')).toHaveText('Orders');
    // The styles of all floating cards ask for these.
    const card = preview(page);
    await expect(card).toHaveAttribute('data-scope', 'link-preview');
    await expect(card).toHaveAttribute('data-part', 'content');
    await expect(card).toHaveAttribute('data-state', 'open');
    await expect(text(page)).toHaveText(
      'An order is open until its payment arrives. Then it is paid.',
    );
    await expect(text(page).locator('code')).toHaveText('open');
    await expect(link).toHaveAccessibleDescription(
      /An order is open until its payment arrives/,
    );
    const { violations } = await new AxeBuilder({ page }).include('.ns-link-preview').analyze();
    expect(violations).toEqual([]);

    // The pointer can go into the preview, and it stays.
    const { x, y, width, height } = (await page.locator('.ns-link-preview__box').boundingBox())!;
    await page.mouse.move(x + width / 2, y + height / 2, { steps: 12 });
    await settle(page);
    await expect(title(page)).toHaveText('States of an order');
    await page.mouse.move(x + width / 2, y + height + 60, { steps: 4 });
    await isClosed(page);
    await expect(link).not.toHaveAttribute('aria-describedby');
    await expect(card).toHaveAttribute('data-state', 'closed');

    // A pointer that leaves the word beside it has time for its way, and a slow one gets more.
    await pointAt(link);
    await expect(title(page)).toHaveText('States of an order');
    const word = (await link.boundingBox())!;
    const [side, from] = [word.x - 6, word.y + word.height / 2];
    await page.mouse.move(side, from);
    await page.waitForTimeout(350);
    for (let step = 1; step <= 8; step++) {
      await page.mouse.move(side, from + (y - 1 - from) * step / 8);
      await page.waitForTimeout(220);
    }
    await page.mouse.move(word.x + 12, y + 12);
    await settle(page);
    await expect(title(page)).toHaveText('States of an order');
    // Then it leaves the window.
    await page.evaluate(() =>
      document.documentElement.dispatchEvent(new PointerEvent('pointerleave'))
    );
    await isClosed(page);
  },
);

test('link-preview/opens-for-the-keyboard', async ({ page }, info) => {
  await open(page, info);
  const link = page.locator('#refund');
  await page.locator('#states').focus();
  await page.keyboard.press('Tab');
  await expect(link).toBeFocused();
  await expect(title(page)).toHaveText('Limits');
  // The description of the author comes back with the end of the preview.
  await expect(link).toHaveAccessibleDescription(/500 francs alone/);
  await page.keyboard.press('Escape');
  await isClosed(page);
  await expect(link).toBeFocused();
  await expect(link).toHaveAccessibleDescription('This takes a day.');
  expect(await page.evaluate(() => document.activeElement?.id)).toBe('refund');
  // The pointer goes somewhere else, and the preview is still the one of the focus.
  await page.keyboard.press('Shift+Tab');
  await expect(title(page)).toHaveText('States of an order');
  await page.mouse.move(40, 40);
  await pointAway(page);
  await settle(page);
  await expect(title(page)).toHaveText('States of an order');
  // With the next focus or a click somewhere else it is over.
  await page.getByRole('button', { name: 'Save' }).focus();
  await isClosed(page);
  await page.locator('#states').focus();
  await expect(title(page)).toHaveText('States of an order');
  await page.getByRole('heading', { name: 'Handbook' }).evaluate((it: HTMLElement) => it.click());
  await isClosed(page);
});

test(
  'link-preview/a-click-takes-the-page-of-the-preview',
  async ({ page }, info) => {
    await open(page, info);
    await pointAt(page.locator('#states'));
    await expect(title(page)).toHaveText('States of an order');
    expect(await reads(page)).toEqual([{ page: 'orders', by: 'browser' }]);
    await page.mouse.down();
    await page.mouse.up();
    await expect(page).toHaveURL(/\/linked\/orders.*#states$/);
    await expect(page.getByRole('heading', { name: 'States of an order' }))
      .toBeVisible();
    expect(await reads(page)).toHaveLength(1);
    // The browser wants the exact address, so it gets the second link to a page ready as well.
    await open(page, info);
    await pointAt(page.locator('#order'));
    await expect(title(page)).toHaveText('Orders');
    await pointAt(page.locator('#states'));
    await expect(title(page)).toHaveText('States of an order');
    await settle(page);
    const asked = await reads(page);
    expect(asked.filter(({ by }) => by === 'script')).toEqual([]);
    await page.mouse.down();
    await page.mouse.up();
    await expect(page).toHaveURL(/\/linked\/orders.*#states$/);
    await expect(page.getByRole('heading', { name: 'States of an order' })).toBeVisible();
    expect(await reads(page)).toEqual(asked);
  },
);

test('link-preview/never-loads-what-is-not-a-page', async ({ page }, info) => {
  const asked: string[] = [];
  page.on('request', (request) => asked.push(request.url()));
  await open(page, info);
  // The preview is awake, so nothing waits for a first contact any more.
  await pointAt(page.locator('#refund'));
  await expect(title(page)).toHaveText('Limits');
  await pointAway(page);
  await isClosed(page);
  asked.length = 0;
  const links = page.locator('#never a, a.never');
  await expect(links).toHaveCount(19);
  for (const link of await links.all()) {
    await pointAt(link, 1);
    await page.waitForTimeout(150);
    await isClosed(page);
  }
  expect(asked).toEqual([]);
  // A document can open all of its links in a new tab.
  await page.evaluate(() => {
    const base = document.createElement('base');
    base.target = '_blank';
    document.head.append(base);
  });
  await pointAt(page.locator('#order'), 1);
  await settle(page);
  expect(asked).toEqual([]);
  expect(await reads(page)).toHaveLength(1);
});

test('link-preview/a-saved-order-is-not-shown-old', async ({ page }, info) => {
  await open(page, info);
  await pointAt(page.locator('#order'));
  await expect(text(page)).toHaveText(
    'An order keeps its number. Saved 0 times.',
  );
  await page.evaluate(() =>
    [...document.querySelectorAll('button')].find((it) => it.textContent === 'Save')!.click()
  );
  await expect.poll(async () => {
    await pointAway(page);
    await pointAt(page.locator('#order'));
    return await text(page).textContent({ timeout: 300 }).catch(() => '');
  }).toBe('An order keeps its number. Saved 1 times.');
  await page.evaluate(() =>
    [...document.querySelectorAll('button')].find((it) => it.textContent === 'Save')!.click()
  );
  // The click right after it opens the page as it is now.
  await page.waitForTimeout(150);
  await page.mouse.down();
  await page.mouse.up();
  await expect(page.locator('main')).toContainText('Saved 2 times.');
});

test(
  'link-preview/a-page-without-an-age-is-old-after-ten-seconds',
  async ({ page }, info) => {
    await page.clock.install();
    await open(page, info);
    const look = async () => {
      await pointAt(page.locator('#order'));
      await page.clock.runFor(1000);
      await expect(title(page)).toHaveText('Orders');
      await pointAway(page);
      await page.clock.runFor(1000);
      await isClosed(page);
    };
    await look();
    await page.clock.runFor(5000);
    await look();
    expect(await reads(page)).toHaveLength(1);
    await page.clock.runFor(10_000);
    await look();
    expect(await reads(page)).toHaveLength(2);
    // It stays fresh while its preview is open, and for ten seconds after.
    await pointAt(page.locator('#order'));
    await page.clock.runFor(60_000);
    await pointAway(page);
    await page.clock.runFor(8000);
    await look();
    expect(await reads(page)).toHaveLength(2);
    // After five minutes even an open preview has an old page.
    await pointAt(page.locator('#order'));
    await page.clock.runFor(300_000);
    await pointAway(page);
    await page.clock.runFor(1000);
    await look();
    expect((await reads(page)).length).toBeGreaterThan(2);
  },
);

test('link-preview/cache-control-decides-how-long', async ({ page }, info) => {
  await page.clock.install();
  const look = async () => {
    await pointAt(page.locator('#order'));
    await page.clock.runFor(1000);
    await expect(title(page)).toHaveText('Orders');
    await pointAway(page);
    await page.clock.runFor(1000);
    await isClosed(page);
  };
  await open(page, info, `&cache=${encodeURIComponent('max-age=60')}`);
  await look();
  await page.clock.runFor(40_000);
  // The server says how long it is fresh, so a request of an island changes nothing.
  await save(page, 'save');
  await page.waitForTimeout(150);
  const marks = await page.locator('script[type=speculationrules]').count();
  await look();
  expect(marks).toBe(1);
  await expect(page.locator('script[type=speculationrules]')).toHaveCount(marks);
  await page.clock.runFor(20_000);
  await expect(page.locator('script[type=speculationrules]')).toHaveCount(0);

  // A proxy had the page for a while already.
  await open(page, info, `&age=50&cache=${encodeURIComponent('max-age=60')}`);
  await look();
  await page.clock.runFor(8000);
  await expect(page.locator('script[type=speculationrules]')).toHaveCount(0);

  // Nothing is fresh for longer than five minutes.
  await open(page, info, `&cache=${encodeURIComponent('max-age=3600')}`);
  await look();
  await page.clock.runFor(290_000);
  await expect(page.locator('script[type=speculationrules]')).toHaveCount(1);
  await page.clock.runFor(10_000);
  await expect(page.locator('script[type=speculationrules]')).toHaveCount(0);
});

for (const [cache, asked] of [['no-cache', 1], ['max-age=0', 1], ['no-store', 2]] as const) {
  // A browser keeps no copy with `no-store`. The preview needs its own, and the click has the first.
  test(`link-preview/every-reader-gets-a-new-page-with-${cache}`, async ({ page }, info) => {
    await open(page, info, `&cache=${encodeURIComponent(cache)}`);
    for (const visit of [1, 2]) {
      await pointAt(page.locator('#order'));
      await expect(title(page)).toHaveText('Orders');
      await pointAway(page);
      await isClosed(page);
      expect(await reads(page)).toHaveLength(visit * asked);
    }
    await pointAt(page.locator('#order'));
    await expect(title(page)).toHaveText('Orders');
    await page.mouse.down();
    await page.mouse.up();
    await expect(page).toHaveURL(/\/linked\/orders/);
    await expect(page.locator('main')).toContainText('An order keeps its number.');
    expect(await reads(page)).toHaveLength(3 * asked);
  });
}

test(
  'link-preview/no-preview-of-a-sign-in-or-of-an-error',
  async ({ page }, info) => {
    await open(page, info);
    for (const id of ['account', 'missing', 'nothing', 'data', 'empty']) {
      await pointAt(page.locator(`#${id}`));
      await settle(page);
      await isClosed(page);
      await pointAway(page);
    }
    const asked = (await reads(page)).filter((read) => read.page === 'gone').length;
    expect(asked).toBeGreaterThan(0);
    // The next contact asks again.
    await pointAt(page.locator('#missing'));
    await expect.poll(async () => (await reads(page)).filter((read) => read.page === 'gone').length)
      .toBeGreaterThan(asked);
  },
);

test(
  'link-preview/reads-lists-code-and-long-sentences',
  async ({ page }, info) => {
    await open(page, info);
    await pointAt(page.locator('#checks'));
    await expect(text(page)).toHaveText(
      'The payment has arrived. The sku is right, Signed',
    );
    await expect(text(page).locator('code')).toHaveText('sku');
    await pointAt(page.locator('#create'));
    const code = shown(page).locator('.ns-link-preview__code');
    await expect(title(page)).toHaveText('Create');
    expect(await code.locator('code').innerText()).toBe(
      'const order = await orders.create({\n  lines: 2,\n});',
    );
    // A screen reader reads the title and no line of code.
    await expect(page.locator('#create')).toHaveAccessibleDescription('Orders Create');
    await pointAt(page.locator('#late'));
    await expect(text(page)).toHaveText(
      /^A parcel that has not moved .{250,400}\w…$/,
    );
    // Not every language has spaces, and an address has none either.
    await pointAt(page.locator('#japanese'));
    await expect(text(page)).toHaveText(/^注文.*います。$/);
    await pointAt(page.locator('#address'));
    await expect(text(page)).toHaveText(/^https:\/\/example.com\/.{300,}…$/);
    const { fits } = await text(page).evaluate((it) => ({
      fits: it.scrollWidth <= it.clientWidth,
    }));
    expect(fits).toBe(true);
    // A list of records is a part of the app. Its words are no sentence.
    await pointAt(page.locator('#cards'));
    await expect(title(page)).toHaveText('Cards');
    await expect(text(page)).toHaveCount(0);
    // The words of a page stay words.
    await pointAt(page.locator('#escaped'));
    await expect(text(page)).toContainText('<img src=x onerror=');
    await expect(preview(page).locator('img')).toHaveCount(0);
  },
);

test('link-preview/a-page-can-have-its-own-reader', async ({ page }, info) => {
  await open(page, info, '&own');
  await pointAt(page.locator('#refund'));
  await expect(title(page)).toHaveText('refund in refunds · Handbook');
  await expect(shown(page).locator('p')).toHaveCount(1);
  // Its island renders again, and the page is still here.
  await addLink(page);
  await pointAway(page);
  await isClosed(page);
  await pointAt(page.locator('#refund'));
  await expect(title(page)).toHaveText('refund in refunds · Handbook');
  expect(await reads(page)).toHaveLength(1);
});

for (const [gone, next] of [['first', 'refund in refunds · Handbook'], ['last', 'Limits']]) {
  test(
    `link-preview/two-elements-show-one-preview-and-the-${gone}-goes`,
    async ({ page }, info) => {
      const asked: string[] = [];
      page.on('request', (request) => asked.push(request.url()));
      await open(page, info, `&twice=${gone}`);
      await pointAt(page.locator('#refund'));
      await expect(title(page)).toHaveText('refund in refunds · Handbook');
      await settle(page);
      await expect(preview(page)).toHaveCount(1);
      asked.length = 0;
      await addLink(page);
      await expect(preview(page)).toHaveCount(1);
      await pointAway(page);
      await pointAt(page.locator('#refund'));
      await expect(title(page)).toHaveText(next);
      // The page of the one that went is still good, and nobody asks the browser for it.
      expect(asked).toEqual([]);
      expect(await reads(page)).toHaveLength(1);
    },
  );
}

test('link-preview/follows-a-page-that-changes', async ({ page }, info) => {
  await open(page, info);
  await pointAt(page.locator('#refund'));
  await expect(title(page)).toHaveText('Limits');
  await pointAway(page);
  await page.getByRole('button', { name: 'Add a link' }).focus();
  await page.keyboard.press('Enter');
  await pointAt(page.locator('#arrives'));
  await expect(title(page)).toHaveText('Refunds');
  await pointAway(page);
  await isClosed(page);
  await pointAt(page.locator('#leaves'));
  await expect(title(page)).toHaveText('Refunds');
  // At once, and not only because the pointer is somewhere else now.
  const isOpen = () =>
    page.evaluate(async () => {
      await new Promise((resolve) => setTimeout(resolve, 80));
      return !document.querySelector<HTMLElement>('.ns-link-preview')!.hidden;
    });
  expect(await isOpen()).toBe(true);
  await page.locator('main').evaluate((main) => main.style.paddingTop = '3rem');
  expect(await isOpen()).toBe(false);
  await pointAway(page);
  await pointAt(page.locator('#leaves'));
  await expect(title(page)).toHaveText('Refunds');
  await page.locator('#leaves').evaluate((link) => link.remove());
  expect(await isOpen()).toBe(false);
});

test('link-preview/shows-one-section-at-a-time', async ({ page }, info) => {
  await open(page, info, '&wait=200');
  await pointAt(page.locator('#refund'));
  await expect(title(page)).toHaveText('Limits');
  const box = preview(page);
  await box.evaluate((it) => {
    const states = new Set<string>();
    Object.assign(globalThis, { states });
    const write = () => {
      const titles = it.querySelectorAll('.ns-link-preview__title').length;
      states.add(`${titles} ${it.matches(':popover-open')}`);
    };
    new MutationObserver(write).observe(it, { childList: true, attributes: true, subtree: true });
  });
  // The card covers the lines below its link, and this one is above it.
  await pointAt(page.locator('#order'), 1);
  await expect(title(page)).toHaveText('Orders');
  // While the section is on its way there is no card, neither the old one nor an empty one.
  const states = await page.evaluate(() => [
    ...(globalThis as unknown as { states: Set<string> }).states,
  ]);
  expect(states).toContain('1 false');
  expect(states).not.toContain('0 true');
  expect(states).toContain('1 true');
  expect(states.filter((state) => state.startsWith('2'))).toEqual([]);
});

/** Another link above the last one, and where it is when the page has scrolled to the last one. */
async function addLinkAbove(page: Page): Promise<{ x: number; y: number }> {
  return await page.locator('#far').evaluate((link) => {
    const other = link.parentElement!.cloneNode(true) as HTMLElement;
    link.parentElement!.before(other);
    // The preview of the last link stands between the two and covers neither.
    other.style.marginBottom = '20rem';
    const word = other.querySelector('a')!;
    word.id = 'above';
    word.href = word.href.replace('refunds', 'orders');
    link.scrollIntoView({ block: 'center' });
    const { left, top, height } = word.getBoundingClientRect();
    return { x: left + 8, y: top + height / 2 };
  });
}

/** The keyboard was used last, so a link that gets the focus shows it. */
async function focusWithKeyboard(page: Page, link: Locator): Promise<void> {
  await page.keyboard.press('Shift');
  await link.evaluate((it: HTMLElement) => {
    it.focus({ preventScroll: true });
    it.scrollIntoView({ block: 'center' });
  });
}

test(
  'link-preview/a-still-pointer-does-not-take-over',
  async ({ page }, info) => {
    await open(page, info);
    const { x, y } = await addLinkAbove(page);
    await page.evaluate(() => scrollTo(0, 0));
    await page.mouse.move(x, y);
    // The page scrolls to the link, and now another one is under the pointer.
    await focusWithKeyboard(page, page.locator('#far'));
    await expect(title(page)).toHaveText('Refunds');
    await settle(page);
    expect(await page.locator('#above').evaluate((it) => it.matches(':hover')))
      .toBe(true);
    await expect(title(page)).toHaveText('Refunds');
    // A pointer that moves takes the preview.
    await page.mouse.move(x + 6, y + 1, { steps: 3 });
    await expect(title(page)).toHaveText('Orders');
  },
);

test(
  'link-preview/the-focus-comes-before-a-pointer-that-was-there',
  async ({ page }, info) => {
    await open(page, info, '&late');
    const { x, y } = await addLinkAbove(page);
    await page.mouse.move(x, y);
    // The previews start with the pointer on one link and the focus on another one.
    await addLink(page);
    await settle(page);
    await focusWithKeyboard(page, page.locator('#far'));
    await expect(title(page)).toHaveText('Refunds');
    await settle(page);
    await expect(title(page)).toHaveText('Refunds');
    await page.mouse.move(x + 6, y + 1, { steps: 3 });
    await expect(title(page)).toHaveText('Orders');
  },
);

test(
  'link-preview/a-link-without-a-preview-does-not-hold-the-next-one',
  async ({ page }, info) => {
    await open(page, info);
    await page.locator('#late').focus();
    for (const id of ['cards', 'escaped', 'japanese', 'address', 'empty', 'nothing']) {
      await page.keyboard.press('Tab');
      await expect(page.locator(`#${id}`)).toBeFocused();
      await settle(page);
    }
    await isClosed(page);
    // It has the focus again, and now its page is known.
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await settle(page);
    await pointAt(page.locator('#refund'));
    await expect(title(page)).toHaveText('Limits');
    await pointAway(page);
    await isClosed(page);
  },
);

test('link-preview/takes-the-answer-of-a-router', async ({ page }, info) => {
  await open(page, info);
  await page.evaluate(() => {
    const signals: AbortSignal[] = [];
    Object.assign(globalThis, { signals });
    document.addEventListener('intent.prefetch.request', (event) => {
      const { detail } = event as CustomEvent<
        { signal: AbortSignal; response?: Promise<Response> }
      >;
      signals.push(detail.signal);
      detail.response = fetch((event.target as HTMLAnchorElement).href + '&partial=true');
    });
  });
  await pointAt(page.locator('#order'));
  await expect(title(page)).toHaveText('Orders');
  await settle(page);
  expect(await reads(page)).toEqual([{ page: 'orders', by: 'script' }]);
  const isOver = () =>
    page.evaluate(() =>
      (globalThis as unknown as { signals: AbortSignal[] }).signals.map((
        signal,
      ) => signal.aborted)
    );
  expect(await isOver()).toEqual([false]);
  // The router may not give an old answer to a click.
  await page.evaluate(() => fetch('/linked/save', { method: 'POST' }).then(() => {}));
  await expect.poll(isOver).toEqual([true]);
});

/** A browser without a prefetch that a script can read. */
function cannotShare(): void {
  delete (Document.prototype as { prerendering?: boolean }).prerendering;
}

/** An island saves something. */
async function save(page: Page, to: string): Promise<void> {
  await page.evaluate(
    (address) => fetch(address, { method: 'POST' }).then(() => {}),
    `/linked/${to}?key=${key}`,
  );
}

test(
  'link-preview/asks-once-where-a-script-cannot-share',
  async ({ page }, info) => {
    await page.addInitScript(cannotShare);
    await open(page, info);
    await pointAt(page.locator('#order'));
    await expect(title(page)).toHaveText('Orders');
    await expect(page.locator('script[type=speculationrules]')).toHaveCount(0);
    expect(await reads(page)).toEqual([{ page: 'orders', by: 'script' }]);
  },
);

const SAVERS = {
  'save-data': () => Object.defineProperty(navigator, 'connection', { value: { saveData: true } }),
  'reduced-data': () => {
    const ask = globalThis.matchMedia;
    globalThis.matchMedia = (query) => ask(query.replace('(prefers-reduced-data: reduce)', 'all'));
  },
};
for (const [name, save] of Object.entries(SAVERS)) {
  test(`link-preview/loads-nothing-with-${name}`, async ({ page }, info) => {
    await page.addInitScript(save);
    await open(page, info);
    await pointAt(page.locator('#order'));
    await settle(page);
    await expect(preview(page)).toHaveCount(0);
    expect(await reads(page)).toEqual([]);
  });
}

for (const by of ['a-rule', 'a-script', 'a-router']) {
  test(
    `link-preview/shows-nothing-of-another-origin-with-${by}`,
    async ({ page }, info) => {
      if (by === 'a-script') await page.addInitScript(cannotShare);
      const asked: string[] = [];
      const other = createServer(({ headers }, response) => {
        asked.push(String(headers['sec-purpose'] ?? 'script'));
        response.setHeader('access-control-allow-origin', '*');
        response.setHeader('access-control-allow-headers', '*');
        response.setHeader('content-type', 'text/html');
        response.end('<h1>Another origin</h1><p>With the same path.</p>');
      });
      await new Promise<void>((resolve) => other.listen(0, '127.0.0.1', resolve));
      const { port } = other.address() as { port: number };
      await open(page, info);
      await page.locator('#order').evaluate((link: HTMLAnchorElement, port) => {
        const to = `http://127.0.0.1:${port}/linked/away`;
        link.href = link.href.replace('orders', 'away') + `&to=${encodeURIComponent(to)}`;
      }, port);
      if (by === 'a-router') {
        await page.evaluate(() =>
          document.addEventListener('intent.prefetch.request', (event) => {
            const { detail, target } = event as CustomEvent<{ response: Promise<Response> }>;
            detail.response = fetch((target as HTMLAnchorElement).href);
          })
        );
      }
      await pointAt(page.locator('#order'));
      await settle(page);
      await isClosed(page);
      // The runtime ends a redirect that the browser follows for itself. A script never follows it.
      if (by === 'a-rule') expect(asked).not.toContain('script');
      if (by === 'a-script') expect(asked).toEqual([]);
      other.close();
    },
  );
}

test('link-preview/a-save-counts-while-a-page-is-on-its-way', async ({ page }, info) => {
  await open(page, info, '&wait=400');
  await pointAt(page.locator('#order'));
  await expect.poll(async () => (await reads(page)).length).toBe(1);
  await save(page, 'save');
  // The page comes back as it was before the save, or the browser asks again.
  await expect(text(page)).toContainText('An order keeps its number.');
  await page.mouse.down();
  await page.mouse.up();
  await expect(page.locator('main')).toContainText('Saved 1 times.');
});

test('link-preview/a-save-to-the-address-of-a-page-counts', async ({ page }, info) => {
  await open(page, info);
  await pointAt(page.locator('#order'));
  await expect(text(page)).toContainText('Saved 0 times.');
  await save(page, 'orders');
  await page.waitForTimeout(150);
  await page.mouse.down();
  await page.mouse.up();
  await expect(page.locator('main')).toContainText('Saved 1 times.');
});

test('link-preview/a-preview-keeps-the-pages-of-the-others', async ({ page }, info) => {
  await open(page, info);
  await pointAt(page.locator('#order'));
  await expect(title(page)).toHaveText('Orders');
  // A redirect to the same page with a slash, a page that is not there, and a picture.
  await pointAt(page.locator('#moved'), 1);
  await expect(title(page)).toHaveText('Moved');
  await pointAway(page);
  await pointAt(page.locator('#missing'), 1);
  await settle(page);
  await page.evaluate(() =>
    new Promise((resolve) =>
      Object.assign(new Image(), { onerror: resolve, src: '/linked/picture.png' })
    )
  );
  await settle(page);
  await pointAt(page.locator('#order'), 1);
  await expect(title(page)).toHaveText('Orders');
  expect((await reads(page)).filter((read) => read.page === 'orders')).toHaveLength(1);
});

test('link-preview/forgets-its-pages-when-the-page-changes', async ({ page }, info) => {
  await open(page, info);
  const changes: [string, () => unknown, boolean][] = [
    ['another state', () => history.replaceState({ open: true }, ''), false],
    ['another page', () => history.pushState(null, '', '/?next'), true],
    ['a form', () => document.dispatchEvent(new CustomEvent('fresh:submission')), true],
    [
      'the way back',
      () => dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })),
      true,
    ],
    ['a first visit', () => dispatchEvent(new PageTransitionEvent('pageshow')), false],
  ];
  let wanted = 1;
  await pointAt(page.locator('#order'));
  await expect(title(page)).toHaveText('Orders');
  await page.evaluate(() => dispatchEvent(new PageTransitionEvent('pagehide')));
  await isClosed(page);
  await pointAway(page);
  for (const [name, change, forgets] of changes) {
    await pointAt(page.locator('#order'));
    await expect(title(page)).toHaveText('Orders');
    await page.evaluate(change);
    await pointAway(page);
    await isClosed(page);
    await pointAt(page.locator('#order'));
    await expect(title(page)).toHaveText('Orders');
    if (forgets) wanted++;
    expect(await reads(page), name).toHaveLength(wanted);
    await pointAway(page);
    await isClosed(page);
  }
});

test('link-preview/a-copy-from-an-earlier-visit-is-not-shown', async ({ page }, info) => {
  await page.clock.install();
  await open(page, info);
  const look = async (wanted: string) => {
    await pointAt(page.locator('#order'));
    await page.clock.runFor(1000);
    await expect(text(page)).toContainText(wanted);
    await pointAway(page);
    await page.clock.runFor(1000);
  };
  await look('Saved 0 times.');
  await save(page, 'save');
  // The browser is not faster than the script this time, because the page allows no rules.
  await page.evaluate(() => {
    const policy = document.createElement('meta');
    policy.httpEquiv = 'Content-Security-Policy';
    policy.content = "script-src 'self'";
    document.head.append(policy);
  });
  await page.clock.runFor(120_000);
  await look('Saved 1 times.');
  expect((await reads(page)).map(({ by }) => by)).toEqual(['browser', 'script']);
  // Both requests for that page are from the preview, so the page is still good.
  await look('Saved 1 times.');
  expect(await reads(page)).toHaveLength(2);
  // The next request to this address is not from the preview.
  await save(page, 'orders');
  await look('Saved 2 times.');

  // With a `max-age` that copy is still good.
  await open(page, info, `&cache=${encodeURIComponent('max-age=3600')}`);
  await look('Saved 0 times.');
  await page.evaluate(() => history.pushState(null, '', '/?next'));
  await look('Saved 0 times.');
  expect(await reads(page)).toHaveLength(1);
});

test('link-preview/gets-the-styles-of-the-page', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('console', (message) => errors.push(message.text()));
  await open(page, info);
  const styles = async () => (await reads(page)).filter((read) => read.page === 'page.css').length;
  // The server refuses the first request, so the next preview asks again.
  for (const wanted of [1, 2, 2]) {
    await pointAt(page.locator('#styled'));
    await expect(title(page)).toHaveText('Styled');
    await settle(page);
    expect(await styles()).toBe(wanted);
    await page.evaluate(() => history.pushState(null, '', '/?next'));
    await pointAway(page);
  }
  // A style of another origin is not one of them.
  expect(errors.filter((error) => error.includes('http://localhost'))).toEqual([]);
});

/** A page, the address of its link, and what the preview shows. */
const PAGES: Record<string, [page: string, hash: string, shown: unknown]> = {
  'the title of the main part': [
    '<header><h1>Shop</h1></header><main><h1>Orders</h1><p>All of them.</p></main>',
    '',
    { title: 'Orders', text: 'All of them.' },
  ],
  'an address with other letters': [
    '<title>Parcels · Shop</title><h2 id="größe">Größe</h2><p>In cm.</p>',
    '#gr%C3%B6%C3%9Fe',
    { place: 'Parcels · Shop', title: 'Größe', text: 'In cm.' },
  ],
  'an address that is broken': ['<h1>Orders</h1><p>All.</p>', '#%E0%A4%A', undefined],
  'an address that is not on the page': ['<h1>Orders</h1><p>All.</p>', '#gone', undefined],
  'a section with its heading inside': [
    '<h1>Orders</h1><section id="s"><div><h2>States</h2></div><p>Open.</p></section>',
    '#s',
    { place: 'Orders', title: 'States', text: 'Open.' },
  ],
  'the last part of the title of the page': [
    '<title>Orders · Sales | Shop</title><h1>Orders</h1><p>All.</p>',
    '',
    { place: 'Shop', title: 'Orders', text: 'All.' },
  ],
  'a text that is not around the content': [
    '<h1>Orders</h1><aside><h2>News</h2><p>New!</p></aside><p hidden>No.</p><p> </p><p>All.</p>',
    '',
    { title: 'Orders', text: 'All.' },
  ],
  'a section without a text': [
    '<h1>Orders</h1><h2 id="a">A</h2><h2>B</h2><p>Text of B.</p>',
    '#a',
    { place: 'Orders', title: 'A' },
  ],
  'a short form in a sentence': [
    `<h1>Orders</h1><p>Some have a mark, e.g. a ${'very '.repeat(50)}red flag.</p>`,
    '',
    { title: 'Orders', text: `Some have a mark, e.g. a ${'very '.repeat(50)}red flag.` },
  ],
  'many sentences': [
    `<h1>Orders</h1><p>${'More. '.repeat(60)}</p>`,
    '',
    { title: 'Orders', text: 'More. '.repeat(35).trim() },
  ],
  'a page with a way back': [
    `<title>Orders · Shop</title><nav aria-label="Breadcrumb"><a href="/">Sales</a>
      <span aria-current="page">Orders</span></nav><h1>Orders</h1><p>All.</p>`,
    '',
    { place: 'Sales', title: 'Orders', text: 'All.' },
  ],
  'a sentence before a list': [
    '<h1>Orders</h1><p>An order has these states:</p><ul><li>Open</li></ul>',
    '',
    { title: 'Orders', text: 'An order has these states.' },
  ],
  'a long list': [
    `<h1>Orders</h1><ul>${`<li>${'a'.repeat(60)}</li>`.repeat(9)}</ul>`,
    '',
    { title: 'Orders', text: `${Array(3).fill('a'.repeat(60)).join(', ')}, …` },
  ],
  'a long sample': [
    `<h1>Orders</h1><pre>\n\n${'  line\n'.repeat(12)}</pre>`,
    '',
    { title: 'Orders', code: Array(8).fill('line') },
  ],
  'a sample with colours': [
    `<h1>Orders</h1><pre><code><span class="hljs-comment">/* One
  order */</span>
<span class="hljs-keyword">class</span> <span class="hljs-title class_">Order</span> {
  id = <span class="hljs-number">1</span>;
}</code></pre>`,
    '',
    {
      title: 'Orders',
      code: [
        '[comment|/* One]',
        '[comment|  order */]',
        '[keyword|class] [type|Order] {',
        '  id = [number|1];',
        '}',
      ],
    },
  ],
  'a sample with a row for each line': [
    `<h1>Orders</h1><pre><code>${
      [
        '',
        '  <b data-syntax="keyword">await</b> save(',
        ' <i> </i>  <b data-syntax="string">"a"</b><b data-syntax="punctuation">,</b>',
        '',
        '  ) as <b data-syntax="type">Order</b>;',
        ' ',
      ].map((code, index) =>
        `<span data-part="line"><span data-part="line-number">${index}</span>` +
        `<span data-part="code">${code}</span></span>`
      ).join('')
    }</code></pre>`,
    '',
    {
      title: 'Orders',
      code: [
        '[keyword|await] save(',
        '  [string|"a"][punctuation|,]',
        '',
        ') as [type|Order];',
      ],
    },
  ],
};

test('link-preview/reads-every-kind-of-page', async ({ page }, info) => {
  await open(page, info);
  for (const [name, [html, hash, wanted]] of Object.entries(PAGES)) {
    const found = await page.evaluate(([html, hash]) => {
      const { readSection } = globalThis as unknown as {
        readSection: (page: Document, link: HTMLAnchorElement) =>
          | { place?: string; title: string; text?: { text: string }[]; code?: string[][][] }
          | undefined;
      };
      const link = Object.assign(document.createElement('a'), { href: `/orders${hash}` });
      const section = readSection(new DOMParser().parseFromString(html, 'text/html'), link);
      return section && {
        place: section.place,
        title: section.title,
        text: section.text?.map((piece) => piece.text).join(''),
        code: section.code?.map((line) =>
          line.map(([text, name]) =>
            name ? `[${name.replace('ns-link-preview__', '')}|${text}]` : text
          ).join('')
        ),
      };
    }, [html, hash]);
    expect(found, name).toEqual(wanted);
  }
});

test('link-preview/follows-the-policy-of-the-page', async ({ page }, info) => {
  await open(page, info);
  await page.evaluate(() => {
    const script = document.createElement('script');
    script.setAttribute('nonce', 'only-this');
    const policy = document.createElement('meta');
    policy.httpEquiv = 'Content-Security-Policy';
    policy.content = "script-src 'self' 'nonce-only-this'";
    document.head.append(script, policy);
  });
  await pointAt(page.locator('#order'));
  await expect(title(page)).toHaveText('Orders');
  expect(await reads(page)).toEqual([{ page: 'orders', by: 'browser' }]);
});

test('link-preview/a-late-page-does-not-stay', async ({ page }, info) => {
  await page.clock.install();
  await open(page, info);
  await page.evaluate(() => {
    document.addEventListener('intent.prefetch.request', (event) => {
      const { detail } = event as CustomEvent<{ signal: AbortSignal; response: Promise<Response> }>;
      detail.response = new Promise((resolve) => {
        const headers = { 'content-type': 'text/html' };
        Object.assign(globalThis, {
          signal: detail.signal,
          answer: () => resolve(new Response('<h1>Late</h1><p>Very late.</p>', { headers })),
        });
      });
    });
  });
  await pointAt(page.locator('#order'));
  await page.clock.runFor(5000);
  await isClosed(page);
  await page.evaluate(() => (globalThis as unknown as { answer: () => void }).answer());
  const isOver = () =>
    page.evaluate(() => (globalThis as unknown as { signal: AbortSignal }).signal.aborted);
  await page.clock.runFor(9000);
  expect(await isOver()).toBe(false);
  await page.clock.runFor(1000);
  expect(await isOver()).toBe(true);
});

test('link-preview/a-click-in-it-does-what-its-link-does', async ({ page }, info) => {
  await open(page, info);
  await pointAt(page.locator('#routed'));
  await expect(title(page)).toHaveText('Orders');
  const names = ['href', 'rel', 'f-client-nav', 'f-partial', 'f-no-scroll'];
  const found = () =>
    preview(page).locator('a').evaluate(
      (box, names) => names.map((name) => box.getAttribute(name)),
      names,
    );
  const href = await page.locator('#routed').evaluate((link: HTMLAnchorElement) => link.href);
  expect(await found()).toEqual([href, 'next', '', '/partials/orders', '']);
  await pointAway(page);
  await isClosed(page);
  await pointAt(page.locator('#leaves'));
  await expect(title(page)).toHaveText('Refunds');
  expect((await found()).slice(1)).toEqual(['', null, null, null]);
});

test('link-preview/a-theme-can-give-it-a-motion', async ({ page }, info) => {
  await open(page, info, '&wait=200');
  await page.addStyleTag({
    content: `
      .ns-link-preview {
        opacity: 0;
        transition: opacity .4s linear, display .4s allow-discrete, overlay .4s allow-discrete;
      }
      .ns-link-preview:popover-open { opacity: 1; }`,
  });
  const goes = () =>
    preview(page).evaluate((box) => Number(getComputedStyle(box).opacity) < 1 && box.textContent);
  await pointAt(page.locator('#order'));
  await expect(title(page)).toHaveText('Orders');
  await pointAway(page);
  // The section is there until the motion is over.
  await expect.poll(goes, { intervals: [30] }).toContain('Orders');
  await expect(preview(page)).not.toHaveAttribute('hidden');
  await isClosed(page);
  // The next link does not wait for the end of it.
  await pointAt(page.locator('#order'));
  await expect(title(page)).toHaveText('Orders');
  await pointAway(page);
  await expect.poll(goes, { intervals: [30] }).toContain('Orders');
  await pointAt(page.locator('#refund'));
  await expect(title(page)).toHaveText('Limits');
  await page.waitForTimeout(600);
  await expect(title(page)).toHaveText('Limits');
  // An empty card never fades out in front of the reader, also with a slow page.
  await preview(page).evaluate((box) => {
    const seen: string[] = [];
    Object.assign(globalThis, { seen });
    const look = () => {
      if (box.getClientRects().length > 0) seen.push(box.textContent!);
      requestAnimationFrame(look);
    };
    look();
  });
  await pointAt(page.locator('#moved'), 1);
  await expect(title(page)).toHaveText('Moved');
  const seen = await page.evaluate(() => (globalThis as unknown as { seen: string[] }).seen);
  expect(seen).not.toContain('');
});

/** Where the card and its text stand in the window, with the link and the text around it. */
interface Places {
  /** The lines of the link, each from the top to the bottom of its line box. */
  readonly lines: { left: number; right: number; top: number; bottom: number }[];
  readonly text: { left: number; right: number };
  readonly card: { left: number; right: number; top: number; bottom: number };
  /** Where the title starts. */
  readonly title: number;
}

/** Point at a line of the link and measure. */
async function placeOf(page: Page, link: Locator, line = 0): Promise<Places> {
  await pointAway(page);
  await expect(shown(page)).toHaveCount(0);
  const { lines, text } = await link.evaluate((it) => {
    const around = it.closest('p')!.getBoundingClientRect();
    const lineHeight = parseFloat(getComputedStyle(it.closest('p')!).lineHeight);
    const lines = [...it.getClientRects()].filter(({ width }) => width > 0);
    return {
      text: { left: around.left, right: around.right },
      lines: lines.map(({ left, right, top, bottom }) => {
        // Without a height of its own a line is as high as its letters.
        const lead = (lineHeight - (bottom - top)) / 2 || 0;
        return { left, right, top: top - lead, bottom: bottom + lead };
      }),
    };
  });
  const { left, right, top, bottom } = lines[line];
  await page.mouse.move((left + right) / 2, (top + bottom) / 2, { steps: 1 });
  await expect(shown(page)).toBeVisible();
  return await preview(page).evaluate((element, { lines, text }) => {
    const { left, right, top, bottom } = element.getBoundingClientRect();
    const title = document.createRange();
    title.selectNodeContents(element.querySelector('.ns-link-preview__title')!);
    const card = { left, right, top, bottom };
    return { lines, text, card, title: title.getBoundingClientRect().left };
  }, { lines, text });
}

/** The line box has parts of a pixel, and the card stands on a full one. */
const isAt = (value: number, wanted: number) =>
  expect(Math.abs(value - wanted), `${value} is at ${wanted}`).toBeLessThanOrEqual(1);

/** A text with a place for each line, so the link stands where the test needs it. */
async function writeText(page: Page, width: number, indent: number): Promise<Locator> {
  await page.evaluate(({ width, indent }) => {
    const main = document.querySelector<HTMLElement>('main')!;
    Object.assign(main.style, { margin: '0 20px', maxWidth: 'none', width: `${width}px` });
    document.querySelector<HTMLElement>('#first')!.style.textIndent = `${indent}px`;
    document.querySelector('#first')!.firstChild!.textContent = '';
  }, { width, indent });
  return page.locator('#order');
}

test('link-preview/starts-where-the-next-line-starts', async ({ page }, info) => {
  await open(page, info);
  const { width, height } = page.viewportSize()!;
  const link = page.locator('#order');
  const plain = await placeOf(page, link);
  isAt(plain.card.top, plain.lines[0].bottom + 1);
  // Another size of the window can be another place for everything.
  await page.setViewportSize({ width, height: height - 10 });
  await isClosed(page);
  await page.setViewportSize({ width, height });
  await page.locator('#first').evaluate((it) => it.style.lineHeight = '40px');
  const usual = await placeOf(page, link);
  expect(usual.lines[0].bottom - usual.lines[0].top).toBeCloseTo(40, 0);
  isAt(usual.card.top, usual.lines[0].bottom + 1);

  // The body of a page can start somewhere else, and the page can be wider than the window.
  await page.evaluate(() => {
    document.body.style.position = 'relative';
    document.body.style.margin = '24px';
    document.querySelector<HTMLElement>('#last')!.style.width = '3000px';
    scrollTo(20, 0);
  });
  const moved = await placeOf(page, link);
  expect(await page.evaluate(() => scrollX)).toBe(20);
  isAt(moved.card.top, moved.lines[0].bottom + 1);

  // A link that goes on in the next line has the card below its last one.
  await link.evaluate((it) => it.replaceChildren('or', document.createElement('br'), 'der'));
  for (const line of [0, 1]) {
    const { card, lines } = await placeOf(page, link, line);
    expect(lines).toHaveLength(2);
    isAt(card.top, lines[1].bottom + 1);
  }

  // At the lower edge it stands above the first line, and it goes with the page.
  await page.locator('main').evaluate((main) => main.style.paddingTop = '120vh');
  const toTheEdge = () =>
    link.evaluate((it) => scrollBy(0, it.getBoundingClientRect().bottom - innerHeight + 90));
  await toTheEdge();
  const last = await placeOf(page, link, 1);
  isAt(last.card.bottom, last.lines[0].top - 1);
  await page.evaluate(() => scrollBy(0, 20));
  isAt((await preview(page).boundingBox())!.y, last.card.top - 20);
  await expect(title(page)).toHaveText('Orders');

  // A header that stays at the top takes this room.
  await toTheEdge();
  await page.evaluate((top) => {
    document.documentElement.style.scrollPaddingTop = `${top}px`;
  }, height - 150);
  isAt((await placeOf(page, link, 1)).card.bottom, height - 9);
});

test('link-preview/its-text-starts-under-the-word', async ({ page }, info) => {
  await open(page, info);
  await page.setViewportSize({ width: 1000, height: 700 });
  const link = await writeText(page, 700, 140);
  const under = await placeOf(page, link);
  isAt(under.title, under.lines[0].left);
  expect(under.card.left).toBeLessThan(under.title - 8);
  // Also when the page has scrolled to the side.
  const scrollAside = (x: number) =>
    page.evaluate((x) => {
      document.querySelector<HTMLElement>('#last')!.style.width = '3000px';
      scrollTo(x, 0);
    }, x);
  await scrollAside(20);
  const aside = await placeOf(page, link);
  isAt(aside.title, under.title - 20);
  await scrollAside(0);

  // With less than 64 pixels of the text beside the card it covers all of the line.
  const pad = under.title - under.card.left;
  await writeText(page, 700, 64 + pad + 2);
  const beside = await placeOf(page, link);
  isAt(beside.title, beside.lines[0].left);
  await writeText(page, 700, 64 + pad - 2);
  const covers = await placeOf(page, link);
  isAt(covers.title, covers.text.left);

  // It ends with the text, and in a narrow one it starts with it.
  await writeText(page, 700, 600);
  const ends = await placeOf(page, link);
  isAt(ends.card.right, ends.text.right + pad);
  await writeText(page, 360, 300);
  const narrow = await placeOf(page, link);
  isAt(narrow.title, narrow.text.left);
  // The space of the element around the text is not a part of it.
  await page.locator('#first').evaluate((it) => {
    it.style.border = '4px solid';
    it.style.paddingLeft = '30px';
  });
  const inside = await placeOf(page, link);
  isAt(inside.title, inside.text.left + 34);
  await page.locator('#first').evaluate((it) => {
    it.style.border = it.style.paddingLeft = '';
  });

  // Of a link in two lines the part next to the card counts.
  await writeText(page, 700, 500);
  await link.evaluate((it) =>
    it.replaceChildren(
      'or',
      document.createElement('br'),
      Object.assign(
        document.createElement('span'),
        { textContent: 'der', style: 'margin-left: 200px' },
      ),
    )
  );
  const { title: start, lines, text: around } = await placeOf(page, link);
  expect(lines).toHaveLength(2);
  expect(lines[0].left).toBeGreaterThan(around.left + 400);
  isAt(start, around.left);

  // The window is the limit on both sides.
  await page.setViewportSize({ width: 390, height: 700 });
  await writeText(page, 360, 280);
  await page.evaluate(() => document.querySelector('main')!.style.marginLeft = '2px');
  const { card } = await placeOf(page, page.locator('#states'));
  expect(card.left).toBeGreaterThanOrEqual(8);
  expect(card.right).toBeLessThanOrEqual(382);
});

test('link-preview/a-theme-can-move-its-parts', async ({ page }, info) => {
  await open(page, info);
  await page.setViewportSize({ width: 1000, height: 700 });
  await page.addStyleTag({
    content: `
      .ns-link-preview { --ns-link-preview-gap: .5rem; --ns-link-preview-pad: 6px; }
      .ns-link-preview__place { order: 1; }
      .ns-link-preview__in { position: relative; margin-inline-start: 7px; padding: 14px; }
      .ns-link-preview__title { padding-inline-start: 5px; }`,
  });
  const link = await writeText(page, 700, 140);
  const { card, lines, title: start } = await placeOf(page, link);
  isAt(card.top, lines[0].bottom + 8);
  isAt(start, lines[0].left);
  expect(start - card.left).toBeGreaterThanOrEqual(32);
  // The order of the text is the same in all themes.
  const parts = await preview(page).locator('.ns-link-preview__box').evaluate((box) =>
    [...box.children].map((part) => [part, ...part.children].map((it) => it.className))
  );
  expect(parts).toEqual([
    ['ns-link-preview__place'],
    ['ns-link-preview__in', 'ns-link-preview__title', 'ns-link-preview__text'],
  ]);
  const place = (await shown(page).locator('.ns-link-preview__place').boundingBox())!;
  const text = (await shown(page).locator('.ns-link-preview__text').boundingBox())!;
  expect(place.y).toBeGreaterThan(text.y + text.height);
});

test('link-preview/finds-its-place-on-every-page', async ({ page }, info) => {
  await page.setViewportSize({ width: 1000, height: 700 });
  /** Where the line of the title starts, also when its text is somewhere else in it. */
  const start = () =>
    preview(page).locator('.ns-link-preview__title').evaluate((title) =>
      title.getBoundingClientRect().left
    );
  await open(page, info);
  let link = await writeText(page, 700, 140);
  await page.locator('#first').evaluate((it) => it.style.lineHeight = '40px');

  // The text of the card can stand in the middle.
  const style = await page.addStyleTag({ content: '.ns-link-preview { text-align: center; }' });
  let { card, lines, text: around, title: letters } = await placeOf(page, link);
  isAt(await start(), lines[0].left);
  expect(letters).toBeGreaterThan(lines[0].left + 40);
  await style.evaluate((it) => (it as Element).remove());

  // A motion can start with a smaller card.
  const motion = await page.addStyleTag({
    content: `
      @keyframes grow { from { scale: .5; } }
      .ns-link-preview:popover-open { animation: grow .2s; }`,
  });
  await writeText(page, 700, 600);
  ({ lines, text: around } = await placeOf(page, link));
  await preview(page).evaluate((it) => Promise.all(it.getAnimations().map((it) => it.finished)));
  const large = (await preview(page).boundingBox())!;
  isAt(large.x + large.width, around.right + await start() - large.x);
  isAt(large.y, lines[0].bottom + 1);
  await motion.evaluate((it) => (it as Element).remove());

  // The first part of a link can be empty, at the end of the line before.
  await link.evaluate((it) => it.replaceChildren(document.createElement('br'), 'order'));
  await page.locator('main').evaluate((main) => main.style.paddingTop = '120vh');
  await link.evaluate((it) => scrollBy(0, it.getBoundingClientRect().bottom - innerHeight + 90));
  ({ card, lines } = await placeOf(page, link));
  expect(lines).toHaveLength(1);
  isAt(card.bottom, lines[0].top - 1);
  await expect(title(page)).toHaveText('Orders');

  // A link can be a button in the line.
  await open(page, info);
  link = await writeText(page, 700, 140);
  await page.locator('#first').evaluate((it) => it.style.lineHeight = '40px');
  await link.evaluate((it) =>
    Object.assign(it.style, { display: 'inline-block', padding: '10px' })
  );
  ({ card } = await placeOf(page, link));
  isAt(card.top, await link.evaluate((it) => it.getBoundingClientRect().bottom) + 1);
  await link.evaluate((it) => it.removeAttribute('style'));

  // The page can be larger than its measures say.
  await page.evaluate(() => document.documentElement.style.zoom = '1.25');
  await placeOf(page, link);
  const [line, box] = [(await link.boundingBox())!, (await preview(page).boundingBox())!];
  isAt(await start(), line.x);
  // The line is 50 pixels high now, and the card starts one larger pixel below it.
  isAt(box.y, line.y + line.height / 2 + 25 + 1.25);
  // The header that covers the start of the window is larger too.
  await page.evaluate(() => {
    document.documentElement.style.scrollPaddingTop = '80px';
    document.querySelector('main')!.style.paddingBottom = '200vh';
    document.querySelector('#order')!.scrollIntoView({ behavior: 'instant' });
    scrollBy({ top: 90, behavior: 'instant' });
  });
  ({ card } = await placeOf(page, link));
  isAt(card.top, (80 + 1) * 1.25 + 8);

  // In a page from right to left the letters are at the other end of the title.
  await open(page, info, '&dir=rtl');
  await writeText(page, 700, 0);
  ({ lines, title: letters } = await placeOf(page, page.locator('#states')));
  isAt(await start(), lines[0].left);
  expect(letters).toBeGreaterThan(lines[0].left + 40);
});

test('link-preview/keeps-its-words-clear-of-its-marks', async ({ page }, info) => {
  await open(page, info, '&dir=rtl');
  // This theme has a disc in the corner on the right.
  const bloom = await page.addStyleTag({
    path: '../../packages/fresh-ui/registry/styles/bloom/link-preview.css',
  });
  await pointAt(page.locator('#states'));
  await expect(title(page)).toHaveText('States of an order');
  for (const [part, room] of [['place', '56px'], ['title', '40px']]) {
    const words = shown(page).locator(`.ns-link-preview__${part}`);
    await expect(words).toHaveCSS('padding-right', room);
    await expect(words).toHaveCSS('padding-left', '0px');
  }
  await pointAway(page);
  await isClosed(page);
  await bloom.evaluate((it) => (it as Element).remove());

  // Code runs from left to right on every page.
  await page.locator('#refund').evaluate((it: HTMLAnchorElement) => it.hash = '#sample');
  await pointAt(page.locator('#refund'));
  await expect(shown(page).locator('.ns-link-preview__code')).toHaveCSS('direction', 'ltr');

  // This one has the place in the line of its frame, and a long one ends with it.
  await page.evaluate(() => document.documentElement.dataset.theme = 'terminal');
  const place = shown(page).locator('.ns-link-preview__place');
  const short = (await place.boundingBox())!;
  await place.evaluate((it) => it.textContent = 'The long name of a page '.repeat(6));
  const long = (await place.boundingBox())!;
  const card = (await preview(page).boundingBox())!;
  expect(long.height).toBe(short.height);
  expect(long.width).toBeGreaterThan(short.width);
  expect(long.x + long.width).toBeLessThan(card.x + card.width);
});

test('link-preview/a-long-line-of-code-makes-it-wider', async ({ page }, info) => {
  const { width, height } = page.viewportSize()!;
  if (width > 800) await page.setViewportSize({ width: 800, height });
  await open(page, info);
  await pointAt(page.locator('#states'));
  await expect(title(page)).toHaveText('States of an order');
  const usual = (await preview(page).boundingBox())!.width;
  await pointAway(page);
  await isClosed(page);
  const link = page.locator('#refund');
  await link.evaluate((it: HTMLAnchorElement) => it.hash = '#sample');
  await pointAt(link);
  await expect(title(page)).toHaveText('Sample');
  const box = (await preview(page).boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(8);
  expect(box.x + box.width).toBeLessThanOrEqual(Math.min(width, 800) - 8);
  // 21 and 32 times the size of the letters.
  if (width > 600) expect([usual, box.width]).toEqual([336, 512]);
  // The line ends in the card, and each kind of code has its colour.
  const code = shown(page).locator('.ns-link-preview__code code');
  expect(await code.evaluate((it) => it.scrollWidth - it.clientWidth)).toBeGreaterThan(100);
  const end = (await code.boundingBox())!;
  expect(end.x + end.width).toBeLessThan(box.x + box.width);
  await expect(code).toHaveCSS('mask-image', /linear-gradient/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const { violations } = await new AxeBuilder({ page }).include('.ns-link-preview').analyze();
  expect(violations).toEqual([]);
  // The colours of the theme are in it.
  const colours = await code.evaluate((it) => {
    for (const [name, value] of [['keyword', 'red'], ['number', 'lime']]) {
      document.documentElement.style.setProperty(`--ns-code-syntax-${name}`, value);
    }
    const wanted = document.createElement('i');
    wanted.style.color = 'color-mix(in oklab, red, red)';
    it.append(wanted);
    return [...it.querySelectorAll('i')].map((part) => getComputedStyle(part).color);
  });
  expect(colours[0]).toBe(colours[2]);
  expect(colours[1]).not.toBe(colours[2]);
  expect(colours[1]).not.toBe(await code.evaluate((it) => getComputedStyle(it).color));
});

test('link-preview/has-an-edge-with-high-contrast', async ({ page }, info) => {
  await open(page, info);
  // The card of this theme has a shadow and no line, and high contrast has no shadows.
  await page.evaluate(() => document.documentElement.dataset.flavor = 'cloud');
  await pointAt(page.locator('#states'));
  await expect(title(page)).toHaveText('States of an order');
  await expect(preview(page)).toHaveCSS('border-top-width', '0px');
  await page.emulateMedia({ forcedColors: 'active' });
  await expect(preview(page)).toHaveCSS('border-top-width', '1px');
  // This one lets light through, and then the text of the page would show in it.
  await page.evaluate(() => {
    const { dataset, style } = document.documentElement;
    dataset.theme = 'glass';
    style.setProperty('--ns-material-fill-strong', 'rgb(0 0 0 / .5)');
  });
  await expect(preview(page)).toHaveCSS('background-color', /^rgb\(/);
  await page.emulateMedia({ forcedColors: 'none' });
  await expect(preview(page)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0.5)');
  // A reader can also turn only the light off.
  await expect(preview(page)).toHaveCSS('backdrop-filter', /blur/);
  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }],
  });
  await expect(preview(page)).toHaveCSS('backdrop-filter', 'none');
});

test('link-preview/a-look-gets-its-calls-in-order', async ({ page }, info) => {
  await open(page, info, '&look&wait=150');
  const wanted: string[] = [];
  const gets = (...calls: string[]) => {
    wanted.push(...calls);
    const read = () => page.evaluate(() => (globalThis as unknown as { calls: string[] }).calls);
    return expect.poll(read).toEqual(wanted);
  };
  await pointAt(page.locator('#order'));
  await gets('wait order', 'open Orders');
  // The next link of the same text waits while the preview is open.
  await pointAt(page.locator('#refund'), 1);
  await gets('wait refund next', 'open Limits');
  // Its motion does not work, and it still goes.
  await pointAway(page);
  await isClosed(page);
  await gets('hide', 'close');
  // This one leads to a file for a program, so nothing opens.
  await pointAt(page.locator('#data'));
  await gets('wait data', 'hide', 'close');
  await isClosed(page);
});

test('link-preview/stays-inside-a-low-window', async ({ page }, info) => {
  await open(page, info);
  await page.setViewportSize({ width: 320, height: 200 });
  const link = page.locator('#order');
  await link.evaluate((it) => scrollBy(0, it.getBoundingClientRect().top - 90));
  const { left, right, top, bottom } = (await placeOf(page, link)).card;
  expect(Math.min(left, top)).toBeGreaterThanOrEqual(8);
  expect(right).toBeLessThanOrEqual(312);
  expect(bottom).toBeLessThanOrEqual(192);
  // A card that is higher than the window starts at its top.
  await page.setViewportSize({ width: 320, height: 100 });
  await link.evaluate((it) => scrollBy(0, it.getBoundingClientRect().top - 40));
  isAt((await placeOf(page, link)).card.top, 9);
  // It covers the link, and its click does the same.
  await page.keyboard.press('Escape');
  await isClosed(page);
});

test('link-preview/a-tap-opens-the-page @touch', async ({ page }, info) => {
  await open(page, info);
  // A finger next to a link does not even load the previews.
  await page.locator('#first').tap({ position: { x: 4, y: 8 } });
  await settle(page);
  await expect(page.locator('.ns-link-preview')).toHaveCount(0);
  // On a device with both, the pointer has loaded them, and a finger still opens none.
  await pointAt(page.locator('#refund'));
  await expect(title(page)).toHaveText('Limits');
  await pointAway(page);
  await isClosed(page);
  await page.evaluate(() =>
    addEventListener('click', (event) => event.preventDefault(), { once: true })
  );
  await page.locator('#order').tap();
  await settle(page);
  await isClosed(page);
  expect(await reads(page)).toEqual([{ page: 'refunds', by: 'browser' }]);
  await page.locator('#order').tap();
  await expect(page).toHaveURL(/\/linked\/orders/);
  expect((await reads(page)).at(-1)).toEqual({ page: 'orders', by: 'browser' });
});

test(
  'link-preview/Tactile keeps its raised surface and returns focus to the link',
  async ({ page }, info) => {
    await open(page, info, '&preset=tactile');
    const link = page.locator('#refund');
    await page.locator('#states').focus();
    await page.keyboard.press('Tab');
    await expect(link).toBeFocused();
    await expect(title(page)).toHaveText('Limits');
    const card = shown(page);
    await expect(card).toHaveCSS('box-shadow', /6px 6px 12px/);
    await expect(card).toHaveCSS('background-image', /linear-gradient/);
    const box = await card.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    await page.keyboard.press('Escape');
    await isClosed(page);
    await expect(link).toBeFocused();
  },
);
