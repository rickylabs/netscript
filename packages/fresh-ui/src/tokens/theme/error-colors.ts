import Color from 'npm:colorjs.io@0.5.2';
import { TEXT_CONTRAST_MINIMUM } from '../domain/contrast-contract.ts';
import { parseBrandColor } from './brand-inputs.ts';
import { hexAlphaOf, oklchCssOf, toSrgb } from './color-math.ts';
import { closestShade, oklchOf, ROUNDING_LOSS } from './contrast-shades.ts';
import { isRampStep } from './gray-roles.ts';
import {
  type CssTokenScheme,
  THEME_ERROR_PALETTES,
  type ThemeErrorPalette,
} from './theme-contract.ts';

/** Target OKLCH hues for each error color palette. */
export const ERROR_PALETTE_HUES: Readonly<Record<ThemeErrorPalette, number>> = {
  orange: 45,
  crimson: 10,
  magenta: 345,
};

/** Roles that carry error or destructive color semantics. Chart and code roles stay excluded. */
const ERROR_ROLE = /(?:^|-)(?:destructive|danger|error|critical)(?:-|$)/;

/** Minimum OKLCH chroma for an error role to take the new hue; neutral inks stay neutral. */
const MIN_ERROR_CHROMA = 0.015;

/** Minimum OKLCH chroma for a brand color to trigger red-green vision deficiency checks. */
const MIN_CHROMATIC_PRIMARY = 0.04;

/** OKLab distance below which a brand color and an error color look too similar in normal vision. */
const NORMAL_CLOSE_DISTANCE = 0.12;

/** OKLab distance below which a chromatic brand color and error color collide under dichromacy. */
const CVD_CLOSE_DISTANCE = 0.085;

/** Linear sRGB 3x3 simulation matrices for full protanopia and deuteranopia (Machado et al. 2009). */
const PROTANOPIA_MATRIX = [
  [0.152286, 1.052583, -0.204868],
  [0.114503, 0.786281, 0.099216],
  [-0.003882, -0.048116, 1.051998],
] as const;

const DEUTERANOPIA_MATRIX = [
  [0.367322, 0.860646, -0.227968],
  [0.280085, 0.672501, 0.047413],
  [-0.011820, 0.042940, 0.968881],
] as const;

type Matrix3x3 = readonly [
  readonly [number, number, number],
  readonly [number, number, number],
  readonly [number, number, number],
];

/** Whether a role name belongs to error or destructive UI tokens. */
export function isErrorRole(role: string): boolean {
  return ERROR_ROLE.test(role) && !isRampStep(role);
}

/** Input for deriving error and destructive colors in one scheme. */
export interface ErrorSchemeInput {
  readonly scheme: CssTokenScheme;
  readonly palette: ThemeErrorPalette;
  /** Every role of the theme that counts in this scheme. */
  readonly roles: readonly string[];
  /** Color of a theme role before the change, or `undefined` when the theme has no such color. */
  readonly themeColor: (role: string) => Color | undefined;
  /** The role that a role refers to, if its value is only a reference. */
  readonly referenceOf: (role: string) => string | undefined;
}

/** Declarations of one scheme. Keys are complete custom property names. */
export interface ErrorSchemeColors {
  readonly base: Readonly<Record<string, string>>;
  readonly oklch: Readonly<Record<string, string>>;
}

function companionForeground(role: string): string | undefined {
  if (role === 'destructive' || role === 'destructive-hover') return 'destructive-fg';
  if (role.endsWith('-bg')) return `${role.slice(0, -'-bg'.length)}-fg`;
  return undefined;
}

/**
 * Rotate every chromatic error and destructive role to the hue of `palette`, keeping lightness and
 * chroma as close to the theme as the sRGB gamut and contrast allow.
 */
