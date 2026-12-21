/**
 * What the theme builder remembers: the chosen look, locks, undo and redo.
 *
 * Pure functions without the page, so another page can use them as they are.
 *
 * @module
 */
import type {
  ThemeSettingName,
  ThemeSettings,
} from '../../../packages/fresh-ui/src/tokens/theme/theme-code.ts';
import { DEFAULT_ICON_LIBRARY } from './catalog.ts';
import { FONT_SETTINGS, type FontSettings } from './font-choices.ts';
import { CORNER_SETTINGS } from './shape-choices.ts';

/** A theme and the settings that differ from it. Colors are in hex. */
export interface Look {
  readonly theme: string;
  readonly settings: ThemeSettings;
}

/** A part that a reader can lock. */
export type PartName = 'theme' | ThemeSettingName;

/** The value that a setting shows now, when the theme or another setting decides it. */
export type ShownValue = (name: ThemeSettingName) => string | undefined;

/** Values that every theme starts with. The theme code leaves them out too. */
export const INITIAL_VALUES: ThemeSettings = {
  tint: 'medium',
  scheme: 'device',
  icons: DEFAULT_ICON_LIBRARY,
};

/** Change one setting. An empty value gives it back to the theme. */
export function withSetting(look: Look, name: ThemeSettingName, value: string | undefined): Look {
  const { [name]: _before, ...settings } = look.settings;
  return {
    theme: look.theme,
    settings: value && value !== INITIAL_VALUES[name] ? { ...settings, [name]: value } : settings,
  };
}

/** Take all fonts of a pair. A setting that the pair does not name goes back to the theme. */
export const withFonts = (look: Look, fonts: FontSettings): Look =>
  FONT_SETTINGS.reduce((next, name) => withSetting(next, name, fonts[name]), look);

/** True when both looks have the same theme and settings. */
export const sameLook = (a: Look, b: Look): boolean => {
  const names = Object.keys({ ...a.settings, ...b.settings }) as ThemeSettingName[];
  return a.theme === b.theme && names.every((name) => a.settings[name] === b.settings[name]);
};

/** The looks before and after the current one. */
export interface History {
  readonly past: readonly Look[];
  readonly look: Look;
  readonly future: readonly Look[];
  /** The setting that is being dragged. Its next values belong to the same step. */
  readonly dragged?: ThemeSettingName;
}

const MAX_STEPS = 100;

/** A history with one look. */
export const startHistory = (look: Look): History => ({ past: [], look, future: [] });

/** Add a look. The values of one drag, for example in a color picker, are one step. */
export function record(history: History, look: Look, dragged?: ThemeSettingName): History {
  if (sameLook(history.look, look)) return { ...history, dragged };
  const past = dragged && dragged === history.dragged
    ? history.past
    : [...history.past, history.look].slice(-MAX_STEPS);
  return { past, look, future: [], dragged };
}

/** One step back. The same history comes back when there is none. */
export function undo({ past, look, future }: History): History {
  const before = past.at(-1);
  return before
    ? { past: past.slice(0, -1), look: before, future: [look, ...future] }
    : { past, look, future };
}

/** One step forward. The same history comes back when there is none. */
export function redo({ past, look, future }: History): History {
  const [next, ...rest] = future;
  return next ? { past: [...past, look], look: next, future: rest } : { past, look, future };
}

/**
 * Take another theme. The own settings stay. A locked setting without an own value keeps the value
 * that it shows now, so what the reader locked looks the same in the new theme.
 */
export function switchTheme(
  look: Look,
  theme: string,
  locks: ReadonlySet<PartName>,
  shown: ShownValue,
): Look {
  let next: Look = { theme, settings: look.settings };
  const keep = (name: ThemeSettingName): void => {
    if (!look.settings[name]) next = withSetting(next, name, shown(name));
  };
  for (const name of locks) if (name !== 'theme' && name !== 'tint') keep(name);
  // The gray of the theme comes along with its strength, unless the reader locked another one.
  if (locks.has('gray') && !look.settings.gray && !locks.has('tint')) keep('tint');
  return next;
}

/**
 * Keep the displayed value of a locked setting when its source changes.
 */
export function changeSetting(
  look: Look,
  name: ThemeSettingName,
  value: string,
  locks: ReadonlySet<PartName>,
  shown: ShownValue,
): Look {
  let next = look;
  const keep = (part: ThemeSettingName): void => {
    if (locks.has(part) && !look.settings[part]) next = withSetting(next, part, shown(part));
  };
  if (name === 'primary') keep('primary-dark');
  if (name === 'corners' && value !== (look.settings.corners ?? '')) {
    CORNER_SETTINGS.slice(1).forEach(keep);
  }
  return withSetting(next, name, value);
}
