/**
 * The fonts that a theme code, `ui:theme` and the theme builder can choose by id.
 *
 * Every font of a shipped theme is in the list. All of them come from Google Fonts, and the weights
 * are the ones that its `css2` address answers with.
 *
 * @module
 */

/** Typographic categories in the font catalog. */
export const FONT_KINDS = ['sans', 'mono', 'serif', 'display'] as const;

/** Typographic category of a catalog font. */
export type FontKind = typeof FONT_KINDS[number];

/** One Google Fonts family in the theme font catalog. */
export interface CatalogFont {
  /** Identifier in CLI flags and theme codes (small letters, digits, and hyphens). */
  readonly id: string;
  /** Exact Google Fonts family name. */
  readonly family: string;
  /** Typographic category (`sans`, `mono`, `serif`, or `display`). */
  readonly kind: FontKind;
  /** Sorted weights supported by Google Fonts `css2` for this family. */
  readonly weights: readonly number[];
  /** Optional Google Fonts `opsz` axis range, for example `9..40` for DM Sans. */
  readonly opticalSize?: string;
  /** Generic CSS fallback stack appended after the quoted family name. */
  readonly fallback: readonly string[];
}

const SANS_FALLBACK: readonly string[] = ['system-ui', 'sans-serif'];
const MONO_FALLBACK: readonly string[] = ['ui-monospace', 'monospace'];
const SERIF_FALLBACK: readonly string[] = ['ui-serif', 'Georgia', 'serif'];
const DISPLAY_FALLBACK: readonly string[] = ['system-ui', 'sans-serif'];

const FALLBACK_BY_KIND: Readonly<Record<FontKind, readonly string[]>> = {
  sans: SANS_FALLBACK,
  mono: MONO_FALLBACK,
  serif: SERIF_FALLBACK,
  display: DISPLAY_FALLBACK,
};

function font(
  id: string,
  family: string,
  kind: FontKind,
  weights: readonly number[],
  opticalSize?: string,
): CatalogFont {
  return {
    id,
    family,
    kind,
    weights,
    ...(opticalSize ? { opticalSize } : {}),
    fallback: FALLBACK_BY_KIND[kind],
  };
}

/** Curated Google Fonts catalog, sorted by identifier. */
export const FONT_CATALOG: readonly CatalogFont[] = [
  font('bricolage-grotesque', 'Bricolage Grotesque', 'sans', [200, 300, 400, 500, 600, 700, 800]),
  font('dm-mono', 'DM Mono', 'mono', [300, 400, 500]),
  font('dm-sans', 'DM Sans', 'sans', [100, 200, 300, 400, 500, 600, 700, 800, 900, 1000], '9..40'),
  font('eb-garamond', 'EB Garamond', 'serif', [400, 500, 600, 700, 800]),
  font('figtree', 'Figtree', 'sans', [300, 400, 500, 600, 700, 800, 900]),
  font('fragment-mono', 'Fragment Mono', 'mono', [400]),
  font('fredoka', 'Fredoka', 'sans', [300, 400, 500, 600, 700]),
  font('funnel-display', 'Funnel Display', 'display', [300, 400, 500, 600, 700, 800]),
  font('funnel-sans', 'Funnel Sans', 'sans', [300, 400, 500, 600, 700, 800]),
  font('geist', 'Geist', 'sans', [100, 200, 300, 400, 500, 600, 700, 800, 900]),
  font('geist-mono', 'Geist Mono', 'mono', [100, 200, 300, 400, 500, 600, 700, 800, 900]),
  font('hanken-grotesk', 'Hanken Grotesk', 'sans', [100, 200, 300, 400, 500, 600, 700, 800, 900]),
  font('host-grotesk', 'Host Grotesk', 'sans', [300, 400, 500, 600, 700, 800]),
  font('ibm-plex-mono', 'IBM Plex Mono', 'mono', [100, 200, 300, 400, 500, 600, 700]),
  font('ibm-plex-sans', 'IBM Plex Sans', 'sans', [100, 200, 300, 400, 500, 600, 700]),
  font(
    'ibm-plex-sans-condensed',
    'IBM Plex Sans Condensed',
    'sans',
    [100, 200, 300, 400, 500, 600, 700],
  ),
  font('instrument-sans', 'Instrument Sans', 'sans', [400, 500, 600, 700]),
  font('instrument-serif', 'Instrument Serif', 'serif', [400]),
  font('inter', 'Inter', 'sans', [100, 200, 300, 400, 500, 600, 700, 800, 900]),
  font('jetbrains-mono', 'JetBrains Mono', 'mono', [100, 200, 300, 400, 500, 600, 700, 800]),
  font('lora', 'Lora', 'serif', [400, 500, 600, 700]),
  font('manrope', 'Manrope', 'sans', [200, 300, 400, 500, 600, 700, 800]),
  font('merriweather', 'Merriweather', 'serif', [300, 400, 500, 600, 700, 800, 900]),
  font('montserrat', 'Montserrat', 'sans', [100, 200, 300, 400, 500, 600, 700, 800, 900]),
  font('newsreader', 'Newsreader', 'serif', [200, 300, 400, 500, 600, 700, 800]),
  font('noto-sans', 'Noto Sans', 'sans', [100, 200, 300, 400, 500, 600, 700, 800, 900]),
  font('noto-serif', 'Noto Serif', 'serif', [100, 200, 300, 400, 500, 600, 700, 800, 900]),
  font('nunito', 'Nunito', 'sans', [200, 300, 400, 500, 600, 700, 800, 900, 1000]),
  font('nunito-sans', 'Nunito Sans', 'sans', [200, 300, 400, 500, 600, 700, 800, 900, 1000]),
  font('open-sans', 'Open Sans', 'sans', [300, 400, 500, 600, 700, 800]),
  font('outfit', 'Outfit', 'sans', [100, 200, 300, 400, 500, 600, 700, 800, 900]),
  font('oxanium', 'Oxanium', 'display', [200, 300, 400, 500, 600, 700, 800]),
  font('pixelify-sans', 'Pixelify Sans', 'display', [400, 500, 600, 700]),
  font('playfair-display', 'Playfair Display', 'serif', [400, 500, 600, 700, 800, 900]),
  font('public-sans', 'Public Sans', 'sans', [100, 200, 300, 400, 500, 600, 700, 800, 900]),
  font('raleway', 'Raleway', 'sans', [100, 200, 300, 400, 500, 600, 700, 800, 900]),
  font('roboto', 'Roboto', 'sans', [100, 200, 300, 400, 500, 600, 700, 800, 900]),
  font('roboto-flex', 'Roboto Flex', 'sans', [100, 200, 300, 400, 500, 600, 700, 800, 900, 1000]),
  font('roboto-slab', 'Roboto Slab', 'serif', [100, 200, 300, 400, 500, 600, 700, 800, 900]),
  font('source-sans-3', 'Source Sans 3', 'sans', [200, 300, 400, 500, 600, 700, 800, 900]),
  font('space-grotesk', 'Space Grotesk', 'sans', [300, 400, 500, 600, 700]),
  font('space-mono', 'Space Mono', 'mono', [400, 700]),
];

