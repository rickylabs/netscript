import { FORM_RULES } from '../../../packages/fresh-ui/src/tokens/theme/component-forms.ts';
import type { ThemeSettingName } from '../../../packages/fresh-ui/src/tokens/theme/theme-code.ts';
/** The shuffle button and its choices load on first use. */
import {
  THEME_AREA_SURFACES,
  THEME_BORDER_PRESETS,
  THEME_CORNER_PRESETS,
  THEME_DENSITY_PRESETS,
  THEME_GRAY_NAMES,
  THEME_GROUND_PRESETS,
  THEME_LINE_PRESETS,
  THEME_SHADOW_PRESETS,
  THEME_TINT_LEVELS,
} from '../../../packages/fresh-ui/src/tokens/theme/theme-contract.ts';
import { CHART_RULES } from '../../../packages/fresh-ui/src/tokens/theme/chart-settings.ts';
import { ICON_LIBRARIES } from './catalog.ts';
import { BRAND_CHOICES } from './brand-choices.ts';
import { FONT_PAIRS, FONT_SETTINGS, type FontSettings } from './font-choices.ts';
import {
  changeSetting,
  INITIAL_VALUES,
  type Look,
  type PartName,
  sameLook,
  type ShownValue,
  switchTheme,
  withSetting,
} from './builder-state.ts';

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
  readonly charts?: typeof CHART_RULES;
}

/** Another theme with other colors, fonts, shapes, icons and charts. Locked parts stay as they are. */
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
    const value = random() < share ? pick(values, look.settings[name]) : '';
    next = changeSetting(next, name, value, locks, shown);
  };
  for (const { name, values } of choices.charts ?? []) sometimes(name, values, 0.25);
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
  for (const { name, values } of FORM_RULES) sometimes(name, values, 0.15);
  return next;
}

/** Retry when locks leave a random combination unchanged. */
export function shuffledLook(
  current: Look,
  locks: ReadonlySet<PartName>,
  shown: ShownValue,
  themes: readonly string[],
): Look {
  const choices = {
    themes,
    colors: BRAND_CHOICES.map(({ color }) => color),
    grays: THEME_GRAY_NAMES,
    tints: THEME_TINT_LEVELS,
    grounds: THEME_GROUND_PRESETS,
    // The colors of the page are the start of most themes, so they would change nothing.
    areas: THEME_AREA_SURFACES.filter((surface) => surface !== 'page'),
    fonts: FONT_PAIRS,
    charts: CHART_RULES,
    corners: THEME_CORNER_PRESETS,
    densities: THEME_DENSITY_PRESETS,
    shadows: THEME_SHADOW_PRESETS,
    borders: THEME_BORDER_PRESETS,
    lines: THEME_LINE_PRESETS,
    icons: ICON_LIBRARIES.map(({ id }) => id),
  };
  for (let round = 0; round < 40; round++) {
    const next = shuffle(current, locks, choices, shown);
    if (!sameLook(current, next)) return next;
  }
  return current;
}
