import type { ComponentContract } from '../../../packages/fresh-ui/contracts.ts';
import type {
  ThemeSettingName,
  ThemeSettings,
} from '../../../packages/fresh-ui/src/tokens/theme/theme-code.ts';
import { FONT_SETTINGS, type FontSettings } from './font-choices.ts';
import { SHAPE_SETTINGS, type ShapeSettings } from './shape-choices.ts';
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

/** Build-time metadata; previews and visible examples share the same JSX expression. */
export interface ComponentPage {
  readonly name: string;
  readonly symbol: string;
  readonly source: string;
  readonly importStatement?: string;
  readonly description: string;
  readonly example: string;
  readonly props: readonly PropDoc[];
  readonly signatures: readonly string[];
  readonly contract?: ComponentContract;
  readonly cssTokens: readonly string[];
}

/** One implementation prop extracted from native deno doc JSON, never inferred from design. */
export interface PropDoc {
  readonly owner: string;
  readonly name: string;
  readonly type: string;
  readonly optional: boolean;
  readonly description: string;
}

/** Builder groups follow the preset table in the theme guide. */
export type PresetGroup = 'studio' | 'language' | 'platform';

/** Resolved display colors for one scheme; every value comes from the shipped token manifest. */
export interface PresetSwatch {
  readonly bg: string;
  readonly surface: string;
  /** The place of the current page in the navigation. */
  readonly active: string;
  /** The first three figure cards, and their border. */
  readonly cards: readonly string[];
  readonly line: string;
  readonly fg: string;
  readonly muted: string;
  readonly border: string;
  readonly primary: string;
  readonly primaryFg: string;
  readonly accent: string;
  /** Errors and delete buttons. */
  readonly error: string;
  /** Area background and error palette options in this scheme, for the builder. */
  readonly areaBrand?: string;
  readonly errors?: readonly string[];
  readonly chart: readonly string[];
}

/** Form of the figure cards, as `StatsGrid` draws them. */
export interface PresetShape {
  readonly radius: string;
  readonly gap: string;
  /** Border widths of a card: top, right, bottom, left. */
  readonly border: readonly string[];
  /** Left border of the first card. */
  readonly start: string;
  /** Shadow without blur, for a theme that has one. */
  readonly offset?: string;
}

/** Client-safe preset choices; effective values come from the shipped token manifest. */
export interface PresetChoice {
  readonly id: string;
  readonly code: string;
  readonly language: string;
  readonly flavor?: string;
  readonly accent: string;
  readonly density: string;
  readonly sourceDensity?: string;
  readonly values: Readonly<Record<string, string>>;
  /** Display name, for example `Studio Utility` or `macOS 27`. */
  readonly label?: string;
  readonly group?: PresetGroup;
  /** Build-only count of passing contrast pairs in both modes of the unedited theme. */
  readonly checkedPairs?: number;
  /** Build-only: the settings that come closest to the gray and the page of the theme. */
  readonly surfaces?: Required<Pick<ThemeSettings, 'gray' | 'tint' | 'ground'>>;
  /** Resolved control radius for comparing the preview with the full catalog. */
  readonly radius?: string;
  /** Build-only: the settings that come closest to the shape of the theme. */
  readonly shapeSettings?: Required<ShapeSettings>;
  /** Build-only: the font that the theme has for each font setting, by its id in the catalog. */
  readonly fonts?: Required<FontSettings>;
  /** Build-only resolved colors for builder thumbnails; never sent to the browser catalog. */
  readonly swatch?: { readonly light: PresetSwatch; readonly dark: PresetSwatch };
  /** Build-only form of the cards in the builder thumbnails. */
  readonly shape?: PresetShape;
}

/** Rebuilt on every site build; the freshness gate verifies its complete input digest. */
export interface ComponentCatalog {
  readonly inputHash: string;
  readonly componentCssSources: readonly string[];
  readonly components: readonly ComponentPage[];
  readonly presets: readonly PresetChoice[];
  /** Build-time icon picker samples keyed by icon set id. */
  readonly icons?: Readonly<Record<string, readonly string[]>>;
  readonly surfaces?: SurfaceSamples;
  readonly shapes?: ShapeSamples;
}

/** Build-time measures and colors of the shape settings, from the theme function. Sizes are in px. */
export interface ShapeSamples {
  readonly corners: Readonly<
    Record<string, { readonly card: number; readonly button: number; readonly field: number }>
  >;
  /** Height of a button, and the gap between two parts. */
  readonly density: Readonly<Record<string, { readonly height: number; readonly gap: number }>>;
  /** Shadows of a small card and a small menu, as CSS. */
  readonly shadows: Readonly<Record<string, { readonly card: string; readonly menu: string }>>;
  readonly borders: Readonly<Record<string, number>>;
  /** Colors of the border of a card and of a line in it. */
  readonly lines: Readonly<Record<string, { readonly border: string; readonly rule: string }>>;
}

