/** The page of the theme builder: its first choices, the history, light and dark, links and sizes. */
import { expect, type Locator, type Page, type Response } from '@playwright/test';
import { gzipSync } from 'node:zlib';
import {
  app,
  button,
  choices,
  chooseTheme,
  codeOf,
  contrastOf,
  expectCode,
  expectInSight,
  isPhone,
  list,
  lock,
  openBuilder,
  openCode,
  openGroup,
  openRow,
  openWall,
  pick,
  root,
  row,
  savesData,
  test,
  valueOf,
  wall,
  writeColor,
} from './builder-controls.ts';
import { AA_TEXT_CONTRAST } from '../../docs-site/contrast.ts';
import { GROUPS } from '../../docs-site/fresh-ui/create/groups.ts';
import { ROWS } from '../../docs-site/fresh-ui/create/list/rows.ts';
import { type BuilderPayload, PAYLOAD_BUDGETS } from '../../docs-site/fresh-ui/payload-budgets.ts';
import { expectAccessible } from './documentation-checks.ts';

const said = (page: Page) => page.locator('.front > [role=status]');
/** A choice of the front. */
const front = (page: Page, group: string, name: string | RegExp) =>
  page.locator('.front').getByRole('radiogroup', { name: group }).getByRole('radio', { name });
const styleOf = (page: Page, selector: string, property: string) =>
  root(page).locator(selector).first()
    .evaluate((node, name) => getComputedStyle(node).getPropertyValue(name), property);

test('the first choices change the app, the command and the address', async ({ page }) => {
  await openBuilder(page);
  await expectCode(page, 'ns2_studio-utility');
  const main = 'main .ns-btn[data-variant=primary]';
  const before = await styleOf(page, main, 'background-color');
  if (isPhone(page)) {
    // The front of a phone has the name, the main actions and the groups.
    await pick(page, 'primary', '#7c3aed');
    await pick(page, 'corners', 'large');
    await pick(page, 'density', 'airy');
  } else {
    await front(page, 'Main color', 'Violet').locator('xpath=..').click();
    await front(page, 'Corners', 'Large, 4 of 5').locator('xpath=..').click();
    await front(page, 'Density', 'Airy, 5 of 5').locator('xpath=..').click();
  }
  const code = 'ns2_studio-utility.primary-7c3aed.corners-large.density-airy';
  await expectCode(page, code);
  await expect(page).toHaveURL(new RegExp(`[?&]preset=${code.replaceAll('.', '\\.')}$`));
  await expect.poll(() => styleOf(page, main, 'background-color')).not.toBe(before);
  await expect(root(page)).toHaveAttribute('data-density', 'airy');
  await expect.poll(() => styleOf(page, '.ns-field, .ns-search', 'border-top-left-radius'))
    .not.toBe('0px');
  if (!isPhone(page)) {
    await front(page, 'Pair of fonts', /^Newsreader/).locator('xpath=..').click();
    await expectCode(page, /body-[a-z-]+\.heading-newsreader/);
    await expect(page.locator('.choice--type b')).toHaveText(/^Newsreader/);
    // One radio group for each choice, so the arrows move inside of it.
    await front(page, 'Corners', 'Large, 4 of 5').focus();
    await page.keyboard.press('ArrowRight');
    await expect(front(page, 'Corners', 'Round, 5 of 5')).toBeChecked();
    await expectCode(page, /corners-round/);
  }
  // The same address opens the same look.
  const shared = await codeOf(page);
  await page.reload();
  await expectCode(page, shared);
  await expect(root(page)).toHaveAttribute('data-density', 'airy');
});

test('undo, redo and reset go through every change', async ({ page }) => {
  await openBuilder(page);
  const undo = button(page, 'Undo');
  await expect(undo).toHaveAttribute('aria-disabled', 'true');
  await expect(button(page, 'Reset')).toHaveCount(0);
  await chooseTheme(page, 'Cloud');
  await pick(page, 'primary', '#7c3aed');
  await expectCode(page, 'ns2_studio-cloud.primary-7c3aed');
  await pick(page, 'icons', 'sharp');
  await expectCode(page, 'ns2_studio-cloud.primary-7c3aed.icons-sharp');
  await undo.click();
  await expectCode(page, 'ns2_studio-cloud.primary-7c3aed');
  await undo.click();
  await expectCode(page, 'ns2_studio-cloud');
  await undo.click();
  await expectCode(page, 'ns2_studio-utility');
  await expect(root(page)).toHaveAttribute('data-preset', 'studio-utility');
  // The last step leaves the focus where it is, so the keyboard can go on.
  await expect(undo).toBeFocused();
  await expect(undo).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Enter');
  await expectCode(page, 'ns2_studio-utility');
  for (let step = 0; step < 3; step++) await button(page, 'Redo').click();
  await expectCode(page, 'ns2_studio-cloud.primary-7c3aed.icons-sharp');
  await expect(root(page)).toHaveAttribute('data-icons', 'sharp');
  await expect(app(page).locator('svg[data-scope=icon]').first())
    .toHaveAttribute('stroke-linecap', 'square');
  // Reset goes back to the theme, and is a step too.
  await openGroup(page, 'color');
  await button(page, 'Reset 2 changes').click();
  await expectCode(page, 'ns2_studio-cloud');
  await undo.click();
  await expectCode(page, 'ns2_studio-cloud.primary-7c3aed.icons-sharp');
});

test('the arrows beside the name go through all themes', async ({ page }) => {
  test.skip(isPhone(page), 'A phone has the wall of themes only.');
  await openBuilder(page);
  await button(page, 'Next theme').click();
  await expect(root(page)).toHaveAttribute('data-preset', 'studio-cloud');
  await expect(page.locator('.name')).toHaveAccessibleName('Studio Cloud. Show all themes');
  await button(page, 'Previous theme').click();
  await button(page, 'Previous theme').click();
  await expect(root(page)).toHaveAttribute('data-preset', 'fluent-2-web');
  await expect(said(page)).toHaveText('Theme: Fluent 2 Web');
  // A long name gets smaller, so the arrow behind it keeps its place.
  await expect.poll(() =>
    page.locator('.name').evaluate((name) => name.scrollWidth <= name.parentElement!.clientWidth)
  ).toBe(true);
});

