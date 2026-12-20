/** Supported schemes evaluated by CSS token contrast and brand generation. */
export type CssTokenScheme = 'light' | 'dark';

/** Supported `--radius` presets for the brand theme generator. */
export const BRAND_RADIUS_PRESETS = ['sharp', 'default', 'soft'] as const;

/** Named corner-radius scale accepted by `netscript ui:theme --radius`. */
export type BrandRadiusPreset = typeof BRAND_RADIUS_PRESETS[number];

/** Named neutral gray families accepted by `generateBrandTheme` and `ui:theme --gray`. */
export const THEME_GRAY_NAMES = [
  'neutral',
  'slate',
  'zinc',
  'stone',
  'sand',
  'mauve',
  'olive',
  'mist',
  'rose',
] as const;

/** Named neutral gray family. */
export type ThemeGrayName = typeof THEME_GRAY_NAMES[number];

/** An own gray: `hue-0` to `hue-359`, as whole degrees without leading zeros. */
export const THEME_GRAY_HUE: RegExp = /^hue-(?:0|[1-9]\d?|[12]\d\d|3[0-5]\d)$/;

/** Whether a value names a gray family or an own hue from `hue-0` to `hue-359`. */
export function isThemeGray(value: string): boolean {
  return (THEME_GRAY_NAMES as readonly string[]).includes(value) || THEME_GRAY_HUE.test(value);
}

/** Supported tint strengths for neutral surfaces and borders. */
export const THEME_TINT_LEVELS = ['low', 'medium', 'high'] as const;

/** Tint strength accepted by `generateBrandTheme` and `ui:theme --tint`. */
export type ThemeTintLevel = typeof THEME_TINT_LEVELS[number];

/** How light the page and the cards on it can be. */
export const THEME_GROUND_PRESETS = ['white', 'soft', 'tinted', 'paper', 'deep'] as const;

/** How light the page and the cards are, for `generateBrandTheme` and `ui:theme --ground`. */
export type ThemeGroundPreset = typeof THEME_GROUND_PRESETS[number];

/** Surface options for the sidebar and top bar areas. */
export const THEME_AREA_SURFACES = ['page', 'light', 'dark', 'brand'] as const;

/** Surface option accepted by `generateBrandTheme` and `ui:theme --sidebar` / `--topbar`. */
export type ThemeAreaSurface = typeof THEME_AREA_SURFACES[number];

/** Areas of the page that can take their own color rule in `assets/tokens.css`. */
export const THEME_AREA_NAMES = ['sidebar', 'topbar'] as const;

/** Area of the page whose tokens are overridden by an area rule. */
export type ThemeAreaName = typeof THEME_AREA_NAMES[number];

/** Mode shown to a new visitor before they choose light or dark in the browser. */
export const THEME_INITIAL_SCHEMES = ['device', 'light', 'dark'] as const;

/** Initial color scheme accepted by `ui:theme --scheme` and theme codes. */
export type ThemeInitialScheme = typeof THEME_INITIAL_SCHEMES[number];

/** Hue options for error and destructive roles. */
export const THEME_ERROR_PALETTES = ['orange', 'crimson', 'magenta'] as const;

/** Error color palette accepted by `generateBrandTheme` and `ui:theme --errors`. */
export type ThemeErrorPalette = typeof THEME_ERROR_PALETTES[number];

/** Corner-radius scale accepted by `generateBrandTheme`, `ui:theme`, and theme codes. */
export const THEME_CORNER_PRESETS = ['sharp', 'small', 'medium', 'large', 'round'] as const;

/** Corner-radius scale for `--corners`, `--card-corners`, `--button-corners`, and `--field-corners`. */
export type ThemeCornerPreset = typeof THEME_CORNER_PRESETS[number];

/** Density levels accepted by `generateBrandTheme`, `ui:theme --density`, and theme codes. */
export const THEME_DENSITY_PRESETS = [
  'dense',
  'compact',
  'comfortable',
  'chunky',
  'airy',
] as const;

/** Density level for heights, paddings, and gaps. */
export type ThemeDensityPreset = typeof THEME_DENSITY_PRESETS[number];

/** Shadow styles accepted by `generateBrandTheme`, `ui:theme --shadows`, and theme codes. */
export const THEME_SHADOW_PRESETS = [
  'none',
  'menus',
  'soft',
  'float',
  'deep',
  'offset',
  'block',
] as const;

