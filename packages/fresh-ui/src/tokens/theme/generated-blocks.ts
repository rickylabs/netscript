import { TOKEN_PRESETS } from '../domain/token-presets.ts';
import {
  generatedSelectorSpecificity,
  matchesGeneratedSelector,
  matchesParsedGeneratedSelector,
  parseGeneratedSelector,
} from './css-syntax.ts';
import { lineAtOffset, parseGeneratedBlock, scanAllowedPreamble } from './generated-grammar.ts';
import {
  type ActiveCssPresetContext,
  BRAND_THEME_END_MARKER,
  BRAND_THEME_START_MARKER,
  type GeneratedCssRule,
  type GeneratedCssViolation,
  MANAGED_TOKENS_END_MARKER,
  MANAGED_TOKENS_START_MARKER,
} from './theme-contract.ts';

export {
  generatedSelectorSpecificity,
  matchesGeneratedSelector,
  matchesParsedGeneratedSelector,
  parseGeneratedBlock,
  parseGeneratedSelector,
};

const PRESET_BY_ID = new Map(TOKEN_PRESETS.map((preset) => [preset.id, preset]));

/** One contiguous region of app-owned CSS outside NetScript's generated blocks. */
export interface AppCssRegion {
  readonly text: string;
  readonly startLine: number;
}

/** Result of segmenting `assets/tokens.css` into NetScript generated blocks and app regions. */
export interface SegmentedTokensCss {
  readonly generatedRules: readonly GeneratedCssRule[];
  readonly appRegions: readonly AppCssRegion[];
  readonly violations: readonly GeneratedCssViolation[];
  readonly hasManagedMarkers: boolean;
}

function locateMarkerPair(
  text: string,
  startMarker: string,
  endMarker: string,
  label: string,
): {
  readonly present: boolean;
  readonly start: number;
  readonly contentStart: number;
  readonly end: number;
  readonly afterEnd: number;
  readonly error?: GeneratedCssViolation;
} {
  const start = text.indexOf(startMarker);
  const end = text.indexOf(endMarker);
  if (start === -1 && end === -1) {
    return { present: false, start: -1, contentStart: -1, end: -1, afterEnd: -1 };
  }
  if (
    start === -1 || end === -1 || end < start ||
    text.lastIndexOf(startMarker) !== start ||
    text.lastIndexOf(endMarker) !== end
  ) {
    const offset = start !== -1 ? start : end;
    const line = lineAtOffset(text, Math.max(0, offset));
    return {
      present: true,
      start,
      contentStart: -1,
      end,
      afterEnd: -1,
      error: {
        line,
        reason: `cannot verify: malformed ${label} markers at line ${line}`,
      },
    };
  }
  return {
    present: true,
    start,
    contentStart: start + startMarker.length,
    end,
    afterEnd: end + endMarker.length,
  };
}

const MAX_SEGMENT_CACHE = 32;
const segmentCache = new Map<string, SegmentedTokensCss>();

/**
 * Segment `assets/tokens.css` strictly by NetScript markers (never CSS parsing for marked files),
 * validate the preamble before the first generated block, parse generated blocks strictly against
 * NetScript's grammar, and collect all remaining app regions for lexical conflict detection.
 */
export function segmentTokensCss(css: string): SegmentedTokensCss {
  const cached = segmentCache.get(css);
  if (cached) return cached;
  const result = segmentTokensCssUncached(css);
  if (segmentCache.size >= MAX_SEGMENT_CACHE) segmentCache.clear();
  segmentCache.set(css, result);
  return result;
}

