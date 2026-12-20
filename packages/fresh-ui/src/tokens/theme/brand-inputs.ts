import Color from 'npm:colorjs.io@0.5.2';
import { hexOf, toSrgb } from './color-math.ts';
import {
  type CatalogFont,
  findCatalogFont,
  TEXT_FONT_IDS,
  THEME_FONT_IDS,
} from './font-catalog.ts';
import {
  type BrandRadiusPreset,
  isThemeGray,
  THEME_AREA_SURFACES,
  THEME_BORDER_PRESETS,
  THEME_CORNER_PRESETS,
  THEME_DENSITY_PRESETS,
  THEME_ERROR_PALETTES,
  THEME_GRAY_NAMES,
  THEME_GROUND_PRESETS,
  THEME_INITIAL_SCHEMES,
  THEME_LINE_PRESETS,
  THEME_SHADOW_PRESETS,
  THEME_TINT_LEVELS,
  type ThemeAreaSurface,
  type ThemeBorderPreset,
  type ThemeCornerPreset,
  type ThemeDensityPreset,
  type ThemeErrorPalette,
  type ThemeGroundPreset,
  type ThemeInitialScheme,
  type ThemeLinePreset,
  type ThemeShadowPreset,
  type ThemeTintLevel,
} from './theme-contract.ts';

/** Corner-radius token presets for `netscript ui:theme --radius`. */
export const BRAND_RADIUS_KNOBS: Readonly<
  Record<BrandRadiusPreset, Readonly<Record<string, string>>>
> = {
  sharp: {
    '--ns-radius-sm': '0px',
    '--ns-radius-md': '0px',
    '--ns-radius-lg': '0px',
    '--ns-radius-xl': '2px',
    '--ns-radius-2xl': '2px',
    '--ns-radius-control': '0px',
    '--ns-radius-input': '0px',
    '--ns-radius-card': '0px',
    '--ns-radius-badge': '2px',
    '--ns-radius-checkbox': '2px',
    '--ns-radius-avatar': '0px',
  },
  default: {
    '--ns-radius-sm': '4px',
    '--ns-radius-md': '6px',
    '--ns-radius-lg': '8px',
    '--ns-radius-xl': '12px',
    '--ns-radius-2xl': '16px',
    '--ns-radius-control': '6px',
    '--ns-radius-input': '6px',
    '--ns-radius-card': '8px',
    '--ns-radius-badge': '4px',
    '--ns-radius-checkbox': '4px',
    '--ns-radius-avatar': '6px',
  },
  soft: {
    '--ns-radius-sm': '8px',
    '--ns-radius-md': '10px',
    '--ns-radius-lg': '16px',
    '--ns-radius-xl': '20px',
    '--ns-radius-2xl': '24px',
    '--ns-radius-control': '10px',
    '--ns-radius-input': '10px',
    '--ns-radius-card': '20px',
    '--ns-radius-badge': '9999px',
    '--ns-radius-checkbox': '6px',
    '--ns-radius-avatar': '9999px',
  },
};

const GENERIC_FONT_KEYWORDS = new Set([
  'serif',
  'sans-serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  'ui-sans-serif',
  'ui-serif',
  'ui-monospace',
  'ui-rounded',
  '-apple-system',
  'blinkmacsystemfont',
]);

// deno-lint-ignore no-control-regex
const CONTROL_CHAR_PATTERN = /[\x00-\x1f\x7f]/;

/**
 * Rewrite a color function in its modern form, `name(a b c / alpha)`. Color.js ignores arguments
 * it does not expect, so a translucent `hsl(h, s, l, a)` would otherwise count as opaque.
 */
function modernColorFunction(color: string): string {
  const [, name, args] = /^([a-z]+)\((.*)\)$/i.exec(color) ?? [];
  if (!name) return color;
  const space = name.toLowerCase().replace(/^(rgb|hsl)a$/, '$1');
  const commas = args.includes(',');
  const values = args.split(commas ? ',' : '/').map((value) => value.trim());
  const channels = commas ? values.slice(0, 3) : values[0].split(/\s+/);
  const alpha = values.slice(commas ? 3 : 1);
  if (
    /[()]/.test(args) || (commas && !/^(?:rgb|hsl)$/.test(space)) ||
    channels.length !== (space === 'color' ? 4 : 3) || alpha.length > 1 ||
    channels.some((part) => !/^[^\s/]+$/.test(part)) ||
    alpha.some((part) => !/^\+?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?%?$/i.test(part))
  ) throw new TypeError(`Unexpected arguments in ${color}`);
  return `${space}(${[...channels, ...alpha.map((value) => `/ ${value}`)].join(' ')})`;
}

