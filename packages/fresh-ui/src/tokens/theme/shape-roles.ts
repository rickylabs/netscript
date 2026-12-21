/**
 * Pure derivation of corner, density, shadow, border-width, and line-color role declarations
 * for `generateBrandTheme`.
 *
 * @module
 */
import Color from 'npm:colorjs.io@0.5.2';
import { roleRegistry } from '../assets/quality.generated.ts';
import { hexAlphaOf, oklchCssOf, sourceOver, toSrgb } from './color-math.ts';
import { closestShade, oklchOf } from './contrast-shades.ts';
import { belongsToTheme } from './css-contrast.ts';
import {
  chromaShare,
  type GrayFamily,
  grayFamilyOf,
  isGrayRole,
  isRampStep,
} from './gray-roles.ts';
import { resolveCustomProperty } from './font-roles.ts';
import type { ColorOfRole } from './registered-pairs.ts';
import { GRAY_FAMILIES, OWN_HUE_CHROMA } from './surface-colors.ts';
import {
  type CssTokenScheme,
  THEME_DENSITY_PRESETS,
  type ThemeBorderPreset,
  type ThemeCornerPreset,
  type ThemeDensityPreset,
  type ThemeGrayName,
  type ThemeLinePreset,
  type ThemeShadowPreset,
  type ThemeTintLevel,
} from './theme-contract.ts';

/** Corner radii in px for each step. `sharp`, `medium`, and `large` match `BRAND_RADIUS_KNOBS`. */
interface CornerStep {
  readonly card: number;
  readonly button: number;
  readonly field: number;
  readonly badge: number;
  readonly checkbox: number;
  readonly avatar: number;
  readonly sm: number;
  readonly md: number;
  readonly lg: number;
  readonly xl: number;
  readonly '2xl': number;
  readonly topbar: number;
}

const CORNER_STEPS: Readonly<Record<ThemeCornerPreset, CornerStep>> = {
  sharp: {
    card: 0,
    button: 0,
    field: 0,
    badge: 2,
    checkbox: 2,
    avatar: 0,
    sm: 0,
    md: 0,
    lg: 0,
    xl: 2,
    '2xl': 2,
    topbar: 0,
  },
  small: {
    card: 4,
    button: 4,
    field: 4,
    badge: 3,
    checkbox: 2,
    avatar: 4,
    sm: 3,
    md: 4,
    lg: 4,
    xl: 6,
    '2xl': 8,
    topbar: 4,
  },
  medium: {
    card: 8,
    button: 6,
    field: 6,
    badge: 4,
    checkbox: 4,
    avatar: 6,
    sm: 4,
    md: 6,
    lg: 8,
    xl: 12,
    '2xl': 16,
    topbar: 8,
  },
  large: {
    card: 20,
    button: 10,
    field: 10,
    badge: 9999,
    checkbox: 6,
    avatar: 9999,
    sm: 8,
    md: 10,
    lg: 16,
    xl: 20,
    '2xl': 24,
    topbar: 16,
  },
  round: {
    card: 28,
    button: 9999,
    field: 18,
    badge: 9999,
    checkbox: 6,
    avatar: 9999,
    sm: 12,
    md: 18,
    lg: 24,
    xl: 28,
    '2xl': 32,
    topbar: 24,
  },
};

/**
 * The 18 density roles across the five sets used by the 24 themes:
 * `dense` (studio-ledger), `compact` (studio-utility), `comfortable` (studio-cloud),
 * `chunky` (studio-workshop), and `airy` (studio-atelier).
 */
export const DENSITY_ROLE_TABLES: Readonly<
  Record<ThemeDensityPreset, Readonly<Record<string, string>>>