test('a slide over the corners is one step', async ({ page }) => {
  test.skip(isPhone(page), 'The front of a phone has no corners.');
  await openBuilder(page);
  const place = async (name: string) => {
    const box = (await front(page, 'Corners', name).locator('xpath=..').boundingBox())!;
    return [box.x + box.width / 2, box.y + box.height / 2] as const;
  };
  await page.mouse.move(...await place('Sharp, 1 of 5'));
  await page.mouse.down();
  for (const name of ['Small, 2 of 5', 'Medium, 3 of 5', 'Large, 4 of 5']) {
    await page.mouse.move(...await place(name), { steps: 4 });
  }
  await expectCode(page, 'ns2_studio-utility.corners-large');
  await page.mouse.up();
  await button(page, 'Undo').click();
  await expectCode(page, 'ns2_studio-utility');
  await expect(button(page, 'Undo')).toHaveAttribute('aria-disabled', 'true');
});

test('a lock keeps its value through another theme and shuffle', async ({ page }) => {
  test.setTimeout(150_000);
  await openBuilder(page, '?preset=ns2_studio-cloud');
  await lock(page, 'primary');
  await expect(row(page, 'primary').getByRole('button', { name: 'Locked' }))
    .toHaveAttribute('aria-pressed', 'true');
  const own = await page.getByLabel('Main color, from the color picker').inputValue();
  // The color of Studio Cloud stays although the next theme has another one.
  await chooseTheme(page, 'Studio Signal');
  await expectCode(page, `ns2_studio-signal.primary-${own.slice(1)}`);
  let before = await codeOf(page);
  for (let round = 0; round < 4; round++) {
    await button(page, 'Shuffle').click();
    await expect.poll(() => codeOf(page)).not.toBe(before);
    before = await codeOf(page);
    expect(before).toContain(`.primary-${own.slice(1)}`);
  }
  // With every part locked, shuffle says why nothing changes.
  await openGroup(page, 'color');
  await button(page, 'Lock theme').click();
  const others = Object.values(ROWS).flat().map(({ id }) => id)
    .filter((id) => !['primary', 'scheme', 'contrast', 'pair'].includes(id));
  for (const name of others) await lock(page, name);
  await button(page, 'Shuffle').click();
  await expect(said(page)).toHaveText('Everything is locked, so nothing changed.');
  await expectCode(page, before);
});

test('a lock also holds against an own color, another theme id and an earlier code', async ({ page }) => {
  // The color for dark mode follows from this main color, until the lock writes it down.
  await openBuilder(page, '?preset=ns2_studio-cloud.primary-b91c1c');
  const dark = page.getByLabel('Main color in dark, from the color picker');
  await openRow(page, 'primary-dark');
  await expect(dark).not.toHaveValue('#b91c1c');
  const kept = await dark.inputValue();
  await lock(page, 'primary-dark');
  await pick(page, 'primary', '#7c3aed');
  const expected = `.primary-7c3aed.primary-dark-${kept.slice(1)}`;
  await expectCode(page, `ns2_studio-cloud${expected}`);
  await chooseTheme(page, 'Studio Signal');
  await expectCode(page, `ns2_studio-signal${expected}`);
  // A theme id names no colors, so a locked one stays as it looks.
  await openBuilder(page);
  const brand = page.getByLabel('Main color, from the color picker');
  await lock(page, 'primary');
  const own = `primary-${(await brand.inputValue()).slice(1)}`;
  await pick(page, 'icons', 'sharp');
  await openCode(page, 'studio-cloud');
  await expectCode(page, `ns2_studio-cloud.${own}.icons-sharp`);
  // An earlier code names an icon set. A locked one stays, an open one changes, also to the first.
  const earlier = 'ns1_' +
    btoa(JSON.stringify({ version: 1, theme: 'bloom', iconLibrary: 'lucide' }))
      .replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
  await lock(page, 'icons');
  await openCode(page, earlier);
  await expectCode(page, `ns2_bloom.${own}.icons-sharp`);
});

test(
  'the keys work on the page and in the app, and not in a text field',
  async ({ page }, info) => {
    await openBuilder(page);
    const scheme = info.project.use.colorScheme!;
    const other = scheme === 'dark' ? 'light' : 'dark';
    await page.locator('.name').focus();
    await page.keyboard.press('r');
    await expect.poll(() => codeOf(page)).not.toBe('ns2_studio-utility');
    const shuffled = await codeOf(page);
    await page.keyboard.press('Control+z');
    await expectCode(page, 'ns2_studio-utility');
    await page.keyboard.press('Control+Shift+z');
    await expectCode(page, shuffled);
    await page.keyboard.press('d');
    await expect(root(page)).toHaveAttribute('data-scheme', other);
    await expect(page.locator('html')).toHaveAttribute('data-scheme', scheme);
    // The same keys inside the app.
    await app(page).locator('main').click({ position: { x: 4, y: 4 } });
    await page.keyboard.press('Escape');
    await app(page).locator('.ns-dashboard__sidebar a, .ns-dashboard__mobile-trigger')
      .filter({ visible: true }).first().focus();
    await page.keyboard.press('d');
    await expect(root(page)).toHaveAttribute('data-scheme', scheme);
    await page.keyboard.press('Control+z');
    await expectCode(page, 'ns2_studio-utility');
    // The search opens with its key, and takes letters as text.
    await page.keyboard.press('/');
    const find = page.getByRole('searchbox', { name: 'Find a setting' });
    await expect(find).toBeFocused();
    await page.keyboard.type('rd');
    await expect(find).toHaveValue('rd');
    await expectCode(page, 'ns2_studio-utility');
    await page.keyboard.press('Escape');
    await expect(list(page)).toBeHidden();
  },
);

