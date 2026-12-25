import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { expectAccessible, preview, setPreviewSize } from './documentation-checks.ts';

test.use({ baseURL: preview });

const errors: string[] = [];
test.beforeEach(async ({ page }) => {
  await setPreviewSize({ page });
  errors.length = 0;
  page.on('pageerror', ({ message }) => errors.push(message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('response', (response) => {
    if (
      response.url().startsWith(new URL(preview).origin) &&
      response.status() >= 400
    ) {
      errors.push(`${response.status()} ${response.url()}`);
    }
  });
});
test.afterEach(() => expect(errors).toEqual([]));

const isPhone = (page: Page) => page.viewportSize()!.width < 768;

/** The chapters with a script. */
const CHAPTERS = 16;
const startedChapters = (page: Page) => page.locator('main section[data-ready]');

/** Open the page and wait until the script of the chapter runs. */
async function openChapter(page: Page, id: string): Promise<Locator> {
  await page.goto(`./#${id}`);
  const chapter = page.locator(`#${id}`);
  await expect(chapter).toHaveAttribute('data-ready');
  return chapter;
}

test('every chapter starts, fits the screen and is accessible', async ({ page }) => {
  await page.goto('');
  const chapters = await page.locator('main section[id]').evaluateAll((all) =>
    all.map(({ id }) => id)
  );
  for (const id of chapters) {
    await page.locator(`#${id}`).scrollIntoViewIfNeeded();
  }
  await expect(startedChapters(page)).toHaveCount(CHAPTERS);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ).toBe(true);
  await expectAccessible(page, (axe) =>
    axe
      // The mark behind the picked half of a switch is a drawing, and axe sees the colour around it.
      .exclude('.toggle [aria-pressed=true]')
      // The next check has this rule for the page alone.
      .disableRules('landmark-unique'));
  // The app in a frame has a header of its own.
  await expectAccessible(
    page,
    (axe) => axe.exclude('iframe').withRules('landmark-unique'),
  );
});

test('the page keeps its height when the scripts arrive', async ({ page, browser }) => {
  const heights = (view: Page) =>
    view.locator('main section[id]').evaluateAll((all) =>
      all.map((section) => `${section.id} ${Math.round(section.getBoundingClientRect().height)}`)
    );
  await page.goto('');
  await expect(startedChapters(page)).toHaveCount(CHAPTERS);

  const context = await browser.newContext({
    baseURL: preview,
    viewport: page.viewportSize(),
  });
  await context.route('**/*.js', (route) => route.abort());
  const early = await context.newPage();
  await early.goto('');
  for (const view of [page, early]) {
    await view.evaluate(() => document.fonts.ready);
  }
  expect(await heights(early)).toEqual(await heights(page));
  await context.close();
});

test('without scripts the page has its text, its charts and a picture of the system', async ({ page, browser }) => {
  const context = await browser.newContext({
    baseURL: preview,
    viewport: page.viewportSize(),
    javaScriptEnabled: false,
  });
  const still = await context.newPage();
  await still.goto('');
  await expect(
    still.getByRole('img', { name: /^A web app, services, a worker/ }),
  ).toBeVisible();
  await expect(still.locator('#benchmarks [data-chart]').first()).toBeVisible();
  await expect(still.locator('#agents')).toContainText('Jonas');
  await context.close();
});

test('the header leads to a chapter and names it', async ({ page }) => {
  await page.goto('');
  if (isPhone(page)) await page.getByRole('button', { name: 'Menu' }).click();
  else {
    await page.locator('#jobs').scrollIntoViewIfNeeded();
    await page.locator('.bar .where').click();
  }
  const link = page.locator('.toc a[href$="#deploy"]');
  await link.click();
  await expect(link).toBeHidden();
  await expect(page.locator('#deploy h2')).toBeInViewport();
  await expect(page.locator('.bar .where')).toHaveText(/Deployment/);
});

test('the header and the footer lead to the documentation', async ({ page }) => {
  const hub = page.getByRole('heading', { level: 1, name: 'NetScript Documentation' });
  await page.goto('');
  const docs = page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Docs' });
  if (isPhone(page)) await page.getByRole('button', { name: 'Menu' }).click();
  await docs.click();
  await expect(hub).toBeVisible();

  await page.goto('');
  const footer = page.locator('.foot');
  const title = footer.getByRole('link', { name: 'Documentation' });
  // The three titles stand on one line, and the first link of the group takes no press of the title.
  const lines = await footer.locator('b').evaluateAll((titles) =>
    titles.map((title) => {
      const text = document.createRange();
      text.selectNodeContents(title.firstElementChild ?? title);
      const group = title.parentElement!.getBoundingClientRect();
      return Math.round(text.getBoundingClientRect().top - group.top);
    })
  );
  expect(new Set(lines).size).toBe(1);
  await title.scrollIntoViewIfNeeded();
  const pressed = await title.evaluate((link) => {
    const { left, top, height } = link.getBoundingClientRect();
    const rows = Array.from({ length: Math.round(height) }, (_, row) => top + row + .5);
    return rows.filter((y) => document.elementFromPoint(left + 8, y) === link).length;
  });
  expect(pressed).toBeGreaterThanOrEqual(44);
  await title.click();
  await expect(hub).toBeVisible();
});

test('search opens from the keyboard and finds a guide', async ({ page }) => {
  await page.goto('');
  await page.keyboard.press('Control+k');
  const search = page.getByRole('dialog');
  await search.getByRole('combobox', { name: 'Search documentation' }).fill(
    'background jobs',
  );
  await expect(search.getByRole('listbox').getByRole('option').first())
    .toBeVisible();
  await page.keyboard.press('Escape');
  await expect(search).toBeHidden();
});

test('the system grows, and its parts answer to the keyboard', async ({ page }) => {
  await page.goto('');
  const system = page.locator('#net');
  const said = system.locator('.net__say');
  const parts = system.locator('.net__in').getByRole('button');
  await expect(parts.first()).toBeVisible();
  await system.getByRole('button', { name: 'Cluster' }).click();
  await expect(said).toHaveText(/as many copies as they need/);

  const before = await said.textContent();
  await parts.first().focus();
  await page.keyboard.press('Enter');
  await expect(said).not.toHaveText(before!);

  // The keys still work after the visitor has drawn the scale.
  const { x, y, width, height } = (await system.locator('.net__bar').boundingBox())!;
  await page.mouse.move(x + width - 12, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + 20, y + height / 2, { steps: 4 });
  await page.mouse.up();
  const app = system.getByRole('button', { name: 'One app' });
  await expect(app).toHaveAttribute('aria-pressed', 'true');
  await system.getByRole('button', { name: 'Cluster' }).focus();
  await page.keyboard.press('Enter');
  await expect(app).toHaveAttribute('aria-pressed', 'false');
});

test('a theme that is picked while another one loads is the theme of every window', async ({ page }) => {
  let release = () => {};
  const picked = new Promise<void>((resolve) => release = resolve);
  await page.route('**/assets/fresh-ui/presets/*.css', async (route) => {
    await picked;
    await route.continue();
  });
  const agents = await openChapter(page, 'agents');
  const loading = page.waitForRequest('**/assets/fresh-ui/presets/*.css');
  await agents.locator('.views').scrollIntoViewIfNeeded();
  await loading;

  const themes = page.locator('#interface').getByRole('group', { name: 'Theme' });
  await expect(page.locator('#interface')).toHaveAttribute('data-ready');
  /** Pick two themes at once. Every window ends with the second one. */
  const pickTwo = async (first: number, second: number, then = () => {}) => {
    const theme = await themes.evaluate((group, picks) => {
      const buttons = group.querySelectorAll('button');
      for (const index of picks) buttons[index].click();
      return buttons[picks[1]].value;
    }, [first, second]);
    then();
    for (const chapter of ['#agents', '#interface']) {
      const frame = page.locator(`${chapter} iframe`);
      await frame.scrollIntoViewIfNeeded();
      await expect(frame).toHaveAttribute('data-on');
      await expect(frame.contentFrame().locator('html')).toHaveAttribute('data-preset', theme);
    }
  };
  await pickTwo(1, 3, release);
  // Now both windows are open, and their files come from the cache or the network.
  await pickTwo(4, 0);
});

test('a theme that does not load leaves the one before', async ({ page }) => {
  let release = () => {};
  const picked = new Promise<void>((resolve) => release = resolve);
  const themes = page.locator('#interface').getByRole('group', { name: 'Theme' });
  await page.route('**/assets/fresh-ui/presets/*.css', async (route) => {
    await picked;
    await (route.request().url().endsWith('/brutal.css') ? route.abort() : route.continue());
  });
  const agents = await openChapter(page, 'agents');
  const loading = page.waitForRequest('**/assets/fresh-ui/presets/*.css');
  await agents.locator('.views').scrollIntoViewIfNeeded();
  await loading;
  await expect(page.locator('#interface')).toHaveAttribute('data-ready');
  const first = await themes.locator('[aria-pressed=true]').getAttribute('value');

  await themes.locator('[value=brutal]').click();
  release();
  const frame = agents.locator('iframe');
  await expect(frame).toHaveAttribute('data-on');
  await expect(frame.contentFrame().locator('html')).toHaveAttribute('data-preset', first!);

  await themes.locator('[value=fluent]').click();
  await expect(frame.contentFrame().locator('html')).toHaveAttribute('data-preset', 'fluent');

  // The console names the file that is missing, and nothing else is wrong.
  expect(errors.join()).toContain('brutal');
  const others = errors.filter((error) => !/brutal|ERR_FAILED/.test(error));
  errors.splice(0, errors.length, ...others);
});

/**
 * The other tests ask for less motion. Two faults of Chromium 158 and 159 crash the tab, so a page
 * that comes near them is an error: a view transition that ends while the clip path of its picture
 * still moves, and one that starts in a frame while something in that frame moves.
 */
async function withMotion(page: Page): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript(() => {
    const start = Document.prototype.startViewTransition;
    Document.prototype.startViewTransition = function (this: Document, update) {
      const pages = [
        top!.document,
        ...[...top!.document.querySelectorAll('iframe')]
          .flatMap(({ contentDocument }) => contentDocument ?? []),
      ];
      const moving = (page: Document, isPicture: boolean) =>
        page.getAnimations().some(({ effect, playState }) =>
          playState === 'running' && isPicture ===
            Boolean((effect as KeyframeEffect).pseudoElement?.startsWith('::view-transition'))
        );
      if (pages.some((page) => moving(page, true))) {
        console.error('A view transition starts while the picture of another one moves.');
      }
      if (this !== top!.document && moving(this, false)) {
        console.error('A frame starts a view transition while something in it moves.');
      }
      return start.call(this, update);
    };
  });
}

