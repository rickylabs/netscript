/** Every setting of the list, with the words that find it. */
import {
  COMPONENT_FORMS,
  FORM_NAMES,
  type FormName,
} from '../../../../../packages/fresh-ui/src/tokens/theme/component-forms.ts';
import { CHART_RULES } from '../../../../../packages/fresh-ui/src/tokens/theme/chart-settings.ts';
import { type GroupName, GROUPS } from '../groups.ts';

export interface Row {
  readonly id: string;
  readonly title: string;
  /** Other words that find it. */
  readonly words: string;
  /** Its choices open at the part of the app that they change. */
  readonly inApp?: true;
}

/** What a search finds in one group. */
export interface Found {
  readonly title: string;
  readonly rows: readonly Row[];
}

const row = (id: string, title: string, words: string): Row => ({ id, title, words });

const FORMS: Readonly<Record<FormName, readonly [title: string, words: string]>> = {
  buttons: ['Buttons', ''],
  fields: ['Fields', 'input text select search'],
  checks: ['Checkboxes', 'checks and radios check box tick'],
  switches: ['Switches', 'toggle'],
  choices: ['Options', 'radio option choice lists'],
  tabs: ['Tabs', 'toggle group segmented'],
  badges: ['Badges', 'status tag label'],
  menus: ['Menus', 'dropdown'],
  dialogs: ['Dialogs', 'modal alert'],
  messages: ['Messages', 'notice alert toast'],
  paging: ['Page numbers', 'pagination'],
  meters: ['Progress', 'bar meter'],
  steps: ['Steps', 'stepper wizard'],
  dates: ['Calendar', 'date picker day'],
  avatars: ['Avatars', 'person user picture'],
  empty: ['Empty states', 'no data'],
  focus: ['Focus ring', 'keyboard outline'],
};

const forms = FORM_NAMES.map((id): Row => {
  const [title, words] = FORMS[id];
  return {
    id,
    title,
    words: `component form ${words} ${COMPONENT_FORMS[id].join(' ')}`,
    inApp: true,
  };
});

/** The questions of a dashboard first, then what all charts share. */
const CHARTS: readonly (readonly [key: string, title: string, words: string])[] = [
  ['time', 'Over time', 'revenue sales week'],
  ['trend', 'Trend beside a number', 'sparkline'],
  ['share', 'Share', 'pie donut category'],
  ['goal', 'Goal', 'progress target'],
  ['hours', 'Busy hours', 'heatmap week'],
  ['days', 'Days', 'calendar heatmap'],
  ['cohort', 'Return visits', 'cohort retention'],
  ['funnel', 'Funnel', 'steps conversion'],
  ['ranking', 'Ranking', 'top list best sellers'],
  ['spread', 'Spread', 'histogram distribution'],
  ['compare', 'Compare', 'before now'],
  ['rows', 'Parts of rows', 'stacked bars'],
  ['marks', 'Marks', 'mark fill'],
  ['axis', 'Axis', 'value axis scale'],
  ['grid', 'Grid', 'lines'],
  ['readout', 'Readout', 'tooltip'],
  ['curve', 'Curve', 'line shape'],
  ['highlight', 'Highlight', 'peak'],
];

const charts = CHARTS.map(([key, title, words]): Row => {
  const id = `chart-${key}`;
  const { values } = CHART_RULES.find(({ name }) => name === id)!;
  return { id, title, words: `chart charts ${words} ${values.join(' ')}`, inApp: true };
});

export const ROWS: Readonly<Record<GroupName, readonly Row[]>> = {
  color: [
    row('primary', 'Main color', 'brand color primary accent buttons links hex oklch'),
    row('primary-dark', 'Main color in dark', 'dark mode color brand color primary night'),
    row(
      'gray',
      'Gray',
      'grey neutral slate zinc stone sand mauve olive mist rose own hue base warm cool background',
    ),
    row('tint', 'Tint of the gray', 'low medium high strength saturation'),
    row(
      'ground',
      'Page and cards',
      'background ground white soft tinted paper deep surface shade',
    ),
    row('sidebar', 'Sidebar', 'navigation menu side frame area dark brand'),
    row('topbar', 'Top bar', 'header navigation menu frame area dark brand'),
    row(
      'errors',
      'Errors',
      'error color red orange crimson magenta destructive danger mistake delete invalid',
    ),
    row('scheme', 'First visit', 'start mode light dark device system scheme'),
    row('contrast', 'Contrast', 'wcag accessibility pairs readable'),
  ],
  type: [
    row('pair', 'Pair', 'font pair fonts combination typeface typography'),
    row('heading', 'Titles', 'heading font headline display typeface family typography'),
    row('body', 'Text', 'text font body copy paragraph typeface family typography'),
    row(
      'label-font',
      'Labels',
      'label font buttons badges small caps typeface family typography',
    ),
    row(
      'number-font',
      'Numbers',
      'number font figures tables data mono typeface family typography',
    ),
  ],
  shape: [
    row('corners', 'Corners', 'radius rounded square round sharp'),
    row('card-corners', 'Corners of cards', 'card corners radius rounded square dialog'),
    row(
      'button-corners',
      'Corners of buttons',
      'button corners radius rounded square pill badge tab navigation',
    ),
    row(
      'field-corners',
      'Corners of fields',
      'field corners radius rounded square input select checkbox',
    ),
    row(
      'density',
      'Density',
      'spacing size height space compact comfortable airy dense chunky',
    ),
    row('shadows', 'Shadows', 'elevation depth flat soft float offset block'),
    row('borders', 'Borders', 'width thin thick outline stroke'),
    row('lines', 'Lines', 'contrast quiet clear ink divider rules outline table'),
  ],
  components: [
    ...forms,
    {
      id: 'icons',
      title: 'Icons',
      words: 'icon set library lucide sharp geometric minimal',
      inApp: true,
    },
  ],
  charts,
};

/** Words as they are compared: "Colours" and "color" are the same one. */
const wordsOf = (text: string): readonly string[] =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    .replaceAll('colour', 'color').replaceAll('grey', 'gray')
    // A font without serifs is not an answer to "serif".
    .replace(/sans[\s-]+serif/g, 'sans')
    .split(/[^\p{L}\p{N}]+/u).filter((word) => word && !/^(?:and|of|the|for|in)$/.test(word));

/** The rows with a word for every word of the search. `more` has words that change with the look. */
export function findRows(text: string, more: (row: Row) => string): readonly Found[] {
  const wanted = wordsOf(text);
  if (!wanted.length) return [];
  const name = text.trim().toLowerCase();
  // First a title that starts with the search, then one that has it, then the other words.
  const distance = ({ title }: Row): number => {
    const at = title.toLowerCase().indexOf(name);
    return at < 0 ? 2 : Math.min(at, 1);
  };
  return GROUPS.map(({ id, title }): Found => {
    const rows = ROWS[id].filter((row) => {
      const words = wordsOf(`${row.title} ${row.words} ${row.id} ${more(row)}`);
      return wanted.every((start) => words.some((word) => word.startsWith(start)));
    });
    return { title, rows: rows.sort((a, b) => distance(a) - distance(b)) };
  }).filter(({ rows }) => rows.length)
    .sort((a, b) => distance(a.rows[0]) - distance(b.rows[0]));
}