function segmentTokensCssUncached(css: string): SegmentedTokensCss {
  const normalized = css.replaceAll('\r\n', '\n');
  const violations: GeneratedCssViolation[] = [];
  const generatedRules: GeneratedCssRule[] = [];
  const appRegions: AppCssRegion[] = [];

  const managed = locateMarkerPair(
    normalized,
    MANAGED_TOKENS_START_MARKER,
    MANAGED_TOKENS_END_MARKER,
    'managed token',
  );
  const brand = locateMarkerPair(
    normalized,
    BRAND_THEME_START_MARKER,
    BRAND_THEME_END_MARKER,
    'brand theme',
  );
  if (managed.error) violations.push(managed.error);
  if (brand.error) violations.push(brand.error);
  if (violations.length > 0) {
    return { generatedRules, appRegions, violations, hasManagedMarkers: managed.present };
  }

  let order = 0;

  if (managed.present) {
    if (brand.present && brand.start < managed.afterEnd) {
      const line = lineAtOffset(normalized, brand.start);
      violations.push({
        line,
        reason:
          `cannot verify: brand theme block must appear after ${MANAGED_TOKENS_END_MARKER} (line ${line})`,
      });
      return { generatedRules, appRegions, violations, hasManagedMarkers: true };
    }

    const preambleText = normalized.slice(0, managed.start);
    const preamble = scanAllowedPreamble(preambleText, 1);
    if (preamble.violation) {
      violations.push(preamble.violation);
    } else if (preamble.endIndex < preambleText.length) {
      const line = lineAtOffset(normalized, preamble.endIndex);
      const snippet = preambleText.slice(preamble.endIndex).trim().split('\n')[0].slice(0, 60);
      violations.push({
        line,
        reason:
          `cannot verify: unexpected content before generated token block at line ${line} ("${snippet}")`,
      });
    }

    const managedBody = normalized.slice(managed.contentStart, managed.end);
    const managedParsed = parseGeneratedBlock(
      managedBody,
      lineAtOffset(normalized, managed.contentStart),
      'strict',
      order,
    );
    generatedRules.push(...managedParsed.rules);
    violations.push(...managedParsed.violations);
    order = managedParsed.nextOrder;

    if (brand.present) {
      const between = normalized.slice(managed.afterEnd, brand.start);
      if (between.trim()) {
        appRegions.push({ text: between, startLine: lineAtOffset(normalized, managed.afterEnd) });
      }
      const brandBody = normalized.slice(brand.contentStart, brand.end);
      const brandParsed = parseGeneratedBlock(
        brandBody,
        lineAtOffset(normalized, brand.contentStart),
        'strict',
        order,
      );
      generatedRules.push(...brandParsed.rules);
      violations.push(...brandParsed.violations);
      order = brandParsed.nextOrder;

      const afterBrand = normalized.slice(brand.afterEnd);
      if (afterBrand.trim()) {
        appRegions.push({ text: afterBrand, startLine: lineAtOffset(normalized, brand.afterEnd) });
      }
    } else {
      const afterManaged = normalized.slice(managed.afterEnd);
      if (afterManaged.trim()) {
        appRegions.push({
          text: afterManaged,
          startLine: lineAtOffset(normalized, managed.afterEnd),
        });
      }
    }

    return { generatedRules, appRegions, violations, hasManagedMarkers: true };
  }

  // Pre-marker file: optional marked brand block at end; validate preamble + generated prefix.
  const preBrandText = brand.present ? normalized.slice(0, brand.start) : normalized;
  const preamble = scanAllowedPreamble(preBrandText, 1);
  if (preamble.violation) {
    violations.push(preamble.violation);
  } else if (preamble.endIndex < preBrandText.length) {
    const bodyText = preBrandText.slice(preamble.endIndex);
    const bodyStartLine = lineAtOffset(normalized, preamble.endIndex);
    const prefixParsed = parseGeneratedBlock(bodyText, bodyStartLine, 'prefix', order);
    generatedRules.push(...prefixParsed.rules);
    order = prefixParsed.nextOrder;

    if (prefixParsed.splitOffset === 0 && bodyText.trim().length > 0) {
      const snippet = bodyText.trim().split('\n')[0].slice(0, 60);
      violations.push({
        line: bodyStartLine,
        reason:
          `cannot verify: unexpected content before generated token block at line ${bodyStartLine} ("${snippet}")`,
      });
    } else if (prefixParsed.splitOffset < bodyText.length) {
      const trailing = bodyText.slice(prefixParsed.splitOffset);
      if (trailing.trim()) {
        appRegions.push({
          text: trailing,
          startLine: lineAtOffset(normalized, preamble.endIndex + prefixParsed.splitOffset),
        });
      }
    }
  }

  if (brand.present) {
    const brandBody = normalized.slice(brand.contentStart, brand.end);
    const brandParsed = parseGeneratedBlock(
      brandBody,
      lineAtOffset(normalized, brand.contentStart),
      'strict',
      order,
    );
    generatedRules.push(...brandParsed.rules);
    violations.push(...brandParsed.violations);
    order = brandParsed.nextOrder;

    const afterBrand = normalized.slice(brand.afterEnd);
    if (afterBrand.trim()) {
      appRegions.push({ text: afterBrand, startLine: lineAtOffset(normalized, brand.afterEnd) });
    }
  }

  return { generatedRules, appRegions, violations, hasManagedMarkers: false };
}

/**
 * Resolve active preset identity strictly from explicit app configuration when provided, or else
 * exclusively from the NetScript-generated block (never from app CSS).
 */