/**
 * Parse and validate an opaque concrete `--primary` or `--primary-dark` CSS color into sRGB. The
 * result has the precision of a hex code, so a theme code gives the same stylesheet.
 */
export function parseBrandColor(
  raw: string,
  option: '--primary' | '--primary-dark' = '--primary',
): Color {
  const trimmed = raw.trim();
  if (
    !trimmed ||
    /^(?:var\(|inherit|initial|unset|revert|currentcolor|transparent)/i.test(trimmed)
  ) {
    throw new Error(
      `Invalid ${option} color "${raw}": supply a concrete opaque CSS color (for example #2563eb or oklch(55% 0.19 260)).`,
    );
  }
  let parsed: Color;
  let srgb: Color;
  try {
    parsed = new Color(modernColorFunction(trimmed));
    srgb = new Color(hexOf(toSrgb(parsed)));
  } catch {
    throw new Error(
      `Invalid ${option} color "${raw}": could not parse as a CSS color (for example #2563eb or oklch(55% 0.19 260)).`,
    );
  }
  if (!Number.isFinite(Number(parsed.alpha)) || Number(parsed.alpha) < 1) {
    throw new Error(
      `Invalid ${option} color "${raw}": the color must be opaque (alpha = 1) so button labels and focus rings remain legible.`,
    );
  }
  return srgb;
}

/** Validate and normalize a `--gray` family name or `hue-0`..`hue-359` value. */
export function parseSurfaceGray(raw: string): string {
  const normalized = raw.trim().toLowerCase();
  if (isThemeGray(normalized)) return normalized;
  throw new Error(
    `Invalid --gray "${raw}": expected one of ${THEME_GRAY_NAMES.join(', ')}, or hue-0 to hue-359.`,
  );
}

/** Validate and normalize a `--tint` strength (`low`, `medium`, or `high`). */
export function parseSurfaceTint(raw: string): ThemeTintLevel {
  const normalized = raw.trim().toLowerCase();
  if ((THEME_TINT_LEVELS as readonly string[]).includes(normalized)) {
    return normalized as ThemeTintLevel;
  }
  throw new Error(
    `Invalid --tint "${raw}": expected one of ${THEME_TINT_LEVELS.join(', ')}.`,
  );
}

/** Validate and normalize a `--ground` preset (`white`, `soft`, `tinted`, `paper`, or `deep`). */
export function parseSurfaceGround(raw: string): ThemeGroundPreset {
  const normalized = raw.trim().toLowerCase();
  if ((THEME_GROUND_PRESETS as readonly string[]).includes(normalized)) {
    return normalized as ThemeGroundPreset;
  }
  throw new Error(
    `Invalid --ground "${raw}": expected one of ${THEME_GROUND_PRESETS.join(', ')}.`,
  );
}

/** Validate and resolve a catalog font id (`--body`, `--heading`, `--label-font`, `--number-font`). */
export function parseCatalogFontOption(
  raw: string,
  option: '--body' | '--heading' | '--label-font' | '--number-font',
): CatalogFont {
  const found = findCatalogFont(raw);
  const ids = option === '--body' ? TEXT_FONT_IDS : THEME_FONT_IDS;
  if (found && ids.includes(found.id)) return found;
  throw new Error(`Invalid ${option} "${raw}": expected one of ${ids.join(', ')}.`);
}

/** Validate and normalize a `--sidebar` or `--topbar` surface (`page`, `light`, `dark`, or `brand`). */
export function parseAreaSurface(
  raw: string,
  option: '--sidebar' | '--topbar',
): ThemeAreaSurface {
  const normalized = raw.trim().toLowerCase();
  if ((THEME_AREA_SURFACES as readonly string[]).includes(normalized)) {
    return normalized as ThemeAreaSurface;
  }
  throw new Error(
    `Invalid ${option} "${raw}": expected one of ${THEME_AREA_SURFACES.join(', ')}.`,
  );
}

/** Validate and normalize a `--scheme` value (`device`, `light`, or `dark`). */
export function parseInitialScheme(raw: string): ThemeInitialScheme {
  const normalized = raw.trim().toLowerCase();
  if ((THEME_INITIAL_SCHEMES as readonly string[]).includes(normalized)) {
    return normalized as ThemeInitialScheme;
  }
  throw new Error(
    `Invalid --scheme "${raw}": expected one of ${THEME_INITIAL_SCHEMES.join(', ')}.`,
  );
}

/** Validate and normalize an `--errors` hue (`orange`, `crimson`, or `magenta`). */
export function parseErrorPalette(raw: string): ThemeErrorPalette {
  const normalized = raw.trim().toLowerCase();
  if ((THEME_ERROR_PALETTES as readonly string[]).includes(normalized)) {
    return normalized as ThemeErrorPalette;
  }
  throw new Error(
    `Invalid --errors "${raw}": expected one of ${THEME_ERROR_PALETTES.join(', ')}.`,
  );
}

/** Validate and normalize a corner-radius option (`--corners`, `--card-corners`, `--button-corners`, `--field-corners`). */
export function parseCornerOption(
  raw: string,
  option: '--corners' | '--card-corners' | '--button-corners' | '--field-corners' = '--corners',
): ThemeCornerPreset {
  const normalized = raw.trim().toLowerCase();
  if ((THEME_CORNER_PRESETS as readonly string[]).includes(normalized)) {
    return normalized as ThemeCornerPreset;
  }
  throw new Error(
    `Invalid ${option} "${raw}": expected one of ${THEME_CORNER_PRESETS.join(', ')}.`,
  );
}

/** Validate and normalize a `--density` preset. */
export function parseDensityOption(raw: string): ThemeDensityPreset {
  const normalized = raw.trim().toLowerCase();
  if ((THEME_DENSITY_PRESETS as readonly string[]).includes(normalized)) {
    return normalized as ThemeDensityPreset;
  }
  throw new Error(
    `Invalid --density "${raw}": expected one of ${THEME_DENSITY_PRESETS.join(', ')}.`,
  );
}

/** Validate and normalize a `--shadows` preset. */
export function parseShadowOption(raw: string): ThemeShadowPreset {
  const normalized = raw.trim().toLowerCase();
  if ((THEME_SHADOW_PRESETS as readonly string[]).includes(normalized)) {
    return normalized as ThemeShadowPreset;
  }
  throw new Error(
    `Invalid --shadows "${raw}": expected one of ${THEME_SHADOW_PRESETS.join(', ')}.`,
  );
}

/** Validate and normalize a `--borders` preset. */
export function parseBorderOption(raw: string): ThemeBorderPreset {
  const normalized = raw.trim().toLowerCase();
  if ((THEME_BORDER_PRESETS as readonly string[]).includes(normalized)) {
    return normalized as ThemeBorderPreset;
  }
  throw new Error(
    `Invalid --borders "${raw}": expected one of ${THEME_BORDER_PRESETS.join(', ')}.`,
  );
}

/** Validate and normalize a `--lines` preset. */
export function parseLineOption(raw: string): ThemeLinePreset {
  const normalized = raw.trim().toLowerCase();
  if ((THEME_LINE_PRESETS as readonly string[]).includes(normalized)) {
    return normalized as ThemeLinePreset;
  }
  throw new Error(
    `Invalid --lines "${raw}": expected one of ${THEME_LINE_PRESETS.join(', ')}.`,
  );
}

/**
 * Validate and format a `--font` family or comma-separated font stack.
 * Strips matching outer single or double quotes per family entry before validating.
 * Rejects backslashes, unmatched or interior quotes, control characters, and CSS syntax tokens.
 */
export function normalizeBrandFontStack(raw: string): string {
  const trimmed = raw.trim();
  if (
    !trimmed ||
    CONTROL_CHAR_PATTERN.test(raw) ||
    /[\\;{}]|\/\*|\*\/|url\s*\(/i.test(trimmed)
  ) {
    throw new Error(
      `Invalid --font value "${raw}": font family names must not contain backslashes, control characters, or CSS syntax characters.`,
    );
  }
  const parts: string[] = [];
  for (const segment of trimmed.split(',')) {
    let family = segment.trim();
    if (!family) {
      throw new Error(`Invalid --font value "${raw}": font family entry cannot be empty.`);
    }
    if (
      (family.startsWith('"') && family.endsWith('"') && family.length >= 2) ||
      (family.startsWith("'") && family.endsWith("'") && family.length >= 2)
    ) {
      family = family.slice(1, -1).trim();
    }
    if (!family) {
      throw new Error(`Invalid --font value "${raw}": font family entry cannot be empty.`);
    }
    if (/['"]/.test(family)) {
      throw new Error(
        `Invalid --font value "${raw}": font family names must not contain unmatched or interior quotes.`,
      );
    }
    parts.push(family);
  }
  const formatted = parts.map((family) =>
    GENERIC_FONT_KEYWORDS.has(family.toLowerCase()) ? family : `'${family}'`
  );
  if (!parts.some((family) => GENERIC_FONT_KEYWORDS.has(family.toLowerCase()))) {
    formatted.push('system-ui', '-apple-system', 'sans-serif');
  }
  return formatted.join(', ');
}
