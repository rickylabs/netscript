import Color from 'npm:colorjs.io@0.5.2';
import { roleRegistry } from '../assets/quality.generated.ts';
import { TOKEN_PRESETS } from '../domain/token-presets.ts';
import { type AreaCssRule, deriveAreaRules, formatAreaCssRule } from './area-colors.ts';
import { deriveBrandColors } from './brand-colors.ts';
import {
  normalizeBrandFontStack,
  parseAreaSurface,
  parseBorderOption,
  parseBrandColor,
  parseCatalogFontOption,
  parseCornerOption,
  parseDensityOption,
  parseErrorPalette,
  parseLineOption,
  parseShadowOption,
  parseSurfaceGray,
  parseSurfaceGround,
  parseSurfaceTint,
} from './brand-inputs.ts';
import { deriveChartColors, FIRST_SERIES } from './chart-colors.ts';
import {
  collectReferencedCustomProps,
  hexOf,
  oklchCssOf,
  resolveCssColorExpression,
} from './color-math.ts';
import { closestShade } from './contrast-shades.ts';
import { resolveSegmentedSchemeTokens } from './css-cascade.ts';
import { belongsToTheme, checkSegmentedTokensCssContrast } from './css-contrast.ts';
import { lineAtOffset } from './css-syntax.ts';
import { deriveErrorColors, errorColorIsClose, suggestedErrorPalette } from './error-colors.ts';
import { deriveFontRoleDeclarations, resolveThemeFontImports } from './font-roles.ts';
import {
  parseGeneratedBlock,
  type SegmentedTokensCss,
  segmentTokensCss,
} from './generated-blocks.ts';
import { type ColorOfRole, correctRegisteredPairs, registeredGrounds } from './registered-pairs.ts';
import {
  deriveBorderDeclarations,
  deriveCornerDeclarations,
  deriveDensityDeclarations,
  deriveFrameDeclarations,
  deriveLineColors,
  deriveShadowDeclarations,
} from './shape-roles.ts';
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
  radiusToCorners,
  type ThemeErrorPalette,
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

/** A value that is only a reference to another role. */
const REFERENCE = /^\s*var\(\s*--ns-([\w-]+)\s*\)\s*$/;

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

