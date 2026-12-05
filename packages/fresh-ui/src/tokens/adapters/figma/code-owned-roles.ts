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

/** One categorical slot: shared ramp hue, its light step and its dark step. */
export type ChartRampSlot = readonly [hue: string, light: number, dark: number];

/**
 * Categorical slots 6–8 per preset, as aliases of the shared Radix ramps. Each preset keeps its
 * Figma slots 1–5; slots 6–8 keep one hue family in both schemes and were selected for 3:1 marks
 * on every chart surface, adjacent-pair separation and the widest hue gap to the existing slots.
 */
export const CHART_CATEGORICAL_EXTENSION: Readonly<Record<string, readonly ChartRampSlot[]>> = {
  'ns-one': [['grass', 10, 9], ['indigo', 9, 10], ['orange', 10, 8]],
  'studio-utility': [['grass', 9, 9], ['indigo', 9, 10], ['orange', 10, 8]],
  'studio-cloud': [['grass', 10, 9], ['indigo', 9, 10], ['orange', 11, 9]],
  'studio-workshop': [['grass', 10, 9], ['indigo', 9, 10], ['orange', 11, 8]],
  'studio-playful': [['grass', 10, 9], ['indigo', 9, 10], ['orange', 11, 8]],
  'studio-ledger': [['grass', 10, 9], ['indigo', 9, 10], ['orange', 10, 8]],
  'studio-atelier': [['grass', 10, 9], ['indigo', 9, 10], ['orange', 10, 8]],
  'studio-signal': [['grass', 10, 9], ['indigo', 9, 10], ['orange', 11, 8]],
  ledger: [['blue', 10, 10], ['orange', 10, 8], ['violet', 11, 8]],
  signal: [['grass', 10, 10], ['violet', 9, 8], ['orange', 10, 8]],
  glass: [['tomato', 11, 8], ['teal', 11, 10], ['violet', 10, 9]],
  'macos-27': [['ember', 11, 8], ['teal', 10, 9], ['violet', 9, 10]],
  'apple-classic': [['tomato', 9, 8], ['teal', 10, 9], ['violet', 9, 9]],
  'fluent-2-web': [['ember', 11, 8], ['blue', 11, 10], ['orange', 10, 9]],
  tonal: [['grass', 10, 9], ['indigo', 9, 10], ['orange', 11, 8]],
  bloom: [['blue', 9, 9], ['ember', 11, 8], ['teal', 10, 10]],
  cupertino: [['tomato', 11, 9], ['teal', 11, 10], ['violet', 10, 10]],
  liquid: [['grass', 11, 10], ['tomato', 11, 9], ['teal', 11, 9]],
  fluent: [['indigo', 9, 9], ['ember', 11, 8], ['violet', 9, 9]],
  brutal: [['orange', 10, 9], ['teal', 10, 9], ['tomato', 11, 9]],
  filigrane: [['violet', 9, 8], ['teal', 10, 10], ['tomato', 9, 8]],
  terminal: [['grass', 10, 10], ['violet', 9, 8], ['orange', 10, 8]],
  pixel: [['blue', 10, 10], ['tomato', 9, 9], ['indigo', 10, 10]],
  tactile: [['indigo', 10, 10], ['orange', 11, 9], ['violet', 9, 10]],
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
