/**
 * The questions that charts answer, the settings of a theme and the state machine of a reader.
 *
 * This entry point contains data and plain functions. It does not import Preact.
 *
 * @example
 * ```ts
 * import { CHART_QUESTIONS, CHART_SETTINGS } from '@netscript/charts/questions';
 *
 * for (const [question, forms] of Object.entries(CHART_QUESTIONS)) {
 *   console.log(question, forms[0]);
 * }
 * console.log(CHART_SETTINGS.marks);
 * ```
 *
 * @module
 */
export {
  CHART_QUESTIONS,
  CHART_SETTINGS,
  type ChartQuestion,
  type ChartSetting,
  type ChartSettings,
  type FormOf,
} from './questions.ts';
export {
  type ChartEvent,
  type ChartLink,
  type ChartState,
  createChartLink,
  nextChartState,
} from './state.ts';
