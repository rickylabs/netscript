import { expect, type Page, test } from '@playwright/test';
import { contrast, expectAccessible, preview, setPreviewSize } from './documentation-checks.ts';

test.use({ baseURL: preview });

const errors: string[] = [];
test.beforeEach(async ({ page }) => {
  await setPreviewSize({ page });
  errors.length = 0;
  page.on('pageerror', ({ message }) => errors.push(message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
});
test.afterEach(() => expect(errors).toEqual([]));

const PACKAGES = 54;
const isPhone = (page: Page) => page.viewportSize()!.width < 768;
const fieldOf = (page: Page) => page.getByRole('combobox');
const selected = (page: Page) => page.locator('.hub-row[aria-selected=true]');
const drawn = (page: Page) => page.locator('.hub-tool .hub-figure');
const chosen = (page: Page) => drawn(page).locator('a[aria-current=true]');
const counter = (page: Page) =>
  page.locator('.hub-jump:visible span, .hub-side .hub-count:visible');
const resting = (page: Page) => page.getByRole('heading', { name: 'Starting paths', level: 2 });
const kind = (page: Page, name: string) =>
  page.getByRole('group', { name: 'Find in' }).getByRole('button', { name });
const addressOf = (page: Page) => new URL(page.url()).search;

/** Open the hub and wait until its script runs. The figure is then one stop of the Tab key. */
async function openHub(page: Page, address = '') {
  await page.goto('docs/' + address);
  await expect(drawn(page).locator('a[tabindex="-1"]')).toHaveCount(PACKAGES - 1);
  if (address) await expect(resting(page)).toHaveCount(/^\?package/.test(address) ? 1 : 0);
}

/** Search for some words, and wait until the text of the pages has added its results. */
async function search(page: Page, words: string) {
  await fieldOf(page).fill(words);
  await expect(page.getByRole('status').first()).toContainText(' results.');
  await page.waitForLoadState('networkidle');
}

/** How many results each kind says that it has. */
const countsOf = (page: Page) =>
  page.locator('.hub-kinds button').evaluateAll((all) =>
    all.map((button) => Number(button.querySelector('span')!.textContent))
  );

test('the page stands without a script', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, javaScriptEnabled: false });
  const page = await context.newPage();
  await setPreviewSize({ page });
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('docs/');
    await expect(page.locator('.hub-seek')).toBeHidden();
    await expect(resting(page)).toBeVisible();
    await expect(page.locator('.hub-paths li').first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
  await expect(drawn(page).locator('a')).toHaveCount(PACKAGES);
  await drawn(page).locator('[data-package=queue]').click();
  await expect(page).toHaveURL(preview + 'reference/queue/');
  await context.close();
});

test('a search shows its results and its packages', async ({ page }) => {
  await openHub(page);
  const field = fieldOf(page);
  await expect(field).toHaveAttribute('aria-expanded', 'false');
  await field.click();
  await field.pressSequentially('saga');
  await page.waitForLoadState('networkidle');
  await expect(field).toHaveAttribute('aria-expanded', 'true');
  await expect(resting(page)).toHaveCount(0);

  // The best result is selected, and the figure stands at its package.
  await expect(selected(page)).toHaveAttribute('data-package', 'plugin-sagas-core');
  await expect(chosen(page)).toHaveText('plugin-sagas-core');
  await expect(field).toHaveAttribute(
    'aria-activedescendant',
    (await selected(page).getAttribute('id'))!,
  );
  const [all, ...kinds] = await countsOf(page);
  expect(all).toBeGreaterThan(10);
  expect(kinds.reduce((sum, count) => sum + count)).toBe(all);

  // One counter says how many names carry the wash.
  const found = await drawn(page).locator('a[data-match]').allTextContents();
  expect(found.length).toBeGreaterThan(1);
  expect(found.every((name) => name.includes('saga'))).toBe(true);
  await expect(drawn(page).locator('.hub-wash')).toHaveCount(found.length);
  await expect(counter(page)).toHaveCount(1);
  await expect(counter(page)).toHaveText(`${found.length} of ${PACKAGES} packages match`);
  await expect(page.locator('.hub-row b mark').first()).toHaveText(/^saga$/i);
  await expect.poll(() => addressOf(page)).toBe('?q=saga');

  // The arrow keys move the selection and the figure, and the field keeps the focus.
  await field.press('ArrowDown');
  await expect(selected(page)).toHaveAttribute('data-package', 'plugin-sagas');
  await expect(chosen(page)).toHaveText('plugin-sagas');
  await expect(field).toBeFocused();
  await field.press('ArrowUp');
  await expect(chosen(page)).toHaveText('plugin-sagas-core');

  // Esc leaves the search, and Enter opens the selected result.
  await field.press('Escape');
  await expect(resting(page)).toBeVisible();
  await expect(field).toHaveValue('');
  await expect.poll(() => addressOf(page)).toBe('');
  await search(page, 'drizzle');
  await expect(selected(page)).toHaveAttribute('data-package', 'database-drizzle');
  await field.press('Enter');
  await expect(page).toHaveURL(preview + 'reference/database-drizzle/');
});