/** Shadow style for cards, controls, menus, and floating top bars. */
export type ThemeShadowPreset = typeof THEME_SHADOW_PRESETS[number];

/** Border-width presets accepted by `generateBrandTheme`, `ui:theme --borders`, and theme codes. */
export const THEME_BORDER_PRESETS = ['thin', 'medium', 'thick'] as const;

/** Border-width preset (`thin`: 1px, `medium`: 1.5px, `thick`: 2px). */
export type ThemeBorderPreset = typeof THEME_BORDER_PRESETS[number];

/** Line-contrast presets accepted by `generateBrandTheme`, `ui:theme --lines`, and theme codes. */
export const THEME_LINE_PRESETS = ['quiet', 'clear', 'ink'] as const;

/** Line-contrast preset for card borders and structural rules. */
export type ThemeLinePreset = typeof THEME_LINE_PRESETS[number];

/** Map legacy `--radius` names (`sharp`, `default`, `soft`) to canonical `--corners` names. */
export function radiusToCorners(radius: BrandRadiusPreset): ThemeCornerPreset {
  if (radius === 'default') return 'medium';
  if (radius === 'soft') return 'large';
  return 'sharp';
}

/** Delimiter opening the brand-knob override section in `assets/tokens.css`. */
export const BRAND_THEME_START_MARKER = '/* netscript:brand-theme:start */';

/** Delimiter closing the brand-knob override section in `assets/tokens.css`. */
export const BRAND_THEME_END_MARKER = '/* netscript:brand-theme:end */';

/** Delimiter opening the CLI-managed upstream token section in `assets/tokens.css`. */
export const MANAGED_TOKENS_START_MARKER = '/* netscript:managed-tokens:start */';

/** Delimiter closing the CLI-managed upstream token section in `assets/tokens.css`. */
export const MANAGED_TOKENS_END_MARKER = '/* netscript:managed-tokens:end */';

/** One measured contrast pair extracted from an application's `assets/tokens.css`. */
export interface CssContrastMeasurement {
  /** Color scheme (`light` or `dark`) in which this pair was evaluated. */
  readonly scheme: CssTokenScheme;
  /** Area of the page (`sidebar` or `topbar`), omitted for the root stylesheet. */
  readonly area?: ThemeAreaName;
  /** Stable pair identifier (`<foreground>/<background>`). */
  readonly pair: string;
  /** Foreground custom property name without `--ns-`. */
  readonly foregroundRole: string;
  /** Background custom property name without `--ns-`. */
  readonly backgroundRole: string;
  /** Rendered opaque sRGB hex foreground color, or raw value when unresolvable. */
  readonly foreground: string;
  /** Rendered opaque sRGB hex background color, or raw value when unresolvable. */
  readonly background: string;
  /** Measured WCAG 2.1 contrast ratio (`0` when unresolvable). */
  readonly ratio: number;
  /** Required WCAG AA minimum ratio (`4.5` for text, `3` for focus ring). */
  readonly minimum: number;
  /** Whether the measured ratio meets or exceeds `minimum`. */
  readonly passed: boolean;
  /** Diagnostic explanation when a pair could not be resolved or was redefined in unsupported media. */
  readonly reason?: string;
}

/** One failing contrast pair reported for an application's `assets/tokens.css`. */
export interface CssContrastFailure {
  /** Color scheme (`light` or `dark`) in which the failure occurred. */
  readonly scheme: CssTokenScheme;
  /** Area of the page (`sidebar` or `topbar`), omitted for the root stylesheet. */
  readonly area?: ThemeAreaName;
  /** Stable pair identifier (`<foreground>/<background>`). */
  readonly pair: string;
  /** Foreground custom property name without `--ns-`. */
  readonly foregroundRole: string;
  /** Background custom property name without `--ns-`. */
  readonly backgroundRole: string;
  /** Rendered opaque sRGB hex foreground color, or raw value when unresolvable. */
  readonly foreground: string;
  /** Rendered opaque sRGB hex background color, or raw value when unresolvable. */
  readonly background: string;
  /** Measured WCAG 2.1 contrast ratio (`0` when unresolvable). */
  readonly ratio: number;
  /** Required WCAG AA minimum ratio (`4.5` for text, `3` for focus ring). */
  readonly minimum: number;
  /** Diagnostic explanation when a pair could not be resolved or was redefined in unsupported media. */
  readonly reason?: string;
}