test(
  'light and dark: the page takes the app along, and the app can go alone',
  async ({ page }, info) => {
    await openBuilder(page);
    const scheme = info.project.use.colorScheme!;
    const other = scheme === 'dark' ? 'light' : 'dark';
    const html = page.locator('html');
    await expect(root(page)).toHaveAttribute('data-scheme', scheme);
    if (isPhone(page)) await openGroup(page, 'color');
    const half = button(page, 'App in dark');
    await expect(half).toHaveAttribute('aria-pressed', `${scheme === 'dark'}`);
    await half.click();
    await expect(root(page)).toHaveAttribute('data-scheme', other);
    await expect(half).toHaveAttribute('aria-pressed', `${other === 'dark'}`);
    await expect(html).toHaveAttribute('data-scheme', scheme);
    await expect(said(page)).toHaveText(`App: ${other}`);
    await button(page, 'Page in light or dark').click();
    await expect(html).toHaveAttribute('data-scheme', other);
    await expect(root(page)).toHaveAttribute('data-scheme', other);
    await button(page, 'Page in light or dark').click();
    await expect(html).toHaveAttribute('data-scheme', scheme);
    await expect(root(page)).toHaveAttribute('data-scheme', scheme);
    // The page keeps the choice.
    await button(page, 'Page in light or dark').click();
    await expect(html).toHaveAttribute('data-scheme', other);
    await page.reload();
    await expect(html).toHaveAttribute('data-builder-ready', 'true');
    await expect(html).toHaveAttribute('data-scheme', other);
    await expect(root(page)).toHaveAttribute('data-scheme', other);
  },
);

test('the app as on a phone, and alone on the screen', async ({ page }) => {
  await openBuilder(page);
  const frame = page.locator('iframe[data-editor]');
  if (isPhone(page)) await openGroup(page, 'color');
  else {
    await button(page, 'App on a phone').click();
    await expect.poll(async () => (await frame.boundingBox())!.width).toBeLessThanOrEqual(412);
    await expect.poll(async () => (await frame.boundingBox())!.width).toBeGreaterThan(360);
    await button(page, 'App on a phone').click();
    await expect.poll(async () => (await frame.boundingBox())!.width).toBeGreaterThan(900);
  }
  await button(page, 'App in full size').click();
  await expect.poll(async () => (await frame.boundingBox())!.width)
    .toBe(page.viewportSize()!.width);
  await expect(page.locator('.front')).toBeHidden();
  // Alone, the app works like an app. A press on a button does not open choices.
  await app(page).getByRole('button', { name: 'Last 5 weeks' }).click();
  await expect(app(page).locator('.tb-win')).toHaveCount(0);
  await button(page, 'Back to the builder').click();
  await expect(page.locator('.front')).toBeVisible();
  if (!isPhone(page)) await expect(button(page, 'App in full size')).toBeFocused();
  // Escape leads back too, also out of the app.
  if (isPhone(page)) await openGroup(page, 'color');
  await button(page, 'App in full size').click();
  await app(page).locator('h1').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.front')).toBeVisible();
});

test('on a phone the settings grow out of the front, and the app stays in sight', async ({ page }) => {
  test.skip(!isPhone(page), 'A wide screen has the list beside the app.');
  await openBuilder(page);
  await openGroup(page, 'color');
  await expect(page.locator('[data-row=primary]')).toHaveAttribute('aria-expanded', 'true');
  const [sheet, bar] = [page.locator('.side'), page.locator('.front')];
  const top = async () => (await sheet.boundingBox())!.y;
  await expect.poll(async () => {
    const box = (await sheet.boundingBox())!;
    return Math.abs(box.y + box.height - (await bar.boundingBox())!.y);
  }).toBeLessThanOrEqual(2);
  // The main button of the app shows a color, so the list leaves it free.
  const main = app(page).locator('.ns-page-header .ns-btn').last();
  await expect.poll(async () => {
    const box = (await main.boundingBox())!;
    return box.y + box.height <= await top();
  }).toBe(true);
  // The same word closes it.
  await button(page, 'Color').click();
  await expect(list(page)).toBeHidden();
  await page.getByRole('link', { name: 'Use it' }).click();
  await expect(button(page, 'New app')).toBeInViewport();
  await expect(button(page, 'New app')).toBeFocused();
});

test('the keyboard reaches every part, and the focus comes back', async ({ page }) => {
  await openBuilder(page);
  const go = page.getByRole('link', { name: 'Go to the command' });
  await go.focus();
  await expect(go).toBeInViewport();
  await page.keyboard.press('Enter');
  await expect(button(page, 'New app')).toBeFocused();
  // The app is a stop of its own, and a link leads past all of its controls.
  const past = page.getByRole('link', { name: 'Skip the app' });
  await past.focus();
  await expect(past).toBeInViewport();
  await page.keyboard.press('Tab');
  await expect.poll(() => root(page).evaluate(() => document.activeElement !== document.body))
    .toBe(true);
  await past.focus();
  await page.keyboard.press('Enter');
  await expect(button(page, 'New app')).toBeFocused();
  if (isPhone(page)) return;
  const all = button(page, 'All settings');
  await all.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('searchbox', { name: 'Find a setting' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('[data-row=primary]')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('[data-row=primary-dark]')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(list(page)).toBeHidden();
  await expect(all).toBeFocused();
});

test('a shared look shows no other one first, and a wrong link says why', async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => release = resolve);
  await page.route('**/presets/bloom.css', async (route) => {
    await held;
    await route.continue();
  });
  await page.goto('create/?preset=ns2_bloom.icons-sharp', { waitUntil: 'commit' });
  const screen = app(page).locator('#preview');
  await expect(root(page)).toHaveAttribute('data-preview-ready', 'overview');
  expect(await screen.evaluate((node) => getComputedStyle(node).visibility)).toBe('hidden');
  // The front has the name and the color of the link, or none.
  const title = page.locator('.name');
  if (await title.evaluate((node) => getComputedStyle(node).opacity) !== '0') {
    await expect(title).toHaveText('Bloom');
  }
  release();
  await expect(app(page).getByRole('heading', { level: 1 })).toBeVisible();
  await expect(root(page)).toHaveAttribute('data-preset', 'bloom');
  await expect(page.locator('.name')).toHaveAccessibleName('Bloom. Show all themes');
  await expect(title).toHaveCSS('opacity', '1');
  // A shared link cannot place shell syntax in a command.
  await openBuilder(page, '?preset=' + encodeURIComponent('ns2_bloom"; echo injected #'));
  await expect(page.getByRole('alert').filter({ hasText: 'A theme code starts with ns2_' }))
    .toBeVisible();
  await expect(page.locator('.take')).not.toContainText('injected');
  await openBuilder(page, '?preset=' + 'x'.repeat(5_000));
  await expect(page.getByRole('alert').filter({ hasText: 'at most 4096 characters' }))
    .toBeVisible();
  await expectCode(page, 'ns2_studio-utility');
});