/** Wait until the circle of a change grows: on the page, or in the frame that `selector` finds. */
async function waitForCircle(page: Page, selector = ''): Promise<void> {
  await page.waitForFunction((selector) => {
    const changed = selector
      ? document.querySelector<HTMLIFrameElement>(selector)!.contentDocument!
      : document;
    return changed.getAnimations().some(({ effect, playState }) =>
      playState === 'running' &&
      (effect as KeyframeEffect).pseudoElement === '::view-transition-new(root)'
    );
  }, selector);
}

test('with motion, each view opens in full', async ({ page }) => {
  await withMotion(page);
  const agents = await openChapter(page, 'agents');
  const views = agents.locator('.views');
  const frame = agents.locator('iframe');
  await views.locator('.views__frame').scrollIntoViewIfNeeded();
  await expect(frame).toHaveAttribute('data-on');
  for (const view of ['report', 'form', 'app']) {
    if (view !== 'report') await views.locator(`.words [value=${view}]`).click();
    await expect(views).toHaveAttribute('data-writing');
    await expect(views).not.toHaveAttribute('data-writing');
    const shown = frame.contentFrame().locator(`[data-view=${view}]`);
    await expect(shown).toBeVisible();
    // Nothing of the view stays behind its circle.
    await expect.poll(() =>
      shown.evaluate((element) => element.getAnimations({ subtree: true }).length)
    ).toBe(0);
  }

  // The views change their theme while they are on the screen.
  await frame.scrollIntoViewIfNeeded();
  await page.locator('#interface .words [value=bloom]')
    .evaluate((button: HTMLElement) => button.click());
  await waitForCircle(page, '#agents iframe');
  await expect(frame).toBeInViewport();
  await expect(frame.contentFrame().locator('html')).toHaveAttribute('data-preset', 'bloom');
});

test('with motion, themes and schemes can change faster than they open', async ({ page }) => {
  await withMotion(page);
  await openChapter(page, 'interface');
  const themes = page.locator('#interface').getByRole('group', { name: 'Theme' });
  const preview = page.locator('#interface iframe');
  await expect(preview).toHaveAttribute('data-on');
  await themes.evaluate((group) => scrollBy(0, group.getBoundingClientRect().top - 100));
  const press = (selector: string) =>
    page.locator(selector).evaluate((button: HTMLElement) => button.click());
  const before = await page.locator('html').getAttribute('data-scheme');
  for (const theme of ['fluent', 'terminal', 'bloom']) {
    await press(`#interface .words [value=${theme}]`);
    await waitForCircle(page, '#interface iframe');
    // The page changes while the theme still opens, and changes back while it opens itself.
    await press('[data-scheme-button]');
    await waitForCircle(page);
    await press('[data-scheme-button]');
    await expect(page.locator('html')).toHaveAttribute('data-scheme', before!);
    await waitForCircle(page);
  }
  await expect(preview.contentFrame().locator('html')).toHaveAttribute('data-preset', 'bloom');
});

test('with motion, a theme also changes on a screen with a spinner', async ({ page }) => {
  await withMotion(page);
  await openChapter(page, 'interface');
  const preview = page.locator('#interface iframe');
  await expect(preview).toHaveAttribute('data-on');
  const screen = preview.contentFrame().locator('html');
  /** What moves in the app: a spinner, and a mask that follows the scroll of a row. */
  const moving = () =>
    screen.evaluate((root) =>
      root.ownerDocument.getAnimations()
        .filter(({ playState }) => playState === 'running')
        .map((animation) => (animation as CSSAnimation).animationName ?? 'the circle')
        .sort()
    );
  // The side of the app opens this screen. A narrow window hides it.
  await screen.locator('a[href*="component=components"]').first()
    .evaluate((link: HTMLElement) => link.click());
  await expect(screen).toHaveAttribute('data-preview-ready', 'components');
  await expect.poll(moving).toEqual(['ns-spin', 'shop-more']);
  const sheets = await screen.locator('style').count();
  await preview.evaluate((frame) => frame.scrollIntoView({ block: 'center' }));
  // The second theme comes while the first one still opens.
  for (const theme of ['fluent', 'bloom']) {
    await page.locator(`#interface .words [value=${theme}]`)
      .evaluate((button: HTMLElement) => button.click());
    await waitForCircle(page, '#interface iframe');
    expect(await moving()).toEqual(['the circle']);
  }
  await expect(screen).toHaveAttribute('data-preset', 'bloom');
  // Everything moves again, and nothing of the change stays behind.
  await expect(screen.locator('style')).toHaveCount(sheets);
  await expect.poll(moving).toEqual(['ns-spin', 'shop-more']);
});

test('a link in the app opens a part of its screen, and a theme keeps it there', async ({ page }) => {
  await openChapter(page, 'interface');
  const preview = page.locator('#interface iframe');
  await expect(preview).toHaveAttribute('data-on');
  const screen = preview.contentFrame().locator('html');
  const shown = () =>
    screen.evaluate((root) => {
      const { top } = root.querySelector('#products')!.getBoundingClientRect();
      const cards = [...root.querySelectorAll<HTMLElement>('.shop-grid > *')].filter((card) => {
        const { top, bottom } = card.getBoundingClientRect();
        return bottom > 0 && top < root.clientHeight;
      });
      return {
        // The part stands in the upper quarter of the window, below the header of the app.
        isInPlace: top > 60 && top < root.clientHeight / 4,
        hidden: cards.filter(({ style }) => style.visibility === 'hidden').length,
      };
    });
  await screen.locator('a[href*="part=products"]').first()
    .evaluate((link: HTMLElement) => link.click());
  await expect(screen).toHaveAttribute('data-preview-ready', 'components');
  await expect.poll(shown).toEqual({ isInPlace: true, hidden: 0 });
  for (const theme of ['terminal', 'cupertino', 'fluent']) {
    await page.locator(`#interface .words [value=${theme}]`)
      .evaluate((button: HTMLElement) => button.click());
    await expect(screen).toHaveAttribute('data-preset', theme);
    await expect.poll(shown, { message: theme }).toEqual({ isInPlace: true, hidden: 0 });
  }
});

