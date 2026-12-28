/**
 * Charts that the server renders complete and the theme styles.
 *
 * The other entries have one component for each question about data: `OverTime`, `Trend`, `Share`,
 * `Goal`, `Hours`, `Days`, `Cohort`, `Funnel`, `Ranking`, `Spread`, `Compare` and `Rows`, and the
 * plots `Scatter`, `Radar`, `Flow`, `Swarm` and `Spans`. This entry has the parts below them:
 * `createChart` composes a chart from marks, `createMark` makes a mark of an app, and
 * `ChartProvider` gives every chart of an app its settings.
 *
 * @example
 * ```tsx
 * import { createChart } from '@netscript/charts';
 *
 * interface Day {
 *   day: Date;
 *   invitations: number;
 *   declined: number;
 * }
 * const Sent = createChart<Day>();
 *
 * export const Invitations = (props: { days: Day[] }) => (
 *   <Sent.Root data={props.days} x='day' title='Invitations' timeZone='Europe/Zurich'>
 *     <Sent.Area y='invitations' label='Sent' />
 *     <Sent.Line y='declined' label='Declined' tone='quiet' dash />
 *   </Sent.Root>
 * );
 * ```
 *
 * @module
 */
export { type ChartParts, createChart, useChartLink } from './src/axis/create-chart.ts';
export { type ChartMark, createMark, type MarkContext } from './src/axis/create-mark.ts';
export {
  ChartProvider,
  type ChartProviderProps,
  ChartScope,
} from './src/runtime/chart-provider.tsx';
export type { ChartContent, MarkStyle } from './src/domain/content.ts';
export type {
  AreaProps,
  BarProps,
  LineProps,
  NoteProps,
  RuleProps,
  SeriesProps,
  Tone,
  TotalProps,
} from './src/domain/marks.ts';
export type { ChartMessages } from './src/domain/messages.ts';
export type {
  CHART_QUESTIONS,
  CHART_SETTINGS,
  ChartQuestion,
  ChartSetting,
  ChartSettings,
  FormOf,
} from './src/domain/questions.ts';
export type {
  ChartProps,
  ChartStatus,
  ReadoutPoint,
  ReadoutRow,
  RootProps,
} from './src/domain/root.ts';
export type {
  Amount,
  DayColumn,
  NameColumn,
  NumberColumn,
  Position,
  PositionColumn,
  RowAmount,
  RowDay,
  RowName,
} from './src/domain/rows.ts';
export type { ChartEvent, ChartLink, ChartState } from './src/domain/state.ts';
