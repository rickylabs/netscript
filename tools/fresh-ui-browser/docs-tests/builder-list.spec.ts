/** The list of all settings: groups, search, colors, surfaces, fonts and shapes. */
import { expect, type Locator, type Page } from '@playwright/test';
import { AA_TEXT_CONTRAST, contrastRatio } from '../../docs-site/contrast.ts';
import { GROUPS } from '../../docs-site/fresh-ui/create/groups.ts';
import { ROWS } from '../../docs-site/fresh-ui/create/list/rows.ts';
import {
  app,
  button,
  chooseTheme,
  codeOf,
  colorField,
  expectCode,
  isPhone,
  list,
  lock,
  openBuilder,
  openCode,
  openGroup,
  openRow,
  openScreen,
  pick,
  root,
  row,
  test,
  valueOf,
  writeColor,
} from './builder-controls.ts';

const status = (page: Page) => list(page).getByRole('status');
const find = (page: Page) => page.getByRole('searchbox', { name: 'Find a setting' });
const undo = (page: Page) => button(page, 'Undo').click();
const styleOf = (page: Page, selector: string, property: string) =>
  root(page).locator(selector).filter({ visible: true }).first()
    .evaluate((node, name) => getComputedStyle(node).getPropertyValue(name), property);
const ground = (page: Page) =>
  root(page).evaluate((html) => getComputedStyle(html).getPropertyValue('--ns-bg').trim());

/** The text and the background of an element, with see-through colors over the ones behind them. */
const painted = (part: Locator) =>
  part.evaluate((element) => {
    const canvas = document.createElement('canvas').getContext('2d')!;
    const colors: string[] = [];
    for (let node: Element | null = element; node; node = node.parentElement) {
      colors.unshift(getComputedStyle(node).backgroundColor);
    }
    const paint = (color: string): string => {
      canvas.fillStyle = color;
      canvas.fillRect(0, 0, 1, 1);
      return `rgb(${[...canvas.getImageData(0, 0, 1, 1).data].slice(0, 3).join(', ')})`;
    };
    const [ground] = colors.map(paint).slice(-1);
    return { ground, ink: paint(getComputedStyle(element).color) };
  });
const groundOf = async (part: Locator) => (await painted(part)).ground;
const contrastOf = async (part: Locator) => {
  const { ink, ground } = await painted(part);
  return contrastRatio(ink, ground);
};

test('five groups hold every setting, and a search finds each by its name', async ({ page }) => {
  await openBuilder(page);
  await openGroup(page, 'color');
  for (const { id } of GROUPS) {
    await openGroup(page, id);
    await expect(page.locator('.row__head')).toHaveCount(ROWS[id].length);
    expect(
      await page.locator('.row__head').evaluateAll((all) =>
        all.map((node) => (node as HTMLElement).dataset.row)
      ),
    ).toEqual(ROWS[id].map((row) => row.id));
  }
  for (
    const [text, first] of [
      ['rounded', 'corners'],
      ['Grey', 'gray'],
      ['font', 'pair'],
      ['pie', 'chart-share'],
      ['modal', 'dialogs'],
      ['icon set', 'icons'],
      ['dark mode color', 'primary-dark'],
      ['wcag', 'contrast'],
    ]
  ) {
    await find(page).fill(text);
    await expect(page.locator('.row__head').first(), text).toHaveAttribute('data-row', first);
    const count = await page.locator('.row__head').count();
    await expect(status(page)).toHaveText(
      count === 1 ? '1 setting found' : `${count} settings found`,
    );
    await expect(page.getByRole('group', { name: 'Groups' })).toHaveCount(0);
  }
  await find(page).fill('zzz');
  await expect(list(page)).toContainText('No setting has this name.');
  await expect(status(page)).toHaveText('0 settings found');
  // Enter opens the first one, and an empty search brings the group back.
  await find(page).fill('shadow');
  await find(page).press('Enter');
  if (isPhone(page)) await expect(row(page, 'shadows')).toHaveAttribute('data-open');
  await expect(page.locator('[data-row=shadows]')).toHaveAttribute('aria-expanded', 'true');
  await find(page).fill('');
  await expect(page.locator('.row__head')).toHaveCount(ROWS.charts.length);
});