> = {
  dense: {
    '--ns-badge-height': '18px',
    '--ns-badge-padding-x': '5px',
    '--ns-card-padding': '12px',
    '--ns-control-gap': '4px',
    '--ns-control-height': '28px',
    '--ns-control-height-lg': '36px',
    '--ns-control-height-sm': '24px',
    '--ns-control-height-xs': '20px',
    '--ns-control-padding-x': '10px',
    '--ns-control-padding-x-sm': '6px',
    '--ns-inline-gap': '6px',
    '--ns-page-padding-x': '20px',
    '--ns-page-padding-y': '16px',
    '--ns-section-gap': '12px',
    '--ns-stack-gap': '6px',
    '--ns-table-cell-padding-x': '8px',
    '--ns-table-row-height': '32px',
    '--ns-topbar-height': '40px',
  },
  compact: {
    '--ns-badge-height': '20px',
    '--ns-badge-padding-x': '6px',
    '--ns-card-padding': '16px',
    '--ns-control-gap': '6px',
    '--ns-control-height': '32px',
    '--ns-control-height-lg': '40px',
    '--ns-control-height-sm': '28px',
    '--ns-control-height-xs': '22px',
    '--ns-control-padding-x': '12px',
    '--ns-control-padding-x-sm': '8px',
    '--ns-inline-gap': '8px',
    '--ns-page-padding-x': '24px',
    '--ns-page-padding-y': '20px',
    '--ns-section-gap': '16px',
    '--ns-stack-gap': '8px',
    '--ns-table-cell-padding-x': '12px',
    '--ns-table-row-height': '44px',
    '--ns-topbar-height': '48px',
  },
  comfortable: {
    '--ns-badge-height': '22px',
    '--ns-badge-padding-x': '8px',
    '--ns-card-padding': '20px',
    '--ns-control-gap': '8px',
    '--ns-control-height': '36px',
    '--ns-control-height-lg': '44px',
    '--ns-control-height-sm': '30px',
    '--ns-control-height-xs': '24px',
    '--ns-control-padding-x': '14px',
    '--ns-control-padding-x-sm': '10px',
    '--ns-inline-gap': '8px',
    '--ns-page-padding-x': '32px',
    '--ns-page-padding-y': '28px',
    '--ns-section-gap': '24px',
    '--ns-stack-gap': '12px',
    '--ns-table-cell-padding-x': '16px',
    '--ns-table-row-height': '52px',
    '--ns-topbar-height': '56px',
  },
  chunky: {
    '--ns-badge-height': '26px',
    '--ns-badge-padding-x': '10px',
    '--ns-card-padding': '24px',
    '--ns-control-gap': '10px',
    '--ns-control-height': '44px',
    '--ns-control-height-lg': '52px',
    '--ns-control-height-sm': '36px',
    '--ns-control-height-xs': '28px',
    '--ns-control-padding-x': '20px',
    '--ns-control-padding-x-sm': '14px',
    '--ns-inline-gap': '10px',
    '--ns-page-padding-x': '32px',
    '--ns-page-padding-y': '32px',
    '--ns-section-gap': '24px',
    '--ns-stack-gap': '14px',
    '--ns-table-cell-padding-x': '16px',
    '--ns-table-row-height': '56px',
    '--ns-topbar-height': '64px',
  },
  airy: {
    '--ns-badge-height': '22px',
    '--ns-badge-padding-x': '8px',
    '--ns-card-padding': '28px',
    '--ns-control-gap': '10px',
    '--ns-control-height': '40px',
    '--ns-control-height-lg': '48px',
    '--ns-control-height-sm': '34px',
    '--ns-control-height-xs': '26px',
    '--ns-control-padding-x': '18px',
    '--ns-control-padding-x-sm': '12px',
    '--ns-inline-gap': '10px',
    '--ns-page-padding-x': '56px',
    '--ns-page-padding-y': '44px',
    '--ns-section-gap': '40px',
    '--ns-stack-gap': '16px',
    '--ns-table-cell-padding-x': '16px',
    '--ns-table-row-height': '56px',
    '--ns-topbar-height': '72px',
  },
};

/** Border widths for `--borders` (`thin`: 1px, `medium`: 1.5px, `thick`: 2px). */
export const BORDER_WIDTH_VALUES: Readonly<Record<ThemeBorderPreset, string>> = {
  thin: '1px',
  medium: '1.5px',
  thick: '2px',
};

const TINT_STRENGTH: Readonly<Record<ThemeTintLevel, number>> = { low: 0.5, medium: 1, high: 2.2 };

const TRANSPARENT = new Color('srgb', [0, 0, 0], 0);