test('the figure chooses a package and leaves the search alone', async ({ page }) => {
  // A phone has a list.
  if (isPhone(page)) return;
  await openHub(page);
  await search(page, 'saga');
  const [before] = await countsOf(page);
  const reset = page.locator('.hub-side').getByRole('button', { name: 'Reset view' });
  await expect(reset).toHaveAttribute('aria-disabled', 'true');
  await drawn(page).locator('[data-package=service]').click();
  await expect(chosen(page)).toHaveText('service');
  await expect(page.locator('.hub-tool .hub-chosen h3')).toHaveText('@netscript/service');
  await expect(fieldOf(page)).toHaveValue('saga');
  await expect(selected(page)).toHaveAttribute('data-package', 'plugin-sagas-core');
  expect((await countsOf(page))[0]).toBe(before);
  await expect.poll(() => addressOf(page)).toBe('?q=saga&package=service');
  await reset.click();
  await expect(chosen(page)).toHaveText('plugin-sagas-core');
  await expect.poll(() => addressOf(page)).toBe('?q=saga');

  // With the keyboard the figure is one stop, and the arrow keys go from name to name.
  await chosen(page).focus();
  const names = drawn(page).locator('a');
  const order = await names.evaluateAll((all) => all.map((name) => name.textContent));
  const at = order.indexOf('plugin-sagas-core');
  await page.keyboard.press('ArrowDown');
  await expect(chosen(page)).toHaveText(order[at + 1]!);
  await expect(chosen(page)).toBeFocused();
  await page.keyboard.press('ArrowRight');
  const other = (await chosen(page).textContent())!;
  expect(order.indexOf(other)).toBeGreaterThan(order.length / 2 - 1);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(`${preview}reference/${other}/`);
});

