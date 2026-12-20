import Color from 'npm:colorjs.io@0.5.2';
import { CONTROL_CONTRAST_MINIMUM, TEXT_CONTRAST_MINIMUM } from '../domain/contrast-contract.ts';
import { hexAlphaOf, hexOf, oklchCssOf, toSrgb } from './color-math.ts';
import { closestShade } from './contrast-shades.ts';
import type {
  BrandColorAdjustment,
  CssTokenScheme,
  ThemeGrayName,
  ThemeGroundPreset,
  ThemeTintLevel,
} from './theme-contract.ts';

/** Hue and peak OKLCH chroma of each named gray family. */
const GRAY_FAMILIES: Readonly<
  Record<ThemeGrayName, { readonly hue: number; readonly chroma: number }>
> = {
  neutral: { hue: 0, chroma: 0 },
  slate: { hue: 262, chroma: 0.018 },
  zinc: { hue: 286, chroma: 0.012 },
  stone: { hue: 60, chroma: 0.014 },
  sand: { hue: 85, chroma: 0.022 },
  mauve: { hue: 310, chroma: 0.018 },
  olive: { hue: 120, chroma: 0.018 },
  mist: { hue: 200, chroma: 0.018 },
  rose: { hue: 15, chroma: 0.02 },
};

/** Peak OKLCH chroma used for an explicit `hue-0`..`hue-359` gray. */
const CUSTOM_HUE_CHROMA = 0.02;

/** Multiplier on the peak gray chroma for each tint level. */
const TINT_STRENGTH: Readonly<Record<ThemeTintLevel, number>> = {
  low: 0.5,
  medium: 1,
  high: 2.2,
};

/** Target OKLCH lightness `[page, card]` for each ground preset in light and dark schemes. */
const GROUND_LIGHTNESS: Readonly<
  Record<
    ThemeGroundPreset,
    Readonly<Record<CssTokenScheme, readonly [page: number, card: number]>>
  >
> = {
  white: { light: [1, 1], dark: [0.2, 0.2] },
  soft: { light: [0.964, 1], dark: [0.185, 0.222] },
  tinted: { light: [0.95, 0.985], dark: [0.185, 0.235] },
  paper: { light: [0.968, 0.968], dark: [0.2, 0.2] },
  deep: { light: [0.945, 0.982], dark: [0.152, 0.184] },
};

/** Core neutral surfaces, borders, text, quiet text, and neutral chrome shared by every theme. */
const CORE_NEUTRAL_ROLES: readonly string[] = [
  'bg',
  'surface',
  'surface-raised',
  'card',
  'card-bg',
  'card-border',
  'card-fg',
  'card-footer',
  'container',
  'container-high',
  'container-highest',
  'muted',
  'muted-fg',
  'hover',
  'fg',
  'fg-subtle',
  'ink',
  'ink-fg',
  'inverse',
  'inverse-fg',
  'control-ink',
  'frame-ink',
  'border',
  'border-subtle',
  'border-hover',
  'border-strong',
  'border-control',
  'input-border',
  'kpi-border',
  'topbar-bg',
  'material-fill',
  'material-fill-strong',
  'material-stroke',
  'material-track',
  'table-head',
  'table-head-rule',
  'table-hover',
  'table-row-bg',
  'table-row-rule',
  'table-cell-rule',
  'table-zebra',
  'tabs-idle-border',
  'tooltip-bg',
  'tooltip-border',
  'tooltip-fg',
  'tooltip-kbd',
  'tooltip-muted',
  'scrollbar-thumb',
  'badge-solid-neutral-bg',
  'badge-solid-neutral-fg',
  'state-disabled-container',
  'state-disabled-fg',
  'bevel-edge',
  'bevel-glow',
  'bevel-highlight',
  'bevel-inset',
  'bevel-lip',
  'bevel-solid-highlight',
  'bevel-solid-lip',
  'control-shadow-color',
  'shadow-color',
  'shadow-overlay-color',
  'elevation-ambient',
  'elevation-key',
  'overlay',
];

/** Component-level neutral roles (normally `var()` aliases, recolored only if declared literally). */
const COMPONENT_NEUTRAL_ROLES: readonly string[] = [
  'component-card-bg',
  'component-card-fg',
  'component-card-border',
  'component-input-bg',
  'component-input-fg',
  'component-input-border',
  'component-badge-bg',
  'component-badge-fg',
  'component-table-bg',
  'component-table-fg',
  'component-table-border',
  'component-dialog-bg',
  'component-dialog-fg',
  'component-dialog-overlay',
  'component-tabs-bg',
  'component-tabs-fg',
];

/** Core roles that carry neutral surface/rule colors in some themes and brand/palette hues in others. */
const CORE_CONDITIONAL_NEUTRAL_ROLES: readonly string[] = [
  'tabs-track',
  'topbar-rule',
  'kpi-bg-1',
  'kpi-bg-2',
  'kpi-bg-3',
  'kpi-bg-4',
];

/** Active-scheme intermediate neutral roles (`*-l-*` in light, `*-d-*` in dark). */
function schemeIntermediateNeutralRoles(scheme: CssTokenScheme): readonly string[] {
  const s = scheme === 'light' ? 'l' : 'd';
  return [
    `card-${s}-bg`,
    `card-${s}-border`,
    `card-${s}-footer`,
    `topbar-${s}-bg`,
    `input-${s}`,
    `kpi-${s}-border`,
    `scrollbar-${s}-thumb`,
    `table-${s}-cell-rule`,
    `table-${s}-head`,
    `table-${s}-head-rule`,
    `table-${s}-hover`,
    `table-${s}-row-bg`,
    `table-${s}-row-rule`,
    `table-${s}-zebra`,
    `tabs-${s}-idle-border`,
    `tooltip-${s}-bg`,
    `tooltip-${s}-border`,
    `tooltip-${s}-fg`,
    `tooltip-${s}-kbd`,
    `tooltip-${s}-muted`,
    `badge-solid-${s}-neutral-bg`,
    `badge-solid-${s}-neutral-fg`,
    `effect-${s}-control-shadow`,
  ];
}

function schemeIntermediateConditionalRoles(scheme: CssTokenScheme): readonly string[] {
  const s = scheme === 'light' ? 'l' : 'd';
  return [
    `tabs-${s}-track`,
    `topbar-${s}-rule`,
    `kpi-${s}-bg-1`,
    `kpi-${s}-bg-2`,
    `kpi-${s}-bg-3`,
    `kpi-${s}-bg-4`,
  ];
}

