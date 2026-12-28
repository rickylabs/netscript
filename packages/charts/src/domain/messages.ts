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
  /** A sentence below a spread of dots. Placeholders: `{label}` and `{count}`. */
  readonly dotUnit: string;
  /** A sentence below a curve whose middle half is stronger. Placeholders: `{from}` and `{to}`. */
  readonly stronger: string;
  /** A sentence below a spread with stronger columns. Placeholders: `{share}` and `{range}`. */
  readonly strongerColumns: string;
  /** A sentence below a curve without the last step. Placeholders: `{value}` and `{count}`. */
  readonly notDrawn: string;
  /** A sentence below a spread whose last column has no end. Placeholder: `{value}`. */
  readonly lastColumn: string;
  /** Label at the place of a goal. */
  readonly goal: string;
  /** The goal after the part that is reached. Placeholder: `{goal}`. */
  readonly ofGoal: string;
  /** A goal that is read aloud. Placeholders: `{percent}`, `{value}` and `{goal}`. */
  readonly reached: string;
  /** Name of the line of values on the way to a goal. */
  readonly soFar: string;
  /** Name of the line that reaches a goal in equal steps. */
  readonly evenPace: string;
  /** Name of the earlier one of two moments. */
  readonly before: string;
  /** Name of the later one of two moments. */
  readonly now: string;
  /** Column of a ranking with the change between two moments. */
  readonly change: string;
  /** The row with the sums below a ranking. An empty text leaves it out. Placeholder: `{count}`. */
  readonly all: string;
  /** Below the table of a scatter plot. Placeholders: `{shown}` and `{total}`. */
  readonly pointLimit: string;
  /** Heading of the sums of the columns in `Hours`. */
  readonly byColumn: string;
  /** Heading of the sums of the rows in `Hours`. */
  readonly byRow: string;
  /** Heading of the highest values in `Hours`. */
  readonly busiest: string;
  /** Which row of `Hours` is which ring of a clock. Placeholders: `{first}` and `{last}`. */
  readonly rings: string;
  /** Column of the table with the measures of `Radar`. */
  readonly measure: string;
  /** One band of `Flow`, read aloud. Placeholders: `{from}`, `{to}` and `{value}`. */
  readonly link: string;
  /**
   * One group of `Swarm`, read aloud. Placeholders: `{count}`, `{low}`, `{high}` and `{median}`.
   */
  readonly group: string;
  /** The label of the present day in `Spans`. */
  readonly today: string;
  /** The days of one row of `Spans`, read aloud. Placeholders: `{from}` and `{to}`. */
  readonly span: string;
  /** Read aloud after the days of a row of `Spans` that ended before the present day. */
  readonly late: string;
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
  | 'stronger'
  | 'strongerColumns'
  | 'notDrawn'
  | 'lastColumn'
>;

/** The texts of the states that a chart without data shows. */
export type StateMessages = Pick<ChartMessages, 'loading' | 'empty' | 'unavailable' | 'partial'>;

/** The texts that only a goal has. */
export type GoalMessages = Pick<
  ChartMessages,
  'goal' | 'ofGoal' | 'reached' | 'soFar' | 'evenPace'
>;

/** The texts that only a ranking has. */
export type RankingMessages = Pick<ChartMessages, 'name' | 'before' | 'now' | 'change' | 'all'>;

/** The texts that only a scatter plot has. */
export type ScatterMessages = Pick<
  ChartMessages,
  'name' | 'table' | 'missing' | 'values' | 'pointLimit'
>;

/** The texts of the table below a drawing. */
export type TableMessages = Pick<ChartMessages, 'name' | 'table' | 'missing'>;

/** The texts that only `Hours` has. */
export type HoursMessages =
  & TableMessages
  & Pick<ChartMessages, 'total' | 'byColumn' | 'byRow' | 'busiest' | 'rings'>;

