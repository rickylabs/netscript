/**
 * Pictures of the gray and page settings for the theme builder, and the settings that come closest to
 * a theme. Only the generator loads this module, because it needs Color.js.
 *
 * @module
 */
import { oklchOf } from '../../../packages/fresh-ui/src/tokens/theme/contrast-shades.ts';
import { brandAreaBackground } from '../../../packages/fresh-ui/src/tokens/theme/area-colors.ts';
import { deriveErrorColors } from '../../../packages/fresh-ui/src/tokens/theme/error-colors.ts';
import {
  grayFamilyOf,
  hueDistance,
} from '../../../packages/fresh-ui/src/tokens/theme/gray-roles.ts';
import {
  hexOf,
  resolveCssColorExpression,
  toSrgb,
} from '../../../packages/fresh-ui/src/tokens/theme/color-math.ts';
import {
  deriveSurfaceColors,
  GRAY_FAMILIES,
  OWN_HUE_CHROMA,
} from '../../../packages/fresh-ui/src/tokens/theme/surface-colors.ts';
import {
  type CssTokenScheme,
  THEME_ERROR_PALETTES,
  THEME_GRAY_NAMES,
  THEME_GROUND_PRESETS,
  THEME_TINT_LEVELS,
  type ThemeGrayName,
  type ThemeGroundPreset,
} from '../../../packages/fresh-ui/src/tokens/theme/theme-contract.ts';
import type { PresetChoice, SurfaceSamples } from './catalog.ts';

type SurfaceSettings = NonNullable<PresetChoice['surfaces']>;

const SCHEMES = ['light', 'dark'] as const;
type Color = NonNullable<ReturnType<typeof resolveCssColorExpression>>;
/** A color from its CSS notation. */
const color = (value: string): Color => resolveCssColorExpression(value, {})!;
/** Colors of a theme without a tint, so a picture shows only what the setting does. */
const PLAIN: Readonly<Partial<Record<string, readonly [light: number, dark: number]>>> = {
  bg: [1, 0.21],
  card: [1, 0.21],
  muted: [0.955, 0.27],
  border: [0.9, 0.32],
  'muted-fg': [0.5, 0.7],
  fg: [0.22, 0.97],
};

function sample(
  settings: Partial<SurfaceSettings>,
  scheme: CssTokenScheme,
  roles: readonly string[],
): string[] {
  const { base } = deriveSurfaceColors({
    ...settings,
    scheme,
    roles,
    themeColor: (role) =>
      PLAIN[role] && color(`oklch(${PLAIN[role][scheme === 'dark' ? 1 : 0]} 0 0)`),
    referenceOf: () => undefined,
  });
  return roles.map((role) => base[`--ns-${role}`]);
}

/** Page, quiet fill, line, quiet text and text of one gray. */
const graySample = (gray: ThemeGrayName): string[] =>
  sample({ gray, ground: 'deep' }, 'light', ['bg', 'muted', 'border', 'muted-fg', 'fg'])
    // A gray without a color leaves the text as it is.
    .map((step, index) => step ?? ['', '', '', '#636363', '#1b1b1b'][index]);

/** Page, card and line of one page setting. */
const groundSample = (ground: ThemeGroundPreset, scheme: CssTokenScheme): string[] =>
  sample({ ground }, scheme, ['bg', 'card', 'border']);

// Swatches for choices that depend on both the theme and the current mode.
export function paletteSamples(
  token: (role: string) => string,
  scheme: CssTokenScheme,
): { areaBrand: string; errors: string[] } {
  const themeColor = (role: string) => color(token(role));
  return {
    areaBrand: hexOf(brandAreaBackground(themeColor('primary'), scheme)),
    errors: THEME_ERROR_PALETTES.map((palette) => {
      const { base } = deriveErrorColors({
        scheme,
        palette,
        roles: ['destructive'],
        themeColor,
        referenceOf: () => undefined,
      });
      return base['--ns-destructive'] ?? token('destructive');
    }),
  };
}

/** The pictures of every choice, for the catalog. */
export const surfaceSamples = (): SurfaceSamples => ({
  grays: Object.fromEntries(
    THEME_GRAY_NAMES.map((name) => [name, { ...GRAY_FAMILIES[name], steps: graySample(name) }]),
  ),
  grounds: Object.fromEntries(
    THEME_GROUND_PRESETS.map((name) => [name, {
      light: groundSample(name, 'light'),
      dark: groundSample(name, 'dark'),
    }]),
  ),
  hues: Array.from(
    { length: 13 },
    (_, step) => hexOf(toSrgb(color(`oklch(0.72 0.09 ${step * 30 % 360})`))),
  ),
  ownChroma: OWN_HUE_CHROMA,
});

/** Below this chroma a theme counts as gray without a color. */
const COLORLESS = 0.004;
/** A named gray stands for a theme whose hue is this close, in degrees. */
const SAME_HUE = 12;

/** The settings that come closest to a theme. `colors` has each role in both modes. */
export function closestSurfaces(
  colors: Readonly<Record<CssTokenScheme, (role: string) => string>>,
): SurfaceSettings {
  const themeColor = (scheme: CssTokenScheme) => (role: string) => color(colors[scheme](role));
  const { hue, chroma } = grayFamilyOf(themeColor('light'));
  const gray = chroma < COLORLESS ? 'neutral' : THEME_GRAY_NAMES
    .filter((name) =>
      GRAY_FAMILIES[name].chroma > 0 && hueDistance(GRAY_FAMILIES[name].hue, hue) <= SAME_HUE
    )
    .sort((a, b) =>
      hueDistance(GRAY_FAMILIES[a].hue, hue) - hueDistance(GRAY_FAMILIES[b].hue, hue)
    )[0] ?? `hue-${Math.round(hue) % 360}`;
  const roles = ['bg', 'card', 'muted', 'border'];
  const distance = (settings: SurfaceSettings): number =>
    SCHEMES.reduce((sum, scheme) => {
      const before = themeColor(scheme);
      const { base } = deriveSurfaceColors({
        ...settings,
        scheme,
        roles,
        themeColor: before,
        referenceOf: () => undefined,
      });
      return sum + roles.reduce((total, role) => {
        const after = base[`--ns-${role}`];
        return total + (after ? oklabDistance(before(role), color(after)) : 0);
      }, 0);
    }, 0);
  const candidates = THEME_GROUND_PRESETS.flatMap((ground) =>
    // A gray without a color has no tint.
    (gray === 'neutral' ? ['medium'] as const : THEME_TINT_LEVELS)
      .map((tint): SurfaceSettings => ({ gray, tint, ground }))
  );
  return candidates.map((settings) => ({ settings, value: distance(settings) }))
    .sort((a, b) => a.value - b.value)[0].settings;
}

function oklabDistance(left: Color, right: Color): number {
  const points = [left, right].map((point) => {
    const [lightness, chroma, hue] = oklchOf(point);
    const angle = hue * Math.PI / 180;
    return [lightness, chroma * Math.cos(angle), chroma * Math.sin(angle)];
  });
  return Math.hypot(...points[0].map((value, index) => value - points[1][index]));
}
