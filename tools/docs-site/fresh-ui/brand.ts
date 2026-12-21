/**
 * A reader's own settings in the theme builder, from the function behind `netscript ui:theme`.
 *
 * The builder and the preview import this module with the first setting that changes the stylesheet, or
 * with the list of color pairs. It carries Color.js and the contrast checker, so it must stay out of the initial requests.
 *
 * @module
 */
import {
  catalogFontImportUrl,
  FONT_CATALOG,
  loadedFontWeights,
} from '../../../packages/fresh-ui/src/tokens/theme/font-catalog.ts';
import {
  COMPONENT_FORMS,
  componentForms,
} from '../../../packages/fresh-ui/src/tokens/theme/component-forms.ts';
import { parseBrandColor } from '../../../packages/fresh-ui/src/tokens/theme/brand-inputs.ts';
import { hexOf } from '../../../packages/fresh-ui/src/tokens/theme/color-math.ts';
import { generateBrandTheme } from '../../../packages/fresh-ui/src/tokens/theme/brand-theme.ts';
import { leastContrast } from '../../../packages/fresh-ui/src/tokens/theme/contrast-shades.ts';
import { checkTokensCssContrast } from '../../../packages/fresh-ui/src/tokens/theme/css-contrast.ts';
import type { ThemeSettings } from '../../../packages/fresh-ui/src/tokens/theme/theme-code.ts';
import {
  BRAND_THEME_START_MARKER,
  type BrandThemeResult,
  type CssContrastMeasurement,
  type CssTokenScheme,
} from '../../../packages/fresh-ui/src/tokens/theme/theme-contract.ts';

// Match the compiler's import list without sending a request to the font provider.
const localFonts = new Map(
  FONT_CATALOG.map((font) => [catalogFontImportUrl(font, loadedFontWeights(font)), font.id]),
);

/** One part of the interface in the reader's color. */
export interface BrandPart {
  readonly label: string;
  /** The color that the part uses, in hex. */
  readonly color: string;
  /** The lowest contrast of the part with a background that it stands on. */
  readonly ratio?: number;
  /** The reader's color has too little contrast here, so the part uses the closest shade. */
  readonly adjusted: boolean;
}

/** The outcome of the settings on one theme. Colors that cannot be used leave the theme unchanged. */
export interface BrandOutcome {
  /** The override block that `ui:theme` appends to `assets/tokens.css`, or an empty string. */
  readonly css: string;
  /** Local equivalents of all app font imports, including inherited families. */
  readonly fontIds?: readonly string[];
  /** Why the colors cannot be used, or an empty string. */
  readonly message: string;
  /** The parts with the reader's color. A mode that keeps the colors of the theme has none. */
  readonly parts: Readonly<Record<CssTokenScheme, readonly BrandPart[]>>;
  /** Every pair of colors that was checked, in light and dark. */
  readonly pairs: readonly CssContrastMeasurement[];
  /** The settings as the theme code holds them. */
  readonly settings: ThemeSettings;
  /** The colors that buttons use in each mode, in hex. */
  readonly light?: string;
  readonly dark?: string;
  /** The color of errors in each mode, in hex. */
  readonly lightError?: string;
  readonly darkError?: string;
  /** Another error color, when the brand color is close to the present one. */
  readonly suggestedErrors?: string;
  /** A warning remains when no other palette would improve the colors. */
  readonly errorWarning?: string;
  readonly similarErrors?: readonly CssTokenScheme[];
}

/** A color in hex, in whatever way it was written. Text that is not an opaque color throws. */
export function readColor(text: string): string {
  try {
    return hexOf(parseBrandColor(text));
  } catch (error) {
    throw new Error((error as Error).message.replace('--primary ', ''));
  }
}

/** Names of the remaining roles that can get another shade. */
const ROLE_LABELS: Readonly<Record<string, string>> = {
  'terminal-key-border': 'Key borders',
};

function brandParts(
  scheme: CssTokenScheme,
  primary: string | undefined,
  { adjustments, contrast }: BrandThemeResult,
): BrandPart[] {
  if (!primary) return [];
  const shades = new Map(
    adjustments.filter((row) => row.scheme === scheme && !row.area).map((
      { role, applied },
    ) => [role, applied]),
  );
  const results = contrast.results.filter((row) => row.scheme === scheme && !row.area);
  const measured = (pair: string): CssContrastMeasurement =>
    results.find((row) => row.pair === pair)!;
  const label = measured('primary-fg/primary');
  const ring = measured('ring/bg');
  const link = shades.get('primary-text') ?? primary;
  const page = measured('fg/bg').background;
  const linkRatios = results
    .filter((row) => row.foreground === link && row.minimum > 3)
    .map((row) => row.ratio);
  const adjusted = (role: string): boolean => shades.has(role);
  const known = ['primary', 'primary-fg', 'primary-text', 'ring'];
  return [
    { label: 'Buttons', color: primary, adjusted: adjusted('primary') },
    {
      label: 'Text on buttons',
      color: label.foreground,
      ratio: label.ratio,
      adjusted: adjusted('primary-fg'),
    },
    {
      label: 'Links',
      color: link,
      ratio: Math.min(
        leastContrast(parseBrandColor(link), [parseBrandColor(page)]),
        ...linkRatios,
      ),
      adjusted: adjusted('primary-text'),
    },
    { label: 'Focus ring', color: ring.foreground, ratio: ring.ratio, adjusted: adjusted('ring') },
    ...[...shades].filter(([role]) => !known.includes(role))
      .map(([role, color]) => ({ label: ROLE_LABELS[role] ?? role, color, adjusted: true })),
  ];
}

