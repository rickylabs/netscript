/**
 * The Components chapter: the values of a theme, and the components that follow them. The build
 * writes the styles of each value, the server draws the controls, and the browser applies them.
 */
import type { ThemeSettings } from '../../../../packages/fresh-ui/src/tokens/theme/theme-code.ts';

/** The theme of a new project. The chapter starts with it. */
export const BASE_THEME = 'studio-utility';

/** The attributes that a page with this theme has. */
export const THEME: Readonly<Record<`data-${string}`, string>> = {
  'data-preset': BASE_THEME,
  'data-component-style': 'style-utility',
  'data-theme': 'studio',
  'data-flavor': 'utility',
  'data-density': 'compact',
};

export type ValueName = 'color' | 'corners' | 'type' | 'density' | 'shadows';

export interface ValueChoice {
  /** Name in the attribute that the styles read. The first choice is the one of the theme. */
  readonly id: string;
  readonly label: string;
  /** What `netscript ui:theme` gets. The value of the theme needs nothing. */
  readonly settings: ThemeSettings;
}

export interface ThemeValue {
  readonly name: ValueName;
  readonly label: string;
  readonly choices: readonly ValueChoice[];
}

const color = (id: string, label: string, primary: string): ValueChoice => ({
  id,
  label,
  settings: { primary },
});

export const VALUES: readonly ThemeValue[] = [
  {
    name: 'color',
    label: 'Color',
    choices: [
      { id: 'ink', label: 'Ink', settings: {} },
      color('blue', 'Blue', '#2563eb'),
      color('violet', 'Violet', '#7c3aed'),
      color('green', 'Green', '#0f7a5a'),
      color('orange', 'Orange', '#ea580c'),
      color('pink', 'Pink', '#db2777'),
    ],
  },
  {
    name: 'corners',
    label: 'Corners',
    choices: [
      { id: 'sharp', label: 'Sharp', settings: {} },
      { id: 'small', label: 'Small', settings: { corners: 'small' } },
      { id: 'medium', label: 'Medium', settings: { corners: 'medium' } },
      { id: 'large', label: 'Large', settings: { corners: 'large' } },
      { id: 'round', label: 'Round', settings: { corners: 'round' } },
    ],
  },
  {
    name: 'type',
    label: 'Type',
    choices: [
      { id: 'host', label: 'Host Grotesk', settings: {} },
      {
        id: 'manrope',
        label: 'Manrope and Figtree',
        settings: { heading: 'manrope', body: 'figtree' },
      },
      {
        id: 'newsreader',
        label: 'Newsreader and Hanken Grotesk',
        settings: { heading: 'newsreader', body: 'hanken-grotesk' },
      },
      {
        id: 'fredoka',
        label: 'Fredoka and Nunito',
        settings: { heading: 'fredoka', body: 'nunito' },
      },
    ],
  },
  {
    name: 'density',
    label: 'Density',
    choices: [
      { id: 'compact', label: 'Compact', settings: {} },
      { id: 'dense', label: 'Dense', settings: { density: 'dense' } },
      { id: 'comfortable', label: 'Comfortable', settings: { density: 'comfortable' } },
    ],
  },
  {
    name: 'shadows',
    label: 'Shadows',
    choices: [
      { id: 'menus', label: 'Only menus', settings: {} },
      { id: 'soft', label: 'Soft', settings: { shadows: 'soft' } },
      { id: 'float', label: 'Float', settings: { shadows: 'float' } },
      { id: 'offset', label: 'Offset', settings: { shadows: 'offset' } },
    ],
  },
];

/** The kinds of components that can have another form here, by the name of their setting. */
export type FormName =
  | 'buttons'
  | 'fields'
  | 'switches'
  | 'dates'
  | 'badges'
  | 'avatars'
  | 'choices'
  | 'chart-time'
  | 'chart-share'
  | 'chart-hours';

/** Other forms of each kind, in the order in which the chapter shows them. */
export const FORMS: Readonly<Record<FormName, readonly string[]>> = {
  buttons: ['lip', 'cell', 'outline', 'under'],
  fields: ['inside', 'notch', 'rows', 'under'],
  switches: ['check', 'rocker', 'hair', 'square'],
  dates: ['rounds', 'grid', 'load', 'bars'],
  badges: ['dot', 'tag', 'icon', 'italic'],
  avatars: ['tone', 'solid', 'plain', 'serif'],
  choices: ['cards', 'joined', 'tiles', 'invert'],
  'chart-time': ['bars', 'diff', 'line', 'pair'],
  'chart-share': ['bubbles', 'columns', 'map', 'waffle'],
  'chart-hours': ['waves', 'dots'],
};

export type Forms = Readonly<Partial<Record<FormName, string>>>;

export type Picks = Readonly<Record<ValueName, string>>;

/** The chapter plays this when it comes into view, one value after the other. */
export const PLAYED: readonly (readonly [ValueName, string])[] = [
  ['color', 'blue'],
  ['corners', 'large'],
  ['type', 'manrope'],
  ['shadows', 'soft'],
];
/** Last, one kind of component gets another form: the first of these that is on the screen. */
export const PLAYED_FORMS: readonly { readonly form: FormName; readonly part: string }[] = [
  { form: 'chart-hours', part: 'hours' },
  { form: 'chart-share', part: 'share' },
  { form: 'dates', part: 'calendar' },
  { form: 'chart-time', part: 'time' },
  { form: 'buttons', part: 'buttons' },
];

export const FIRST_PICKS: Picks = {
  color: 'ink',
  corners: 'sharp',
  type: 'host',
  density: 'compact',
  shadows: 'menus',
};

/** The settings of all picked values, in the order of the controls, and of the picked forms. */
export function settingsOf(picks: Picks, forms: Forms = {}): ThemeSettings {
  return Object.assign(
    {},
    ...VALUES.map(({ name, choices }) => choices.find(({ id }) => id === picks[name])!.settings),
    forms,
  );
}

/** The command that puts these settings into a project. */
export function commandOf(settings: ThemeSettings): string {
  const flags = Object.entries(settings).map(([name, value]) => {
    if (name.startsWith('chart-')) return ` --chart ${name.slice(6)}=${value}`;
    return ` --${name} ${/^[\w-]+$/.test(value) ? value : `'${value}'`}`;
  });
  return `netscript ui:theme${flags.join('') || ' --reset'}`;
}
