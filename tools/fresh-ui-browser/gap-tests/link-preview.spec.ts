import { createServer } from 'node:http';
import { AxeBuilder } from '@axe-core/playwright';
import { expect, type Locator, type Page, test, type TestInfo } from '@playwright/test';

/** The content that is there now. For a moment the one before it fades out. */
const shown = (page: Page) => page.locator('.ns-link-preview__in[data-in]:not([data-out])');
const title = (page: Page) => shown(page).locator('.ns-link-preview__title');
const text = (page: Page) => shown(page).locator('.ns-link-preview__text');
const preview = (page: Page) => page.locator('.ns-link-preview__box');
/** The element around it has no size, so only its attribute says that nothing is open. */
const isClosed = (page: Page) => expect(page.locator('.ns-link-preview')).toHaveAttribute('hidden');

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

/** With one step the pointer jumps over the links on its way. */
async function pointAt(link: Locator, steps = 3): Promise<void> {
  await link.scrollIntoViewIfNeeded();
  const [x, y] = await link.evaluate((element) => {
    const { left, top, width, height } = element.getClientRects()[0];
    return [left + width / 2, top + height / 2];
  });
  await link.page().mouse.move(x, y, { steps });
}

/** One more link comes into the text, and its island renders again. */
async function addLink(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Add a link' }).evaluate((it) => it.click());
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
    await expect(shown(page).locator('.ns-link-preview__place')).toContainText(
      'Orders',
    );
    await expect(shown(page).locator('.ns-link-preview__place')).toContainText(
      /Ready in \d+ ms/,
    );
    await expect(text(page)).toHaveText(
      'An order is open until its payment arrives. Then it is paid.',
    );
    await expect(text(page).locator('code')).toHaveText('open');
    await expect(link).toHaveAccessibleDescription(
      /An order is open until its payment arrives/,
    );
    // The ground of the text is a shape, and axe looks only for the ground of an element.
    const { violations } = await new AxeBuilder({ page }).include(
      '.ns-link-preview',
    )
      .disableRules('color-contrast').analyze();
    expect(violations).toEqual([]);

    // The pointer can go into the preview, and it stays.
    const { x, y, width, height } = (await page.locator('.ns-link-preview__box').boundingBox())!;
    await page.mouse.move(x + width / 2, y + height / 2, { steps: 12 });
    await settle(page);
    await expect(title(page)).toHaveText('States of an order');
    await page.mouse.move(x + width / 2, y + height + 60, { steps: 4 });
    await isClosed(page);
    await expect(link).not.toHaveAttribute('aria-describedby');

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
    await page.mouse.move(side, y + 12);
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
  await page.getByRole('heading', { name: 'Handbook' }).evaluate((it) => it.click());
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
  await expect(links).toHaveCount(18);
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
      await open(page, info, `&twice=${gone}`);
      await pointAt(page.locator('#refund'));
      await expect(title(page)).toHaveText('refund in refunds · Handbook');
      await settle(page);
      await expect(preview(page)).toHaveCount(1);
      await addLink(page);
      await expect(preview(page)).toHaveCount(1);
      await pointAway(page);
      await pointAt(page.locator('#refund'));
      await expect(title(page)).toHaveText(next);
      // The page of the one that went is still good.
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

test(
  'link-preview/the-old-text-leaves-with-the-next-word',
  async ({ page }, info) => {
    await open(page, info);
    await pointAt(page.locator('#order'));
    await expect(title(page)).toHaveText('Orders');
    await page.evaluate(() => {
      const counts: number[] = [];
      Object.assign(globalThis, { counts });
      const box = document.querySelector('.ns-link-preview__box')!;
      new MutationObserver(() =>
        counts.push(
          box.querySelectorAll('.ns-link-preview__in[data-in]').length,
        )
      ).observe(box, { childList: true, subtree: true, attributes: true });
    });
    await pointAt(page.locator('#refund'));
    await expect(title(page)).toHaveText('Limits');
    const counts = await page.evaluate(() =>
      (globalThis as unknown as { counts: number[] }).counts
    );
    expect(Math.max(...counts)).toBe(1);
  },
);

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
        code: section.code?.map((line) => line.map(([text]) => text).join('')),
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
    preview(page).evaluate((box, names) => names.map((name) => box.getAttribute(name)), names);
  const href = await page.locator('#routed').evaluate((link: HTMLAnchorElement) => link.href);
  expect(await found()).toEqual([href, 'next', '', '/partials/orders', '']);
  await pointAway(page);
  await isClosed(page);
  await pointAt(page.locator('#leaves'));
  await expect(title(page)).toHaveText('Refunds');
  expect((await found()).slice(1)).toEqual(['', null, null, null]);
});

test('link-preview/opens-at-once-without-motion', async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, info);
  await pointAt(page.locator('#order'));
  await expect(title(page)).toHaveText('Orders');
  await pointAway(page);
  await isClosed(page);
  // From the first moment the whole preview is there.
  await page.evaluate(() => {
    const cuts = new Set<string>();
    Object.assign(globalThis, { cuts });
    const box = document.querySelector<HTMLElement>('.ns-link-preview__box')!;
    new MutationObserver(() => box.textContent && cuts.add(box.style.clipPath))
      .observe(box, { attributes: true });
  });
  await pointAt(page.locator('#order'));
  await expect(title(page)).toHaveText('Orders');
  await settle(page);
  expect(await page.evaluate(() => (globalThis as unknown as { cuts: Set<string> }).cuts.size))
    .toBe(1);
  const motions = await page.locator('.ns-link-preview').evaluate((it) =>
    [...it.querySelectorAll('*')].map((part) => getComputedStyle(part).transitionDuration)
  );
  expect(new Set(motions)).toEqual(new Set(['0s']));
});

test('link-preview/has-its-place-in-every-page', async ({ page }, info) => {
  await open(page, info);
  const link = page.locator('#order');
  const gap = async () => {
    await pointAt(link);
    await expect(title(page)).toHaveText('Orders');
    await settle(page);
    const [box, text] = [
      await preview(page).boundingBox(),
      await page.locator('#first').boundingBox(),
    ];
    return { below: box!.y - text!.y - text!.height, above: text!.y - box!.y - box!.height };
  };
  const usual = await gap();
  expect(usual.below).toBeGreaterThan(0);
  // Another size of the window is another place for everything.
  const { width, height } = page.viewportSize()!;
  await page.setViewportSize({ width, height: height - 10 });
  await isClosed(page);
  // The body of a page can start somewhere else.
  await pointAway(page);
  await page.evaluate(() => {
    document.body.style.position = 'relative';
    document.body.style.margin = '24px';
  });
  expect((await gap()).below).toBeCloseTo(usual.below, 0);
  // At the lower edge it stands above the text.
  await pointAway(page);
  await isClosed(page);
  await page.locator('main').evaluate((main) => main.style.paddingTop = '120vh');
  await link.evaluate((it) => scrollBy(0, it.getBoundingClientRect().bottom - innerHeight + 90));
  expect((await gap()).above).toBeGreaterThan(0);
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