/** Aggregate WCAG AA contrast verdict over an application's `assets/tokens.css`. */
export interface CssTokenContrastReport {
  /** Total number of pairs evaluated across Light and Dark schemes. */
  readonly checks: number;
  /** Count of pairs that met their required contrast ratio. */
  readonly passed: number;
  /** Every evaluated pair with measured ratio and rendered sRGB colors. */
  readonly results: readonly CssContrastMeasurement[];
  /** Pairs whose measured contrast ratio fell below their required threshold or failed to resolve. */
  readonly failures: readonly CssContrastFailure[];
}

/** Options accepted by `checkTokensCssContrast`. */
export interface CheckTokensCssContrastOptions {
  /**
   * Authoritative token preset id from app configuration (`tokens.config.json` or
   * `assets/theme-preset.json`). When omitted, preset identity is derived strictly from the
   * NetScript-generated block and never from app CSS.
   */
  readonly preset?: string;
}

/** Input accepted by `generateBrandTheme` to rewrite the brand settings in `assets/tokens.css`. */
export interface BrandThemeInput {
  /** Existing contents of the application's `assets/tokens.css`. */
  readonly existingCss: string;
  /**
   * Optional authoritative token preset id from app configuration. When omitted, preset identity
   * is derived strictly from the NetScript-generated block and never from app CSS.
   */
  readonly preset?: string;
  /** Brand primary color (any opaque CSS color accepted by Color.js, e.g. `#2563eb` or `oklch(...)`). */
  readonly primary?: string;
  /** Optional brand color for the dark scheme. Without it, dark mode keeps `primary` if it shows. */
  readonly primaryDark?: string;
  /** Optional neutral gray family (`neutral`, `slate`, …, `rose`) or OKLCH hue (`hue-0` to `hue-359`). */
  readonly gray?: string;
  /** Optional tint strength (`low`, `medium`, or `high`). `medium` is the initial value. */
  readonly tint?: ThemeTintLevel;
  /** Optional: how light the page and the cards are (`white`, `soft`, `tinted`, `paper`, or `deep`). */
  readonly ground?: ThemeGroundPreset;
  /** Optional sidebar surface (`page`, `light`, `dark`, or `brand`). */
  readonly sidebar?: ThemeAreaSurface;
  /** Optional top bar surface (`page`, `light`, `dark`, or `brand`). */
  readonly topbar?: ThemeAreaSurface;
  /** Optional hue for error and destructive roles (`orange`, `crimson`, or `magenta`). */
  readonly errors?: ThemeErrorPalette;
  /** Optional corner-radius scale (`sharp`, `default`, or `soft`). Alias of `corners`. */
  readonly radius?: BrandRadiusPreset;
  /** Optional corner-radius scale for every corner role. Cannot be combined with `radius`. */
  readonly corners?: ThemeCornerPreset;
  /** Optional corner-radius scale for cards, dialogs, sheets, and menus. Wins over `corners`. */
  readonly cardCorners?: ThemeCornerPreset;
  /** Optional corner-radius scale for buttons, navigation items, tabs, and badges. Wins over `corners`. */
  readonly buttonCorners?: ThemeCornerPreset;
  /** Optional corner-radius scale for inputs, selects, and text areas. Wins over `corners`. */
  readonly fieldCorners?: ThemeCornerPreset;
  /** Optional density preset (`dense`, `compact`, `comfortable`, `chunky`, or `airy`). */
  readonly density?: ThemeDensityPreset;
  /** Optional shadow style (`none`, `menus`, `soft`, `float`, `deep`, `offset`, or `block`). */
  readonly shadows?: ThemeShadowPreset;
  /** Optional border width (`thin`, `medium`, or `thick`). */
  readonly borders?: ThemeBorderPreset;
  /** Optional contrast of card borders and rules (`quiet`, `clear`, or `ink`). */
  readonly lines?: ThemeLinePreset;
  /** Optional sans-serif brand font family or CSS font stack (outside the catalog). */
  readonly font?: string;
  /** Optional catalog font id for body copy (`--body`). Cannot be combined with `font`. */
  readonly body?: string;
  /** Optional catalog font id for headings (`--heading`). */
  readonly heading?: string;
  /** Optional catalog font id for labels and eyebrows (`--label-font`). */
  readonly labelFont?: string;
  /** Optional catalog font id for tabular data and numbers (`--number-font`). */
  readonly numberFont?: string;
}

