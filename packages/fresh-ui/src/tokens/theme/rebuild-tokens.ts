import { extractBrandThemeBlock } from './brand-theme.ts';
import { resolveSegmentedSchemeTokens } from './css-cascade.ts';
import { resolveThemeFontImports } from './font-roles.ts';
import { densityOfBlock } from './shape-roles.ts';
import {
  matchesGeneratedSelector,
  parseGeneratedBlock,
  resolveActivePresetContext,
  segmentTokensCss,
} from './generated-blocks.ts';
import {
  BRAND_THEME_END_MARKER,
  BRAND_THEME_START_MARKER,
  MANAGED_TOKENS_END_MARKER,
  MANAGED_TOKENS_START_MARKER,
  type RebuiltTokensPreserveResult,
} from './theme-contract.ts';

function applyEol(text: string, eol: '\n' | '\r\n'): string {
  return eol === '\r\n' ? text.replaceAll('\n', '\r\n') : text;
}

function stripBrandMarkers(brandSection: string): string {
  return brandSection
    .replace(BRAND_THEME_START_MARKER, '')
    .replace(BRAND_THEME_END_MARKER, '')
    .trim();
}

/**
 * The rules of a brand block and the preset that they belong to. Rules for the sidebar or the top bar
 * alone can start at `:root` and name no preset. Those belong to the preset of their stylesheet.
 */
function brandBlockTarget(brandSection: string, existingCss: string) {
  const rules = parseGeneratedBlock(stripBrandMarkers(brandSection), 1, 'strict').rules
    .filter((rule) => !rule.supportsLayer);
  const areasOnly = rules.length > 0 && rules.every((rule) => rule.area);
  const { context } = resolveActivePresetContext(
    areasOnly ? segmentTokensCss(existingCss).generatedRules : rules,
  );
  return { rules, areasOnly, context };
}

function brandBlockMatchesRebuiltPreset(
  brandSection: string,
  existingCss: string,
  rebuiltCss: string,
): boolean {
  const rebuiltRules = parseGeneratedBlock(rebuiltCss, 1, 'prefix').rules;
  const rebuiltContext = resolveActivePresetContext(rebuiltRules).context;
  const { rules, areasOnly, context } = brandBlockTarget(brandSection, existingCss);
  if (
    rules.length === 0 ||
    context.language !== rebuiltContext.language ||
    context.flavor !== rebuiltContext.flavor
  ) {
    return false;
  }
  if (areasOnly) return true;

  const darkAttrs = rebuiltContext.language
    ? {
      theme: rebuiltContext.language,
      flavor: rebuiltContext.flavor,
      scheme: 'dark' as const,
    }
    : { theme: 'dark', flavor: undefined, scheme: 'dark' as const };

  return rules.some((rule) =>
    rule.selectors.some((selector) =>
      selector !== ':root' && matchesGeneratedSelector(selector, darkAttrs)
    )
  );
}

function describeBrandPresetTarget(brandSection: string, existingCss: string): string {
  const { context } = brandBlockTarget(brandSection, existingCss);
  if (!context.language) return 'legacy';
  return context.flavor ? `${context.language}-${context.flavor}` : context.language;
}

function describePresetTarget(css: string): string {
  const ctx = resolveActivePresetContext(parseGeneratedBlock(css, 1, 'prefix').rules).context;
  if (!ctx.language) return 'legacy';
  return ctx.flavor ? `${ctx.language}-${ctx.flavor}` : ctx.language;
}

/**
 * What the metadata of the app needs from its own block: the density, and the addresses of the
 * fonts together with the font roles of the new theme.
 */
function brandMetadata(
  css: string,
  brandSection: string,
): Pick<RebuiltTokensPreserveResult, 'fontImports' | 'density'> {
  const density = densityOfBlock(brandSection);
  const { context, light, dark } = resolveSegmentedSchemeTokens(segmentTokensCss(css));
  const fontImports = resolveThemeFontImports(context.language, {
    light: light.customProps,
    dark: dark.customProps,
  });
  return { ...(fontImports ? { fontImports } : {}), ...(density ? { density } : {}) };
}

