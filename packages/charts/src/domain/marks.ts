import type { ChartContent } from './content.ts';
import type { ChartSetting } from './questions.ts';
import type { NumberColumn, Position } from './rows.ts';

/**
 * A colour of the theme: a number from 1 to 8, or `quiet` for a series in the background.
 *
 * @example
 * ```ts
 * import type { Tone } from '@netscript/charts';
 *
 * const past: Tone = 'quiet';
 * ```
 */
export type Tone = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 'quiet';

/**
 * What lines, areas and bars have in common.
 *
 * @example
 * ```ts
 * import type { SeriesProps } from '@netscript/charts';
 *
 * const sent: SeriesProps<{ invitations: number }> = { y: 'invitations', label: 'Sent' };
 * ```
 */
export interface SeriesProps<Row> {
  /** The column with the values. */
  readonly y: NumberColumn<Row>;
  /** The name in the legend, the readout and the table. */
  readonly label: string;
  /** The colour. Without it, each series takes the next number. */
  readonly tone?: Tone;
  /** Shows the series in the legend, the readout and the table. True by default. */
  readonly listed?: boolean;
}

/**
 * The properties of a line.
 *
 * @example
 * ```ts
 * import type { LineProps } from '@netscript/charts';
 *
 * const before: LineProps<{ yearBefore: number }> = {
 *   y: 'yearBefore',
 *   label: 'Year before',
 *   tone: 'quiet',
 *   dash: true,
 * };
 * ```
 */
export interface LineProps<Row> extends SeriesProps<Row> {
  /** How the line connects its points. The setting of the theme applies without it. */
  readonly curve?: ChartSetting<'curve'>;
  /** Draws a dashed line. */
  readonly dash?: boolean;
}

/**
 * The properties of an area.
 *
 * @example
 * ```ts
 * import type { AreaProps } from '@netscript/charts';
 *
 * const load: AreaProps<{ load: number }> = { y: 'load', label: 'Load', base: 80 };
 * ```
 */
export interface AreaProps<Row> extends LineProps<Row> {
  /** Fills towards this value instead of zero. The parts above and below it look different. */
  readonly base?: number;
  /** Makes a part of the axis stand out, from one position to another. */
  readonly middle?: readonly [from: Position, to: Position];
  /** Runs out towards both ends of the axis, for values that were counted in steps. */
  readonly open?: boolean;
  /** Draws the shape on both sides of a centre line. */
  readonly mirror?: boolean;
}

/**
 * The properties of bars.
 *
 * @example
 * ```ts
 * import type { BarProps } from '@netscript/charts';
 *
 * const sent: BarProps<{ invitations: number }> = {
 *   y: 'invitations',
 *   label: 'Sent',
 *   focus: 'peak',
 *   values: 'peak',
 * };
 * ```
 */
export interface BarProps<Row> extends SeriesProps<Row> {
  /** Shows the room up to the top of the scale behind each bar. */
  readonly track?: boolean;
  /** Keeps these bars strong and the other ones quiet. */
  readonly focus?: 'peak' | 'last' | ((row: Row) => boolean);
  /** Draws a short line at an earlier value of the same measure. */
  readonly before?: { readonly y: NumberColumn<Row>; readonly label: string };
  /** Keeps the part above this value strong and the part below it quiet. */
  readonly split?: number;
  /** The shape of a bar. `bar` by default. */
  readonly shape?: 'bar' | 'slim' | 'pill';
  /**
   * Draws dots in place of a bar. One dot stands for this many, and the last one is cut to the part
   * that is left. A series with a negative value has bars, because dots only show amounts.
   */
  readonly units?: number;
  /**
   * Writes the value above every bar, or above the highest one. The last bar of a stack has the sum.
   * A chart that is too narrow for every value shows none, and the table has all of them.
   */
  readonly values?: 'all' | 'peak';
}

/**
 * A straight line at one value of an axis: a goal, a limit or a median.
 *
 * @example
 * ```ts
 * import type { RuleProps } from '@netscript/charts';
 *
 * const goal: RuleProps = { y: 400, label: 'Goal 400' };
 * ```
 */
