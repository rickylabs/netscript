/**
 * Font-role derivation, weight clamping, and Google Fonts import computation for
 * `generateBrandTheme`.
 *
 * @module
 */
import { belongsToTheme } from './css-contrast.ts';
import {
  type CatalogFont,
  catalogFontImportUrl,
  closestFontWeight,
  findCatalogFontByFamily,
  formatCatalogFontStack,
  loadedFontWeights,
} from './font-catalog.ts';
import type { CssTokenScheme } from './theme-contract.ts';

/** A declaration value that is a single custom property reference (`var(--ns-...)`). */
const REFERENCE = /^\s*var\(\s*--ns-([\w-]+)\s*\)\s*$/;

/** Non-code font roles that follow `--body` when their resolved family matches `--ns-font-sans`. */
const BODY_FOLLOW_ROLES: readonly string[] = [
  '--ns-font-heading',
  '--ns-font-kpi',
  '--ns-font-label',
  '--ns-font-eyebrow',
  '--ns-font-data',
  '--ns-font-number',
];

/** Weights that belong to one font role only, so a font without such a weight changes them. */
const ROLE_WEIGHT_TOKENS: Readonly<Record<string, readonly string[]>> = {
  '--ns-font-sans': ['--ns-weight-body', '--ns-weight-strong', '--ns-weight-small'],
  '--ns-font-heading': ['--ns-weight-display', '--ns-weight-heading', '--ns-weight-title'],
  '--ns-font-kpi': ['--ns-weight-kpi', '--ns-weight-kpi-sm'],
  '--ns-font-label': ['--ns-weight-label'],
  '--ns-font-eyebrow': ['--ns-weight-eyebrow'],
  '--ns-studio-font-eyebrow': ['--ns-studio-weight-eyebrow'],
};

/** Set only with a font of the catalog, so the stylesheet says that the app has to load fonts. */
const SYNTHESIS = '--ns-font-synthesis-weight';

/** Resolved catalog fonts requested for a brand theme call. */
export interface FontRoleSelections {
  readonly body?: CatalogFont;
  readonly heading?: CatalogFont;
  readonly labelFont?: CatalogFont;
  readonly numberFont?: CatalogFont;
}

/** Follow `var(--ns-*)` references to the concrete CSS declaration value. */
export function resolveCustomProperty(
  prop: string,
  props: Readonly<Record<string, string>>,
  seen: Set<string> = new Set(),
): string | undefined {
  const raw = props[prop];
  if (raw === undefined) return undefined;
  const match = raw.match(REFERENCE);
  if (match) {
    const next = `--ns-${match[1]}`;
    if (seen.has(next)) return raw;
    seen.add(next);
    return resolveCustomProperty(next, props, seen);
  }
  return raw;
}

/** Extract the leading font family name from a CSS `font-family` stack. */
export function primaryFontFamily(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const first = value.split(',')[0]?.trim();
  if (!first) return undefined;
  const unquoted = first.replace(/^(['"])(.*)\1$/, '$2').trim();
  return unquoted || undefined;
}

function numericWeight(
  prop: string,
  props: Readonly<Record<string, string>>,
): number | undefined {
  const value = resolveCustomProperty(prop, props)?.trim();
  if (!value || !/^\d+$/.test(value)) return undefined;
  return Number(value);
}

/**
 * Derive font-family and weight-clamping custom property declarations for one scheme from the
 * theme's resolved baseline roles.
 */
export function deriveFontRoleDeclarations(input: {
  readonly scheme: CssTokenScheme;
  readonly language: string | undefined;
  readonly theme: Readonly<Record<string, string>>;
  readonly selections: FontRoleSelections;
}): Readonly<Record<string, string>> {
  const { scheme, language, theme, selections } = input;
  const { body, heading, labelFont, numberFont } = selections;
  if (!body && !heading && !labelFont && !numberFont) return {};

  const familyOf = (prop: string): string | undefined =>
    primaryFontFamily(resolveCustomProperty(prop, theme))?.toLowerCase();

  const bodyFamily = familyOf('--ns-font-sans');
  const headingFamily = familyOf('--ns-font-heading');
  const kpiFamily = familyOf('--ns-font-kpi');
  const numberFamily = familyOf('--ns-font-number') ?? familyOf('--ns-font-data');
  const hasStudioEyebrow = belongsToTheme('studio-font-eyebrow', scheme, language);

  const assigned = new Map<string, CatalogFont>();

  if (body) {
    assigned.set('--ns-font-sans', body);
    const candidates = hasStudioEyebrow
      ? [...BODY_FOLLOW_ROLES, '--ns-studio-font-eyebrow']
      : BODY_FOLLOW_ROLES;
    for (const role of candidates) {
      if (role in theme && bodyFamily !== undefined && familyOf(role) === bodyFamily) {
        assigned.set(role, body);
      }
    }
  }

  if (heading) {
    assigned.set('--ns-font-heading', heading);
    if (kpiFamily !== undefined && headingFamily !== undefined && kpiFamily === headingFamily) {
      assigned.set('--ns-font-kpi', heading);
    }
  }

  if (labelFont) {
    assigned.set('--ns-font-label', labelFont);
    assigned.set('--ns-font-eyebrow', labelFont);
    if (hasStudioEyebrow) {
      assigned.set('--ns-studio-font-eyebrow', labelFont);
    }
  }

  if (numberFont) {
    assigned.set('--ns-font-data', numberFont);
    assigned.set('--ns-font-number', numberFont);
    if (
      kpiFamily !== undefined &&
      numberFamily !== undefined &&
      kpiFamily === numberFamily &&
      kpiFamily !== headingFamily
    ) {
      assigned.set('--ns-font-kpi', numberFont);
    }
  }

  // Without it, a browser thickens a font that lacks a bold weight.
  const declarations: Record<string, string> = { [SYNTHESIS]: 'none' };
  for (const [role, entry] of assigned) {
    declarations[role] = formatCatalogFontStack(entry);
    for (const weightProp of ROLE_WEIGHT_TOKENS[role] ?? []) {
      if (!(weightProp in theme)) continue;
      const weight = numericWeight(weightProp, theme);
      if (weight === undefined || entry.weights.includes(weight)) continue;
      declarations[weightProp] = String(closestFontWeight(weight, entry.weights));
    }
  }
  return declarations;
}

/**
 * The stylesheet addresses of the catalog fonts that the roles of a theme use, sorted by family.
 * `undefined` when the roles have no font of the catalog as an own choice.
 */
export function resolveThemeFontImports(
  language: string | undefined,
  schemes: Readonly<Record<CssTokenScheme, Readonly<Record<string, string>>>>,
): readonly string[] | undefined {
  if (!(SYNTHESIS in schemes.light)) return undefined;
  const fonts = new Map<string, CatalogFont>();
  for (const scheme of ['light', 'dark'] as const) {
    for (const prop of Object.keys(schemes[scheme])) {
      if (!/^--ns-(?:[\w-]+-)?font-/.test(prop)) continue;
      if (!belongsToTheme(prop.slice('--ns-'.length), scheme, language)) continue;
      const family = primaryFontFamily(resolveCustomProperty(prop, schemes[scheme]));
      const entry = family && findCatalogFontByFamily(family);
      if (entry) fonts.set(entry.family, entry);
    }
  }
  return [...fonts.values()]
    .sort((a, b) => a.family < b.family ? -1 : 1)
    .map((entry) => catalogFontImportUrl(entry, loadedFontWeights(entry)));
}