test('a busy browser does not keep a chapter from playing', async ({ page }) => {
  await withMotion(page);
  await page.addInitScript(() => {
    // A busy browser tells in one call that an element was off the screen and that it is on it.
    const Observer = IntersectionObserver;
    globalThis.IntersectionObserver = class extends Observer {
      constructor(run: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        const before = (
          { target, time, rootBounds, boundingClientRect, intersectionRect }:
            IntersectionObserverEntry,
        ) => ({
          target,
          time,
          rootBounds,
          boundingClientRect,
          intersectionRect,
          intersectionRatio: 0,
          isIntersecting: false,
        });
        super((entries, observer) =>
          run(
            entries.flatMap((entry) => entry.isIntersecting ? [before(entry), entry] : [entry]),
            observer,
          ), options);
      }
    };
  });
  const views = (await openChapter(page, 'agents')).locator('.views');
  await expect(async () => {
    await views.evaluate((figure) => figure.scrollIntoView({ block: 'center' }));
    await expect(views.locator('iframe')).toHaveAttribute('data-on', '', { timeout: 1000 });
  }).toPass();
  await expect(views.locator('iframe').contentFrame().locator('[data-view=report]')).toBeVisible();
  await expect(views).not.toHaveAttribute('data-writing');
  await expect(views.locator('.views__code > pre[data-on] .ln[data-off]')).toHaveCount(0);

  // The header has the name of the chapter, until the reader goes back to the title.
  await expect(page.locator('.bar')).toHaveAttribute('data-mark');
  await page.evaluate(() => scrollTo(0, 0));
  await expect(page.locator('.bar')).not.toHaveAttribute('data-mark');
});

test('the table of functions fits narrow windows', async ({ page }) => {
  for (const width of isPhone(page) ? [320, 359, 360] : [900]) {
    await page.setViewportSize({ width, height: 900 });
    const table = (await openChapter(page, 'parts')).locator('.parts');
    await expect(table.locator('tbody tr').first()).toBeVisible();
    // No text ends behind the edge of the table, and the texts of a row do not lie over each other.
    expect(
      await table.evaluate((element) => {
        const end = element.getBoundingClientRect().right + 0.5;
        return [...element.querySelectorAll('tbody tr')].filter((row) => {
          const texts = [...row.querySelectorAll('th a, td:nth-child(2), td code')]
            .map((text) => text.getBoundingClientRect()).filter((box) => box.width > 0);
          const [name, description, code] = texts;
          const over = (a: DOMRect, b: DOMRect) =>
            a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
          return texts.length < 3 || texts.some((box) => box.right > end) ||
            over(name, code) || over(description, code);
        }).map((row) => row.textContent);
      }),
      `${width} px`,
    ).toEqual([]);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
      `${width} px`,
    ).toBe(width);
  }
});

test('the window of the themes has the height that ends below a row of cards', async ({ page }) => {
  const { width, height } = page.viewportSize()!;
  for (const size of isPhone(page) ? [320, width, 480, 768] : [900, width]) {
    await page.setViewportSize({ width: size, height });
    await page.goto('');
    const view = (await openChapter(page, 'interface')).locator('.themes__view');
    await expect(view.locator('iframe')).toHaveAttribute('data-on');
    const [has, wants] = await view.evaluate((element: HTMLElement) => [
      getComputedStyle(element).height,
      element.style.height,
    ]);
    expect(has, `${size} px`).toBe(wants);
  }
});

test('a press while the scheme opens reaches the button below the picture', async ({ page }) => {
  await withMotion(page);
  await openChapter(page, 'interface');
  const themes = page.locator('#interface').getByRole('group', { name: 'Theme' });
  const preview = page.locator('#interface iframe');
  await expect(preview).toHaveAttribute('data-on');
  await themes.evaluate((group) => scrollBy(0, group.getBoundingClientRect().top - 100));
  const scheme = page.locator('[data-scheme-button]');
  await scheme.click();
  await waitForCircle(page);
  const terminal = themes.locator('[value=terminal]');
  const presses = await terminal.evaluateHandle((button: HTMLElement) => {
    const keys: boolean[] = [];
    button.addEventListener('click', ({ ctrlKey }) => keys.push(ctrlKey));
    return keys;
  });
  const { x, y, width, height } = (await terminal.boundingBox())!;
  await page.keyboard.down('Control');
  await page.mouse.click(x + width / 2, y + height / 2);
  await page.keyboard.up('Control');
  await expect(terminal).toHaveAttribute('aria-pressed', 'true');
  // The press arrives once, with its key.
  expect(await presses.jsonValue()).toEqual([true]);
  await expect(preview.contentFrame().locator('html')).toHaveAttribute('data-preset', 'terminal');

  // Of two presses in one moment the first one counts.
  await scheme.evaluate((button: HTMLElement) => button.click());
  await waitForCircle(page);
  await terminal.evaluate((button) => {
    const { x: clientX, y: clientY } = button.getBoundingClientRect();
    for (const ctrlKey of [false, true]) {
      document.documentElement.dispatchEvent(
        new MouseEvent('click', {
          bubbles: true,
          clientX: clientX + 9,
          clientY: clientY + 9,
          ctrlKey,
        }),
      );
    }
  });
  await expect.poll(() => presses.jsonValue()).toEqual([true, false]);
});

/** The background of an element in the three values that a screen has. */
function colorOf(element: Element): number[] {
  const context = document.createElement('canvas').getContext('2d')!;
  context.fillStyle = getComputedStyle(element).backgroundColor;
  context.fillRect(0, 0, 1, 1);
  return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
}

test('the components follow the values and forms that are picked', async ({ page }) => {
  const components = await openChapter(page, 'components');
  const send = components.getByRole('button', { name: 'Invite', exact: true });
  await expect(send).toBeVisible();
  const command = components.locator('.own__command code');

  // On a phone the choices of one value are on the screen.
  if (isPhone(page)) await components.getByRole('button', { name: 'Color', exact: true }).click();
  await components.getByRole('button', { name: 'Green', exact: true }).click();
  await expect(command).toContainText("--primary '#0f7a5a'");
  await expect.poll(() => send.evaluate(colorOf)).toEqual([15, 122, 90]);
  await expect(components.getByRole('link', { name: 'Open this theme in the builder' }))
    .toHaveAttribute('href', /preset=.*primary-0f7a5a/);

  await components.getByRole('button', { name: /^Buttons, form 1 of/ }).click();
  await expect(command).toContainText('--buttons lip');
  await expect(components.getByRole('button', { name: /^Buttons, form 2 of/ })).toBeVisible();

  const tokens = components.locator('.river');
  await expect(tokens.locator('.field')).toContainText('primary-0f7a5a');
  await tokens.getByRole('button', { name: 'Figma' }).click();
  await expect(tokens.locator('.field')).toContainText('--preset https://');
});

/** Where the name of each part of the wall stands, and which parts lie over each other. */
function placesOf(wall: Element): { names: Record<string, number>; over: string[] } {
  const parts = [...wall.shadowRoot!.querySelectorAll('.part')].map((part) => {
    const { left, right, top } = part.querySelector('.part__name')!.getBoundingClientRect();
    const boxes = [...part.querySelector('.part__stage')!.children].map((child) =>
      child.getBoundingClientRect()
    );
    return {
      name: part.getAttribute('aria-label')!,
      left: Math.min(left, ...boxes.map((box) => box.left)),
      right: Math.max(right, ...boxes.map((box) => box.right)),
      top,
      bottom: Math.max(...boxes.map((box) => box.bottom)),
    };
  });
  const { top } = wall.getBoundingClientRect();
  return {
    names: Object.fromEntries(parts.map((part) => [part.name, Math.round(part.top - top)])),
    over: parts.flatMap((one) =>
      parts.filter((other) =>
        other !== one && other.top >= one.top && other.top < one.bottom &&
        other.left < one.right && other.right > one.left
      ).map((other) => `${other.name} over ${one.name}`)
    ),
  };
}

