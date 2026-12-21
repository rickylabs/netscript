import { assert, assertEquals, assertThrows } from '@std/assert';
import { generateBrandTheme } from '../../../packages/fresh-ui/src/tokens/theme/brand-theme.ts';
import { TOKEN_PRESETS } from '../../../packages/fresh-ui/src/tokens/domain/token-presets.ts';
import type { ThemeSettings } from '../../../packages/fresh-ui/src/tokens/theme/theme-code.ts';
import { applyBrand, colorPairs, pairName, pairTokens, ratioText, readColor } from './brand.ts';

const source = (id: string): Promise<string> =>
  Deno.readTextFile(
    new URL(`../../../packages/fresh-ui/registry/theme/presets/${id}.css`, import.meta.url),
  );

const colors = (primary: string, primaryDark = ''): ThemeSettings => ({
  primary,
  'primary-dark': primaryDark,
});

Deno.test('chart choices leave brand CSS and font settings alone', async () => {
  const id = 'studio-utility';
  const css = await source(id);
  const chart = { 'chart-time': 'bars' };
  assertEquals(applyBrand(css, id, chart), applyBrand(css, id, {}));
  const primary = '#2563eb';
  assertEquals(applyBrand(css, id, { ...chart, primary }), applyBrand(css, id, { primary }));
});

Deno.test('the colors give the override block that ui:theme writes, on every theme', async () => {
  for (const { id } of TOKEN_PRESETS) {
    const existingCss = await source(id);
    const [primary, primaryDark] = ['#ffd400', '#7c3aed'];
    const outcome = applyBrand(existingCss, id, colors(primary, primaryDark));
    const cli = generateBrandTheme({ existingCss, preset: id, primary, primaryDark });
    assertEquals(`${existingCss.trimEnd()}\n\n${outcome.css}`, cli.css, id);
    assertEquals([outcome.message, outcome.pairs], ['', cli.contrast.results]);
    assertEquals(outcome.settings, { primary: '#ffd400', 'primary-dark': '#7c3aed' });
    const adjusted = [...outcome.parts.light, ...outcome.parts.dark].filter((part) =>
      part.adjusted
    );
    assertEquals(
      adjusted.map(({ color }) => color).sort(),
      cli.adjustments.map((row) => row.applied).sort(),
    );
  }
});

Deno.test('gray, tint and page give the block that ui:theme writes, also without a color', async () => {
  for (const { id } of TOKEN_PRESETS) {
    const existingCss = await source(id);
    const surfaces = { gray: 'hue-145', tint: 'high', ground: 'deep' } as const;
    for (const primary of ['', '#0f7a5a']) {
      const outcome = applyBrand(existingCss, id, { primary, ...surfaces });
      const cli = generateBrandTheme({
        existingCss,
        preset: id,
        ...surfaces,
        ...(primary ? { primary } : {}),
      });
      assertEquals(`${existingCss.trimEnd()}\n\n${outcome.css}`, cli.css, id);
      assertEquals(outcome.settings, { ...(primary ? { primary } : {}), ...surfaces });
      // The list of parts belongs to the brand color.
      assertEquals(outcome.parts.light.length > 0, primary !== '');
      assertEquals(outcome.pairs.filter((pair) => !pair.passed), [], id);
    }
  }
});

Deno.test('own fonts give the block that ui:theme writes', async () => {
  const existingCss = await source('studio-cloud');
  const outcome = applyBrand(existingCss, 'studio-cloud', {
    body: 'geist',
    'label-font': 'space-mono',
    'number-font': 'geist-mono',
    icons: 'sharp',
  });
  const cli = generateBrandTheme({
    existingCss,
    preset: 'studio-cloud',
    body: 'geist',
    labelFont: 'space-mono',
    numberFont: 'geist-mono',
  });
  assertEquals(`${existingCss.trimEnd()}\n\n${outcome.css}`, cli.css);
  assertEquals(outcome.settings, {
    body: 'geist',
    'label-font': 'space-mono',
    'number-font': 'geist-mono',
  });
});

