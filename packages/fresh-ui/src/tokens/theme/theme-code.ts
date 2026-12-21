/**
 * The theme code: a theme and the settings that differ from it, in one readable word.
 *
 * `ns2_studio-cloud.primary-0f7a5a.icons-sharp` is the Studio Cloud theme with an own brand color
 * and another icon set. The theme builder, the commands and an application read and write the same
 * code, so one table describes every setting.
 *
 * @module
 */
import { CHART_RULES, type ChartChoices } from './chart-settings.ts';
import { type ComponentForms, FORM_RULES } from './component-forms.ts';
import { TOKEN_PRESETS } from '../domain/token-presets.ts';
import { TEXT_FONT_IDS, THEME_FONT_IDS } from './font-catalog.ts';
import {
  THEME_AREA_SURFACES,
  THEME_BORDER_PRESETS,
  THEME_CORNER_PRESETS,
  THEME_DENSITY_PRESETS,
  THEME_ERROR_PALETTES,
  THEME_GRAY_HUE,
  THEME_GRAY_NAMES,
  THEME_GROUND_PRESETS,
  THEME_INITIAL_SCHEMES,
  THEME_LINE_PRESETS,
  THEME_SHADOW_PRESETS,
  THEME_TINT_LEVELS,
  type ThemeAreaSurface,
  type ThemeBorderPreset,
  type ThemeCornerPreset,
  type ThemeDensityPreset,
  type ThemeErrorPalette,
  type ThemeGroundPreset,
  type ThemeInitialScheme,
  type ThemeLinePreset,
  type ThemeShadowPreset,
  type ThemeTintLevel,
} from './theme-contract.ts';

/** First characters of a theme code. */
export const THEME_CODE_PREFIX = 'ns2_';

/** Most characters that a theme code can have. */
export const THEME_CODE_MAX_LENGTH = 1_200;

/** Settings of an application that differ from its theme. Each name is the same in the code. */
export interface ThemeSettings extends ChartChoices, ComponentForms {
  /** Brand color, as a hex code with six digits. */
  readonly primary?: string;
  /** Brand color in dark mode, as a hex code with six digits. */
  readonly 'primary-dark'?: string;
  /** Gray family (`neutral`, `slate`, `zinc`, `stone`, `sand`, `mauve`, `olive`, `mist`, `rose`) or an OKLCH hue (`hue-0` to `hue-359`). */
  readonly gray?: string;
  /** Strength of the gray tint (`low`, `medium`, or `high`). `medium` is omitted from codes. */
  readonly tint?: ThemeTintLevel;
  /** How light the page and the cards are (`white`, `soft`, `tinted`, `paper`, or `deep`). */
  readonly ground?: ThemeGroundPreset;
  /** Sidebar surface (`page`, `light`, `dark`, or `brand`). */
  readonly sidebar?: ThemeAreaSurface;
  /** Top bar surface (`page`, `light`, `dark`, or `brand`). */
  readonly topbar?: ThemeAreaSurface;
  /** Mode shown to a new visitor (`device`, `light`, or `dark`). `device` is omitted from codes. */
  readonly scheme?: ThemeInitialScheme;
  /** Hue for error and destructive roles (`orange`, `crimson`, or `magenta`). */
  readonly errors?: ThemeErrorPalette;
  /** Catalog font id for body copy. */
  readonly body?: string;
  /** Catalog font id for headings. */
  readonly heading?: string;
  /** Catalog font id for labels and eyebrows. */
  readonly 'label-font'?: string;
  /** Catalog font id for tabular data and numbers. */
  readonly 'number-font'?: string;
  /** Corner-radius scale for every corner role. */
  readonly corners?: ThemeCornerPreset;
  /** Corner-radius scale for cards, dialogs, sheets, and menus. Wins over `corners`. */
  readonly 'card-corners'?: ThemeCornerPreset;
  /** Corner-radius scale for buttons, navigation items, tabs, and badges. Wins over `corners`. */
  readonly 'button-corners'?: ThemeCornerPreset;
  /** Corner-radius scale for inputs, selects, and text areas. Wins over `corners`. */
  readonly 'field-corners'?: ThemeCornerPreset;
  /** Density preset for heights, paddings, and gaps. */
  readonly density?: ThemeDensityPreset;
  /** Shadow style for cards, controls, menus, and floating top bars. */
  readonly shadows?: ThemeShadowPreset;
  /** Border width (`thin`, `medium`, or `thick`). */
  readonly borders?: ThemeBorderPreset;
  /** Contrast of card borders and rules (`quiet`, `clear`, or `ink`). */
  readonly lines?: ThemeLinePreset;
  /** Icon set. */
  readonly icons?: string;
}