test('every form of a component has its own room', async ({ page }) => {
  // The columns of a desktop are the narrowest here.
  if (!isPhone(page)) await page.setViewportSize({ width: 1200, height: 900 });
  const components = await openChapter(page, 'components');
  const wall = components.locator('.own__wall');
  const names = components.locator('button.part__name');
  await expect(names).toHaveCount(10);
  const first = await wall.evaluate(placesOf);
  if (isPhone(page)) await components.getByRole('button', { name: 'Density', exact: true }).click();
  await components.getByRole('button', { name: 'Comfortable', exact: true }).click();
  const places = { ...await wall.evaluate(placesOf), over: [] };
  // On a phone the parts stand one below the other and take the room that they need.
  if (!isPhone(page)) expect(places).toEqual(first);
  for (const name of await names.all()) {
    const label = await name.getAttribute('aria-label');
    const count = Number(/of (\d+)/.exec(label!)![1]);
    // A click fails when something lies over the button.
    for (let form = 1; form <= count; form++) {
      await name.click({ timeout: 3000 });
      // No name moves away from the pointer, and no part reaches the next one.
      expect(await wall.evaluate(placesOf), `${label}`).toEqual(places);
    }
    await expect(name).toHaveAttribute('aria-label', label!);
  }
});

test('the parts of a ring go all the way round', async ({ page }) => {
  const components = await openChapter(page, 'components');
  const arcs = components.locator("[data-shape='arc']");
  await expect(arcs).toHaveCount(4);
  const angles = await arcs.evaluateAll((all) =>
    all.map((arc) => {
      const [, angle] = getComputedStyle(arc).maskImage.match(/rgb\(0, 0, 0\) ([\d.]+)deg/)!;
      return Number(angle);
    })
  );
  expect(angles.reduce((sum, angle) => sum + angle, 0)).toBeGreaterThan(350);
});

test('a pick counts before the components have played their example', async ({ page }) => {
  await page.route('**/landing-files/wall.js', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.continue();
  });
  const components = await openChapter(page, 'components');
  const tokens = components.locator('.river');
  const code = await tokens.locator('.field code').textContent();
  await tokens.getByRole('button', { name: 'Figma' }).click();
  await tokens.getByRole('button', { name: 'Builder' }).click();
  await expect(tokens.locator('.field code')).toHaveText(code!);

  // Only the values are on the screen, so the example has not begun.
  await components.locator('.own__values').evaluate((values) => {
    scrollTo(0, values.getBoundingClientRect().bottom + scrollY - innerHeight + 40);
  });
  const command = components.locator('.own__command code');
  const green = components.getByRole('button', { name: 'Green', exact: true });
  await green.click();
  await expect(command).toHaveText("netscript ui:theme --primary '#0f7a5a'");
  await expect(components.locator('[data-part-theme]').first()).toHaveAttribute(
    'data-value-color',
    'green',
  );
  await components.locator('.own__wall').scrollIntoViewIfNeeded();
  await page.waitForTimeout(2500);
  await expect(command).toHaveText("netscript ui:theme --primary '#0f7a5a'");
});

test('the example plays without moving what follows', async ({ page }) => {
  const { width, height: windowHeight } = page.viewportSize()!;
  const components = page.locator('#components');
  const command = components.locator('.own__command code');
  const height = () => components.evaluate((section) => section.getBoundingClientRect().height);
  for (const size of isPhone(page) ? [width, 480] : [width, 699, 980]) {
    // From the top of the page, so the example has not begun.
    await page.setViewportSize({ width: size, height: windowHeight });
    await page.goto('');
    await page.evaluate(() => document.fonts.ready);
    const before = await height();
    await expect(async () => {
      await components.locator('.own__wall').evaluate((wall) => {
        scrollTo(0, wall.getBoundingClientRect().top + scrollY - 200);
      });
      await expect(command).toContainText('--primary', { timeout: 1500 });
    }).toPass();
    await expect(command).toContainText(/--shadows soft --(chart|dates|buttons)/, {
      timeout: 10_000,
    });
    expect(await height(), `${size} px`).toBe(before);
  }
});

test('a kind that is picked early is on the screen when the components arrive', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/landing-files/wall.js', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.continue();
  });
  const components = await openChapter(page, 'components');
  const charts = components.getByRole('button', { name: 'Charts', exact: true });
  await charts.click();
  await expect(charts).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await components.locator('.part--time').boundingBox())?.x)
    .toBeLessThan(40);
  await expect(charts).toHaveAttribute('aria-pressed', 'true');
});

test('a file that the server refuses once is asked for again', async ({ page }) => {
  const refused = new Set<string>();
  await page.route('**/landing-files/*.json', async (route) => {
    const address = route.request().url();
    if (refused.has(address)) return await route.continue();
    refused.add(address);
    await route.fulfill({ status: 503 });
  });
  await page.goto('./#benchmarks');
  for (const id of ['benchmarks', 'parts']) {
    const chapter = page.locator(`#${id}`);
    await chapter.scrollIntoViewIfNeeded();
    await expect(chapter).toHaveAttribute('data-ready', { timeout: 10_000 });
  }
  expect(refused.size).toBeGreaterThan(1);
  // Each file was refused once. The browser writes a line about it that does not name the file.
  const answers = [...refused].map((address) => `503 ${address}`);
  expect(errors.filter((error) => error.startsWith('503 ')).sort()).toEqual(answers.sort());
  const others = errors.filter((error) =>
    !answers.includes(error) && !/^Failed to load resource.*\b503\b/.test(error)
  );
  errors.splice(0, errors.length, ...others);
});

test('the page stays complete when the components do not load', async ({ page }) => {
  await page.route('**/landing-files/wall.js', (route) => route.abort());
  const components = await openChapter(page, 'components');
  await expect(components.locator('.own')).toBeHidden();
  await expect(components.locator('.river')).toBeVisible();
  const others = errors.filter((error) => !/wall\.js|ERR_FAILED/.test(error));
  errors.splice(0, errors.length, ...others);
});

test('the arrow keys go through the types of a sample, also when it is folded', async ({ page }) => {
  const client = await openChapter(page, 'client');
  const code = client.locator('.rename pre.code').first();
  await code.focus();
  const names = await code.locator('[data-type]').count();
  for (let step = 0; step < names; step++) {
    await page.keyboard.press('ArrowRight');
  }
  await expect(page.getByRole('tooltip')).toBeVisible();
});

test('jobs, commands and the stream of changes answer to their buttons', async ({ page }) => {
  const jobs = await openChapter(page, 'jobs');
  const news = jobs.locator('.timeline__controls p');
  const first = await news.textContent();
  await jobs.getByRole('button', { name: 'Enqueue a job' }).click();
  await expect(news).not.toHaveText(first!);

  const command = jobs.locator('.command');
  await command.getByRole('button', { name: 'Same request again' }).click();
  await expect(command.locator('.command__writes')).toContainText(
    'nothing to write',
  );

  const live = await openChapter(page, 'live');
  const colorOf = (code: Locator) => code.evaluate((element) => getComputedStyle(element).color);
  const waiting = await colorOf(live.locator('.log li:not([data-done]) code').first());
  await live.getByRole('button', { name: 'Start the stream' }).click();
  await expect(live.locator('.live__controls p')).toHaveText(
    /Everyone has every commit/,
  );
  // The code of a commit that everybody has steps back, with all of its parts. A phone has no parts.
  const delivered = live.locator('.log li[data-done] code').first();
  const quiet = await colorOf(delivered);
  expect(quiet).not.toBe(waiting);
  const parts = await delivered.locator('i').all();
  expect(parts.length > 0).toBe(!isPhone(page));
  for (const part of parts) expect(await colorOf(part)).toBe(quiet);
  await live.getByRole('button', { name: 'Stop the stream' }).click();
  await live.getByRole('button', { name: 'Change a row' }).click();
  await expect(live.locator('.live__controls p')).toHaveText(
    /stays in the log/,
  );
});

