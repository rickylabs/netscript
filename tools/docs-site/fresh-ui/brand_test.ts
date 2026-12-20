import { assert, assertEquals } from '@std/assert';
import { generateBrandTheme } from '../../../packages/fresh-ui/src/tokens/theme/brand-theme.ts';
import { TOKEN_PRESETS } from '../../../packages/fresh-ui/src/tokens/domain/token-presets.ts';
import { applyBrand, colorPairs } from './brand.ts';

const source = (id: string): Promise<string> =>
  Deno.readTextFile(
    new URL(`../../../packages/fresh-ui/registry/theme/presets/${id}.css`, import.meta.url),
  );

const colors = (primary: string, primaryDark = '') => ({ primary, primaryDark });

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

Deno.test('every theme passes the check that the page shows as "All colors readable"', async () => {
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
      listed.flatMap(({ pair, others }) => [pair, ...others]).sort(),
      pairs.filter((pair) => pair.scheme === scheme).map(({ pair }) => pair).sort(),
    );
    const colorsOf = listed.map((row) => `${row.foreground} ${row.background} ${row.minimum}`);
    assertEquals(new Set(colorsOf).size, listed.length);
    const room = listed.map(({ ratio, minimum }) => ratio / minimum);
    assertEquals(room, room.toSorted((a, b) => a - b));
  }
});

Deno.test('the result names the color of every part and marks a close shade', async () => {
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

Deno.test('text that is not an opaque color changes nothing and names its field', async () => {
  const css = await source('studio-utility');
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
    for (
      const [given, invalid, others] of [
        [colors(input), 'primary', colors('')],
        [colors('#0b5fff', input), 'primaryDark', colors('#0b5fff')],
      ] as const
    ) {
      const { message, ...outcome } = applyBrand(css, 'studio-utility', given);
      // The other color still applies.
      const { message: _none, ...rest } = applyBrand(css, 'studio-utility', others);
      assertEquals(outcome, { ...rest, invalid }, input);
      assert(message.includes(`color "${input}"`) && !message.includes('--primary'), message);
    }
  }
});