test('a press before the script is there counts', async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => release = resolve);
  await page.route('**/fresh-ui/js/create.js', async (route) => {
    await held;
    await route.continue();
  });
  await page.goto('create/', { waitUntil: 'commit' });
  if (isPhone(page)) await button(page, 'Shape').click();
  else await button(page, 'All settings').click();
  await expect(list(page)).toBeHidden();
  release();
  await expect(list(page)).toBeVisible();
});

test('a press while the look of a link still loads counts once', async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => release = resolve);
  await page.route(/\/js\/preset-[^/]+\.js$/, async (route) => {
    await held;
    await route.continue();
  });
  const asked = page.waitForRequest(/\/js\/preset-[^/]+\.js$/);
  // The script of the page runs before the document is complete.
  await page.goto('create/?preset=ns2_bloom.corners-round', { waitUntil: 'domcontentloaded' });
  await asked;
  const html = page.locator('html');
  const scheme = await html.getAttribute('data-scheme');
  await button(page, 'Page in light or dark').click();
  await expect(html).toHaveAttribute('data-scheme', scheme!);
  release();
  await expect(html).toHaveAttribute('data-builder-ready', 'true');
  await expect(html).not.toHaveAttribute('data-scheme', scheme!);
  await expectCode(page, 'ns2_bloom.corners-round');
});

test('a choice while the look of a link still loads is one step', async ({ page }) => {
  test.skip(isPhone(page), 'The front of a phone has no choices of its own.');
  let release = () => {};
  const held = new Promise<void>((resolve) => release = resolve);
  await page.route(/\/js\/preset-[^/]+\.js$/, async (route) => {
    await held;
    await route.continue();
  });
  const asked = page.waitForRequest(/\/js\/preset-[^/]+\.js$/);
  await page.goto('create/?preset=ns2_bloom.density-airy', { waitUntil: 'domcontentloaded' });
  await asked;
  const small = page.locator('input[name=front-corners][value=small]');
  await small.locator('xpath=..').click();
  // The browser does not choose it on its own, or the press would count twice.
  await expect(small).toHaveAttribute('data-pressed');
  await expect(small).not.toBeChecked();
  release();
  await expectCode(page, 'ns2_bloom.corners-small.density-airy');
  await button(page, 'Undo').click();
  await expectCode(page, 'ns2_bloom.density-airy');
  await expect(button(page, 'Undo')).toHaveAttribute('aria-disabled', 'true');
});

test('the last of many quick choices counts', async ({ page }) => {
  await openBuilder(page);
  await openRow(page, 'corners');
  // The theme function loads with the first of them.
  await row(page, 'corners').evaluate((node) => {
    for (const value of ['small', 'medium', 'large', 'round']) {
      node.querySelector<HTMLInputElement>(`input[value=${value}]`)!.click();
    }
  });
  await expectCode(page, 'ns2_studio-utility.corners-round');
  for (const code of ['large', 'medium', 'small']) {
    await button(page, 'Undo').click();
    await expectCode(page, `ns2_studio-utility.corners-${code}`);
  }
});

test('an app that is there late takes the last look, with its colors', async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => release = resolve);
  await page.addInitScript(() => {
    const looks: { theme: string; brandCss: string }[] = [];
    Object.assign(globalThis, { looks });
    addEventListener(
      'message',
      ({ data }) => data?.type === 'ns-builder-state' && looks.push(data.state),
    );
  });
  await page.route('**/fresh-ui/js/preview.js', async (route) => {
    await held;
    await route.continue();
  });
  await page.goto('create/?preset=ns2_studio-utility.primary-0b5fff', { waitUntil: 'commit' });
  await expect(page.locator('html')).toHaveAttribute('data-builder-ready', 'true');
  await chooseTheme(page, 'Cloud');
  await expectCode(page, 'ns2_studio-cloud.primary-0b5fff');
  release();
  await expect(root(page)).toHaveAttribute('data-preset', 'studio-cloud');
  const looks = await root(page).evaluate(() =>
    (globalThis as unknown as { looks: { theme: string; brandCss: string }[] }).looks
  );
  expect(new Set(looks.map(({ theme }) => theme))).toEqual(new Set(['studio-cloud']));
  for (const { brandCss } of looks) expect(brandCss.includes('#0b5fff')).toBe(true);
});

test('an app whose document just begins does not stop the page', async ({ page }) => {
  await page.addInitScript(() => {
    const own = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentDocument')!;
    let isFirst = true;
    Object.defineProperty(HTMLIFrameElement.prototype, 'contentDocument', {
      ...own,
      get(this: HTMLIFrameElement) {
        // The browser gives a document without elements before the first bytes of the app are there.
        if (isFirst) return isFirst = false, new Document();
        return own.get!.call(this);
      },
    });
  });
  await openBuilder(page);
  await pick(page, 'corners', 'round');
  await expectCode(page, 'ns2_studio-utility.corners-round');
});

/* What the page loads, and when. */