/** Names of color roles that draw structural lines, borders, or rules. */
const LINE_ROLE = /(?:^|-)(?:border|line|rule|divider|outline|edge|stroke|hairline)(?:-|$)/;
/**
 * Field, control, focus-ring, key, tooltip, underline, bevel, and button borders stay out of
 * `--lines` so inputs and checkboxes always keep their 3:1 contrast.
 */
const EXCLUDED_LINE_ROLE =
  /(?:^|-)(?:input|control|field|ring|key|tooltip|underline|bevel|button)(?:-|$)/;

const SUBTLE_LINE_ROLE =
  /(?:^|-)(?:subtle|cell-rule|row-rule|divider|line|toolbar-hairline|scroll-edge)$/;
const STRONG_LINE_ROLE = /(?:^|-)(?:strong|hover|sel-border)$/;

type LineTier = 'subtle' | 'default' | 'strong';

/** Contrast target against the card surface for each `--lines` preset and tier. */
const LINE_CONTRAST_TARGETS: Readonly<
  Record<Exclude<ThemeLinePreset, 'ink'>, Readonly<Record<LineTier, number>>>
> = {
  quiet: { subtle: 1.1, default: 1.15, strong: 1.28 },
  clear: { subtle: 1.35, default: 1.6, strong: 2.15 },
};

/** Declarations produced for one scheme, split into sRGB base and `oklch()` layers. */
export interface ShapeColorLayers {
  /** Hex or length declarations for the base rule. */
  readonly base: Readonly<Record<string, string>>;
  /** Corresponding `oklch()` declarations for the `@supports` color layer. */
  readonly oklch: Readonly<Record<string, string>>;
}

function pxOf(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const match = raw.trim().match(/^(-?\d+(?:\.\d+)?)px$/);
  return match ? Number(match[1]) : undefined;
}

function px(value: number): string {
  return `${value}px`;
}

/** Inner corner of a nested element: outer radius minus the padding between them. */
function innerCorner(outerPx: number, padPx: number): string {
  if (outerPx >= 999) return '9999px';
  if (outerPx <= 0) return '0px';
  return px(Math.max(0, Math.round(outerPx - padPx)));
}

function activeGrayFamily(
  gray: string | undefined,
  colorOf: ColorOfRole,
): GrayFamily {
  if (gray === undefined) return grayFamilyOf(colorOf);
  return GRAY_FAMILIES[gray as ThemeGrayName] ?? {
    hue: Number(gray.slice('hue-'.length)),
    chroma: OWN_HUE_CHROMA,
  };
}

function lineTierOf(role: string): LineTier {
  if (SUBTLE_LINE_ROLE.test(role)) return 'subtle';
  if (STRONG_LINE_ROLE.test(role)) return 'strong';
  return 'default';
}

/**
 * Find the weakest shade in `family` moving from `ground` toward `fg` whose WCAG 2.1 contrast
 * against `ground` reaches `targetContrast`.
 */
function grayShadeAtContrast(
  ground: Color,
  fg: Color,
  targetContrast: number,
  family: GrayFamily,
  strength: number,
): Color {
  const [groundL] = oklchOf(ground);
  const [fgL] = oklchOf(fg);
  const dir = fgL < groundL ? -1 : 1;
  let last = ground;
  for (let delta = 0.002; delta <= 1.001; delta += 0.002) {
    const l = Math.min(1, Math.max(0, groundL + dir * delta));
    const c = family.chroma > 0 ? family.chroma * Math.min(1.2, chromaShare(l) * strength) : 0;
    const candidate = toSrgb(new Color('oklch', [l, c, family.hue]));
    last = candidate;
    if (Color.contrast(candidate, ground, 'WCAG21') >= targetContrast) {
      return candidate;
    }
    if ((dir < 0 && l <= 0) || (dir > 0 && l >= 1)) break;
  }
  return last;
}

/**
 * Derive corner-radius declarations for one scheme.
 *
 * `cardCorners`, `buttonCorners`, and `fieldCorners` each override `corners` for their part.
 * Checkboxes stay capped at 6px so they never look like radio buttons, nested inner corners
 * follow outer minus padding, and the top bar gets corners only when it already floats.
 */
