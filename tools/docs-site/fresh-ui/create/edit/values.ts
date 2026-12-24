/** What a setting can take at its part, and the words for it. */
import { COMPONENT_FORMS } from '../../../../../packages/fresh-ui/src/tokens/theme/component-forms.ts';
import { CHART_RULES } from '../../../../../packages/fresh-ui/src/tokens/theme/chart-settings.ts';
import { findCatalogFont } from '../../../../../packages/fresh-ui/src/tokens/theme/font-catalog.ts';
import {
  THEME_AREA_SURFACES,
  THEME_BORDER_PRESETS,
  THEME_CORNER_PRESETS,
  THEME_GROUND_PRESETS,
  THEME_LINE_PRESETS,
  THEME_SHADOW_PRESETS,
} from '../../../../../packages/fresh-ui/src/tokens/theme/theme-contract.ts';
import { DEFAULT_ICON_LIBRARY, ICON_LIBRARIES } from '../../catalog.ts';
import { capital } from '../text.ts';

/** Fonts that a part can take at its place. The list of settings has all of them. */
const FONTS: Readonly<Record<string, readonly string[]>> = {
  heading: [
    'newsreader',
    'instrument-serif',
    'playfair-display',
    'lora',
    'inter',
    'manrope',
    'bricolage-grotesque',
    'fredoka',
    'roboto-slab',
    'space-grotesk',
    'geist',
  ],
  'label-font': [
    'inter',
    'geist',
    'geist-mono',
    'space-mono',
    'ibm-plex-mono',
    'hanken-grotesk',
    'instrument-sans',
  ],
  'number-font': [
    'geist-mono',
    'ibm-plex-mono',
    'space-mono',
    'jetbrains-mono',
    'fragment-mono',
    'dm-mono',
    'inter',
  ],
};

const VALUES: Readonly<Record<string, readonly string[]>> = {
  ...FONTS,
  ...COMPONENT_FORMS,
  ...Object.fromEntries(CHART_RULES.map(({ name, values }) => [name, values])),
  'button-corners': THEME_CORNER_PRESETS,
  'field-corners': THEME_CORNER_PRESETS,
  'card-corners': THEME_CORNER_PRESETS,
  shadows: THEME_SHADOW_PRESETS,
  borders: THEME_BORDER_PRESETS,
  lines: THEME_LINE_PRESETS,
  ground: THEME_GROUND_PRESETS,
  sidebar: THEME_AREA_SURFACES,
  topbar: THEME_AREA_SURFACES,
};

export const isFont = (setting: string): boolean => Object.hasOwn(FONTS, setting);
export const familyOf = (font: string): string => findCatalogFont(font)!.family;

/** Every value of a setting. An empty value is the one of the theme. */
export const valuesOf = (setting: string): readonly string[] =>
  setting === 'icons' ? ICON_LIBRARIES.map(({ id }) => id) : ['', ...VALUES[setting]];

/** The value that is in use. Every theme has the same icons. */
export const valueNow = (setting: string, own = ''): string =>
  own || (setting === 'icons' ? DEFAULT_ICON_LIBRARY : '');

export function wordOf(setting: string, value: string): string {
  if (!value) return 'Theme';
  return isFont(setting) ? familyOf(value) : capital(value);
}

const TABS: Readonly<Record<string, string>> = {
  'button-corners': 'Corners',
  'field-corners': 'Corners',
  'card-corners': 'Corners',
  focus: 'Focus',
  'label-font': 'Font',
  shadows: 'Shadow',
  borders: 'Border',
  lines: 'Lines',
  'chart-curve': 'Curve',
  'chart-marks': 'Marks',
  'chart-axis': 'Axis',
  'chart-grid': 'Grid',
  'chart-readout': 'Readout',
  'chart-highlight': 'Highlight',
};
/** The word on the tab of a setting. */
export const tabOf = (setting: string): string => TABS[setting] ?? 'Form';