test('each kind of work and of sign-in has its text and its link', async ({ page }) => {
  for (const id of ['jobs', 'sign-in']) {
    const chapter = await openChapter(page, id);
    const text = chapter.locator('.words__text').filter({ visible: true });
    const tabs = chapter.getByRole('tab').filter({ visible: true });
    const links: (string | null)[] = [];
    await tabs.first().focus();
    for (let index = 0; index < await tabs.count(); index++) {
      if (index > 0) await page.keyboard.press('ArrowRight');
      await expect(tabs.nth(index)).toHaveAttribute('aria-selected', 'true');
      await expect(text).toHaveCount(1);
      await expect(chapter.getByRole('tabpanel')).toBeVisible();
      links.push(await text.getByRole('link').getAttribute('href'));
      await page.keyboard.press('Tab');
      await expect(text.getByRole('link')).toBeFocused();
      await page.keyboard.press('Shift+Tab');
      await expect(tabs.nth(index)).toBeFocused();
    }
    expect(links.length).toBeGreaterThan(2);
    expect(new Set(links).size).toBe(links.length);
  }
});

test('a tool call waits for an approval, and the finder searches the exports', async ({ page }) => {
  const agents = await openChapter(page, 'agents');
  const chat = agents.locator('.chat');
  const badge = chat.locator('.badge');
  await chat.getByRole('button', { name: 'As an admin' }).click();
  await expect(badge).toHaveText('Waiting');
  await chat.getByRole('button', { name: 'Approve' }).click();
  await expect(badge).toHaveText('Done');
  await chat.getByRole('button', { name: 'As a viewer' }).click();
  await expect(badge).toHaveText('Forbidden');

  // The narrowest columns of a phone and of a desktop.
  await page.setViewportSize({ width: isPhone(page) ? 320 : 900, height: 900 });
  const finder = agents.locator('.finder');
  const results = finder.getByRole('listitem');
  await finder.scrollIntoViewIfNeeded();
  await expect(results.first()).toBeVisible();
  const before = await results.first().textContent();
  const height = () => finder.evaluate((element) => element.getBoundingClientRect().height);
  const room = await height();
  await finder.getByRole('button', { name: 'rate limit' }).click();
  await expect(results.first()).not.toHaveText(before!);
  await expect(results.first()).toContainText(/rate/i);
  expect(await height()).toBe(room);
  await finder.getByRole('searchbox').fill('encryption');
  await expect(results).toHaveCount(1);
  await expect(results).toContainText('No function has this name.');
  const answer = results.locator('p');
  expect(await answer.evaluate((p) => p.scrollHeight - p.clientHeight)).toBeLessThanOrEqual(1);
  expect(await height()).toBe(room);

  // The longest names and addresses are whole, and end above the next result.
  await finder.getByRole('searchbox').fill('NotificationsPostgresSchema');
  await expect(results.first()).toContainText('NotificationsPostgresSchema');
  for (const width of isPhone(page) ? [320, 340, 360, 480] : [900, 1200, 1280, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const cut = await results.evaluateAll((rows) =>
      rows.filter((row) => row.getClientRects().length > 0).flatMap((row) =>
        [...row.querySelectorAll('b, code')].filter((text) =>
          text.scrollHeight > text.clientHeight + 1 ||
          text.getBoundingClientRect().bottom > row.getBoundingClientRect().bottom
        ).map((text) => text.textContent)
      )
    );
    expect(cut, `${width} px`).toEqual([]);
  }
});

test('the trace shows the statement of a query, and a button shows every span', async ({ page }) => {
  const trace = await openChapter(page, 'trace');
  const query = trace.locator('details:has(> .trace__span)', { hasText: 'INSERT invitations' });
  await expect(query.locator('.trace__detail')).toBeHidden();
  await query.locator('summary').click();
  await expect(query.locator('.trace__detail')).toContainText('insert into "app"."invitations"');
  await expect(query.locator('.c-keyword').first()).toHaveText(/^insert into/);

  const spans = trace.locator('.trace__process > summary, .trace__span').filter({ visible: true });
  const main = await spans.count();
  const button = trace.getByRole('button', { name: /^Show all \d+ spans$/ });
  const all = Number((await button.textContent())!.match(/\d+/)![0]);
  expect(main).toBeLessThan(all);
  await button.click();
  await expect(spans).toHaveCount(all);
  await trace.getByRole('button', { name: 'Show the main spans' }).click();
  expect(await spans.count()).toBeLessThan(all);
});

test('a target shows its commands', async ({ page }) => {
  const deploy = await openChapter(page, 'deploy');
  const command = deploy.locator('.field code').first();
  await deploy.getByRole('button', { name: 'Windows server' }).click();
  await expect(command).toContainText('install');
  await deploy.getByRole('group', { name: 'Commands' }).getByRole('button', {
    name: 'logs',
  })
    .click();
  await expect(command).toContainText('logs');
});

test('every chart compares with the picked rival', async ({ page }) => {
  const benchmarks = await openChapter(page, 'benchmarks');
  const compared = benchmarks.locator('.compared');
  // A rival is an entry of a list on a phone and a word on a wide screen.
  const rivals = compared.locator('.rival');
  if (isPhone(page)) await rivals.getByRole('combobox').selectOption('Rails');
  else await rivals.getByRole('button', { name: 'Rails', exact: true }).click();
  await expect(compared.locator('#factor')).toBeVisible();
  for (const id of ['race', 'load', 'restart', 'frames']) {
    await expect(compared.locator(`#${id}`)).toBeVisible();
  }
  for (const chart of await compared.locator('figure').all()) {
    await expect(chart).toContainText('Rails');
  }
  await expect(benchmarks.locator('#all-results')).toHaveAttribute(
    'href',
    /vs=rails/,
  );
});

test('the comparison answers for the picked feature and framework', async ({ page }) => {
  const parts = await openChapter(page, 'parts');
  const matrix = parts.locator('.matrix');
  const answers = matrix.locator('.matrix__answers');
  const feature = matrix.locator('tbody tr').nth(5);
  const name = await feature.locator('.matrix__feature').textContent();
  if (isPhone(page)) {
    await matrix.getByRole('combobox').selectOption('Laravel');
    await feature.locator('.matrix__feature').click();
  } else await feature.getByRole('button', { name: /^Laravel,/ }).click();
  await expect(answers.locator('.matrix__question b')).toHaveText(name!);
  await expect(answers).toContainText('Laravel');
  await expect(answers.getByRole('link', { name: 'Read the docs' })).toHaveAttribute(
    'href',
    (await feature.getAttribute('data-page'))!,
  );
  await expect(answers.getByRole('link', { name: 'Source' })).toHaveAttribute(
    'href',
    /^https:/,
  );
});

test('a link to the results arrives at its table', async ({ page }) => {
  for (const name of ['All streaming results', 'All page results', 'All desktop results']) {
    await page.goto('');
    const href = await page.getByRole('link', { name }).getAttribute('href');
    await page.goto(href!);
    await expect(page.locator('.dashboard')).toHaveAttribute('data-ready', 'true');
    const table = page.locator(new URL(page.url()).hash);
    await expect(async () => {
      const { y } = (await table.boundingBox())!;
      expect(y).toBeGreaterThan(0);
      expect(y).toBeLessThan(200);
    }).toPass({ timeout: 5000 });
  }
});

test('a starter and the desktop window answer to their buttons', async ({ page }) => {
  const start = await openChapter(page, 'start');
  await start.getByRole('tab').first().focus();
  await page.keyboard.press('ArrowRight');
  const second = start.getByRole('tab').nth(1);
  await expect(second).toHaveAttribute('aria-selected', 'true');
  await expect(start.locator('.field code').first()).toContainText(
    `--from ${await second.getAttribute('value')}`,
  );

  const desktop = await openChapter(page, 'desktop');
  await desktop.getByRole('button', { name: 'Restart now' }).click();
  await expect(desktop.locator('.window__update')).toBeHidden();
  await desktop.getByRole('button', { name: 'Close the window' }).click();
  const open = desktop.getByRole('button', { name: /^Open / });
  await expect(open).toBeFocused();
  await open.click();
  await expect(desktop.locator('.window')).toBeVisible();
});

test('each starter has its command and its whole picture', async ({ page }) => {
  const start = await openChapter(page, 'start');
  const tabs = start.getByRole('tab');
  const starters = await tabs.evaluateAll((all) => all.map((tab) => tab.getAttribute('value')!));
  expect(starters).toContain('finance');
  // A tablet shows the picture of a wide screen, a phone its own.
  for (const width of [390, 768]) {
    await page.setViewportSize({ width, height: 900 });
    for (const [index, starter] of starters.entries()) {
      await tabs.nth(index).click();
      await expect(tabs.nth(index)).toHaveAttribute('aria-selected', 'true');
      await expect(start.locator('.field code').first()).toContainText(`--from ${starter}`);
      const picture = start.locator('.starter__view img:visible');
      await expect(picture).toHaveCount(1);
      await expect(async () => {
        const { src, cut } = await picture.evaluate((img: HTMLImageElement) => ({
          src: img.currentSrc,
          cut: img.naturalWidth / img.naturalHeight - img.clientWidth / img.clientHeight,
        }));
        expect(src).toContain(`/landing/${starter}-`);
        expect(Math.abs(cut)).toBeLessThan(.02);
      }).toPass({ timeout: 5000 });
    }
  }
});

test('the starters share one line, and the section keeps its height', async ({ page }) => {
  const start = await openChapter(page, 'start');
  await page.evaluate(() => document.fonts.ready);
  // Both sides of each rule in the styles, and the narrowest place next to the switch.
  for (const width of [320, 389, 390, 599, 600, 899, 900, 1038, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const { heights, lines, space } = await start.evaluate((section) => {
      const box = (element: Element) => element.getBoundingClientRect();
      const tabs = [...section.querySelectorAll<HTMLElement>('[role=tab]')];
      const heights = tabs.map((tab) => {
        tab.click();
        return Math.round(box(section).height);
      });
      const names = tabs.map(box);
      const paper = box(section.querySelector('.paper-set')!);
      const beside = paper.top < names[0].bottom;
      const edge = beside ? paper.left : box(section.querySelector('.starter')!).right;
      return {
        heights: new Set(heights).size,
        lines: new Set(names.map(({ top }) => Math.round(top))).size,
        space: edge - Math.max(...names.map(({ right }) => right)) - (beside ? 40 : 0),
      };
    });
    expect({ width, heights, lines }).toEqual({ width, heights: 1, lines: 1 });
    expect([width, space > 0]).toEqual([width, true]);
  }
});

test('no chapter changes its height while its script starts', async ({ page }) => {
  await page.addInitScript(() => {
    const heights: Record<string, number[]> = {};
    Object.assign(globalThis, { heights });
    addEventListener('DOMContentLoaded', () => {
      const observer = new ResizeObserver((entries) => {
        for (const { target, borderBoxSize: [{ blockSize }] } of entries) {
          (heights[target.id] ??= []).push(Math.round(blockSize));
        }
      });
      for (const chapter of document.querySelectorAll('main section[id]')) {
        observer.observe(chapter);
      }
    });
  });
  await page.goto('./#live');
  await expect(startedChapters(page)).toHaveCount(CHAPTERS);
  await page.waitForTimeout(500);
  const heights = await page.evaluate(() =>
    (globalThis as unknown as { heights: Record<string, number[]> }).heights
  );
  expect(Object.keys(heights).length).toBeGreaterThan(CHAPTERS);
  const changed = Object.entries(heights)
    .filter(([, all]) => Math.max(...all) - Math.min(...all) > 1);
  expect(changed).toEqual([]);
});

const linkPreview = (page: Page) => page.locator('.ns-link-preview__box');
/** The section that the preview shows. For a moment the one before it fades out. */
const shownSection = (page: Page) =>
  page.locator('.ns-link-preview__section[data-in]:not([data-out])');

/** Bring the paragraph of a link near the top of the window, and point at the link. */
async function pointAt(link: Locator): Promise<void> {
  const [x, y] = await link.evaluate((element) => {
    const top = element.closest('p')!.getBoundingClientRect().top + scrollY;
    scrollTo({ top: top - 160, behavior: 'instant' });
    const word = element.getClientRects()[0];
    return [word.x + word.width / 2, word.y + word.height / 2];
  });
  await link.page().mouse.move(x, y);
}

/** The heading that the link leads to, as its page has it today. */
async function headingOf(link: Locator): Promise<string> {
  const address = await link.evaluate((element) => (element as HTMLAnchorElement).href);
  const answer = await link.page().request.get(address);
  return await link.page().evaluate(([text, id]) => {
    const heading = new DOMParser().parseFromString(text, 'text/html').getElementById(id)!;
    for (const extra of heading.querySelectorAll('a[href^="#"], button, svg')) extra.remove();
    return heading.textContent!.replace(/\s+/g, ' ').trim();
  }, [await answer.text(), new URL(address).hash.slice(1)]);
}

/** Open the chapter about pages. It has no script of its own. */
async function openPages(page: Page): Promise<Locator> {
  await page.goto('./#pages');
  await expect(startedChapters(page)).not.toHaveCount(0);
  return page.locator('#pages');
}

/** Count how often a script asks for a page. The browser asks for it after a click. */
async function countRequests(page: Page, path: string): Promise<() => number> {
  let count = 0;
  await page.route(`**${path}`, async (route) => {
    if (route.request().resourceType() === 'fetch') count++;
    await route.continue();
  });
  return () => count;
}

test('pointing at a link shows its section, and a press opens the page', async ({ page }) => {
  await page.clock.install();
  const requests = await countRequests(page, '/web-layer/form/');
  const pages = await openPages(page);
  const link = pages.getByRole('link', { name: 'forms', exact: true });
  await pointAt(link);
  const section = shownSection(page);
  const heading = await headingOf(link);
  await expect(section.locator('.ns-link-preview__title')).toHaveText(heading);
  await expect(section.locator('.ns-link-preview__place')).toContainText(/\S.*Ready in \d+ ms/);
  await expect(section.locator('.ns-link-preview__code')).toContainText('.withForm(');
  await expect(section.locator('.ns-link-preview__code .c-property').first()).toBeVisible();

  // A slow pointer can go over the paragraph and the gap under it into the preview.
  const box = (await linkPreview(page).boundingBox())!;
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 10_000));
  for (const above of [28, 20, 12, 2]) {
    await page.mouse.move(box.x + 40, box.y - above);
    await page.clock.runFor(500);
  }
  await page.mouse.move(box.x + 40, box.y + 40);
  await page.clock.runFor(2000);
  await expect(section).toBeVisible();
  await page.clock.resume();
  expect(requests()).toBe(1);

  const address = await link.getAttribute('href');
  await page.mouse.down();
  await page.mouse.up();
  await expect(page).toHaveURL(new URL(address!, page.url()).href);
  await expect(page.getByRole('heading', { name: heading })).toBeInViewport();
});

