import Color from 'npm:colorjs.io@0.5.2';
import { CONTROL_CONTRAST_MINIMUM, TEXT_CONTRAST_MINIMUM } from '../domain/contrast-contract.ts';
import {
  hexAlphaOf,
  hexOf,
  mixOklab,
  mixWithTransparent,
  oklchCssOf,
  sourceOver,
  toSrgb,
} from './color-math.ts';
import { closestShade, leastContrast, oklchOf, readableOn } from './contrast-shades.ts';
import type { BrandColorAdjustment, CssTokenScheme } from './theme-contract.ts';

/** Strength of the brand tints over the page, as designed for each scheme. */
const TINTS = {
  light: { subtle: 0.1, border: 0.25, container: 0.12, accentSubtle: 0.08, accentBorder: 0.18 },
  dark: { subtle: 0.14, border: 0.28, container: 0.16, accentSubtle: 0.12, accentBorder: 0.24 },
} as const;

/** Below this chroma a color reads as gray: it has no hue that another color could share. */
const GRAY_CHROMA = 0.03;
/** A chromatic brand color on a dark page becomes lighter only below this contrast. */
const DARK_BRAND_CONTRAST = 2.2;
/** Largest hue difference, in degrees, at which a theme role counts as a tint of its brand. */
const BRAND_HUE_RANGE = 35;
/** Roles that can carry the brand hue of a theme. Some themes pair a gray button with a tint. */
const BRAND_SOURCES = ['primary', 'brand', 'ring'] as const;

/** Surfaces on which components draw the focus ring and text in the brand color. */
const SURFACES = [
  'bg',
  'surface',
  'card',
  'card-bg',
  'surface-raised',
  'muted',
  'component-input-bg',
  'component-tabs-bg',
] as const;

/**
 * Roles that some themes tint with their brand color and others keep neutral. They take the new
 * color only in a theme that tints them, at the same lightness.
 */
const TINTED_ROLES = [
  'selected',
  'nav-active',
  'tabs-track',
  'tabs-sel-bg',
  'tabs-sel-border',
  'topbar-rule',
  'hero-bg',
  'link-underline',
  'studio-hero-bg',
  'studio-nav-active',
  'studio-nav-track',
  'studio-tabs-track',
  'studio-tabs-sel-bg',
  'studio-topbar-rule',
  'studio-signal-underline',
] as const;

/** One brand color to apply to one scheme of a theme. */
export interface BrandSchemeInput {
  readonly scheme: CssTokenScheme;
  /** Design language of the theme, for example `studio` or `terminal`. */
  readonly language?: string;
  /** The color as the developer gave it. */
  readonly primary: Color;
  /** Keep the color as it is. Set for the light scheme and for a separate dark color. */
  readonly exact: boolean;
  /** Color of a theme role before the change, or `undefined` when the theme has no such color. */
  readonly themeColor: (role: string) => Color | undefined;
  /** Whether a theme role is a reference that already ends at the primary or accent color. */
  readonly followsPrimary: (role: string) => boolean;
  /** Whether the gray of the theme already decided about a role. */
  readonly isGray: (role: string) => boolean;
}

/** Declarations and corrections of one scheme. Keys are complete custom property names. */
export interface BrandSchemeColors {
  /** Hex colors and references, for every browser. */
  readonly base: Readonly<Record<string, string>>;
  /** The same colors in `oklch()`. */
  readonly oklch: Readonly<Record<string, string>>;
  /** Tints as live `color-mix()` expressions. */
  readonly mix: Readonly<Record<string, string>>;
  readonly primary: Color;
  readonly foreground: Color;
  readonly adjustments: readonly BrandColorAdjustment[];
}

/**
 * The brand color in dark mode. It stays as given, with two exceptions: a black or gray that does
 * not show on the page becomes as light as it was dark, and any other color below 2.2:1 becomes
 * lighter until it has 3:1.
 */
function darkPrimary(primary: Color, surfaces: readonly Color[]): Color {
  const contrast = leastContrast(primary, surfaces);
  const [lightness, chroma, hue] = oklchOf(primary);
  if (chroma < GRAY_CHROMA && lightness < 0.5 && contrast < CONTROL_CONTRAST_MINIMUM) {
    return toSrgb(new Color('oklch', [Math.min(0.95, 1.08 - lightness), chroma, hue]));
  }
  if (contrast >= DARK_BRAND_CONTRAST) return primary;
  return closestShade(primary, surfaces, CONTROL_CONTRAST_MINIMUM) ?? primary;
}