/** One role that took a shade other than the requested color to reach its contrast minimum. */
export interface BrandColorAdjustment {
  /** Color scheme (`light` or `dark`) of the corrected role. */
  readonly scheme: CssTokenScheme;
  /** Area of the page (`sidebar` or `topbar`), omitted for the root stylesheet. */
  readonly area?: ThemeAreaName;
  /** Custom property name without `--ns-`, for example `ring` or `primary-text`. */
  readonly role: string;
  /** The color before the correction, in sRGB hex. */
  readonly requested: string;
  /** The closest shade that passes, in sRGB hex. */
  readonly applied: string;
  /** Contrast minimum that the requested color misses (`4.5` for text, `3` for other marks). */
  readonly minimum: number;
}

/** Validated output produced by `generateBrandTheme` before writing `assets/tokens.css`. */
export interface BrandThemeResult {
  /** Rewritten `assets/tokens.css` preserving all non-brand tokens and original line endings. */
  readonly css: string;
  /** Custom property names rewritten by this brand theme application. */
  readonly changedTokens: readonly string[];
  /** Full Light and Dark WCAG AA contrast report over the resulting stylesheet. */
  readonly contrast: CssTokenContrastReport;
  /** Roles that took the closest passing shade instead of the requested color. */
  readonly adjustments: readonly BrandColorAdjustment[];
  /** Resolved Light-mode primary color in sRGB hex, when `--primary` was provided. */
  readonly lightPrimary?: string;
  /** Resolved Dark-mode primary color in sRGB hex, when `--primary` or `--primary-dark` was provided. */
  readonly darkPrimary?: string;
  /** Resolved Light-mode primary foreground in sRGB hex, when `--primary` was provided. */
  readonly lightPrimaryFg?: string;
  /** Resolved Dark-mode primary foreground in sRGB hex, when `--primary` or `--primary-dark` was provided. */
  readonly darkPrimaryFg?: string;
  /** Applied gray family or `hue-N`, when `--gray` was provided. */
  readonly gray?: string;
  /** Applied tint strength, when `--tint` was provided. */
  readonly tint?: ThemeTintLevel;
  /** Applied ground, when `--ground` was provided. */
  readonly ground?: ThemeGroundPreset;
  /** Applied sidebar surface, when `--sidebar` was provided. */
  readonly sidebar?: ThemeAreaSurface;
  /** Applied top bar surface, when `--topbar` was provided. */
  readonly topbar?: ThemeAreaSurface;
  /** Applied error color palette, when `--errors` was provided. */
  readonly errors?: ThemeErrorPalette;
  /** Resolved Light-mode error color (`--ns-destructive`) in sRGB hex. */
  readonly lightError?: string;
  /** Resolved Dark-mode error color (`--ns-destructive`) in sRGB hex. */
  readonly darkError?: string;
  /** Modes in which the chosen brand and error colors may look alike. */
  readonly similarErrors?: readonly CssTokenScheme[];
  /** Another error color, when the brand color is hard to tell apart from the present one. */
  readonly suggestedErrors?: ThemeErrorPalette;
  /** Applied radius preset, when `--radius` was provided. */
  readonly radius?: BrandRadiusPreset;
  /** Applied corner-radius scale, when `--corners` or `--radius` was provided. */
  readonly corners?: ThemeCornerPreset;
  /** Applied card corner-radius scale, when `--card-corners` was provided. */
  readonly cardCorners?: ThemeCornerPreset;
  /** Applied button corner-radius scale, when `--button-corners` was provided. */
  readonly buttonCorners?: ThemeCornerPreset;
  /** Applied field corner-radius scale, when `--field-corners` was provided. */
  readonly fieldCorners?: ThemeCornerPreset;
  /** Applied density preset, when `--density` was provided. */
  readonly density?: ThemeDensityPreset;
  /** Applied shadow style, when `--shadows` was provided. */
  readonly shadows?: ThemeShadowPreset;
  /** Applied border width preset, when `--borders` was provided. */
  readonly borders?: ThemeBorderPreset;
  /** Applied line contrast preset, when `--lines` was provided. */
  readonly lines?: ThemeLinePreset;
  /** Normalized sans-serif font stack, when `--font` was provided. */
  readonly font?: string;
  /** Applied catalog font id for body copy, when `--body` was provided. */
  readonly body?: string;
  /** Applied catalog font id for headings, when `--heading` was provided. */
  readonly heading?: string;
  /** Applied catalog font id for labels and eyebrows, when `--label-font` was provided. */
  readonly labelFont?: string;
  /** Applied catalog font id for tabular data and numbers, when `--number-font` was provided. */
  readonly numberFont?: string;
  /**
   * Google Fonts `css2` import URLs for the fonts still used by the theme after applying catalog
   * font settings. Present only when at least one catalog font setting was provided.
   */
  readonly fontImports?: readonly string[];
}

