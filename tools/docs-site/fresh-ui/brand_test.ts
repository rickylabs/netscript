import { assert, assertEquals } from '@std/assert';
import { generateBrandTheme } from '../../../packages/fresh-ui/src/tokens/theme/brand-theme.ts';
import { TOKEN_PRESETS } from '../../../packages/fresh-ui/src/tokens/domain/token-presets.ts';
import { applyBrand } from './brand.ts';

const source = (id: string): Promise<string> =>
  Deno.readTextFile(
    new URL(`../../../packages/fresh-ui/registry/theme/presets/${id}.css`, import.meta.url),
  );

Deno.test('a color gives the override block that ui:theme writes, on every theme', async () => {
  for (const { id } of TOKEN_PRESETS) {
    const existingCss = await source(id);
    const primary = '#0b5fff';
    const outcome = applyBrand(existingCss, id, primary);
    const cli = generateBrandTheme({ existingCss, preset: id, primary });
    assertEquals(`${existingCss.trimEnd()}\n\n${outcome.css}`, cli.css, id);
    assertEquals(
      outcome.message,
      `${cli.changedTokens.length} tokens change. ${cli.contrast.passed} of ${cli.contrast.checks} contrast pairs pass in light and dark.`,
    );
    assertEquals(outcome.failures, []);
  }
});

Deno.test('a refused color changes nothing and names the failing pairs', async () => {
  const outcome = applyBrand(await source('cupertino'), 'cupertino', '#ffff00');
  assertEquals(outcome.css, '');
  assertEquals(outcome.message, `Refused. ${outcome.failures.length} contrast pairs fail:`);
  assert(outcome.failures[0].startsWith('[light] --ns-ring (#ffff00) on --ns-bg ('));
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
      'a'.repeat(65),
    ]
  ) {
    const outcome = applyBrand(css, 'studio-utility', input);
    assertEquals(outcome, {
      css: '',
      message: 'Enter a CSS color, for example #0b5fff.',
      failures: [],
    }, input);
  }
  for (const input of ['not-a-color', '#0b5fff80']) {
    const outcome = applyBrand(css, 'studio-utility', input);
    assertEquals(outcome.css, '', input);
    assert(outcome.message, input);
  }
});