export function deriveErrorColors(input: ErrorSchemeInput): ErrorSchemeColors {
  const { palette, roles, themeColor, referenceOf } = input;
  const targetHue = ERROR_PALETTE_HUES[palette];
  const base: Record<string, string> = {};
  const oklch: Record<string, string> = {};

  for (const role of roles) {
    if (!isErrorRole(role)) continue;
    const color = themeColor(role);
    const alpha = Number(color?.alpha);
    if (!color || alpha === 0) continue;
    const reference = referenceOf(role);
    if (reference && !isRampStep(reference) && isErrorRole(reference)) continue;

    const [lightness, chroma] = oklchOf(color);
    if (chroma < MIN_ERROR_CHROMA) continue;

    let next = toSrgb(new Color('oklch', [lightness, chroma, targetHue]));
    next.alpha = alpha;

    // If a solid error fill pairs with an achromatic label (white or near-black), keep the label
    // readable by nudging the fill's lightness just enough to meet 4.5:1.
    const fgRole = alpha >= 1 ? companionForeground(role) : undefined;
    const fgColor = fgRole ? themeColor(fgRole) : undefined;
    if (
      fgColor && Number(fgColor.alpha) >= 1 &&
      oklchOf(fgColor)[1] < MIN_ERROR_CHROMA &&
      Color.contrast(color, fgColor, 'WCAG21') >= TEXT_CONTRAST_MINIMUM &&
      Color.contrast(next, fgColor, 'WCAG21') < TEXT_CONTRAST_MINIMUM + ROUNDING_LOSS
    ) {
      const adjusted = closestShade(next, [fgColor], TEXT_CONTRAST_MINIMUM);
      if (adjusted) next = adjusted;
    }

    base[`--ns-${role}`] = hexAlphaOf(next);
    oklch[`--ns-${role}`] = oklchCssOf(next);
  }

  return { base, oklch };
}

function simulateDichromacy(color: Color, matrix: Matrix3x3): Color {
  const [r, g, b] = toSrgb(color).to('srgb-linear').coords.map(Number);
  const clamp = (value: number): number => Math.max(0, Math.min(1, value));
  return new Color('srgb-linear', [
    clamp(matrix[0][0] * r + matrix[0][1] * g + matrix[0][2] * b),
    clamp(matrix[1][0] * r + matrix[1][1] * g + matrix[1][2] * b),
    clamp(matrix[2][0] * r + matrix[2][1] * g + matrix[2][2] * b),
  ]);
}

function oklabDistance(left: Color, right: Color): number {
  const [al, aa, ab] = left.to('oklab').coords.map(Number);
  const [bl, ba, bb] = right.to('oklab').coords.map(Number);
  return Math.hypot(al - bl, aa - ba, ab - bb);
}

function colorSeparation(primary: Color, error: Color): number {
  const normal = oklabDistance(primary, error);
  if (oklchOf(primary)[1] < MIN_CHROMATIC_PRIMARY) return normal;
  const protan = oklabDistance(
    simulateDichromacy(primary, PROTANOPIA_MATRIX),
    simulateDichromacy(error, PROTANOPIA_MATRIX),
  );
  const deutan = oklabDistance(
    simulateDichromacy(primary, DEUTERANOPIA_MATRIX),
    simulateDichromacy(error, DEUTERANOPIA_MATRIX),
  );
  return Math.min(normal, protan, deutan);
}

/**
 * Report whether a brand color is hard to tell apart from an error color, in normal vision or for
 * readers with protanopia or deuteranopia.
 *
 * Accepts opaque CSS color strings (for example `#dc2626` and `#ce2626`).
 */
export function errorColorIsClose(primary: string, error: string): boolean {
  const p = parseBrandColor(primary);
  const e = parseBrandColor(error);
  if (oklabDistance(p, e) < NORMAL_CLOSE_DISTANCE) return true;
  if (oklchOf(p)[1] < MIN_CHROMATIC_PRIMARY) return false;
  const protan = oklabDistance(
    simulateDichromacy(p, PROTANOPIA_MATRIX),
    simulateDichromacy(e, PROTANOPIA_MATRIX),
  );
  if (protan < CVD_CLOSE_DISTANCE) return true;
  const deutan = oklabDistance(
    simulateDichromacy(p, DEUTERANOPIA_MATRIX),
    simulateDichromacy(e, DEUTERANOPIA_MATRIX),
  );
  return deutan < CVD_CLOSE_DISTANCE;
}

/** Pick the error palette (`orange`, `crimson`, or `magenta`) farthest from `primary`. */
export function suggestedErrorPalette(primary: string, error: string): ThemeErrorPalette {
  const p = parseBrandColor(primary);
  const e = parseBrandColor(error);
  const [lightness, chroma] = oklchOf(e);
  let best: ThemeErrorPalette = 'magenta';
  let bestScore = -1;
  for (const palette of THEME_ERROR_PALETTES) {
    const candidate = toSrgb(new Color('oklch', [lightness, chroma, ERROR_PALETTE_HUES[palette]]));
    const score = colorSeparation(p, candidate);
    if (score > bestScore) {
      bestScore = score;
      best = palette;
    }
  }
  return best;
}
