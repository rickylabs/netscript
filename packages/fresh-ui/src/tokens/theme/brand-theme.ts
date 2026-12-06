import Color from 'npm:colorjs.io@0.5.2';
import { CONTROL_CONTRAST_MINIMUM, TEXT_CONTRAST_MINIMUM } from '../domain/contrast-contract.ts';
import {
  BRAND_RADIUS_KNOBS,
  normalizeBrandFontStack,
  parseBrandPrimaryColor,
} from './brand-inputs.ts';
import {
  hexAlphaOf,
  hexOf,
  mixOklab,
  mixWithTransparent,
  oklchCssOf,
  resolveCssColorExpression,
  sourceOver,
  toSrgb,
} from './color-math.ts';
import { resolveSegmentedSchemeTokens } from './css-cascade.ts';
import { checkSegmentedTokensCssContrast } from './css-contrast.ts';
import { lineAtOffset } from './css-syntax.ts';
import { parseGeneratedBlock, segmentTokensCss } from './generated-blocks.ts';
import {
  BRAND_RADIUS_PRESETS,
  BRAND_THEME_END_MARKER,
  BRAND_THEME_START_MARKER,
  type BrandThemeInput,
  type BrandThemeResult,
} from './theme-contract.ts';

function pickAccessibleForeground(
  fill: Color,
  lightCandidate: Color,
  darkCandidate: Color,
): { readonly color: Color; readonly isLight: boolean; readonly ratio: number } {
  const white = new Color('srgb', [1, 1, 1]);
  const deepInk = new Color('srgb', [0.07, 0.07, 0.08]);

  const lightRatio = Color.contrast(fill, lightCandidate, 'WCAG21');
  const whiteRatio = Color.contrast(fill, white, 'WCAG21');
  const bestLight = lightRatio >= TEXT_CONTRAST_MINIMUM
    ? { color: lightCandidate, ratio: lightRatio }
    : { color: white, ratio: whiteRatio };

  const darkRatio = Color.contrast(fill, darkCandidate, 'WCAG21');
  const deepRatio = Color.contrast(fill, deepInk, 'WCAG21');
  const bestDark = darkRatio >= TEXT_CONTRAST_MINIMUM
    ? { color: darkCandidate, ratio: darkRatio }
    : { color: deepInk, ratio: deepRatio };

  return bestLight.ratio >= bestDark.ratio
    ? { color: bestLight.color, isLight: true, ratio: bestLight.ratio }
    : { color: bestDark.color, isLight: false, ratio: bestDark.ratio };
}

function minContrast(color: Color, backgrounds: readonly Color[]): number {
  return Math.min(...backgrounds.map((bg) => Color.contrast(color, bg, 'WCAG21')));
}

function designDarkPrimary(
  lightPrimary: Color,
  darkSurfaces: readonly Color[],
  darkFg: Color,
  darkBg: Color,
): Color {
  const currentRing = minContrast(lightPrimary, darkSurfaces);
  const currentFg = pickAccessibleForeground(lightPrimary, darkFg, darkBg);
  if (currentRing >= CONTROL_CONTRAST_MINIMUM && currentFg.ratio >= TEXT_CONTRAST_MINIMUM) {
    return lightPrimary;
  }

  const oklch = lightPrimary.to('oklch');
  const l = Number(oklch.coords[0] ?? 0);
  const c = Number(oklch.coords[1] ?? 0);
  const h = Number.isNaN(Number(oklch.coords[2])) ? 0 : Number(oklch.coords[2]);
  if (l < 0.35) return lightPrimary;

  for (let step = 2; step <= 24; step++) {
    const candidate = toSrgb(new Color('oklch', [Math.min(0.82, l + step / 100), c * 0.94, h]));
    const ring = minContrast(candidate, darkSurfaces);
    const fg = pickAccessibleForeground(candidate, darkFg, darkBg);
    if (ring >= CONTROL_CONTRAST_MINIMUM + 0.05 && fg.ratio >= TEXT_CONTRAST_MINIMUM + 0.1) {
      return candidate;
    }
  }
  return lightPrimary;
}

