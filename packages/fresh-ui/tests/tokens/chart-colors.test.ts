import type Color from 'npm:colorjs.io@0.5.2';
import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { TOKEN_PRESETS } from '../../token-config.ts';
import {
  hexOf,
  oklabDistance,
  resolveCssColorExpression,
} from '../../src/tokens/theme/color-math.ts';
import { deriveChartColors } from '../../src/tokens/theme/chart-colors.ts';
import { leastContrast, oklchOf } from '../../src/tokens/theme/contrast-shades.ts';
import {
  resolveCssSchemeTokens,
  resolveSegmentedSchemeTokens,
} from '../../src/tokens/theme/css-cascade.ts';
import { segmentTokensCss } from '../../src/tokens/theme/generated-blocks.ts';
import { type BrandThemeInput, generateBrandTheme } from '../../tokens.ts';

type Settings = Omit<BrandThemeInput, 'existingCss' | 'preset'>;
type ColorOf = (role: string) => Color;
type Colors = Readonly<Record<'light' | 'dark', ColorOf>>;

const SCHEMES = ['light', 'dark'] as const;
const SERIES = [1, 2, 3, 4, 5, 6, 7, 8].map((slot) => `chart-${slot}`);
const SEQUENTIAL = [1, 2, 3, 4, 5, 6, 7].map((step) => `chart-sequential-${step}`);
const HEATMAP = [0, 1, 2, 3, 4, 5].map((step) => `chart-heatmap-${step}`);

const stylesheets = new Map<string, Promise<string>>();
function stylesheet(id: string): Promise<string> {
  const known = stylesheets.get(id) ??
    Deno.readTextFile(new URL(`../../registry/theme/presets/${id}.css`, import.meta.url));
  stylesheets.set(id, known);
  return known;
}

function readColors(css: string, id: string, browser: 'new' | 'old' = 'new'): Colors {
  const segments = segmentTokensCss(css);
  // A browser without `oklch()` and `color-mix()` reads only the rules outside of `@supports`.
  const generatedRules = segments.generatedRules.filter((rule) => !rule.supportsLayer);
  const tokens = browser === 'new'
    ? resolveCssSchemeTokens(css, id)
    : resolveSegmentedSchemeTokens({ ...segments, generatedRules }, id);
  const reader = (scheme: 'light' | 'dark'): ColorOf => (role) => {
    const { customProps } = tokens[scheme];
    const color = resolveCssColorExpression(
      customProps[`--ns-${role}`] ?? '',
      customProps,
      scheme,
    );
    assert(color, `${id} ${scheme} has no color for ${role}`);
    return color;
  };
  return { light: reader('light'), dark: reader('dark') };
}

/** Colors of one theme in both modes, with or without settings. */
async function themeColors(
  id: string,
  settings?: Settings,
  browser?: 'new' | 'old',
): Promise<Colors> {
  const existingCss = await stylesheet(id);
  const css = settings
    ? generateBrandTheme({ existingCss, preset: id, ...settings }).css
    : existingCss;
  return readColors(css, id, browser);
}

Deno.test('the first series and the ramps of a chart follow the brand color in every theme', async () => {
  for (const { id } of TOKEN_PRESETS) {
    const colors = await themeColors(id, { primary: '#0f8a5f' });
    for (const scheme of SCHEMES) {
      const color = colors[scheme];
      // Only a surface that no other theme has can ask for one more shade.
      const shift = oklabDistance(color('chart-1'), color('ring'));
      const own = ['liquid', 'cupertino', 'fluent'].some((name) => id.startsWith(name));
      assert(shift < (own ? 0.03 : 0.001), `${id} ${scheme} chart-1 ${hexOf(color('chart-1'))}`);
      const [, , hue] = oklchOf(color('chart-1'));
      for (const role of ['chart-sequential-5', 'chart-sequential-6', 'chart-heatmap-4']) {
        const [, chroma, rampHue] = oklchOf(color(role));
        const distance = Math.abs(((rampHue - hue + 540) % 360) - 180);
        assert(chroma > 0.03 && distance < 25, `${id} ${scheme} ${role} ${hexOf(color(role))}`);
      }
    }
  }
});

/** The OKLab distance between the two closest series, without the rounding of the stylesheet. */
function closestSeries(color: ColorOf): number {
  const colors = SERIES.map(color);
  const distances = colors.flatMap((one, index) =>
    colors.slice(index + 1).map((other) => oklabDistance(one, other))
  );
  return Math.min(...distances) - 0.004;
}

Deno.test('the series of a chart stay apart when the brand color is one of them', async () => {
  const close: string[] = [];
  for (const { id } of TOKEN_PRESETS) {
    const theme = await themeColors(id);
    for (const slot of ['chart-2', 'chart-3', 'chart-6', 'chart-7']) {
      const primary = hexOf(theme.light(slot));
      const primaryDark = hexOf(theme.dark(slot));
      const colors = await themeColors(id, { primary, primaryDark });
      for (const scheme of SCHEMES) {
        // No two series are closer than 0.1, or than the two closest ones of the theme itself.
        const least = Math.min(0.1, closestSeries(theme[scheme])) - 0.004;
        const [first, ...others] = SERIES.map(colors[scheme]);
        const name = `${id} ${scheme} ${primary}`;
        if (closestSeries(colors[scheme]) < least) close.push(name);
        if (oklabDistance(first, others[0]) < 0.146) close.push(`${name} chart-2`);
        // The color that the first series had is still there, in place of a close one.
        const former = theme[scheme]('chart-1');
        if (oklabDistance(former, first) < 0.16) continue;
        assert(
          others.some((color) => oklabDistance(color, former) < 0.03),
          `${name} lost ${hexOf(former)}`,
        );
      }
    }
  }
  assertEquals(close, []);
});