export function deriveCornerDeclarations(input: {
  readonly scheme: CssTokenScheme;
  readonly language: string | undefined;
  readonly theme: Readonly<Record<string, string>>;
  readonly corners?: ThemeCornerPreset;
  readonly cardCorners?: ThemeCornerPreset;
  readonly buttonCorners?: ThemeCornerPreset;
  readonly fieldCorners?: ThemeCornerPreset;
}): Readonly<Record<string, string>> {
  const { scheme, language, theme, corners, cardCorners, buttonCorners, fieldCorners } = input;
  const cardPreset = cardCorners ?? corners;
  const buttonPreset = buttonCorners ?? corners;
  const fieldPreset = fieldCorners ?? corners;
  if (!cardPreset && !buttonPreset && !fieldPreset && !corners) return {};

  const out: Record<string, string> = {};
  const hasThemeProp = (prop: string): boolean => {
    const role = prop.slice('--ns-'.length);
    if (!(prop in theme) || !belongsToTheme(role, scheme, language)) return false;
    if (role.startsWith('tonal-') && language !== 'tonal') return false;
    return true;
  };
  const setIfPresent = (prop: string, value: string): void => {
    if (hasThemeProp(prop)) out[prop] = value;
  };

  if (cardPreset) {
    const step = CORNER_STEPS[cardPreset];
    out['--ns-radius-lg'] = px(step.lg);
    out['--ns-radius-xl'] = px(step.xl);
    out['--ns-radius-2xl'] = px(step['2xl']);
    out['--ns-radius-card'] = px(step.card);

    const rowPad = Math.max(4, pxOf(theme['--ns-table-row-gap']) ?? 0);
    const rowRadius = innerCorner(step.card, rowPad);
    setIfPresent('--ns-table-row-radius', rowRadius);
    setIfPresent('--ns-studio-table-row-radius', rowRadius);

    // The top bar gets corners only when it floats in that theme.
    if ((pxOf(theme['--ns-topbar-radius']) ?? 0) > 0) {
      setIfPresent('--ns-topbar-radius', px(step.topbar));
      setIfPresent('--ns-studio-topbar-radius', px(step.topbar));
    }

    setIfPresent('--ns-cupertino-radius-container', px(step.xl));
    setIfPresent('--ns-cupertino-radius-sheet', px(step['2xl']));
    setIfPresent('--ns-liquid-radius-platter', px(step.card));
    setIfPresent('--ns-liquid-radius-window', px(step.xl));
    setIfPresent('--ns-liquid-radius-sheet', px(step['2xl']));
    setIfPresent('--ns-liquid-radius-group', px(step.lg));
    setIfPresent('--ns-liquid-radius-row', rowRadius);
    setIfPresent('--ns-bloom-radius-card', px(step.card));
    setIfPresent('--ns-bloom-radius-card-large', px(step.xl));
    setIfPresent('--ns-bloom-radius-widget', px(step['2xl']));
    setIfPresent('--ns-tonal-radius-small', px(step.lg));
    setIfPresent('--ns-tonal-radius-medium', px(step.card));
    setIfPresent('--ns-tonal-radius-large', px(step.xl));
    setIfPresent('--ns-tonal-radius-extra-large', px(step['2xl']));
  }

  if (buttonPreset) {
    const step = CORNER_STEPS[buttonPreset];
    out['--ns-radius-sm'] = px(step.sm);
    out['--ns-radius-control'] = px(step.button);
    out['--ns-radius-badge'] = px(step.badge);

    const tabsPad = pxOf(theme['--ns-tabs-pad']) ?? 0;
    const tabsItemRadius = innerCorner(step.button, tabsPad);
    setIfPresent('--ns-nav-radius', px(step.button));
    setIfPresent('--ns-studio-nav-radius', px(step.button));
    setIfPresent('--ns-tabs-radius', px(step.button));
    setIfPresent('--ns-studio-tabs-radius', px(step.button));
    setIfPresent('--ns-tabs-item-radius', tabsItemRadius);
    setIfPresent('--ns-studio-tabs-item-radius', tabsItemRadius);

    setIfPresent('--ns-bloom-radius-capsule', px(step.button));
    setIfPresent('--ns-bloom-radius-small', px(step.sm));
    setIfPresent('--ns-liquid-radius-item', px(step.button));
    setIfPresent('--ns-tonal-radius-tiny', px(step.sm));
    setIfPresent('--ns-tonal-radius-minimum', px(step.badge >= 999 ? step.sm : step.badge));
  }

  if (fieldPreset) {
    const step = CORNER_STEPS[fieldPreset];
    out['--ns-radius-md'] = px(step.md);
    out['--ns-radius-input'] = px(step.field);
    out['--ns-radius-checkbox'] = px(step.checkbox);
    setIfPresent('--ns-studio-radius-checkbox', px(step.checkbox));

    setIfPresent('--ns-liquid-radius-field', px(step.field));
    setIfPresent('--ns-tonal-radius-extra-small', px(step.field));
  }

  if (corners) {
    const step = CORNER_STEPS[corners];
    out['--ns-radius-avatar'] = px(step.avatar);
    setIfPresent('--ns-studio-avatar-radius', px(step.avatar));
  }

  return out;
}