/** The texts of every chart with axes. */
export type AxisMessages = Omit<
  ChartMessages,
  | keyof SpreadMessages
  | keyof GoalMessages
  | Exclude<keyof RankingMessages, 'name'>
  | 'pointLimit'
  | 'byColumn'
  | 'byRow'
  | 'busiest'
  | 'rings'
  | 'measure'
  | 'link'
  | 'group'
  | 'today'
  | 'span'
  | 'late'
>;

/** The English texts of the states. A chart without an axis loads no other text of one with axes. */
export const STATES_ENGLISH: StateMessages = {
  loading: 'Loading',
  empty: 'No data yet',
  unavailable: 'The data could not be loaded. Reload the page to try again.',
  partial: 'Some data is missing',
};

/** The English texts of every chart with axes. */
export const ENGLISH: AxisMessages = {
  ...STATES_ENGLISH,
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
  dotUnit: '{label} per mark: {count}.',
  stronger: 'The stronger part is the middle half: {from} to {to}.',
  strongerColumns: 'The stronger part has {share} of all values: {range}.',
  notDrawn: 'Values of {value} or more that are not drawn: {count}.',
  lastColumn: 'The last column counts all values of {value} or more.',
};

/** The English texts of a goal. */
export const GOAL_ENGLISH: GoalMessages = {
  goal: 'Goal',
  ofGoal: 'of {goal}',
  reached: '{percent} of the goal, {value} of {goal}',
  soFar: 'So far',
  evenPace: 'Even pace',
};

// A build only leaves out an object that nobody uses when it has no spread.
const NAME = 'Name';
const TOTAL = 'Total';
const TABLE = 'Values as a table';
const MISSING = 'no value';

/** The English names of two moments. */
export const COMPARE_ENGLISH: Pick<ChartMessages, 'before' | 'now'> = {
  before: 'Before',
  now: 'Now',
};

/** The English texts of a ranking. */
export const RANKING_ENGLISH: RankingMessages = {
  name: NAME,
  before: 'Before',
  now: 'Now',
  change: 'Change',
  all: 'All {count}',
};

/** The English texts of the table below a drawing. */
export const TABLE_ENGLISH: TableMessages = {
  name: NAME,
  table: TABLE,
  missing: MISSING,
};

/** The English texts of `Rows`. */
export const ROWS_ENGLISH: TableMessages & Pick<ChartMessages, 'total'> = {
  name: NAME,
  table: TABLE,
  missing: MISSING,
  total: TOTAL,
};

/** The English texts of `Radar`. */
export const RADAR_ENGLISH: Pick<ChartMessages, 'measure' | 'missing'> = {
  measure: 'Measure',
  missing: MISSING,
};

/** The English texts of `Flow`. */
export const FLOW_ENGLISH: Pick<ChartMessages, 'link' | 'missing'> = {
  link: '{from} to {to}: {value}',
  missing: MISSING,
};

/** The English texts of `Swarm`. */
export const SWARM_ENGLISH: Pick<ChartMessages, 'median' | 'group'> = {
  median: 'Median',
  group: '{count} values from {low} to {high}, median {median}',
};

/** The English texts of `Spans`. */
export const SPANS_ENGLISH: Pick<ChartMessages, 'today' | 'span' | 'late'> = {
  today: 'Today',
  span: '{from} to {to}',
  late: 'late',
};

/** The English texts of `Hours`. */
export const HOURS_ENGLISH: HoursMessages = {
  name: NAME,
  table: TABLE,
  missing: MISSING,
  total: TOTAL,
  byColumn: 'By hour',
  byRow: 'By day',
  busiest: 'Busiest',
  rings: '{first} inside, {last} outside',
};

/** The English texts of a scatter plot. */
export const SCATTER_ENGLISH: ScatterMessages = {
  name: NAME,
  table: TABLE,
  missing: MISSING,
  values: '{title}, values',
  pointLimit: 'The first {shown} of {total} rows',
};

/** Put values into the placeholders of a text. */
export function fill(text: string, values: Readonly<Record<string, string>>): string {
  return text.replace(
    /\{(\w+)\}/g,
    (whole, name: string) => Object.hasOwn(values, name) ? values[name] : whole,
  );
}