/** All catalog font identifiers, in catalog order. */
export const THEME_FONT_IDS: readonly string[] = FONT_CATALOG.map(({ id }) => id);

/** The fonts for the text of an app. Strong words need a bold weight, so a font without one is out. */
export const TEXT_FONT_IDS: readonly string[] = FONT_CATALOG
  .filter(({ weights }) => weights.some((weight) => weight >= 600))
  .map(({ id }) => id);

const BY_ID: ReadonlyMap<string, CatalogFont> = new Map(
  FONT_CATALOG.map((entry) => [entry.id, entry]),
);

const BY_FAMILY: ReadonlyMap<string, CatalogFont> = new Map(
  FONT_CATALOG.map((entry) => [entry.family.toLowerCase(), entry]),
);

/** Look up a catalog font by its identifier (case-insensitive). */
export function findCatalogFont(id: string): CatalogFont | undefined {
  return BY_ID.get(id.trim().toLowerCase());
}

/** Look up a catalog font by its Google Fonts family name (case-insensitive). */
export function findCatalogFontByFamily(family: string): CatalogFont | undefined {
  return BY_FAMILY.get(family.trim().toLowerCase());
}

/**
 * The weights that an app loads: every one that a theme or a component can ask for. The addresses of
 * a family answer with one file for all of them, or the browser requests the weights in use.
 */
export function loadedFontWeights(entry: CatalogFont): readonly number[] {
  return entry.weights.filter((weight) => weight >= 300 && weight <= 800);
}

/** Format a catalog font as a CSS `font-family` declaration value. */
export function formatCatalogFontStack(entry: CatalogFont): string {
  return `'${entry.family}', ${entry.fallback.join(', ')}`;
}

/**
 * Return the weight in `available` closest to `target`. When two weights are equally close, the
 * lighter weight wins so the browser never synthesizes a bold stroke.
 */
export function closestFontWeight(target: number, available: readonly number[]): number {
  if (available.length === 0) {
    throw new Error('Cannot choose a font weight from an empty weight list.');
  }
  let best = available[0]!;
  let bestDiff = Math.abs(target - best);
  for (let index = 1; index < available.length; index++) {
    const candidate = available[index]!;
    const diff = Math.abs(target - candidate);
    if (diff < bestDiff || (diff === bestDiff && candidate < best)) {
      best = candidate;
      bestDiff = diff;
    }
  }
  return best;
}

/**
 * Build the Google Fonts `css2` stylesheet URL for `entry` with the requested `weights`.
 * Weights are deduplicated and sorted ascending; every requested weight must exist on `entry`.
 */
export function catalogFontImportUrl(
  entry: CatalogFont,
  weights: readonly number[] = entry.weights,
): string {
  const unique = [...new Set(weights)].sort((a, b) => a - b);
  if (unique.length === 0) {
    throw new Error(`Font "${entry.id}" requires at least one weight for a css2 import URL.`);
  }
  for (const weight of unique) {
    if (!entry.weights.includes(weight)) {
      throw new Error(
        `Font "${entry.id}" does not support weight ${weight}. Supported weights: ${
          entry.weights.join(', ')
        }.`,
      );
    }
  }
  const family = encodeURIComponent(entry.family).replaceAll('%20', '+');
  if (entry.opticalSize) {
    const tuples = unique.map((weight) => `${entry.opticalSize},${weight}`).join(';');
    return `https://fonts.googleapis.com/css2?family=${family}:opsz,wght@${tuples}&display=swap`;
  }
  return `https://fonts.googleapis.com/css2?family=${family}:wght@${unique.join(';')}&display=swap`;
}