test('a main color changes the app like the command, and its shades keep the contrast', async ({ page }) => {
  await openBuilder(page);
  // A named color, the color picker and words in the field.
  await pick(page, 'primary', '#7c3aed');
  await expect(valueOf(page, 'primary')).toHaveText('Violet');
  await writeColor(page, 'primary', 'rebeccapurple');
  await expectCode(page, 'ns2_studio-utility.primary-663399');
  await expect(valueOf(page, 'primary')).toHaveText('#663399');
  await writeColor(page, 'primary', '#0b5fff');
  await expectCode(page, 'ns2_studio-utility.primary-0b5fff');
  const main = app(page).locator('main .ns-btn[data-variant=primary]').first();
  const isDark = await root(page).getAttribute('data-scheme') === 'dark';
  // Light takes the color as it is, and dark a shade of it that `ui:theme` finds.
  if (!isDark) await expect.poll(() => groundOf(main)).toBe('rgb(11, 95, 255)');
  // A light yellow gets the closest shade with enough contrast, and the row says which part has it.
  await writeColor(page, 'primary', '#fde047');
  await expectCode(page, 'ns2_studio-utility.primary-fde047');
  await expect.poll(() => contrastOf(main)).toBeGreaterThanOrEqual(AA_TEXT_CONTRAST);
  if (!isDark) {
    await expect(row(page, 'primary').locator('.note').first())
      .toContainText('the closest shade with enough contrast.');
  }
  await row(page, 'primary').getByRole('button', { name: 'Back to the theme' }).click();
  await expectCode(page, 'ns2_studio-utility');
  await expect(row(page, 'primary').getByRole('radio').first()).toBeChecked();
});

test('a wrong color says what is wrong and changes nothing', async ({ page }) => {
  await openBuilder(page);
  await writeColor(page, 'primary', 'not-a-color');
  const field = colorField(page, 'primary');
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(field).toHaveAccessibleDescription(/\S/);
  await expect(row(page, 'primary').getByRole('alert')).toBeVisible();
  await expectCode(page, 'ns2_studio-utility');
  // A color with alpha cannot be a main color.
  await writeColor(page, 'primary', '#0b5fff80');
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await writeColor(page, 'primary', '#0b5fff');
  await expect(row(page, 'primary').getByRole('alert')).toHaveCount(0);
  await expectCode(page, 'ns2_studio-utility.primary-0b5fff');
});

test('the color of the theme has the name that its row shows', async ({ page }) => {
  // This theme has another color in dark mode, with another name.
  await openBuilder(page, '?preset=ns2_fluent-2-web');
  await openRow(page, 'primary');
  const shown = (await valueOf(page, 'primary').innerText()).trim();
  await expect(row(page, 'primary').locator('input[value=""]'))
    .toHaveAccessibleName(`${shown}, the color of the theme`);
});

test('dark mode follows the main color, or takes its own', async ({ page }) => {
  await openBuilder(page);
  await writeColor(page, 'primary', '#0b5fff');
  await expect(valueOf(page, 'primary-dark')).toHaveText('Follows');
  await writeColor(page, 'primary-dark', 'plum');
  await expectCode(page, 'ns2_studio-utility.primary-0b5fff.primary-dark-dda0dd');
  await expect(valueOf(page, 'primary-dark')).toHaveText('#dda0dd');
  const main = app(page).locator('main .ns-btn[data-variant=primary]').first();
  await expect.poll(() => groundOf(main)).toBe(
    await root(page).getAttribute('data-scheme') === 'dark'
      ? 'rgb(221, 160, 221)'
      : 'rgb(11, 95, 255)',
  );
  await row(page, 'primary-dark').getByRole('button', { name: 'Back to the theme' }).click();
  await expectCode(page, 'ns2_studio-utility.primary-0b5fff');
  await expect(valueOf(page, 'primary-dark')).toHaveText('Follows');
});