/**
 * Neutral surfaces, borders, text and quiet text owned by each design language.
 * Brand, status, chart, code, and decorative palette roles are intentionally excluded.
 */
const LANGUAGE_NEUTRAL_ROLES: Readonly<Record<string, readonly string[]>> = {
  studio: [
    'studio-card-bg',
    'studio-card-border',
    'studio-card-footer',
    'studio-topbar-bg',
    'studio-input-border',
    'studio-kpi-border',
    'studio-table-bg',
    'studio-table-head',
    'studio-table-head-rule',
    'studio-table-hover',
    'studio-table-row-bg',
    'studio-table-row-rule',
    'studio-table-cell-rule',
    'studio-table-zebra',
    'studio-tabs-idle-border',
    'studio-code-scroll-thumb',
    'studio-button-shadow',
    'studio-badge-solid-neutral-bg',
    'studio-badge-solid-neutral-fg',
  ],
  bloom: [
    'bloom-canvas',
    'bloom-surface',
    'bloom-surface-high',
    'bloom-fg',
    'bloom-muted',
    'bloom-line',
    'bloom-outline',
    'bloom-field-edge',
    'bloom-control-outline',
    'bloom-hero',
    'bloom-on-hero',
    'bloom-ink-card',
    'bloom-on-ink-card',
  ],
  cupertino: [
    'cupertino-surface-bg',
    'cupertino-surface-card',
    'cupertino-surface-raised',
    'cupertino-surface-well',
    'cupertino-field-fill',
    'cupertino-push-fill',
    'cupertino-border-default',
    'cupertino-border-input',
    'cupertino-text-fg',
    'cupertino-text-muted',
  ],
  liquid: [
    'liquid-surface-bg',
    'liquid-surface-card',
    'liquid-surface-raised',
    'liquid-surface-well',
    'liquid-surface-zebra',
    'liquid-field-bg',
    'liquid-material-glass-control',
    'liquid-material-glass-float',
    'liquid-material-glass-sheet',
    'liquid-material-glass-sidebar',
    'liquid-material-segment-thumb',
    'liquid-border-default',
    'liquid-border-input',
    'liquid-hairline-subtle',
    'liquid-hairline-strong',
    'liquid-glass-edge',
    'liquid-toolbar-hairline',
    'liquid-toolbar-scroll-edge',
    'liquid-effect-outline',
    'liquid-effect-refraction',
    'liquid-effect-shadow',
    'liquid-effect-side',
    'liquid-effect-specular',
    'liquid-effect-specular-low',
    'liquid-effect-specular-tint',
    'liquid-sidebar-selection',
    'liquid-state-hover-overlay',
    'liquid-switch-off-track',
    'liquid-tag-gray',
    'liquid-text-fg',
    'liquid-text-muted',
  ],
  fluent: [
    'fluent-solid-base',
    'fluent-mica-tint',
    'fluent-card-default',
    'fluent-card-secondary',
    'fluent-layer-default',
    'fluent-control-default',
    'fluent-control-secondary',
    'fluent-control-tertiary',
    'fluent-control-alt-secondary',
    'fluent-control-input-active',
    'fluent-control-solid',
    'fluent-control-strong',
    'fluent-control-disabled',
    'fluent-subtle-secondary',
    'fluent-subtle-tertiary',
    'fluent-stroke-card',
    'fluent-stroke-control',
    'fluent-stroke-control-secondary',
    'fluent-stroke-control-strong',
    'fluent-stroke-divider',
    'fluent-stroke-surface',
    'fluent-elevation-control-bottom',
    'fluent-elevation-control-top',
    'fluent-text-primary',
    'fluent-text-secondary',
    'fluent-text-tertiary',
    'fluent-text-inverse',
    'fluent-text-disabled',
  ],
  pixel: [
    'pixel-face-secondary-hover',
    'pixel-lip-secondary',
    'pixel-focus-gap',
    'pixel-recess-shade',
    'pixel-tag-lip-neutral',
  ],
  tactile: [
    'tactile-surface-base',
    'tactile-surface-tone',
    'tactile-surface-well',
    'tactile-surface-disabled',
    'tactile-concave-start',
    'tactile-concave-end',
    'tactile-convex-start',
    'tactile-convex-end',
    'tactile-edge-border',
    'tactile-edge-control',
    'tactile-groove-dark',
    'tactile-groove-light',
    'tactile-inset-highlight',
    'tactile-inset-shade',
    'tactile-shadow-highlight',
    'tactile-shadow-shade',
    'tactile-led-grey',
    'tactile-led-off',
    'tactile-text-strong',
    'tactile-text-body',
    'tactile-text-muted',
    'tactile-text-disabled',
  ],
};

/** Studio roles that are neutral surfaces/rules in some flavors and brand/palette hues in others. */
const STUDIO_CONDITIONAL_NEUTRAL_ROLES: readonly string[] = [
  'studio-nav-track',
  'studio-tabs-track',
  'studio-topbar-rule',
  'studio-kpi-bg-1',
  'studio-kpi-bg-2',
  'studio-kpi-bg-3',
  'studio-kpi-bg-4',
];

type GroundSlot =
  | 'bg'
  | 'card'
  | 'surface'
  | 'surface-raised'
  | 'hover'
  | 'muted'
  | 'border-subtle'
  | 'border'
  | 'border-strong'
  | 'input-border';

interface LanguageGroundBinding {
  readonly role: string;
  readonly slot: GroundSlot;
  readonly keepAlpha?: boolean;
  readonly skipTransparent?: boolean;
}

