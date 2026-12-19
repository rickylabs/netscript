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
  /** Label of the middle of a spread. Placeholder: `{value}`. */
  readonly median: string;
  /** Text beside the middle of a spread. */
  readonly inTheMiddle: string;
  /** The middle half of a spread. Placeholders: `{from}` and `{to}`. */
  readonly half: string;
  /** The middle 80 percent of a spread. Placeholders: `{from}` and `{to}`. */
  readonly mostValues: string;
  /** One step of a spread. Placeholders: `{from}` and `{to}`. */
  readonly step: string;
  /** The last step of a spread, when it has no end. Placeholder: `{value}`. */
  readonly over: string;
  /** Column of the table with the steps of a spread. */
  readonly from: string;
  /** Below a spread of dots. Placeholders: `{count}` and `{label}`. */
  readonly dotUnit: string;
  /** Below a spread that counts more values than it draws. Placeholders: `{count}`, `{value}`. */
  readonly moreOver: string;
  /** Below a spread whose last bar has no end. Placeholder: `{value}`. */
  readonly lastBar: string;
}

/** The texts that only a spread has. */
export type SpreadMessages = Pick<
  ChartMessages,
  | 'median'
  | 'inTheMiddle'
  | 'half'
  | 'mostValues'
  | 'step'
  | 'over'
  | 'from'
  | 'dotUnit'
  | 'moreOver'
  | 'lastBar'
>;

/** The texts of every chart with axes. */
export type AxisMessages = Omit<ChartMessages, keyof SpreadMessages>;

/** The English texts of every chart with axes. */
export const ENGLISH: AxisMessages = {
  loading: 'Loading',
  empty: 'No data yet',
  unavailable: 'The data could not be loaded. Reload the page to try again.',
  partial: 'Some data is still missing',
  table: 'Values as a table',
  tableLimit: 'The first {shown} of {total} rows. Show a shorter period to see the others.',
  time: 'Time',
  date: 'Date',
  name: 'Name',
  total: 'Total',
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
  median: 'Median {value}',
  inTheMiddle: 'in the middle',
  half: 'Half: {from}–{to}',
  mostValues: '8 of 10: {from}–{to}',
  step: '{from} to {to}',
  over: 'Over {value}',
  from: 'From',
  dotUnit: 'One dot: {count} {label}',
  moreOver: '{count} more over {value}',
  lastBar: 'The last bar counts everything over {value}',
};

/** Put values into the placeholders of a text. */
export function fill(text: string, values: Readonly<Record<string, string>>): string {
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => values[name] ?? whole);
}