test('a kind narrows the results, and gives way when it has none', async ({ page }) => {
  await openHub(page);
  await search(page, 'saga');
  await kind(page, 'Tutorials').click();
  await expect(kind(page, 'Tutorials')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.hub-results h3')).toHaveText(['Tutorials']);
  const shown = await page.locator('.hub-row').count();
  expect(shown).toBe((await countsOf(page))[1]);
  await search(page, 'directory-ldap');
  await expect(kind(page, 'Tutorials')).toHaveAttribute('aria-disabled', 'true');
  await expect(kind(page, 'All')).toHaveAttribute('aria-pressed', 'true');
  await expect(selected(page)).toHaveAttribute('data-package', 'directory-ldap');

  // "Show all" of a group chooses its kind.
  await search(page, 'saga');
  const all = page.getByRole('button', { name: /^Show all \d+/ }).first();
  const count = Number((await all.getAttribute('aria-label'))!.match(/\d+/)![0]);
  await all.click();
  await expect(kind(page, 'All')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.hub-row')).toHaveCount(count);
});

test('an area shows its pages and its packages', async ({ page }) => {
  await openHub(page);
  await search(page, 'saga');
  const [everywhere] = await countsOf(page);
  await page.locator('.hub-tool').getByRole('button', { name: 'Show Durable workflows docs' })
    .click();
  const token = page.locator('.hub-token');
  await expect(token).toHaveText('Durable workflows');
  await expect(fieldOf(page)).toHaveValue('');
  await expect(page.getByRole('heading', { name: 'Pages', level: 2 })).toBeVisible();
  await expect.poll(() => addressOf(page)).toBe(
    '?area=durable-workflows&package=plugin-sagas-core',
  );
  await expect(chosen(page)).toHaveText('plugin-sagas-core');
  await expect(selected(page)).toHaveCount(0);
  expect((await countsOf(page))[0]).toBeGreaterThan(10);
  const own = await drawn(page).locator('a[data-match]').count();
  await expect(counter(page)).toHaveText(`${own} of ${PACKAGES} packages`);

  // The words of the reader search in this area only.
  await search(page, 'saga');
  const [here] = await countsOf(page);
  expect(here).toBeGreaterThan(0);
  expect(here).toBeLessThan(everywhere);
  await token.click();
  await expect(token).toHaveCount(0);
  await expect(fieldOf(page)).toHaveValue('saga');
  await expect(fieldOf(page)).toBeFocused();
  await expect.poll(async () => (await countsOf(page))[0]).toBe(everywhere);
});

test('the address restores the view', async ({ page }) => {
  await openHub(page, '?q=saga&package=service');
  await expect(fieldOf(page)).toHaveValue('saga');
  await expect(selected(page)).toHaveAttribute('data-package', 'plugin-sagas-core');
  await expect(chosen(page)).toHaveText('service');
  await expect.poll(() => addressOf(page)).toBe('?q=saga&package=service');

  await openHub(page, '?area=ai');
  await expect(page.locator('.hub-token')).toHaveText('AI');
  await expect(chosen(page)).toHaveText(/^(?:ai|plugin-ai)/);
  await expect.poll(() => addressOf(page)).toBe('?area=ai');

  await openHub(page, '?package=queue');
  await expect(chosen(page)).toHaveText('queue');
  await openHub(page, '?package=nothing');
  await expect(chosen(page)).toHaveText('service');

  // Without a result the page offers other words.
  await openHub(page, '?q=qqqqqq');
  const empty = page.locator('.hub-empty');
  await expect(empty).toContainText('Try a shorter word');
  await expect(counter(page)).toHaveText(`0 of ${PACKAGES} packages match`);
  await empty.getByRole('button').first().click();
  await expect(selected(page)).toHaveCount(1);
  await expect(empty).toHaveCount(0);
});

test('the page moves once, and only when the answer would be hidden', async ({ page }) => {
  // The answer of a phone stands under the field.
  if (isPhone(page)) return;
  await page.setViewportSize({ width: 1440, height: 780 });
  await openHub(page);
  const place = () => page.evaluate(() => scrollY);
  const field = fieldOf(page);
  await field.focus();
  expect(await place()).toBe(0);
  await field.pressSequentially('s');
  const header = (await page.locator('.docs-bar').boundingBox())!;
  await expect.poll(async () => (await page.locator('.hub-seek').boundingBox())!.y)
    .toBeCloseTo(header.y + header.height + 16, 0);
  const moved = await place();
  await field.pressSequentially('aga');
  await expect(selected(page)).toHaveAttribute('data-package', 'plugin-sagas-core');
  await page.waitForLoadState('networkidle');
  expect(await place()).toBe(moved);
  await field.fill('');
  await expect(resting(page)).toBeVisible();
  expect(await place()).toBe(moved);

  // In a window with room for the whole answer nothing moves.
  await page.setViewportSize({ width: 1440, height: 1400 });
  await openHub(page);
  await field.fill('saga');
  await expect(selected(page)).toHaveCount(1);
  expect(await place()).toBe(0);
});

test('the block of the chosen package stays in view', async ({ page }) => {
  // A phone has a list.
  if (isPhone(page)) return;
  for (const size of [{ width: 1440, height: 780 }, { width: 1024, height: 768 }]) {
    await page.setViewportSize(size);
    await openHub(page);
    const block = page.locator('.hub-tool .hub-chosen');
    const last = drawn(page).locator('a').last();
    const name = (await last.textContent())!;
    await last.evaluate((link) => link.scrollIntoView({ block: 'end' }));
    const box = (await last.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(block.locator('h3')).toHaveText(`@netscript/${name}`);
    await expect(block).toBeInViewport({ ratio: 1 });
    const header = (await page.locator('.docs-bar').boundingBox())!;
    expect((await block.boundingBox())!.y).toBeGreaterThanOrEqual(header.y + header.height - 1);
    // The keyboard finds no name under the block either.
    await page.keyboard.press('Home');
    const first = (await chosen(page).boundingBox())!;
    const cover = (await block.boundingBox())!;
    expect(first.y).toBeGreaterThanOrEqual(cover.y + cover.height);
  }
});

test('the header has its search when the field has left the window', async ({ page }) => {
  await openHub(page);
  const search = page.locator('.docs-tools .docs-search');
  await expect(search).toBeHidden();
  await page.keyboard.press('/');
  await expect(fieldOf(page)).toBeFocused();
  await fieldOf(page).blur();
  await page.keyboard.press('Control+k');
  await expect(fieldOf(page)).toBeFocused();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await fieldOf(page).blur();
  await page.locator('.hub-agents').scrollIntoViewIfNeeded();
  await expect(search).toBeVisible();
  await page.keyboard.press('/');
  await expect(page.locator('dialog[open]')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await page.evaluate(() => scrollTo(0, 0));
  await expect(search).toBeHidden();
});

test('the full view shows the figure and its package', async ({ page }) => {
  // A phone has a list.
  if (isPhone(page)) return;
  await openHub(page);
  const opener = page.getByRole('button', { name: 'Full view' });
  const dialog = page.getByRole('dialog', { name: 'System view' });
  const sizes = [[1240, 600], [1240, 720], [1280, 800], [1366, 768], [1440, 900], [1920, 1080]];
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    const scale = await drawn(page).evaluate((svg: SVGSVGElement) => svg.getScreenCTM()!.a);
    expect(scale).toBeCloseTo(1, 3);
    await opener.click();
    const view = await dialog.evaluate((dialog) => {
      const box = (e: Element) => e.getBoundingClientRect();
      const svg = dialog.querySelector('svg.hub-figure') as SVGSVGElement;
      const close = box(dialog.querySelector('.hub-large__close')!);
      const block = box(dialog.querySelector('.hub-chosen')!);
      const names = Array.from(svg.querySelectorAll('text'), box);
      return {
        scale: svg.getScreenCTM()!.a,
        hidden: dialog.scrollHeight - dialog.clientHeight,
        wide: dialog.scrollWidth - dialog.clientWidth,
        covered: names.filter((name) =>
          name.left < block.right && name.right > block.left && name.top < block.bottom &&
            name.bottom > block.top ||
          name.right > close.left && name.top < close.bottom && name.left < close.right
        ).length,
      };
    });
    const at = `${width} × ${height}`;
    expect(view.scale, at).toBeGreaterThanOrEqual(.999);
    expect(view.wide, at).toBe(0);
    expect(view.covered, at).toBe(0);
    if (height >= 720) expect(view.hidden, at).toBeLessThanOrEqual(0);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
  }
  await opener.click();
  await dialog.locator('[data-package=queue]').click();
  await expect(dialog.locator('.hub-chosen h3')).toHaveText('@netscript/queue');
  await dialog.getByRole('button', { name: 'Reset view' }).click();
  await expect(dialog.locator('.hub-chosen h3')).toHaveText('@netscript/service');
  await expectAccessible(page);
  await dialog.locator('[data-package=queue]').click();
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(chosen(page)).toHaveText('queue');
  // An area is about the documentation, so its button leads back to the page.
  await opener.click();
  await dialog.getByRole('button', { name: /^Show .+ docs$/ }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.hub-token')).toBeVisible();
  await expect(page.locator('#hub-results')).toBeFocused();
});

test('a phone goes from a result to its connections and back', async ({ page }) => {
  // A wide window shows both.
  if (!isPhone(page)) return;
  await openHub(page);
  await expect(drawn(page)).toBeHidden();
  await search(page, 'saga');
  const jump = page.locator('.hub-jump');
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    expect((await jump.locator('> span').boundingBox())!.height, `${width}`).toBeLessThan(30);
  }
  await page.locator('.hub-row[data-package=plugin-sagas]')
    .getByRole('button', { name: 'Show its connections' }).click();
  await expect(page.locator('#hub-system')).toBeFocused();
  await expect(page.locator('#hub-system')).toBeInViewport();
  await expect(page.locator('.hub-chosen h3')).toHaveText('@netscript/plugin-sagas');

  // The group of the package is open and says how many of its names match.
  const open = page.locator('.hub-groups details[open]');
  await expect(open).toHaveCount(1);
  await expect(open.locator('summary')).toHaveText(/^Background\d+ of \d+ match$/);
  await expect(open.locator('a[aria-current=true]')).toHaveText('plugin-sagas');
  const uses = page.locator('.hub-ties > div a').first();
  const name = (await uses.textContent())!;
  await uses.click();
  await expect(page.locator('.hub-chosen h3')).toHaveText(`@netscript/${name}`);
  await expect(page.locator('.hub-chosen')).toBeInViewport();
  await page.getByRole('link', { name: 'Open in the System Explorer' }).click();
  await expect(page.getByLabel('Package', { exact: true })).toHaveValue(name);
  await page.goBack();
  await expect(page.locator('.hub-chosen h3')).toHaveText(`@netscript/${name}`);
  await page.getByRole('button', { name: 'Back to results' }).click();
  await expect(page.locator('#hub-results')).toBeInViewport();
  await expect(fieldOf(page)).toHaveValue('saga');
});

const VIEWS = ['', '?q=saga', '?q=definePage', '?area=durable-workflows', '?q=qqqqqq'];

test('no text is cut and none lies on another at any width', async ({ page }) => {
  // The wide window runs through every width.
  if (isPhone(page)) return;
  const widths = [320, 340, 375, 390, 480, 767, 768, 847, 848, 960, 1024, 1139, 1240, 1366, 1440];
  for (const address of VIEWS) {
    await openHub(page, address);
    await page.waitForLoadState('networkidle');
    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      const faults = await page.evaluate(async () => {
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        const faults: string[] = [];
        const over = document.documentElement.scrollWidth - innerWidth;
        if (over > 0) faults.push(`${over} px too wide`);
        const texts: { text: string; owner: Element; box: DOMRect; isDrawn: boolean }[] = [];
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        const range = document.createRange();
        while (walker.nextNode()) {
          const text = walker.currentNode.textContent!.trim();
          const owner = walker.currentNode.parentElement!;
          if (!text || owner.closest('style, script, .docs-sr') || !owner.checkVisibility()) {
            continue;
          }
          const isDrawn = Boolean(owner.closest('svg'));
          range.selectNodeContents(walker.currentNode);
          const boxes = isDrawn
            ? [owner.getBoundingClientRect()]
            : [...range.getClientRects()].filter(({ width }) => width > 1);
          const right = Math.max(...boxes.map(({ right }) => right));
          let clip: Element | null = owner;
          while (clip && getComputedStyle(clip).overflowX === 'visible') clip = clip.parentElement;
          const frame = clip?.getBoundingClientRect();
          // Words for a screen reader stand in a box of one pixel.
          if (frame && frame.width <= 1) continue;
          const cut = frame && !isDrawn ? right - frame.right : 0;
          if (cut > 1) faults.push(`"${text.slice(0, 30)}" is cut by ${Math.round(cut)} px`);
          // A sentence that is too long ends with its second line.
          const seen = boxes.filter(({ top }) => !frame || top < frame.bottom - 1);
          for (const box of seen) texts.push({ text, owner, box, isDrawn });
        }
        texts.sort((a, b) => a.box.top - b.box.top);
        for (const [i, a] of texts.entries()) {
          for (const b of texts.slice(i + 1)) {
            if (b.box.top >= a.box.bottom) break;
            if (a.owner === b.owner && !a.isDrawn) continue;
            const x = Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left);
            const y = Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top);
            if (x > 1 && y > 3.5) {
              faults.push(`"${a.text.slice(0, 30)}" on "${b.text.slice(0, 30)}"`);
            }
          }
        }
        // The figure has its natural size, and each name a row of 24 px.
        const figure = document.querySelector<SVGSVGElement>('.hub-tool .hub-figure')!;
        const hasList = document.querySelector('.hub-list')!.checkVisibility();
        if (figure.checkVisibility() === hasList) faults.push('Figure and list together');
        if (!hasList && Math.abs(figure.getScreenCTM()!.a - 1) > .001) {
          faults.push('A small figure');
        }
        return faults;
      });
      expect(faults, `${address || 'rest'} at ${width}`).toEqual([]);
    }
  }
});

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true });
  test('every control has 44 px, and every name in the figure a row of 24 px', async ({ page }) => {
    const widths = isPhone(page) ? [320, 390] : [768, 1024, 1366];
    for (const address of ['', '?q=saga', '?area=durable-workflows']) {
      await page.setViewportSize({ width: widths[0], height: 800 });
      await openHub(page, address);
      await page.waitForLoadState('networkidle');
      expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
      for (const width of widths) {
        await page.setViewportSize({ width, height: 800 });
        const small = await page.evaluate(() => {
          const small: string[] = [];
          const controls = document.querySelectorAll<HTMLElement | SVGElement>(
            'main :is(a, button, summary, input)',
          );
          for (const control of controls) {
            // A link inside a sentence is as high as its line.
            if (!control.checkVisibility() || control.closest('.hub-part > header p')) continue;
            control.scrollIntoView({ block: 'center' });
            const isName = Boolean(control.closest('.hub-figure'));
            const { left, top, width, height } =
              (isName ? control.querySelector('.hub-hit')! : control).getBoundingClientRect();
            const [x, y] = [left + width / 2, top + height / 2];
            const owns = (x: number, y: number) => {
              const at = document.elementFromPoint(x, y);
              return Boolean(at && control.contains(at)) || at?.closest('label')?.contains(control);
            };
            // What a finger reaches: from the middle until something else lies there.
            const reach = (dx: number, dy: number) => {
              let way = 0;
              while (way < 40 && owns(x + dx * way, y + dy * way)) way += .5;
              return way;
            };
            const wide = reach(-1, 0) + reach(1, 0);
            const high = reach(0, -1) + reach(0, 1);
            const least = isName ? 24 : 44;
            if (wide < Math.min(44, width) - 1 || high < least - 1) {
              const name = control.getAttribute('aria-label') ?? control.textContent;
              small.push(`${name!.trim().slice(0, 40)}: ${wide} × ${high}`);
            }
          }
          return small;
        });
        expect(small, `${address || 'rest'} at ${width}`).toEqual([]);
      }
    }
  });
});

