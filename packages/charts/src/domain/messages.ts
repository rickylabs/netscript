/**
 * The texts of the package. A placeholder in braces is replaced, for example `{date}`.
 *
 * @example
 * ```ts
 * import type { ChartMessages } from '@netscript/charts';
 *
 * const german: Partial<ChartMessages> = {
 *   loading: 'Wird geladen',
 *   changeSince: 'Änderung seit {date}',
 * };
 * ```
 */
export interface ChartMessages {
  /** Status of a chart whose data is on the way. */
  readonly loading: string;
  /** Status of a chart without data. */
  readonly empty: string;
  /** Status of a chart whose data could not be read. */
  readonly unavailable: string;
  /** Status of a chart that shows a part of its data. */
  readonly partial: string;
  /** Opens the table of the values. */
  readonly table: string;
  /** Below the table. Placeholders: `{shown}` and `{total}`. */
  readonly tableLimit: string;
  /** Column of the table with moments. */
  readonly time: string;
  /** Column of the table with days. */
  readonly date: string;
  /** Column of the table with names or numbers. */
  readonly name: string;
  /** The sum of a stack. */
  readonly total: string;
  /** The sum of a group in the table. Placeholder: `{name}`. */
  readonly totalOf: string;
  /** Read aloud in place of a missing value. */
  readonly missing: string;
  /** Name of the control that reads the values with the keyboard. Placeholder: `{title}`. */
  readonly values: string;
  /** Stops a live chart. */
  readonly pause: string;
  /** Continues a live chart. */
  readonly resume: string;
  /** Below a pinned value. */
  readonly pinned: string;
  /** Below two compared values. Placeholder: `{date}`. */
  readonly changeSince: string;
  /** A change that is read aloud. Placeholders: `{change}` and `{date}`. */
  readonly changeOf: string;
  /** Name of the slider for the start of the visible part. */
  readonly firstValue: string;
  /** Name of the slider for the end of the visible part. */
  readonly lastValue: string;
  /** Label at the median of a spread. */
  readonly median: string;
  /** Text after the median in the heading. */
  readonly medianNote: string;
  /** The middle half of a spread. Placeholders: `{from}` and `{to}`. */
  readonly half: string;
  /** The middle 80 percent of a spread. Placeholders: `{from}` and `{to}`. */
  readonly mostValues: string;
  /** Column of the table with the steps of a spread. */
  readonly range: string;
  /** One step of a spread. Placeholders: `{from}` and `{to}`. */
  readonly step: string;
  /** The last step of a spread, when it has no end. Placeholder: `{value}`. */
  readonly lastStep: string;
  /** Below a spread of dots. Placeholders: `{label}` and `{count}`. */
  readonly dotUnit: string;
  /** Below a curve that ends before the last step. Placeholders: `{value}` and `{count}`. */
  readonly notDrawn: string;
  /** Below a spread whose last column has no end. Placeholder: `{value}`. */
  readonly lastColumn: string;
}

/** The texts that only a spread has. */
export type SpreadMessages = Pick<
  ChartMessages,
  | 'median'
  | 'medianNote'
  | 'half'
  | 'mostValues'
  | 'range'
  | 'step'
  | 'lastStep'
  | 'dotUnit'
  | 'notDrawn'
  | 'lastColumn'
>;

/** The texts of every chart with axes. */
export type AxisMessages = Omit<ChartMessages, keyof SpreadMessages>;

/** The English texts of every chart with axes. */
export const ENGLISH: AxisMessages = {
  loading: 'Loading',
  empty: 'No data yet',
  unavailable: 'The data could not be loaded. Reload the page to try again.',
  partial: 'Some data is missing',
  table: 'Values as a table',
  tableLimit: 'The first {shown} of {total} rows. Show a shorter period to see the others.',
  time: 'Time',
  date: 'Date',
  name: 'Name',
  total: 'Total',
  totalOf: 'Total of {name}',
  missing: 'no value',
  values: '{title}, values',
  pause: 'Pause',
  resume: 'Resume',
  pinned: 'Pinned. Point at another value to compare. Escape releases it.',
  changeSince: 'Change since {date}',
  changeOf: '{change} since {date}',
  firstValue: 'First value',
  lastValue: 'Last value',
};

/** The English texts of a spread. A page without one does not load them. */
export const SPREAD_ENGLISH: SpreadMessages = {
  median: 'Median',
  medianNote: 'median',
  half: 'Half: {from}–{to}',
  mostValues: '8 of 10: {from}–{to}',
  range: 'Range',
  step: '{from} to {to}',
  lastStep: '{value} or more',
  dotUnit: '{label}: one dot stands for {count}',
  notDrawn: 'Values of {value} or more that are not drawn: {count}',
  lastColumn: 'The last column counts all values of {value} or more',
};

/** Put values into the placeholders of a text. */
export function fill(text: string, values: Readonly<Record<string, string>>): string {
  return text.replace(
    /\{(\w+)\}/g,
    (whole, name: string) => Object.hasOwn(values, name) ? values[name] : whole,
  );
}
