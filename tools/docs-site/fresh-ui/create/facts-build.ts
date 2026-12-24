/** The site build reads the facts of the page from the catalog. It needs Color.js, so no browser file imports it. */
import {
  FONT_CATALOG,
} from '../../../../packages/fresh-ui/src/tokens/theme/font-catalog.ts';
import { hexOf } from '../../../../packages/fresh-ui/src/tokens/theme/color-math.ts';
import { parseBrandColor } from '../../../../packages/fresh-ui/src/tokens/theme/brand-inputs.ts';
import { type ComponentCatalog, PRESET_GROUPS } from '../catalog.ts';
import type { NamedColor, PageFacts, Scheme, SettingFacts, ThemeColors } from './facts.ts';

/** Up to this hue a color has this name. The hues are the ones of OKLCH. */
const HUES: readonly (readonly [end: number, name: string])[] = [
  [18, 'Rose'],
  [38, 'Tomato'],
  [62, 'Orange'],
  [80, 'Amber'],
  [106, 'Yellow'],
  [136, 'Lime'],
  [160, 'Green'],
  [190, 'Teal'],
  [216, 'Cyan'],
  [238, 'Sky'],
  [263, 'Blue'],
  [282, 'Indigo'],
  [306, 'Violet'],
  [334, 'Purple'],
  [352, 'Pink'],
  [361, 'Rose'],
];

/** The name of a color, from the color itself, so it can never name another one. */
export function colorName(css: string): string {
  const [l, c, h] = parseBrandColor(css).to('oklch').coords.map((value) => value || 0);
  if (c < .035) return l < .45 ? 'Ink' : l < .9 ? 'Gray' : 'White';
  if (c < .13 && h > 38 && h < 75) return 'Copper';
  return HUES.find(([end]) => h < end)![1];
}

const named = (css: string): NamedColor => [hexOf(parseBrandColor(css)), colorName(css)];

/** `cli` starts the commands on the page. */
export function pageFacts(catalog: ComponentCatalog, cli: string): PageFacts {
  const label = (index: number): string => catalog.presets[index].label!;
  const themes = catalog.presets.map((preset, index) => {
    const short = label(index).replace('Studio ', '');
    const twin = catalog.presets.some((other) => other !== preset && other.label === short);
    return {
      id: preset.id,
      label: label(index),
      name: twin ? label(index) : short,
      group: preset.group!,
      code: preset.code,
      ...(preset.style && { style: preset.style }),
      color: {
        light: named(preset.swatch!.light.primary),
        dark: named(preset.swatch!.dark.primary),
      },
      fonts: preset.fonts!,
      shape: preset.shapeSettings!,
      surfaces: preset.surfaces!,
      pairs: preset.checkedPairs!,
    };
  });
  return {
    cli,
    // The arrows walk through the themes in the order of the wall.
    themes: PRESET_GROUPS.flatMap(({ id }) => themes.filter(({ group }) => group === id)),
    fonts: Object.fromEntries(FONT_CATALOG.map(({ id, family }) => [id, family])),
  };
}

export function settingFacts(catalog: ComponentCatalog): SettingFacts {
  const colors = (preset: ComponentCatalog['presets'][number], scheme: Scheme): ThemeColors => {
    const { bg, muted, error, errors, areaBrand, primary } = preset.swatch![scheme];
    return { bg, muted, error, errors: errors ?? [], brand: areaBrand ?? primary };
  };
  return {
    surfaces: catalog.surfaces!,
    shapes: catalog.shapes!,
    colors: Object.fromEntries(
      catalog.presets.map((preset) => [
        preset.id,
        { light: colors(preset, 'light'), dark: colors(preset, 'dark') },
      ]),
    ),
  };
}
