/** The app in the theme builder: a press on a part opens the choices that change it. */
import { expect, type Locator, type Page } from '@playwright/test';
import { PRESET_CHARTS } from '../../../packages/fresh-ui/src/tokens/domain/preset-charts.ts';
import { GROUPS } from '../../docs-site/fresh-ui/create/groups.ts';
import { ROWS } from '../../docs-site/fresh-ui/create/list/rows.ts';
import {
  app,
  button,
  choices,
  chooseTheme,
  codeOf,
  expectCode,
  expectInSight,
  isPhone,
  lock,
  openBuilder,
  openCode,
  openGroup,
  openRow,
  openScreen,
  pick,
  root,
  row,
  savesData,
  test,
  valueOf,
} from './builder-controls.ts';

const EDGE = '.tb-edge';
const SPOT = '.tb-spot';
const main = (page: Page) => app(page).locator('main .ns-btn[data-variant=primary]').first();
const grid = (page: Page) => choices(page).locator('.tb-grid');
/** The radio of a choice. A sample can have some of its own. */
const radio = (page: Page, value: string) =>
  grid(page).locator(`input[name^="tb-"][value="${value}"]`);
const choice = (page: Page, value: string) => radio(page, value).locator('xpath=..');
const radios = (page: Page) => grid(page).locator('input[name^="tb-"]');
/** The box of an element, once it stands still. */
async function restingBox(part: Locator) {
  await expect(part).toBeVisible();
  let last = '';
  await expect.poll(async () => {
    const before = last;
    last = JSON.stringify(await part.boundingBox());
    return last === before;
  }, { intervals: [80] }).toBe(true);
  return (await part.boundingBox())!;
}

test('a press on a part opens its choices beside it, and a choice changes all of its kind', async ({ page }) => {
  await openBuilder(page);
  await main(page).click();
  await expect(choices(page)).toHaveAttribute('data-setting', 'buttons');
  await expect(choices(page)).toHaveAccessibleName(/^Buttons: /);
  await expectInSight(page);
  // The first choice is the one of the theme, and it is in use.
  await expect(radio(page, '')).toBeChecked();
  await choice(page, 'lip').click();
  await expectCode(page, 'ns2_studio-utility.buttons-lip');
  await expect(app(page).locator('#preview')).toHaveAttribute('data-form-buttons', 'lip');
  await expect(radio(page, 'lip')).toBeChecked();
  // The mark goes with its part.
  const [edge, part] = [
    await restingBox(app(page).locator(EDGE)),
    await restingBox(main(page)),
  ];
  expect(edge.x).toBeLessThanOrEqual(part.x);
  expect(edge.x + edge.width).toBeGreaterThanOrEqual(part.x + part.width - 1);
  // A press beside every part, or on the same one again, closes it.
  await main(page).click();
  await expect(choices(page)).toHaveCount(0);
  // The list and the command keep the choice.
  await openRow(page, 'buttons');
  await expect(valueOf(page, 'buttons')).toHaveText('Lip');
  await expectCode(page, 'ns2_studio-utility.buttons-lip');
});

test('the window has a tab for each setting of a part, a lock and the way to all fonts', async ({ page }) => {
  await openBuilder(page);
  await main(page).click();
  const tabs = choices(page).locator('.tb-tabs').getByRole('button');
  await expect(tabs).toHaveText(['Form', 'Corners', 'Focus', 'Font']);
  await tabs.filter({ hasText: 'Corners' }).click();
  await expect(choices(page)).toHaveAttribute('data-setting', 'button-corners');
  await choice(page, 'round').click();
  await expectCode(page, 'ns2_studio-utility.button-corners-round');
  // A lock keeps this setting in a shuffle, and its name says which one that is.
  const key = choices(page).getByRole('button', { name: /^Lock / });
  await expect(key).toHaveAccessibleName('Lock Buttons: Corners');
  await key.click();
  await expect(key).toHaveAttribute('aria-pressed', 'true');
  await tabs.filter({ hasText: 'Font' }).click();
  await expect(key).toHaveAttribute('aria-pressed', 'false');
  await choice(page, 'geist-mono').click();
  await expectCode(page, 'ns2_studio-utility.label-font-geist-mono.button-corners-round');
  // The list has the fonts that the window has no room for.
  await choices(page).getByRole('button', { name: 'All fonts' }).click();
  await expect(page.locator('[data-row=label-font]')).toHaveAttribute('aria-expanded', 'true');
  await expect(row(page, 'label-font').locator('input[value=geist-mono]')).toBeChecked();
  for (let round = 0; round < 3; round++) {
    const before = await codeOf(page);
    await button(page, 'Shuffle').click();
    await expect.poll(() => codeOf(page)).not.toBe(before);
    expect(await codeOf(page)).toContain('.button-corners-round');
  }
});

