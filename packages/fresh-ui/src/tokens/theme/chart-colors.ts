import Color from 'npm:colorjs.io@0.5.2';
import { CONTROL_CONTRAST_MINIMUM } from '../domain/contrast-contract.ts';
import {
  hexOf,
  oklabDistance,
  oklchCssOf,
  resolveCssColorExpression,
  toSrgb,
} from './color-math.ts';
import {
  closestShade,
  CONTRAST_MARGIN,
  GRAY_CHROMA,
  leastContrast,
  oklchOf,
} from './contrast-shades.ts';
import type { ColorOfRole } from './registered-pairs.ts';
import type { CssTokenScheme } from './theme-contract.ts';

/** Colors that tell the series of a chart apart, in the order in which a chart takes them. */
const SERIES = [1, 2, 3, 4, 5, 6, 7, 8].map((slot) => `chart-${slot}`);
/** The first series. All series stand on the same surfaces. */
export const FIRST_SERIES = 'chart-1';
/** Below this OKLab distance a reader can take two series for one. */
const CLOSE_SERIES = 0.1;
/** Most charts have two series, so the second one needs the distance of two neighbors. */
const CLOSE_NEIGHBOR = 0.15;
/** Distance between two tried lightness values, and the lightness at which the search ends. */
const LIGHTNESS_STEP = 0.02;
const LIGHTNESS_RANGE = [0.25, 0.95] as const;
/** The hue moves only when no shade of a color stands apart from every other series. */
const HUE_TURNS = [0, 20, -20, 40, -40, 60, -60] as const;

/** A series color inside the expression of a ramp. */
const SERIES_REFERENCE = /var\(\s*--ns-chart-[1-8]\s*\)/g;
/** A color that is written out. `oklch(from var(…))` only changes the color of another role. */
const OWN_COLOR =
  /#[\da-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|(?:ok)?lab|(?:ok)?lch|color)\((?!\s*from\b)/i;
/** The ramps of one hue: heat maps and every other scale from little to much. */
const RAMP_ROLE = /^--ns-chart-(?:sequential|heatmap)-\d$/;
const HEAT_ROLE = /^--ns-chart-heatmap-\d$/;

/** The last two steps of the ramp, and the part of the brand color in the first of them. */
const [STEP_BEFORE_LAST, LAST_STEP] = ['--ns-chart-sequential-6', '--ns-chart-sequential-7'];
const WEIGHT_BEFORE_LAST = '91%';
/** Smallest OKLCH lightness between two steps of a ramp. */
const RAMP_LIGHTNESS_STEP = 0.045;
/** The empty cell of a heat map, its first and its last step. */
const [EMPTY_STEP, FIRST_HEAT, LAST_HEAT] = [0, 1, 5].map((step) => `--ns-chart-heatmap-${step}`);
/** The first step of a heat map shows on an empty cell from this OKLCH lightness on. */
const FIRST_HEAT_LIGHTNESS = 0.01;

/** One scheme of a theme that has a new brand color. */
export interface ChartSchemeInput {
  readonly scheme: CssTokenScheme;
  /** Every declaration of the scheme with the new brand color, by complete property name. */
  readonly declarations: Readonly<Record<string, string>>;
  /** Color of a role with the brand color of the theme. */
  readonly before: ColorOfRole;
  /** Color of a role with the new brand color. */
  readonly after: ColorOfRole;
  /** Every surface on which the theme draws the series of a chart. */
  readonly grounds: readonly Color[];
}

/** Declarations of one scheme. Keys are complete custom property names. */
export interface ChartSchemeColors {
  readonly base: Readonly<Record<string, string>>;
  readonly oklch: Readonly<Record<string, string>>;
  readonly mix: Readonly<Record<string, string>>;
}

/** A series that has to stay apart from a color, and the OKLab distance that it needs. */
type Neighbor = readonly [color: Color, distance: number];

/**
 * The closest shade of a color that a reader can tell from every neighbor.
 *
 * A palette without room for one more color gets the shade with the most distance.
 */
function shadeApartFrom(
  neighbors: readonly Neighbor[],
  color: Color,
  grounds: readonly Color[],
): Color | undefined {
  const [lightness, chroma, hue] = oklchOf(color);
  const [darkest, lightest] = LIGHTNESS_RANGE;
  let best: { readonly shade: Color; readonly room: number } | undefined;
  for (const turn of HUE_TURNS) {
    for (let step = 0; step < lightest - darkest; step += LIGHTNESS_STEP) {
      for (const next of [lightness + step, lightness - step]) {
        if (next < darkest || next > lightest) continue;
        const shade = toSrgb(new Color('oklch', [next, chroma, hue + turn]));
        if (leastContrast(shade, grounds) < CONTROL_CONTRAST_MINIMUM + CONTRAST_MARGIN) continue;
        const room = Math.min(
          ...neighbors.map(([other, distance]) => oklabDistance(shade, other) / distance),
        );
        if (room >= 1) return shade;
        if (room > (best?.room ?? 0)) best = { shade, room };
      }
    }
  }
  return best?.shade;
}