function derivePrimaryText(
  primary: Color,
  scheme: 'light' | 'dark',
  surfaces: readonly Color[],
): Color | undefined {
  if (minContrast(primary, surfaces) >= TEXT_CONTRAST_MINIMUM) return undefined;
  const oklch = primary.to('oklch');
  const l = Number(oklch.coords[0] ?? 0);
  const c = Number(oklch.coords[1] ?? 0);
  const h = Number.isNaN(Number(oklch.coords[2])) ? 0 : Number(oklch.coords[2]);
  const direction = scheme === 'light' ? -1 : 1;

  for (let step = 2; step <= 60; step++) {
    const nextL = Math.max(0.12, Math.min(0.95, l + direction * (step / 100)));
    const candidate = toSrgb(new Color('oklch', [nextL, c, h]));
    if (minContrast(candidate, surfaces) >= TEXT_CONTRAST_MINIMUM + 0.1) return candidate;
  }
  return undefined;
}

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

function assignPrimarySchemeKnobs(
  params: {
    readonly base: Record<string, string>;
    readonly oklch: Record<string, string>;
    readonly mix: Record<string, string>;
    readonly primary: Color;
    readonly fgHex: string;
    readonly hover: Color;
    readonly hoverTargetVar: string;
    readonly bg: Color;
    readonly textAdjusted?: Color;
    readonly weights: {
      readonly subtle: number;
      readonly border: number;
      readonly container: number;
      readonly accentSubtle: number;
      readonly accentBorder: number;
    };
  },
): void {
  const { base, oklch, mix, primary, fgHex, hover, hoverTargetVar, bg, textAdjusted, weights } =
    params;
  const subtle = mixWithTransparent(primary, weights.subtle);
  const border = mixWithTransparent(primary, weights.border);
  const accentSubtle = mixWithTransparent(primary, weights.accentSubtle);
  const accentBorder = mixWithTransparent(primary, weights.accentBorder);
  const container = mixOklab(primary, bg, weights.container);

  Object.assign(base, {
    '--ns-primary': hexOf(primary),
    '--ns-primary-fg': fgHex,
    '--ns-primary-hover': hexOf(hover),
    '--ns-primary-subtle': hexAlphaOf(subtle),
    '--ns-primary-border': hexAlphaOf(border),
    '--ns-primary-container': hexOf(container),
    '--ns-primary-on-container': 'var(--ns-fg)',
    '--ns-primary-text': textAdjusted ? hexOf(textAdjusted) : 'var(--ns-primary)',
    '--ns-primary-stroke': 'var(--ns-ring)',
    '--ns-action-primary-bg': 'var(--ns-primary)',
    '--ns-action-primary-fg': 'var(--ns-primary-fg)',
    '--ns-action-primary-border': 'var(--ns-primary)',
    '--ns-accent': 'var(--ns-primary)',
    '--ns-accent-fg': 'var(--ns-primary-fg)',
    '--ns-accent-hover': 'var(--ns-primary-hover)',
    '--ns-accent-subtle': hexAlphaOf(accentSubtle),
    '--ns-accent-border': hexAlphaOf(accentBorder),
    '--ns-accent-text': 'var(--ns-primary-text)',
    '--ns-ring': 'var(--ns-primary)',
  });
  oklch['--ns-primary'] = oklchCssOf(primary);
  if (textAdjusted) oklch['--ns-primary-text'] = oklchCssOf(textAdjusted);
  Object.assign(mix, {
    '--ns-primary-hover': `color-mix(in oklab, var(--ns-primary) 88%, ${hoverTargetVar})`,
    '--ns-primary-subtle': `color-mix(in oklab, var(--ns-primary) ${
      Math.round(weights.subtle * 100)
    }%, transparent)`,
    '--ns-primary-border': `color-mix(in oklab, var(--ns-primary) ${
      Math.round(weights.border * 100)
    }%, transparent)`,
    '--ns-primary-container': `color-mix(in oklab, var(--ns-primary) ${
      Math.round(weights.container * 100)
    }%, var(--ns-bg))`,
    '--ns-accent-subtle': `color-mix(in oklab, var(--ns-accent) ${
      Math.round(weights.accentSubtle * 100)
    }%, transparent)`,
    '--ns-accent-border': `color-mix(in oklab, var(--ns-accent) ${
      Math.round(weights.accentBorder * 100)
    }%, transparent)`,
  });
}