test('every part answers to the pointer, the finger and the keyboard', async ({ page }) => {
  await openBuilder(page);
  if (!isPhone(page)) {
    // The pointer marks a part before the press.
    await main(page).hover();
    const mark = app(page).locator('.tb-mark');
    await expect(mark).toBeVisible();
    const [around, part] = [await restingBox(mark), await restingBox(main(page))];
    expect(around.x).toBeLessThanOrEqual(part.x);
    expect(around.y).toBeLessThanOrEqual(part.y);
  }
  // With the keyboard, Enter on a button opens its choices, and Escape goes back to the button.
  await main(page).focus();
  await page.keyboard.press('Enter');
  await expect(radio(page, '')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(radios(page).nth(1)).toBeChecked();
  await expectCode(page, /^ns2_studio-utility\.buttons-/);
  // Tab stays in the window.
  for (let step = 0; step < 12; step++) {
    await page.keyboard.press(step < 8 ? 'Tab' : 'Shift+Tab');
    expect(await choices(page).evaluate((win) => win.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(choices(page)).toHaveCount(0);
  await expect(main(page)).toBeFocused();
});

test('each part of the first screen opens its own choices', async ({ page }) => {
  test.skip(isPhone(page), 'The sidebar of a phone is closed.');
  await openBuilder(page);
  for (
    const [at, setting] of [
      ['main h1', 'heading'],
      ['.ns-dashboard__sidebar .ns-dashboard__brand, .ns-dashboard__sidebar', 'sidebar'],
      ['.ns-search', 'fields'],
      ['main .ns-badge', 'badges'],
      ['.ns-stats-grid__value', 'number-font'],
      [".ns-plot[data-chart='axes']", 'chart-time'],
    ]
  ) {
    const part = app(page).locator(at).filter({ visible: true }).first();
    await part.scrollIntoViewIfNeeded();
    await part.click({ position: { x: 3, y: 3 } });
    await expect(choices(page), at).toHaveAttribute('data-setting', setting);
    await expectInSight(page);
    await page.keyboard.press('Escape');
    await expect(choices(page)).toHaveCount(0);
  }
});

test('a setting of another screen opens there, and the links of the app keep working', async ({ page }) => {
  await openBuilder(page);
  await expect(root(page)).toHaveAttribute('data-preview-ready', 'overview');
  await openRow(page, 'chart-share');
  await expect(root(page)).toHaveAttribute('data-preview-ready', 'analytics');
  await expectInSight(page);
  await expect(row(page, 'chart-share')).toHaveAttribute('data-here');
  await pick(page, 'dates', 'rounds');
  await expect(root(page)).toHaveAttribute('data-preview-ready', 'components');
  await expect(app(page).locator('#preview')).toHaveAttribute('data-form-dates', 'rounds');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await openScreen(page, 'Orders');
  await expect(root(page)).toHaveAttribute('data-preview-ready', 'orders');
  await expect(app(page).locator('#preview')).toHaveAttribute('data-form-dates', 'rounds');
  await expect.poll(() => root(page).evaluate((html) => html.scrollTop)).toBe(0);
});

test('forms and charts load with their first choice, and reach the app and the address', async ({ page }) => {
  await openBuilder(page);
  const sheet = app(page).locator('link[href$="forms.css"]');
  await expect(root(page)).toHaveAttribute('data-preview-ready', 'overview');
  await expect(sheet).toHaveCount(0);
  await pick(page, 'meters', 'fat');
  await expect(app(page).locator('#preview')).toHaveAttribute('data-form-meters', 'fat');
  const track = app(page).locator('main .ns-progress__track').first();
  await expect(track).toHaveCSS('height', '18px');
  await pick(page, 'chart-time', 'bars');
  await pick(page, 'chart-grid', 'dots');
  await pick(page, 'chart-ranking', 'numbers');
  const code =
    'ns2_studio-utility.chart-grid-dots.chart-time-bars.chart-ranking-numbers.meters-fat';
  await expectCode(page, code);
  const plot = (kind: string) => app(page).locator(`main [data-chart=${kind}]`).first();
  await expect(plot('axes')).toHaveAttribute('data-form', 'bars');
  await expect(plot('ranking')).toHaveAttribute('data-form', 'numbers');
  await page.reload();
  await expectCode(page, code);
  await expect(app(page).locator('#preview')).toHaveAttribute('data-form-meters', 'fat');
  await expect(plot('axes')).toHaveAttribute('data-form', 'bars');
  // The empty value is the one of the theme.
  await pick(page, 'chart-time', '');
  await expect(plot('axes')).toHaveAttribute('data-form', 'area');
  await expectCode(page, 'ns2_studio-utility.chart-grid-dots.chart-ranking-numbers.meters-fat');
});

test('the samples of the window are real components in the look of the app', async ({ page }) => {
  await openBuilder(page);
  for (const name of ['chart-share', 'chart-time', 'badges', 'shadows', 'topbar']) {
    await openRow(page, name);
    const cells = grid(page).locator('.tb-cell');
    expect(await cells.count(), name).toBeGreaterThan(2);
    for (const cell of await cells.all()) {
      const fits = () =>
        cell.evaluate((node) => {
          const [box, sample] = [node, node.firstElementChild!].map((part) =>
            part.getBoundingClientRect()
          );
          return sample.width > 8 && sample.height > 4 && sample.width <= box.width + 1 &&
            sample.height <= box.height + 1;
        });
      await expect.poll(fits, name).toBe(true);
    }
    // A sample is a picture for the eye. Its choice has a name.
    await expect(cells.first()).toHaveAttribute('inert');
    await expect(cells.first()).toHaveAttribute('aria-hidden', 'true');
  }
  // Another main color reaches the samples too.
  await openRow(page, 'buttons');
  const sample = grid(page).locator('.tb-cell .ns-btn').first();
  const paint = () => sample.evaluate((node) => getComputedStyle(node).backgroundColor);
  const before = await paint();
  await openCode(page, 'ns2_studio-utility.primary-0b5fff');
  await openRow(page, 'buttons');
  await expect.poll(paint).not.toBe(before);
});

test('the window stays in sight when another theme moves its part', async ({ page }) => {
  test.skip(isPhone(page), 'The list of a phone closes with the wall.');
  await openBuilder(page);
  await main(page).click();
  await choices(page).getByRole('button', { name: 'Corners' }).click();
  await expect(choices(page)).toHaveAttribute('data-setting', 'button-corners');
  await expectInSight(page);
  for (const theme of ['Playful', 'Terminal', 'Pixel', 'macOS 27']) {
    await chooseTheme(page, theme);
    await expect(choices(page)).toBeVisible();
    await expectInSight(page);
  }
});

test('an open window goes along when the app gets narrow, wide or low', async ({ page }) => {
  test.skip(isPhone(page), 'A phone keeps its width.');
  await page.setViewportSize({ width: 1440, height: 700 });
  await openBuilder(page);
  await main(page).click();
  await expectInSight(page, 'beside its part');
  const frame = page.locator('iframe[data-editor]');
  /** How much of the width of the app the window takes. */
  const share = async () =>
    (await choices(page).boundingBox())!.width / (await frame.boundingBox())!.width;
  await button(page, 'App on a phone').click();
  await expect.poll(share, 'a sheet on a phone').toBe(1);
  await expectInSight(page, 'on a phone');
  await button(page, 'App on a phone').click();
  await expect.poll(share, 'wide again').toBeLessThan(.6);
  await expectInSight(page, 'wide again');
  for (const [width, height] of [[500, 900], [844, 390], [1440, 500], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    // On its side a phone has less height than the app and the header.
    await frame.scrollIntoViewIfNeeded();
    await expectInSight(page, `${width}x${height}`);
  }
  // The bar at the top does not scroll, so in a low app its window comes closer.
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 844, height: 320 });
  await frame.scrollIntoViewIfNeeded();
  await app(page).locator('.ns-dashboard__topbar').click({ position: { x: 200, y: 20 } });
  await expect(choices(page)).toHaveAttribute('data-setting', 'topbar');
  await expectInSight(page, 'the top bar');
});

test('a tab with more choices, and an app that gets higher later, leave the window whole', async ({ page }) => {
  test.skip(isPhone(page), 'A sheet stands at the lower edge.');
  await page.setViewportSize({ width: 1440, height: 700 });
  await openBuilder(page);
  const show = async (tab: string, setting: string) => {
    await choices(page).getByRole('button', { name: tab, exact: true }).click();
    await expect(choices(page)).toHaveAttribute('data-setting', setting);
    await expectInSight(page, tab);
  };
  await app(page).locator('.ns-stats-grid .ns-card, .ns-card').first().click({
    position: { x: 8, y: 8 },
  });
  await expect(choices(page)).toHaveAttribute('data-setting', 'card-corners');
  await expectInSight(page, 'the cards');
  await show('Shadow', 'shadows');
  await show('Corners', 'card-corners');
  // On its side a phone has less room beside the button than the widest tab needs.
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 844, height: 390 });
  await page.locator('iframe[data-editor]').scrollIntoViewIfNeeded();
  await main(page).click();
  await expectInSight(page, 'the buttons');
  await show('Corners', 'button-corners');
  await show('Form', 'buttons');
  await page.setViewportSize({ width: 1440, height: 700 });
  await expectInSight(page, 'wide again');
  await app(page).locator('.ns-page-header').evaluate((header) =>
    header.style.setProperty('padding-top', '320px')
  );
  await expectInSight(page, 'with a higher app');
});

test.describe('with a finger', () => {
  test.use({ hasTouch: true });

  test('on a phone the choices stand in a sheet, and the part above it', async ({ page }) => {
    test.skip(!isPhone(page), 'A wide screen has room beside the part.');
    await openBuilder(page);
    await main(page).tap();
    await expect(choices(page)).toBeVisible();
    const [sheet, edge, frame] = [
      await restingBox(choices(page)),
      await restingBox(app(page).locator(EDGE)),
      (await page.locator('iframe[data-editor]').boundingBox())!,
    ];
    expect(sheet.width).toBeGreaterThan(frame.width * 0.9);
    expect(edge.y + edge.height).toBeLessThanOrEqual(sheet.y + 1);
    await expectInSight(page);
    await choice(page, 'lip').tap();
    await expectCode(page, 'ns2_studio-utility.buttons-lip');
    await choices(page).getByRole('button', { name: 'Close' }).tap();
    await expect(choices(page)).toHaveCount(0);
  });
});

test('a row marks its parts in the app, and the app marks the row', async ({ page }) => {
  test.skip(isPhone(page), 'A finger does not hover.');
  await openBuilder(page);
  await openRow(page, 'corners');
  await page.locator('[data-row=button-corners]').hover();
  await expect(app(page).locator(SPOT).first()).toBeVisible();
  await page.locator('.name').hover();
  await expect(app(page).locator(SPOT)).toHaveCount(0);
  await main(page).click();
  await openGroup(page, 'components');
  await expect(row(page, 'buttons')).toHaveAttribute('data-here');
});

test('the focus of a form stays visible in forced colors', async ({ page }) => {
  await openBuilder(page);
  await openRow(page, 'focus');
  await page.keyboard.press('ArrowRight');
  await expectCode(page, /\.focus-/);
  await page.emulateMedia({ forcedColors: 'active' });
  const input = grid(page).locator('input[name^="tb-"]:checked');
  await expect(input).toBeFocused();
  const label = input.locator('xpath=..');
  expect(
    await label.evaluate((node) => {
      const { outlineStyle, outlineWidth } = getComputedStyle(node);
      return outlineStyle !== 'none' && parseFloat(outlineWidth) >= 2;
    }),
  ).toBe(true);
});

test('a refused part of the editor loads on the next try', async ({ page }) => {
  let left = 1;
  await page.route(
    /\/js\/window-[^/]+\.js$/,
    (route) => left-- > 0 ? route.fulfill({ status: 503 }) : route.continue(),
  );
  await openBuilder(page);
  await main(page).click();
  await expect(choices(page)).toHaveAttribute('data-setting', 'buttons');
  await lock(page, 'buttons');
  await expect(choices(page).getByRole('button', { name: /^Lock / }))
    .toHaveAttribute('aria-pressed', 'true');
});

test('a press on a part before the editor is there opens its choices', async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => release = resolve);
  await page.route(/\/js\/mode-[^/]+\.js$/, async (route) => {
    await held;
    await route.continue();
  });
  const asked = page.waitForRequest(/\/js\/mode-[^/]+\.js$/);
  await openBuilder(page);
  await asked;
  await main(page).click();
  await expect(choices(page)).toHaveCount(0);
  release();
  await expect(choices(page)).toHaveAttribute('data-setting', 'buttons');
  // The press has not changed to the full app.
  await expect(page.locator('.front')).toBeVisible();
});

