// The theme code is a wire format. Keep these values independent of the chart package,
// whose A2UI catalog depends on Fresh UI. The chart package tests both tables for parity.
const CHART_SETTINGS = {
  marks: ['solid', 'soft', 'ticks', 'squares', 'hatch', 'outline'],
  axis: ['left', 'right', 'inside', 'none'],
  grid: ['lines', 'dashed', 'dots', 'none'],
  readout: ['card', 'dark', 'flag', 'note', 'cross'],
  curve: ['smooth', 'straight', 'step'],
  highlight: ['none', 'peak'],
} as const;

const CHART_QUESTIONS = {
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
} as const;

type Selected<Table extends Record<string, readonly string[]>> = {
  readonly [Key in keyof Table]?: Table[Key][number];
};

/**
 * The chart settings of a theme or an app, in the shape that `ChartProvider` of `@netscript/charts`
 * takes.
 */
export type ChartSettings = Selected<typeof CHART_SETTINGS> & {
  /** One form for each question, such as `{ share: 'waffle' }`. */
  readonly forms?: Selected<typeof CHART_QUESTIONS>;
};

/** Chart choices in a theme code, with one key per question or setting. */
export type ChartChoices = {
  readonly [Key in `chart-${keyof typeof CHART_SETTINGS | keyof typeof CHART_QUESTIONS}`]?: string;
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
