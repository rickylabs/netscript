/** The parts of the app that somebody can press, and the settings that change each of them. */

export interface Part {
  readonly id: string;
  readonly title: string;
  /** A selector for its elements. */
  readonly at: string;
  /** The first one opens. */
  readonly settings: readonly string[];
  /** The screen that shows it best. */
  readonly screen: string;
}

export interface Found {
  readonly part: Part;
  readonly element: HTMLElement;
}

const form = (id: string, title: string, at: string, ...more: string[]): Part => ({
  id,
  title,
  at,
  settings: [id, ...more],
  screen: 'components',
});

const chart = (question: string, title: string, at?: string, ...more: string[]): Part => {
  const id = `chart-${question}`;
  const inWidget = `#${id} .ns-plot, #${id} .ns-card__body`;
  return {
    id,
    title,
    at: at ? `${inWidget}, ${at}` : inWidget,
    settings: [id, ...more],
    screen: 'analytics',
  };
};

const onOverview = (title: string, at: string, ...settings: string[]): Part => ({
  id: settings[0],
  title,
  at,
  settings,
  screen: 'overview',
});

/** Small parts stand before the larger ones that hold them. */
export const PARTS: readonly Part[] = [
  form('badges', 'Badges', '.ns-badge'),
  form('avatars', 'Avatars', '.ns-avatar'),
  form('paging', 'Page numbers', '.ns-pagination'),
  form('buttons', 'Buttons', '.ns-btn', 'button-corners', 'focus', 'label-font'),
  form('checks', 'Checkboxes', ".ns-choice[data-scope='checkbox'], .ns-checkbox"),
  form('switches', 'Switches', ".ns-choice[data-scope='switch']"),
  form('choices', 'Options', '.ns-radio-group'),
  form('tabs', 'Tabs', '.ns-toggle-group'),
  form('meters', 'Progress', '.ns-progress'),
  form('steps', 'Steps', '.ns-stepper'),
  form('dates', 'Calendar', '.ns-calendar'),
  form('menus', 'Menus', '.ns-menu-items__content'),
  form('messages', 'Messages', '.ns-inline-notice'),
  form('empty', 'Empty states', '.ns-empty-state'),
  form(
    'fields',
    'Fields',
    '.ns-field, .ns-search, .ns-select, .ns-input-frame, .ns-input',
    'field-corners',
  ),
  form('dialogs', 'Dialogs', '.ns-alert-dialog'),
  chart(
    'time',
    'Over time',
    ".ns-plot[data-chart='axes']",
    'chart-curve',
    'chart-marks',
    'chart-axis',
    'chart-grid',
    'chart-readout',
    'chart-highlight',
  ),
  {
    id: 'chart-trend',
    title: 'Trend',
    // In the form that draws nothing, the row of the chart stands for it.
    at: ".ns-plot[data-chart='trend'], #chart-trend li:not(:has(.ns-plot))",
    settings: ['chart-trend'],
    screen: 'analytics',
  },
  chart('ranking', 'Ranking', ".ns-plot[data-chart='ranking']"),
  chart('share', 'Share', undefined, 'chart-marks'),
  chart('goal', 'Goal', undefined, 'chart-marks'),
  chart('hours', 'Busy hours'),
  chart('days', 'Days'),
  chart('cohort', 'Return visits'),
  chart('funnel', 'Funnel', undefined, 'chart-marks'),
  chart('spread', 'Spread', undefined, 'chart-marks'),
  chart('compare', 'Compare', undefined, 'chart-marks'),
  chart('rows', 'Parts of rows', undefined, 'chart-marks'),
  onOverview('Numbers', '.ns-stats-grid__value, .ns-stats-grid strong', 'number-font'),
  onOverview('Titles', 'h1', 'heading'),
  onOverview(
    'Icons',
    '.shop-title > svg, .ns-dashboard__sidebar a svg, .shop-tile',
    'icons',
  ),
  onOverview('Cards', '.ns-card', 'card-corners', 'shadows', 'borders', 'lines'),
  onOverview('Sidebar', '.ns-dashboard__sidebar', 'sidebar'),
  onOverview('Top bar', '.ns-dashboard__topbar', 'topbar'),
  onOverview('Page', '.ns-dashboard__content', 'ground'),
];

/** The part that a setting changes. */
export const partOf = (setting: string): Part | undefined =>
  PARTS.find(({ id }) => id === setting) ??
    PARTS.find(({ settings }) => settings.includes(setting));

/** The smallest part around an element. */
export function partAt(element: Element): Found | undefined {
  for (const part of PARTS) {
    const found = element.closest<HTMLElement>(part.at);
    if (found) return { part, element: found };
  }
  return undefined;
}