/** The density that a brand block sets. The heights of controls differ in all five. */
export function densityOfBlock(css: string): ThemeDensityPreset | undefined {
  const height = css.match(/--ns-control-height:\s*([^;]+);/)?.[1];
  return THEME_DENSITY_PRESETS.find((density) =>
    DENSITY_ROLE_TABLES[density]['--ns-control-height'] === height
  );
}

/** Derive the 18 density role declarations for one density preset. */
export function deriveDensityDeclarations(
  density: ThemeDensityPreset,
): Readonly<Record<string, string>> {
  return { ...DENSITY_ROLE_TABLES[density] };
}

/** Derive `--ns-border-width` for one border-width preset. */
export function deriveBorderDeclarations(
  borders: ThemeBorderPreset,
): Readonly<Record<string, string>> {
  return { '--ns-border-width': BORDER_WIDTH_VALUES[borders] };
}

const CARD_BORDERS = ['card-border-top', 'card-border-side', 'card-border-bottom'];
const FIGURE_BORDERS = [
  'kpi-border-top',
  'kpi-border-right',
  'kpi-border-bottom',
  'kpi-border-left',
  'kpi-first-left',
];
const FRAME = 'var(--ns-border-width)';

/**
 * Give cards and figure cards the frame that a setting needs.
 *
 * Some themes draw only a line above a card, or place figures side by side without a gap or a
 * padding. Round corners and shadows need a closed card, and visible lines need a border. Cards
 * that are closed already keep their form. Another border width counts for every border they have.
 */
export function deriveFrameDeclarations(input: {
  readonly theme: Readonly<Record<string, string>>;
  readonly cardCorners?: ThemeCornerPreset;
  readonly shadows?: ThemeShadowPreset;
  readonly borders?: ThemeBorderPreset;
  readonly lines?: ThemeLinePreset;
  readonly currentColor: (role: string) => Color | undefined;
}): Readonly<Record<string, string>> {
  const { theme, cardCorners, shadows, borders, lines, currentColor } = input;
  const out: Record<string, string> = {};
  const size = (role: string): number =>
    pxOf(resolveCustomProperty(`--ns-${role}`, theme)) ?? Number.NaN;
  const set = (role: string, value: string): void => {
    if (`--ns-${role}` in theme) out[`--ns-${role}`] = value;
  };
  const frame = (roles: readonly string[]): void => roles.forEach((role) => set(role, FRAME));
  const isOpen = (widths: readonly number[]): boolean =>
    widths.includes(0) && widths.some((width) => width > 0);

  const needsCard = (cardCorners !== undefined && cardCorners !== 'sharp') ||
    (shadows !== undefined && shadows !== 'none' && shadows !== 'menus');
  const needsBorder = lines === 'clear' || lines === 'ink';
  // Bloom and Liquid hide some frames even when installed over a theme with borders.
  // Only an explicit request for visible lines should override those style defaults.
  if (needsBorder) out['--ns-frame'] = 'var(--ns-border-width) solid var(--ns-border)';
  const otherWidth = borders !== undefined &&
    pxOf(BORDER_WIDTH_VALUES[borders]) !== size('border-width');

  const cards = CARD_BORDERS.map(size);
  if ((needsCard && isOpen(cards)) || (needsBorder && cards.every((width) => width === 0))) {
    frame(CARD_BORDERS);
    if (Number(currentColor('card-border')?.alpha ?? 1) === 0) {
      set('card-border', 'var(--ns-border)');
    }
  } else if (otherWidth) frame(CARD_BORDERS.filter((_, index) => cards[index] > 0));

  const figures = FIGURE_BORDERS.map(size);
  const padding = size('kpi-pad-x');
  const gap = size('kpi-gap');
  if (
    (needsCard && (padding === 0 || gap === 0 || isOpen(figures))) ||
    (needsBorder && figures.every((width) => width === 0))
  ) {
    frame(FIGURE_BORDERS);
    if (padding === 0) set('kpi-pad-x', 'var(--ns-card-padding)');
    if (gap === 0) set('kpi-gap', '12px');
    else if (gap > 16) set('kpi-gap', '16px');
    if (Number(currentColor('kpi-border')?.alpha ?? 1) === 0) set('kpi-border', 'var(--ns-border)');
  } else if (otherWidth) frame(FIGURE_BORDERS.filter((_, index) => figures[index] > 0));
  return out;
}

