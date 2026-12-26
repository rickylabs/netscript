/**
 * The state of the theme builder: the look with its history, the locks, and what the page shows.
 *
 * Every change goes through {@linkcode act}. The controls answer at once. The colors of an own
 * value and its theme code need modules that load with the first change, so they follow.
 *
 * @module
 */
import type {
  ThemeSettingName,
  ThemeSettings,
} from '../../../../packages/fresh-ui/src/tokens/theme/theme-code.ts';
import type { BrandOutcome } from '../brand.ts';
import { BRAND_CHOICES } from '../brand-choices.ts';
import type { GroupName } from './groups.ts';
import {
  changeSetting,
  type History,
  INITIAL_VALUES,
  type Look,
  type PartName,
  record,
  redo,
  startHistory,
  switchTheme,
  undo,
  withFonts,
} from '../builder-state.ts';
import { DEFAULT_ICON_LIBRARY, DEFAULT_PRESET, STYLE_SETTINGS } from '../catalog.ts';
import {
  FONT_PAIRS,
  FONT_SETTINGS,
  fontInUse,
  type FontSettingName,
  type FontSettings,
} from '../font-choices.ts';
import { CORNER_SETTINGS, type ShapeSettingName } from '../shape-choices.ts';
import type { PageFacts, Scheme, ThemeFacts } from './facts.ts';

export type SettingName = ThemeSettingName;

/** What the modules said about one look. */
export interface Settled {
  readonly look: Look;
  readonly code: string;
  /** Colors, contrast and stylesheet of the own values. A theme without a change has none. */
  readonly outcome?: BrandOutcome;
  /** The theme function did not load, so nobody knows the colors of this look. */
  readonly unknown?: boolean;
}

/** Something that did not work, and what a visitor can do about it. */
export interface Notice {
  readonly text: string;
  readonly action?: { readonly label: string; run(): void };
  /** A text to copy by hand. */
  readonly copy?: string;
}

/** A file that a server refuses must not leave a dead control. */
export const failure = (text: string, run: () => void): Notice => ({
  text,
  action: { label: 'Try again', run },
});

export type UseName = 'new' | 'existing' | 'agent' | 'json';

export interface State {
  history: History;
  readonly locks: Set<PartName>;
  settled: Settled;
  /** Light or dark of the app, when somebody chose it. Without it the app follows the page. */
  scheme?: Scheme;
  /** Light or dark of the page. */
  page: Scheme;
  /** The open group and row of the list. */
  group: GroupName;
  row?: string;
  find: string;
  /** The list of settings is open. */
  side: boolean;
  /** The wall of themes is open. It can start with a text that could not be read. */
  wall?: { readonly text: string; readonly problem: string };
  /** The app stands alone on the screen. */
  full: boolean;
  /** The app has the width of a phone. */
  narrow: boolean;
  /** The place where a visitor wants to use the theme. */
  use: UseName;
  /** The front shows a look that the app does not have yet. */
  behind: boolean;
  /** For a screen reader. */
  said: string;
  /** About the last change. The next one takes it away. */
  notice?: Notice;
  /** The link of the page did not load. That is still true after a change. */
  unopened?: Notice;
  /** The setting whose choices are open in the app. */
  inApp?: string;
  /** The page came from a file or a link with JSON, so its address keeps this form. */
  json: boolean;
}

export let facts: PageFacts;
export let state: State;
let redraw = (): void => {};

export function setup(next: PageFacts): void {
  facts = next;
  const look: Look = { theme: DEFAULT_PRESET, settings: {} };
  state = {
    history: startHistory(look),
    locks: new Set(),
    settled: { look, code: theme(DEFAULT_PRESET).code },
    page: 'light',
    group: 'color',
    find: '',
    side: false,
    full: false,
    narrow: false,
    use: 'new',
    behind: false,
    said: '',
    json: false,
  };
}

/** The page draws itself again after each change of the state. */
export function onChange(draw: () => void): void {
  redraw = draw;
}

export function show(next: Partial<State> = {}): void {
  Object.assign(state, next);
  redraw();
}

export const theme = (id: string = look().theme): ThemeFacts =>
  facts.themes.find((entry) => entry.id === id)!;
export const look = (): Look => state.history.look;
export const own = (name: string): string | undefined =>
  (look().settings as Readonly<Record<string, string>>)[name];

