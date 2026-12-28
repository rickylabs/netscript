import type { ChartContent } from './content.ts';
import type { ChartMessages } from './messages.ts';
import type { ChartSetting } from './questions.ts';
import type { NumberColumn, Position, PositionColumn } from './rows.ts';
import type { ChartLink } from './state.ts';

/**
 * The state of the data. The chart keeps its size in all of them.
 *
 * @example
 * ```ts
 * import type { ChartStatus } from '@netscript/charts';
 *
 * const status: ChartStatus = 'loading';
 * ```
 */
export type ChartStatus = 'ready' | 'loading' | 'empty' | 'unavailable' | 'partial';

/**
 * The properties that every chart has.
 *
 * @example
 * ```ts
 * import type { ChartProps } from '@netscript/charts';
 *
 * const heading: ChartProps = {
 *   title: 'Invitations',
 *   description: 'Sent each day',
 *   format: { maximumFractionDigits: 0 },
 * };
 * ```
 */
export interface ChartProps {
  /** The name of the chart. Screen readers announce it. */
  readonly title: string;
  /**
   * The id of the figure, with letters, digits, `_` and `-`. Every other character becomes `-`. Two
   * charts of a page need their own ones when they have the same title, the same form and the same
   * values.
   */
  readonly id?: string;
  /** A sentence under the title. */
  readonly description?: ChartContent;
  /** The number in the heading. `false` hides the one that a chart shows by itself. */
  readonly figure?: ChartContent;
  /** The text after the number. */
  readonly note?: ChartContent;
  /** Controls beside the title. */
  readonly actions?: ChartContent;
  /** Content below the chart, such as a link to the complete data. */
  readonly footer?: ChartContent;
  /** The state of the data. Without it, a chart without values is `empty`. */
  readonly status?: ChartStatus;
  /** Replaces the text of the state. */
  readonly message?: ChartContent;
  /** The language of numbers and dates. */
  readonly locale?: string;
  /** The format of the values. */
  readonly format?: Intl.NumberFormatOptions;
  /** Replaces texts of the package in this chart. */
  readonly messages?: Partial<ChartMessages>;
}

/**
 * The properties of a chart that is made of marks.
 *
 * @example
 * ```ts
 * import type { RootProps } from '@netscript/charts';
 *
 * interface Day {
 *   day: Date;
 *   invitations: number;
 * }
 * const chart: Omit<RootProps<Day>, 'children'> = {
 *   data: [{ day: new Date('2026-05-12'), invitations: 12 }],
 *   x: 'day',
 *   title: 'Invitations',
 *   timeZone: 'Europe/Zurich',
 * };
 * ```
 */
export interface RootProps<Row> extends ChartProps {
  /** The rows. A row without a value for a column is a gap. */
  readonly data: readonly Row[];
  /** The column of the horizontal axis. */
  readonly x: PositionColumn<Row>;
  /** The column with the end of each row, for bars that cover parts of different width. */
  readonly xTo?: NumberColumn<Row>;
  /** The marks, such as `Line`, `Bar` and `Rule`. */
  readonly children: ChartContent;
  /** The part of the axis that shows. All of it by default. */
  readonly view?: readonly [from: Position, to: Position];
  /** Runs when a reader moves the overview. Without it, the chart keeps the new part itself. */
  readonly onView?: (view: readonly [from: Position, to: Position]) => void;
  /** Keeps the last milliseconds in view and moves with the clock. */
  readonly live?: number;
  /** Connects charts that mark the same position, from `useChartLink`. */
  readonly link?: ChartLink;
  /** The scale of the values. `linear` by default. */
  readonly scale?: 'linear' | 'log';
  /** `false` lets the value axis start near the lowest value. */
  readonly zero?: boolean;
  /** How lines connect their points. The setting of the theme applies without it. */
  readonly curve?: ChartSetting<'curve'>;
  /** The value that a chart marks and names before anyone points at it. */
  readonly rest?: 'peak' | 'last';
  /** The time zone in which a day, a week and a month start. `UTC` by default. */
  readonly timeZone?: string;
  /** Names a row in the readout and the table. */
  readonly name?: (row: Row) => string;
  /** The heading of the first column in the table. */
  readonly xLabel?: string;
  /** The format of numbers on the horizontal axis. */
  readonly xFormat?: Intl.NumberFormatOptions;
  /** A name for styles, written to `data-form`. */
  readonly form?: string;
}

/**
 * One line of a readout.
 *
 * @example
 * ```ts
 * import type { ReadoutRow } from '@netscript/charts';
 *
 * const row: ReadoutRow = { label: 'Sent', tone: '1', kind: 'line', text: '12' };
 * ```
 */
export interface ReadoutRow {
  /** The name of the series. */
  readonly label: string;
  /** The colour of the series. Empty for the total of a stack. */
  readonly tone: string;
  /** How the series is drawn. Empty for the total of a stack. */
  readonly kind: 'area' | 'line' | 'bar' | '';
  /** The value as text, or a dash for a gap. */
  readonly text: string;
  /** The change since the pinned position, while a reader compares. */
  readonly change?: string;
}

/**
 * The position that a reader looks at.
 *
 * @example
 * ```ts
 * import type { ReadoutPoint } from '@netscript/charts';
 *
 * function caption(point: ReadoutPoint<{ day: Date }>): string {
 *   return `${point.label}: ${point.rows.map((row) => row.text).join(', ')}`;
 * }
 * ```
 */
export interface ReadoutPoint<Row> {
  /** The row at the position. */
  readonly row: Row;
  /** The name of the position. */
  readonly label: string;
  /** Whether a reader has pinned a position. */
  readonly pinned: boolean;
  /** The pinned position, while a reader compares two of them. */
  readonly since?: { readonly row: Row; readonly label: string };
  /** The values of the series that show. */
  readonly rows: readonly ReadoutRow[];
}