/**
 * Derive card border and structural rule colors from the active gray ramp, after `gray`, `tint`,
 * and `ground`, and before `correctRegisteredPairs`.
 *
 * Field, checkbox, focus-ring, key, tooltip, and colored/brand borders are left untouched so
 * interactive controls keep at least 3:1 contrast in every setting.
 */
export function deriveLineColors(input: {
  readonly scheme: CssTokenScheme;
  readonly language: string | undefined;
  readonly lines: ThemeLinePreset;
  readonly gray?: string;
  readonly tint?: ThemeTintLevel;
  readonly roles: readonly string[];
  readonly currentColor: (role: string) => Color | undefined;
  readonly referenceOf: (role: string) => string | undefined;
}): ShapeColorLayers {
  const { scheme, language, lines, gray, tint, roles, currentColor, referenceOf } = input;
  const bg = currentColor('bg') ?? new Color(scheme === 'dark' ? 'black' : 'white');
  const card = sourceOver(currentColor('card') ?? bg, bg);
  const fg = sourceOver(
    currentColor('fg') ?? new Color(scheme === 'dark' ? 'white' : 'black'),
    card,
  );
  const own = grayFamilyOf(currentColor);
  const family = activeGrayFamily(gray, currentColor);
  const strength = TINT_STRENGTH[tint ?? 'medium'];
  const brand = ['primary', 'brand', 'ring'].flatMap((role) => currentColor(role) ?? []);

  const tierShades: Readonly<Record<LineTier, Color>> = lines === 'ink'
    ? {
      subtle: grayShadeAtContrast(
        card,
        fg,
        Math.min(4.5, Math.max(2.5, Color.contrast(fg, card, 'WCAG21') * 0.6)),
        family,
        strength,
      ),
      default: fg,
      strong: fg,
    }
    : {
      subtle: grayShadeAtContrast(
        card,
        fg,
        LINE_CONTRAST_TARGETS[lines].subtle,
        family,
        strength,
      ),
      default: grayShadeAtContrast(
        card,
        fg,
        LINE_CONTRAST_TARGETS[lines].default,
        family,
        strength,
      ),
      strong: grayShadeAtContrast(
        card,
        fg,
        LINE_CONTRAST_TARGETS[lines].strong,
        family,
        strength,
      ),
    };

  const eligible = new Set<string>();
  for (const role of roles) {
    if (roleRegistry.roles[`--ns-${role}`] !== 'color') continue;
    if (!belongsToTheme(role, scheme, language)) continue;
    if (!LINE_ROLE.test(role) || EXCLUDED_LINE_ROLE.test(role)) continue;
    const color = currentColor(role);
    if (!color || Number(color.alpha) === 0) continue;
    if (!isGrayRole(role, color, own, brand, currentColor)) continue;
    eligible.add(role);
  }

  const base: Record<string, string> = {};
  const oklch: Record<string, string> = {};
  for (const role of eligible) {
    const tier = lineTierOf(role);
    const ref = referenceOf(role);
    // Keep pure references when they already point to another updated role in the same tier.
    if (ref && !isRampStep(ref) && eligible.has(ref) && lineTierOf(ref) === tier) continue;
    const shade = tierShades[tier];
    base[`--ns-${role}`] = hexAlphaOf(shade);
    oklch[`--ns-${role}`] = oklchCssOf(shade);
  }
  return { base, oklch };
}

