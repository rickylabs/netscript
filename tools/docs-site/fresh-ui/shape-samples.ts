/**
 * Pictures of the corner, density, shadow, border and line settings for the theme builder, and the
 * settings that come closest to a theme. Only the generator loads this module, because it needs
 * Color.js.
 *
 * @module
 */
import { leastContrast } from '../../../packages/fresh-ui/src/tokens/theme/contrast-shades.ts';
import {
  resolveCssColorExpression,
  sourceOver,
} from '../../../packages/fresh-ui/src/tokens/theme/color-math.ts';
import {
  BORDER_WIDTH_VALUES,
  DENSITY_ROLE_TABLES,
  deriveCornerDeclarations,
  deriveLineColors,
  deriveShadowDeclarations,
} from '../../../packages/fresh-ui/src/tokens/theme/shape-roles.ts';
import {
  THEME_BORDER_PRESETS,
  THEME_CORNER_PRESETS,
  THEME_DENSITY_PRESETS,
  THEME_LINE_PRESETS,
  THEME_SHADOW_PRESETS,
  type ThemeBorderPreset,
  type ThemeCornerPreset,
  type ThemeDensityPreset,
  type ThemeLinePreset,
  type ThemeShadowPreset,
} from '../../../packages/fresh-ui/src/tokens/theme/theme-contract.ts';
import type { PresetChoice, ShapeSamples } from './catalog.ts';

type ShapeSettings = NonNullable<PresetChoice['shapeSettings']>;
/** Reads a role of a theme, with its references resolved. */
type RoleReader = (role: string) => string;

const PLAIN: Readonly<Record<string, string>> = {
  bg: 'oklch(0.94 0 0)',
  card: 'oklch(1 0 0)',
  fg: 'oklch(0.22 0 0)',
  border: 'oklch(0.75 0 0)',
  'border-subtle': 'oklch(0.9 0 0)',
};
const color = (value: string) => resolveCssColorExpression(value, {})!;
/** The parts that every derived picture starts with: a light theme without a color. */
const plain = {
  scheme: 'light',
  language: undefined,
  currentColor: (role: string) => PLAIN[role] ? color(PLAIN[role]) : undefined,
} as const;

const pixels = (size: string): number => parseFloat(size) * (size.endsWith('rem') ? 16 : 1);
const each = <Name extends string, Value>(
  names: readonly Name[],
  valueOf: (name: Name) => Value,
): Record<Name, Value> =>
  Object.fromEntries(names.map((name) => [name, valueOf(name)])) as Record<Name, Value>;

/** Corners of a card, a button and a field in px. */
const CORNERS = each(THEME_CORNER_PRESETS, (corners) => {
  const roles = deriveCornerDeclarations({ ...plain, theme: {}, corners });
  const size = (role: string): number => pixels(roles[`--ns-radius-${role}`]);
  return { card: size('card'), button: size('control'), field: size('input') };
});
const HEIGHTS = each(
  THEME_DENSITY_PRESETS,
  (density) => pixels(DENSITY_ROLE_TABLES[density]['--ns-control-height']),
);
const LINES = each(THEME_LINE_PRESETS, (lines) => {
  const { base } = deriveLineColors({
    ...plain,
    lines,
    roles: ['border', 'border-subtle'],
    referenceOf: () => undefined,
  });
  return { border: base['--ns-border'], rule: base['--ns-border-subtle'] };
});

/** A shadow at a third of its size. A soft one is stronger than in an app, so that it shows. */
function shadowSample(shadows: ThemeShadowPreset): { card: string; menu: string } {
  const { base } = deriveShadowDeclarations({ ...plain, shadows, theme: {} });
  const shadow = (y: string, blur: string, tone: string): string => {
    const [left, top, soft] = [base['--ns-shadow-x'], base[y], base[blur]].map((size) =>
      Math.round(pixels(size) / 3 * 10) / 10
    );
    return Number(color(base[tone]).alpha) === 0
      ? 'none'
      : `${left}px ${top}px ${soft}px ${soft ? 'rgb(0 0 0 / 0.4)' : base[tone]}`;
  };
  return {
    card: shadow('--ns-shadow-offset-y', '--ns-shadow-blur', '--ns-shadow-color'),
    menu: shadow('--ns-shadow-overlay-y', '--ns-shadow-overlay-blur', '--ns-shadow-overlay-color'),
  };
}