const LANGUAGE_GROUND_BINDINGS: Readonly<Record<string, readonly LanguageGroundBinding[]>> = {
  studio: [
    { role: 'studio-card-bg', slot: 'card' },
    { role: 'studio-topbar-bg', slot: 'bg' },
    { role: 'studio-card-border', slot: 'border' },
    { role: 'studio-kpi-border', slot: 'border' },
    { role: 'studio-input-border', slot: 'input-border' },
    { role: 'studio-card-footer', slot: 'surface', skipTransparent: true },
  ],
  bloom: [
    { role: 'bloom-canvas', slot: 'bg' },
    { role: 'bloom-surface', slot: 'card' },
    { role: 'bloom-surface-high', slot: 'muted' },
    { role: 'bloom-line', slot: 'border-subtle' },
    { role: 'bloom-outline', slot: 'border' },
    { role: 'bloom-field-edge', slot: 'input-border' },
  ],
  cupertino: [
    { role: 'cupertino-surface-bg', slot: 'bg' },
    { role: 'cupertino-surface-card', slot: 'card' },
    { role: 'cupertino-surface-raised', slot: 'surface-raised' },
    { role: 'cupertino-surface-well', slot: 'muted' },
    { role: 'cupertino-field-fill', slot: 'card' },
    { role: 'cupertino-border-default', slot: 'border' },
    { role: 'cupertino-border-input', slot: 'input-border' },
  ],
  liquid: [
    { role: 'liquid-surface-bg', slot: 'bg' },
    { role: 'liquid-surface-card', slot: 'card' },
    { role: 'liquid-surface-raised', slot: 'surface-raised' },
    { role: 'liquid-surface-well', slot: 'muted' },
    { role: 'liquid-surface-zebra', slot: 'surface' },
    { role: 'liquid-field-bg', slot: 'card' },
    { role: 'liquid-border-default', slot: 'border' },
    { role: 'liquid-border-input', slot: 'input-border' },
  ],
  fluent: [
    { role: 'fluent-solid-base', slot: 'bg' },
    { role: 'fluent-mica-tint', slot: 'bg', keepAlpha: true },
    { role: 'fluent-card-default', slot: 'card' },
    { role: 'fluent-card-secondary', slot: 'surface', keepAlpha: true },
  ],
  tactile: [
    { role: 'tactile-surface-base', slot: 'bg' },
    { role: 'tactile-surface-tone', slot: 'card' },
    { role: 'tactile-surface-well', slot: 'surface' },
    { role: 'tactile-edge-border', slot: 'border' },
    { role: 'tactile-edge-control', slot: 'input-border' },
  ],
};

/** Compact RGBA color used inside the surface pass to avoid per-token Color.js allocations. */
interface Rgba {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
}

const srgbToLinear = (c: number): number => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;

const linearToSrgb = (v: number): number =>
  v <= 0.0031308 ? 12.92 * v : 1.055 * (v ** (1 / 2.4)) - 0.055;

function srgbToOklch(r: number, g: number, b: number): readonly [number, number, number] {
  const lr = srgbToLinear(r);
  const lg = srgbToLinear(g);
  const lb = srgbToLinear(b);
  const l = Math.cbrt(0.412221469470763 * lr + 0.5363325372617348 * lg + 0.0514459932675022 * lb);
  const m = Math.cbrt(0.2119034958178252 * lr + 0.6806995506452344 * lg + 0.1073969535369406 * lb);
  const s = Math.cbrt(0.0883024591900564 * lr + 0.2817188391361215 * lg + 0.6299787016738222 * lb);
  const L = 0.210454268309314 * l + 0.7936177747023054 * m - 0.0040720430116193 * s;
  const a = 1.9779985324311684 * l - 2.4285922420485799 * m + 0.450593709617411 * s;
  const bv = 0.0259040424655478 * l + 0.7827717124575296 * m - 0.8086757549230774 * s;
  const C = Math.hypot(a, bv);
  const H = C < 1e-7 ? 0 : ((Math.atan2(bv, a) * 180) / Math.PI + 360) % 360;
  return [L, C, H];
}

function oklchToRgba(L: number, C: number, H: number, alpha: number): {
  readonly rgba: Rgba;
  readonly hex: string;
  readonly oklchCss: string;
} {
  const rad = (H * Math.PI) / 180;
  const a = C * Math.cos(rad);
  const b = C * Math.sin(rad);
  const l_ = L + 0.3963377773761749 * a + 0.2158037573099136 * b;
  const m_ = L - 0.1055613458156586 * a - 0.0638541728258133 * b;
  const s_ = L - 0.0894841775298119 * a - 1.2914855480194092 * b;
  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;
  const lr = 4.076741636075959 * l - 3.307711539258062 * m + 0.2309699031821041 * s;
  const lg = -1.2684379732850313 * l + 2.6097574011058285 * m - 0.3413193760026569 * s;
  const lb = -0.004196076138675526 * l - 0.703418617935936 * m + 1.7076146940746113 * s;

  if (lr >= 0 && lr <= 1 && lg >= 0 && lg <= 1 && lb >= 0 && lb <= 1) {
    const rgba: Rgba = {
      r: linearToSrgb(lr),
      g: linearToSrgb(lg),
      b: linearToSrgb(lb),
      a: alpha,
    };
    return {
      rgba,
      hex: formatHexAlpha(rgba),
      oklchCss: formatOklchCss(L, C, C < 1e-7 ? 0 : H, alpha),
    };
  }
  const mapped = toSrgb(new Color('oklch', [L, C, H]));
  mapped.alpha = alpha;
  const [sr, sg, sb] = mapped.coords;
  return {
    rgba: { r: Number(sr), g: Number(sg), b: Number(sb), a: alpha },
    hex: hexAlphaOf(mapped),
    oklchCss: oklchCssOf(mapped),
  };
}

const byteHex = (v: number): string =>
  Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0');

function formatHexAlpha({ r, g, b, a }: Rgba): string {
  const base = `#${byteHex(r)}${byteHex(g)}${byteHex(b)}`;
  return a >= 1 ? base : base + byteHex(a);
}

const round6 = (n: number): string => String(Math.round(n * 1e6) / 1e6);

function formatOklchCss(L: number, C: number, H: number, alpha: number): string {
  return `oklch(${round6(L * 100)}% ${round6(C)} ${round6(H)}${
    alpha < 1 ? ` / ${round6(alpha)}` : ''
  })`;
}

function rgbaOf(color: Color): Rgba {
  const srgb = color.spaceId === 'srgb' ? color : toSrgb(color);
  const [r, g, b] = srgb.coords;
  return { r: Number(r), g: Number(g), b: Number(b), a: Number(color.alpha) };
}

function overRgba(fg: Rgba, bg: Rgba): Rgba {
  if (fg.a >= 1) return fg;
  if (fg.a <= 0) return bg;
  const inv = 1 - fg.a;
  return {
    r: fg.r * fg.a + bg.r * inv,
    g: fg.g * fg.a + bg.g * inv,
    b: fg.b * fg.a + bg.b * inv,
    a: 1,
  };
}