/**
 * Preserve an existing `ui:theme` brand block and any app-owned CSS outside the delimited
 * managed token block when `tokens build`, `ui:apply --preset`, or `ui:init --preset` rebuilds
 * `assets/tokens.css`.
 *
 * Returns `{ ok: false, reason }` without mutating anything when markers are malformed or when
 * an existing brand block targets a different preset than `rebuiltCss`.
 */
export function preserveRebuiltTokensCss(
  existingCss: string,
  rebuiltCss: string,
): RebuiltTokensPreserveResult {
  const eol: '\n' | '\r\n' = existingCss.includes('\r\n') ? '\r\n' : '\n';
  const normalizedExisting = existingCss.replaceAll('\r\n', '\n');
  const rebuiltInner = rebuiltCss.replaceAll('\r\n', '\n').trimEnd();

  const hasManagedStart = normalizedExisting.includes(MANAGED_TOKENS_START_MARKER);
  const hasManagedEnd = normalizedExisting.includes(MANAGED_TOKENS_END_MARKER);
  const hasBrandStart = normalizedExisting.includes(BRAND_THEME_START_MARKER);
  const hasBrandEnd = normalizedExisting.includes(BRAND_THEME_END_MARKER);

  if (!hasManagedStart && !hasManagedEnd && !hasBrandStart && !hasBrandEnd) {
    return {
      ok: true,
      css: applyEol(`${rebuiltInner}\n`, eol),
      preserved: false,
    };
  }

  let brandSection = '';
  if (hasBrandStart || hasBrandEnd) {
    try {
      brandSection = extractBrandThemeBlock(normalizedExisting).brandSection;
    } catch (error) {
      return {
        ok: false,
        preserved: false,
        reason: error instanceof Error ? error.message : String(error),
      };
    }
    if (
      brandSection &&
      !brandBlockMatchesRebuiltPreset(brandSection, normalizedExisting, rebuiltInner)
    ) {
      const fromPreset = describeBrandPresetTarget(brandSection, normalizedExisting);
      const toPreset = describePresetTarget(rebuiltInner);
      return {
        ok: false,
        preserved: false,
        reason:
          `Cannot preserve existing ui:theme brand block (scoped to "${fromPreset}") when rebuilding assets/tokens.css for "${toPreset}".`,
      };
    }
  }

  if (hasManagedStart || hasManagedEnd) {
    const start = normalizedExisting.indexOf(MANAGED_TOKENS_START_MARKER);
    const end = normalizedExisting.indexOf(MANAGED_TOKENS_END_MARKER);
    if (
      start === -1 || end === -1 || end < start ||
      normalizedExisting.lastIndexOf(MANAGED_TOKENS_START_MARKER) !== start ||
      normalizedExisting.lastIndexOf(MANAGED_TOKENS_END_MARKER) !== end
    ) {
      return {
        ok: false,
        preserved: false,
        reason:
          `Malformed managed token markers in assets/tokens.css; expected matching "${MANAGED_TOKENS_START_MARKER}" and "${MANAGED_TOKENS_END_MARKER}".`,
      };
    }

    const before = normalizedExisting.slice(0, start);
    const after = normalizedExisting.slice(end + MANAGED_TOKENS_END_MARKER.length);
    const managedBlock =
      `${MANAGED_TOKENS_START_MARKER}\n${rebuiltInner}\n${MANAGED_TOKENS_END_MARKER}`;
    const brandInsideManaged = brandSection.length > 0 &&
      !before.includes(BRAND_THEME_START_MARKER) &&
      !after.includes(BRAND_THEME_START_MARKER);
    const trailing = brandInsideManaged
      ? (after.trim().length > 0
        ? `${after.trimEnd()}\n\n${brandSection}\n`
        : `\n\n${brandSection}\n`)
      : (after.length > 0 ? after : '\n');
    const nextLf = `${before}${managedBlock}${trailing}`;
    return {
      ok: true,
      css: applyEol(nextLf, eol),
      preserved: true,
      ...(brandSection ? brandMetadata(nextLf, brandSection) : {}),
    };
  }

  // No managed markers, valid matching brand block -> re-append brand block cleanly.
  const nextLf = `${rebuiltInner}\n\n${brandSection}\n`;
  return {
    ok: true,
    css: applyEol(nextLf, eol),
    preserved: true,
    ...brandMetadata(nextLf, brandSection),
  };
}
