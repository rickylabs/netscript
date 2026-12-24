import type Color from 'npm:colorjs.io@0.5.2';
import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { TOKEN_PRESETS } from '../../token-config.ts';
import {
  hexOf,
  oklabDistance,
  resolveCssColorExpression,
} from '../../src/tokens/theme/color-math.ts';
import { oklchOf } from '../../src/tokens/theme/contrast-shades.ts';
import { resolveCssSchemeTokens } from '../../src/tokens/theme/css-cascade.ts';
import { type BrandThemeInput, generateBrandTheme } from '../../tokens.ts';

type Settings = Omit<BrandThemeInput, 'existingCss' | 'preset'>;
type ColorOf = (role: string) => Color;

const SCHEMES = ['light', 'dark'] as const;
const SERIES = [1, 2, 3, 4, 5, 6, 7, 8].map((slot) => `chart-${slot}`);
const SEQUENTIAL = [1, 2, 3, 4, 5, 6, 7].map((step) => `chart-sequential-${step}`);
const HEATMAP = [1, 2, 3, 4, 5].map((step) => `chart-heatmap-${step}`);

const stylesheets = new Map<string, Promise<string>>();
function stylesheet(id: string): Promise<string> {
  const known = stylesheets.get(id) ??
    Deno.readTextFile(new URL(`../../registry/theme/presets/${id}.css`, import.meta.url));
  stylesheets.set(id, known);
  return known;
}

/** Colors of one theme in both modes, with or without settings. */
async function themeColors(id: string, settings?: Settings): Promise<Record<string, ColorOf>> {
  const existingCss = await stylesheet(id);
  const css = settings
    ? generateBrandTheme({ existingCss, preset: id, ...settings }).css
    : existingCss;
  const tokens = resolveCssSchemeTokens(css, id);
  return Object.fromEntries(SCHEMES.map((scheme) => {
    const { customProps } = tokens[scheme];
    return [scheme, (role: string) => {
      const color = resolveCssColorExpression(
        customProps[`--ns-${role}`] ?? '',
        customProps,
        scheme,
      );
      assert(color, `${id} ${scheme} has no color for ${role}`);
      return color;
    }];
  }));
}

Deno.test('the first series and the ramps of a chart follow the brand color in every theme', async () => {
  for (const { id } of TOKEN_PRESETS) {
    const colors = await themeColors(id, { primary: '#0f8a5f' });
    for (const scheme of SCHEMES) {
      const color = colors[scheme];
      // Some themes have a surface of their own, on which the series needs one more shade.
      const shift = oklabDistance(color('chart-1'), color('ring'));
      assert(shift < 0.03, `${id} ${scheme} chart-1 ${hexOf(color('chart-1'))}`);
      const [, , hue] = oklchOf(color('chart-1'));
      for (const role of ['chart-sequential-5', 'chart-sequential-6', 'chart-heatmap-4']) {
        const [, chroma, rampHue] = oklchOf(color(role));
        const distance = Math.abs(((rampHue - hue + 540) % 360) - 180);
        assert(chroma > 0.03 && distance < 25, `${id} ${scheme} ${role} ${hexOf(color(role))}`);
      }
    }
  }
});

Deno.test('the series of a chart stay apart when the brand color is one of them', async () => {
  const close: string[] = [];
  for (const { id } of TOKEN_PRESETS) {
    const theme = await themeColors(id);
    for (const slot of ['chart-2', 'chart-4']) {
      const primary = hexOf(theme.light(slot));
      const primaryDark = hexOf(theme.dark(slot));
      const colors = await themeColors(id, { primary, primaryDark });
      for (const scheme of SCHEMES) {
        const [first, ...others] = SERIES.map(colors[scheme]);
        for (const [index, other] of others.entries()) {
          const distance = oklabDistance(first, other);
          // The contrast on a surface of the theme can still move a shade a little.
          if (distance >= (index ? 0.08 : 0.13)) continue;
          close.push(`${id} ${scheme} ${primary} chart-${index + 2} ${distance.toFixed(3)}`);
        }
        // The color that the first series had is still there, in place of a close one.
        const former = theme[scheme]('chart-1');
        if (oklabDistance(former, first) < 0.16) continue;
        assert(
          others.some((color) => hexOf(color) === hexOf(former)),
          `${id} ${scheme} ${primary} lost ${hexOf(former)}`,
        );
      }
    }
  }
  assertEquals(close, []);
});

Deno.test('every step of a ramp shows, also for a brand color near the text color', async () => {
  const flat: string[] = [];
  for (const { id } of TOKEN_PRESETS) {
    for (const primary of ['#2563eb', '#1e1b4b', '#bdee63', '#111111']) {
      const colors = await themeColors(id, { primary });
      for (const scheme of SCHEMES) {
        for (const [ramp, minimum] of [[SEQUENTIAL, 0.02], [HEATMAP, 0.02]] as const) {
          const lightness = ramp.map((role) => oklchOf(colors[scheme](role))[0]);
          const direction = Math.sign(lightness[lightness.length - 1] - lightness[0]);
          for (let step = 1; step < lightness.length; step++) {
            const gain = (lightness[step] - lightness[step - 1]) * direction;
            if (gain < minimum) {
              flat.push(`${id} ${scheme} ${primary} ${ramp[step]} ${gain.toFixed(3)}`);
            }
          }
        }
      }
    }
  }
  assertEquals(flat, []);
});

Deno.test('a gray brand color leaves the hue to the ramps of a chart', async () => {
  for (const { id } of TOKEN_PRESETS) {
    const colors = await themeColors(id, { primary: '#111111' });
    for (const scheme of SCHEMES) {
      const [, chroma] = oklchOf(colors[scheme]('chart-sequential-6'));
      assert(chroma > 0.03, `${id} ${scheme} ${hexOf(colors[scheme]('chart-sequential-6'))}`);
    }
  }
});

Deno.test('the ramps of a brand color stay live, with a fallback for older browsers', async () => {
  const existingCss = await stylesheet('studio-utility');
  const { css } = generateBrandTheme({ existingCss, primary: '#2563eb' });
  assertStringIncludes(css, '  --ns-chart-1: var(--ns-ring);');
  assertStringIncludes(
    css,
    '--ns-chart-sequential-1: color-mix(in oklab, var(--ns-chart-1) 16%, var(--ns-bg));',
  );
  assert(
    /--ns-chart-sequential-1: #[\da-f]{6};/.test(css.slice(css.indexOf('--ns-chart-1: var('))),
  );
  // Without a brand color, the charts are the ones of the theme.
  const other = generateBrandTheme({ existingCss, corners: 'large', gray: 'sand' }).css;
  assertEquals(other.includes('--ns-chart-1: var(--ns-ring);'), false);
});
