import Color from 'npm:colorjs.io@0.5.2';
import { assertEquals } from '@std/assert';
import { TOKEN_PRESETS } from '../../token-config.ts';
import { resolveCssColorExpression, sourceOver } from '../../src/tokens/theme/color-math.ts';
import { resolveCssSchemeTokens } from '../../src/tokens/theme/css-cascade.ts';
import { type BrandThemeInput, generateBrandTheme } from '../../tokens.ts';

const read = (path: string): Promise<string> =>
  Deno.readTextFile(new URL(`../../registry/${path}`, import.meta.url));

/** The role that a chart block paints its bars or columns with. */
function markRole(css: string, selector: string): string {
  const body = css.slice(css.indexOf(`${selector} {`));
  return body.slice(0, body.indexOf('}')).match(/background: var\(--ns-([\w-]+)\);/)![1];
}

/** Settings that move the page, or that bring a color with little contrast to the button. */
const SETTINGS: readonly Omit<BrandThemeInput, 'existingCss'>[] = [
  {},
  { gray: 'mist', ground: 'deep' },
  { primary: '#949494', ground: 'paper' },
  { primary: '#bdee63', primaryDark: '#1d4ed8', gray: 'sand', tint: 'high', ground: 'tinted' },
];

Deno.test('the marks of a chart show on a card in every theme and mode', async () => {
  const component = await read('components/ui/chart-block.css');
  // A chart can also paint its marks with the eight chart colors.
  const marks = ['.ns-chart__bar', '.ns-colchart__bar']
    .map((selector) => markRole(component, selector))
    .concat([1, 2, 3, 4, 5, 6, 7, 8].map((color) => `chart-${color}`));
  const weak: string[] = [];
  for (const { id } of TOKEN_PRESETS) {
    const existingCss = await read(`theme/presets/${id}.css`);
    for (const settings of SETTINGS) {
      const css = Object.keys(settings).length
        ? generateBrandTheme({ existingCss, preset: id, ...settings }).css
        : existingCss;
      const tokens = resolveCssSchemeTokens(css, id);
      for (const scheme of ['light', 'dark'] as const) {
        const { customProps } = tokens[scheme];
        const color = (role: string): Color =>
          resolveCssColorExpression(customProps[`--ns-${role}`], customProps, scheme)!;
        const card = sourceOver(color('card'), color('bg'));
        for (const role of marks) {
          const contrast = Color.contrast(sourceOver(color(role), card), card, 'WCAG21');
          if (contrast < 3) {
            weak.push(`${contrast.toFixed(2)} ${role} ${id} ${scheme} ${JSON.stringify(settings)}`);
          }
        }
      }
    }
  }
  assertEquals(weak, []);
});
