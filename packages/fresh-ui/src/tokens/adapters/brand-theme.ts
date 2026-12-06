import Color from 'npm:colorjs.io@0.5.2';
import {
  BRAND_RADIUS_PRESETS,
  BRAND_THEME_END_MARKER,
  BRAND_THEME_START_MARKER,
  type BrandRadiusPreset,
  type BrandThemeInput,
  type BrandThemeResult,
} from '../domain/css-contrast-contract.ts';
import { CONTROL_CONTRAST_MINIMUM, TEXT_CONTRAST_MINIMUM } from '../domain/contrast-contract.ts';
import {
  checkTokensCssContrast,
  resolveCssColorExpression,
  resolveCssSchemeTokens,
} from './css-token-contrast.ts';

const RADIUS_KNOBS: Readonly<Record<BrandRadiusPreset, Readonly<Record<string, string>>>> = {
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

function toSrgb(color: Color): Color {
  const srgb = color.to('srgb');
  srgb.toGamut({ space: 'srgb', method: 'css' });
  return srgb;
}

function hexOf(color: Color): string {
  return toSrgb(color).toString({ format: 'hex', collapse: false });
}

function hexAlphaOf(color: Color): string {
  const srgb = toSrgb(color);
  const alpha = Number(srgb.alpha);
  const solid = srgb.clone();
  solid.alpha = 1;
  const base = solid.toString({ format: 'hex', collapse: false });
  if (alpha >= 1) return base;
  return base + Math.round(Math.max(0, Math.min(1, alpha)) * 255).toString(16).padStart(2, '0');
}

function oklchCssOf(color: Color): string {
  const oklch = color.to('oklch');
  const round = (n: number): string => Number.isNaN(n) ? 'none' : String(Math.round(n * 1e6) / 1e6);
  const l = Number(oklch.coords[0] ?? 0);
  const c = Number(oklch.coords[1] ?? 0);
  const h = Number(oklch.coords[2] ?? 0);
  const alpha = Number(oklch.alpha);
  return `oklch(${round(l * 100)}% ${round(c)} ${round(h)}${
    alpha < 1 ? ` / ${round(alpha)}` : ''
  })`;
}

function mixOklab(left: Color, right: Color, leftWeight: number): Color {
  return toSrgb(left.range(right, { space: 'oklab', premultiplied: true })(1 - leftWeight));
}

function mixWithTransparent(color: Color, weight: number): Color {
  const srgb = toSrgb(color).clone();
  srgb.alpha = weight;
  return srgb;
}

function sourceOver(foreground: Color, background: Color): Color {
  const alpha = Number(foreground.alpha);
  const solid = foreground.clone();
  solid.alpha = 1;
  return background.range(solid, { space: 'srgb', premultiplied: true })(alpha).to('srgb');
}

function parsePrimaryColor(raw: string): Color {
  const trimmed = raw.trim();
  if (
    !trimmed ||
    /^(?:var\(|inherit|initial|unset|revert|currentcolor|transparent)/i.test(trimmed)
  ) {
    throw new Error(
      `Invalid --primary color "${raw}": supply a concrete opaque CSS color (for example #2563eb or oklch(55% 0.19 260)).`,
    );
  }
  let parsed: Color;
  try {
    parsed = new Color(trimmed);
  } catch {
    throw new Error(
      `Invalid --primary color "${raw}": could not parse as a CSS color (for example #2563eb or oklch(55% 0.19 260)).`,
    );
  }
  if (!Number.isFinite(Number(parsed.alpha)) || Number(parsed.alpha) < 1) {
    throw new Error(
      `Unsafe --primary color "${raw}": primary color must be opaque (alpha = 1) so button labels and focus rings remain legible.`,
    );
  }
  return toSrgb(parsed);
}

function normalizeFontStack(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || /[;{}\r\n]|\/\*|\*\/|url\s*\(/i.test(trimmed)) {
    throw new Error(
      `Invalid --font value "${raw}": supply a font family name or comma-separated CSS font stack without CSS syntax characters.`,
    );
  }
  const parts = trimmed
    .split(',')
    .map((part) => part.trim().replace(/^['"]|['"]$/g, '').trim())
    .filter(Boolean);
  if (parts.length === 0) {
    throw new Error(`Invalid --font value "${raw}": font family cannot be empty.`);
  }
  const formatted = parts.map((family) =>
    GENERIC_FONT_KEYWORDS.has(family.toLowerCase()) ? family : `'${family.replaceAll("'", "\\'")}'`
  );
  const hasGeneric = parts.some((family) => GENERIC_FONT_KEYWORDS.has(family.toLowerCase()));
  if (!hasGeneric) {
    formatted.push('system-ui', '-apple-system', 'sans-serif');
  }
  return formatted.join(', ');
}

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

/**
 * Designed dark-mode elevation: preserve hue while gently lifting chromatic mid-dark brand colors
 * just enough to clear dark-surface non-text (3:1) and label (4.5:1) thresholds. Never inverts
 * near-black (`L < 0.35`) into light gray, so unsafe near-black inputs are still refused.
 */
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

/** Derive an accessible `--ns-primary-text` shade on the same OKLCH hue for bg/surface/subtle. */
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

/** Remove an existing delimited brand-theme block so re-runs are cleanly idempotent. */
export function stripBrandThemeBlock(css: string): string {
  const start = css.indexOf(BRAND_THEME_START_MARKER);
  if (start < 0) return css;
  const end = css.indexOf(BRAND_THEME_END_MARKER, start);
  if (end < 0) {
    throw new Error(
      `Malformed brand theme block in assets/tokens.css: found ${BRAND_THEME_START_MARKER} without matching ${BRAND_THEME_END_MARKER}.`,
    );
  }
  const before = css.slice(0, start).replace(/\n+$/, '');
  const after = css.slice(end + BRAND_THEME_END_MARKER.length).replace(/^\n+/, '');
  return after ? `${before}\n\n${after}` : `${before}\n`;
}

function formatBlock(selector: string, declarations: Readonly<Record<string, string>>): string {
  const lines = Object.entries(declarations).map(([prop, value]) => `  ${prop}: ${value};`);
  return `${selector} {\n${lines.join('\n')}\n}`;
}

/**
 * Rewrite only the brand knobs (`--primary`, `--radius`, `--font`) in an app's `assets/tokens.css`.
 *
 * Reuses the #2408 `color-mix(in oklab, ...)` derivations for tints, borders, hovers, accent, and
 * ring with computed sRGB fallbacks, validates Light and Dark contrast (>= 4.5:1 text, >= 3:1
 * focus ring against both backgrounds), refuses unsafe colors with a clear diagnostic, and leaves
 * every other token untouched.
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
  const fontStack = input.font !== undefined ? normalizeFontStack(input.font) : undefined;
  const primaryColor = input.primary !== undefined ? parsePrimaryColor(input.primary) : undefined;

  const baseCss = stripBrandThemeBlock(input.existingCss);
  const resolved = resolveCssSchemeTokens(baseCss);

  const schemeColor = (scheme: 'light' | 'dark', role: string, fallback: Color): Color =>
    resolveCssColorExpression(resolved[scheme][role] ?? '', resolved[scheme]) ?? fallback;

  const fallbackWhite = new Color('srgb', [1, 1, 1]);
  const fallbackBlack = new Color('srgb', [0.09, 0.09, 0.1]);
  const lightBg = schemeColor('light', 'bg', fallbackWhite);
  const lightSurface = schemeColor('light', 'surface', lightBg);
  const lightCard = schemeColor('light', 'card', lightBg);
  const lightFg = schemeColor('light', 'fg', fallbackBlack);

  const darkBg = schemeColor('dark', 'bg', fallbackBlack);
  const darkSurface = schemeColor('dark', 'surface', darkBg);
  const darkCard = schemeColor('dark', 'card', darkBg);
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

    // Light hover: move away from foreground ink so hover stays >= 4.5:1.
    const lightHoverTargetVar = lightFgPick.isLight ? 'var(--ns-fg)' : 'var(--ns-bg)';
    const lightHoverTargetColor = lightFgPick.isLight ? lightFg : lightBg;
    const lightHover = mixOklab(lightPrimary, lightHoverTargetColor, 0.88);

    // Dark hover: move away from foreground ink so hover stays >= 4.5:1.
    const darkHoverTargetVar = darkFgPick.isLight ? 'var(--ns-bg)' : 'var(--ns-fg)';
    const darkHoverTargetColor = darkFgPick.isLight ? darkBg : darkFg;
    const darkHover = mixOklab(darkPrimary, darkHoverTargetColor, 0.88);

    const lightSubtle = mixWithTransparent(lightPrimary, 0.1);
    const lightBorder = mixWithTransparent(lightPrimary, 0.25);
    const lightAccentSubtle = mixWithTransparent(lightPrimary, 0.08);
    const lightAccentBorder = mixWithTransparent(lightPrimary, 0.18);
    const lightContainer = mixOklab(lightPrimary, lightBg, 0.12);

    const darkSubtle = mixWithTransparent(darkPrimary, 0.14);
    const darkBorder = mixWithTransparent(darkPrimary, 0.28);
    const darkAccentSubtle = mixWithTransparent(darkPrimary, 0.12);
    const darkAccentBorder = mixWithTransparent(darkPrimary, 0.24);
    const darkContainer = mixOklab(darkPrimary, darkBg, 0.16);

    const lightTextAdjusted = derivePrimaryText(lightPrimary, 'light', [
      ...lightSurfaces,
      sourceOver(lightSubtle, lightBg),
    ]);
    const darkTextAdjusted = derivePrimaryText(darkPrimary, 'dark', [
      ...darkSurfaces,
      sourceOver(darkSubtle, darkBg),
    ]);

    Object.assign(lightBase, {
      '--ns-primary': lightPrimaryHex,
      '--ns-primary-fg': lightPrimaryFgHex,
      '--ns-primary-hover': hexOf(lightHover),
      '--ns-primary-subtle': hexAlphaOf(lightSubtle),
      '--ns-primary-border': hexAlphaOf(lightBorder),
      '--ns-primary-container': hexOf(lightContainer),
      '--ns-primary-on-container': 'var(--ns-fg)',
      '--ns-primary-text': lightTextAdjusted ? hexOf(lightTextAdjusted) : 'var(--ns-primary)',
      '--ns-primary-stroke': 'var(--ns-ring)',
      '--ns-action-primary-bg': 'var(--ns-primary)',
      '--ns-action-primary-fg': 'var(--ns-primary-fg)',
      '--ns-action-primary-border': 'var(--ns-primary)',
      '--ns-accent': 'var(--ns-primary)',
      '--ns-accent-fg': 'var(--ns-primary-fg)',
      '--ns-accent-hover': 'var(--ns-primary-hover)',
      '--ns-accent-subtle': hexAlphaOf(lightAccentSubtle),
      '--ns-accent-border': hexAlphaOf(lightAccentBorder),
      '--ns-accent-text': 'var(--ns-primary-text)',
      '--ns-ring': 'var(--ns-primary)',
    });
    lightOklch['--ns-primary'] = oklchCssOf(lightPrimary);
    if (lightTextAdjusted) lightOklch['--ns-primary-text'] = oklchCssOf(lightTextAdjusted);
    Object.assign(lightMix, {
      '--ns-primary-hover': `color-mix(in oklab, var(--ns-primary) 88%, ${lightHoverTargetVar})`,
      '--ns-primary-subtle': 'color-mix(in oklab, var(--ns-primary) 10%, transparent)',
      '--ns-primary-border': 'color-mix(in oklab, var(--ns-primary) 25%, transparent)',
      '--ns-primary-container': 'color-mix(in oklab, var(--ns-primary) 12%, var(--ns-bg))',
      '--ns-accent-subtle': 'color-mix(in oklab, var(--ns-accent) 8%, transparent)',
      '--ns-accent-border': 'color-mix(in oklab, var(--ns-accent) 18%, transparent)',
    });

    Object.assign(darkBase, {
      '--ns-primary': darkPrimaryHex,
      '--ns-primary-fg': darkPrimaryFgHex,
      '--ns-primary-hover': hexOf(darkHover),
      '--ns-primary-subtle': hexAlphaOf(darkSubtle),
      '--ns-primary-border': hexAlphaOf(darkBorder),
      '--ns-primary-container': hexOf(darkContainer),
      '--ns-primary-on-container': 'var(--ns-fg)',
      '--ns-primary-text': darkTextAdjusted ? hexOf(darkTextAdjusted) : 'var(--ns-primary)',
      '--ns-primary-stroke': 'var(--ns-ring)',
      '--ns-action-primary-bg': 'var(--ns-primary)',
      '--ns-action-primary-fg': 'var(--ns-primary-fg)',
      '--ns-action-primary-border': 'var(--ns-primary)',
      '--ns-accent': 'var(--ns-primary)',
      '--ns-accent-fg': 'var(--ns-primary-fg)',
      '--ns-accent-hover': 'var(--ns-primary-hover)',
      '--ns-accent-subtle': hexAlphaOf(darkAccentSubtle),
      '--ns-accent-border': hexAlphaOf(darkAccentBorder),
      '--ns-accent-text': 'var(--ns-primary-text)',
      '--ns-ring': 'var(--ns-primary)',
    });
    darkOklch['--ns-primary'] = oklchCssOf(darkPrimary);
    if (darkTextAdjusted) darkOklch['--ns-primary-text'] = oklchCssOf(darkTextAdjusted);
    Object.assign(darkMix, {
      '--ns-primary-hover': `color-mix(in oklab, var(--ns-primary) 88%, ${darkHoverTargetVar})`,
      '--ns-primary-subtle': 'color-mix(in oklab, var(--ns-primary) 14%, transparent)',
      '--ns-primary-border': 'color-mix(in oklab, var(--ns-primary) 28%, transparent)',
      '--ns-primary-container': 'color-mix(in oklab, var(--ns-primary) 16%, var(--ns-bg))',
      '--ns-accent-subtle': 'color-mix(in oklab, var(--ns-accent) 12%, transparent)',
      '--ns-accent-border': 'color-mix(in oklab, var(--ns-accent) 24%, transparent)',
    });
  }

  if (input.radius) {
    Object.assign(lightBase, RADIUS_KNOBS[input.radius]);
    Object.assign(darkBase, RADIUS_KNOBS[input.radius]);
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

  const nextCss = `${baseCss.trimEnd()}\n\n${sections.join('\n\n')}\n`;
  const contrast = checkTokensCssContrast(nextCss);

  if (primaryColor) {
    const brandRoles = new Set([
      'primary-fg',
      'accent-fg',
      'action-primary-fg',
      'ring',
    ]);
    const brandFailures = contrast.failures.filter((failure) =>
      brandRoles.has(failure.foregroundRole)
    );
    if (brandFailures.length > 0) {
      const details = brandFailures.map((failure) =>
        `  - [${failure.scheme}] --ns-${failure.foregroundRole} (${failure.foreground}) on --ns-${failure.backgroundRole} (${failure.background}): ${
          failure.ratio.toFixed(2)
        }:1 < ${failure.minimum}:1`
      );
      throw new Error(
        `Unsafe --primary color "${input.primary}": failed WCAG AA contrast requirements:\n${
          details.join('\n')
        }\nChoose a mid-dark saturated color that clears >= 4.5:1 text contrast and >= 3:1 focus ring contrast against both Light and Dark surfaces (for example #2563eb, #4f46e5, or #0f766e).`,
      );
    }
  }

  const changedTokens = [...new Set([...Object.keys(lightBase), ...Object.keys(darkBase)])];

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