test('the first screen loads only what it shows, and each part its own files', async ({ page }) => {
  // Without this, the scripts of the first change load as soon as the page is quiet.
  await savesData(page);
  const responses: Response[] = [];
  const known = new Set<string>();
  // The page and the app share files. The second one comes from the cache.
  page.on('response', (response) => {
    if (!known.has(response.url())) responses.push(response);
    known.add(response.url());
  });
  const names = () => responses.map((response) => new URL(response.url()).pathname);
  /** The scripts since the last call, and more files, are within their budget. */
  const expectWithin = async (step: BuilderPayload, more: RegExp = /$^/) => {
    // The page is idle once in its life, so a later step needs its own way to wait.
    await expect.poll(async () => {
      const { length } = responses;
      await page.waitForTimeout(400);
      return responses.length - length;
    }).toBe(0);
    const files = responses.splice(0).filter((response) =>
      /\.js$/.test(new URL(response.url()).pathname) || more.test(response.url())
    );
    const sizes = await Promise.all(files.map(async (file) => {
      const body = await file.body();
      return { raw: body.byteLength, gzip: gzipSync(body).byteLength };
    }));
    for (const kind of ['raw', 'gzip'] as const) {
      const sum = sizes.reduce((total, size) => total + size[kind], 0);
      const what = `${step} ${kind}: ${files.map((file) => file.url()).join(' ')}`;
      expect(sum, what).toBeGreaterThan(0);
      expect(sum, what).toBeLessThanOrEqual(PAYLOAD_BUDGETS[step][kind]);
    }
  };
  for (const query of ['?preset=ns2_studio-cloud', '']) {
    known.clear();
    responses.length = 0;
    await openBuilder(page, query);
    await expect(root(page)).toHaveAttribute('data-preview-ready', 'overview');
    await page.waitForLoadState('networkidle');
    const later = names().filter((path) =>
      /\/(?:list|wall|forms|more-charts)\.css$|\/(?:catalog|settings)\.json$/.test(path) ||
      /\/(?:brand|preset|list|wall|window|live|overview|preview-overrides|builder-shuffle)-[^/]+\.js$/
        .test(path) ||
      /\/assets\/theme-builder\//.test(path)
    );
    // A shared code needs the module that reads it, and another theme draws charts of its own.
    const needed = query ? /\/(?:preset|live|overview|preview-overrides)-[^/]+\.js$/ : /$^/;
    expect(later.filter((path) => !needed.test(path))).toEqual([]);
  }
  await expectWithin('builderJavaScript');
  await openGroup(page, 'shape');
  await expectWithin('builderList', /\/create\/(?:list\.css|settings\.json)$/);
  await page.keyboard.press('Escape');
  await page.locator('.name').click();
  await expect(wall(page)).toBeVisible();
  await expectWithin('builderWall', /\/create\/wall\.css$/);
});

test('without scripts the page shows the app, the command and how to go on', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
  const page = await context.newPage();
  await page.goto('create/');
  await expect(page.locator('.no-script')).toBeVisible();
  await expect(page.locator('.no-script code')).toHaveText(
    /^deno run -A (?:--minimum-dependency-age=0 )?jsr:@netscript\/cli(?:@\d\S+)? init my-app --preset ns2_studio-utility$/,
  );
  await expect(app(page).getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
  await context.close();
});

/* Files that a server refuses. */

/** The server refuses each of these files so many times. */
async function refuse(page: Page, files: RegExp, times: number): Promise<string[]> {
  const refused: string[] = [];
  await page.route(files, (route) => {
    const url = route.request().url();
    if (refused.filter((one) => one === url).length >= times) return route.continue();
    refused.push(url);
    return route.fulfill({ status: 503 });
  });
  return refused;
}