test('a drag in the color picker is one step', async ({ page }) => {
  await openBuilder(page);
  await openRow(page, 'primary');
  // The system draws the picker, so the events come from here.
  const move = (values: string[], end: boolean) =>
    page.getByLabel('Main color, from the color picker').evaluate((node, [values, end]) => {
      const input = node as HTMLInputElement;
      for (const value of values as string[]) {
        input.value = value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
      if (end) input.dispatchEvent(new Event('change', { bubbles: true }));
    }, [values, end] as const);
  await move(['#7c3aed', '#6d28d9'], false);
  await expectCode(page, 'ns2_studio-utility.primary-6d28d9');
  await move(['#5b21b6'], true);
  await expectCode(page, 'ns2_studio-utility.primary-5b21b6');
  await undo(page);
  await expectCode(page, 'ns2_studio-utility');
  await expect(button(page, 'Undo')).toHaveAttribute('aria-disabled', 'true');
});

test('a color that looks like an error offers another error color', async ({ page }) => {
  await openBuilder(page, '?preset=ns2_studio-cloud');
  await writeColor(page, 'primary', '#0369a1');
  await expectCode(page, 'ns2_studio-cloud.primary-0369a1');
  const use = (name: string) =>
    row(page, name).getByRole('button', { name: /^Use (?:orange|crimson|magenta) for errors$/ });
  await expect(use('primary')).toHaveCount(0);
  await writeColor(page, 'primary', '#dc2626');
  await use('primary').click();
  await expectCode(page, /^ns2_studio-cloud\.primary-dc2626\.errors-(?:orange|crimson|magenta)$/);
  await expect(use('primary')).toHaveCount(0);
  await expect(colorField(page, 'primary')).toBeFocused();
  // The same color in dark only says it at its own row.
  await openBuilder(page, '?preset=ns2_studio-cloud');
  await writeColor(page, 'primary-dark', '#dc2626');
  await expect(row(page, 'primary-dark')).toContainText('may look alike in dark mode');
  await use('primary-dark').click();
  await expect(colorField(page, 'primary-dark')).toBeFocused();
  await expectCode(page, /primary-dark-dc2626\.errors-/);
});

test('every pair of colors can be read, the closest to its limit first', async ({ page }) => {
  await openBuilder(page);
  await expect(page.locator('html')).toHaveAttribute('data-builder-ready', 'true');
  await openRow(page, 'contrast');
  await expect(valueOf(page, 'contrast')).toHaveText(/^\d{2,} pairs pass$/);
  const pairs = row(page, 'contrast').getByRole('listitem');
  await expect(pairs).toHaveCount(6);
  const all = row(page, 'contrast').getByRole('button', { name: /^Show all \d+$/ });
  const count = Number((await all.textContent())!.match(/\d+/)![0]);
  await all.click();
  await expect(pairs).toHaveCount(count);
  // Each pair says how much it needs, and opens the names of its tokens.
  await expect(pairs.first().locator('summary')).toHaveText(/\d+\.\d:1 needs (?:4\.5|3\.0):1$/);
  const tokens = pairs.first().locator('code').first();
  await expect(tokens).toBeHidden();
  await pairs.first().locator('summary').press('Enter');
  await expect(tokens).toBeVisible();
  await expect(tokens).toHaveText(/^[\w-]+ on [\w-]+/);
  const scheme = await root(page).getAttribute('data-scheme');
  await expect(row(page, 'contrast')).toContainText(`Closest to the limit in ${scheme}`);
  await expect(row(page, 'contrast').locator('[data-low]')).toHaveCount(0);
  // The list follows the colors and the scheme of the app.
  const words = async () => await pairs.allTextContents();
  const before = await words();
  await page.keyboard.press('Escape');
  await openCode(page, 'ns2_bloom.primary-0b5fff');
  await openRow(page, 'contrast');
  await expect.poll(words).not.toEqual(before);
  await expect(valueOf(page, 'contrast')).toHaveText(/pairs pass$/);
});

test('the tint of a theme starts in the middle, and each of its choices counts', async ({ page }) => {
  // The gray of this theme is already strong.
  await openBuilder(page, '?preset=ns2_studio-cloud');
  await lock(page, 'tint');
  await expect(valueOf(page, 'tint')).toHaveText('Medium');
  const seen = [await ground(page)];
  for (const [value, code] of [['high', '.tint-high'], ['low', '.tint-low'], ['medium', '']]) {
    await pick(page, 'tint', value);
    await expectCode(page, 'ns2_studio-cloud' + code);
    await expect.poll(() => ground(page)).not.toBe(seen.at(-1));
    seen.push(await ground(page));
  }
  expect(seen[3]).toBe(seen[0]);
  expect(new Set(seen).size).toBe(3);
  // The lock keeps what the row says.
  await chooseTheme(page, 'Studio Signal');
  await expectCode(page, 'ns2_studio-signal');
  await openGroup(page, 'color');
  await expect(valueOf(page, 'tint')).toHaveText('Medium');
});

test('gray, tint and page change the app in the direction of their names', async ({ page }) => {
  await openBuilder(page, '?preset=ns2_studio-cloud');
  const color = async () => {
    const parts = (await groundOf(root(page))).match(/\d+/g)!.map(Number);
    return {
      sum: parts.reduce((total, part) => total + part, 0),
      spread: Math.max(...parts) - Math.min(...parts),
    };
  };
  const after = async (name: string, value: string) => {
    const before = await ground(page);
    await pick(page, name, value);
    await expect.poll(() => ground(page)).not.toBe(before);
    return await color();
  };
  const sand = await after('gray', 'sand');
  await expect(valueOf(page, 'gray')).toHaveText('Sand');
  const high = await after('tint', 'high');
  const low = await after('tint', 'low');
  expect(high.spread).toBeGreaterThan(sand.spread);
  expect(low.spread).toBeLessThan(sand.spread);
  const deep = await after('ground', 'deep');
  await expect(valueOf(page, 'ground')).toHaveText('Deep');
  const white = await after('ground', 'white');
  expect(deep.sum).toBeLessThan(white.sum);
  if (await root(page).getAttribute('data-scheme') === 'dark') {
    expect(white.sum).toBeLessThan(3 * 40);
  } else expect(white.sum).toBeGreaterThan(3 * 250);
  const code = 'ns2_studio-cloud.gray-sand.tint-low.ground-white';
  await expectCode(page, code);
  const kept = await ground(page);
  // The address opens the same look again.
  await page.reload();
  await expectCode(page, code);
  await expect.poll(() => ground(page)).toBe(kept);
  // A gray without a color has no tint.
  await pick(page, 'gray', 'neutral');
  await openRow(page, 'tint');
  await expect(row(page, 'tint')).toContainText('This gray has no color, so a tint does not show.');
});

test('every move of one press on the hue slider is one step', async ({ page }) => {
  await openBuilder(page);
  await openRow(page, 'gray');
  const slider = page.getByRole('slider', { name: 'Own hue' });
  await slider.scrollIntoViewIfNeeded();
  const box = (await slider.boundingBox())!;
  const at = (share: number) => [box.x + box.width * share, box.y + box.height / 2] as const;
  await page.mouse.move(...at(0.2));
  await page.mouse.down();
  await page.mouse.move(...at(0.3));
  await expectCode(page, /gray-hue-\d+$/);
  const first = await codeOf(page);
  await page.mouse.move(...at(0.6));
  await page.mouse.up();
  await expect.poll(() => codeOf(page)).not.toBe(first);
  const degrees = await slider.inputValue();
  expect(Math.abs(Number(degrees) - 0.6 * 359)).toBeLessThan(12);
  await expectCode(page, `ns2_studio-utility.gray-hue-${degrees}`);
  await expect(valueOf(page, 'gray')).toHaveText(`Hue ${degrees}`);
  await expect(row(page, 'gray').locator('input[type=radio]:checked')).toHaveCount(0);
  await undo(page);
  await expectCode(page, 'ns2_studio-utility');
  // The keyboard: each press is a step, and the slider starts at the gray that shows.
  await pick(page, 'gray', 'mist');
  await expect(slider).toHaveValue('200');
  await slider.focus();
  for (const hue of [201, 202, 203]) {
    await slider.press('ArrowRight');
    await expectCode(page, `ns2_studio-utility.gray-hue-${hue}`);
  }
  await slider.press('Control+z');
  await expectCode(page, 'ns2_studio-utility.gray-hue-202');
  await slider.press('Control+z');
  await expectCode(page, 'ns2_studio-utility.gray-hue-201');
});

test('another action right after a move of the slider keeps both in their order', async ({ page }) => {
  await openBuilder(page);
  await openRow(page, 'gray');
  const slider = page.getByRole('slider', { name: 'Own hue' });
  /** Move the slider and press something else before the look follows. */
  const moveThen = (value: string, selector: string) =>
    slider.evaluate((node, [value, selector]) => {
      const input = node as HTMLInputElement;
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector<HTMLElement>(selector)!.click();
    }, [value, selector]);
  await moveThen('15', 'input[name=list-gray][value=sand]');
  await expectCode(page, 'ns2_studio-utility.gray-sand');
  // Nothing of the slider comes later.
  await page.waitForTimeout(300);
  await expectCode(page, 'ns2_studio-utility.gray-sand');
  await undo(page);
  await expectCode(page, 'ns2_studio-utility.gray-hue-15');
});

test('the sidebar, the top bar and errors take the colors of their pictures', async ({ page }) => {
  await openBuilder(page, '?preset=ns2_studio-ledger');
  const part = (name: string) => app(page).locator(`.ns-dashboard__${name}`).first();
  const before = await groundOf(part('topbar'));
  await pick(page, 'topbar', 'brand');
  await expectCode(page, 'ns2_studio-ledger.topbar-brand');
  await expect.poll(() => groundOf(part('topbar'))).not.toBe(before);
  await pick(page, 'sidebar', 'dark');
  await expectCode(page, 'ns2_studio-ledger.sidebar-dark.topbar-brand');
  await pick(page, 'errors', 'magenta');
  await expectCode(page, 'ns2_studio-ledger.sidebar-dark.topbar-brand.errors-magenta');
  await expect(valueOf(page, 'errors')).toHaveText('Magenta');
  // An error of the app gets the color of the picture.
  const dot = await groundOf(row(page, 'errors').locator('label:has(input[value=magenta]) .dot'));
  await expect.poll(() =>
    root(page).evaluate((html) => {
      const canvas = document.createElement('canvas').getContext('2d')!;
      canvas.fillStyle = getComputedStyle(html).getPropertyValue('--ns-destructive');
      canvas.fillRect(0, 0, 1, 1);
      return `rgb(${[...canvas.getImageData(0, 0, 1, 1).data].slice(0, 3).join(', ')})`;
    })
  ).toBe(dot);
  // Text on the new surfaces stays readable, also on a theme with see-through bars.
  for (const theme of ['bloom', 'cupertino', 'liquid', 'fluent']) {
    await openCode(page, `ns2_${theme}.sidebar-brand.topbar-brand`);
    await expect(root(page)).toHaveAttribute('data-preset', theme);
    await expect.poll(() => contrastOf(part('topbar')), { message: theme })
      .toBeGreaterThanOrEqual(AA_TEXT_CONTRAST);
  }
});

test(
  'the first visit decides the app until somebody chooses light or dark',
  async ({ page }, info) => {
    const other = info.project.use.colorScheme === 'dark' ? 'light' : 'dark';
    await openBuilder(page, '?preset=ns2_studio-cloud');
    await pick(page, 'scheme', other);
    await expectCode(page, `ns2_studio-cloud.scheme-${other}`);
    await expect(root(page)).toHaveAttribute('data-scheme', other);
    await expect(valueOf(page, 'scheme')).toHaveText(other === 'dark' ? 'Dark' : 'Light');
    await button(page, 'App in dark').click();
    await expect(root(page)).toHaveAttribute('data-scheme', info.project.use.colorScheme!);
    await expectCode(page, `ns2_studio-cloud.scheme-${other}`);
  },
);

/** The family of an element in the app, and whether a loaded file has its weight. */
const fontOf = (page: Page, selector: string) =>
  root(page).locator(selector).filter({ visible: true }).first().evaluate(async (node) => {
    await document.fonts.ready;
    const { fontFamily, fontWeight } = getComputedStyle(node);
    const family = fontFamily.split(',')[0].replaceAll('"', '');
    const isLoaded = [...document.fonts].some((face) => {
      const [least, most = least] = face.weight.split(' ').map(Number);
      return face.family.replaceAll('"', '') === family && face.status === 'loaded' &&
        least <= Number(fontWeight) && Number(fontWeight) <= most;
    });
    return `${family} ${isLoaded ? 'loaded' : 'missing'}`;
  });

test('a pair of fonts, one other font, and back to the theme', async ({ page }) => {
  const names: string[] = [];
  page.on(
    'request',
    (request) => request.url().endsWith('/catalog/names.css') && names.push(request.url()),
  );
  await openBuilder(page, '?preset=ns2_studio-cloud');
  expect(names, 'the samples of the names load with the choices').toEqual([]);
  await openRow(page, 'pair');
  const pair = row(page, 'pair').getByRole('radio', { name: 'Newsreader with Hanken Grotesk' });
  await pair.locator('xpath=..').click();
  await expect.poll(() => names.length).toBeGreaterThan(0);
  await expectCode(page, 'ns2_studio-cloud.body-hanken-grotesk.heading-newsreader');
  await expect(valueOf(page, 'pair')).toHaveText('Newsreader, Hanken Grotesk');
  await expect.poll(() => fontOf(page, 'h1')).toBe('Newsreader loaded');
  await expect.poll(() => fontOf(page, 'main p')).toBe('Hanken Grotesk loaded');
  await expect(root(page)).toHaveCSS('font-synthesis-weight', 'none');
  await pick(page, 'body', 'inter');
  await expect.poll(() => fontOf(page, 'main p')).toBe('Inter loaded');
  await row(page, 'body').getByRole('button', { name: 'Back to the theme' }).click();
  await expectCode(page, 'ns2_studio-cloud.heading-newsreader');
  await undo(page);
  await expectCode(page, 'ns2_studio-cloud.body-inter.heading-newsreader');
  // The address opens the same fonts.
  await page.reload();
  await expect.poll(() => fontOf(page, 'h1')).toBe('Newsreader loaded');
  await expect.poll(() => fontOf(page, 'main p')).toBe('Inter loaded');
  await openRow(page, 'pair');
  await row(page, 'pair').getByRole('button', { name: 'Back to the theme' }).click();
  await expectCode(page, 'ns2_studio-cloud');
});

test('a font with one weight, and a font that the server refuses', async ({ page }) => {
  await openBuilder(page, '?preset=ns2_studio-cloud');
  await openRow(page, 'body');
  // These have no weights for a text.
  for (const name of ['dm-mono', 'fragment-mono', 'instrument-serif']) {
    await expect(row(page, 'body').locator(`input[value=${name}]`)).toHaveCount(0);
  }
  await openRow(page, 'heading');
  await row(page, 'heading').locator('input[value=instrument-serif]').locator('xpath=..').click();
  await expectCode(page, 'ns2_studio-cloud.heading-instrument-serif');
  await expect.poll(async () => (await fontOf(page, 'h1')).startsWith('Instrument Serif')).toBe(
    true,
  );
  // The text keeps the font of the theme with all its weights.
  await expect.poll(() => fontOf(page, 'main .ns-btn')).toBe('Figtree loaded');
  await page.route('**/catalog/fredoka.css', (route) => route.abort());
  await row(page, 'heading').locator('input[value=fredoka]').locator('xpath=..').click();
  await expectCode(page, 'ns2_studio-cloud.heading-fredoka');
  await expect(app(page).locator('h1').first()).toBeVisible();
});

test('a locked font, gray and tint go along to another theme', async ({ page }) => {
  await openBuilder(page, '?preset=ns2_studio-atelier');
  await lock(page, 'body');
  await chooseTheme(page, 'Studio Signal');
  await expectCode(page, /^ns2_studio-signal\.body-[a-z-]+$/);
  // The strength of a tint belongs to the gray, so a locked gray takes it along.
  await openBuilder(page, '?preset=ns2_studio-cloud');
  await lock(page, 'gray');
  await chooseTheme(page, 'Studio Signal');
  await expectCode(page, 'ns2_studio-signal.gray-slate.tint-high');
});

test('corners, density, shadows, borders and lines change the parts of the app', async ({ page }) => {
  await openBuilder(page, '?preset=ns2_studio-cloud');
  const main = 'main .ns-btn[data-variant=primary]';
  await pick(page, 'corners', 'sharp');
  await expect.poll(() => styleOf(page, main, 'border-top-left-radius')).toBe('0px');
  await expect(valueOf(page, 'button-corners')).toHaveText('Sharp');
  await pick(page, 'button-corners', 'round');
  await expect.poll(() => styleOf(page, main, 'border-top-left-radius')).not.toBe('0px');
  const height = await styleOf(page, main, 'block-size');
  await pick(page, 'density', 'dense');
  await expect(root(page)).toHaveAttribute('data-density', 'dense');
  await expect.poll(() => styleOf(page, main, 'block-size')).not.toBe(height);
  await pick(page, 'shadows', 'none');
  const card = 'main .ns-card:not(.ns-stats-grid__card)';
  await expect.poll(() => styleOf(page, card, 'box-shadow')).toMatch(/none|rgba\(0, 0, 0, 0\)/);
  await pick(page, 'lines', 'ink');
  await expect.poll(() => styleOf(page, card, 'border-top-width')).toBe('1px');
  await pick(page, 'borders', 'thick');
  await expect.poll(() => styleOf(page, card, 'border-top-width')).not.toBe('1px');
  const code = 'ns2_studio-cloud.corners-sharp.button-corners-round.density-dense.' +
    'shadows-none.borders-thick.lines-ink';
  await expectCode(page, code);
  await page.reload();
  await expectCode(page, code);
  await expect(root(page)).toHaveAttribute('data-density', 'dense');
  // A theme whose cards have no line gets one around numbers and panels alike.
  for (const theme of ['bloom', 'liquid']) {
    await openCode(page, `ns2_${theme}.lines-clear`);
    await expect(root(page)).toHaveAttribute('data-preset', theme);
    for (const part of ['.ns-stats-grid__card', card]) {
      await expect.poll(() => styleOf(page, part, 'border-top-width'), theme).toBe('1px');
      expect(await styleOf(page, part, 'border-top-color')).not.toBe('rgba(0, 0, 0, 0)');
    }
  }
});

test('locked corners of cards stay when all others get round', async ({ page }) => {
  await openBuilder(page);
  await lock(page, 'card-corners');
  await pick(page, 'corners', 'round');
  await expectCode(page, 'ns2_studio-utility.corners-round.card-corners-sharp');
  await expect(valueOf(page, 'card-corners')).toHaveText('Sharp');
  await openBuilder(page, '?preset=ns2_studio-cloud');
  await lock(page, 'shadows');
  await lock(page, 'density');
  await chooseTheme(page, 'Utility');
  await expectCode(page, 'ns2_studio-utility.density-comfortable.shadows-float');
});

test('the names of rows and values have room on a small phone', async ({ page }) => {
  test.skip(!isPhone(page), 'A wide screen has room.');
  await page.setViewportSize({ width: 320, height: 800 });
  await openBuilder(page, '?preset=ns2_studio-cloud.heading-playfair-display.body-hanken-grotesk');
  for (const { id } of GROUPS) {
    await openGroup(page, id);
    const cut = await page.locator('.row__head').evaluateAll((all) =>
      all.flatMap((head) =>
        [...head.querySelectorAll('span, b')].filter((node) =>
          node.scrollWidth > (node as HTMLElement).clientWidth + 1
        ).map((node) => node.textContent)
      )
    );
    expect(cut, id).toEqual([]);
  }
  // The arrow keys keep the chosen font in sight.
  await openRow(page, 'body');
  await row(page, 'body').locator('input:checked').focus();
  for (let step = 0; step < 16; step++) {
    await page.keyboard.press(step < 12 ? 'ArrowDown' : 'ArrowUp');
    const [label, rows] = await Promise.all([
      page.locator(':focus').locator('xpath=..').boundingBox(),
      page.locator('.list__rows').boundingBox(),
    ]);
    expect(label!.y).toBeGreaterThanOrEqual(rows!.y - 1);
    expect(label!.y + label!.height).toBeLessThanOrEqual(rows!.y + rows!.height + 1);
  }
});

test('a choice keeps the screen and the place of the app', async ({ page }) => {
  test.skip(
    isPhone(page),
    'The list of a phone moves the app, so that its main button is in sight.',
  );
  await openBuilder(page);
  await openScreen(page, 'Orders');
  await expect(root(page)).toHaveAttribute('data-preview-ready', 'orders');
  await expect.poll(() => root(page).evaluate((html) => html.scrollTop)).toBe(0);
  await root(page).evaluate(() => scrollTo({ top: 240, behavior: 'instant' }));
  const top = await root(page).evaluate((html) => html.scrollTop);
  expect(top).toBeGreaterThan(100);
  await pick(page, 'primary', '#7c3aed');
  await expectCode(page, 'ns2_studio-utility.primary-7c3aed');
  await expect(root(page)).toHaveAttribute('data-preview-ready', 'orders');
  expect(await root(page).evaluate((html) => html.scrollTop)).toBe(top);
});
