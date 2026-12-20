import Color from 'npm:colorjs.io@0.5.2';
import { deriveBrandColors } from './brand-colors.ts';
import {
  BRAND_RADIUS_KNOBS,
  normalizeBrandFontStack,
  parseBrandColor,
  parseSurfaceGray,
  parseSurfaceGround,
  parseSurfaceTint,
} from './brand-inputs.ts';
import {
  collectReferencedCustomProps,
  hexOf,
  oklchCssOf,
  resolveCssColorExpression,
} from './color-math.ts';
import { closestShade } from './contrast-shades.ts';
import { resolveSegmentedSchemeTokens } from './css-cascade.ts';
import { checkSegmentedTokensCssContrast } from './css-contrast.ts';
import { lineAtOffset } from './css-syntax.ts';
import {
  parseGeneratedBlock,
  type SegmentedTokensCss,
  segmentTokensCss,
} from './generated-blocks.ts';
import { deriveSurfaceColors } from './surface-colors.ts';
import {
  BRAND_RADIUS_PRESETS,
  BRAND_THEME_END_MARKER,
  BRAND_THEME_START_MARKER,
  type BrandColorAdjustment,
  type BrandThemeInput,
  type BrandThemeResult,
  type CssContrastFailure,
  type CssTokenContrastReport,
  type CssTokenScheme,
} from './theme-contract.ts';

const SCHEMES = ['light', 'dark'] as const;

/** Roles that a new brand color always rewrites. A reference to one of them follows by itself. */
const BRAND_ROOTS: ReadonlySet<string> = new Set([
  '--ns-primary',
  '--ns-primary-fg',
  '--ns-primary-hover',
  '--ns-primary-text',
  '--ns-primary-subtle',
  '--ns-primary-border',
  '--ns-primary-container',
  '--ns-accent',
  '--ns-accent-fg',
  '--ns-accent-hover',
  '--ns-accent-text',
  '--ns-accent-subtle',
  '--ns-accent-border',
  '--ns-ring',
]);

/** Primitive palette ramp tokens. Semantic roles referencing them are not treated as surface aliases. */
const RAMP_ROLE_PATTERN =
  /^(?:amber|blue|copper|ember|grass|gray|green|indigo|lime|mauve|orange|paper|red|sand|slate|swiss-red|teal|tomato|violet)-\d+$/;

/**
 * One correction can uncover the next, because a role can refer to a corrected role. The themes
 * need one pass; the limit only stops a stylesheet whose roles have no solution.
 */
const MAX_REPAIR_PASSES = 4;

/** Declarations of one scheme, by feature layer. Keys are complete custom property names. */
interface SchemeLayers {
  readonly base: Record<string, string>;
  readonly oklch: Record<string, string>;
  readonly mix: Record<string, string>;
}

type BrandLayers = Readonly<Record<CssTokenScheme, SchemeLayers>>;

/** Extract an existing delimited brand-theme block from `assets/tokens.css`, failing closed if malformed. */
export function extractBrandThemeBlock(css: string): {
  readonly withoutBrand: string;
  readonly brandSection: string;
} {
  const normalized = css.replaceAll('\r\n', '\n');
  const start = normalized.indexOf(BRAND_THEME_START_MARKER);
  const end = normalized.indexOf(BRAND_THEME_END_MARKER);
  if (start === -1 && end === -1) return { withoutBrand: normalized, brandSection: '' };
  if (
    start === -1 || end === -1 || end < start ||
    normalized.lastIndexOf(BRAND_THEME_START_MARKER) !== start ||
    normalized.lastIndexOf(BRAND_THEME_END_MARKER) !== end
  ) {
    throw new Error(
      `Malformed brand theme block in assets/tokens.css: expected matching ${BRAND_THEME_START_MARKER} and ${BRAND_THEME_END_MARKER}.`,
    );
  }
  const endPos = end + BRAND_THEME_END_MARKER.length;
  const brandSection = normalized.slice(start, endPos).trim();
  const before = normalized.slice(0, start).replace(/\n+$/, '');
  const after = normalized.slice(endPos).replace(/^\n+/, '');
  const withoutBrand = after ? `${before}\n\n${after}` : `${before}\n`;
  return { withoutBrand, brandSection };
}

/** Remove an existing delimited brand-theme block so re-runs are cleanly idempotent. */
export function stripBrandThemeBlock(css: string): string {
  const eol = css.includes('\r\n') ? '\r\n' : '\n';
  const { withoutBrand } = extractBrandThemeBlock(css);
  return eol === '\r\n' ? withoutBrand.replaceAll('\n', '\r\n') : withoutBrand;
}