/** Light or dark of the app. A theme can say what a new visitor sees. */
export function appScheme(): Scheme {
  const { scheme } = look().settings;
  return state.scheme ?? (scheme === 'light' || scheme === 'dark' ? scheme : state.page);
}

const isStyle: ReadonlySet<string> = new Set(STYLE_SETTINGS);
/** The settings that need the theme function. The markup of the app shows the other ones. */
export const styleOf = ({ settings }: Look): ThemeSettings =>
  Object.fromEntries(Object.entries(settings).filter(([name]) => isStyle.has(name)));

/** What the theme function said about this look, when it has already said something. */
export const outcome = (): BrandOutcome | undefined =>
  state.settled.look === look() ? state.settled.outcome : undefined;

const ofTheme = (name: SettingName): string | undefined => {
  const { fonts, shape, surfaces } = theme();
  return { ...fonts, ...shape, ...surfaces }[name as FontSettingName | ShapeSettingName];
};
const PART_CORNERS: ReadonlySet<string> = new Set(CORNER_SETTINGS.slice(1));

/** What a setting shows, also when the theme or another setting decides it. */
export function shown(name: SettingName): string | undefined {
  const { settings } = look();
  if (name === 'primary') return settings.primary ?? theme().color.light[0];
  if (name === 'primary-dark') {
    // Only the theme function knows which shade of an own color the dark mode takes.
    return settings[name] ?? (settings.primary ? outcome()?.dark : theme().color.dark[0]);
  }
  // The own gray of a theme gets stronger or weaker from where it is.
  if (name === 'tint') return settings.tint ?? INITIAL_VALUES.tint;
  if (FONT_SETTINGS.includes(name as FontSettingName)) {
    return fontInUse(name as FontSettingName, settings, (font) => ofTheme(font)!);
  }
  return settings[name] ?? (PART_CORNERS.has(name) ? settings.corners : undefined) ?? ofTheme(name);
}

/** What a locked setting keeps. The gray of a theme takes its own strength along. */
export const kept = (name: SettingName): string | undefined =>
  name === 'tint' && !own('gray') ? ofTheme(name) : shown(name);

/** The pair of fonts in use, or -1. */
export const pairNow = (): number =>
  FONT_PAIRS.findIndex((pair) => FONT_SETTINGS.every((name) => own(name) === pair[name]));
export const hasOwnFonts = (): boolean => FONT_SETTINGS.some((name) => own(name));

/** The name of a color that people can choose, or that a theme has. */
export function nameOfColor(hex: string): string | undefined {
  const themes = facts.themes.flatMap(({ color }) => [color.light, color.dark]);
  return BRAND_CHOICES.find(({ color }) => color === hex)?.label ??
    themes.find(([value]) => value === hex)?.[1];
}

const move = (history: History): void => {
  state.history = history;
};
/** The changes. Each one is a step that a visitor can take back. */
export const act = {
  /** The values of one drag are one step. */
  set(name: SettingName, value: string, dragged = false): void {
    move(record(
      state.history,
      changeSetting(look(), name, value, state.locks, kept),
      dragged ? name : undefined,
    ));
  },
  /** The next value of a drag starts a new step. */
  drop(): void {
    move({ ...state.history, dragged: undefined });
  },
  fonts(fonts: FontSettings): void {
    move(record(state.history, withFonts(look(), fonts)));
  },
  theme(id: string): void {
    move(record(state.history, switchTheme(look(), id, state.locks, kept)));
  },
  replace(next: Look): void {
    move(record(state.history, next));
  },
  /** The look of the first visit, for example from a link. Undo stops here. */
  start(first: Look): void {
    move(startHistory(first));
  },
  reset(): void {
    move(record(state.history, { theme: look().theme, settings: {} }));
  },
  /** False when there is no step in this direction. */
  step(by: 'undo' | 'redo'): boolean {
    const next = (by === 'undo' ? undo : redo)(state.history);
    if (next.look === look()) return false;
    move(next);
    return true;
  },
  lock(name: PartName): void {
    if (!state.locks.delete(name)) state.locks.add(name);
  },
} as const;

export const iconsNow = (): string => look().settings.icons ?? DEFAULT_ICON_LIBRARY;
export { FONT_PAIRS };
export type { FontSettings, Look, PartName };