function luminance({ r, g, b }: Rgba): number {
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function wcagContrast(a: Rgba, b: Rgba): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const quantizeByte = (v: number): number => Math.round(Math.max(0, Math.min(1, v)) * 255) / 255;

function quantizeRgba({ r, g, b, a }: Rgba): Rgba {
  return {
    r: quantizeByte(r),
    g: quantizeByte(g),
    b: quantizeByte(b),
    a: a >= 1 ? 1 : quantizeByte(a),
  };
}

/** Surface settings for one scheme of a theme. */
export interface SurfaceSchemeInput {
  readonly scheme: CssTokenScheme;
  /** Design language of the theme, for example `studio` or `cupertino`. */
  readonly language?: string;
  /** Validated gray family name or `hue-0`..`hue-359`. */
  readonly gray?: string;
  /** Tint strength (`low`, `medium`, or `high`). Defaults to `medium`. */
  readonly tint?: ThemeTintLevel;
  /** Page and card lightness relation (`white`, `soft`, `tinted`, `paper`, or `deep`). */
  readonly ground?: ThemeGroundPreset;
  /** True when a brand color override will rewrite brand roles after surface derivation. */
  readonly hasBrandOverride?: boolean;
  /** Color of a theme role before the change, or `undefined` when absent or non-color. */
  readonly themeColor: (role: string) => Color | undefined;
  /** Whether a role is only a `var()` reference to another semantic role. */
  readonly isReference: (role: string) => boolean;
  /** Target role name when a role is a direct `var(--ns-*)` reference, else `undefined`. */
  readonly referenceTarget?: (role: string) => string | undefined;
  /** Whether a role follows the brand color (`primary*`, `accent*`, `ring`). */
  readonly followsPrimary?: (role: string) => boolean;
}

/** Surface declarations and contrast corrections of one scheme. Keys are complete custom property names. */
export interface SurfaceSchemeColors {
  /** Hex colors (6-digit or 8-digit with alpha), for every browser. */
  readonly base: Readonly<Record<string, string>>;
  /** The same colors in `oklch()`. */
  readonly oklch: Readonly<Record<string, string>>;
  /** Roles moved to reach their contrast minimum on the new surfaces. */
  readonly adjustments: readonly BrandColorAdjustment[];
}

function chromaEnvelope(lightness: number): number {
  if (lightness > 0.85) return 0.22 + (1 - lightness) * 2.4;
  if (lightness < 0.3) return 0.55;
  return 1;
}

function hueDistance(a: number, b: number): number {
  return Math.abs(((a - b + 540) % 360) - 180);
}

function resolveGrayTarget(gray: string): { readonly hue: number; readonly chroma: number } {
  if (gray in GRAY_FAMILIES) return GRAY_FAMILIES[gray as ThemeGrayName];
  const hue = Number.parseInt(gray.slice('hue-'.length), 10);
  return { hue, chroma: CUSTOM_HUE_CHROMA };
}

/** Estimate the theme's own gray hue and peak chroma from `muted` and `border` in this scheme. */
function themeGrayProfile(
  rgbaTheme: (role: string) => Rgba | undefined,
): { readonly hue: number; readonly chroma: number; readonly maxSampleChroma: number } {
  let sinSum = 0;
  let cosSum = 0;
  let peakSum = 0;
  let peakCount = 0;
  let maxSampleChroma = 0;

  for (const role of ['muted', 'border'] as const) {
    const color = rgbaTheme(role);
    if (!color || color.a === 0) continue;
    const [lightness, chroma, hue] = srgbToOklch(color.r, color.g, color.b);
    if (chroma > maxSampleChroma) maxSampleChroma = chroma;
    if (chroma <= 0.0005) continue;
    const radians = (hue * Math.PI) / 180;
    sinSum += chroma * Math.sin(radians);
    cosSum += chroma * Math.cos(radians);
    peakSum += Math.min(0.06, chroma / chromaEnvelope(lightness));
    peakCount++;
  }
  if (peakCount === 0) return { hue: 0, chroma: 0, maxSampleChroma };
  const angle = (Math.atan2(sinSum, cosSum) * 180) / Math.PI;
  return {
    hue: angle < 0 ? angle + 360 : angle,
    chroma: peakSum / peakCount,
    maxSampleChroma,
  };
}

/** Whether a conditional role (e.g. `topbar-rule`, `kpi-bg-1`) carries the theme's neutral family rather than a brand or palette color. */
function matchesThemeNeutral(
  color: Rgba,
  profile: { readonly hue: number; readonly chroma: number; readonly maxSampleChroma: number },
): boolean {
  const [, chroma, hue] = srgbToOklch(color.r, color.g, color.b);
  if (chroma < 0.025) return true;
  if (profile.maxSampleChroma < 0.025) return false;
  return hueDistance(hue, profile.hue) <= 25 && chroma <= profile.maxSampleChroma + 0.015;
}

/**
 * Derive all neutral surface, border, text and quiet-text declarations for one scheme.
 *
 * Applies `gray` and `tint` first, then `ground` (including design-language equivalents of page,
 * card, surface, borders and top bar), then repairs any foreground or control border that misses
 * its WCAG AA minimum on the new surfaces.
 */
export function deriveSurfaceColors(input: SurfaceSchemeInput): SurfaceSchemeColors {
  const { scheme, language, gray, ground, themeColor, isReference } = input;
  const tint: ThemeTintLevel = input.tint ?? 'medium';
  const hasGrayOrTint = gray !== undefined || tint !== 'medium';
  if (!hasGrayOrTint && ground === undefined) {
    return { base: {}, oklch: {}, adjustments: [] };
  }

  const strength = TINT_STRENGTH[tint];
  const dark = scheme === 'dark';
  const s = dark ? 'd' : 'l';

  const rgbaCache = new Map<string, Rgba | undefined>();
  const rgbaTheme = (role: string): Rgba | undefined => {
    if (rgbaCache.has(role)) return rgbaCache.get(role);
    const col = themeColor(role);
    const value = col ? rgbaOf(col) : undefined;
    rgbaCache.set(role, value);
    return value;
  };

  const profile = themeGrayProfile(rgbaTheme);
  const target = gray !== undefined ? resolveGrayTarget(gray) : profile;

  const base: Record<string, string> = {};
  const oklch: Record<string, string> = {};
  const derived = new Map<string, Rgba>();
  const adjustments: BrandColorAdjustment[] = [];

  const setOklchRole = (role: string, L: number, C: number, H: number, alpha: number): void => {
    const out = oklchToRgba(L, C, H, alpha);
    derived.set(role, out.rgba);
    base[`--ns-${role}`] = out.hex;
    oklch[`--ns-${role}`] = out.oklchCss;
  };

  const setColorRole = (role: string, color: Color): void => {
    const srgb = toSrgb(color);
    srgb.alpha = Number(color.alpha);
    const rgba = rgbaOf(srgb);
    derived.set(role, rgba);
    base[`--ns-${role}`] = formatHexAlpha(rgba);
    oklch[`--ns-${role}`] = oklchCssOf(srgb);
  };

  // 1. Apply gray / tint across all neutral roles of core, components, and active design language.
  if (hasGrayOrTint) {
    const alwaysNeutral = [
      ...CORE_NEUTRAL_ROLES,
      ...schemeIntermediateNeutralRoles(scheme),
      ...COMPONENT_NEUTRAL_ROLES,
      ...(language ? LANGUAGE_NEUTRAL_ROLES[language] ?? [] : []),
    ];
    const conditionalNeutral = [
      ...CORE_CONDITIONAL_NEUTRAL_ROLES,
      ...schemeIntermediateConditionalRoles(scheme),
      ...(language === 'studio' ? STUDIO_CONDITIONAL_NEUTRAL_ROLES : []),
    ];

    const recolorRole = (role: string, conditional: boolean): void => {
      if (isReference(role)) return;
      if (input.followsPrimary?.(role)) return;
      const color = rgbaTheme(role);
      if (!color || color.a === 0) return;
      if (conditional && !matchesThemeNeutral(color, profile)) return;

      const [lightness, chroma, hue] = srgbToOklch(color.r, color.g, color.b);
      if (lightness < 0.001) return;
      if (lightness > 0.999 && (strength < 2 || (gray !== undefined && target.chroma === 0))) {
        return;
      }

      let nextChroma: number;
      let nextHue: number;
      if (gray !== undefined) {
        nextChroma = target.chroma * Math.min(1.2, chromaEnvelope(lightness) * strength);
        nextHue = target.hue;
      } else {
        // Without `gray`, `tint` scales the theme's own neutral chroma.
        if (chroma <= 0.0005) return;
        nextChroma = Math.min(0.09, chroma * strength);
        nextHue = hue;
      }
      const step = lightness > 0.9 && strength > 1 && nextChroma > 0 ? (strength - 1) * 0.012 : 0;
      setOklchRole(role, Math.max(0, lightness - step), nextChroma, nextHue, color.a);
    };

    for (const role of alwaysNeutral) recolorRole(role, false);
    for (const role of conditionalNeutral) recolorRole(role, true);
  }

  // 2. Apply ground lightness relations across core roles and active design language equivalents.
  if (ground !== undefined) {
    const [b, k] = GROUND_LIGHTNESS[ground][scheme];
    const up = (delta: number): number => (dark ? k + delta : k - delta * 0.85);
    const scale = strength * (target.chroma / 0.018) * 0.02;
    const maxChroma = target.chroma > 0 ? Math.max(0.065, target.chroma * 1.6) : 0;

    const makeGroundSlot = (lightness: number) => {
      const rawChroma = dark ? scale * 1.15 : scale * (0.35 + (1 - lightness) * 4);
      const chroma = Math.min(maxChroma, rawChroma);
      return {
        L: lightness,
        C: chroma,
        H: target.hue,
        out: oklchToRgba(lightness, chroma, target.hue, 1),
      };
    };

    const slots: Readonly<Record<GroundSlot, ReturnType<typeof makeGroundSlot>>> = {
      bg: makeGroundSlot(b),
      card: makeGroundSlot(k),
      surface: makeGroundSlot(dark ? k - 0.012 : Math.min(k - 0.018, 0.972)),
      'surface-raised': makeGroundSlot(dark ? k + 0.03 : Math.min(1, k + 0.01)),
      hover: makeGroundSlot(up(0.035)),
      muted: makeGroundSlot(up(dark ? 0.048 : 0.07)),
      'border-subtle': makeGroundSlot(up(dark ? 0.065 : 0.075)),
      border: makeGroundSlot(up(dark ? 0.12 : 0.125)),
      'border-strong': makeGroundSlot(dark ? 0.49 : 0.79),
      'input-border': makeGroundSlot(dark ? 0.55 : 0.62),
    };

    const applyGroundRole = (
      role: string,
      slot: GroundSlot,
      options?: { readonly keepAlpha?: boolean; readonly skipTransparent?: boolean },
    ): void => {
      const existing = rgbaTheme(role);
      if (!existing) return;
      if (options?.skipTransparent && existing.a === 0) return;
      // Skip only when the role already aliases the exact same ground slot (e.g. `card-bg: var(--ns-card)`).
      if (input.referenceTarget?.(role) === slot) return;
      const entry = slots[slot];
      if (options?.keepAlpha && existing.a < 1) {
        setOklchRole(role, entry.L, entry.C, entry.H, existing.a);
      } else {
        derived.set(role, entry.out.rgba);
        base[`--ns-${role}`] = entry.out.hex;
        oklch[`--ns-${role}`] = entry.out.oklchCss;
      }
    };

    const coreGroundBindings: readonly LanguageGroundBinding[] = [
      { role: 'bg', slot: 'bg' },
      { role: 'card', slot: 'card' },
      { role: 'card-bg', slot: 'card' },
      { role: `card-${s}-bg`, slot: 'card' },
      { role: 'topbar-bg', slot: 'bg' },
      { role: `topbar-${s}-bg`, slot: 'bg' },
      { role: 'surface', slot: 'surface' },
      { role: 'surface-raised', slot: 'surface-raised' },
      { role: 'hover', slot: 'hover' },
      { role: 'muted', slot: 'muted' },
      { role: 'border-subtle', slot: 'border-subtle' },
      { role: 'border', slot: 'border' },
      { role: 'card-border', slot: 'border' },
      { role: `card-${s}-border`, slot: 'border' },
      { role: 'kpi-border', slot: 'border' },
      { role: `kpi-${s}-border`, slot: 'border' },
      { role: 'border-strong', slot: 'border-strong' },
      { role: 'input-border', slot: 'input-border' },
      { role: `input-${s}`, slot: 'input-border' },
    ];
    for (const binding of coreGroundBindings) {
      applyGroundRole(binding.role, binding.slot, binding);
    }
    if (language && LANGUAGE_GROUND_BINDINGS[language]) {
      for (const binding of LANGUAGE_GROUND_BINDINGS[language]) {
        applyGroundRole(binding.role, binding.slot, binding);
      }
    }
  }

  // 3. Repair any foreground or control border that misses its contrast minimum on the new surfaces.
  const current = (role: string, depth = 0): Rgba | undefined => {
    const own = derived.get(role);
    if (own) return own;
    const refTarget = input.referenceTarget?.(role);
    if (refTarget && depth < 8) {
      const targetColor = current(refTarget, depth + 1);
      if (targetColor) return targetColor;
    }
    return rgbaTheme(role);
  };

  const page = current('bg');
  if (page && page.a >= 1) {
    const beforePage = rgbaTheme('bg') ?? page;
    const afterStackCache = new Map<string, Rgba | undefined>();
    const beforeStackCache = new Map<string, Rgba | undefined>();

    const paintStack = (stack: readonly string[]): Rgba | undefined => {
      const key = stack.join('+');
      if (afterStackCache.has(key)) return afterStackCache.get(key);
      let under = page;
      for (const layer of stack) {
        const paint = current(layer);
        if (!paint) {
          afterStackCache.set(key, undefined);
          return undefined;
        }
        under = overRgba(paint, under);
      }
      afterStackCache.set(key, under);
      return under;
    };

    const paintStackBefore = (stack: readonly string[]): Rgba | undefined => {
      const key = stack.join('+');
      if (beforeStackCache.has(key)) return beforeStackCache.get(key);
      let under = beforePage;
      for (const layer of stack) {
        const paint = rgbaTheme(layer);
        if (!paint) {
          beforeStackCache.set(key, undefined);
          return undefined;
        }
        under = overRgba(paint, under);
      }
      beforeStackCache.set(key, under);
      return under;
    };

    const repairedRoles = new Set<string>();

    const repair = (
      role: string,
      stacks: readonly (readonly string[])[],
      minimum: number,
      skipAliasTargets?: ReadonlySet<string>,
    ): void => {
      const fg = current(role);
      if (!fg) return;
      const refTarget = input.referenceTarget?.(role);
      if (refTarget && skipAliasTargets?.has(refTarget)) return;

      const beforeFg = rgbaTheme(role);
      const fgChanged = !beforeFg || formatHexAlpha(fg) !== formatHexAlpha(beforeFg);
      const uniqueGrounds = new Map<string, Rgba>();
      let anyChanged = fgChanged;
      for (const stack of stacks) {
        const afterGround = paintStack(stack);
        if (!afterGround) continue;
        const afterHex = formatHexAlpha(afterGround);
        uniqueGrounds.set(afterHex, afterGround);
        if (!anyChanged) {
          const beforeGround = paintStackBefore(stack);
          if (!beforeGround || afterHex !== formatHexAlpha(beforeGround)) {
            anyChanged = true;
          }
        }
      }
      if (!anyChanged || uniqueGrounds.size === 0) return;

      const grounds = [...uniqueGrounds.values()];
      const qFg = quantizeRgba(fg);
      let minNow = Infinity;
      for (const g of grounds) {
        const exact = wcagContrast(overRgba(fg, g), g);
        const qG = quantizeRgba(g);
        const quantized = wcagContrast(overRgba(qFg, qG), qG);
        const ratio = exact < quantized ? exact : quantized;
        if (ratio < minNow) minNow = ratio;
      }
      if (minNow >= minimum + 0.02) return;

      const startRgba = fg.a < 1 ? overRgba(fg, grounds[0]) : fg;
      const qStart = quantizeRgba(startRgba);
      const startColor = new Color('srgb', [qStart.r, qStart.g, qStart.b]);
      // Reduce grounds to luminance extremes (exact and 8-bit quantized): when max/min contrast
      // is under 9:1, no passing (>= 3:1) shade can sit strictly between them.
      let minG = grounds[0];
      let maxG = grounds[0];
      let minLum = Infinity;
      let maxLum = -Infinity;
      const allGrounds: Rgba[] = [];
      for (const g of grounds) {
        for (const variant of [g, quantizeRgba(g)]) {
          allGrounds.push(variant);
          const lum = luminance(variant);
          if (lum < minLum) {
            minLum = lum;
            minG = variant;
          }
          if (lum > maxLum) {
            maxLum = lum;
            maxG = variant;
          }
        }
      }
      const reduced = (maxLum + 0.05) / (minLum + 0.05) < 9
        ? (minG === maxG ? [minG] : [minG, maxG])
        : allGrounds;
      const groundColors = reduced.map((g) => new Color('srgb', [g.r, g.g, g.b]));
      const shade = closestShade(startColor, groundColors, minimum);
      if (!shade) return;

      const requested = hexOf(startColor);
      const applied = hexOf(shade);
      if (applied === requested) return;

      setColorRole(role, shade);
      repairedRoles.add(role);
      const idx = adjustments.findIndex((entry) => entry.scheme === scheme && entry.role === role);
      adjustments.splice(idx < 0 ? adjustments.length : idx, 1, {
        scheme,
        role,
        requested,
        applied,
        minimum,
      });
    };

    const coreTextStacks: readonly (readonly string[])[] = [
      ['bg'],
      ['surface'],
      ['card'],
      ['card-bg'],
      [`card-${s}-bg`],
      ['surface-raised'],
      ['muted'],
      ['hover'],
      ['selected'],
      ['container'],
      ['container-high'],
      ['container-highest'],
      ['topbar-bg'],
      [`topbar-${s}-bg`],
      ['table-row-bg'],
      [`table-${s}-row-bg`],
      ['tabs-sel-bg'],
      [`tabs-${s}-sel-bg`],
      ['hero-bg'],
      [`hero-${s}-bg`],
      ['kpi-bg-1'],
      ['kpi-bg-2'],
      ['kpi-bg-3'],
      ['kpi-bg-4'],
      [`kpi-${s}-bg-1`],
      [`kpi-${s}-bg-2`],
      [`kpi-${s}-bg-3`],
      [`kpi-${s}-bg-4`],
      ['code-bg'],
      ...(language === 'studio'
        ? [
          ['studio-card-bg'],
          ['studio-card-footer'],
          ['studio-hero-bg'],
          ['studio-nav-track'],
          ['studio-nav-active'],
          ['studio-table-bg'],
          ['studio-table-head'],
          ['studio-table-hover'],
          ['studio-table-row-bg'],
          ['studio-table-zebra'],
          ['studio-tabs-track'],
          ['studio-tabs-sel-bg'],
          ['studio-topbar-bg'],
          ['studio-kpi-bg-1'],
          ['studio-kpi-bg-2'],
          ['studio-kpi-bg-3'],
          ['studio-kpi-bg-4'],
        ]
        : []),
    ];
    const quietStacks: readonly (readonly string[])[] = [
      ['bg'],
      ['surface'],
      ['card'],
      ['muted'],
    ];
    const controlStacks: readonly (readonly string[])[] = [
      ['bg'],
      ['surface'],
      ['card'],
      ['component-input-bg'],
    ];
    const ringStacks: readonly (readonly string[])[] = [
      ...controlStacks,
      ['component-tabs-bg'],
    ];

    repair('fg', coreTextStacks, TEXT_CONTRAST_MINIMUM);
    repair('card-fg', [['card'], ['card-bg']], TEXT_CONTRAST_MINIMUM, new Set(['fg']));
    repair('muted-fg', quietStacks, TEXT_CONTRAST_MINIMUM);
    repair('fg-subtle', quietStacks, TEXT_CONTRAST_MINIMUM, new Set(['muted-fg']));
    repair('inverse-fg', [['inverse']], TEXT_CONTRAST_MINIMUM);
    repair('ink-fg', [['ink']], TEXT_CONTRAST_MINIMUM);
    repair('tooltip-fg', [['tooltip-bg'], ['tooltip-bg', 'tooltip-kbd']], TEXT_CONTRAST_MINIMUM);
    repair('tooltip-muted', [['tooltip-bg']], TEXT_CONTRAST_MINIMUM);
    repair(
      `tooltip-${s}-fg`,
      [[`tooltip-${s}-bg`], [`tooltip-${s}-bg`, `tooltip-${s}-kbd`]],
      TEXT_CONTRAST_MINIMUM,
    );
    repair(`tooltip-${s}-muted`, [[`tooltip-${s}-bg`]], TEXT_CONTRAST_MINIMUM);
    repair('badge-solid-neutral-fg', [['badge-solid-neutral-bg']], TEXT_CONTRAST_MINIMUM);
    repair(
      `badge-solid-${s}-neutral-fg`,
      [[`badge-solid-${s}-neutral-bg`]],
      TEXT_CONTRAST_MINIMUM,
    );

    repair('input-border', controlStacks, CONTROL_CONTRAST_MINIMUM);
    repair('border-control', controlStacks, CONTROL_CONTRAST_MINIMUM, new Set(['input-border']));
    if (!input.hasBrandOverride) {
      repair('ring', ringStacks, CONTROL_CONTRAST_MINIMUM);
    }

    const statusTextRoles = [
      ...(!input.hasBrandOverride ? ['primary-text', 'accent-text'] : []),
      'secondary-text',
      'success-text',
      'warning-text',
      'destructive-text',
      'info-text',
    ];
    for (const role of statusTextRoles) {
      const stem = role.slice(0, -'-text'.length);
      repair(role, [['bg'], ['surface'], [`${stem}-subtle`]], TEXT_CONTRAST_MINIMUM);
    }

    // Charts checked against bg, card, card-bg, and language chart surfaces when surfaces change.
    const chartSurfaces: (readonly string[])[] = [
      ['bg'],
      ['card'],
      ['card-bg'],
      ...(language === 'cupertino'
        ? [
          ['cupertino-surface-bg'],
          ['cupertino-surface-card'],
          ['cupertino-surface-raised'],
          ['cupertino-surface-well'],
        ]
        : []),
      ...(language === 'liquid'
        ? [
          ['liquid-surface-bg'],
          ['liquid-surface-card'],
          ['liquid-surface-raised'],
          ['liquid-surface-well'],
          ['liquid-surface-zebra'],
        ]
        : []),
      ...(language === 'fluent' ? [['fluent-solid-base']] : []),
    ];
    for (let i = 1; i <= 8; i++) {
      repair(`chart-${i}`, chartSurfaces, CONTROL_CONTRAST_MINIMUM);
    }
    for (let i = 1; i <= 5; i++) {
      repair(`chart-${s}-${i}`, chartSurfaces, CONTROL_CONTRAST_MINIMUM);
      if (language === 'studio') {
        repair(`studio-chart-${s}-${i}`, [['bg'], ['card'], ['card-bg']], CONTROL_CONTRAST_MINIMUM);
      }
    }
    repair('chart-diverging-1', [['bg'], ['card'], ['card-bg']], CONTROL_CONTRAST_MINIMUM);
    repair('chart-diverging-7', [['bg'], ['card'], ['card-bg']], CONTROL_CONTRAST_MINIMUM);

    // Language-specific foreground/border contrast repairs.
    if (language === 'studio') {
      repair(
        'studio-badge-solid-neutral-fg',
        [['studio-badge-solid-neutral-bg']],
        TEXT_CONTRAST_MINIMUM,
      );
    } else if (language === 'bloom') {
      const bloomSurfaces: readonly (readonly string[])[] = [
        ['bloom-canvas'],
        ['bloom-surface'],
        ['bloom-surface-high'],
      ];
      for (
        const role of ['bloom-fg', 'bloom-muted', 'bloom-error', 'bloom-success', 'bloom-warn']
      ) {
        repair(role, bloomSurfaces, TEXT_CONTRAST_MINIMUM);
      }
      repair(
        'bloom-control-outline',
        [['bloom-canvas'], ['bloom-surface']],
        CONTROL_CONTRAST_MINIMUM,
      );
      repair('bloom-on-hero', [['bloom-hero']], TEXT_CONTRAST_MINIMUM);
      repair('bloom-on-ink-card', [['bloom-ink-card']], TEXT_CONTRAST_MINIMUM);
    } else if (language === 'cupertino') {
      const cupertinoSurfaces: readonly (readonly string[])[] = [
        ['cupertino-surface-bg'],
        ['cupertino-surface-card'],
        ['cupertino-surface-raised'],
        ['cupertino-surface-well'],
        ['cupertino-field-fill'],
        ['cupertino-push-fill'],
      ];
      for (const role of ['cupertino-text-fg', 'cupertino-text-muted', 'cupertino-primary-text']) {
        repair(role, cupertinoSurfaces, TEXT_CONTRAST_MINIMUM);
      }
      for (
        const role of [
          'cupertino-destructive-text',
          'cupertino-info-text',
          'cupertino-success-text',
          'cupertino-warning-text',
        ]
      ) {
        repair(role, [['cupertino-surface-bg']], TEXT_CONTRAST_MINIMUM);
      }
      repair(
        'cupertino-border-ring',
        [['cupertino-surface-bg'], ['cupertino-surface-card']],
        CONTROL_CONTRAST_MINIMUM,
      );
      repair('cupertino-border-input', [['cupertino-field-fill']], CONTROL_CONTRAST_MINIMUM);
    } else if (language === 'liquid') {
      const liquidSurfaces: readonly (readonly string[])[] = [
        ['liquid-surface-bg'],
        ['liquid-surface-card'],
        ['liquid-surface-raised'],
        ['liquid-surface-well'],
        ['liquid-surface-zebra'],
        ['liquid-field-bg'],
        ['liquid-material-glass-control'],
        ['liquid-material-glass-float'],
        ['liquid-material-glass-sheet'],
        ['liquid-material-glass-sidebar'],
        ['liquid-material-segment-thumb'],
      ];
      for (const role of ['liquid-text-fg', 'liquid-text-muted', 'liquid-primary-text']) {
        repair(role, liquidSurfaces, TEXT_CONTRAST_MINIMUM);
      }
      repair(
        'liquid-success-text',
        [['liquid-surface-bg'], ['liquid-success-tint']],
        TEXT_CONTRAST_MINIMUM,
      );
      for (
        const role of [
          'liquid-destructive-text',
          'liquid-info-text',
          'liquid-warning-text',
        ]
      ) {
        repair(role, [['liquid-surface-bg']], TEXT_CONTRAST_MINIMUM);
      }
      repair(
        'liquid-border-ring',
        [['liquid-surface-bg'], ['liquid-surface-card']],
        CONTROL_CONTRAST_MINIMUM,
      );
      repair('liquid-border-input', [['liquid-field-bg']], CONTROL_CONTRAST_MINIMUM);
    } else if (language === 'fluent') {
      const fluentSurfaces: readonly (readonly string[])[] = [
        ['fluent-solid-base'],
        ['fluent-solid-base', 'fluent-layer-default'],
        ['fluent-solid-base', 'fluent-card-default'],
        ['fluent-solid-base', 'fluent-layer-default', 'fluent-card-default'],
        ['fluent-solid-base', 'fluent-layer-default', 'fluent-card-secondary'],
        [
          'fluent-solid-base',
          'fluent-layer-default',
          'fluent-card-default',
          'fluent-control-default',
        ],
        [
          'fluent-solid-base',
          'fluent-layer-default',
          'fluent-card-default',
          'fluent-control-secondary',
        ],
        [
          'fluent-solid-base',
          'fluent-layer-default',
          'fluent-card-default',
          'fluent-control-tertiary',
        ],
        [
          'fluent-solid-base',
          'fluent-layer-default',
          'fluent-card-default',
          'fluent-control-solid',
        ],
        [
          'fluent-solid-base',
          'fluent-layer-default',
          'fluent-card-default',
          'fluent-control-alt-secondary',
        ],
        [
          'fluent-solid-base',
          'fluent-layer-default',
          'fluent-card-default',
          'fluent-control-input-active',
        ],
        [
          'fluent-solid-base',
          'fluent-layer-default',
          'fluent-card-secondary',
          'fluent-control-default',
        ],
        [
          'fluent-solid-base',
          'fluent-layer-default',
          'fluent-card-secondary',
          'fluent-control-secondary',
        ],
        [
          'fluent-solid-base',
          'fluent-layer-default',
          'fluent-card-secondary',
          'fluent-control-tertiary',
        ],
        [
          'fluent-solid-base',
          'fluent-layer-default',
          'fluent-card-secondary',
          'fluent-control-solid',
        ],
        [
          'fluent-solid-base',
          'fluent-layer-default',
          'fluent-card-secondary',
          'fluent-control-alt-secondary',
        ],
        [
          'fluent-solid-base',
          'fluent-layer-default',
          'fluent-card-secondary',
          'fluent-control-input-active',
        ],
      ];
      for (
        const role of [
          'fluent-text-primary',
          'fluent-text-secondary',
          'fluent-text-tertiary',
          'fluent-text-accent',
        ]
      ) {
        repair(role, fluentSurfaces, TEXT_CONTRAST_MINIMUM);
      }
      repair('fluent-text-inverse', [['inverse']], TEXT_CONTRAST_MINIMUM);
      repair('fluent-stroke-control-strong', fluentSurfaces, CONTROL_CONTRAST_MINIMUM);
      repair('fluent-focus-outer', fluentSurfaces, CONTROL_CONTRAST_MINIMUM);
    } else if (language === 'tactile') {
      const tactileSurfaces: readonly (readonly string[])[] = [
        ['tactile-surface-base'],
        ['tactile-surface-tone'],
        ['tactile-surface-well'],
      ];
      for (
        const role of [
          'tactile-text-strong',
          'tactile-text-body',
          'tactile-text-muted',
          'tactile-text-accent',
          'tactile-text-danger',
          'tactile-text-success',
          'tactile-text-warning',
        ]
      ) {
        repair(role, tactileSurfaces, TEXT_CONTRAST_MINIMUM);
      }
      repair('tactile-edge-control', [['tactile-surface-well']], CONTROL_CONTRAST_MINIMUM);
    } else if (language === 'terminal') {
      if (!input.hasBrandOverride || !input.followsPrimary?.('terminal-key-fg')) {
        repair('terminal-key-fg', [['terminal-key-bg']], TEXT_CONTRAST_MINIMUM);
      }
      if (!input.hasBrandOverride || !input.followsPrimary?.('terminal-key-bg')) {
        repair('terminal-key-border', [['terminal-key-bg']], CONTROL_CONTRAST_MINIMUM);
      }
    }

    // Keep Studio's input-border and scheme input intermediate aligned if core input-border moved.
    if (repairedRoles.has('input-border')) {
      const hex = base['--ns-input-border'];
      const ok = oklch['--ns-input-border'];
      if (language === 'studio' && rgbaTheme('studio-input-border')) {
        base['--ns-studio-input-border'] = hex;
        oklch['--ns-studio-input-border'] = ok;
      }
      if (rgbaTheme(`input-${s}`)) {
        base[`--ns-input-${s}`] = hex;
        oklch[`--ns-input-${s}`] = ok;
      }
    }
  }

  return { base, oklch, adjustments };
}