function formatBlock(selector: string, declarations: Readonly<Record<string, string>>): string {
  const lines = Object.entries(declarations).map(([prop, value]) => `  ${prop}: ${value};`);
  return `${selector} {\n${lines.join('\n')}\n}`;
}

/** Render the delimited brand block, one section per feature layer. */
function brandSections(
  selectors: Readonly<Record<CssTokenScheme, string>>,
  layers: BrandLayers,
): readonly string[] {
  const rules = (layer: keyof SchemeLayers): string =>
    SCHEMES.filter((scheme) => Object.keys(layers[scheme][layer]).length > 0)
      .map((scheme) => formatBlock(selectors[scheme], layers[scheme][layer]))
      .join('\n\n');
  const sections = SCHEMES.map((scheme) => formatBlock(selectors[scheme], layers[scheme].base));
  const oklch = rules('oklch');
  const mix = rules('mix');
  if (oklch) sections.push(`@supports (color: oklch(50% 0.1 120)) {\n${oklch}\n}`);
  if (mix) {
    sections.push(
      `@supports (color: oklch(50% 0.1 120)) and (color: color-mix(in oklab, red, blue)) {\n${mix}\n}`,
    );
  }
  return sections;
}

/** Check the stylesheet as it will be after the brand block is appended. */
function checkWithBrand(
  baseCss: string,
  segmented: SegmentedTokensCss,
  sections: readonly string[],
  preset: string | undefined,
): CssTokenContrastReport {
  const trimmed = baseCss.trimEnd();
  const parsed = parseGeneratedBlock(
    `\n\n${sections.join('\n\n')}\n\n`,
    lineAtOffset(trimmed, trimmed.length) + 2,
    'strict',
    (segmented.generatedRules.at(-1)?.order ?? -1) + 1,
  );
  return checkSegmentedTokensCssContrast(
    {
      generatedRules: [...segmented.generatedRules, ...parsed.rules],
      appRegions: segmented.appRegions,
      violations: [...segmented.violations, ...parsed.violations],
      hasManagedMarkers: segmented.hasManagedMarkers,
    },
    { preset },
  );
}

/** Identity of a failure that stays equal when lines move but not when a color changes. */
function failureKey(failure: CssContrastFailure): string {
  const detail = failure.reason
    ? failure.reason.replace(/at line \d+/g, 'at line ?')
    : `${failure.foreground}/${failure.background}`;
  return `${failure.scheme}/${failure.pair}/${detail}`;
}

/**
 * Move every failing foreground to its closest passing shade. Returns whether a role changed.
 *
 * This covers roles that the brand rules do not know, such as a role of one theme or of the
 * application that refers to the brand color on a ground of its own.
 */
function repairForegrounds(
  failures: readonly CssContrastFailure[],
  report: CssTokenContrastReport,
  layers: BrandLayers,
  expression: (scheme: CssTokenScheme, role: string) => string | undefined,
  adjustments: BrandColorAdjustment[],
): boolean {
  const failing = new Set(failures.map((row) => `${row.scheme}/${row.foregroundRole}`));
  let changed = false;
  for (const id of failing) {
    const [scheme, role] = id.split('/') as [CssTokenScheme, string];
    const prop = `--ns-${role}`;
    const value = layers[scheme].base[prop] ?? expression(scheme, role) ?? '';
    // A reference to another failing role is correct as soon as that role is.
    const alias = value.match(/^var\(--ns-([\w-]+)\)$/)?.[1];
    if (alias && failing.has(`${scheme}/${alias}`)) continue;
    const rows = report.results.filter((row) =>
      row.scheme === scheme && row.foregroundRole === role && !row.reason
    );
    const failed = rows.find((row) => !row.passed);
    if (!failed) continue;
    const minimum = Math.max(...rows.map((row) => row.minimum));
    const shade = closestShade(
      new Color(failed.foreground),
      rows.map((row) => new Color(row.background)),
      minimum,
    );
    if (!shade) continue;
    layers[scheme].base[prop] = hexOf(shade);
    layers[scheme].oklch[prop] = oklchCssOf(shade);
    delete layers[scheme].mix[prop];
    // A role that moves twice stays one entry, with the color that was asked for first.
    const index = adjustments.findIndex((entry) => entry.scheme === scheme && entry.role === role);
    const requested = adjustments[index]?.requested ?? failed.foreground;
    adjustments.splice(index < 0 ? adjustments.length : index, 1, {
      scheme,
      role,
      requested,
      applied: hexOf(shade),
      minimum,
    });
    changed = true;
  }
  return changed;
}