/**
 * Apply the settings to a theme stylesheet exactly as `netscript ui:theme` does. Without a setting,
 * the outcome has only the pairs of the theme.
 */
export function applyBrand(
  existingCss: string,
  preset: string,
  { icons: _icons, scheme: _scheme, primary, 'primary-dark': primaryDark, ...rest }: ThemeSettings,
): BrandOutcome {
  const unchanged = (): BrandOutcome => ({
    css: '',
    message: '',
    parts: { light: [], dark: [] },
    pairs: checkTokensCssContrast(existingCss, { preset }).results,
    settings: componentForms(others),
  });
  const others = Object.fromEntries(
    Object.entries(rest).filter(([name, value]) => !name.startsWith('chart-') && value),
  );
  const given = Object.entries({ primary, 'primary-dark': primaryDark, ...others })
    .filter(([name, value]) => value && !Object.hasOwn(COMPONENT_FORMS, name))
    // The function has other names for settings of two words: "label-font" is "labelFont" there.
    .map(([name, value]) => [name.replace(/-./g, (end) => end[1].toUpperCase()), value]);
  if (!given.length) return unchanged();
  try {
    const result = generateBrandTheme({ existingCss, preset, ...Object.fromEntries(given) });
    const { css, contrast, lightPrimary, darkPrimary } = result;
    const start = css.indexOf(BRAND_THEME_START_MARKER);
    return {
      css: start < 0 ? '' : css.slice(start),
      fontIds: result.fontImports?.map((address) => localFonts.get(address)!),
      message: '',
      parts: {
        light: brandParts('light', lightPrimary, result),
        dark: brandParts('dark', darkPrimary, result),
      },
      pairs: contrast.results,
      light: lightPrimary,
      dark: darkPrimary,
      lightError: result.lightError,
      darkError: result.darkError,
      suggestedErrors: result.suggestedErrors,
      similarErrors: result.similarErrors,
      errorWarning: result.similarErrors &&
        `The brand and error colors may look alike in ${result.similarErrors.join(' and ')} mode.` +
          (result.suggestedErrors
            ? ''
            : ' None of the other error colors improves the result across both modes.'),
      settings: {
        ...(primary && { primary: lightPrimary }),
        ...(primaryDark && { 'primary-dark': darkPrimary }),
        ...others,
      },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ...unchanged(), message };
  }
}

/** A role of the theme in words: `badge-solid-info-fg` is "badge solid info text". */
const roleName = (role: string): string => {
  if (role === 'bg') return 'page';
  if (role === 'fg') return 'text';
  if (role === 'ring') return 'focus ring';
  return role.replace(/^(studio|component|fluent|cupertino|liquid)-/, '')
    .replace(/-[ld](?=-)/, '').replace(/-bg$/, '').replace(/-fg$/, '-text').replaceAll('-', ' ');
};
/** The two areas that can have colors of their own. */
const AREA_NAMES = { sidebar: 'sidebar', topbar: 'top bar' } as const;

/** One pair of roles, on the page or in an area with its own colors. */
type NamedPair = Pick<CssContrastMeasurement, 'pair' | 'area'>;

/** A pair in words, for example "muted text on card" or "text on card in the sidebar". */
export const pairName = ({ pair, area }: NamedPair): string => {
  const [foreground, background] = pair.split('/').map(roleName);
  // The background of an area has the name of the area.
  if (area && /\/(topbar-)?bg$/.test(pair)) return `${foreground} on ${AREA_NAMES[area]}`;
  // The text of a part on the same part needs no second name.
  const name = foreground === `${background} text`
    ? `text on ${background}`
    : `${foreground} on ${background}`;
  return area ? `${name} in the ${AREA_NAMES[area]}` : name;
};

/** The names of the tokens, for a reader who looks one up in the stylesheet. */
export const pairTokens = ({ pair, area }: NamedPair): string =>
  pair.replace('/', ' on ') + (area ? ` in the ${AREA_NAMES[area]}` : '');

/** Rounded down, so a contrast below the minimum never reads as the minimum. */
export const ratioText = (ratio: number): string => `${(Math.floor(ratio * 10) / 10).toFixed(1)}:1`;

/** Pairs of one mode with the same two colors and the same minimum. */
export interface ColorPair extends CssContrastMeasurement {
  /** The other pairs that look the same. */
  readonly others: readonly CssContrastMeasurement[];
}

/** The pairs of one mode, each combination of colors once, the one closest to its minimum first. */
export function colorPairs(
  pairs: readonly CssContrastMeasurement[],
  scheme: CssTokenScheme,
): ColorPair[] {
  const groups = Map.groupBy(
    pairs.filter((pair) => pair.scheme === scheme),
    (pair) => [pair.foreground, pair.background, pair.minimum].join(),
  );
  return [...groups.values()]
    .map(([first, ...others]) => ({ ...first, others }))
    .sort((a, b) => a.ratio / a.minimum - b.ratio / b.minimum);
}

const sources = new Map<string, Promise<string>>();

/** Load the stylesheet that an app of this theme starts with, then apply the settings. */
export async function brandTheme(preset: string, settings: ThemeSettings): Promise<BrandOutcome> {
  let source = sources.get(preset);
  if (!source) {
    source = fetch(new URL(`../presets/${preset}.source.txt`, import.meta.url)).then((response) => {
      if (!response.ok) throw new Error(`No stylesheet for ${preset}`);
      return response.text();
    });
    sources.set(preset, source);
    source.catch(() => sources.delete(preset));
  }
  return applyBrand(await source, preset, settings);
}
