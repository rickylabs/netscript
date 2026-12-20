/**
 * What the theme builder remembers: the chosen look, undo and redo, locks, shuffle and search.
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
 * Change one setting. An own brand color also decides the color for dark mode, so a lock on that one
 * writes its present value down.
 */
export function changeSetting(
  look: Look,
  name: ThemeSettingName,
  value: string,
  locks: ReadonlySet<PartName>,
  shown: ShownValue,
): Look {
  const kept = name === 'primary' && locks.has('primary-dark') && !look.settings['primary-dark']
    ? withSetting(look, 'primary-dark', shown('primary-dark'))
    : look;
  return withSetting(kept, name, value);
}

/** What shuffle chooses from. */
export interface ShuffleChoices {
  readonly themes: readonly string[];
  readonly colors: readonly string[];
  readonly grays: readonly string[];
  readonly tints: readonly string[];
  readonly grounds: readonly string[];
  /** Colors for the sidebar and the top bar. */
  readonly areas: readonly string[];
  readonly fonts: readonly FontSettings[];
  readonly corners: readonly string[];
  readonly densities: readonly string[];
  readonly shadows: readonly string[];
  readonly borders: readonly string[];
  readonly lines: readonly string[];
  readonly icons: readonly string[];
}

/** Another theme with other colors, fonts, shapes and icons. Locked parts stay as they are. */
export function shuffle(
  look: Look,
  locks: ReadonlySet<PartName>,
  choices: ShuffleChoices,
  shown: ShownValue,
  random: () => number = Math.random,
): Look {
  const pick = (values: readonly string[], current?: string): string => {
    const others = values.filter((value) => value !== current);
    return others[Math.floor(random() * others.length)] ?? values[0];
  };
  let next = locks.has('theme')
    ? look
    : switchTheme(look, pick(choices.themes, look.theme), locks, shown);
  if (!locks.has('primary')) {
    // Half of the results show the color that the theme was designed with. A locked theme always
    // gets another color, so that each shuffle changes the look.
    const own = locks.has('theme') || random() < 0.5;
    const color = own ? pick(choices.colors, look.settings.primary) : '';
    next = changeSetting(next, 'primary', color, locks, shown);
  }
  if (!locks.has('primary-dark')) next = withSetting(next, 'primary-dark', '');
  /** Some results have an own value, the others the one of the theme. */
  const sometimes = (
    name: ThemeSettingName,
    values: readonly string[],
    share: number,
  ) => {
    if (locks.has(name)) return;
    next = withSetting(next, name, random() < share ? pick(values, look.settings[name]) : '');
  };
  sometimes('gray', choices.grays, 0.4);
  sometimes('ground', choices.grounds, 0.3);
  sometimes('sidebar', choices.areas, 0.3);
  // Two areas in two strong colors compete, so a top bar beside a colored sidebar gets its color.
  const { sidebar } = next.settings;
  sometimes('topbar', sidebar ? [sidebar] : choices.areas, 0.15);
  // Another brand color can be too close to an error color that was chosen for the earlier one.
  if (!locks.has('errors')) next = withSetting(next, 'errors', '');
  // A tint shows only in a gray that has a color. A gray that came along keeps its strength.
  const { gray } = next.settings;
  if (!locks.has('gray') || look.settings.gray) {
    sometimes('tint', choices.tints, gray && gray !== 'neutral' ? 0.5 : 0);
  }
  // Single fonts rarely fit, so shuffle takes a pair or the fonts of the theme.
  const fonts = random() < 0.35
    ? choices.fonts[Math.floor(random() * choices.fonts.length)]
    : undefined;
  for (const name of FONT_SETTINGS) {
    if (!locks.has(name)) next = withSetting(next, name, fonts?.[name]);
  }
  sometimes('corners', choices.corners, 0.35);
  // Buttons with other corners than the cards give some looks a character of their own.
  sometimes('button-corners', choices.corners, 0.12);
  for (const name of ['card-corners', 'field-corners'] as const) sometimes(name, [], 0);
  sometimes('density', choices.densities, 0.25);
  sometimes('shadows', choices.shadows, 0.25);
  sometimes('borders', choices.borders, 0.15);
  sometimes('lines', choices.lines, 0.15);
  if (!locks.has('icons')) {
    const icons = look.settings.icons ?? INITIAL_VALUES.icons;
    next = withSetting(next, 'icons', pick(choices.icons, icons));
  }
  return next;
}

/** One setting with the words that find it, and its values with theirs. */
export interface Findable {
  readonly name: string;
  readonly words: string;
  readonly values?: readonly { readonly value: string; readonly words: string }[];
}

const wordsOf = (text: string): string[] =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    .replaceAll('colour', 'color').replaceAll('grey', 'gray')
    // A font without serifs is not an answer to "serif".
    .replace(/sans[\s-]+serif/g, 'sans')
    .split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/**
 * Find settings and values by the beginning of words. Returns each setting that matches, with the
 * values to show: all of them when the setting itself matches, else only the matching ones.
 */
export function findSettings(
  query: string,
  entries: readonly Findable[],
): Map<string, ReadonlySet<string> | 'all'> {
  const wanted = wordsOf(query);
  const matches = (text: string): boolean => {
    const words = wordsOf(text);
    return wanted.every((start) => words.some((word) => word.startsWith(start)));
  };
  const found = new Map<string, ReadonlySet<string> | 'all'>();
  if (!wanted.length) return found;
  for (const { name, words, values = [] } of entries) {
    if (matches(words)) found.set(name, 'all');
    else {
      const some = values.filter((entry) => matches(`${words} ${entry.words}`));
      if (some.length) found.set(name, new Set(some.map(({ value }) => value)));
    }
  }
  return found;
}