/** The brand color of the theme that a tint belongs to, by its hue. */
function sourceOfTint(tint: Color, sources: readonly Color[]): Color | undefined {
  const [, chroma, hue] = oklchOf(tint);
  if (Number(tint.alpha) === 0 || chroma < 0.01) return undefined;
  return sources.find((source) => {
    const [, sourceChroma, sourceHue] = oklchOf(source);
    const distance = Math.abs(((hue - sourceHue + 540) % 360) - 180);
    return sourceChroma >= GRAY_CHROMA && distance <= BRAND_HUE_RANGE;
  });
}

/** Whether a theme gives this role a tint of its brand color. In another theme it can be gray. */
export function isBrandTint(role: string, color: Color, brand: readonly Color[]): boolean {
  return (TINTED_ROLES as readonly string[]).includes(role.replace(/-[ld]-/, '-')) &&
    sourceOfTint(color, brand) !== undefined;
}

/**
 * Give a tint of the theme's brand color the hue of the new one. Lightness and alpha stay, so the
 * role keeps its place in the theme. Returns `undefined` for a color without the brand hue.
 */
function retint(tint: Color, sources: readonly Color[], to: Color): Color | undefined {
  const source = sourceOfTint(tint, sources);
  if (!source) return undefined;
  const [lightness, chroma] = oklchOf(tint);
  const [, sourceChroma] = oklchOf(source);
  const [, toChroma, toHue] = oklchOf(to);
  const strength = Math.min(1.25, toChroma / sourceChroma);
  const next = toSrgb(new Color('oklch', [lightness, chroma * strength, toHue]));
  next.alpha = Number(tint.alpha);
  return next;
}

/**
 * Derive every role that carries the brand color, in one scheme.
 *
 * Buttons keep the color. Where a role needs contrast that the color does not have (focus ring,
 * links and text in the brand color), it takes the closest shade that passes on every surface.
 */