/** Render the delimited brand block, one section per feature layer, followed by area rules. */
function brandSections(
  selectors: Readonly<Record<CssTokenScheme, string>>,
  layers: BrandLayers,
  areaRules: readonly AreaCssRule[] = [],
): readonly string[] {
  const rules = (layer: keyof SchemeLayers): string =>
    SCHEMES.filter((scheme) => Object.keys(layers[scheme][layer]).length > 0)
      .map((scheme) => formatBlock(selectors[scheme], layers[scheme][layer]))
      .join('\n\n')
      .replace(/^(?=.)/gm, '  ');
  const sections = SCHEMES.filter((scheme) => Object.keys(layers[scheme].base).length > 0)
    .map((scheme) => formatBlock(selectors[scheme], layers[scheme].base));
  const oklch = rules('oklch');
  const mix = rules('mix');
  if (oklch) sections.push(`@supports (color: oklch(50% 0.1 120)) {\n${oklch}\n}`);
  if (mix) {
    sections.push(
      `@supports (color: oklch(50% 0.1 120)) and (color: color-mix(in oklab, red, blue)) {\n${mix}\n}`,
    );
  }
  for (const areaRule of areaRules) {
    sections.push(formatAreaCssRule(areaRule));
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
  return `${failure.area ?? 'root'}/${failure.scheme}/${failure.pair}/${detail}`;
}

/** Give a role another shade, and note the color that was asked for first. */
function correctRole(
  layers: BrandLayers,
  adjustments: BrandColorAdjustment[],
  { scheme, role, requested, applied, minimum }: BrandColorAdjustment,
): void {
  const shade = new Color(applied);
  const prop = `--ns-${role}`;
  layers[scheme].base[prop] = hexOf(shade);
  layers[scheme].oklch[prop] = oklchCssOf(shade);
  delete layers[scheme].mix[prop];
  // A role that moves twice stays one entry.
  const index = adjustments.findIndex((entry) => entry.scheme === scheme && entry.role === role);
  adjustments.splice(index < 0 ? adjustments.length : index, 1, {
    scheme,
    role,
    requested: adjustments[index]?.requested ?? requested,
    applied,
    minimum,
  });
}

/**
 * Move every failing foreground to its closest passing shade. Returns whether a role changed.
 *
 * This covers roles that the registry of contrast pairs does not know, such as a role of the
 * application that refers to the brand color on a ground of its own.
 */
function repairForegrounds(
  failures: readonly CssContrastFailure[],
  report: CssTokenContrastReport,
  layers: BrandLayers,
  areaRules: readonly AreaCssRule[],
  expression: (scheme: CssTokenScheme, role: string) => string | undefined,
  adjustments: BrandColorAdjustment[],
): boolean {
  const failing = new Set(
    failures.map((row) => `${row.area ?? 'root'}/${row.scheme}/${row.foregroundRole}`),
  );
  let changed = false;
  for (const id of failing) {
    const [scope, scheme, role] = id.split('/') as [string, CssTokenScheme, string];
    if (scope === 'root') {
      const value = layers[scheme].base[`--ns-${role}`] ?? expression(scheme, role) ?? '';
      // A reference to another failing role is correct as soon as that role is.
      const alias = value.match(REFERENCE)?.[1];
      if (alias && failing.has(`root/${scheme}/${alias}`)) continue;
      const rows = report.results.filter((row) =>
        row.area === undefined && row.scheme === scheme && row.foregroundRole === role &&
        !row.reason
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
      correctRole(layers, adjustments, {
        scheme,
        role,
        requested: failed.foreground,
        applied: hexOf(shade),
        minimum,
      });
      changed = true;
      continue;
    }

    const area = scope as AreaCssRule['area'];
    const rule = areaRules.find((entry) =>
      entry.area === area && (entry.scheme === scheme || entry.scheme === undefined)
    );
    if (!rule) continue;
    const value = rule.declarations[`--ns-${role}`] ?? expression(scheme, role) ?? '';
    const alias = value.match(REFERENCE)?.[1];
    if (alias && failing.has(`${area}/${scheme}/${alias}`)) continue;
    const rows = report.results.filter((row) =>
      row.area === area && (rule.scheme === undefined || row.scheme === scheme) &&
      row.foregroundRole === role && !row.reason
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
    const appliedHex = hexOf(shade);
    rule.declarations[`--ns-${role}`] = appliedHex;
    const index = adjustments.findIndex((entry) =>
      entry.area === area && entry.scheme === scheme && entry.role === role
    );
    adjustments.splice(index < 0 ? adjustments.length : index, 1, {
      scheme,
      area,
      role,
      requested: adjustments[index]?.requested ?? failed.foreground,
      applied: appliedHex,
      minimum,
    });
    changed = true;
  }
  return changed;
}

/** Read the colors of a set of declarations. Each role is resolved once. */
function colorReader(
  properties: Readonly<Record<string, string>>,
  scheme: CssTokenScheme,
): ColorOfRole {
  const memo = new Map<string, Color | null>();
  const known = new Map<string, Color | undefined>();
  return (role) => {
    if (!known.has(role)) {
      const value = properties[`--ns-${role}`];
      known.set(
        role,
        value ? resolveCssColorExpression(value, properties, scheme, new Set(), memo) : undefined,
      );
    }
    return known.get(role);
  };
}

/**
 * Apply brand settings (`--primary`, `--primary-dark`, `--radius`, `--font`) to an app's
 * `assets/tokens.css`, and check the result.
 *
 * Every opaque color is accepted. Buttons keep the exact color. The focus ring, links, text in the
 * brand color, and any other role that would fail its contrast minimum take the closest shade that
 * passes, and the result lists each one in `adjustments`. Tints, hover shades, the first color and
 * the ramps of a chart, and the roles that a theme colors with its own brand follow the new color.
 * All other tokens and the line endings stay.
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
  if (input.corners !== undefined && input.radius !== undefined) {
    throw new Error('Choose either --corners or --radius, not both.');
  }
  if (input.font !== undefined && input.body !== undefined) {
    throw new Error(
      'Choose either --body for a font of the catalog or --font for another font, not both.',
    );
  }
  const corners = input.corners !== undefined
    ? parseCornerOption(input.corners, '--corners')
    : input.radius !== undefined
    ? radiusToCorners(input.radius)
    : undefined;
  const cardCorners = input.cardCorners !== undefined
    ? parseCornerOption(input.cardCorners, '--card-corners')
    : undefined;
  const buttonCorners = input.buttonCorners !== undefined
    ? parseCornerOption(input.buttonCorners, '--button-corners')
    : undefined;
  const fieldCorners = input.fieldCorners !== undefined
    ? parseCornerOption(input.fieldCorners, '--field-corners')
    : undefined;
  const density = input.density !== undefined ? parseDensityOption(input.density) : undefined;
  const shadows = input.shadows !== undefined ? parseShadowOption(input.shadows) : undefined;
  const borders = input.borders !== undefined ? parseBorderOption(input.borders) : undefined;
  const lines = input.lines !== undefined ? parseLineOption(input.lines) : undefined;
  const fontStack = input.font !== undefined ? normalizeBrandFontStack(input.font) : undefined;
  const bodyFont = input.body !== undefined
    ? parseCatalogFontOption(input.body, '--body')
    : undefined;
  const headingFont = input.heading !== undefined
    ? parseCatalogFontOption(input.heading, '--heading')
    : undefined;
  const labelFont = input.labelFont !== undefined
    ? parseCatalogFontOption(input.labelFont, '--label-font')
    : undefined;
  const numberFont = input.numberFont !== undefined
    ? parseCatalogFontOption(input.numberFont, '--number-font')
    : undefined;
  const hasCatalogFont = bodyFont !== undefined || headingFont !== undefined ||
    labelFont !== undefined || numberFont !== undefined;
  const primary = input.primary !== undefined ? parseBrandColor(input.primary) : undefined;
  const ownDark = input.primaryDark !== undefined
    ? parseBrandColor(input.primaryDark, '--primary-dark')
    : undefined;
  const gray = input.gray !== undefined ? parseSurfaceGray(input.gray) : undefined;
  const tint = input.tint !== undefined ? parseSurfaceTint(input.tint) : undefined;
  const ground = input.ground !== undefined ? parseSurfaceGround(input.ground) : undefined;
  const sidebar = input.sidebar !== undefined
    ? parseAreaSurface(input.sidebar, '--sidebar')
    : undefined;
  const topbar = input.topbar !== undefined
    ? parseAreaSurface(input.topbar, '--topbar')
    : undefined;
  const errors = input.errors !== undefined ? parseErrorPalette(input.errors) : undefined;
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

  const { language, flavor } = resolved.context;
  const presets = new Set(
    TOKEN_PRESETS.filter((preset) => preset.language === language && preset.flavor === flavor)
      .map(({ id }) => id),
  );

  const layers: BrandLayers = {
    light: { base: {}, oklch: {}, mix: {} },
    dark: { base: {}, oklch: {}, mix: {} },
  };
  const adjustments: BrandColorAdjustment[] = [];
  const candidates: Partial<Record<CssTokenScheme, (palette: ThemeErrorPalette) => string>> = {};
  const solved: Partial<Record<CssTokenScheme, { primary: string; foreground: string }>> = {};
  for (const scheme of SCHEMES) {
    const color = scheme === 'dark' ? ownDark ?? primary : primary;
    const theme = resolved[scheme].customProps;
    const themeColor = colorReader(theme, scheme);
    const layer = layers[scheme];
    const current = () => ({ ...theme, ...layer.base, ...layer.oklch, ...layer.mix });

    const themeRoles = Object.keys(resolved[scheme].nsTokens).filter((role) =>
      Object.hasOwn(roleRegistry.roles, `--ns-${role}`) &&
      belongsToTheme(role, scheme, language)
    );
    if (hasSurfaceChange) {
      const surfaces = deriveSurfaceColors({
        scheme,
        gray,
        tint,
        ground,
        // A role that the application added to the stylesheet keeps its color.
        roles: themeRoles,
        themeColor,
        referenceOf: (role) => theme[`--ns-${role}`]?.match(REFERENCE)?.[1],
      });
      Object.assign(layer.base, surfaces.base);
      Object.assign(layer.oklch, surfaces.oklch);
    }
    if (color) {
      const brand = deriveBrandColors({
        scheme,
        language: language,
        primary: color,
        exact: scheme === 'light' || ownDark !== undefined,
        themeColor: hasSurfaceChange ? colorReader(current(), scheme) : themeColor,
        followsPrimary: (role) => followsPrimary(scheme, role),
        isGray: (role) => gray !== undefined && `--ns-${role}` in layer.base,
      });
      // The brand decides about its roles alone, so a shade of the gray step goes away.
      for (const prop of Object.keys(brand.base)) delete layer.oklch[prop];
      Object.assign(layer.base, brand.base);
      Object.assign(layer.oklch, brand.oklch);
      Object.assign(layer.mix, brand.mix);
      adjustments.push(...brand.adjustments);
      const branded = current();
      const after = colorReader(branded, scheme);
      const charts = deriveChartColors({
        scheme,
        declarations: branded,
        before: themeColor,
        after,
        grounds: registeredGrounds(FIRST_SERIES, { scheme, presets, after }),
      });
      Object.assign(layer.base, charts.base);
      Object.assign(layer.oklch, charts.oklch);
      Object.assign(layer.mix, charts.mix);
      solved[scheme] = { primary: hexOf(brand.primary), foreground: hexOf(brand.foreground) };
    }
    if (errors || color) {
      const neutral = current();
      const errorColorsFor = (palette: ThemeErrorPalette) =>
        deriveErrorColors({
          scheme,
          palette,
          roles: themeRoles,
          themeColor: hasSurfaceChange ? colorReader(neutral, scheme) : themeColor,
          referenceOf: (role) => theme[`--ns-${role}`]?.match(REFERENCE)?.[1],
        });
      // Derive alternatives from the original palette so clipping a shade cannot cause a cycle.
      candidates[scheme] = (palette) => {
        const alternate = errorColorsFor(palette);
        const fill = colorReader({ ...neutral, ...alternate.base, ...alternate.oklch }, scheme)(
          'destructive',
        );
        return hexOf(fill!);
      };
      if (errors) {
        const errorColors = errorColorsFor(errors);
        Object.assign(layer.base, errorColors.base);
        Object.assign(layer.oklch, errorColors.oklch);
      }
    }
    if (lines) {
      const lineColors = deriveLineColors({
        scheme,
        language,
        lines,
        gray,
        tint,
        roles: themeRoles,
        currentColor: colorReader(current(), scheme),
        referenceOf: (role) => theme[`--ns-${role}`]?.match(REFERENCE)?.[1],
      });
      Object.assign(layer.base, lineColors.base);
      Object.assign(layer.oklch, lineColors.oklch);
    }
    const recolored = Boolean(color || hasSurfaceChange || errors || lines);
    for (let pass = 0; recolored && pass < MAX_REPAIR_PASSES; pass++) {
      const properties = current();
      const corrections = correctRegisteredPairs({
        scheme,
        presets,
        before: themeColor,
        after: colorReader(properties, scheme),
        referenceOf: (role) => properties[`--ns-${role}`]?.match(REFERENCE)?.[1],
      });
      if (corrections.length === 0) break;
      for (const { role, requested, applied, minimum } of corrections) {
        correctRole(layers, adjustments, {
          scheme,
          role,
          requested: hexOf(requested),
          applied: hexOf(applied),
          minimum,
        });
      }
    }
    if (shadows) {
      const shadowDecls = deriveShadowDeclarations({
        scheme,
        language,
        shadows,
        gray,
        tint,
        theme,
        currentColor: colorReader(current(), scheme),
      });
      Object.assign(layer.base, shadowDecls.base);
      Object.assign(layer.oklch, shadowDecls.oklch);
    }
    if (corners || cardCorners || buttonCorners || fieldCorners) {
      Object.assign(
        layer.base,
        deriveCornerDeclarations({
          scheme,
          language,
          theme,
          corners,
          cardCorners,
          buttonCorners,
          fieldCorners,
        }),
      );
    }
    if (density) Object.assign(layer.base, deriveDensityDeclarations(density));
    if (borders) Object.assign(layer.base, deriveBorderDeclarations(borders));
    if (corners || cardCorners || shadows || borders || lines) {
      const frames = deriveFrameDeclarations({
        theme,
        cardCorners: cardCorners ?? corners,
        shadows,
        borders,
        lines,
        currentColor: colorReader(current(), scheme),
      });
      for (const prop of Object.keys(frames)) delete layer.oklch[prop];
      Object.assign(layer.base, frames);
    }
    if (fontStack) {
      Object.assign(layers[scheme].base, {
        '--ns-font-sans': fontStack,
        '--ns-font-heading': 'var(--ns-font-sans)',
        '--ns-font-label': 'var(--ns-font-sans)',
        '--ns-font-kpi': 'var(--ns-font-sans)',
      });
    }
    if (hasCatalogFont) {
      Object.assign(
        layers[scheme].base,
        deriveFontRoleDeclarations({
          scheme,
          language,
          theme,
          selections: {
            body: bodyFont,
            heading: headingFont,
            labelFont,
            numberFont,
          },
        }),
      );
    }
  }

  const rootSchemes = {
    light: {
      ...resolved.light.customProps,
      ...layers.light.base,
      ...layers.light.oklch,
      ...layers.light.mix,
    },
    dark: {
      ...resolved.dark.customProps,
      ...layers.dark.base,
      ...layers.dark.oklch,
      ...layers.dark.mix,
    },
  };
  const areas = (sidebar || topbar)
    ? deriveAreaRules({
      sidebar,
      topbar,
      language,
      presets,
      darkSelectors: resolved.context.darkSelectors,
      rootSchemes,
      themeSchemes: {
        light: resolved.light.customProps,
        dark: resolved.dark.customProps,
      },
    })
    : { rules: [], adjustments: [] };
  const areaRules = areas.rules;
  adjustments.push(...areas.adjustments);

  const selectors = {
    light: resolved.context.lightSelectors.join(',\n'),
    dark: resolved.context.darkSelectors.join(',\n'),
  };
  let sections = brandSections(selectors, layers, areaRules);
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
      if (!repairForegrounds(caused, contrast, layers, areaRules, expression, adjustments)) break;
      sections = brandSections(selectors, layers, areaRules);
      contrast = checkWithBrand(baseCss, segmented, sections, input.preset);
      caused = contrast.failures.filter(isNew);
    }
  }
  if (caused.length > 0) {
    const label = (failure: CssContrastFailure): string =>
      failure.area
        ? `${failure.scheme} ${failure.area === 'topbar' ? 'top bar' : failure.area}`
        : failure.scheme;
    const details = caused.map((failure) =>
      failure.reason
        ? `  - [${label(failure)}] ${failure.pair}: ${failure.reason}`
        : `  - [${
          label(failure)
        }] --ns-${failure.foregroundRole} (${failure.foreground}) on --ns-${failure.backgroundRole} (${failure.background}): ${
          failure.ratio.toFixed(2)
        }:1 < ${failure.minimum}:1`
    );
    throw new Error(
      `Cannot apply the brand settings. These roles of the stylesheet cannot be verified or have no shade with enough contrast:\n${
        details.join('\n')
      }\nChange these roles in assets/tokens.css, then run the command again.`,
    );
  }

  const resolvedError = (scheme: CssTokenScheme): string | undefined => {
    const props = {
      ...resolved[scheme].customProps,
      ...layers[scheme].base,
      ...layers[scheme].oklch,
      ...layers[scheme].mix,
    };
    const c = colorReader(props, scheme)('destructive');
    return c ? hexOf(c) : undefined;
  };
  const lightError = resolvedError('light');
  const darkError = resolvedError('dark');
  const modes = SCHEMES.flatMap((scheme) => {
    const primary = solved[scheme]?.primary;
    const error = scheme === 'dark' ? darkError : lightError;
    const candidate = candidates[scheme];
    return primary && error && candidate ? [{ scheme, primary, error, candidate }] : [];
  });
  const similarErrors = modes.filter(({ primary, error }) => errorColorIsClose(primary, error)).map(
    ({ scheme }) => scheme,
  );
  const suggestedErrors = similarErrors.length ? suggestedErrorPalette(modes, errors) : undefined;
  const fontImports = resolveThemeFontImports(language, {
    light: { ...resolved.light.customProps, ...layers.light.base },
    dark: { ...resolved.dark.customProps, ...layers.dark.base },
  });

  const changedTokens = [
    ...new Set([
      ...SCHEMES.flatMap((scheme) => Object.keys(layers[scheme].base)),
      ...areaRules.flatMap((rule) => Object.keys(rule.declarations)),
    ]),
  ];
  const block = [BRAND_THEME_START_MARKER, ...sections, BRAND_THEME_END_MARKER].join('\n\n');
  const css = (changedTokens.length > 0 || areaRules.length > 0)
    ? `${baseCss.trimEnd()}\n\n${block}\n`
    : baseCss;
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
    ...(sidebar ? { sidebar } : {}),
    ...(topbar ? { topbar } : {}),
    ...(errors ? { errors } : {}),
    ...(lightError ? { lightError } : {}),
    ...(darkError ? { darkError } : {}),
    ...(similarErrors.length ? { similarErrors } : {}),
    ...(suggestedErrors ? { suggestedErrors } : {}),
    ...(input.radius ? { radius: input.radius } : {}),
    ...(corners ? { corners } : {}),
    ...(cardCorners ? { cardCorners } : {}),
    ...(buttonCorners ? { buttonCorners } : {}),
    ...(fieldCorners ? { fieldCorners } : {}),
    ...(density ? { density } : {}),
    ...(shadows ? { shadows } : {}),
    ...(borders ? { borders } : {}),
    ...(lines ? { lines } : {}),
    ...(fontStack ? { font: fontStack } : {}),
    ...(bodyFont ? { body: bodyFont.id } : {}),
    ...(headingFont ? { heading: headingFont.id } : {}),
    ...(labelFont ? { labelFont: labelFont.id } : {}),
    ...(numberFont ? { numberFont: numberFont.id } : {}),
    ...(fontImports ? { fontImports } : {}),
  };
}
