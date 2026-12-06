/** Supported schemes evaluated by CSS token contrast and brand generation. */
export type CssTokenScheme = 'light' | 'dark';

/** Supported `--radius` presets for the brand theme generator. */
export const BRAND_RADIUS_PRESETS = ['sharp', 'default', 'soft'] as const;

/** Named corner-radius scale accepted by `netscript ui:theme --radius`. */
export type BrandRadiusPreset = typeof BRAND_RADIUS_PRESETS[number];

/** Delimiter opening the brand-knob override section in `assets/tokens.css`. */
export const BRAND_THEME_START_MARKER = '/* netscript:brand-theme:start */';

/** Delimiter closing the brand-knob override section in `assets/tokens.css`. */
export const BRAND_THEME_END_MARKER = '/* netscript:brand-theme:end */';

/** One measured contrast pair extracted from an application's `assets/tokens.css`. */
export interface CssContrastMeasurement {
  /** Color scheme (`light` or `dark`) in which this pair was evaluated. */
  readonly scheme: CssTokenScheme;
  /** Stable pair identifier (`<foreground>/<background>`). */
  readonly pair: string;
  /** Foreground custom property name without `--ns-`. */
  readonly foregroundRole: string;
  /** Background custom property name without `--ns-`. */
  readonly backgroundRole: string;
  /** Rendered opaque sRGB hex foreground color. */
  readonly foreground: string;
  /** Rendered opaque sRGB hex background color. */
  readonly background: string;
  /** Measured WCAG 2.1 contrast ratio. */
  readonly ratio: number;
  /** Required WCAG AA minimum ratio (`4.5` for text, `3` for focus ring). */
  readonly minimum: number;
  /** Whether the measured ratio meets or exceeds `minimum`. */
  readonly passed: boolean;
}

/** One failing contrast pair reported for an application's `assets/tokens.css`. */
export interface CssContrastFailure {
  /** Color scheme (`light` or `dark`) in which the failure occurred. */
  readonly scheme: CssTokenScheme;
  /** Stable pair identifier (`<foreground>/<background>`). */
  readonly pair: string;
  /** Foreground custom property name without `--ns-`. */
  readonly foregroundRole: string;
  /** Background custom property name without `--ns-`. */
  readonly backgroundRole: string;
  /** Rendered opaque sRGB hex foreground color. */
  readonly foreground: string;
  /** Rendered opaque sRGB hex background color. */
  readonly background: string;
  /** Measured WCAG 2.1 contrast ratio. */
  readonly ratio: number;
  /** Required WCAG AA minimum ratio (`4.5` for text, `3` for focus ring). */
  readonly minimum: number;
}

/** Aggregate WCAG AA contrast verdict over an application's `assets/tokens.css`. */
export interface CssTokenContrastReport {
  /** Total number of pairs evaluated across Light and Dark schemes. */
  readonly checks: number;
  /** Count of pairs that met their required contrast ratio. */
  readonly passed: number;
  /** Every evaluated pair with measured ratio and rendered sRGB colors. */
  readonly results: readonly CssContrastMeasurement[];
  /** Pairs whose measured contrast ratio fell below their required threshold. */
  readonly failures: readonly CssContrastFailure[];
}

/** Input accepted by `generateBrandTheme` to rewrite brand knobs in `assets/tokens.css`. */
export interface BrandThemeInput {
  /** Existing contents of the application's `assets/tokens.css`. */
  readonly existingCss: string;
  /** Brand primary color (any opaque CSS color accepted by Color.js, e.g. `#2563eb` or `oklch(...)`). */
  readonly primary?: string;
  /** Optional corner-radius scale (`sharp`, `default`, or `soft`). */
  readonly radius?: BrandRadiusPreset;
  /** Optional sans-serif brand font family or CSS font stack. */
  readonly font?: string;
}

/** Validated output produced by `generateBrandTheme` before writing `assets/tokens.css`. */
export interface BrandThemeResult {
  /** Rewritten `assets/tokens.css` preserving all non-brand tokens byte-for-byte. */
  readonly css: string;
  /** Custom property names rewritten by this brand theme application. */
  readonly changedTokens: readonly string[];
  /** Full Light and Dark WCAG AA contrast report over the resulting stylesheet. */
  readonly contrast: CssTokenContrastReport;
  /** Resolved Light-mode primary color in sRGB hex, when `--primary` was provided. */
  readonly lightPrimary?: string;
  /** Resolved Dark-mode primary color in sRGB hex, when `--primary` was provided. */
  readonly darkPrimary?: string;
  /** Resolved Light-mode primary foreground in sRGB hex, when `--primary` was provided. */
  readonly lightPrimaryFg?: string;
  /** Resolved Dark-mode primary foreground in sRGB hex, when `--primary` was provided. */
  readonly darkPrimaryFg?: string;
  /** Applied radius preset, when `--radius` was provided. */
  readonly radius?: BrandRadiusPreset;
  /** Normalized sans-serif font stack, when `--font` was provided. */
  readonly font?: string;
}
