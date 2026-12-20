/**
 * Every question a chart answers, with its forms. The first form is the default.
 *
 * The list is data without Preact, so a command, a test or a page of settings can read it.
 *
 * @example
 * ```ts
 * import { CHART_QUESTIONS } from '@netscript/charts/questions';
 *
 * const defaultForm = CHART_QUESTIONS.time[0];
 * ```
 */
export const CHART_QUESTIONS = {
  /** How does it change over time? */
  time: [
    'area',
    'pair',
    'line',
    'bars',
    'slim',
    'diff',
    'stack',
    'brush',
    'weeks',
    'pills',
    'limit',
    'level',
  ],
  /** Up or down? A small chart beside a number. `fit` keeps the form that suits the number. */
  trend: ['fit', 'line', 'bars', 'area', 'ruler', 'meter', 'none'],
  /** What is it made of? */
  share: ['ring', 'arc', 'bar', 'thin', 'blocks', 'waffle', 'columns', 'bubbles', 'map'],
  /** How close is the goal? */
  goal: ['arc', 'ring', 'bar', 'ruler', 'waffle', 'dial', 'figure', 'pace'],
  /** When does it happen? */
  hours: ['cells', 'dots', 'waves', 'profile', 'sheet', 'clock'],
  /** What happened on each day? */
  days: ['month', 'strip'],
  /** Who comes back? */
  cohort: ['cells', 'dots', 'lines', 'bars', 'table', 'units'],
  /** Where do people leave? */
  funnel: ['steps', 'flow', 'bars', 'center', 'lost', 'rings'],
  /** Which is first? */
  ranking: ['bars', 'line', 'range', 'bump', 'trends', 'table', 'numbers', 'units', 'rings'],
  /** How far apart are the values? */
  spread: ['bars', 'dots', 'curve', 'bands', 'mirror'],
  /** What changed between two moments? */
  compare: ['range', 'pairs', 'bars', 'columns', 'waterfall', 'slope', 'change'],
  /** What is each row made of? */
  rows: ['stack', 'share', 'steps'],
} as const;

/**
 * The settings of a theme and their values. The first value is the default.
 *
 * Only CSS reads `marks`, `axis`, `grid` and `readout`. `curve` and `highlight` change the HTML.
 *
 * @example
 * ```ts
 * import { CHART_SETTINGS } from '@netscript/charts/questions';
 *
 * const fills = CHART_SETTINGS.marks;
 * ```
 */
export const CHART_SETTINGS = {
  /** How a mark is filled. */
  marks: ['solid', 'soft', 'ticks', 'squares', 'hatch', 'outline'],
  /** Where the labels of the value axis stand. `inside` puts them on the lines of the grid. */
  axis: ['left', 'right', 'inside', 'none'],
  /** The lines behind the marks. */
  grid: ['lines', 'dashed', 'dots', 'none'],
  /** How the value under the pointer is shown. */
  readout: ['card', 'dark', 'flag', 'note', 'cross'],
  /** How a line connects its points. */
  curve: ['smooth', 'straight', 'step'],
  /**
   * `peak` keeps only the highest bar strong in the form `bars`. The forms `weeks`, `pills` and
   * `level` always do that, because their bars carry more than the value.
   */
  highlight: ['none', 'peak'],
} as const;

/**
 * The key of a question in {@link CHART_QUESTIONS}.
 *
 * @example
 * ```ts
 * import type { ChartQuestion } from '@netscript/charts/questions';
 *
 * const question: ChartQuestion = 'time';
 * ```
 */
export type ChartQuestion = keyof typeof CHART_QUESTIONS;

/**
 * The names of the forms of one question.
 *
 * @example
 * ```ts
 * import type { FormOf } from '@netscript/charts/questions';
 *
 * const form: FormOf<'time'> = 'bars';
 * ```
 */
export type FormOf<Question extends ChartQuestion> = typeof CHART_QUESTIONS[Question][number];

/**
 * The values of one setting of a theme.
 *
 * @example
 * ```ts
 * import type { ChartSetting } from '@netscript/charts/questions';
 *
 * const marks: ChartSetting<'marks'> = 'hatch';
 * ```
 */
export type ChartSetting<Name extends keyof typeof CHART_SETTINGS> =
  typeof CHART_SETTINGS[Name][number];

/**
 * The chart settings of a theme. Every setting can be left out.
 *
 * @example
 * ```ts
 * import type { ChartSettings } from '@netscript/charts/questions';
 *
 * export const charts = {
 *   marks: 'ticks',
 *   axis: 'none',
 *   forms: { time: 'weeks' },
 * } satisfies ChartSettings;
 * ```
 */
export interface ChartSettings {
  /** How a mark is filled. */
  readonly marks?: ChartSetting<'marks'>;
  /** Where the labels of the value axis stand. */
  readonly axis?: ChartSetting<'axis'>;
  /** The lines behind the marks. */
  readonly grid?: ChartSetting<'grid'>;
  /** How the value under the pointer is shown. */
  readonly readout?: ChartSetting<'readout'>;
  /** How a line connects its points. */
  readonly curve?: ChartSetting<'curve'>;
  /** Which bars stay strong in the form `bars`. `weeks`, `pills` and `level` keep the highest one. */
  readonly highlight?: ChartSetting<'highlight'>;
  /** The form of each question. */
  readonly forms?: { readonly [Question in ChartQuestion]?: FormOf<Question> };
}

/** How a line connects its points. */
export type Curve = ChartSetting<'curve'>;

/** Take the first name that the list knows. An unknown name falls through, so a page keeps working. */
export function firstKnown<Name extends string>(
  known: readonly Name[],
  ...wishes: readonly (string | undefined)[]
): Name {
  for (const wish of wishes) {
    const name = known.find((candidate) => candidate === wish);
    if (name !== undefined) return name;
  }
  return known[0];
}