Deno.test('every shape setting gives the block that ui:theme writes', async () => {
  const existingCss = await source('studio-cloud');
  const shared = {
    corners: 'small',
    density: 'dense',
    shadows: 'block',
    borders: 'thick',
  } as const;
  const shape: ThemeSettings = {
    ...shared,
    lines: 'ink',
    'card-corners': 'sharp',
    'button-corners': 'round',
    'field-corners': 'medium',
  };
  const outcome = applyBrand(existingCss, 'studio-cloud', shape);
  const cli = generateBrandTheme({
    existingCss,
    preset: 'studio-cloud',
    ...shared,
    lines: 'ink',
    cardCorners: 'sharp',
    buttonCorners: 'round',
    fieldCorners: 'medium',
  });
  assertEquals(`${existingCss.trimEnd()}\n\n${outcome.css}`, cli.css);
  assertEquals(outcome.settings, shape);
});

Deno.test('the preview loads inherited font families when a heading changes', async () => {
  const css = await source('studio-cloud');
  const outcome = applyBrand(css, 'studio-cloud', { heading: 'instrument-serif' });
  assertEquals(outcome.fontIds, ['figtree', 'geist-mono', 'instrument-serif']);
  assertEquals(applyBrand(css, 'studio-cloud', { primary: '#0f7a5a' }).fontIds, undefined);
});

Deno.test('every theme passes the check that the page shows for every pair of colors', async () => {
  for (const { id } of TOKEN_PRESETS) {
    const { pairs, css, parts } = applyBrand(await source(id), id, colors(''));
    assert(pairs.length >= 90, id);
    assertEquals(pairs.filter((pair) => !pair.passed), [], id);
    assertEquals([css, parts], ['', { light: [], dark: [] }]);
  }
});

Deno.test('the list of pairs has each combination of colors once, the weakest first', async () => {
  const { pairs } = applyBrand(await source('studio-cloud'), 'studio-cloud', colors('#0f7a5a'));
  for (const scheme of ['light', 'dark'] as const) {
    const listed = colorPairs(pairs, scheme);
    assertEquals(
      listed.flatMap((row) => [row, ...row.others]).map(({ pair }) => pair).sort(),
      pairs.filter((pair) => pair.scheme === scheme).map(({ pair }) => pair).sort(),
    );
    const colorsOf = listed.map((row) => `${row.foreground} ${row.background} ${row.minimum}`);
    assertEquals(new Set(colorsOf).size, listed.length);
    const room = listed.map(({ ratio, minimum }) => ratio / minimum);
    assertEquals(room, room.toSorted((a, b) => a - b));
  }
});

Deno.test('the names of two roles read as words', () => {
  assertEquals(
    ['fg/bg', 'ring/bg', 'muted-fg/card', 'studio-badge-solid-info-fg/studio-badge-solid-info-bg']
      .map((pair) => pairName({ pair })),
    [
      'text on page',
      'focus ring on page',
      'muted text on card',
      'text on badge solid info',
    ],
  );
  // The same roles have other colors in the sidebar and in the top bar.
  assertEquals(
    [
      pairName({ pair: 'fg/bg', area: 'sidebar' }),
      pairName({ pair: 'muted-fg/topbar-bg', area: 'topbar' }),
      pairName({ pair: 'fg/card', area: 'topbar' }),
      pairName({ pair: 'primary-fg/primary', area: 'sidebar' }),
      pairTokens({ pair: 'fg/card', area: 'topbar' }),
    ],
    [
      'text on sidebar',
      'muted text on top bar',
      'text on card in the top bar',
      'text on primary in the sidebar',
      'fg on card in the top bar',
    ],
  );
});

Deno.test('the sidebar, the top bar and the errors give the block that ui:theme writes', async () => {
  const areas = { sidebar: 'dark', topbar: 'brand', errors: 'crimson' } as const;
  for (const id of ['studio-utility', 'studio-cloud', 'cupertino']) {
    const existingCss = await source(id);
    const primary = '#0f7a5a';
    const outcome = applyBrand(existingCss, id, { primary, ...areas, scheme: 'dark' });
    const cli = generateBrandTheme({ existingCss, preset: id, primary, ...areas });
    assertEquals(`${existingCss.trimEnd()}\n\n${outcome.css}`, cli.css, id);
    assertEquals(outcome.settings, { primary, ...areas });
    assertEquals(outcome.pairs.filter((pair) => !pair.passed), [], id);
    // The list of parts shows the colors of the page, also when an area has others.
    const plain = applyBrand(existingCss, id, { primary });
    assertEquals(
      outcome.parts.light.map(({ label }) => label),
      plain.parts.light.map(({ label }) => label),
    );
    assert(outcome.lightError && outcome.lightError !== plain.lightError, id);
  }
});