/** Every part that loads after the first screen: scripts, stylesheets, facts and the source of a theme. */
const LATER = /\/fresh-ui\/(?:.+\/)?(?!chunk-)[^/]+\.(?:js|css|json|txt)$/;
/** What loads by itself as soon as the page is quiet, with the files of the next themes. */
const AHEAD = new RegExp(
  '/js/(?:builder-shuffle|preset|brand|live|overview|preview-overrides)-[^/]+\\.js$|' +
    '/fresh-ui/(?:forms\\.css|presets/(?!studio-utility)[^/]+)$',
);
for (const isAhead of [false, true]) {
  const what = isAhead ? 'a file ahead of its use' : 'a file';
  test(`${what} that the server refuses once does not leave a dead control`, async ({ page }) => {
    let refused: string[];
    if (isAhead) {
      refused = await refuse(page, AHEAD, 1);
      await openBuilder(page);
      await expect.poll(() => refused.some((url) => /\/presets\//.test(url))).toBe(true);
    } else {
      await savesData(page);
      await openBuilder(page);
      refused = await refuse(page, LATER, 1);
    }
    await pick(page, 'corners', 'round');
    await expectCode(page, 'ns2_studio-utility.corners-round');
    await chooseTheme(page, 'Cloud');
    await expect(root(page)).toHaveAttribute('data-preset', 'studio-cloud');
    await pick(page, 'chart-share', 'waffle');
    await expectCode(page, 'ns2_studio-cloud.corners-round.chart-share-waffle');
    await button(page, 'Shuffle').click();
    await expect(said(page)).toHaveText(/^New combination on /);
    const files = [
      'preset',
      'brand',
      'builder-shuffle',
      ...isAhead ? [] : ['list', 'wall', 'window'],
    ];
    for (const file of files) {
      expect(refused.some((url) => url.includes(`/js/${file}`)), file).toBe(true);
    }
    await expect(page.locator('.notice')).toBeEmpty();
  });
}

test('a link whose reader does not come is not a wrong link', async ({ page }) => {
  await savesData(page);
  let release = () => {};
  const held = new Promise<void>((resolve) => release = resolve);
  const reader = /\/js\/preset-[^/]+\.js$/;
  await page.route(reader, async (route) => {
    await held;
    await route.fulfill({ status: 503 });
  });
  const asked = page.waitForRequest(reader);
  await page.goto('create/?preset=ns2_bloom.corners-round', { waitUntil: 'domcontentloaded' });
  await asked;
  const html = page.locator('html');
  const scheme = await html.getAttribute('data-scheme');
  // A press that waits for the look does not take the message away, and a later choice does not.
  await button(page, 'Page in light or dark').click();
  release();
  const notice = page.locator('.notice');
  await expect(notice).toHaveText(/^The look of this link did not load\./);
  // The app does not wait for the look any more.
  await expect(root(page)).not.toHaveAttribute('data-preview-wait');
  await expect(html).not.toHaveAttribute('data-scheme', scheme!);
  await expect(wall(page)).toBeHidden();
  await chooseTheme(page, 'Cloud');
  await expect(root(page)).toHaveAttribute('data-preset', 'studio-cloud');
  await expect(notice).toHaveText(/^The look of this link did not load\./);
  // Another message only stands in front of it.
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
  await button(page, 'Copy the link to this theme').click();
  await expect(notice).toHaveText(/^The browser blocked the clipboard\./);
  await notice.getByRole('button', { name: 'Close the message' }).click();
  await expect(notice).toHaveText(/^The look of this link did not load\./);
  await page.unrouteAll();
  await notice.getByRole('button', { name: 'Try again' }).click();
  await expectCode(page, 'ns2_bloom.corners-round');
  await expect(root(page)).toHaveAttribute('data-preset', 'bloom');
  await expect(notice).toBeEmpty();
  // The choice in between is a step that comes back.
  await button(page, 'Undo').click();
  await expectCode(page, 'ns2_studio-cloud');
  // The same for a link that opens in the page.
  await openBuilder(page);
  await refuse(page, reader, 99);
  await page.evaluate(() => location.hash = '#theme=ns2_bloom');
  await expect(notice).toHaveText(/^The look of this link did not load\./);
  await expect(wall(page)).toBeHidden();
});

test('a press before a link with a mistake opens changes nothing behind the wall', async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => release = resolve);
  await page.route(/\/js\/preset-[^/]+\.js$/, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto('create/?preset=ns2_nothing', { waitUntil: 'domcontentloaded' });
  await button(page, 'Existing app').click();
  // The last press counts, so this one has the wall in front of it too.
  if (!isPhone(page)) {
    await page.locator('label:has(> input[name=front-corners][value=round])').click();
  }
  release();
  await expect(wall(page)).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-builder-ready', 'true');
  await page.keyboard.press('Escape');
  await expect(wall(page)).toBeHidden();
  await expect(button(page, 'New app')).toHaveAttribute('aria-pressed', 'true');
  await expectCode(page, 'ns2_studio-utility');
  await expect(root(page)).not.toHaveAttribute('data-preview-wait');
});

test('a choice before a link that does not load shows the app at once', async ({ page }) => {
  test.skip(isPhone(page), 'The front of a phone has no choices of its own.');
  let release = () => {};
  const held = new Promise<void>((resolve) => release = resolve);
  const reader = /\/js\/preset-[^/]+\.js$/;
  await page.route(reader, async (route) => {
    await held;
    await route.fulfill({ status: 503 });
  });
  const asked = page.waitForRequest(reader);
  await page.goto('create/?preset=ns2_bloom.density-airy', { waitUntil: 'domcontentloaded' });
  await asked;
  await page.locator('label:has(> input[name=front-corners][value=round])').click();
  release();
  await expect(page.locator('.notice')).toHaveText(/^This choice did not load/);
  await expect(root(page)).not.toHaveAttribute('data-preview-wait');
  await expectCode(page, 'ns2_studio-utility');
});

test('a message covers nothing, and nothing covers it', async ({ page }, info) => {
  test.skip(!/^light-(?:390|1280|1440)$/.test(info.project.name), 'Its place has no colors.');
  // The longest message has a command with many settings.
  const settings = 'primary-0b5fff.primary-dark-60a5fa.gray-slate.tint-high.ground-tinted.' +
    'sidebar-dark.topbar-dark.corners-round.card-corners-large.button-corners-sharp.' +
    'density-comfortable.shadows-soft.borders-thin.lines-clear.buttons-lip.chart-share-waffle';
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'clipboard', { value: undefined })
  );
  const boxes = () =>
    page.evaluate(() =>
      ['.notice__in', '[data-side] .side', '.app iframe', '.front', '.take'].flatMap((part) => {
        const element = document.querySelector(part);
        if (!element) return [];
        const { left, top, right, bottom } = element.getBoundingClientRect();
        return [{ part, left, top, right, bottom }];
      })
    );
  const isFree = async (place: string) => {
    await expect.poll(async () => {
      const [message, ...parts] = await boxes();
      return parts.filter((part) =>
        Math.min(message.right, part.right) - Math.max(message.left, part.left) > 1 &&
        Math.min(message.bottom, part.bottom) - Math.max(message.top, part.top) > 1
      ).map(({ part }) => part);
    }, place).toEqual([]);
  };
  const sizes = isPhone(page)
    ? [[320, 700], [390, 900], [844, 390], [979, 700]]
    : [[980, 700], [1024, 800], [1440, 700]];
  for (const [width, height] of sizes) {
    const at = `${width}x${height}`;
    await page.setViewportSize({ width, height });
    await openBuilder(page, `?preset=ns2_studio-cloud.${settings}`);
    await button(page, 'Copy the command').click();
    const text = page.locator('.notice b');
    await expect(text, at).toBeInViewport({ ratio: .9 });
    await isFree(at);
    // One press takes the whole command, also the part that is out of sight.
    await text.click();
    expect(await page.evaluate(() => getSelection()!.toString()), at).toContain(
      'chart-share-waffle',
    );
    const group = button(page, /^Components(?:, |$)/);
    if (width >= 980) await button(page, 'All settings').click();
    await group.click();
    await isFree(`${at} with the settings`);
    await button(page, 'Lock theme').click();
    await page.locator('[data-row=buttons]').click();
    await expect(choices(page), at).toHaveAttribute('data-setting', 'buttons');
    await isFree(`${at} with a part`);
    await expectInSight(page, `${at}, the window of the part`);
    await choices(page).locator('label').nth(1).click();
    await expect(choices(page).locator('input').nth(1), at).toBeChecked();
    expect(await page.evaluate(() => scrollY), at).toBe(0);
  }
});