Deno.test('surfaces that only one theme has count before the series are compared', async () => {
  for (
    const [id, primary] of [
      ['liquid', '#78350f'],
      ['liquid', '#0a0a23'],
      ['cupertino', '#be123c'],
    ] as const
  ) {
    const theme = await themeColors(id);
    const colors = await themeColors(id, { primary });
    const old = await themeColors(id, { primary }, 'old');
    const least = Math.min(0.1, closestSeries(theme.dark)) - 0.004;
    assert(closestSeries(colors.dark) >= least, `${id} ${primary} ${closestSeries(colors.dark)}`);
    for (const role of ['chart-1', ...SEQUENTIAL, ...HEATMAP]) {
      const difference = oklabDistance(colors.dark(role), old.dark(role));
      assert(difference < 0.012, `${id} ${primary} ${role} ${difference.toFixed(3)}`);
    }
  }
});

Deno.test('every step of a ramp shows, also for a brand color near the text color', async () => {
  const flat: string[] = [];
  for (const { id } of TOKEN_PRESETS) {
    for (const primary of ['#2563eb', '#0a0a23', '#bdee63', '#111111']) {
      const colors = await themeColors(id, { primary });
      for (const scheme of SCHEMES) {
        // The first step of a heat map only has to show on an empty cell.
        for (const [ramp, minimum] of [[SEQUENTIAL, 0.02], [HEATMAP, 0.009]] as const) {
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

Deno.test('a ramp with colors of its own keeps all of them', async () => {
  const theme = await stylesheet('studio-utility');
  for (const own of ['#174f96', 'color-mix(in oklab, #174f96 70%, var(--ns-bg))']) {
    const existingCss = theme.replace(
      /--ns-chart-sequential-5: [^;]+;/g,
      `--ns-chart-sequential-5: ${own};`,
    );
    const { css } = generateBrandTheme({ existingCss, primary: '#0f8a5f' });
    const [before, after] = [existingCss, css].map((text) => readColors(text, 'studio-utility'));
    assertEquals(hexOf(after.light('chart-1')), hexOf(after.light('ring')));
    for (const role of [...SEQUENTIAL, ...HEATMAP]) {
      assertEquals(hexOf(after.light(role)), hexOf(before.light(role)), `${own} ${role}`);
    }
  }
});

/** The second series of a palette in which it has the brand color, and the other seven colors. */
function secondSeries(
  brand: string,
  others: readonly string[],
  surfaces: readonly string[],
): {
  readonly color: Color;
  readonly others: readonly Color[];
  readonly grounds: readonly Color[];
} {
  const parse = (css: string): Color => {
    const color = resolveCssColorExpression(css, {}, 'light');
    assert(color, css);
    return color;
  };
  const palette = new Map([
    ['ring', brand],
    ['chart-1', brand],
    ['chart-2', brand],
    ...others.map((css, index) => [`chart-${index + 3}`, css] as const),
  ]);
  const colorOf = (role: string): Color | undefined => {
    const css = palette.get(role);
    return css ? parse(css) : undefined;
  };
  const grounds = surfaces.map(parse);
  const { base } = deriveChartColors({
    scheme: 'light',
    declarations: {},
    before: colorOf,
    after: colorOf,
    grounds,
  });
  assert(base['--ns-chart-2'], 'the second series keeps the brand color');
  return {
    color: parse(base['--ns-chart-2']),
    others: [brand, ...others].map(parse),
    grounds,
  };
}

Deno.test('a series takes another hue when every shade of its own is taken', () => {
  const brand = 'oklch(0.55 0.12 250)';
  const shades = [0.28, 0.37, 0.46, 0.64].map((lightness) => `oklch(${lightness} 0.12 250)`);
  const { color, others, grounds } = secondSeries(brand, shades, ['#ffffff']);
  const [, chroma, hue] = oklchOf(color);
  assert(chroma > 0.04 && Math.abs(hue - 250) > 10, `${hexOf(color)} has the hue ${hue}`);
  assert(oklabDistance(color, others[0]) >= 0.146, 'the first two series are close');
  for (const other of others.slice(1)) assert(oklabDistance(color, other) >= 0.096);
  assert(leastContrast(color, grounds) >= 3);
});

Deno.test('a full palette still gives the series the shade with the most distance', () => {
  // On white and on a dark gray, only a small range of lightness has enough contrast.
  const hues = [190, 210, 230, 270, 290, 310];
  const taken = hues.map((hue) => `oklch(0.59 0.05 ${hue})`);
  const { color, others, grounds } = secondSeries('oklch(0.59 0.05 250)', taken, [
    '#ffffff',
    '#202020',
  ]);
  const least = Math.min(...others.map((other) => oklabDistance(color, other)));
  assert(least > 0.02 && least < 0.096, `${hexOf(color)} has the distance ${least}`);
  assert(leastContrast(color, grounds) >= 3);
});
