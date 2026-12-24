import { AxeBuilder } from '@axe-core/playwright';
import { expect, type Locator, type Page, test, type TestInfo } from '@playwright/test';

/** The content that is there now. For a moment the one before it fades out. */
const shown = (page: Page) => page.locator('.ns-link-preview__in[data-in]:not([data-out])');
const title = (page: Page) => shown(page).locator('.ns-link-preview__title');
const text = (page: Page) => shown(page).locator('.ns-link-preview__text');
/** The element around it has no size, and a check of that one would call it hidden at any time. */
const preview = (page: Page) => page.locator('.ns-link-preview__box');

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

async function pointAt(link: Locator): Promise<void> {
  await link.scrollIntoViewIfNeeded();
  const [x, y] = await link.evaluate((element) => {
    const { left, top, width, height } = element.getClientRects()[0];
    return [left + width / 2, top + height / 2];
  });
  await link.page().mouse.move(x, y, { steps: 3 });
}

const pointAway = (page: Page) => page.mouse.move(2, 2);
/** The time after which a preview would be there. */
const settle = (page: Page) => page.waitForTimeout(400);

test(
  'link-preview/shows-the-section-behind-the-link',
  async ({ page }, info) => {
    await open(page, info);
    await expect(preview(page)).toHaveCount(0);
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
    await expect(title(page)).toBeVisible();
    await page.mouse.move(x + width / 2, y + height + 60, { steps: 4 });
    await expect(preview(page)).toBeHidden();
    await expect(link).not.toHaveAttribute('aria-describedby');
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
  await expect(preview(page)).toBeHidden();
  await expect(link).toBeFocused();
  await expect(link).toHaveAccessibleDescription('This takes a day.');
  expect(await page.evaluate(() => document.activeElement?.id)).toBe('refund');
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
  await expect(preview(page)).toBeHidden();
  asked.length = 0;
  const links = page.locator('#never a, a.never');
  await expect(links).toHaveCount(13);
  for (const link of await links.all()) {
    await pointAt(link);
    await page.waitForTimeout(150);
    await expect(preview(page)).toBeHidden();
  }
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
      await expect(preview(page)).toBeHidden();
    };
    await look();
    await page.clock.runFor(5000);
    await look();
    expect(await reads(page)).toHaveLength(1);
    await page.clock.runFor(10_000);
    await look();
    expect(await reads(page)).toHaveLength(2);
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
    await expect(preview(page)).toBeHidden();
  };
  await open(page, info, `&cache=${encodeURIComponent('max-age=60')}`);
  await look();
  await page.clock.runFor(40_000);
  const marks = await page.locator('script[type=speculationrules]').count();
  await look();
  expect(await page.locator('script[type=speculationrules]').count()).toBe(
    marks,
  );
  await page.clock.runFor(20_000);
  await expect(page.locator('script[type=speculationrules]')).toHaveCount(0);

  // The server wants every reader to get a new page.
  await open(page, info, '&cache=no-store');
  const before = (await reads(page)).length;
  await look();
  const once = (await reads(page)).length;
  await look();
  expect(once - before).toBeGreaterThan(0);
  expect((await reads(page)).length).toBeGreaterThan(once);
});

test(
  'link-preview/no-preview-of-a-sign-in-or-of-an-error',
  async ({ page }, info) => {
    await open(page, info);
    for (const id of ['account', 'missing', 'nothing', 'empty']) {
      await pointAt(page.locator(`#${id}`));
      await settle(page);
      await expect(preview(page)).toBeHidden();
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
});

test('link-preview/two-elements-show-one-preview', async ({ page }, info) => {
  await open(page, info, '&twice');
  await pointAt(page.locator('#refund'));
  await expect(title(page)).toHaveText('Limits');
  await settle(page);
  await expect(preview(page)).toHaveCount(1);
  expect(await reads(page)).toHaveLength(1);
});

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
  await expect(preview(page)).toBeHidden();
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
    await open(page, info, '&wait');
    const { x, y } = await addLinkAbove(page);
    await page.mouse.move(x, y);
    // The previews start with the pointer on one link and the focus on another one.
    await page.getByRole('button', { name: 'Add a link' }).evaluate((it) => it.click());
    await expect(page.locator('#arrives')).toBeAttached();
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
    for (const id of ['cards', 'escaped', 'empty', 'nothing']) {
      await page.keyboard.press('Tab');
      await expect(page.locator(`#${id}`)).toBeFocused();
      await settle(page);
    }
    await expect(preview(page)).toBeHidden();
    // It has the focus again, and now its page is known.
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await settle(page);
    await pointAt(page.locator('#refund'));
    await expect(title(page)).toHaveText('Limits');
    await pointAway(page);
    await expect(preview(page)).toBeHidden();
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
      detail.response = Promise.resolve(
        new Response(
          '<main><h1>From the router</h1><p>One request.</p></main>',
          {
            headers: { 'content-type': 'text/html' },
          },
        ),
      );
    });
  });
  await pointAt(page.locator('#order'));
  await expect(title(page)).toHaveText('From the router');
  expect(await reads(page)).toEqual([]);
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

test(
  'link-preview/asks-once-where-a-script-cannot-share',
  async ({ page }, info) => {
    await page.addInitScript(() => {
      delete (Document.prototype as { prerendering?: boolean }).prerendering;
    });
    await open(page, info);
    await pointAt(page.locator('#order'));
    await expect(title(page)).toHaveText('Orders');
    await expect(page.locator('script[type=speculationrules]')).toHaveCount(0);
    expect(await reads(page)).toEqual([{ page: 'orders', by: 'script' }]);
  },
);

test('link-preview/loads-nothing-with-save-data', async ({ page }, info) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'connection', {
      value: { saveData: true },
    });
  });
  await open(page, info);
  await pointAt(page.locator('#order'));
  await settle(page);
  await expect(preview(page)).toHaveCount(0);
  expect(await reads(page)).toEqual([]);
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
  await expect(preview(page)).toBeHidden();
  await page.evaluate(() =>
    addEventListener('click', (event) => event.preventDefault(), { once: true })
  );
  await page.locator('#order').tap();
  await settle(page);
  await expect(preview(page)).toBeHidden();
  expect(await reads(page)).toEqual([{ page: 'refunds', by: 'browser' }]);
  await page.locator('#order').tap();
  await expect(page).toHaveURL(/\/linked\/orders/);
  expect((await reads(page)).at(-1)).toEqual({ page: 'orders', by: 'browser' });
});