/**
 * Apply brand settings (`--primary`, `--primary-dark`, `--radius`, `--font`) to an app's
 * `assets/tokens.css`, and check the result.
 *
 * Every opaque color is accepted. Buttons keep the exact color. The focus ring, links, text in the
 * brand color, and any other role that would fail its contrast minimum take the closest shade that
 * passes, and the result lists each one in `adjustments`. Tints, hover shades and the roles that a
 * theme colors with its own brand follow the new color. All other tokens and the line endings stay.
 *
 * The contrast check is the one behind `tokens check`. The function throws when the stylesheet
 * cannot be verified, or when a role of the application fails and has no passing shade.
 *
 * Every call starts from the theme, so it replaces the settings of an earlier call. Without any
 * setting, the result is the stylesheet of the theme.
 */
export function generateBrandTheme(input: BrandThemeInput): BrandThemeResult {
  if (input.radius !== undefined && !BRAND_RADIUS_PRESETS.includes(input.radius)) {
    throw new Error(
      `Invalid --radius "${input.radius}": expected one of ${BRAND_RADIUS_PRESETS.join(', ')}.`,
    );
  }
  const fontStack = input.font !== undefined ? normalizeBrandFontStack(input.font) : undefined;
  const primary = input.primary !== undefined ? parseBrandColor(input.primary) : undefined;
  const ownDark = input.primaryDark !== undefined
    ? parseBrandColor(input.primaryDark, '--primary-dark')
    : undefined;
  const gray = input.gray !== undefined ? parseSurfaceGray(input.gray) : undefined;
  const tint = input.tint !== undefined ? parseSurfaceTint(input.tint) : undefined;
  const ground = input.ground !== undefined ? parseSurfaceGround(input.ground) : undefined;
  const hasSurfaceChange = gray !== undefined || ground !== undefined ||
    (tint !== undefined && tint !== 'medium');

  const eol = input.existingCss.includes('\r\n') ? '\r\n' : '\n';
  const { withoutBrand: baseCss } = extractBrandThemeBlock(input.existingCss);
  const segmented = segmentTokensCss(baseCss);
  const resolved = resolveSegmentedSchemeTokens(segmented, input.preset);
  if (resolved.violation) {
    throw new Error(resolved.violation.reason);
  }

  const expression = (scheme: CssTokenScheme, role: string): string | undefined =>
    resolved[scheme].nsTokens[role];
  const referenceTarget = (scheme: CssTokenScheme, role: string): string | undefined => {
    const target = expression(scheme, role)?.trim().match(/^var\(--ns-([\w-]+)\)$/)?.[1];
    return target && !RAMP_ROLE_PATTERN.test(target) ? target : undefined;
  };
  const followsPrimary = (scheme: CssTokenScheme, role: string): boolean => {
    const seen = new Set<string>();
    const visit = (prop: string): boolean => {
      if (seen.has(prop)) return false;
      seen.add(prop);
      return collectReferencedCustomProps(resolved[scheme].customProps[prop] ?? '')
        .some((next) => BRAND_ROOTS.has(next) || visit(next));
    };
    return visit(`--ns-${role}`);
  };

  const layers: BrandLayers = {
    light: { base: {}, oklch: {}, mix: {} },
    dark: { base: {}, oklch: {}, mix: {} },
  };
  const adjustments: BrandColorAdjustment[] = [];
  const solved: Partial<Record<CssTokenScheme, { primary: string; foreground: string }>> = {};
  for (const scheme of SCHEMES) {
    const color = scheme === 'dark' ? ownDark ?? primary : primary;
    const baseMemo = new Map<string, Color | null>();
    const baseColorCache = new Map<string, Color | undefined>();
    const themeColor = (role: string): Color | undefined => {
      if (baseColorCache.has(role)) return baseColorCache.get(role);
      const value = expression(scheme, role);
      const resolvedColor = value
        ? resolveCssColorExpression(
          value,
          resolved[scheme].customProps,
          scheme,
          new Set(),
          baseMemo,
        )
        : undefined;
      baseColorCache.set(role, resolvedColor);
      return resolvedColor;
    };

    if (hasSurfaceChange) {
      const surfaces = deriveSurfaceColors({
        scheme,
        language: resolved.context.language,
        gray,
        tint,
        ground,
        hasBrandOverride: color !== undefined,
        themeColor,
        isReference: (role) => referenceTarget(scheme, role) !== undefined,
        referenceTarget: (role) => referenceTarget(scheme, role),
        followsPrimary: (role) => followsPrimary(scheme, role),
      });
      Object.assign(layers[scheme].base, surfaces.base);
      Object.assign(layers[scheme].oklch, surfaces.oklch);
      adjustments.push(...surfaces.adjustments);
    }

    if (color) {
      let brandThemeColor = themeColor;
      if (hasSurfaceChange) {
        const mergedProps: Record<string, string> = {
          ...resolved[scheme].customProps,
          ...layers[scheme].base,
          ...layers[scheme].oklch,
        };
        const mergedMemo = new Map<string, Color | null>();
        const mergedCache = new Map<string, Color | undefined>();
        brandThemeColor = (role: string): Color | undefined => {
          if (mergedCache.has(role)) return mergedCache.get(role);
          const prop = `--ns-${role}`;
          const value = mergedProps[prop];
          const resolvedColor = value
            ? resolveCssColorExpression(value, mergedProps, scheme, new Set(), mergedMemo)
            : undefined;
          mergedCache.set(role, resolvedColor);
          return resolvedColor;
        };
      }
      const brand = deriveBrandColors({
        scheme,
        language: resolved.context.language,
        primary: color,
        exact: scheme === 'light' || ownDark !== undefined,
        themeColor: brandThemeColor,
        followsPrimary: (role) => followsPrimary(scheme, role),
      });
      for (const prop of Object.keys(brand.base)) {
        if (!(prop in brand.oklch)) delete layers[scheme].oklch[prop];
      }
      Object.assign(layers[scheme].base, brand.base);
      Object.assign(layers[scheme].oklch, brand.oklch);
      Object.assign(layers[scheme].mix, brand.mix);
      adjustments.push(...brand.adjustments);
      solved[scheme] = { primary: hexOf(brand.primary), foreground: hexOf(brand.foreground) };
    }
    if (input.radius) Object.assign(layers[scheme].base, BRAND_RADIUS_KNOBS[input.radius]);
    if (fontStack) {
      Object.assign(layers[scheme].base, {
        '--ns-font-sans': fontStack,
        '--ns-font-heading': 'var(--ns-font-sans)',
        '--ns-font-label': 'var(--ns-font-sans)',
        '--ns-font-kpi': 'var(--ns-font-sans)',
      });
    }
  }

  const selectors = {
    light: resolved.context.lightSelectors.join(',\n'),
    dark: resolved.context.darkSelectors.join(',\n'),
  };
  let sections = brandSections(selectors, layers);
  let contrast = checkWithBrand(baseCss, segmented, sections, input.preset);
  let caused: readonly CssContrastFailure[] = [];
  if (contrast.failures.length > 0) {
    // A failure that the stylesheet had before is reported. It does not stop the change.
    const before = new Set(
      checkSegmentedTokensCssContrast(segmented, { preset: input.preset }).failures
        .map(failureKey),
    );
    const isNew = (failure: CssContrastFailure): boolean => !before.has(failureKey(failure));
    caused = contrast.failures.filter(isNew);
    for (let pass = 0; caused.length > 0 && pass < MAX_REPAIR_PASSES; pass++) {
      if (!repairForegrounds(caused, contrast, layers, expression, adjustments)) break;
      sections = brandSections(selectors, layers);
      contrast = checkWithBrand(baseCss, segmented, sections, input.preset);
      caused = contrast.failures.filter(isNew);
    }
  }
  if (caused.length > 0) {
    const details = caused.map((failure) =>
      failure.reason
        ? `  - [${failure.scheme}] ${failure.pair}: ${failure.reason}`
        : `  - [${failure.scheme}] --ns-${failure.foregroundRole} (${failure.foreground}) on --ns-${failure.backgroundRole} (${failure.background}): ${
          failure.ratio.toFixed(2)
        }:1 < ${failure.minimum}:1`
    );
    throw new Error(
      `Cannot apply the brand settings. These roles of the stylesheet cannot be verified or have no shade with enough contrast:\n${
        details.join('\n')
      }\nChange these roles in assets/tokens.css, then run the command again.`,
    );
  }

  const changedTokens = [
    ...new Set(SCHEMES.flatMap((scheme) => Object.keys(layers[scheme].base))),
  ];
  const block = [BRAND_THEME_START_MARKER, ...sections, BRAND_THEME_END_MARKER].join('\n\n');
  const css = changedTokens.length > 0 ? `${baseCss.trimEnd()}\n\n${block}\n` : baseCss;
  return {
    css: eol === '\r\n' ? css.replaceAll('\n', '\r\n') : css,
    changedTokens,
    contrast,
    adjustments,
    ...(solved.light
      ? { lightPrimary: solved.light.primary, lightPrimaryFg: solved.light.foreground }
      : {}),
    ...(solved.dark
      ? { darkPrimary: solved.dark.primary, darkPrimaryFg: solved.dark.foreground }
      : {}),
    ...(gray ? { gray } : {}),
    ...(tint ? { tint } : {}),
    ...(ground ? { ground } : {}),
    ...(input.radius ? { radius: input.radius } : {}),
    ...(fontStack ? { font: fontStack } : {}),
  };
}
