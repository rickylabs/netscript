import Color from 'npm:colorjs.io@0.5.2';
import { TEXT_CONTRAST_MINIMUM } from '../domain/contrast-contract.ts';
import { hexOf, toSrgb } from './color-math.ts';

const WHITE = new Color('srgb', [1, 1, 1]);
const INK = new Color('srgb', [0.07, 0.07, 0.08]);
const BLACK = new Color('srgb', [0, 0, 0]);

/** Below this chroma a color reads as gray: it has no hue that another color could share. */
export const GRAY_CHROMA = 0.03;
/** Distance between two tried OKLCH lightness values. */
const LIGHTNESS_STEP = 0.005;
/**
 * Extra contrast for a corrected shade. The stylesheet carries it as hex and as `oklch()`, and
 * both must pass after rounding.
 */
export const CONTRAST_MARGIN = 0.05;
/** Contrast that rounding can take from a color over a translucent tint. */
export const ROUNDING_LOSS = 0.02;

/** OKLCH coordinates with `0` in place of a missing hue. */
export function oklchOf(color: Color): readonly [lightness: number, chroma: number, hue: number] {
  const [lightness, chroma, hue] = color.to('oklch').coords;
  const known = (value: number): number => Number.isFinite(Number(value)) ? Number(value) : 0;
  return [known(lightness), known(chroma), known(hue)];
}

/** The lowest WCAG 2.1 contrast of a color over several opaque grounds. */
export function leastContrast(color: Color, grounds: readonly Color[]): number {
  return Math.min(...grounds.map((ground) => Color.contrast(color, ground, 'WCAG21')));
}

/**
 * The shade closest to `color` that reaches `minimum` contrast on every ground.
 *
 * A color that already passes comes back unchanged. Otherwise only the lightness moves, in both
 * directions at once, and the hue stays. Chroma falls near black and white, where sRGB has no
 * room for it. Returns `undefined` when no shade passes on all grounds.
 */
export function closestShade(
  color: Color,
  grounds: readonly Color[],
  minimum: number,
): Color | undefined {
  if (leastContrast(color, grounds) >= minimum + ROUNDING_LOSS) return color;
  const [lightness, chroma, hue] = oklchOf(color);
  for (let distance = LIGHTNESS_STEP; distance < 1; distance += LIGHTNESS_STEP) {
    for (const next of [lightness - distance, lightness + distance]) {
      if (next < 0 || next > 1) continue;
      const room = Math.min(1, Math.max(0.35, 1.6 - 2 * Math.abs(next - 0.55)));
      const shade = new Color(hexOf(new Color('oklch', [next, chroma * room, hue])));
      if (leastContrast(shade, grounds) >= minimum + CONTRAST_MARGIN) return toSrgb(shade);
    }
  }
  return undefined;
}

/**
 * Text color for a solid fill: the light or dark color of the theme, else white, near-black or
 * black. Black always passes where white and near-black both fail.
 */
export function readableOn(
  fill: Color,
  light: Color,
  dark: Color,
): { readonly color: Color; readonly isLight: boolean } {
  const contrast = (color: Color): number => Color.contrast(fill, color, 'WCAG21');
  const first = (colors: readonly Color[]): Color =>
    colors.find((color) => contrast(color) >= TEXT_CONTRAST_MINIMUM) ?? colors[colors.length - 1];
  const bestLight = first([light, WHITE]);
  const bestDark = first([dark, INK, BLACK]);
  return contrast(bestLight) >= contrast(bestDark)
    ? { color: bestLight, isLight: true }
    : { color: bestDark, isLight: false };
}