Deno.test('a brand color close to the color of errors gets another error color as a proposal', async () => {
  const css = await source('studio-cloud');
  const red = applyBrand(css, 'studio-cloud', colors('#dc2626'));
  assert(red.suggestedErrors);
  const changed = applyBrand(css, 'studio-cloud', {
    ...colors('#dc2626'),
    errors: red.suggestedErrors as 'crimson',
  });
  assertEquals([changed.message, changed.suggestedErrors], ['', undefined]);
  const close = applyBrand(css, 'studio-cloud', { ...colors('#be123c'), errors: 'magenta' });
  assert(close.errorWarning?.includes('None of the other error colors'));
  assertEquals(close.suggestedErrors, undefined);
  assertEquals(applyBrand(css, 'studio-cloud', colors('#2563eb')).suggestedErrors, undefined);
});

Deno.test('a contrast below the minimum never reads as the minimum', () => {
  assertEquals([4.49, 4.5, 2.999, 3, 21].map(ratioText), [
    '4.4:1',
    '4.5:1',
    '2.9:1',
    '3.0:1',
    '21.0:1',
  ]);
});

Deno.test('the result names the color of every part and marks an adjusted shade', async () => {
  const css = await source('cupertino');
  const yellow = applyBrand(css, 'cupertino', colors('#ffff00'));
  assertEquals(
    yellow.parts.light.map(({ label, adjusted }) => [label, adjusted]),
    [['Buttons', false], ['Text on buttons', false], ['Links', true], ['Focus ring', true]],
  );
  for (const { label, ratio } of [...yellow.parts.light, ...yellow.parts.dark]) {
    if (label !== 'Buttons') assert(ratio! >= (label === 'Focus ring' ? 3 : 4.5), label);
  }
  const own = applyBrand(css, 'cupertino', colors('#0848c4', '#5aa9ff'));
  assertEquals([own.light, own.dark], ['#0848c4', '#5aa9ff']);
  assert([...own.parts.light, ...own.parts.dark].every((part) => !part.adjusted));
  // The swatches and the theme code take hex, also for a color that is written in another way.
  const named = applyBrand(css, 'cupertino', colors('rebeccapurple'));
  assertEquals([named.light, named.settings], ['#663399', { primary: '#663399' }]);
  // Black would not show on a dark page, so the swatch for dark mode gets the light color. The
  // theme code holds only the chosen color.
  const black = applyBrand(css, 'cupertino', colors('#000000'));
  assertEquals([black.dark, black.settings], ['#eeeeee', { primary: '#000000' }]);
  // The dark color works without a primary color.
  const dark = applyBrand(css, 'cupertino', colors('', '#5aa9ff'));
  assert(dark.css.includes('--ns-primary: #5aa9ff;'));
  assertEquals(dark.settings, { 'primary-dark': '#5aa9ff' });
  assertEquals([dark.parts.light, dark.parts.dark[0].color], [[], '#5aa9ff']);
});

Deno.test('a color is read in hex, and other text gives the reason', () => {
  assertEquals(
    ['#0B5FFF', '#abc', 'rebeccapurple', 'oklch(1 0 0)'].map(readColor),
    ['#0b5fff', '#aabbcc', '#663399', '#ffffff'],
  );
  for (
    const input of [
      '"; echo injected #',
      '$(echo injected)',
      '`echo`',
      "#0b5fff' ",
      '#0b5fff\necho',
      'a'.repeat(129),
      'not-a-color',
      '#0b5fff80',
    ]
  ) {
    const { message } = assertThrows(() => readColor(input), Error);
    assert(message.startsWith(`Invalid color "${input}": `), message);
  }
});

Deno.test('colors that cannot be used leave the theme as it is', async () => {
  const css = await source('studio-utility');
  const { message, ...outcome } = applyBrand(css, 'studio-utility', colors('not-a-color'));
  const { message: _none, ...rest } = applyBrand(css, 'studio-utility', colors(''));
  assertEquals(outcome, rest);
  assert(message.includes('not-a-color'));
});