for (
  const [part, file] of [
    ['themes', /\/assets\/fresh-ui\/presets\.json$/],
    ['editor', /\/create\/edit\.css$/],
  ] as const
) {
  test(`the ${part} of the app that did not come load again`, async ({ page, errors }) => {
    await page.route(file, (route) => route.fulfill({ status: 503 }));
    await openBuilder(page, '?preset=ns2_bloom.corners-round');
    const notice = page.locator('.notice');
    await expect(notice).toHaveText(/^A part of the app did not load\./, { timeout: 10_000 });
    await page.unrouteAll();
    await notice.getByRole('button', { name: 'Try again' }).click();
    await expect(root(page)).toHaveAttribute('data-preset', 'bloom');
    await expect(root(page)).toHaveAttribute('data-edit');
    await main(page).click();
    await expect(choices(page)).toHaveAttribute('data-setting', 'buttons');
    await expect(notice).toBeEmpty();
    // Each failure is in the console of the browser too.
    expect(
      errors.splice(0).filter((text) => !/did not load|^Cannot load the stylesheet/.test(text)),
    ).toEqual([]);
  });
}

test('charts that did not load are not in the window either', async ({ page, errors }) => {
  await savesData(page);
  await openBuilder(page);
  await page.route(/\/js\/live-[^/]+\.js$/, (route) => route.fulfill({ status: 503 }));
  await chooseTheme(page, 'Cloud');
  const notice = page.locator('.notice');
  await expect(notice).toHaveText(/^A part of the app did not load\./, { timeout: 10_000 });
  await expect(root(page)).toHaveAttribute('data-preset', 'studio-cloud');
  await openRow(page, 'chart-time');
  const inApp = app(page).locator('main [data-chart=axes]').first();
  const ofTheme = choice(page, '').locator('[data-form]').first();
  await expect(inApp).toHaveAttribute('data-form', 'area');
  await expect(ofTheme).toHaveAttribute('data-form', 'area');
  // The next try brings the charts of the theme, in the app and in the open window.
  await page.unrouteAll();
  await notice.getByRole('button', { name: 'Try again' }).click();
  await expect(inApp).toHaveAttribute('data-form', PRESET_CHARTS['studio-cloud'].forms!.time!);
  await expect(ofTheme).toHaveAttribute('data-form', PRESET_CHARTS['studio-cloud'].forms!.time!);
  expect(errors.splice(0).filter((text) => !/did not load|import/.test(text))).toEqual([]);
});