/** Name of one setting. */
export type ThemeSettingName = keyof ThemeSettings;

/** A theme and the settings that differ from it. */
export interface ThemeChoice {
  /** Theme id, for example `studio-cloud`. */
  readonly theme: string;
  /** The settings that differ from the theme. */
  readonly settings: ThemeSettings;
}

/** What one setting accepts. */
export interface ThemeSettingRule {
  /** The name in the code and in {@link ThemeSettings}. */
  readonly name: ThemeSettingName;
  /** The values to choose from. A setting without values takes a color. */
  readonly values?: readonly string[];
  /** Additional value pattern accepted beside {@link values}. */
  readonly pattern?: RegExp;
  /** Plain-English description of the additional values accepted by {@link pattern}. */
  readonly patternHint?: string;
  /** The value of every theme. A code does not write it. */
  readonly initial?: string;
}

const RULES: Readonly<
  Record<
    Exclude<ThemeSettingName, keyof ChartChoices | keyof ComponentForms>,
    Omit<ThemeSettingRule, 'name'>
  >
> = {
  primary: {},
  'primary-dark': {},
  gray: {
    values: THEME_GRAY_NAMES,
    pattern: THEME_GRAY_HUE,
    patternHint: 'hue-0 to hue-359',
  },
  tint: { values: THEME_TINT_LEVELS, initial: 'medium' },
  ground: { values: THEME_GROUND_PRESETS },
  sidebar: { values: THEME_AREA_SURFACES },
  topbar: { values: THEME_AREA_SURFACES },
  scheme: { values: THEME_INITIAL_SCHEMES, initial: 'device' },
  errors: { values: THEME_ERROR_PALETTES },
  body: { values: TEXT_FONT_IDS },
  heading: { values: THEME_FONT_IDS },
  'label-font': { values: THEME_FONT_IDS },
  'number-font': { values: THEME_FONT_IDS },
  corners: { values: THEME_CORNER_PRESETS },
  'card-corners': { values: THEME_CORNER_PRESETS },
  'button-corners': { values: THEME_CORNER_PRESETS },
  'field-corners': { values: THEME_CORNER_PRESETS },
  density: { values: THEME_DENSITY_PRESETS },
  shadows: { values: THEME_SHADOW_PRESETS },
  borders: { values: THEME_BORDER_PRESETS },
  lines: { values: THEME_LINE_PRESETS },
  icons: { values: ['lucide', 'sharp', 'geometric', 'minimal'], initial: 'lucide' },
};

/** Every setting of a theme code, in the order in which a code lists them. */
export const THEME_SETTINGS: readonly ThemeSettingRule[] = [
  ...(Object.keys(RULES) as (keyof typeof RULES)[]).map((name) => ({ name, ...RULES[name] })),
  ...CHART_RULES,
  ...FORM_RULES,
];

/** A theme code that cannot be read. The message names the part and what it can be. */
export class ThemeCodeError extends Error {
  /** Error name, for callers that cannot use `instanceof`. */
  override readonly name = 'ThemeCodeError';
}

/** The setting whose name starts the part. The longest name wins: `primary-dark` over `primary`. */
function ruleOf(part: string): ThemeSettingRule | undefined {
  return THEME_SETTINGS.filter(({ name }) => part.startsWith(`${name}-`))
    .sort((a, b) => b.name.length - a.name.length)[0];
}