test('the page is accessible, and the names in the figure can be read', async ({ page }) => {
  for (const address of VIEWS) {
    await openHub(page, address);
    await page.waitForLoadState('networkidle');
    await expectAccessible(page);
  }
  if (isPhone(page)) return;
  await openHub(page, '?q=saga');
  await expect(drawn(page).locator('.hub-wash').first()).toBeVisible();
  const pairs = await drawn(page).evaluate((figure) => {
    const style = (selector: string) => getComputedStyle(figure.querySelector(selector)!);
    const paper = getComputedStyle(document.body).backgroundColor;
    const found = 'a[data-match]:not([aria-current]) text';
    return [
      [style('g.hub-pale[data-body] text').fill, style('g.hub-pale[data-body] circle').fill],
      [
        style('g:not(.hub-pale)[data-body] text').fill,
        style('g:not(.hub-pale)[data-body] circle').fill,
      ],
      [style(found).fill, style('.hub-wash').fill],
      [style('a:not([data-near]) text').fill, paper],
    ] as [string, string][];
  });
  for (const [i, ratio] of (await contrast(page, pairs)).entries()) {
    expect(ratio, pairs[i].join(' on ')).toBeGreaterThanOrEqual(4.5);
  }
});

test('an agent finds the hub as text', async ({ page }) => {
  const response = await page.request.get('docs/index.md');
  expect(response.ok()).toBe(true);
  const text = await response.text();
  expect(text).toMatch(/^# /);
  expect(text.match(/`@netscript\/[\w-]+`/g)!.length).toBeGreaterThanOrEqual(PACKAGES);
});

test('a command is copied', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openHub(page);
  const button = page.locator('[data-hub-copy]').first();
  await button.click();
  await expect(button.getByRole('status')).toHaveText('Copied');
  expect(await page.evaluate(() => navigator.clipboard.readText()))
    .toBe(await button.getAttribute('data-hub-copy'));
});
