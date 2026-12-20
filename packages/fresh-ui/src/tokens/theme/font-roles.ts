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

/** Numeric weight tokens paired with each font role for clamping missing weights. */
const ROLE_WEIGHT_TOKENS: Readonly<Record<string, readonly string[]>> = {
  '--ns-font-sans': ['--ns-weight-body', '--ns-weight-strong', '--ns-weight-small'],
  '--ns-font-heading': ['--ns-weight-display', '--ns-weight-heading', '--ns-weight-title'],
  '--ns-font-kpi': ['--ns-weight-kpi', '--ns-weight-kpi-sm'],
  '--ns-font-label': ['--ns-weight-label'],
  '--ns-font-eyebrow': ['--ns-weight-eyebrow'],
  '--ns-studio-font-eyebrow': ['--ns-studio-weight-eyebrow'],
};

/** Canonical font roles scanned when building the final Google Fonts `css2` import list. */
const IMPORT_ROLES: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['--ns-font-sans', ['--ns-weight-body', '--ns-weight-strong', '--ns-weight-small']],
  ['--ns-font-heading', ['--ns-weight-display', '--ns-weight-heading', '--ns-weight-title']],
  ['--ns-font-kpi', ['--ns-weight-kpi', '--ns-weight-kpi-sm']],
  ['--ns-font-label', ['--ns-weight-label']],
  ['--ns-font-eyebrow', ['--ns-weight-eyebrow']],
  ['--ns-font-data', ['--ns-weight-body']],
  ['--ns-font-number', ['--ns-weight-body']],
  ['--ns-font-mono', ['--ns-weight-caption']],
];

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

  const declarations: Record<string, string> = {};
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
 * Compute the sorted list of Google Fonts `css2` import URLs for the catalog families still used
 * by the resolved theme roles, requesting only the weights those roles use.
 */
export function resolveThemeFontImports(
  effectiveProps: Readonly<Record<string, string>>,
): readonly string[] {
  const byFamily = new Map<string, { readonly font: CatalogFont; readonly weights: Set<number> }>();

  for (const [fontProp, weightProps] of IMPORT_ROLES) {
    if (!(fontProp in effectiveProps)) continue;
    const family = primaryFontFamily(resolveCustomProperty(fontProp, effectiveProps));
    if (!family) continue;
    const entry = findCatalogFontByFamily(family);
    if (!entry) continue;

    let bucket = byFamily.get(entry.family);
    if (!bucket) {
      bucket = { font: entry, weights: new Set<number>() };
      byFamily.set(entry.family, bucket);
    }

    let collected = false;
    for (const weightProp of weightProps) {
      const weight = numericWeight(weightProp, effectiveProps);
      if (weight !== undefined) {
        bucket.weights.add(closestFontWeight(weight, entry.weights));
        collected = true;
      }
    }
    if (!collected) {
      const fallbackWeight = fontProp === '--ns-font-eyebrow'
        ? (numericWeight('--ns-weight-label', effectiveProps) ?? 400)
        : 400;
      bucket.weights.add(closestFontWeight(fallbackWeight, entry.weights));
    }
  }

  return [...byFamily.values()]
    .sort((a, b) => (a.font.family < b.font.family ? -1 : a.font.family > b.font.family ? 1 : 0))
    .map(({ font, weights }) => catalogFontImportUrl(font, [...weights]));
}
