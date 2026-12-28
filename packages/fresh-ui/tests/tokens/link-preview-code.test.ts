import type Color from 'npm:colorjs.io@0.5.2';
import { assert, assertEquals } from '@std/assert';
import { TOKEN_PRESETS } from '../../token-config.ts';
import { selectCss } from '../../src/registry/select-css.ts';
import { resolveCssColorExpression, sourceOver } from '../../src/tokens/theme/color-math.ts';
import { leastContrast } from '../../src/tokens/theme/contrast-shades.ts';
import { resolveCssSchemeTokens } from '../../src/tokens/theme/css-cascade.ts';

const read = (path: string) =>
  Deno.readTextFile(new URL(`../../registry/${path}`, import.meta.url));

/** The card of these themes has the ground of the page. */
const ON_PAGE = ['studio-atelier', 'filigrane', 'terminal'];
const KINDS = ['comment', 'function', 'keyword', 'number', 'punctuation', 'string', 'type'];

/** The last value counts, because a theme changes it after the usual one. */
function lastValue(css: string, property: string): string {
  const value = [...css.matchAll(new RegExp(`${property}\\s*:\\s*([^;}]+)`, 'g'))].at(-1)?.[1];
  assert(value, property);
  return value.trim();
}

Deno.test('code in the preview of a link has enough contrast in every theme', async () => {
  const low: string[] = [];
  for (const preset of TOKEN_PRESETS) {
    const { id, style } = preset;
    const options = { theme: id, components: ['link-preview'] };
    const shared = selectCss(preset, options as never, new Set(['link-preview']), [
      { name: 'link-preview', css: await read('islands/link-preview.css') },
    ]);
    const own = style ? await read(`styles/${style.replace('style-', '')}/link-preview.css`) : '';
    const css = shared + own;
    const hue = lastValue(css, '--ns-link-preview-hue');
    const tokens = resolveCssSchemeTokens(await read(`theme/presets/${id}.css`), id);
    for (const scheme of ['light', 'dark'] as const) {
      const { customProps } = tokens[scheme];
      const color = (value: string): Color => {
        const found = resolveCssColorExpression(value, customProps, scheme);
        assert(found, `${id} ${scheme} ${value}`);
        return found;
      };
      const page = color('var(--ns-bg)');
      const ground = ON_PAGE.includes(id)
        ? page
        : sourceOver(color('var(--ns-surface-raised)'), page);
      for (const kind of KINDS) {
        const rule = css.slice(css.lastIndexOf(`.ns-link-preview__${kind}`));
        const ink = /--ns-link-preview-ink\s*:\s*([^;}]+)/.exec(rule)![1];
        const shown = color(`color-mix(in oklab, ${ink} ${hue}, var(--ns-fg))`);
        const contrast = leastContrast(shown, [ground]);
        if (contrast < 4.5) low.push(`${id} ${scheme} ${kind} ${contrast.toFixed(2)}`);
      }
    }
  }
  assertEquals(low, []);
});