/**
 * Derive the chart colors of a theme from its new brand color, in one scheme.
 *
 * The first series takes the shade of the focus ring, or the closest one that shows on every
 * surface of a chart. The first other series that is too close to it takes the color that the first
 * one had, so the theme keeps its set of colors. Any further close series takes another shade. The
 * ramps start from the first series with a hue, as in the themes: the brand color, or another
 * series when the brand is gray. A ramp with steps of its own colors stays as it is.
 */
export function deriveChartColors(input: ChartSchemeInput): ChartSchemeColors {
  const { scheme, declarations, before, after, grounds } = input;
  /** `correctRegisteredPairs` moves a weak color to the same shade. */
  const shown = (color: Color): Color =>
    closestShade(color, grounds, CONTROL_CONTRAST_MINIMUM) ?? color;
  const ring = after('ring');
  const former = before(FIRST_SERIES);
  if (!ring || !former) return { base: {}, oklch: {}, mix: {} };

  const brand = shown(ring);
  const base: Record<string, string> = {};
  const oklch: Record<string, string> = {};
  const write = (role: string, color: Color): void => {
    base[`--ns-${role}`] = hexOf(color);
    oklch[`--ns-${role}`] = oklchCssOf(color);
  };
  if (hexOf(brand) === hexOf(ring)) base[`--ns-${FIRST_SERIES}`] = 'var(--ns-ring)';
  else write(FIRST_SERIES, brand);

  const series = new Map([[FIRST_SERIES, brand]]);
  for (const role of SERIES.slice(1)) {
    const color = after(role);
    if (color) series.set(role, shown(color));
  }
  let free = oklabDistance(former, brand) >= CLOSE_NEIGHBOR ? shown(former) : undefined;
  for (const [role, color] of series) {
    const distance = role === SERIES[1] ? CLOSE_NEIGHBOR : CLOSE_SERIES;
    if (role === FIRST_SERIES || oklabDistance(color, brand) >= distance) continue;
    const neighbors = [...series].filter(([other]) => other !== role).map((
      [other, neighbor],
    ): Neighbor => [neighbor, other === FIRST_SERIES ? distance : CLOSE_SERIES]);
    const next = free ?? shadeApartFrom(neighbors, color, grounds);
    free = undefined;
    if (!next) continue;
    series.set(role, next);
    write(role, next);
  }

  const [start] = [...series].find(([, color]) => oklchOf(color)[1] >= GRAY_CHROMA) ?? SERIES;
  const reference = `var(--ns-${start})`;
  const steps = Object.entries(declarations).filter(([prop]) => RAMP_ROLE.test(prop));
  const ramp: Record<string, string> = {};
  if (steps.every(([, value]) => value.includes('var(') && !OWN_COLOR.test(value))) {
    for (const [prop, value] of steps) {
      if (value.search(SERIES_REFERENCE) < 0) continue;
      ramp[prop] = value.replace(SERIES_REFERENCE, reference);
    }
  }
  const colors = [...series].map(([role, color]) => [`--ns-${role}`, hexOf(color)]);
  const properties = { ...declarations, ...Object.fromEntries(colors) };
  const colorOf = (value: string): Color | undefined =>
    resolveCssColorExpression(value, { ...properties, ...ramp }, scheme);
  const lightnessOf = (prop: string): number => {
    const color = colorOf(`var(${prop})`);
    return color ? oklchOf(color)[0] : Number.NaN;
  };
  // A color near the text color leaves no room for one more step after it, so it is the last step.
  if (
    ramp[LAST_STEP] &&
    Math.abs(lightnessOf(LAST_STEP) - lightnessOf(STEP_BEFORE_LAST)) < RAMP_LIGHTNESS_STEP
  ) {
    ramp[LAST_STEP] = reference;
    ramp[STEP_BEFORE_LAST] =
      `color-mix(in oklab, ${reference} ${WEIGHT_BEFORE_LAST}, var(--ns-bg))`;
  }
  // On a page darker than an empty cell, a dark color mixes to a step that is darker than the cell.
  const empty = lightnessOf(EMPTY_STEP);
  const direction = Math.sign(lightnessOf(LAST_HEAT) - empty);
  if ((lightnessOf(FIRST_HEAT) - empty) * direction < FIRST_HEAT_LIGHTNESS) {
    for (const prop of Object.keys(ramp)) {
      if (HEAT_ROLE.test(prop)) {
        ramp[prop] = ramp[prop].replace('var(--ns-bg)', `var(${EMPTY_STEP})`);
      }
    }
  }

  const mix: Record<string, string> = {};
  for (const [prop, value] of Object.entries(ramp)) {
    const color = value === reference ? undefined : colorOf(value);
    base[prop] = color ? hexOf(color) : value;
    if (color) mix[prop] = value;
  }
  return { base, oklch, mix };
}