export function deriveBrandColors(input: BrandSchemeInput): BrandSchemeColors {
  const { scheme, themeColor } = input;
  const dark = scheme === 'dark';
  const ground = themeColor('bg') ?? new Color('srgb', dark ? [0.09, 0.09, 0.1] : [1, 1, 1]);
  const ink = themeColor('fg') ?? new Color('srgb', dark ? [1, 1, 1] : [0.09, 0.09, 0.1]);
  // Some themes have translucent surfaces; contrast needs the painted color.
  const painted = (role: string): Color => sourceOver(themeColor(role) ?? ground, ground);
  const surfaces = SURFACES.map(painted);
  const tints = TINTS[scheme];
  const primary = input.exact ? input.primary : darkPrimary(input.primary, surfaces);
  const { color: foreground, isLight } = readableOn(
    primary,
    dark ? ink : ground,
    dark ? ground : ink,
  );

  const adjustments: BrandColorAdjustment[] = [];
  const adjust = (role: string, from: Color, to: Color, minimum: number): void => {
    if (hexOf(from) === hexOf(to)) return;
    adjustments.push({ scheme, role, requested: hexOf(from), applied: hexOf(to), minimum });
  };
  adjust('primary', input.primary, primary, CONTROL_CONTRAST_MINIMUM);

  const subtle = mixWithTransparent(primary, tints.subtle);
  const accentSubtle = mixWithTransparent(primary, tints.accentSubtle);
  // A badge draws its text on a brand tint and can sit on every surface.
  const textGrounds = [...surfaces, ...surfaces.map((surface) => sourceOver(subtle, surface))];
  const ring = closestShade(primary, surfaces, CONTROL_CONTRAST_MINIMUM) ?? primary;
  const text = closestShade(primary, textGrounds, TEXT_CONTRAST_MINIMUM) ?? primary;
  adjust('ring', primary, ring, CONTROL_CONTRAST_MINIMUM);
  adjust('primary-text', primary, text, TEXT_CONTRAST_MINIMUM);

  // The hover shade moves away from the label, so the label keeps at least its contrast.
  const hoverTarget = isLight === dark ? 'var(--ns-bg)' : 'var(--ns-fg)';
  const base: Record<string, string> = {
    '--ns-primary': hexOf(primary),
    '--ns-primary-fg': hexOf(foreground),
    '--ns-primary-hover': hexOf(mixOklab(primary, isLight === dark ? ground : ink, 0.88)),
    '--ns-primary-subtle': hexAlphaOf(subtle),
    '--ns-primary-border': hexAlphaOf(mixWithTransparent(primary, tints.border)),
    '--ns-primary-container': hexOf(mixOklab(primary, ground, tints.container)),
    '--ns-primary-on-container': 'var(--ns-fg)',
    '--ns-primary-text': text === primary ? 'var(--ns-primary)' : hexOf(text),
    '--ns-primary-stroke': 'var(--ns-ring)',
    '--ns-action-primary-bg': 'var(--ns-primary)',
    '--ns-action-primary-fg': 'var(--ns-primary-fg)',
    '--ns-action-primary-border': 'var(--ns-primary)',
    '--ns-accent': 'var(--ns-primary)',
    '--ns-accent-fg': 'var(--ns-primary-fg)',
    '--ns-accent-hover': 'var(--ns-primary-hover)',
    '--ns-accent-subtle': hexAlphaOf(accentSubtle),
    '--ns-accent-border': hexAlphaOf(mixWithTransparent(primary, tints.accentBorder)),
    '--ns-accent-text': 'var(--ns-primary-text)',
    '--ns-ring': ring === primary ? 'var(--ns-primary)' : hexOf(ring),
  };
  const oklch: Record<string, string> = { '--ns-primary': oklchCssOf(primary) };
  if (ring !== primary) oklch['--ns-ring'] = oklchCssOf(ring);
  if (text !== primary) oklch['--ns-primary-text'] = oklchCssOf(text);

  // Roles that always carry the brand. A role that the theme does not have stays absent.
  for (
    const [role, value] of [
      ['brand', 'var(--ns-primary)'],
      ['brand-fg', 'var(--ns-primary-fg)'],
      ['fluent-accent-default', 'var(--ns-primary)'],
      ['fluent-accent-secondary', 'var(--ns-primary-hover)'],
      ['fluent-accent-tertiary', 'var(--ns-primary-hover)'],
      ['fluent-text-accent', 'var(--ns-primary-text)'],
      ['fluent-badge-brand-fg', 'var(--ns-primary-text)'],
      ['fluent-badge-brand-bg', 'var(--ns-primary-subtle)'],
      ['fluent-badge-brand-border', 'var(--ns-primary-border)'],
      ['accent-solid-hover', 'var(--ns-primary-hover)'],
      ['switch-thumb', 'var(--ns-primary-fg)'],
      ['marker', 'var(--ns-ring)'],
      ['studio-signal-marker', 'var(--ns-ring)'],
      ['tactile-glow-accent', hexAlphaOf(mixWithTransparent(primary, dark ? 0.55 : 0.45))],
    ]
  ) {
    if (themeColor(role)) base[`--ns-${role}`] = value;
  }
  const sources = BRAND_SOURCES.flatMap((role) => themeColor(role) ?? []);
  for (const role of TINTED_ROLES) {
    const tint = themeColor(role);
    const follows = input.followsPrimary(role) || input.isGray(role);
    const next = tint && !follows && retint(tint, sources, primary);
    if (next) base[`--ns-${role}`] = hexAlphaOf(next);
  }

  // Terminal draws its keys in the brand color, with the border of a field around them.
  const keyBorder = input.language === 'terminal' && themeColor('terminal-key-border');
  if (keyBorder && input.followsPrimary('terminal-key-bg')) {
    const border = closestShade(keyBorder, [primary], CONTROL_CONTRAST_MINIMUM) ?? foreground;
    adjust('terminal-key-border', keyBorder, border, CONTROL_CONTRAST_MINIMUM);
    if (border !== keyBorder) base['--ns-terminal-key-border'] = hexOf(border);
  }

  const mixed = (source: string, weight: number, target: string): string =>
    `color-mix(in oklab, var(--ns-${source}) ${Math.round(weight * 100)}%, ${target})`;
  return {
    base,
    oklch,
    mix: {
      '--ns-primary-hover': mixed('primary', 0.88, hoverTarget),
      '--ns-primary-subtle': mixed('primary', tints.subtle, 'transparent'),
      '--ns-primary-border': mixed('primary', tints.border, 'transparent'),
      '--ns-primary-container': mixed('primary', tints.container, 'var(--ns-bg)'),
      '--ns-accent-subtle': mixed('accent', tints.accentSubtle, 'transparent'),
      '--ns-accent-border': mixed('accent', tints.accentBorder, 'transparent'),
    },
    primary,
    foreground,
    adjustments,
  };
}
