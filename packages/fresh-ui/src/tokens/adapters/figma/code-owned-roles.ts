import type { TokenPreset } from '../../domain/token-contract.ts';

/** One code-owned motion role whose literal the importer lifts into a primitive. */
export interface CodeOwnedMotionRole {
  /** Role name without the `--ns-` prefix. */
  readonly name: string;
  /** DTCG type; `linear()` easings use a `cubicBezier` carrier. */
  readonly type: 'duration' | 'cubicBezier';
  /** Milliseconds for a duration, or the cubic Bézier control points. */
  readonly value: number | readonly [number, number, number, number];
  /** Exact CSS `linear()` stops; `value` is then the nearest cubic Bézier. */
  readonly linear?: readonly number[];
  /** Value provenance recorded on the primitive. */
  readonly description: string;
}

/**
 * Critically damped spring `1 - (1 + ωt)e^(-ωt)` with `ωT = 8`, normalized to end at 1 and
 * sampled at 21 evenly spaced points; linear interpolation stays within 0.014 of the curve.
 */
const SETTLE_STOPS: readonly number[] = [
  0,
  0.062,
  0.192,
  0.338,
  0.477,
  0.596,
  0.694,
  0.771,
  0.831,
  0.877,
  0.911,
  0.937,
  0.955,
  0.969,
  0.979,
  0.986,
  0.991,
  0.994,
  0.997,
  0.999,
  1,
];

/** Enter, exit and settle motion; enter/exit values are the registry's shipped toast/sheet motion. */
export const CODE_OWNED_MOTION_ROLES: readonly CodeOwnedMotionRole[] = [
  {
    name: 'motion-duration-enter',
    type: 'duration',
    value: 220,
    description: 'Enter duration of the registry toast and sheet motion.',
  },
  {
    name: 'motion-duration-exit',
    type: 'duration',
    value: 200,
    description: 'Exit duration of the registry toast motion; exits finish before enters.',
  },
  {
    name: 'motion-duration-settle',
    type: 'duration',
    value: 400,
    description: 'Duration of the critically damped settle spring (response about 300 ms).',
  },
  {
    name: 'motion-easing-enter',
    type: 'cubicBezier',
    value: [0.16, 1, 0.3, 1],
    description: 'Decelerating enter curve of the registry toast and sheet motion.',
  },
  {
    name: 'motion-easing-exit',
    type: 'cubicBezier',
    value: [0.4, 0, 1, 1],
    description: 'Accelerating exit curve of the registry toast motion.',
  },
  {
    name: 'motion-easing-settle',
    type: 'cubicBezier',
    value: [0.25, 0.3, 0.1, 1],
    linear: SETTLE_STOPS,
    description:
      'Critically damped spring as CSS linear(); the cubic Bézier is its nearest fallback.',
  },
];

/**
 * Presets whose design sets small labels (eyebrows, column heads, group labels) in uppercase. The
 * other presets use sentence case, and their wide label tracking then follows `tracking-label`.
 * Cupertino and Liquid set capitals on a few captions only, next to labels in sentence case. One
 * role cannot say that; it belongs to the component styles of these themes.
 */
export const UPPERCASE_LABEL_PRESETS: ReadonlySet<string> = new Set([
  'ns-one',
  'studio-utility',
  'brutal',
  'pixel',
]);

/** Presets whose design sets badge words in uppercase. Terminal writes status codes: `[SHIP]`. */
export const UPPERCASE_BADGE_PRESETS: ReadonlySet<string> = new Set([
  'ns-one',
  'brutal',
  'pixel',
  'signal',
  'studio-signal',
  'terminal',
]);

/**
 * Presets that set counts, record ids and durations in their monospace font, next to figures in
 * `font-data` of another family. Every other preset uses `font-data` for both.
 */
export const MONOSPACE_NUMBER_PRESETS: ReadonlySet<string> = new Set(['studio-utility']);

/** One categorical slot: shared ramp hue, its light step and its dark step. */
export type ChartRampSlot = readonly [hue: string, light: number, dark: number];

/**
 * Categorical slots 6–8 per preset, as aliases of the shared Radix ramps. Each preset keeps its
 * Figma slots 1–5; slots 6–8 keep one hue family in both schemes. Hard gates: 3:1 marks on every
 * chart surface, the lightness band and chroma floor, adjacent pairs at ΔE 15 under normal vision
 * and ΔE 6 under simulated protanopia, deuteranopia and tritanopia, and every pair at ΔE 6 under
 * normal vision. Among those, the selection lifts the weakest simulated pair to ΔE 2, then has the
 * fewest pairs under ΔE 6, the fewest normal-vision pairs under ΔE 10 and the fewest under ΔE 8.
 * Studio Utility draws only from blue, grass, indigo, lime, teal and violet: no copper, orange or
 * red family. The pairs that stay under ΔE 8 are listed in `tokens/chart-cvd-exceptions.json`.
 */
