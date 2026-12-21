/** Labels for the static color controls and the choices loaded on shuffle. */
import {
  THEME_AREA_SURFACES,
  THEME_BORDER_PRESETS,
  THEME_CORNER_PRESETS,
  THEME_DENSITY_PRESETS,
  THEME_ERROR_PALETTES,
  THEME_GRAY_NAMES,
  THEME_GROUND_PRESETS,
  THEME_INITIAL_SCHEMES,
  THEME_LINE_PRESETS,
  THEME_SHADOW_PRESETS,
  THEME_TINT_LEVELS,
  type ThemeGroundPreset,
} from '../../../packages/fresh-ui/src/tokens/theme/theme-contract.ts';

/** A value to choose. Its id is the one of the theme code, and its label is the same word. */
export interface SurfaceChoice {
  readonly id: string;
  readonly label: string;
  /** What the value looks like in each mode. */
  readonly detail?: Readonly<Record<'light' | 'dark', string>>;
}
const named = (id: string): SurfaceChoice => ({ id, label: id[0].toUpperCase() + id.slice(1) });

/** Grays to choose from in the builder. A slider takes every other hue. */
export const GRAY_CHOICES: readonly SurfaceChoice[] = THEME_GRAY_NAMES.map(named);
/** How much of its color a gray shows. */
export const TINT_CHOICES: readonly SurfaceChoice[] = THEME_TINT_LEVELS.map(named);
const GROUND_DETAILS: Readonly<
  Record<ThemeGroundPreset, readonly [light: string, dark: string]>
> = {
  white: ['A white page with white cards', 'A dark page with cards in the same shade'],
  soft: ['A light gray page with white cards', 'A dark page with slightly lighter cards'],
  tinted: ['A gray page with light gray cards', 'A dark page with clearly lighter cards'],
  paper: ['Page and cards in the same light gray', 'In dark mode the same as White'],
  deep: ['The darkest page, with lighter cards', 'The darkest page, with slightly lighter cards'],
};
/** The page, and the cards on it. */
export const GROUND_CHOICES: readonly SurfaceChoice[] = THEME_GROUND_PRESETS.map((id) => {
  const [light, dark] = GROUND_DETAILS[id];
  return { ...named(id), detail: { light, dark } };
});

/** Colors of the sidebar and of the top bar. */
export const AREA_CHOICES: readonly SurfaceChoice[] = THEME_AREA_SURFACES.map(named);
/** The mode for a visitor who has not chosen one. */
export const SCHEME_CHOICES: readonly SurfaceChoice[] = THEME_INITIAL_SCHEMES.map(named);
/** Colors of errors and delete buttons. */
export const ERROR_CHOICES: readonly SurfaceChoice[] = THEME_ERROR_PALETTES.map(named);

/** Values of each shape setting. */
export const CORNER_CHOICES: readonly SurfaceChoice[] = THEME_CORNER_PRESETS.map(named);
export const DENSITY_CHOICES: readonly SurfaceChoice[] = THEME_DENSITY_PRESETS.map(named);
export const SHADOW_CHOICES: readonly SurfaceChoice[] = THEME_SHADOW_PRESETS.map(named);
export const BORDER_CHOICES: readonly SurfaceChoice[] = THEME_BORDER_PRESETS.map(named);
export const LINE_CHOICES: readonly SurfaceChoice[] = THEME_LINE_PRESETS.map(named);

/** Brand colors to choose from in the builder. A color picker and a field take every other color. */
export const BRAND_CHOICES = [
  { label: 'Blue', color: '#2563eb' },
  { label: 'Indigo', color: '#4f46e5' },
  { label: 'Violet', color: '#7c3aed' },
  { label: 'Fuchsia', color: '#c026d3' },
  { label: 'Pink', color: '#db2777' },
  { label: 'Rose', color: '#e11d48' },
  { label: 'Red', color: '#dc2626' },
  { label: 'Orange', color: '#ea580c' },
  { label: 'Amber', color: '#d97706' },
  { label: 'Yellow', color: '#ca8a04' },
  { label: 'Lime', color: '#65a30d' },
  { label: 'Green', color: '#16a34a' },
  { label: 'Emerald', color: '#059669' },
  { label: 'Teal', color: '#0d9488' },
  { label: 'Cyan', color: '#0891b2' },
  { label: 'Sky', color: '#0284c7' },
  { label: 'Slate', color: '#475569' },
  { label: 'Black', color: '#18181b' },
] as const;
