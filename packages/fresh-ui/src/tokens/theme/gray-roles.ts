import type Color from 'npm:colorjs.io@0.5.2';
import { isBrandTint } from './brand-colors.ts';
import { hexAlphaOf } from './color-math.ts';
import { oklchOf } from './contrast-shades.ts';

/**
 * Names of roles with a color of their own: the brand, a state, a chart, code, a picture, or text
 * on one of them. The gray of a theme does not reach them, whatever their color is.
 */
const COLORED_ROLE = new RegExp(
  `^code-|(?:^|-)(?:${
    [
      '(?<!text-)primary|accent|brand|link|marker|ring|focus|on|switch-on|switch-thumb',
      'success|warning|warn|destructive|danger|error|critical|caution|info|important|status',
      'chart|block|avatar|aurora|band|wallpaper|traffic|window',
      'amber|blue|butter|green|lavender|lime|mint|orange|peach|pink|purple|red|rose|sky|tangerine',
    ].join('|')
  })(?:-|$)`,
);

/** Whether a role is a step of a color ramp. Ramps are the material of a theme and never change. */
export function isRampStep(role: string): boolean {
  return /^(?!chart-|kpi-|aurora-)[a-z]+(?:-[a-z]+)?-\d+$/.test(role);
}

/** The tiles of the key figures have a numbered role each. */
const TILE = /(?:^|-)kpi-(?:.+-)?\d$/;

/** Whether a theme gives the key figures a color each. Such tiles are decoration and do not change. */
function hasColoredTiles(
  role: string,
  themeColor: (role: string) => Color | undefined,
): boolean {
  if (!TILE.test(role)) return false;
  const colors = [1, 2, 3, 4].map((tile) => themeColor(role.replace(/\d$/, String(tile))));
  return new Set(colors.map((color) => color && hexAlphaOf(color))).size > 1;
}

/** Below this chroma a color reads as gray, whatever its hue is. */
const PLAIN_CHROMA = 0.03;
/** Some themes tint their grays more, up to this chroma, in one hue. */
const TINTED_CHROMA = 0.09;
const TINTED_HUE_RANGE = 30;

/**
 * The grays of a theme can have the hue of its brand color, so a quiet tint can be either of the
 * two. A tint that is much stronger than the grays belongs to the brand. What is selected shows the
 * brand color sooner than a track or a line does.
 */
const STATE_ROLE = /(?:^|-)(?:selected|active|sel-bg)$/;
const GRAY_STATE = 1.2;
const GRAY_STRUCTURE = 2.1;

/** Hue of the grays of a theme, and the chroma that they have at medium lightness. */
export interface GrayFamily {
  readonly hue: number;
  readonly chroma: number;
}

/** Share of the chroma of a gray family that a lightness can take. */
export function chromaShare(lightness: number): number {
  if (lightness > 0.85) return 0.22 + (1 - lightness) * 2.4;
  return lightness < 0.3 ? 0.55 : 1;
}

/** Distance of two hues in degrees, from 0 to 180. */
export function hueDistance(left: number, right: number): number {
  return Math.abs(((left - right + 540) % 360) - 180);
}

/** The gray family of a theme, read from its quiet fill and its border. */
export function grayFamilyOf(themeColor: (role: string) => Color | undefined): GrayFamily {
  const samples = ['muted', 'border'].flatMap((role) => {
    const color = themeColor(role);
    if (!color || Number(color.alpha) === 0) return [];
    const [lightness, chroma, hue] = oklchOf(color);
    return chroma > 0.0005 ? [{ lightness, chroma, angle: hue * Math.PI / 180 }] : [];
  });
  if (samples.length === 0) return { hue: 0, chroma: 0 };
  const sum = (of: (sample: typeof samples[number]) => number): number =>
    samples.reduce((total, sample) => total + of(sample), 0);
  const angle = Math.atan2(
    sum(({ chroma, angle }) => chroma * Math.sin(angle)),
    sum(({ chroma, angle }) => chroma * Math.cos(angle)),
  );
  return {
    hue: (angle * 180 / Math.PI + 360) % 360,
    chroma: sum(({ lightness, chroma }) => Math.min(0.06, chroma / chromaShare(lightness))) /
      samples.length,
  };
}

/**
 * Whether a role belongs to the grays of a theme: page, cards, lines, text, shadows.
 *
 * The name excludes what always has a color of its own. The color decides the rest, because one
 * theme gives a tab or a tile its brand color and another theme keeps it gray. A new role of a
 * theme needs no entry in a list.
 */
export function isGrayRole(
  role: string,
  color: Color,
  family: GrayFamily,
  brand: readonly Color[],
  themeColor: (role: string) => Color | undefined,
): boolean {
  if (isRampStep(role) || COLORED_ROLE.test(role) || hasColoredTiles(role, themeColor)) {
    return false;
  }
  const [lightness, chroma, hue] = oklchOf(color);
  const strength = chroma / (family.chroma * chromaShare(lightness));
  const limit = STATE_ROLE.test(role) ? GRAY_STATE : GRAY_STRUCTURE;
  if (isBrandTint(role, color, brand) && !(strength < limit)) return false;
  return chroma < PLAIN_CHROMA || /(?:^|-)shadow(?:-|$)/.test(role) ||
    (chroma <= TINTED_CHROMA && family.chroma > 0 &&
      hueDistance(hue, family.hue) <= TINTED_HUE_RANGE);
}