test('every link to the documentation has a preview', async ({ page }) => {
  await openPages(page);
  await pointAt(page.locator('#pages a.docs').first());
  await expect(shownSection(page)).toBeVisible();
  const previews = await page.evaluate(async () => {
    const found: { address: string; title?: string; body?: string; fits?: boolean }[] = [];
    for (const link of document.querySelectorAll<HTMLAnchorElement>('main a.docs')) {
      dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      // The text of a choice that is not picked is hidden, with its link.
      const paragraph = link.closest('p')!;
      const wasHidden = paragraph.hidden;
      paragraph.hidden = false;
      paragraph.scrollIntoView({ block: 'center', behavior: 'instant' });
      const shown = () => document.querySelector('.ns-link-preview__section[data-in]');
      // The browser also tells where the real pointer is after the page has moved.
      for (let turn = 0; turn < 20 && !shown(); turn++) {
        link.dispatchEvent(
          new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }),
        );
        await new Promise((resolve) => setTimeout(resolve, 160));
      }
      const box = document.querySelector('.ns-link-preview__box')!.getBoundingClientRect();
      found.push({
        address: link.href,
        title: shown()?.querySelector('.ns-link-preview__title')?.textContent?.trim(),
        body: shown()?.querySelector('.ns-link-preview__code, .ns-link-preview__text')
          ?.textContent?.trim(),
        fits: box.left >= 0 && box.right <= document.documentElement.clientWidth &&
          document.documentElement.scrollWidth <= innerWidth,
      });
      paragraph.hidden = wasHidden;
    }
    return found;
  });
  expect(previews.length).toBeGreaterThan(40);
  expect(previews.filter(({ title, body, fits }) => !title || !body || !fits)).toEqual([]);
});