test('a file that does not come at all says so, and can be asked again', async ({ page }) => {
  await savesData(page);
  await openBuilder(page);
  await refuse(page, /\/create\/wall\.css$/, 99);
  const notice = page.locator('.notice');
  await page.locator('.name').click();
  await expect(notice).toHaveText(/^The themes did not load\./, { timeout: 10_000 });
  await page.unrouteAll();
  await notice.getByRole('button', { name: 'Try again' }).click();
  await expect(wall(page)).toBeVisible();
  await page.keyboard.press('Escape');
  // Without the codec there is no code, so the last look comes back.
  await refuse(page, /\/js\/preset-[^/]+\.js$/, 99);
  await openRow(page, 'corners');
  await row(page, 'corners').locator('label:has(input[value=round])').click();
  await expect(notice).toHaveText(/^This choice did not load, so the last look is back\./);
  await expectCode(page, 'ns2_studio-utility');
  await expect(valueOf(page, 'corners')).toHaveText('Sharp');
  // A theme without an own setting still works.
  await chooseTheme(page, 'Bloom');
  await expect(root(page)).toHaveAttribute('data-preset', 'bloom');
  await expectCode(page, 'ns2_bloom');
});

test('without the check of the colors, the code keeps the color and the page says so', async ({ page }) => {
  await page.route(/\/js\/brand-[^/]+\.js$/, (route) => route.abort());
  await openBuilder(page, '?preset=ns2_studio-utility.primary-0b5fff');
  await expectCode(page, 'ns2_studio-utility.primary-0b5fff');
  const notice = page.locator('.notice');
  await expect(notice).toHaveText(
    /^The colors did not load, so the app shows the ones of the theme\./,
  );
  await chooseTheme(page, 'Bloom');
  await expect(root(page)).toHaveAttribute('data-preset', 'bloom');
  await expectCode(page, 'ns2_bloom.primary-0b5fff');
  const paint = () => styleOf(page, 'main .ns-btn[data-variant=primary]', '--ns-primary');
  const ofTheme = await paint();
  // The next try brings the color.
  await page.unrouteAll();
  await notice.getByRole('button', { name: 'Try again' }).click();
  await expect.poll(paint).not.toBe(ofTheme);
  await expect(notice).toBeEmpty();
});

/* Sizes, names and contrast. */