export interface RuleProps {
  /** A value of the vertical axis. */
  readonly y?: number;
  /** A position of the horizontal axis. */
  readonly x?: Position;
  /** The text. For `y`, it stands in the legend, and for `x`, above the plot. */
  readonly label: string;
}

/**
 * A text above the plot, with a thin line at one position of the horizontal axis.
 *
 * @example
 * ```ts
 * import type { NoteProps } from '@netscript/charts';
 *
 * const note: NoteProps = { x: new Date('2026-05-12'), children: 'New plan' };
 * ```
 */
export interface NoteProps {
  /** The position of the text. */
  readonly x: Position;
  /** The text. */
  readonly children: ChartContent;
}

/**
 * The number in the heading. The chart computes it from the rows that it shows.
 *
 * @example
 * ```ts
 * import type { TotalProps } from '@netscript/charts';
 *
 * const total: TotalProps<{ signUps: number; yearBefore: number }> = {
 *   y: 'signUps',
 *   versus: 'yearBefore',
 *   label: 'on the year before',
 * };
 * ```
 */
export interface TotalProps<Row> {
  /** The column to add up. Without it, the total covers every series that shows. */
  readonly y?: NumberColumn<Row>;
  /** `sum` adds the visible rows, `last` takes the last one. `sum` by default. */
  readonly of?: 'sum' | 'last';
  /** A column to compare with. The heading then shows the change. */
  readonly versus?: NumberColumn<Row>;
  /** The text after the number. */
  readonly label?: string;
}

/**
 * The gap between two lines of the same chart.
 *
 * @example
 * ```ts
 * import type { BetweenProps } from '@netscript/charts/marks';
 *
 * const gap: BetweenProps<{ signUps: number; yearBefore: number }> = {
 *   y: 'signUps',
 *   than: 'yearBefore',
 * };
 * ```
 */
export interface BetweenProps<Row> {
  /** The column of the first line. */
  readonly y: NumberColumn<Row>;
  /** The column of the second line. The gap looks different where the first line is lower. */
  readonly than: NumberColumn<Row>;
  /** The name of the gap in the legend. Without it, the legend only has the two lines. */
  readonly label?: string;
}

/**
 * Names for groups of rows under the axis, such as the weeks of a month. A name or a total without
 * enough room is left out, and the table has both.
 *
 * @example
 * ```ts
 * import type { GroupsProps } from '@netscript/charts/marks';
 *
 * const weeks: GroupsProps<{ week: number; invitations: number }> = {
 *   by: (row) => String(row.week),
 *   label: (rows) => `Week ${rows[0].week}`,
 *   total: 'invitations',
 * };
 * ```
 */
export interface GroupsProps<Row> {
  /** The group of a row. Rows of one group follow each other. */
  readonly by: (row: Row) => string;
  /** The name of a group from its rows in view. The result of `by` applies without it. */
  readonly label?: (rows: readonly Row[]) => string;
  /** A shorter name for a group with little room. */
  readonly short?: (rows: readonly Row[]) => string;
  /** A column whose sum stands above the name. It covers the rows in view, as the heading does. */
  readonly total?: NumberColumn<Row>;
}

/**
 * A second measure below the chart, as a row of small bars with their own scale.
 *
 * @example
 * ```ts
 * import type { StripProps } from '@netscript/charts/marks';
 *
 * const failed: StripProps<{ failed: number }> = { y: 'failed', label: 'Failed' };
 * ```
 */
export interface StripProps<Row> {
  /** The column with the values. */
  readonly y: NumberColumn<Row>;
  /** The text above the bars, and the name in the readout and the table. */
  readonly label: string;
  /** Keeps these bars strong and the other ones quiet. */
  readonly focus?: (row: Row) => boolean;
}

/**
 * The whole axis in small, with two sliders that choose the visible part.
 *
 * @example
 * ```ts
 * import type { BrushProps } from '@netscript/charts/marks';
 *
 * const overview: BrushProps<{ invitations: number }> = { y: 'invitations' };
 * ```
 */
export interface BrushProps<Row> {
  /** The column that the overview draws. */
  readonly y: NumberColumn<Row>;
}