test('the preview answers to the keyboard, and Escape closes it', async ({ page }) => {
  const client = await openChapter(page, 'client');
  const link = client.getByRole('link', { name: 'createServiceClient()' });
  // The browser shows the focus after a key.
  await page.keyboard.press('Tab');
  await link.focus();
  const heading = await headingOf(link);
  await expect(shownSection(page).locator('.ns-link-preview__title')).toHaveText(heading);
  await expect(link).toHaveAccessibleDescription(new RegExp(`\\S.*${heading}`));
  // The pointer lies somewhere else, and that does not close it.
  await page.mouse.move(4, 300);
  await page.mouse.move(8, 340);
  await page.waitForTimeout(500);
  await expect(shownSection(page)).toBeVisible();
  // The preview repeats a link, so the Tab key does not stop there. A script can put the focus in.
  await expect(linkPreview(page)).toHaveAttribute('tabindex', '-1');
  await linkPreview(page).focus();
  await client.getByRole('heading').first().hover();
  await page.mouse.move(4, 300);
  await page.waitForTimeout(500);
  await expect(shownSection(page)).toBeVisible();
  const home = page.locator('header a').first();
  await home.focus();
  await expect(home).toBeFocused();
  await expect(page.locator('.ns-link-preview')).toHaveAttribute('hidden');
  // The focus only passes by, so nothing opens.
  const states = await link.evaluate(async (element) => {
    const back = document.activeElement as HTMLElement;
    (element as HTMLElement).focus();
    back.focus();
    const seen = new Set<boolean>();
    for (const end = performance.now() + 300; performance.now() < end;) {
      await new Promise(requestAnimationFrame);
      seen.add(document.querySelector('.ns-link-preview')!.hasAttribute('hidden'));
    }
    return [...seen];
  });
  expect(states).toEqual([true]);
  // The page scrolls to the link, so something else comes under the pointer.
  await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  await link.focus();
  await expect(shownSection(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.ns-link-preview')).toHaveAttribute('hidden');
  await expect(link).toBeFocused();
  await expect(link).toHaveAccessibleDescription('');
});

test('the preview scrolls with its paragraph, and closes when the page changes', async ({ page }) => {
  const live = await openChapter(page, 'live');
  const link = live.getByRole('link', { name: 'write-ahead log' });
  const isDark = await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches);
  const changes = [
    () => page.emulateMedia({ colorScheme: isDark ? 'light' : 'dark' }),
    () => page.locator('main').evaluate((main) => main.style.paddingTop = '40px'),
    () => page.setViewportSize({ width: page.viewportSize()!.width - 20, height: 880 }),
  ];
  for (const change of changes) {
    await page.mouse.move(2, 2);
    await pointAt(link);
    await expect(shownSection(page)).toBeVisible();
    const { x, y } = (await linkPreview(page).boundingBox())!;
    await page.mouse.move(x + 80, y + 80);
    const distance = async () =>
      (await linkPreview(page).boundingBox())!.y - (await link.boundingBox())!.y;
    const before = await distance();
    await page.evaluate(() => scrollBy({ top: 24, behavior: 'instant' }));
    await expect(shownSection(page)).toBeVisible();
    expect(await distance()).toBeCloseTo(before, 0);
    await change();
    await expect(page.locator('.ns-link-preview')).toHaveAttribute('hidden');
  }
});

test('near the lower edge of the window the preview stands above its paragraph', async ({ page }) => {
  const pages = await openPages(page);
  const link = page.getByRole('link', { name: 'forms', exact: true });
  const paragraph = pages.locator('p', { has: link });
  // The chapter needs room above its first paragraph. The rule for reduced motion spreads each change
  // of a style over one frame, and the next step has to find the chapter at its new place.
  await page.locator('#pages').evaluate((chapter) => {
    chapter.style.setProperty('transition', 'none', 'important');
    chapter.style.paddingTop = '400px';
  });
  await paragraph.evaluate((element) => {
    const { bottom } = element.getBoundingClientRect();
    scrollBy({ top: bottom - innerHeight + 30, behavior: 'instant' });
  });
  const word = (await link.boundingBox())!;
  await page.mouse.move(word.x + word.width / 2, word.y + 8);
  await expect(shownSection(page)).toBeVisible();
  const box = (await linkPreview(page).boundingBox())!;
  expect(box.y + box.height).toBeLessThan((await paragraph.boundingBox())!.y);
  expect(box.y).toBeGreaterThan(60);
});

test('the preview has the colors that the reader picked for the system', async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active' });
  const pages = await openPages(page);
  await pointAt(pages.getByRole('link', { name: 'forms', exact: true }));
  await expect(shownSection(page)).toBeVisible();
  const { found, wanted } = await page.evaluate(() => {
    const probe = document.createElement('i');
    probe.style.cssText = 'forced-color-adjust: none; color: CanvasText; background: Canvas; ' +
      'outline-color: Highlight';
    document.body.append(probe);
    const { color, backgroundColor, outlineColor } = getComputedStyle(probe);
    probe.remove();
    const [body, line, strand, live] = [
      ...document.querySelectorAll('.ns-link-preview__ink path, .ns-link-preview__live circle'),
    ].map((shape) => getComputedStyle(shape));
    const texts = document.querySelectorAll(
      '.ns-link-preview__section, .ns-link-preview__section *',
    );
    return {
      found: [
        body.fill,
        body.stroke,
        line.fill,
        strand.stroke,
        live.fill,
        ...new Set([...texts].map((it) => getComputedStyle(it).color)),
      ],
      wanted: [backgroundColor, color, color, color, outlineColor, color],
    };
  });
  expect(found).toEqual(wanted);
  // The keyboard goes into the preview, and the ring has to be seen on it.
  await page.keyboard.press('Shift');
  await linkPreview(page).focus();
  const ring = await linkPreview(page).evaluate((box) => {
    const { outlineStyle, outlineWidth, outlineColor } = getComputedStyle(box);
    return [outlineStyle, outlineWidth, outlineColor];
  });
  expect(ring).toEqual(['solid', '2px', wanted[4]]);
});

test('a link opens in a new tab, and the preview stays', async ({ page, context }) => {
  const components = await openChapter(page, 'components');
  // This link has an element inside.
  const link = components.getByRole('link', { name: 'ui:add', exact: true });
  await pointAt(link);
  await expect(shownSection(page)).toBeVisible();
  const address = await link.evaluate((element) => (element as HTMLAnchorElement).href);
  for (const target of [link.locator('code'), linkPreview(page)]) {
    const { x, y } = (await target.boundingBox())!;
    await page.mouse.move(x + 12, y + 12);
    for (const button of ['left', 'middle'] as const) {
      const opened = context.waitForEvent('page');
      if (button === 'left') await page.keyboard.down('ControlOrMeta');
      await page.mouse.down({ button });
      await page.mouse.up({ button });
      if (button === 'left') await page.keyboard.up('ControlOrMeta');
      const tab = await opened;
      await expect(tab).toHaveURL(address);
      await tab.close();
      await expect(shownSection(page)).toBeVisible();
    }
  }
});