export const CHART_CATEGORICAL_EXTENSION: Readonly<Record<string, readonly ChartRampSlot[]>> = {
  'ns-one': [['blue', 9, 10], ['tomato', 9, 8], ['indigo', 10, 9]],
  'studio-utility': [['blue', 9, 10], ['violet', 9, 9], ['grass', 9, 10]],
  'studio-cloud': [['blue', 10, 10], ['grass', 11, 9], ['violet', 10, 10]],
  'studio-workshop': [['blue', 10, 10], ['grass', 11, 9], ['indigo', 9, 9]],
  'studio-playful': [['blue', 10, 10], ['tomato', 9, 8], ['indigo', 10, 9]],
  'studio-ledger': [['blue', 9, 10], ['tomato', 9, 8], ['indigo', 10, 9]],
  'studio-atelier': [['blue', 10, 10], ['tomato', 9, 8], ['indigo', 10, 9]],
  'studio-signal': [['blue', 10, 10], ['tomato', 9, 8], ['indigo', 10, 9]],
  ledger: [['blue', 9, 10], ['tomato', 9, 8], ['violet', 11, 8]],
  signal: [['blue', 9, 10], ['orange', 11, 8], ['violet', 11, 9]],
  glass: [['tomato', 9, 8], ['blue', 10, 10], ['violet', 11, 8]],
  'macos-27': [['tomato', 9, 9], ['teal', 10, 9], ['violet', 11, 10]],
  'apple-classic': [['tomato', 9, 8], ['teal', 10, 10], ['violet', 10, 8]],
  'fluent-2-web': [['blue', 9, 10], ['ember', 11, 8], ['indigo', 11, 9]],
  tonal: [['tomato', 11, 9], ['blue', 10, 8], ['grass', 11, 10]],
  bloom: [['blue', 9, 9], ['tomato', 9, 8], ['violet', 10, 8]],
  cupertino: [['violet', 11, 10], ['tomato', 9, 10], ['blue', 10, 10]],
  liquid: [['teal', 11, 10], ['tomato', 11, 9], ['grass', 11, 10]],
  fluent: [['blue', 10, 10], ['orange', 10, 8], ['indigo', 9, 9]],
  brutal: [['teal', 11, 10], ['tomato', 11, 10], ['blue', 9, 10]],
  filigrane: [['blue', 9, 10], ['violet', 9, 8], ['teal', 10, 10]],
  terminal: [['blue', 9, 10], ['orange', 11, 8], ['violet', 11, 9]],
  pixel: [['blue', 10, 10], ['tomato', 9, 10], ['violet', 10, 10]],
  tactile: [['violet', 10, 10], ['tomato', 10, 9], ['indigo', 10, 10]],
};

/** OKLab weights of the sequential hue over `bg` for steps 1–5; step 6 is the hue itself. */
export const CHART_SEQUENTIAL_WEIGHTS: readonly number[] = [0.16, 0.32, 0.48, 0.64, 0.82];
/** OKLab weight of the sequential hue over `fg` for step 7, the far end from the surface. */
export const CHART_SEQUENTIAL_INK_WEIGHT = 0.7;
/** OKLab weights of the sequential hue over `bg` for heatmap levels 1–3. */
export const CHART_HEATMAP_WEIGHTS: readonly number[] = [0.3, 0.52, 0.76];
/** sRGB weights of `fg` over `bg` for the chart neutrals and the diverging midpoint. */
export const CHART_NEUTRAL_WEIGHTS: Readonly<Record<string, number>> = {
  'chart-track': 0.08,
  'chart-grid': 0.12,
  'chart-axis': 0.32,
  'chart-diverging-4': 0.18,
};
/** Diverging poles per scheme: a warm low end and a cool high end from the shared ramps. */
export const CHART_DIVERGING_POLES: Readonly<
  Record<'light' | 'dark', readonly [low: string, high: string]>
> = {
  light: ['orange-11', 'blue-11'],
  dark: ['orange-9', 'blue-10'],
};
/** OKLab weights of each pole over the midpoint, outermost first after the pole itself. */
export const CHART_DIVERGING_WEIGHTS: readonly number[] = [0.66, 0.33];

/** The sequential hue is the first chromatic categorical slot of the preset. */
export function chartSequentialAnchor(preset: TokenPreset): 'chart-1' | 'chart-2' {
  // NS One and the Studio flavors use their achromatic ink as chart-1.
  return preset.id === 'ns-one' || preset.language === 'studio' ? 'chart-2' : 'chart-1';
}
