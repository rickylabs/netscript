import { assert, assertEquals } from '@std/assert';
import { generateBrandTheme } from '../../../packages/fresh-ui/src/tokens/theme/brand-theme.ts';
import { TOKEN_PRESETS } from '../../../packages/fresh-ui/src/tokens/domain/token-presets.ts';
import { applyBrand } from './brand.ts';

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
    assertEquals(
      outcome.message,
      `All ${cli.contrast.checks} contrast pairs pass in light and dark.`,
    );
    assertEquals(
      outcome.shades.map(({ color }) => color),
      cli.adjustments.map((row) => row.applied),
    );
  }
});

Deno.test('the result names every part that uses a close shade, and stays silent without one', async () => {
  const css = await source('cupertino');
  const yellow = applyBrand(css, 'cupertino', colors('#ffff00'));
  assertEquals(yellow.shades.map(({ label }) => label), [
    'Focus ring, light mode',
    'Links and text, light mode',
  ]);
  const own = applyBrand(css, 'cupertino', colors('#0848c4', '#5aa9ff'));
  assertEquals([own.shades, own.light, own.dark], [[], '#0848c4', '#5aa9ff']);
  // The swatches take hex, also for a color that is written in another way.
  assertEquals(applyBrand(css, 'cupertino', colors('rebeccapurple')).light, '#663399');
  // Black would not show on a dark page, so the swatch for dark mode gets the light color.
  assertEquals(applyBrand(css, 'cupertino', colors('#000000')).dark, '#eeeeee');
  // The dark color works without a primary color.
  assert(
    applyBrand(css, 'cupertino', colors('', '#5aa9ff')).css.includes('--ns-primary: #5aa9ff;'),
  );
});

Deno.test('text that is not an opaque color is refused before it reaches a command', async () => {
  const css = await source('studio-utility');
  for (
    const input of [
      '"; echo injected #',
      '$(echo injected)',
      '`echo`',
      "#0b5fff' ",
      '#0b5fff\necho',
      'a'.repeat(129),
    ]
  ) {
    for (
      const [given, invalid] of [
        [colors(input), 'primary'],
        [colors('#0b5fff', input), 'primaryDark'],
      ] as const
    ) {
      assertEquals(applyBrand(css, 'studio-utility', given), {
        css: '',
        message: 'Enter a CSS color, for example #0b5fff.',
        shades: [],
        invalid,
      }, input);
    }
  }
  for (const input of ['not-a-color', '#0b5fff80']) {
    const outcome = applyBrand(css, 'studio-utility', colors(input));
    assertEquals(outcome.css, '', input);
    assert(outcome.message, input);
  }
});