export function resolveActivePresetContext(
  generatedRules: readonly GeneratedCssRule[],
  explicitPresetId?: string,
): { readonly context: ActiveCssPresetContext; readonly violation?: GeneratedCssViolation } {
  const findSelectorsFor = (
    language: string,
    flavor?: string,
  ): { readonly lightSelectors: readonly string[]; readonly darkSelectors: readonly string[] } => {
    const defaultLight = flavor
      ? [
        ':root',
        `[data-theme='${language}'][data-flavor='${flavor}']:not([data-scheme='dark'])`,
        "[data-theme='light']",
      ]
      : [
        ':root',
        `[data-theme='${language}']:not([data-scheme='dark'])`,
        "[data-theme='light']",
      ];
    const defaultDark = flavor
      ? [
        `[data-theme='${language}'][data-flavor='${flavor}'][data-scheme='dark']`,
        "[data-theme='dark']",
        "[data-scheme='dark']:not([data-theme])",
      ]
      : [
        `[data-theme='${language}'][data-scheme='dark']`,
        "[data-theme='dark']",
        "[data-scheme='dark']:not([data-theme])",
      ];

    let lightSelectors: readonly string[] | undefined;
    let darkSelectors: readonly string[] | undefined;
    for (const rule of generatedRules) {
      if (rule.supportsLayer || rule.area) continue;
      for (const parsed of rule.parsedSelectors) {
        if (parsed.theme !== language || parsed.flavor !== flavor) continue;
        if (!lightSelectors && parsed.notSchemeDark) lightSelectors = rule.selectors;
        if (!darkSelectors && parsed.scheme === 'dark') darkSelectors = rule.selectors;
      }
    }
    return {
      lightSelectors: lightSelectors ?? defaultLight,
      darkSelectors: darkSelectors ?? defaultDark,
    };
  };

  if (explicitPresetId !== undefined) {
    const preset = PRESET_BY_ID.get(explicitPresetId);
    if (!preset) {
      return {
        context: {
          lightSelectors: [':root'],
          darkSelectors: ["[data-theme='dark']", "[data-scheme='dark']"],
        },
        violation: { line: 1, reason: `cannot verify: unknown token preset "${explicitPresetId}"` },
      };
    }
    const { lightSelectors, darkSelectors } = findSelectorsFor(preset.language, preset.flavor);
    return {
      context: { language: preset.language, flavor: preset.flavor, lightSelectors, darkSelectors },
    };
  }

  const rootPresets = new Map<
    string,
    {
      readonly language: string;
      readonly flavor?: string;
      readonly selectors: readonly string[];
      readonly line: number;
    }
  >();
  for (const rule of generatedRules) {
    if (rule.supportsLayer || rule.area) continue;
    if (!rule.parsedSelectors.some((parsed) => parsed.isRoot)) continue;
    // Within one rule, prefer an explicit flavored preset selector over its unflavored fallback alias.
    const ruleCandidates = rule.parsedSelectors.filter((parsed) =>
      Boolean(parsed.theme && parsed.theme !== 'light' && parsed.theme !== 'dark')
    );
    const chosen = ruleCandidates.find((candidate) => candidate.flavor !== undefined) ??
      ruleCandidates[0];
    if (!chosen || !chosen.theme) continue;
    const key = chosen.flavor ? `${chosen.theme}:${chosen.flavor}` : chosen.theme;
    if (!rootPresets.has(key)) {
      rootPresets.set(key, {
        language: chosen.theme,
        flavor: chosen.flavor,
        selectors: rule.selectors,
        line: rule.line,
      });
    }
  }

  if (rootPresets.size > 1) {
    const names = [...rootPresets.keys()].join(', ');
    const second = [...rootPresets.values()][1];
    return {
      context: {
        lightSelectors: [':root'],
        darkSelectors: ["[data-theme='dark']", "[data-scheme='dark']"],
      },
      violation: {
        line: second.line,
        reason:
          `cannot verify: conflicting preset roots (${names}) inside generated token block at line ${second.line}`,
      },
    };
  }

  const sole = [...rootPresets.values()][0];
  if (!sole) {
    return {
      context: {
        lightSelectors: [':root'],
        darkSelectors: ["[data-theme='dark']", "[data-scheme='dark']"],
      },
    };
  }
  const { lightSelectors, darkSelectors } = findSelectorsFor(sole.language, sole.flavor);
  return {
    context: {
      language: sole.language,
      flavor: sole.flavor,
      lightSelectors: sole.selectors.includes(':root') ? sole.selectors : lightSelectors,
      darkSelectors,
    },
  };
}