test('after the preview a click asks the server for nothing that is here already', async ({ page }) => {
  // The site is behind a server that lets the browser keep its files, as GitHub Pages does.
  const asked: string[] = [];
  const server = createServer(async (request, response) => {
    asked.push(request.url!);
    const answer = await fetch(new URL(request.url!, preview));
    response.writeHead(answer.status, {
      'content-type': answer.headers.get('content-type') ?? 'application/octet-stream',
      'cache-control': 'max-age=600',
    });
    response.end(new Uint8Array(await answer.arrayBuffer()));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address() as AddressInfo;
    await page.goto(`http://127.0.0.1:${port}${new URL(preview).pathname}#pages`);
    await expect(startedChapters(page)).not.toHaveCount(0);
    const link = page.locator('#pages').getByRole('link', { name: 'forms', exact: true });
    await pointAt(link);
    await expect(shownSection(page)).toBeVisible();
    await page.waitForLoadState('networkidle');
    const known = new Set(asked.splice(0));
    for (const file of [/\/web-layer\/form\/$/, /\/docs-ui\/[^/]*\.css$/]) {
      expect([...known]).toContainEqual(expect.stringMatching(file));
    }
    await link.click();
    await expect(page).toHaveURL(/\/web-layer\/form\/#/);
    await page.waitForLoadState('networkidle');
    const again = asked.filter((path) => known.has(path));
    expect(again).toEqual([]);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test('a page that does not answer leaves its link as it is', async ({ page }) => {
  let isDown = true;
  await page.route('**/durable-workflows/triggers/', async (route) => {
    if (isDown && route.request().resourceType() === 'fetch') await route.abort();
    else await route.continue();
  });
  const jobs = await openChapter(page, 'jobs');
  await jobs.locator('p:has(> a.docs)').evaluateAll((all) => {
    for (const paragraph of all) paragraph.removeAttribute('hidden');
  });
  const link = jobs.getByRole('link', { name: 'Cron', exact: true });
  await pointAt(link);
  await page.waitForTimeout(600);
  await expect(page.locator('.ns-link-preview')).toHaveAttribute('hidden');
  // The next contact asks again.
  isDown = false;
  await page.mouse.move(2, 2);
  await pointAt(link);
  const title = shownSection(page).locator('.ns-link-preview__title');
  await expect(title).toContainText('Scheduled triggers');
  const others = errors.filter((error) => !/ERR_FAILED/.test(error));
  errors.splice(0, errors.length, ...others);
});

test('the strand waits for the page, and goes on to the next link', async ({ page }) => {
  await withMotion(page);
  let answer = () => {};
  const answered = new Promise<void>((resolve) => answer = resolve);
  await page.route('**/web-layer/resources/', async (route) => {
    if (route.request().resourceType() === 'fetch') await answered;
    await route.continue();
  });
  const pages = await openPages(page);
  await pointAt(pages.getByRole('link', { name: 'resources', exact: true }));
  // A small drop hangs under the paragraph.
  const body = page.locator('.ns-link-preview__ink path').first();
  const height = () => body.evaluate((shape) => (shape as SVGPathElement).getBBox().height);
  await expect.poll(height).toBeGreaterThan(10);
  await page.waitForTimeout(300);
  expect(await height()).toBeLessThan(40);
  await expect(shownSection(page)).toHaveCount(0);

  answer();
  const title = shownSection(page).locator('.ns-link-preview__title');
  await expect(title).toHaveText(
    await headingOf(pages.getByRole('link', { name: 'resources', exact: true })),
  );
  await expect.poll(height).toBeGreaterThan(200);

  const next = pages.getByRole('link', { name: 'layout', exact: true });
  await pointAt(next);
  await expect(title).toHaveText(await headingOf(next));
  await expect(page.locator('.ns-link-preview__section')).toHaveCount(1);
  await page.mouse.move(2, 2);
  await expect(page.locator('.ns-link-preview')).toHaveAttribute('hidden');
});

test('a link opens its section while the preview before it still closes', async ({ page }) => {
  await withMotion(page);
  const pages = await openPages(page);
  await pointAt(pages.getByRole('link', { name: 'forms', exact: true }));
  await expect(shownSection(page)).toBeVisible();
  const next = pages.getByRole('link', { name: 'layout', exact: true });
  await page.mouse.move(2, 2);
  // Almost nothing is left of the line under the word. The end is closer than the rest of a touch.
  await next.evaluate((link) =>
    new Promise<void>((resolve) => {
      const line = document.querySelector<SVGPathElement>(
        '.ns-link-preview__ink path:nth-child(2)',
      )!;
      const look = () => {
        if (line.getBBox().width > 24) requestAnimationFrame(look);
        else {
          link.dispatchEvent(
            new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }),
          );
          resolve();
        }
      };
      look();
    })
  );
  const title = shownSection(page).locator('.ns-link-preview__title');
  await expect(title).toHaveText(await headingOf(next));
});

test('of a link in two rows the row with the pointer gets the line', async ({ page }) => {
  const link = (await openPages(page)).locator('p a').filter({ hasText: /^forms$/ });
  const forms = (await link.elementHandle())!;
  await forms.evaluate((it) => it.replaceChildren('fo', document.createElement('br'), 'rms'));
  for (const row of [0, 1]) {
    const [x, y, bottom] = await forms.evaluate((it, row) => {
      it.scrollIntoView({ block: 'center', behavior: 'instant' });
      const rows = [...it.getClientRects()].filter(({ width }) => width > 0);
      const { left, top, width, height, bottom } = rows[row];
      return [left + width / 2, top + height / 2, bottom];
    }, row);
    await page.mouse.move(x, y);
    await expect(shownSection(page)).toBeVisible();
    // The strand starts at the line and goes down from it.
    const start = () =>
      page.locator('.ns-link-preview__ink path').nth(1).evaluate((line) =>
        line.getBoundingClientRect().top
      );
    await expect.poll(async () => Math.abs(await start() - bottom + 3)).toBeLessThan(2);
    await page.mouse.move(2, 2);
    await expect(shownSection(page)).toHaveCount(0);
  }
});

test('a style that the server refused is asked for again', async ({ page }) => {
  const asked: string[] = [];
  await page.route('**/docs-ui/*.css', async (route) => {
    if (route.request().resourceType() !== 'fetch') return await route.continue();
    asked.push(route.request().url());
    await route.fulfill({ status: 503 });
  });
  const pages = await openPages(page);
  for (const name of ['forms', 'layout']) {
    await pointAt(pages.getByRole('link', { name, exact: true }));
    await expect(shownSection(page)).toBeVisible();
    await page.waitForLoadState('networkidle');
  }
  // Both pages have the same styles.
  await expect.poll(() => asked.length).toBeGreaterThan(new Set(asked).size);
  const others = errors.filter((error) => !/503/.test(error));
  errors.splice(0, errors.length, ...others);
});

test('a page that comes too late does not take the place of the next one', async ({ page }) => {
  let answer = () => {};
  const answered = new Promise<void>((resolve) => answer = resolve);
  await page.route('**/web-layer/resources/', async (route) => {
    if (route.request().resourceType() === 'fetch') await answered;
    await route.continue();
  });
  const pages = await openPages(page);
  await pointAt(pages.getByRole('link', { name: 'resources', exact: true }));
  await expect(page.locator('.ns-link-preview__live circle')).toBeVisible();
  const next = pages.getByRole('link', { name: 'forms', exact: true });
  await pointAt(next);
  const heading = await headingOf(next);
  await expect(shownSection(page).locator('.ns-link-preview__title')).toHaveText(heading);
  const late = page.waitForResponse('**/web-layer/resources/');
  answer();
  await (await late).finished();
  await page.waitForTimeout(200);
  await expect(page.locator('.ns-link-preview__title')).toHaveText([heading]);
});

test('without motion the preview opens and closes at once', async ({ page }) => {
  const pages = await openPages(page);
  const link = pages.getByRole('link', { name: 'forms', exact: true });
  await pointAt(link);
  await expect(shownSection(page)).toBeVisible();
  const shapes = () =>
    page.locator('.ns-link-preview path').evaluateAll((all) =>
      all.map((path) => path.getAttribute('d'))
    );
  const before = await shapes();
  await page.waitForTimeout(200);
  expect(await shapes()).toEqual(before);
  const isClosed = await page.evaluate(() => {
    dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    return document.querySelector<HTMLElement>('.ns-link-preview')!.hidden;
  });
  expect(isClosed).toBe(true);
});

test.describe('without a preview', () => {
  test.use({ hasTouch: true });

  test('a tap opens the page', async ({ page }) => {
    const requests = await countRequests(page, '/web-layer/form/');
    const styles = await countRequests(page, '/landing-files/link-preview.css');
    const pages = await openPages(page);
    await pages.getByRole('link', { name: 'forms', exact: true }).tap();
    await expect(page).toHaveURL(/\/web-layer\/form\/#one-call-four-installs$/);
    expect([requests(), styles()]).toEqual([0, 0]);
  });

  test('a reader who saves data does not get pages in advance', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'connection', { value: { saveData: true } });
    });
    const requests = await countRequests(page, '/web-layer/form/');
    const pages = await openPages(page);
    await pointAt(pages.getByRole('link', { name: 'forms', exact: true }));
    await page.waitForTimeout(600);
    expect(requests()).toBe(0);
    await expect(page.locator('.ns-link-preview')).toHaveCount(0);
  });
});