function formatBlock(selector: string, declarations: Readonly<Record<string, string>>): string {
  const lines = Object.entries(declarations).map(([prop, value]) => `  ${prop}: ${value};`);
  return `${selector} {\n${lines.join('\n')}\n}`;
}

/**
 * Rewrite only the brand knobs (`--primary`, `--radius`, `--font`) in an app's `assets/tokens.css`.
 *
 * Derives tints, borders, hovers, accent, and focus ring using OKLab `color-mix(in oklab, ...)`
 * rules with computed sRGB fallbacks, validates Light and Dark contrast against the full
 * stylesheet using the same evaluator as `tokens check`, refuses any newly failing pair with a
 * clear diagnostic, preserves original line endings, and leaves every other token untouched.
 */
export function generateBrandTheme(input: BrandThemeInput): BrandThemeResult {
  if (input.primary === undefined && input.radius === undefined && input.font === undefined) {
    throw new Error(
      'Specify at least one brand option: --primary <color>, --radius <sharp|default|soft>, or --font <family>.',
    );
  }
  if (input.radius !== undefined && !BRAND_RADIUS_PRESETS.includes(input.radius)) {
    throw new Error(
      `Invalid --radius "${input.radius}": expected one of ${BRAND_RADIUS_PRESETS.join(', ')}.`,
    );
  }
  const fontStack = input.font !== undefined ? normalizeBrandFontStack(input.font) : undefined;
  const primaryColor = input.primary !== undefined
    ? parseBrandPrimaryColor(input.primary)
    : undefined;

  const eol = input.existingCss.includes('\r\n') ? '\r\n' : '\n';
  const { withoutBrand: baseCss } = extractBrandThemeBlock(input.existingCss);
  const segmentedBase = segmentTokensCss(baseCss);
  const resolved = resolveSegmentedSchemeTokens(segmentedBase, input.preset);
  if (resolved.violation) {
    throw new Error(resolved.violation.reason);
  }
  const failureBaselineKey = (
    failure: { readonly scheme: string; readonly pair: string; readonly reason?: string },
  ): string => {
    if (failure.pair.endsWith('/app-css') && failure.reason) {
      return `app/${failure.pair}/${failure.reason.replace(/at line \d+/g, 'at line ?')}`;
    }
    return `${failure.scheme}/${failure.pair}`;
  };
  const baselineAppConflictKeys = segmentedBase.appRegions.length > 0
    ? new Set(
      checkSegmentedTokensCssContrast(segmentedBase, { preset: input.preset }).failures
        .filter((failure) => failure.pair.endsWith('/app-css'))
        .map(failureBaselineKey),
    )
    : new Set<string>();

  const schemeColor = (scheme: 'light' | 'dark', role: string, fallback: Color): Color => {
    const map = resolved[scheme];
    return resolveCssColorExpression(map.nsTokens[role] ?? '', map.customProps, scheme) ?? fallback;
  };
  const optionalSchemeColor = (scheme: 'light' | 'dark', role: string): Color | undefined => {
    const map = resolved[scheme];
    const expr = map.nsTokens[role];
    return expr ? resolveCssColorExpression(expr, map.customProps, scheme) : undefined;
  };

  const fallbackWhite = new Color('srgb', [1, 1, 1]);
  const fallbackBlack = new Color('srgb', [0.09, 0.09, 0.1]);
  const lightBg = schemeColor('light', 'bg', fallbackWhite);
  const lightSurface = schemeColor('light', 'surface', lightBg);
  const lightCard = schemeColor('light', 'card', lightBg);
  const lightMuted = optionalSchemeColor('light', 'muted');
  const lightFg = schemeColor('light', 'fg', fallbackBlack);

  const darkBg = schemeColor('dark', 'bg', fallbackBlack);
  const darkSurface = schemeColor('dark', 'surface', darkBg);
  const darkCard = schemeColor('dark', 'card', darkBg);
  const darkMuted = optionalSchemeColor('dark', 'muted');
  const darkFg = schemeColor('dark', 'fg', fallbackWhite);

  const lightBase: Record<string, string> = {};
  const lightOklch: Record<string, string> = {};
  const lightMix: Record<string, string> = {};
  const darkBase: Record<string, string> = {};
  const darkOklch: Record<string, string> = {};
  const darkMix: Record<string, string> = {};

  let lightPrimaryHex: string | undefined;
  let darkPrimaryHex: string | undefined;
  let lightPrimaryFgHex: string | undefined;
  let darkPrimaryFgHex: string | undefined;

  if (primaryColor) {
    const lightSurfaces = [lightBg, lightSurface, lightCard];
    const darkSurfaces = [darkBg, darkSurface, darkCard];

    const lightPrimary = primaryColor;
    const darkPrimary = designDarkPrimary(lightPrimary, darkSurfaces, darkFg, darkBg);

    const lightFgPick = pickAccessibleForeground(lightPrimary, lightBg, lightFg);
    const darkFgPick = pickAccessibleForeground(darkPrimary, darkFg, darkBg);

    lightPrimaryHex = hexOf(lightPrimary);
    darkPrimaryHex = hexOf(darkPrimary);
    lightPrimaryFgHex = hexOf(lightFgPick.color);
    darkPrimaryFgHex = hexOf(darkFgPick.color);

    const lightHoverTargetVar = lightFgPick.isLight ? 'var(--ns-fg)' : 'var(--ns-bg)';
    const lightHoverTargetColor = lightFgPick.isLight ? lightFg : lightBg;
    const lightHover = mixOklab(lightPrimary, lightHoverTargetColor, 0.88);

    const darkHoverTargetVar = darkFgPick.isLight ? 'var(--ns-bg)' : 'var(--ns-fg)';
    const darkHoverTargetColor = darkFgPick.isLight ? darkBg : darkFg;
    const darkHover = mixOklab(darkPrimary, darkHoverTargetColor, 0.88);

    const lightSubtle = mixWithTransparent(lightPrimary, 0.1);
    const darkSubtle = mixWithTransparent(darkPrimary, 0.14);

    const lightTextSurfaces = [
      ...lightSurfaces,
      sourceOver(lightSubtle, lightBg),
      ...(lightMuted ? [sourceOver(lightMuted, lightBg)] : []),
    ];
    const darkTextSurfaces = [
      ...darkSurfaces,
      sourceOver(darkSubtle, darkBg),
      ...(darkMuted ? [sourceOver(darkMuted, darkBg)] : []),
    ];
    const lightTextAdjusted = derivePrimaryText(lightPrimary, 'light', lightTextSurfaces);
    const darkTextAdjusted = derivePrimaryText(darkPrimary, 'dark', darkTextSurfaces);

    assignPrimarySchemeKnobs({
      base: lightBase,
      oklch: lightOklch,
      mix: lightMix,
      primary: lightPrimary,
      fgHex: lightPrimaryFgHex,
      hover: lightHover,
      hoverTargetVar: lightHoverTargetVar,
      bg: lightBg,
      textAdjusted: lightTextAdjusted,
      weights: {
        subtle: 0.1,
        border: 0.25,
        container: 0.12,
        accentSubtle: 0.08,
        accentBorder: 0.18,
      },
    });
    assignPrimarySchemeKnobs({
      base: darkBase,
      oklch: darkOklch,
      mix: darkMix,
      primary: darkPrimary,
      fgHex: darkPrimaryFgHex,
      hover: darkHover,
      hoverTargetVar: darkHoverTargetVar,
      bg: darkBg,
      textAdjusted: darkTextAdjusted,
      weights: {
        subtle: 0.14,
        border: 0.28,
        container: 0.16,
        accentSubtle: 0.12,
        accentBorder: 0.24,
      },
    });
  }

  if (input.radius) {
    Object.assign(lightBase, BRAND_RADIUS_KNOBS[input.radius]);
    Object.assign(darkBase, BRAND_RADIUS_KNOBS[input.radius]);
  }

  if (fontStack) {
    const fontKnobs = {
      '--ns-font-sans': fontStack,
      '--ns-font-heading': 'var(--ns-font-sans)',
      '--ns-font-label': 'var(--ns-font-sans)',
      '--ns-font-kpi': 'var(--ns-font-sans)',
    };
    Object.assign(lightBase, fontKnobs);
    Object.assign(darkBase, fontKnobs);
  }

  const lightSelector = resolved.context.lightSelectors.join(',\n');
  const darkSelector = resolved.context.darkSelectors.join(',\n');
  const sections: string[] = [
    BRAND_THEME_START_MARKER,
    formatBlock(lightSelector, lightBase),
    formatBlock(darkSelector, darkBase),
  ];

  if (Object.keys(lightOklch).length > 0 || Object.keys(darkOklch).length > 0) {
    const inner = [
      Object.keys(lightOklch).length > 0 ? formatBlock(lightSelector, lightOklch) : '',
      Object.keys(darkOklch).length > 0 ? formatBlock(darkSelector, darkOklch) : '',
    ].filter(Boolean).join('\n\n');
    sections.push(`@supports (color: oklch(50% 0.1 120)) {\n${inner}\n}`);
  }
  if (Object.keys(lightMix).length > 0 || Object.keys(darkMix).length > 0) {
    const inner = [
      Object.keys(lightMix).length > 0 ? formatBlock(lightSelector, lightMix) : '',
      Object.keys(darkMix).length > 0 ? formatBlock(darkSelector, darkMix) : '',
    ].filter(Boolean).join('\n\n');
    sections.push(
      `@supports (color: oklch(50% 0.1 120)) and (color: color-mix(in oklab, red, blue)) {\n${inner}\n}`,
    );
  }
  sections.push(BRAND_THEME_END_MARKER);

  const trimmedBase = baseCss.trimEnd();
  const nextCssLf = `${trimmedBase}\n\n${sections.join('\n\n')}\n`;
  const brandInner = `\n\n${sections.slice(1, -1).join('\n\n')}\n\n`;
  const brandContentStartLine = lineAtOffset(trimmedBase, trimmedBase.length) + 2;
  const nextOrder = (segmentedBase.generatedRules.at(-1)?.order ?? -1) + 1;
  const brandParsed = parseGeneratedBlock(brandInner, brandContentStartLine, 'strict', nextOrder);
  const contrast = checkSegmentedTokensCssContrast(
    {
      generatedRules: [...segmentedBase.generatedRules, ...brandParsed.rules],
      appRegions: segmentedBase.appRegions,
      violations: [...segmentedBase.violations, ...brandParsed.violations],
      hasManagedMarkers: segmentedBase.hasManagedMarkers,
    },
    { preset: input.preset },
  );

  // Pre-existing app-region conflicts are reported but do not block the write; any failing
  // generated-block pair or newly introduced app-region conflict refuses with no writes.
  const newFailures = contrast.failures.filter((failure) => {
    if (failure.pair.endsWith('/app-css')) {
      return !baselineAppConflictKeys.has(failureBaselineKey(failure));
    }
    return true;
  });
  if (newFailures.length > 0) {
    const details = newFailures.map((failure) =>
      failure.reason
        ? `  - [${failure.scheme}] ${failure.pair}: ${failure.reason}`
        : `  - [${failure.scheme}] --ns-${failure.foregroundRole} (${failure.foreground}) on --ns-${failure.backgroundRole} (${failure.background}): ${
          failure.ratio.toFixed(2)
        }:1 < ${failure.minimum}:1`
    );
    const label = input.primary !== undefined
      ? `Unsafe --primary color "${input.primary}"`
      : 'Unsafe brand theme';
    throw new Error(
      `${label}: failed WCAG AA contrast requirements:\n${
        details.join('\n')
      }\nChoose an opaque color that clears >= 4.5:1 text contrast and >= 3:1 focus ring contrast against both Light and Dark surfaces.`,
    );
  }

  const changedTokens = [...new Set([...Object.keys(lightBase), ...Object.keys(darkBase)])];
  const nextCss = eol === '\r\n' ? nextCssLf.replaceAll('\n', '\r\n') : nextCssLf;

  return {
    css: nextCss,
    changedTokens,
    contrast,
    ...(lightPrimaryHex ? { lightPrimary: lightPrimaryHex } : {}),
    ...(darkPrimaryHex ? { darkPrimary: darkPrimaryHex } : {}),
    ...(lightPrimaryFgHex ? { lightPrimaryFg: lightPrimaryFgHex } : {}),
    ...(darkPrimaryFgHex ? { darkPrimaryFg: darkPrimaryFgHex } : {}),
    ...(input.radius ? { radius: input.radius } : {}),
    ...(fontStack ? { font: fontStack } : {}),
  };
}
