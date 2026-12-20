import Color from 'npm:colorjs.io@0.5.2';
import { hexAlphaOf, oklchCssOf, sourceOver, toSrgb } from './color-math.ts';
import { oklchOf } from './contrast-shades.ts';
import {
  chromaShare,
  type GrayFamily,
  grayFamilyOf,
  isGrayRole,
  isRampStep,
} from './gray-roles.ts';
import type {
  CssTokenScheme,
  ThemeGrayName,
  ThemeGroundPreset,
  ThemeTintLevel,
} from './theme-contract.ts';

/** Hue and chroma of the named grays. */
export const GRAY_FAMILIES: Readonly<Record<ThemeGrayName, GrayFamily>> = {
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
/** Chroma of a gray that the developer gives as a hue. */
export const OWN_HUE_CHROMA = 0.02;

/** Factor on the chroma of the gray family. */
const TINT_STRENGTH: Readonly<Record<ThemeTintLevel, number>> = { low: 0.5, medium: 1, high: 2.2 };

/** OKLCH lightness of the page and of a card. */
const GROUND_LIGHTNESS: Readonly<
  Record<ThemeGroundPreset, Readonly<Record<CssTokenScheme, readonly [page: number, card: number]>>>
> = {
  white: { light: [1, 1], dark: [0.2, 0.2] },
  soft: { light: [0.964, 1], dark: [0.185, 0.222] },
  tinted: { light: [0.95, 0.985], dark: [0.185, 0.235] },
  paper: { light: [0.968, 0.968], dark: [0.2, 0.2] },
  deep: { light: [0.945, 0.982], dark: [0.152, 0.184] },
};

/** Lightness of each surface that has a fixed place between the page and a card. */
function groundSlots(ground: ThemeGroundPreset, scheme: CssTokenScheme) {
  const [page, card] = GROUND_LIGHTNESS[ground][scheme];
  const dark = scheme === 'dark';
  return {
    page,
    card,
    surface: dark ? card - 0.012 : Math.min(card - 0.018, 0.972),
    raised: dark ? card + 0.03 : Math.min(1, card + 0.01),
    hover: dark ? card + 0.035 : card - 0.03,
    muted: dark ? card + 0.048 : card - 0.06,
    lineSubtle: dark ? card + 0.065 : card - 0.064,
    line: dark ? card + 0.12 : card - 0.106,
    lineStrong: dark ? 0.49 : 0.79,
    field: dark ? 0.55 : 0.62,
  };
}
type GroundSlot = keyof ReturnType<typeof groundSlots>;

/**
 * The surfaces and lines that stand for one of the places above. Design languages name the same
 * place in their own way. Every other surface keeps its distance to the page or to the card.
 */
const ROLES_BY_SLOT: Readonly<Record<GroundSlot, string>> = {
  page: 'bg topbar-bg topbar-l-bg topbar-d-bg studio-topbar-bg bloom-canvas ' +
    'cupertino-surface-bg liquid-surface-bg fluent-solid-base fluent-mica-tint tactile-surface-base',
  card: 'card card-bg card-l-bg card-d-bg studio-card-bg bloom-surface cupertino-surface-card ' +
    'cupertino-field-fill liquid-surface-card liquid-field-bg fluent-card-default ' +
    'tactile-surface-tone',
  surface: 'surface studio-card-footer liquid-surface-zebra fluent-card-secondary ' +
    'tactile-surface-well',
  raised: 'surface-raised cupertino-surface-raised liquid-surface-raised',
  hover: 'hover',
  muted: 'muted bloom-surface-high cupertino-surface-well liquid-surface-well',
  lineSubtle: 'border-subtle bloom-line',
  line: 'border card-border card-l-border card-d-border kpi-border kpi-l-border kpi-d-border ' +
    'studio-card-border studio-kpi-border bloom-outline cupertino-border-default ' +
    'liquid-border-default tactile-edge-border',
  lineStrong: 'border-strong',
  field: 'input-border input-l input-d studio-input-border bloom-field-edge ' +
    'cupertino-border-input liquid-border-input tactile-edge-control',
};
const SLOT_OF_ROLE: ReadonlyMap<string, GroundSlot> = new Map(
  Object.entries(ROLES_BY_SLOT).flatMap(([slot, roles]) =>
    roles.split(' ').map((role) => [role, slot as GroundSlot] as const)
  ),
);

/** Places that keep their transparency: they look right when the page shows through them. */
const GLASS_SLOTS: ReadonlySet<GroundSlot> = new Set(['page', 'card', 'surface', 'raised']);

/** Surfaces that lie on the page. The others lie on a card. */
const PAGE_SURFACE = /(?:^|-)(?:nav|topbar|sidebar|canvas)(?:-|$)/;
/** Largest lightness distance to the page or a card at which a gray counts as a surface. */
const SURFACE_RANGE = 0.2;

/** Share of the possible chroma that a dark surface takes with a medium tint. */
const DARK_SHARE = 0.17;

/** The largest chroma that sRGB has for a lightness and a hue. */
function largestChroma(lightness: number, hue: number): number {
  let [inside, outside] = [0, 0.4];
  for (let step = 0; step < 12; step++) {
    const chroma = (inside + outside) / 2;
    if (new Color('oklch', [lightness, chroma, hue]).inGamut('srgb', { epsilon: 0 })) {
      inside = chroma;
    } else outside = chroma;
  }
  return inside;
}

/** The translucent color that looks like `surface` when it lies on `page`. */
function glass(surface: Color, page: Color, alpha: number): Color {
  const coords = surface.coords.map((value, index) =>
    Math.min(1, Math.max(0, (value - (1 - alpha) * page.coords[index]) / alpha))
  ) as [number, number, number];
  return new Color('srgb', coords, alpha);
}

/** Gray, tint and ground for one scheme of a theme. */
export interface SurfaceSchemeInput {
  readonly scheme: CssTokenScheme;
  /** Validated name of a gray family, or `hue-0` to `hue-359`. */
  readonly gray?: string;
  readonly tint?: ThemeTintLevel;
  readonly ground?: ThemeGroundPreset;
  /** Every role of the theme that counts in this scheme. */
  readonly roles: readonly string[];
  /** Color of a theme role before the change, or `undefined` when the theme has no such color. */
  readonly themeColor: (role: string) => Color | undefined;
  /** The role that a role refers to, if its value is only a reference. */
  readonly referenceOf: (role: string) => string | undefined;
}

/** Declarations of one scheme. Keys are complete custom property names. */
export interface SurfaceSchemeColors {
  /** Hex colors, for every browser. */
  readonly base: Readonly<Record<string, string>>;
  /** The same colors in `oklch()`. */
  readonly oklch: Readonly<Record<string, string>>;
}

/**
 * Derive every gray role of a theme, in one scheme: surfaces, lines, text and shadows.
 *
 * `gray` sets the hue and `tint` the strength of the color in it. Lightness stays, so the theme
 * keeps its contrast. `ground` sets the lightness of the page and of a card, and every other
 * surface moves with them. Roles with a color of their own do not change.
 */
export function deriveSurfaceColors(input: SurfaceSchemeInput): SurfaceSchemeColors {
  const { scheme, gray, ground, themeColor, referenceOf } = input;
  const own = grayFamilyOf(themeColor);
  const family = gray === undefined ? own : GRAY_FAMILIES[gray as ThemeGrayName] ??
    { hue: Number(gray.slice('hue-'.length)), chroma: OWN_HUE_CHROMA };
  const strength = TINT_STRENGTH[input.tint ?? 'medium'];
  const recolors = gray !== undefined || strength !== 1;
  const brand = ['primary', 'brand', 'ring'].flatMap((role) => themeColor(role) ?? []);

  const base: Record<string, string> = {};
  const oklch: Record<string, string> = {};
  const set = (role: string, color: Color): void => {
    base[`--ns-${role}`] = hexAlphaOf(color);
    oklch[`--ns-${role}`] = oklchCssOf(color);
  };

  const slots = ground && groundSlots(ground, scheme);
  const page = themeColor('bg') ?? new Color(scheme === 'dark' ? 'black' : 'white');
  // Some themes have translucent cards. Their place is the painted color.
  const before = {
    page: oklchOf(page)[0],
    card: oklchOf(sourceOver(themeColor('card') ?? page, page))[0],
  };
  /** Lightness of a surface on the new ground, or `undefined` for what stays in its place. */
  const placed = (role: string, lightness: number, alpha: number): number | undefined => {
    if (!slots) return undefined;
    const slot = SLOT_OF_ROLE.get(role);
    // A translucent line or fill shows on any ground.
    if (alpha < 1) return slot && GLASS_SLOTS.has(slot) ? slots[slot] : undefined;
    if (slot) return slots[slot];
    const layer = PAGE_SURFACE.test(role) ? 'page' : 'card';
    return Math.abs(lightness - before[layer]) < SURFACE_RANGE
      ? Math.min(1, Math.max(0, lightness + slots[layer] - before[layer]))
      : undefined;
  };
  /** A surface takes more of the tint than text of the same family. */
  const surfaceChroma = (lightness: number): number => {
    const full = strength * family.chroma * 1.111;
    const most = family.chroma > 0 ? Math.max(0.065, family.chroma * 1.6) : 0;
    if (scheme === 'light') return Math.min(most, full * (0.35 + (1 - lightness) * 4));
    // A dark blue takes much more color than a dark green or red. With the same share of what is
    // possible every hue looks equally quiet. The own gray of a theme keeps its color.
    const share = gray === undefined
      ? 1
      : strength * DARK_SHARE * largestChroma(lightness, family.hue);
    return Math.min(most, full * 1.15, share);
  };

  const shade = (lightness: number, chroma: number, hue: number): Color =>
    toSrgb(new Color('oklch', [lightness, chroma, hue]));
  const surfaceShade = (lightness: number): Color =>
    shade(lightness, surfaceChroma(lightness), family.hue);

  for (const role of input.roles) {
    const color = themeColor(role);
    const alpha = Number(color?.alpha);
    if (!color || alpha === 0) continue;
    const slot = SLOT_OF_ROLE.get(role);
    const reference = referenceOf(role);
    // A reference follows its role. Only a place of its own on the new ground needs a value.
    if (
      reference && !isRampStep(reference) &&
      !(slots && slot && SLOT_OF_ROLE.get(reference) !== slot)
    ) continue;
    if (!slot && !isGrayRole(role, color, own, brand, themeColor)) continue;

    const [lightness, chroma, hue] = oklchOf(color);
    const place = placed(role, lightness, alpha);
    if (place !== undefined) {
      const surface = surfaceShade(place);
      set(role, slots && alpha < 1 ? glass(surface, surfaceShade(slots.page), alpha) : surface);
      continue;
    }
    // Black has no hue, and white takes one only with a high tint.
    if (!recolors || lightness < 0.001) continue;
    if (lightness > 0.999 && (strength <= 1 || family.chroma === 0)) continue;
    // A very light gray has little room for color. A high tint makes it a little darker.
    const darker = lightness > 0.9 && strength > 1 && family.chroma > 0
      ? (strength - 1) * 0.012
      : 0;
    const tinted = gray === undefined
      ? Math.min(0.09, chroma * strength)
      : family.chroma * Math.min(1.2, chromaShare(lightness) * strength);
    if (tinted === 0 && chroma < 0.0005) continue;
    const next = shade(lightness - darker, tinted, gray === undefined ? hue : family.hue);
    next.alpha = alpha;
    set(role, next);
  }
  return { base, oklch };
}
