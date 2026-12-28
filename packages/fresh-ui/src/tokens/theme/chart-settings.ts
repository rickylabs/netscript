/**
 * The chart settings of a theme or an app, in the shape that `ChartProvider` of `@netscript/charts`
 * takes.
 */
export interface ChartSettings {
  /** How a mark is filled. */
  readonly marks?: 'solid' | 'soft' | 'ticks' | 'squares' | 'hatch' | 'outline';
  /** Where the labels of the value axis stand. */
  readonly axis?: 'left' | 'right' | 'inside' | 'none';
  /** The lines behind the marks. */
  readonly grid?: 'lines' | 'dashed' | 'dots' | 'none';
  /** How the value under the pointer is shown. */
  readonly readout?: 'card' | 'dark' | 'flag' | 'note' | 'cross';
  /** How a line connects its points. */
  readonly curve?: 'smooth' | 'straight' | 'step';
  /** Which bars stay strong in the form `bars`. `weeks`, `pills` and `level` keep the highest one. */
  readonly highlight?: 'none' | 'peak';
  /** One form for each question, such as `{ share: 'waffle' }`. */
  readonly forms?: {
    /** How does it change over time? */
    readonly time?:
      | 'area'
      | 'pair'
      | 'line'
      | 'bars'
      | 'slim'
      | 'diff'
      | 'stack'
      | 'brush'
      | 'weeks'
      | 'pills'
      | 'limit'
      | 'level';
    /** Up or down? A small chart beside a number. */
    readonly trend?: 'fit' | 'line' | 'bars' | 'area' | 'ruler' | 'meter' | 'none';
    /** What is it made of? */
    readonly share?:
      | 'ring'
      | 'arc'
      | 'bar'
      | 'thin'
      | 'blocks'
      | 'waffle'
      | 'columns'
      | 'bubbles'
      | 'map';
    /** How close is the goal? */
    readonly goal?: 'arc' | 'ring' | 'bar' | 'ruler' | 'waffle' | 'dial' | 'figure' | 'pace';
    /** When does it happen? */
    readonly hours?: 'cells' | 'dots' | 'waves' | 'profile' | 'sheet' | 'clock';
    /** What happened on each day? */
    readonly days?: 'month' | 'strip';
    /** Who comes back? */
    readonly cohort?: 'cells' | 'dots' | 'lines' | 'bars' | 'table' | 'units';
    /** Where do people leave? */
    readonly funnel?: 'steps' | 'flow' | 'bars' | 'center' | 'lost' | 'rings';
    /** Which is first? */
    readonly ranking?:
      | 'bars'
      | 'line'
      | 'range'
      | 'bump'
      | 'trends'
      | 'table'
      | 'numbers'
      | 'units'
      | 'rings';
    /** How far apart are the values? */
    readonly spread?: 'bars' | 'dots' | 'curve' | 'bands' | 'mirror';
    /** What changed between two moments? */
    readonly compare?: 'range' | 'pairs' | 'bars' | 'columns' | 'waterfall' | 'slope' | 'change';
    /** What is each row made of? */
    readonly rows?: 'stack' | 'share' | 'steps';
  };
}

/** Every name of a table with all its values. */
type Table<Choices> = { readonly [Key in keyof Choices]-?: readonly NonNullable<Choices[Key]>[] };

// The theme code is a wire format. Keep these values independent of the chart package,
// whose A2UI catalog depends on Fresh UI. The chart package tests both tables for parity.
const CHART_SETTINGS: Table<Omit<ChartSettings, 'forms'>> = {
  marks: ['solid', 'soft', 'ticks', 'squares', 'hatch', 'outline'],
  axis: ['left', 'right', 'inside', 'none'],
  grid: ['lines', 'dashed', 'dots', 'none'],
  readout: ['card', 'dark', 'flag', 'note', 'cross'],
  curve: ['smooth', 'straight', 'step'],
  highlight: ['none', 'peak'],
};

const CHART_QUESTIONS: Table<NonNullable<ChartSettings['forms']>> = {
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
  trend: ['fit', 'line', 'bars', 'area', 'ruler', 'meter', 'none'],
  share: ['ring', 'arc', 'bar', 'thin', 'blocks', 'waffle', 'columns', 'bubbles', 'map'],
  goal: ['arc', 'ring', 'bar', 'ruler', 'waffle', 'dial', 'figure', 'pace'],
  hours: ['cells', 'dots', 'waves', 'profile', 'sheet', 'clock'],
  days: ['month', 'strip'],
  cohort: ['cells', 'dots', 'lines', 'bars', 'table', 'units'],
  funnel: ['steps', 'flow', 'bars', 'center', 'lost', 'rings'],
  ranking: ['bars', 'line', 'range', 'bump', 'trends', 'table', 'numbers', 'units', 'rings'],
  spread: ['bars', 'dots', 'curve', 'bands', 'mirror'],
  compare: ['range', 'pairs', 'bars', 'columns', 'waterfall', 'slope', 'change'],
  rows: ['stack', 'share', 'steps'],
};

/** Chart choices in a theme code, with one key per question or setting. */
export type ChartChoices = {
  readonly [
    Key in `chart-${
      | Exclude<keyof ChartSettings, 'forms'>
      | keyof NonNullable<ChartSettings['forms']>}`
  ]?: string;
};

/** Allowed values for the chart fields in the theme code. */
export const CHART_RULES: readonly {
  readonly name: keyof ChartChoices;
  readonly values: readonly string[];
}[] = Object.entries({ ...CHART_SETTINGS, ...CHART_QUESTIONS }).map(
  ([key, values]) => ({ name: `chart-${key}` as keyof ChartChoices, values }),
);

/** Convert the chart choices of a theme code to the settings of ChartProvider. */
export function chartSettings(choices: ChartChoices): ChartSettings {
  const settings: Record<string, string> = {};
  const forms: Record<string, string> = {};
  for (const { name, values } of CHART_RULES) {
    const value = choices[name];
    if (!value || !values.some((option) => option === value)) continue;
    const key = name.slice('chart-'.length);
    if (Object.hasOwn(CHART_QUESTIONS, key)) forms[key] = value;
    else settings[key] = value;
  }
  return { ...settings, ...(Object.keys(forms).length ? { forms } : {}) };
}