test('a font from the list of settings stands in the window of its part', async ({ page }) => {
  await openBuilder(page, '?preset=ns2_studio-utility.heading-figtree');
  await app(page).locator('main h1').first().click();
  await expect(choices(page)).toHaveAttribute('data-setting', 'heading');
  await expect(radio(page, 'figtree')).toBeChecked();
  await expect(radio(page, 'figtree')).toBeFocused();
  // The name is drawn in its font.
  await expect(root(page).locator('link[href*="names/figtree"]')).toHaveCount(1);
  // It stays there as long as the window is open.
  await choice(page, 'lora').click();
  await expectCode(page, 'ns2_studio-utility.heading-lora');
  await choice(page, 'figtree').click();
  await expectCode(page, 'ns2_studio-utility.heading-figtree');
});

test('the focus goes back to where it was', async ({ page }) => {
  await openBuilder(page);
  const inApp = () =>
    root(page).evaluate(() =>
      document.activeElement!.closest('.ns-card, .ns-btn, body')!.className
    );
  // A card takes no focus by itself.
  const card = app(page).locator('main .ns-card').first();
  for (const close of ['Escape', 'Enter']) {
    await card.click({ position: { x: 3, y: 3 } });
    await expect(choices(page)).toBeVisible();
    if (close === 'Enter') await choices(page).getByRole('button', { name: 'Close' }).focus();
    await page.keyboard.press(close);
    await expect(choices(page)).toHaveCount(0);
    expect(await inApp()).toContain('ns-card');
  }
  // The focus from a list comes back to its row, also from another screen. A phone has no room for
  // the list then, so it comes back to the button that opened it.
  await openGroup(page, 'charts');
  await page.locator('[data-row=chart-share]').focus();
  await page.keyboard.press('Enter');
  await expect(root(page)).toHaveAttribute('data-preview-ready', 'analytics');
  await expect(choices(page).locator(':focus')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(choices(page)).toHaveCount(0);
  await expect(
    isPhone(page) ? button(page, /^Charts(?:, |$)/) : page.locator('[data-row=chart-share]'),
  ).toBeFocused();
});

test('each sample of a chart form shows this form, and the first one the form of the theme', async ({ page }) => {
  await openBuilder(page, '?preset=ns2_brutal');
  const forms: Readonly<Record<string, string | undefined>> = PRESET_CHARTS.brutal.forms!;
  for (const { id } of ROWS.charts) {
    const question = id.slice('chart-'.length);
    await openRow(page, id);
    const samples = await grid(page).locator('label').evaluateAll((labels) =>
      labels.map((label) => ({
        value: label.querySelector('input')!.value,
        form: label.querySelector<HTMLElement>('[data-form]')?.dataset.form,
      }))
    );
    if (forms[question]) expect(samples[0].form, id).toBe(forms[question]);
    // `fit` takes another form for each kind of numbers, and `none` draws nothing.
    if (!samples[1].form || question === 'trend') continue;
    expect(samples.slice(1).map(({ form }) => form), id)
      .toEqual(samples.slice(1).map(({ value }) => value));
  }
  // The numbers of the app have what every form needs.
  const ranking = root(page).locator('[data-chart=ranking]').first();
  await expect(ranking).toHaveAttribute('data-form', forms.ranking!);
  for (const form of ['bump', 'table']) {
    await pick(page, 'chart-ranking', form);
    await expect(ranking).toHaveAttribute('data-form', form);
  }
});

test('each sample has ids of its own, also beside the same chart in the app', async ({ page }) => {
  await openBuilder(page);
  for (
    const setting of ['fields', 'choices', 'focus', 'chart-time', 'chart-share', 'chart-marks']
  ) {
    await openRow(page, setting);
    await expect(grid(page).locator('label').first()).toBeVisible();
    const ids = await root(page).locator('[id]').evaluateAll((all) => all.map(({ id }) => id));
    expect(ids.filter((id, index) => ids.indexOf(id) !== index), setting).toEqual([]);
  }
});

for (const { id: group, title } of GROUPS) {
  const names = ROWS[group].filter(({ inApp }) => inApp).map(({ id }) => id);
  if (!names.length) continue;
  test(
    `${title}: every value can be chosen, and leaves the part there to press`,
    async ({ page }, info) => {
      test.skip(!/^light-(?:1280|1440)$/.test(info.project.name), 'One census of all values.');
      test.setTimeout(240_000);
      await openBuilder(page);
      for (const id of names) {
        await openRow(page, id);
        const own = (value: string) =>
          choices(page).locator(`input[name="tb-${id}"][value="${value}"]`);
        const values = await choices(page).locator(`input[name="tb-${id}"]`).evaluateAll((all) =>
          all.map((node) => (node as HTMLInputElement).value)
        );
        expect(values.length, id).toBeGreaterThan(1);
        // The first value comes again at the end, so the next setting starts from the theme.
        for (const value of [...values, values[0]]) {
          await own(value).locator('xpath=..').click();
          await expect(own(value)).toBeChecked();
          // From the list, the part opens again.
          await openRow(page, id);
        }
      }
    },
  );
}

test('a form that draws nothing keeps its window, so another one can follow', async ({ page }) => {
  await openBuilder(page, '?preset=ns2_studio-cloud');
  const chart = app(page).locator('.ns-stats-grid__sparkline .ns-plot').first();
  await openRow(page, 'chart-trend');
  await choice(page, 'none').click();
  await expectCode(page, 'ns2_studio-cloud.chart-trend-none');
  await expect(chart).toHaveCount(0);
  await expect(choices(page)).toBeInViewport();
  await choice(page, 'bars').click();
  await expect(chart).toHaveAttribute('data-form', 'bars');
  await expect(choices(page)).toBeInViewport();
  await expectCode(page, 'ns2_studio-cloud.chart-trend-bars');
});

test(
  'every setting of the app opens in every theme, and no part changes in the frame',
  async ({ page, context }, info) => {
    test.skip(!/^light-(?:1280|1440)$/.test(info.project.name), 'One census of all themes.');
    test.setTimeout(300_000);
    const settings = Object.values(ROWS).flat().filter(({ inApp }) => inApp).map(({ id }) => id);
    await openBuilder(page);
    const { themes } = JSON.parse((await page.locator('#theme-builder-facts').textContent())!) as {
      themes: { id: string }[];
    };
    const { width, height } = (await page.locator('iframe[data-editor]').boundingBox())!;
    const alone = await context.newPage();
    await alone.setViewportSize({ width: Math.round(width), height: Math.round(height) });
    /** The size and the colors of each element. */
    const looks = (html: Locator) =>
      html.evaluate(async () => {
        await document.fonts.ready;
        return [...document.querySelectorAll('#preview .ns-dashboard *')].map((node) => {
          const { color, backgroundColor, borderRadius } = getComputedStyle(node);
          const { width, height } = node.getBoundingClientRect();
          return [
            node.className,
            width.toFixed(1),
            height.toFixed(1),
            color,
            backgroundColor,
            borderRadius,
          ].join(' ');
        });
      });
    for (const { id } of themes) {
      await openCode(page, id);
      await expect(root(page)).toHaveAttribute('data-preset', id);
      const missing = await page.evaluate(async (settings) => {
        const frame = document.querySelector<HTMLIFrameElement>('iframe[data-editor]')!;
        const missing: string[] = [];
        for (const setting of settings) {
          const isOpen = new Promise<boolean>((resolve) => {
            const hear = ({ data }: MessageEvent) => {
              if (data?.event !== 'opened' || data.setting !== setting) return;
              removeEventListener('message', hear);
              resolve(true);
            };
            addEventListener('message', hear);
            setTimeout(resolve, 5000, false);
          });
          frame.contentWindow!.postMessage(
            { type: 'ns-editor', do: 'edit', setting, keys: false },
            location.origin,
          );
          if (!await isOpen) missing.push(setting);
        }
        return missing;
      }, settings);
      expect(missing, id).toEqual([]);
      await page.keyboard.press('Escape');
      await alone.goto(`assets/fresh-ui/screens/?component=analytics&theme=${id}`);
      await expect(alone.locator('html')).toHaveAttribute('data-preview-ready', 'analytics');
      await expect(root(page)).toHaveAttribute('data-preview-ready', 'analytics');
      expect(await looks(root(page)), id).toEqual(await looks(alone.locator('html')));
    }
  },
);