/** Build-time pictures of the gray and page settings, with real colors of the theme function. */
export interface SurfaceSamples {
  /** Hue and chroma of each gray, and its steps from the page to the text. */
  readonly grays: Readonly<
    Record<string, { readonly hue: number; readonly chroma: number; readonly steps: string[] }>
  >;
  /** Page, card and line of each page setting. */
  readonly grounds: Readonly<
    Record<string, { readonly light: string[]; readonly dark: string[] }>
  >;
  /** A color for every 30 degrees of hue, from 0 to 360. */
  readonly hues: readonly string[];
  /** The chroma of a gray with an own hue. */
  readonly ownChroma: number;
}

/** Add an implemented anatomy here when its registry style item is available. */
export const COMPONENT_STYLES = [{ id: 'style-utility', label: 'Utility' }] as const;
export const COMPONENT_ROOT = '/design-system/components/';
export const PREVIEW_ROOT = '/assets/fresh-ui/';
export const DEFAULT_PRESET = 'studio-utility';

/**
 * Icon sets the preview can render. Ids mirror `ICON_SETS` in `@netscript/fresh-ui/primitives`;
 * a test fails when the two drift apart.
 */
export const ICON_LIBRARIES = [
  { id: 'lucide', label: 'Lucide', detail: 'Round caps and joins' },
  { id: 'sharp', label: 'Sharp', detail: 'Square caps, mitred joins' },
  { id: 'geometric', label: 'Geometric', detail: 'Straight segments and arcs' },
  { id: 'minimal', label: 'Minimal', detail: 'Fewer strokes, no containers' },
] as const;
export const DEFAULT_ICON_LIBRARY = 'lucide';

/** Settings that change the stylesheet of a theme. The address of a preview has the same names. */
export const STYLE_SETTINGS: readonly Exclude<ThemeSettingName, 'icons' | 'scheme'>[] = [
  'primary',
  'primary-dark',
  'gray',
  'tint',
  'ground',
  'sidebar',
  'topbar',
  'errors',
  ...FONT_SETTINGS,
  ...SHAPE_SETTINGS,
];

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

/** Acme screens rendered by the builder preview, each loaded on demand. */
export const SCREENS = [
  { id: 'overview', label: 'Overview' },
  { id: 'orders', label: 'Orders' },
  { id: 'order', label: 'Order details' },
  { id: 'components', label: 'Components' },
  { id: 'command', label: 'Search' },
] as const;
export const DEFAULT_SCREEN = 'overview';
/** HTML of the default screen, which the site build renders for the builder. */
export const FINISHED_SCREEN = 'finished-screen.html';
/** Preview page of the builder. It contains the finished default screen. */
export const SCREENS_URL: string = `${PREVIEW_ROOT}screens/`;

/** Groups, in display order, matching the preset table in the theme guide. */
export const PRESET_GROUPS: readonly { readonly id: PresetGroup; readonly label: string }[] = [
  { id: 'studio', label: 'Studio themes' },
  { id: 'language', label: 'More styles' },
  { id: 'platform', label: 'Platform themes and NS One' },
];

const PLATFORM_PRESETS: ReadonlySet<string> = new Set([
  'macos-27',
  'apple-classic',
  'fluent-2-web',
  'ns-one',
]);

/** Every preset belongs to exactly one builder group. */
export function presetGroup(id: string, language: string): PresetGroup {
  if (language === 'studio') return 'studio';
  return PLATFORM_PRESETS.has(id) ? 'platform' : 'language';
}

/** Browser metadata excludes component documentation and unused token values. */
export interface PresetCatalog {
  readonly presets: readonly PresetChoice[];
}

/** Strip build-only documentation and keep only the effective values shown by the builder. */
export function presetCatalog(catalog: ComponentCatalog): PresetCatalog {
  return {
    presets: catalog.presets.map((
      {
        checkedPairs: _checkedPairs,
        swatch: _swatch,
        shape: _shape,
        radius: _radius,
        shapeSettings: _shapeSettings,
        fonts: _fonts,
        label: _label,
        group: _group,
        surfaces: _surfaces,
        ...preset
      },
    ) => ({
      ...preset,
      values: Object.fromEntries(
        ['radius-control', 'radius-md', 'font-sans', 'font-mono', 'menu-style']
          .filter((key) => key in preset.values).map((key) => [key, preset.values[key]]),
      ),
    })),
  };
}