function expected({ values, patternHint }: ThemeSettingRule): string {
  if (values && patternHint) return `one of ${values.join(', ')}, or ${patternHint}`;
  return values ? `one of ${values.join(', ')}` : 'a color with six hex digits, for example 0f7a5a';
}

function readValue(rule: ThemeSettingRule, value: string): string {
  if (
    rule.values
      ? rule.values.includes(value) || Boolean(rule.pattern?.test(value))
      : /^[0-9a-f]{6}$/.test(value)
  ) {
    return rule.values ? value : `#${value}`;
  }
  throw new ThemeCodeError(
    `"${value}" is not a value of "${rule.name}". It takes ${expected(rule)}.`,
  );
}

function checkTheme(theme: string): void {
  if (TOKEN_PRESETS.some(({ id }) => id === theme)) return;
  throw new ThemeCodeError(
    `There is no theme "${theme}". Themes: ${TOKEN_PRESETS.map(({ id }) => id).join(', ')}.`,
  );
}

/**
 * Read a theme code. The settings can have any order.
 *
 * Throws a {@link ThemeCodeError} for an unknown theme, setting or value. Nothing is skipped,
 * because the application would then look different from the code without a message.
 */
export function parseThemeCode(code: string): ThemeChoice {
  if (code.length > THEME_CODE_MAX_LENGTH) {
    throw new ThemeCodeError(`A theme code has at most ${THEME_CODE_MAX_LENGTH} characters.`);
  }
  if (!/^ns2_[a-z0-9-]+(?:\.[a-z0-9_-]+)*$/.test(code)) {
    throw new ThemeCodeError(
      `A theme code starts with ${THEME_CODE_PREFIX} and a theme, followed by settings such as ".primary-0f7a5a". It has only small letters, digits, ".", "-" and "_".`,
    );
  }
  const [theme = '', ...parts] = code.slice(THEME_CODE_PREFIX.length).split('.');
  checkTheme(theme);
  const found = new Map<ThemeSettingName, string>();
  for (const part of parts) {
    const rule = ruleOf(part);
    if (!rule) {
      const known = THEME_SETTINGS.find(({ name }) => name === part);
      if (known) {
        throw new ThemeCodeError(`"${part}" has no value. It takes ${expected(known)}.`);
      }
      throw new ThemeCodeError(
        `There is no setting "${part}". Settings: ${
          THEME_SETTINGS.map(({ name }) => name).join(', ')
        }. A code from a newer NetScript needs that version.`,
      );
    }
    if (found.has(rule.name)) {
      throw new ThemeCodeError(`The setting "${rule.name}" is in the code twice.`);
    }
    found.set(rule.name, readValue(rule, part.slice(rule.name.length + 1)));
  }
  return {
    theme,
    settings: Object.fromEntries(
      THEME_SETTINGS.flatMap(({ name, initial }) => {
        const value = found.get(name);
        return value === undefined || value === initial ? [] : [[name, value]];
      }),
    ),
  };
}

/**
 * Write a theme code. Equal choices give equal codes: the order is fixed, and a value that every
 * theme has is left out. Throws a {@link ThemeCodeError} for a choice that a code cannot hold.
 */
export function formatThemeCode({ theme, settings }: ThemeChoice): string {
  const unknown = Object.entries(settings).find(([name, value]) =>
    value !== undefined && !THEME_SETTINGS.some((rule) => rule.name === name)
  );
  if (unknown) throw new ThemeCodeError(`A theme code cannot hold "${unknown[0]}".`);
  checkTheme(theme);
  const parts = THEME_SETTINGS.flatMap((rule) => {
    const value = settings[rule.name];
    if (value === undefined || value === rule.initial) return [];
    const written = value.toLowerCase();
    // Each value is checked alone, so that a value cannot bring another setting into the code.
    const part = rule.values ? written : written.replace(/^#/, '');
    readValue(rule, part);
    return [`${rule.name}-${part}`];
  });
  return THEME_CODE_PREFIX + [theme, ...parts].join('.');
}
