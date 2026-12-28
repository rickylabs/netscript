/**
 * What the theme builder knows about the themes before a visitor touches it.
 *
 * The page carries {@linkcode PageFacts} in its HTML, so the first choices need no request. The list
 * of settings and the editor in the app load {@linkcode SettingFacts} when somebody opens them.
 *
 * @module
 */
import type { PresetGroup, ShapeSamples, SurfaceSamples } from '../catalog.ts';
import { FONT_PAIRS, type FontSettings } from '../font-choices.ts';
import type { ShapeSettings } from '../shape-choices.ts';
import type { ThemeSettings } from '../../../../packages/fresh-ui/src/tokens/theme/theme-code.ts';

/** The two looks of every theme. */
export type Scheme = 'light' | 'dark';

/** A main color in hex, and its name in words. */
export type NamedColor = readonly [hex: string, name: string];

export interface ThemeFacts {
  readonly id: string;
  /** The full name, for example `Studio Utility`. */
  readonly label: string;
  /** The name without the group, unless another theme has the same one. */
  readonly name: string;
  readonly group: PresetGroup;
  readonly code: string;
  /** The component style that the CLI installs with it. */
  readonly style?: string;
  readonly color: Readonly<Record<Scheme, NamedColor>>;
  readonly fonts: Required<FontSettings>;
  readonly shape: Required<ShapeSettings>;
  readonly surfaces: Required<Pick<ThemeSettings, 'gray' | 'tint' | 'ground'>>;
  /** How many pairs of colors the site build has checked. */
  readonly pairs: number;
}

export interface PageFacts {
  readonly themes: readonly ThemeFacts[];
  /** The family of each font that a setting can name. */
  readonly fonts: Readonly<Record<string, string>>;
  /** How a terminal starts the CLI. */
  readonly cli: string;
}

/** Colors of a theme that the pictures in the list are drawn with. */
export interface ThemeColors {
  readonly bg: string;
  readonly muted: string;
  readonly error: string;
  /** Orange, crimson and magenta, as this theme shows them. */
  readonly errors: readonly string[];
  readonly brand: string;
}

export interface SettingFacts {
  readonly surfaces: SurfaceSamples;
  readonly shapes: ShapeSamples;
  readonly colors: Readonly<Record<string, Readonly<Record<Scheme, ThemeColors>>>>;
}

/** The front has room for these pairs of fonts. Each number is a place in the list of pairs. */
export const FRONT_PAIRS: readonly number[] = [2, 0, 8, 10];
/** The names of these fonts are in one file, because the first screen shows them. */
export const FRONT_FONTS: readonly string[] = [
  'host-grotesk',
  ...FRONT_PAIRS.map((index) => FONT_PAIRS[index].heading!),
];

/** Deno waits a day before it takes a new version, unless this option says otherwise. */
export const NO_WAIT = '--minimum-dependency-age=0';
/** A terminal starts the CLI with this. It takes a preview release only by its version. */
export const CLI: Readonly<Record<'stable' | 'preview', string>> = {
  stable: 'deno run -A jsr:@netscript/cli',
  preview: `deno run -A ${NO_WAIT} jsr:@netscript/cli@VERSION`,
};
/** The page as the generator has drawn it, for each of the two commands. */
export const pageFile = (kind: keyof typeof CLI): string => `page-${kind}.html`;

/** The parts of the page that both sides know by name: the site build writes them, the script reads them. */
export const PAGE = {
  app: 'theme-builder',
  facts: 'theme-builder-facts',
  /** Beside the scripts and styles of the preview. */
  settings: 'create/settings.json',
  /** The tokens that move to their next value. */
  morph: 'create/morph.json',
  pictures: '/assets/theme-builder/',
  /** The names of the fonts in the front, drawn in these fonts. */
  frontNames: 'create/names/front.css',
} as const;