/**
 * Derive shadow offset, blur, composite, and color declarations for one scheme.
 *
 * Blurred shadows take the hue of the active gray (~12% alpha in light mode, ~45% in dark mode).
 * Offset and block shadows keep at least 1.5:1 contrast against the page in dark mode.
 */
export function deriveShadowDeclarations(input: {
  readonly scheme: CssTokenScheme;
  readonly language: string | undefined;
  readonly shadows: ThemeShadowPreset;
  readonly gray?: string;
  readonly tint?: ThemeTintLevel;
  readonly theme: Readonly<Record<string, string>>;
  readonly currentColor: (role: string) => Color | undefined;
}): ShapeColorLayers {
  const { scheme, language, shadows, gray, tint, theme, currentColor } = input;
  const bg = currentColor('bg') ?? new Color(scheme === 'dark' ? 'black' : 'white');
  const fg = sourceOver(
    currentColor('fg') ?? new Color(scheme === 'dark' ? 'white' : 'black'),
    bg,
  );
  const line = sourceOver(currentColor('border') ?? fg, bg);
  const family = activeGrayFamily(gray, currentColor);
  const strength = TINT_STRENGTH[tint ?? 'medium'];
  const floatingTopbar = (pxOf(theme['--ns-topbar-radius']) ?? 0) > 0;

  const blurChroma = family.chroma > 0
    ? Math.min(
      scheme === 'dark' ? 0.03 : 0.04,
      family.chroma * (scheme === 'dark' ? 1 : 1.5) * Math.min(1.5, strength),
    )
    : 0;
  const blurColor = toSrgb(
    new Color(
      'oklch',
      [scheme === 'dark' ? 0.08 : 0.2, blurChroma, family.hue],
      scheme === 'dark' ? 0.45 : 0.12,
    ),
  );

  const ensureVisibleOnPage = (color: Color): Color => {
    const solid = sourceOver(color, bg);
    if (Color.contrast(solid, bg, 'WCAG21') >= 1.5) return solid;
    return closestShade(solid, [bg], 1.5) ?? fg;
  };

  let shadowX = '0px';
  let shadowY = '0px';
  let shadowBlur = '0px';
  let shadowColor: Color = TRANSPARENT;
  let controlX = '0px';
  let controlY = '0px';
  let controlColor: Color = TRANSPARENT;
  let overlayY = '0px';
  let overlayBlur = '0px';
  let overlayColor: Color = TRANSPARENT;
  let topbarY = '0px';
  let topbarBlur = '0px';
  let hasCardShadow = false;
  let hasOverlayShadow = false;

  switch (shadows) {
    case 'none':
      break;
    case 'menus':
      overlayY = '12px';
      overlayBlur = '32px';
      overlayColor = blurColor;
      hasOverlayShadow = true;
      break;
    case 'soft':
      shadowY = '2px';
      shadowBlur = '8px';
      shadowColor = blurColor;
      overlayY = '12px';
      overlayBlur = '32px';
      overlayColor = blurColor;
      hasCardShadow = true;
      hasOverlayShadow = true;
      break;
    case 'float':
      shadowY = '12px';
      shadowBlur = '32px';
      shadowColor = blurColor;
      overlayY = '16px';
      overlayBlur = '40px';
      overlayColor = blurColor;
      if (floatingTopbar) {
        topbarY = '6px';
        topbarBlur = '24px';
      }
      hasCardShadow = true;
      hasOverlayShadow = true;
      break;
    case 'deep':
      shadowY = '18px';
      shadowBlur = '44px';
      shadowColor = blurColor;
      overlayY = '18px';
      overlayBlur = '44px';
      overlayColor = blurColor;
      if (floatingTopbar) {
        topbarY = '8px';
        topbarBlur = '32px';
      }
      hasCardShadow = true;
      hasOverlayShadow = true;
      break;
    case 'offset': {
      const hard = ensureVisibleOnPage(line);
      shadowX = '4px';
      shadowY = '4px';
      shadowBlur = '0px';
      shadowColor = hard;
      controlX = '3px';
      controlY = '3px';
      controlColor = hard;
      overlayY = '4px';
      overlayBlur = '0px';
      overlayColor = hard;
      hasCardShadow = true;
      hasOverlayShadow = true;
      break;
    }
    case 'block': {
      const hard = ensureVisibleOnPage(fg);
      shadowX = '6px';
      shadowY = '6px';
      shadowBlur = '0px';
      shadowColor = hard;
      controlX = '4px';
      controlY = '4px';
      controlColor = hard;
      overlayY = '6px';
      overlayBlur = '0px';
      overlayColor = hard;
      hasCardShadow = true;
      hasOverlayShadow = true;
      break;
    }
  }

  const base: Record<string, string> = {};
  const oklch: Record<string, string> = {};
  const hasThemeProp = (prop: string): boolean =>
    prop in theme && belongsToTheme(prop.slice('--ns-'.length), scheme, language);
  const setLength = (prop: string, value: string, required = false): void => {
    if (required || hasThemeProp(prop)) base[prop] = value;
  };
  const setColor = (prop: string, color: Color, required = false): void => {
    if (!required && !hasThemeProp(prop)) return;
    base[prop] = hexAlphaOf(color);
    oklch[prop] = oklchCssOf(color);
  };

  setLength('--ns-shadow-x', shadowX, true);
  setLength('--ns-shadow-offset-y', shadowY, true);
  setLength('--ns-shadow-blur', shadowBlur, true);
  setColor('--ns-shadow-color', shadowColor, true);

  setLength('--ns-shadow-control-x', controlX, true);
  setLength('--ns-shadow-control-y', controlY, true);
  setColor('--ns-control-shadow-color', controlColor, true);

  setLength('--ns-shadow-overlay-y', overlayY, true);
  setLength('--ns-shadow-overlay-blur', overlayBlur, true);
  setColor('--ns-shadow-overlay-color', overlayColor, true);

  setLength('--ns-topbar-shadow-y', topbarY, true);
  setLength('--ns-topbar-shadow-blur', topbarBlur, true);

  const cardComposite = hasCardShadow
    ? 'var(--ns-shadow-x) var(--ns-shadow-offset-y) var(--ns-shadow-blur) 0px var(--ns-shadow-color)'
    : 'none';
  const overlayComposite = hasOverlayShadow
    ? 'var(--ns-shadow-x) var(--ns-shadow-overlay-y) var(--ns-shadow-overlay-blur) 0px var(--ns-shadow-overlay-color)'
    : 'none';
  base['--ns-shadow-xs'] = cardComposite;
  base['--ns-shadow-sm'] = cardComposite;
  base['--ns-shadow-md'] = overlayComposite;
  base['--ns-shadow-lg'] = overlayComposite;
  base['--ns-shadow-xl'] = overlayComposite;

  // Studio, effect, tactile, and liquid twins when present in the theme.
  setLength('--ns-studio-shadow-x', shadowX);
  setLength('--ns-studio-button-shadow-x', controlX);
  setLength('--ns-studio-button-shadow-y', controlY);
  setColor('--ns-studio-button-shadow', controlColor);
  setLength('--ns-studio-topbar-shadow-y', topbarY);
  setLength('--ns-studio-topbar-shadow-blur', topbarBlur);

  setColor(
    scheme === 'light' ? '--ns-effect-l-control-shadow' : '--ns-effect-d-control-shadow',
    controlColor,
  );
  setColor('--ns-liquid-effect-shadow', overlayColor);
  setColor('--ns-tactile-shadow-shade', shadowColor);
  if (shadows === 'none') {
    setColor('--ns-tactile-shadow-highlight', TRANSPARENT);
  }

  return { base, oklch };
}