/** Result of merging an upstream token stylesheet into an existing `assets/tokens.css`. */
export interface ManagedTokensMergeResult {
  /** Resulting `assets/tokens.css` preserving original line endings and app-owned overrides. */
  readonly css: string;
  /** Whether the output differs from the existing stylesheet. */
  readonly changed: boolean;
  /** True when a pre-marker file was upgraded into delimited managed markers. */
  readonly wrappedLegacyFile: boolean;
  /** True when app-owned CSS or extracted overrides were preserved outside the managed block. */
  readonly preservedCustomCss: boolean;
  /** `--ns-*` tokens added by the upstream managed block. */
  readonly addedTokens: readonly string[];
  /** `--ns-*` tokens updated by the upstream managed block (excluding kept local overrides). */
  readonly updatedTokens: readonly string[];
  /** `--ns-*` tokens removed by the upstream managed block (excluding kept user-added tokens). */
  readonly removedTokens: readonly string[];
  /** Local token overrides and user-added tokens preserved in the app-owned section. */
  readonly keptTokens: readonly string[];
}

/** Outcome of preserving brand blocks and app-owned sections during a token rebuild. */
export interface RebuiltTokensPreserveResult {
  /** Whether existing app-owned sections or brand blocks could be preserved safely. */
  readonly ok: boolean;
  /** Resulting `assets/tokens.css` when `ok` is true. */
  readonly css?: string;
  /** Whether a brand block or managed app-owned trailing section was preserved. */
  readonly preserved: boolean;
  /** The stylesheet addresses of the fonts that the preserved brand block chose from the catalog. */
  readonly fontImports?: readonly string[];
  /** The density that the preserved brand block sets. */
  readonly density?: ThemeDensityPreset;
  /** Actionable explanation when `ok` is false and `--force` is required to overwrite. */
  readonly reason?: string;
}

/** Known `@supports` feature layers emitted by NetScript's token compiler and brand generator. */
export type GeneratedSupportsLayer = 'oklch' | 'oklch-and-mix' | 'linear-easing';

/** One parsed CSS declaration inside a rule body. */
export interface CssDeclaration {
  readonly property: string;
  readonly value: string;
  readonly raw: string;
  readonly line?: number;
}

/** One syntax or structural violation found in the preamble, markers, or a generated block. */
export interface GeneratedCssViolation {
  readonly line: number;
  readonly token?: string;
  readonly reason: string;
}

/** One conservative lexical conflict found in the app-owned CSS region outside generated blocks. */
export interface AppCssConflict {
  readonly line: number;
  readonly token: string;
  readonly reason: string;
}

/** One top-level CSS segment (comment, rule block, or at-rule). */
export interface TopLevelCssBlock {
  readonly kind: 'comment' | 'rule' | 'at-rule';
  readonly raw: string;
  readonly header: string;
  readonly body: string;
}

/** One parsed single selector in NetScript's finite generated selector grammar. */
export interface ParsedGeneratedSelector {
  readonly raw: string;
  readonly isRoot: boolean;
  readonly theme?: string;
  readonly flavor?: string;
  readonly scheme?: CssTokenScheme;
  readonly notTheme?: boolean;
  readonly notFlavor?: boolean;
  readonly notSchemeDark?: boolean;
  readonly area?: ThemeAreaName;
  readonly specificity: number;
}

/** One strictly validated NetScript-generated CSS rule block. */
export interface GeneratedCssRule {
  readonly selectors: readonly string[];
  readonly parsedSelectors: readonly ParsedGeneratedSelector[];
  readonly nsDeclarations: Readonly<Record<string, string>>;
  readonly area?: ThemeAreaName;
  readonly supportsLayer?: GeneratedSupportsLayer;
  readonly sourceHeader: string;
  readonly line: number;
  readonly order: number;
}

/** Active preset root attributes inferred from `assets/tokens.css`. */
export interface ActiveCssPresetContext {
  readonly language?: string;
  readonly flavor?: string;
  readonly lightSelectors: readonly string[];
  readonly darkSelectors: readonly string[];
}