test('names and numbers in the front and the list do not touch', async ({ page }, info) => {
  test.skip(!/^light-(?:1280|1440)$/.test(info.project.name), 'One census over all widths.');
  const code = 'ns2_studio-signal.primary-0b5fff.gray-slate.heading-lora.corners-round.' +
    'density-airy.buttons-lip.tabs-pills.chart-share-waffle.chart-time-line';
  for (const width of [320, 412, 980, 1024, 1319, 1320, 1439, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await openBuilder(page, '?preset=' + code);
    // The label above the name says "Studio" on a wide screen.
    expect(await page.locator('.name').innerText(), `${width}`)
      .toBe(width < 1440 ? 'Studio Signal' : 'Signal');
    if (width >= 980) await button(page, 'All settings').click();
    const words = page.getByRole('group', { name: width < 980 ? 'Settings' : 'Groups' });
    await expect(words.locator('.count')).toHaveCount(5);
    const gaps = await words.getByRole('button').evaluateAll((buttons) => {
      const boxes = buttons.map((one) => {
        const range = document.createRange();
        range.selectNodeContents(one);
        return range.getBoundingClientRect();
      });
      return boxes.slice(1).map((box, index) => box.left - boxes[index].right);
    });
    expect(Math.min(...gaps), `${width}: ${gaps}`).toBeGreaterThanOrEqual(5);
  }
});

test(
  'nothing is wider than the page, from a small phone to a wide screen',
  async ({ page }, info) => {
    test.skip(!/^light-(?:1280|1440)$/.test(info.project.name), 'One census over all widths.');
    for (const width of [320, 390, 599, 768, 979, 1024, 1280, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      await openBuilder(page);
      const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
      expect(await fits(), `page at ${width}`).toBe(true);
      // The front keeps its choices apart, and the first screen has the front and the command.
      const over = await page.locator('.front__in > .choice').evaluateAll((parts) => {
        const boxes = parts.map((part) => {
          const { left, right, top, bottom, width } = part.getBoundingClientRect();
          return { name: part.className, left, right, top, bottom, width };
        }).filter(({ width }) => width);
        return boxes.flatMap((one, i) =>
          boxes.slice(i + 1).filter((other) =>
            Math.min(one.right, other.right) - Math.max(one.left, other.left) > 1 &&
            Math.min(one.bottom, other.bottom) - Math.max(one.top, other.top) > 1
          ).map((other) => [one, other])
        );
      });
      expect(over, `choices of the front at ${width}`).toEqual([]);
      if (width < 980) await button(page, 'Shape').click();
      else await button(page, 'All settings').click();
      await expect(list(page)).toBeVisible();
      expect(await fits(), `list at ${width}`).toBe(true);
      await page.keyboard.press('Escape');
      await page.locator('.name').click();
      await expect(page.locator('.wall')).toBeVisible();
      expect(await fits(), `wall at ${width}`).toBe(true);
    }
  },
);

test.describe('with a finger', () => {
  test.use({ hasTouch: true, isMobile: true });

  test('controls have names, and targets have the size for a finger', async ({ page }) => {
    /** The controls that have no name, or that a finger misses. The samples are only pictures. */
    const faults = (part: Locator) =>
      part.evaluate((element) =>
        [...element.querySelectorAll<HTMLElement>(
          'button, summary, header a, label:has(> input[type=radio])',
        )].filter((node) =>
          node.checkVisibility({ visibilityProperty: true }) && !node.closest('.skip, [inert]')
        ).map((node) => {
          const box = node.getBoundingClientRect();
          // A small word takes presses around it too.
          const around = getComputedStyle(node, '::after');
          const size = (kind: 'width' | 'height') =>
            Math.max(box[kind], around.position === 'absolute' ? parseFloat(around[kind]) || 0 : 0);
          const [width, height] = [size('width'), size('height')];
          const name = node.getAttribute('aria-label') || node.title ||
            node.querySelector('input')?.getAttribute('aria-label') || node.textContent!.trim();
          return { name, width, height };
        }).filter(({ name, width, height }) => !name || Math.min(width, height) < 43.9)
      );
    const body = page.locator('body');
    // Tablets and laptops with a screen to touch.
    for (const width of isPhone(page) ? [] : [980, 1024, 1099, 1440, 1759, 1760]) {
      await page.setViewportSize({ width, height: 900 });
      // An own color takes one more place.
      await openBuilder(page, '?preset=ns2_apple-classic.primary-dc2626');
      expect(await faults(body), `the first screen at ${width}`).toEqual([]);
      const over = await page.locator('.front__in').evaluate((node) =>
        [...node.children].filter((part) => {
          const { right } = part.getBoundingClientRect();
          return right > node.getBoundingClientRect().right ||
            [...part.querySelectorAll('label')].some((label) =>
              label.getBoundingClientRect().right > right + 1
            );
        }).map(({ className }) => className)
      );
      expect(over, `the front at ${width}`).toEqual([]);
    }
    await openBuilder(page);
    expect(await faults(body)).toEqual([]);
    for (const { id } of GROUPS) {
      await openGroup(page, id);
      expect(await faults(body), id).toEqual([]);
    }
    await openRow(page, 'primary');
    expect(await faults(body), 'an open row').toEqual([]);
    await openRow(page, 'buttons');
    expect(await faults(choices(page)), 'the window in the app').toEqual([]);
    await openWall(page);
    expect(await faults(wall(page)), 'the wall').toEqual([]);
    if (isPhone(page)) return;
    // A phone on its side has little room beside the part, so the window is narrow.
    await page.setViewportSize({ width: 844, height: 390 });
    await openBuilder(page);
    await app(page).getByText('Last 5 weeks').first().tap();
    await expect(choices(page)).toHaveAttribute('data-fit', 'narrow');
    expect(await faults(choices(page)), 'a narrow window').toEqual([]);
  });
});

test('a long name of a theme fits beside its buttons', async ({ page }) => {
  for (const width of isPhone(page) ? [320, 390] : [980, 1100, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    // With an own setting there is one more button beside the name.
    await openBuilder(page, '?preset=ns2_apple-classic.primary-dc2626');
    const name = page.locator('.name');
    await expect.poll(
      () =>
        name.evaluate((node) => {
          const [word, room] = [node.firstElementChild!, node.closest('.choice--theme')!]
            .map((part) => part.getBoundingClientRect());
          return word.right <= room.right && node.scrollWidth <= node.clientWidth;
        }),
      `at ${width}`,
    ).toBe(true);
    await expect(name.locator('svg')).toBeInViewport({ ratio: 1 });
  }
});

test('no part of the page has a fault that axe can find', async ({ page }) => {
  await openBuilder(page);
  await expectAccessible(page);
  await openRow(page, 'primary');
  await expectAccessible(page);
  await writeColor(page, 'primary', 'not-a-color');
  await expectAccessible(page);
  await openRow(page, 'buttons');
  await expectAccessible(page);
  // The fonts have one more button, below the samples.
  await choices(page).locator('.tb-tabs').getByRole('button', { name: 'Font' }).click();
  const allFonts = choices(page).getByRole('button', { name: 'All fonts' });
  await expect(allFonts).toBeVisible();
  await expectAccessible(page);
  // axe can't tell what is behind a window, so its own buttons are measured here.
  for (const part of [allFonts, ...await choices(page).locator('.tb-band button').all()]) {
    expect(await contrastOf(part), await part.innerText()).toBeGreaterThanOrEqual(AA_TEXT_CONTRAST);
  }
  await page.locator('.name').click();
  await expect(page.locator('.wall')).toBeVisible();
  await expectAccessible(page);
});

test(
  'every theme draws the app in light and dark, with its own fonts from this site',
  async ({ page, baseURL }, info) => {
    test.skip(!/^light-(?:1280|1440)$/.test(info.project.name), 'One census across both schemes.');
    test.setTimeout(240_000);
    const { origin } = new URL(baseURL!);
    const outside: string[] = [];
    page.on('request', (request) => {
      const url = request.url();
      if (new URL(url).origin !== origin) outside.push(url);
    });
    await openBuilder(page);
    const { themes } = JSON.parse((await page.locator('#theme-builder-facts').textContent())!) as {
      themes: { id: string }[];
    };
    expect(themes).toHaveLength(24);
    for (const { id } of themes) {
      await expect(root(page)).toHaveAttribute('data-preset', id);
      const grounds: string[] = [];
      for (let round = 0; round < 2; round++) {
        const state = await root(page).evaluate(async (html) => {
          await document.fonts.ready;
          const style = getComputedStyle(html);
          const first = (role: string) =>
            style.getPropertyValue(role).split(',')[0].trim().replaceAll(/["']/g, '');
          const loaded = [...document.fonts].filter(({ status }) => status === 'loaded')
            .map(({ family }) => family.replaceAll(/["']/g, ''));
          return {
            ground: style.backgroundColor,
            missing: ['--ns-font-sans', '--ns-font-heading'].map(first)
              .filter((family) => !loaded.includes(family)),
            wide: html.scrollWidth > html.clientWidth,
            // A figure that is taller than its line covers the label above it.
            cut: [...document.querySelectorAll<HTMLElement>('.ns-stats-grid__value')]
              .filter((node) => {
                const { fontSize, lineHeight } = getComputedStyle(node);
                return node.scrollWidth > node.clientWidth ||
                  parseFloat(fontSize) > parseFloat(lineHeight);
              }).length,
          };
        });
        grounds.push(state.ground);
        expect(state, id).toMatchObject({ missing: [], wide: false, cut: 0 });
        const scheme = await root(page).getAttribute('data-scheme');
        await button(page, 'App in dark').click();
        await expect(root(page)).not.toHaveAttribute('data-scheme', scheme!);
      }
      expect(grounds[0], `${id} has a dark look of its own`).not.toBe(grounds[1]);
      await button(page, 'Next theme').click();
    }
    await expect(root(page)).toHaveAttribute('data-preset', themes[0].id);
    expect(outside).toEqual([]);
  },
);