/** The pictures of every choice, for the catalog. */
export const shapeSamples = (): ShapeSamples => ({
  surface: { bg: PLAIN.bg, card: PLAIN.card, border: PLAIN.border },
  corners: CORNERS,
  density: each(THEME_DENSITY_PRESETS, (density) => ({
    height: HEIGHTS[density],
    gap: pixels(DENSITY_ROLE_TABLES[density]['--ns-stack-gap']),
  })),
  shadows: each(THEME_SHADOW_PRESETS, shadowSample),
  borders: each(THEME_BORDER_PRESETS, (borders) => pixels(BORDER_WIDTH_VALUES[borders])),
  lines: LINES,
});

/** The name whose number is closest. Between two equal ones, the later name counts. */
const closest = <Name extends string>(
  entries: Readonly<Record<Name, number>>,
  value: number,
): Name =>
  (Object.entries(entries) as [Name, number][])
    .reduce((best, entry) =>
      Math.abs(entry[1] - value) <= Math.abs(best[1] - value) ? entry : best
    )[0];

function closestCorners(part: keyof ShapeSamples['corners'][string], size: string) {
  return closest(
    each(THEME_CORNER_PRESETS, (name): number => Math.min(32, CORNERS[name][part])),
    Math.min(32, pixels(size)),
  );
}

function closestShadows(role: RoleReader): ThemeShadowPreset {
  const blur = pixels(role('shadow-blur'));
  if (blur === 0) {
    const offset = pixels(role('shadow-x'));
    if (offset > 0) return offset < 5 ? 'offset' : 'block';
    return pixels(role('shadow-overlay-blur')) > 0 ? 'menus' : 'none';
  }
  return blur < 20 ? 'soft' : blur < 40 ? 'float' : 'deep';
}

function closestLines(role: RoleReader): ThemeLinePreset {
  const card = sourceOver(color(role('card')), color(role('bg')));
  const contrast = (line: string, ground: typeof card): number =>
    leastContrast(sourceOver(color(line), ground), [ground]);
  const strength = contrast(role('border'), card);
  // Between a line that shows clearly and one in the color of the text lies a wide gap.
  if (strength > 3) return 'ink';
  const white = color(PLAIN.card);
  return closest({
    quiet: contrast(LINES.quiet.border, white),
    clear: contrast(LINES.clear.border, white),
  }, strength);
}

/** The settings that come closest to a theme. `role` reads its light mode. */
export function closestShape(role: RoleReader): ShapeSettings {
  const parts: ThemeCornerPreset[] = [
    closestCorners('card', role('radius-card')),
    closestCorners('button', role('radius-control')),
    closestCorners('field', role('radius-input')),
  ];
  const [card, button, field] = parts;
  const steps = parts.map((name) => THEME_CORNER_PRESETS.indexOf(name)).sort((a, b) => a - b);
  const borders: ThemeBorderPreset = closest(
    each(THEME_BORDER_PRESETS, (name): number => pixels(BORDER_WIDTH_VALUES[name])),
    pixels(role('border-width')),
  );
  const density: ThemeDensityPreset = closest(HEIGHTS, pixels(role('control-height')));
  return {
    corners: THEME_CORNER_PRESETS[steps[1]],
    'card-corners': card,
    'button-corners': button,
    'field-corners': field,
    density,
    shadows: closestShadows(role),
    borders,
    lines: closestLines(role),
  };
}
