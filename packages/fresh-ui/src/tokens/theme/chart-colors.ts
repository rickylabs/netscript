import Color from 'npm:colorjs.io@0.5.2';
import { CONTROL_CONTRAST_MINIMUM } from '../domain/contrast-contract.ts';
import {
  hexOf,
  oklabDistance,
  oklchCssOf,
  resolveCssColorExpression,
  sourceOver,
  toSrgb,
} from './color-math.ts';
import { CONTRAST_MARGIN, GRAY_CHROMA, leastContrast, oklchOf } from './contrast-shades.ts';
import type { ColorOfRole } from './registered-pairs.ts';
import type { CssTokenScheme } from './theme-contract.ts';

/** Colors that tell the series of a chart apart, in the order in which a chart takes them. */
const SERIES = [1, 2, 3, 4, 5, 6, 7, 8].map((slot) => `chart-${slot}`);
/** Below this OKLab distance a reader can take two series for one. */
const CLOSE_SERIES = 0.1;
/** Most charts have two series, so the second one needs the distance of two neighbors. */
const CLOSE_NEIGHBOR = 0.15;
/** Distance between two tried lightness values, and the lightness at which the search ends. */
const LIGHTNESS_STEP = 0.02;
const LIGHTNESS_RANGE = [0.25, 0.95] as const;
/** Surfaces on which a chart draws its marks. */
const CHART_SURFACES = ['bg', 'card', 'card-bg'] as const;

/** A series color inside the expression of a ramp. */
const SERIES_REFERENCE = /var\(\s*--ns-chart-[1-8]\s*\)/g;
/** The ramps of one hue: heat maps and every other scale from little to much. */
const RAMP_ROLE = /^--ns-chart-(?:sequential|heatmap)-\d$/;

/** The last two steps of the ramp, and the part of the brand color in the first of them. */
const [STEP_BEFORE_LAST, LAST_STEP] = ['--ns-chart-sequential-6', '--ns-chart-sequential-7'];
const WEIGHT_BEFORE_LAST = '91%';
/** Smallest OKLCH lightness between two steps of a ramp. */
const RAMP_LIGHTNESS_STEP = 0.045;

/** One scheme of a theme that has a new brand color. */
export interface ChartSchemeInput {
  readonly scheme: CssTokenScheme;
  /** Every declaration of the scheme with the new brand color, by complete property name. */
  readonly declarations: Readonly<Record<string, string>>;
  /** Color of a role with the brand color of the theme. */
  readonly before: ColorOfRole;
  /** Color of a role with the new brand color. */
  readonly after: ColorOfRole;
}

/** Declarations of one scheme. Keys are complete custom property names. */
export interface ChartSchemeColors {
  readonly base: Readonly<Record<string, string>>;
  readonly oklch: Readonly<Record<string, string>>;
  readonly mix: Readonly<Record<string, string>>;
}

/** The nearest lighter or darker shade that a reader can tell from the brand color. */
function shadeApartFrom(
  brand: Color,
  color: Color,
  distance: number,
  surfaces: readonly Color[],
): Color | undefined {
  const [lightness, chroma, hue] = oklchOf(color);
  const [darkest, lightest] = LIGHTNESS_RANGE;
  for (let step = LIGHTNESS_STEP; step < lightest - darkest; step += LIGHTNESS_STEP) {
    for (const next of [lightness + step, lightness - step]) {
      if (next < darkest || next > lightest) continue;
      const shade = toSrgb(new Color('oklch', [next, chroma, hue]));
      if (
        oklabDistance(shade, brand) >= distance &&
        leastContrast(shade, surfaces) >= CONTROL_CONTRAST_MINIMUM + CONTRAST_MARGIN
      ) return shade;
    }
  }
  return undefined;
}

/**
 * Derive the chart colors of a theme from its new brand color, in one scheme.
 *
 * The first series takes the shade of the focus ring, which shows on every surface. The first other
 * series that is too close to it takes the color that the first one had, so the theme keeps its set
 * of colors. Any further close series becomes lighter or darker. The ramps start from the first
 * series with a hue, as in the themes: the brand color, or another series when the brand is gray.
 */
export function deriveChartColors(input: ChartSchemeInput): ChartSchemeColors {
  const { scheme, declarations, before, after } = input;
  const brand = after('ring');
  const former = before(SERIES[0]);
  if (!brand || !former) return { base: {}, oklch: {}, mix: {} };

  const ground = after('bg') ?? new Color('srgb', scheme === 'dark' ? [0, 0, 0] : [1, 1, 1]);
  const surfaces = CHART_SURFACES.map((role) => sourceOver(after(role) ?? ground, ground));
  const base: Record<string, string> = { [`--ns-${SERIES[0]}`]: 'var(--ns-ring)' };
  const oklch: Record<string, string> = {};
  const series: (readonly [role: string, color: Color])[] = [[SERIES[0], brand]];
  let free = oklabDistance(former, brand) >= CLOSE_NEIGHBOR ? former : undefined;
  for (const role of SERIES.slice(1)) {
    const color = after(role);
    if (!color) continue;
    const distance = role === SERIES[1] ? CLOSE_NEIGHBOR : CLOSE_SERIES;
    let next: Color | undefined;
    if (oklabDistance(color, brand) < distance) {
      next = free ?? shadeApartFrom(brand, color, distance, surfaces);
      free = undefined;
    }
    series.push([role, next ?? color]);
    if (!next) continue;
    base[`--ns-${role}`] = hexOf(next);
    oklch[`--ns-${role}`] = oklchCssOf(next);
  }

  const [start] = series.find(([, color]) => oklchOf(color)[1] >= GRAY_CHROMA) ?? series[0];
  const reference = `var(--ns-${start})`;
  const ramp: Record<string, string> = {};
  for (const [prop, value] of Object.entries(declarations)) {
    if (!RAMP_ROLE.test(prop) || value.search(SERIES_REFERENCE) < 0) continue;
    ramp[prop] = value.replace(SERIES_REFERENCE, reference);
  }
  const properties = { ...declarations, ...base, ...oklch };
  const colorOf = (value: string): Color | undefined =>
    resolveCssColorExpression(value, properties, scheme);
  const lightnessOf = (prop: string): number => {
    const color = ramp[prop] && colorOf(ramp[prop]);
    return color ? oklchOf(color)[0] : Number.NaN;
  };
  // A color near the text color leaves no room for one more step after it, so it is the last step.
  if (Math.abs(lightnessOf(LAST_STEP) - lightnessOf(STEP_BEFORE_LAST)) < RAMP_LIGHTNESS_STEP) {
    ramp[LAST_STEP] = reference;
    ramp[STEP_BEFORE_LAST] =
      `color-mix(in oklab, ${reference} ${WEIGHT_BEFORE_LAST}, var(--ns-bg))`;
  }

  const mix: Record<string, string> = {};
  for (const [prop, value] of Object.entries(ramp)) {
    const color = value === reference ? undefined : colorOf(value);
    base[prop] = color ? hexOf(color) : value;
    if (color) mix[prop] = value;
  }
  return { base, oklch, mix };
}
