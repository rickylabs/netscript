import { useState } from 'preact/hooks';
import type { ChartContent } from '../domain/content.ts';
import type {
  AreaProps,
  BarProps,
  LineProps,
  NoteProps,
  RuleProps,
  TotalProps,
} from '../domain/marks.ts';
import type { ReadoutPoint, RootProps } from '../domain/root.ts';
import type { LooseRow } from '../domain/rows.ts';
import { type ChartLink, createChartLink } from '../domain/state.ts';
import { type ChartMark, defineMark, outsideOfChart } from './create-mark.ts';
import { NoteText, RuleLine } from './marks/lines.tsx';
import { Root } from './root.tsx';

/**
 * The parts of a chart for one type of row. The type checks every column name.
 *
 * @example
 * ```tsx
 * import { type ChartParts, createChart } from '@netscript/charts';
 *
 * interface Day {
 *   day: Date;
 *   invitations: number;
 * }
 * const Sent: ChartParts<Day> = createChart<Day>();
 * ```
 */
export interface ChartParts<Row> {
  /** The chart itself. It holds the marks. */
  readonly Root: ChartMark<RootProps<Row>>;
  /** A filled shape from a line down to the base. */
  readonly Area: ChartMark<AreaProps<Row>>;
  /** A line. */
  readonly Line: ChartMark<LineProps<Row>>;
  /** One bar for each row. */
  readonly Bar: ChartMark<BarProps<Row>>;
  /** Puts bars or areas on top of each other. */
  readonly Stack: ChartMark<{ readonly children: ChartContent }>;
  /** Puts bars beside each other. */
  readonly Group: ChartMark<{ readonly children: ChartContent }>;
  /** A straight line at one value of an axis. */
  readonly Rule: ChartMark<RuleProps>;
  /** A text at one position of the horizontal axis. */
  readonly Note: ChartMark<NoteProps>;
  /** The number in the heading, computed from the visible rows. */
  readonly Total: ChartMark<TotalProps<Row>>;
  /** Replaces the content of the box beside the pointer. */
  readonly Readout: ChartMark<{
    readonly children: (point: ReadoutPoint<Row>) => ChartContent;
  }>;
}

function Area(_props: AreaProps<LooseRow>): ChartContent {
  return outsideOfChart('Area');
}
function Line(_props: LineProps<LooseRow>): ChartContent {
  return outsideOfChart('Line');
}
function Bar(_props: BarProps<LooseRow>): ChartContent {
  return outsideOfChart('Bar');
}
function Stack(_props: { readonly children: ChartContent }): ChartContent {
  return outsideOfChart('Stack');
}
function Group(_props: { readonly children: ChartContent }): ChartContent {
  return outsideOfChart('Group');
}
function Rule(_props: RuleProps): ChartContent {
  return outsideOfChart('Rule');
}
function Note(_props: NoteProps): ChartContent {
  return outsideOfChart('Note');
}
function Total(_props: TotalProps<LooseRow>): ChartContent {
  return outsideOfChart('Total');
}
function Readout(
  _props: { readonly children: (point: ReadoutPoint<LooseRow>) => ChartContent },
): ChartContent {
  return outsideOfChart('Readout');
}
defineMark(Area, 'area');
defineMark(Line, 'line');
defineMark(Bar, 'bar');
defineMark(Stack, 'stack');
defineMark(Group, 'group');
defineMark(Rule, 'rule', RuleLine);
defineMark(Note, 'note', NoteText);
defineMark(Total, 'total');
defineMark(Readout, 'readout');

// The type of a row only exists for TypeScript, so every chart has the same parts.
const parts: object = {
  Root,
  Area,
  Line,
  Bar,
  Stack,
  Group,
  Rule,
  Note,
  Total,
  Readout,
} satisfies ChartParts<LooseRow>;

/**
 * Create the parts of a chart for one type of row.
 *
 * @example
 * ```tsx
 * import { createChart } from '@netscript/charts';
 *
 * interface Day {
 *   day: Date;
 *   invitations: number;
 *   yearBefore: number;
 * }
 * const Sent = createChart<Day>();
 *
 * export const Chart = (props: { days: Day[] }) => (
 *   <Sent.Root data={props.days} x='day' title='Invitations' timeZone='Europe/Zurich'>
 *     <Sent.Total y='invitations' versus='yearBefore' label='on the year before' />
 *     <Sent.Area y='invitations' label='This year' />
 *     <Sent.Line y='yearBefore' label='Year before' tone='quiet' dash />
 *     <Sent.Rule y={40} label='Goal 40' />
 *   </Sent.Root>
 * );
 * ```
 *
 * @returns The chart and its marks.
 */
export function createChart<Row extends object>(): ChartParts<Row> {
  return parts as ChartParts<Row>;
}

/**
 * Connect charts, so that they mark the same position. A chart with other rows marks the nearest.
 *
 * @example
 * ```tsx
 * import { createChart, useChartLink } from '@netscript/charts';
 *
 * interface Minute {
 *   at: Date;
 *   requests: number;
 *   duration: number;
 * }
 * const Traffic = createChart<Minute>();
 *
 * export function Server(props: { rows: Minute[] }) {
 *   const link = useChartLink();
 *   return (
 *     <>
 *       <Traffic.Root data={props.rows} x='at' link={link} title='Requests'>
 *         <Traffic.Bar y='requests' label='Requests' />
 *       </Traffic.Root>
 *       <Traffic.Root data={props.rows} x='at' link={link} title='Response time'>
 *         <Traffic.Line y='duration' label='Milliseconds' />
 *       </Traffic.Root>
 *     </>
 *   );
 * }
 * ```
 *
 * @returns The state that the charts share. Pass it to the `link` property of each chart.
 */
export function useChartLink(): ChartLink {
  return useState(createChartLink)[0];
}
