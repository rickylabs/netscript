import { legacy } from '../assets/legacy.generated.ts';
import { extractBrandThemeBlock } from './brand-theme.ts';
import { normalizeCssDeclarationValue, resolveUpstreamTargetValues } from './css-cascade.ts';
import { normalizeSelector, parseCssDeclarations, parseTopLevelCssBlocks } from './css-syntax.ts';
import { parseGeneratedBlock, resolveActivePresetContext } from './generated-blocks.ts';
import {
  MANAGED_TOKENS_END_MARKER,
  MANAGED_TOKENS_START_MARKER,
  type ManagedTokensMergeResult,
  type TopLevelCssBlock,
} from './theme-contract.ts';

/**
 * Six token defaults that differed between released v0.0.8 and v0.0.9's `legacy.css` before
 * Tokens v2. Recognizing both baselines ensures untouched v0.0.8 files upgrade cleanly while
 * preserving every genuine user edit made in-place inside `:root` or `[data-theme='dark']`.
 */
const V008_LEGACY_DEFAULTS: Readonly<Record<'light' | 'dark', Readonly<Record<string, string>>>> = {
  light: {
    '--ns-primary-hover': 'var(--ns-copper-7)',
    '--ns-secondary-hover': 'var(--ns-slate-6)',
    '--ns-destructive': 'var(--ns-red-5)',
    '--ns-input-border': 'var(--ns-gray-4)',
    '--ns-ring': 'var(--ns-copper-6)',
  },
  dark: {
    '--ns-input-border': 'rgba(235, 228, 210, 0.1)',
  },
};

type LegacyBaseline = {
  readonly light: ReadonlyMap<string, ReadonlySet<string>>;
  readonly dark: ReadonlyMap<string, ReadonlySet<string>>;
};

let cachedLegacyBaseline: LegacyBaseline | undefined;

function getLegacyBaseline(): LegacyBaseline {
  if (cachedLegacyBaseline) return cachedLegacyBaseline;
  const light = new Map<string, Set<string>>();
  const dark = new Map<string, Set<string>>();
  const add = (target: Map<string, Set<string>>, prop: string, value: string) => {
    const set = target.get(prop) ?? new Set<string>();
    set.add(value);
    target.set(prop, set);
  };
  for (const block of parseTopLevelCssBlocks(legacy.css.replaceAll('\r\n', '\n'))) {
    if (block.kind !== 'rule') continue;
    const bucket = block.header === ':root'
      ? light
      : block.header === "[data-theme='dark']" || block.header === '[data-theme="dark"]'
      ? dark
      : undefined;
    if (!bucket) continue;
    for (const decl of parseCssDeclarations(block.body)) {
      add(bucket, decl.property, decl.value);
    }
  }
  for (const [prop, value] of Object.entries(V008_LEGACY_DEFAULTS.light)) add(light, prop, value);
  for (const [prop, value] of Object.entries(V008_LEGACY_DEFAULTS.dark)) add(dark, prop, value);
  cachedLegacyBaseline = { light, dark };
  return cachedLegacyBaseline;
}

function extractManagedTokenSignatures(css: string): Map<string, string> {
  const buckets = new Map<string, string[]>();
  const recordBody = (scope: string, body: string) => {
    for (const decl of parseCssDeclarations(body)) {
      if (!decl.property.startsWith('--ns-')) continue;
      const list = buckets.get(decl.property) ?? [];
      list.push(`${scope}=${decl.value}`);
      buckets.set(decl.property, list);
    }
  };
  for (const block of parseTopLevelCssBlocks(css)) {
    if (block.kind === 'rule') {
      recordBody(block.header, block.body);
    } else if (block.kind === 'at-rule' && block.body) {
      for (const nested of parseTopLevelCssBlocks(block.body)) {
        if (nested.kind === 'rule') {
          recordBody(`${block.header}|${nested.header}`, nested.body);
        }
      }
    }
  }
  const result = new Map<string, string>();
  for (const [name, entries] of buckets) {
    result.set(name, entries.join(';'));
  }
  return result;
}

function computeTokenDiff(
  previousCss: string,
  nextCss: string,
  keptTokens: ReadonlySet<string>,
): {
  readonly addedTokens: readonly string[];
  readonly updatedTokens: readonly string[];
  readonly removedTokens: readonly string[];
} {
  const before = extractManagedTokenSignatures(previousCss);
  const after = extractManagedTokenSignatures(nextCss);
  const added: string[] = [];
  const updated: string[] = [];
  const removed: string[] = [];
  for (const [name, value] of after) {
    if (keptTokens.has(name)) continue;
    if (!before.has(name)) added.push(name);
    else if (before.get(name) !== value) updated.push(name);
  }
  for (const name of before.keys()) {
    if (keptTokens.has(name)) continue;
    if (!after.has(name)) removed.push(name);
  }
  added.sort();
  updated.sort();
  removed.sort();
  return { addedTokens: added, updatedTokens: updated, removedTokens: removed };
}

/** True when every comma-separated selector targets only root/theme/scheme attributes (never classes/elements). */
function isThemeRootSelectorList(header: string): boolean {
  const selectors = header.split(',').map((part) => part.trim()).filter(Boolean);
  if (selectors.length === 0) return false;
  return selectors.every((selector) => {
    if (/\s/.test(selector)) return false;
    const stripped = selector
      .replace(/:not\(\s*\[(?:data-theme|data-flavor|data-scheme)(?:=['"][^'"]+['"])?\]\s*\)/g, '')
      .replace(/\[(?:data-theme|data-flavor|data-scheme)(?:=['"][^'"]+['"])?\]/g, '')
      .replace(/:root/g, '')
      .trim();
    return stripped.length === 0;
  });
}

function hasOnlyManagedDeclarations(body: string): boolean {
  const decls = parseCssDeclarations(body);
  return decls.every((decl) =>
    decl.property.startsWith('--ns-') || decl.property === 'color-scheme'
  );
}

function isManagedSeedHeaderComment(comment: string): boolean {
  return comment.includes('Initial token seed for @netscript/fresh-ui') ||
    comment.includes('Generated by') ||
    comment.includes('Style Dictionary') ||
    comment.includes('Do not edit directly');
}

function buildUpstreamSchema(upstreamCss: string): {
  readonly ruleCounts: Map<string, number>;
  readonly supportsConditions: Set<string>;
} {
  const ruleCounts = new Map<string, number>();
  const supportsConditions = new Set<string>();
  for (const block of parseTopLevelCssBlocks(upstreamCss)) {
    if (block.kind === 'rule') {
      const key = normalizeSelector(block.header);
      ruleCounts.set(key, (ruleCounts.get(key) ?? 0) + 1);
    } else if (block.kind === 'at-rule' && block.header.toLowerCase().startsWith('@supports')) {
      supportsConditions.add(normalizeSelector(block.header));
    }
  }
  return { ruleCounts, supportsConditions };
}

function isManagedSupportsBlock(
  block: TopLevelCssBlock,
  upstreamSupports: ReadonlySet<string>,
): boolean {
  if (block.kind !== 'at-rule' || !block.header.toLowerCase().startsWith('@supports')) return false;
  const nested = parseTopLevelCssBlocks(block.body);
  if (nested.length === 0) return false;
  const allManagedNested = nested.every((child) => {
    if (child.kind === 'comment') return true;
    return child.kind === 'rule' &&
      isThemeRootSelectorList(child.header) &&
      hasOnlyManagedDeclarations(child.body);
  });
  return allManagedNested && (
    upstreamSupports.has(normalizeSelector(block.header)) ||
    block.header.includes('oklch') ||
    block.header.includes('color-mix') ||
    block.header.includes('animation-timing-function')
  );
}

function extractLegacyInPlaceEdits(
  blockBody: string,
  scheme: 'light' | 'dark',
  upstreamTargetValues: ReadonlyMap<string, ReadonlySet<string>>,
): readonly { readonly property: string; readonly value: string }[] {
  const baseline = getLegacyBaseline()[scheme];
  const byProperty = new Map<string, string[]>();
  for (const decl of parseCssDeclarations(blockBody)) {
    if (decl.property === 'color-scheme') continue;
    const list = byProperty.get(decl.property) ?? [];
    list.push(decl.value);
    byProperty.set(decl.property, list);
  }
  const edits: { property: string; value: string }[] = [];
  for (const [property, values] of byProperty) {
    const finalValue = values.at(-1)!;
    const upstreamKnown = upstreamTargetValues.get(property);
    if (upstreamKnown?.has(normalizeCssDeclarationValue(finalValue))) {
      // Already equals the new upstream value in the target scope — do not pin as a local override.
      continue;
    }
    const knownValues = baseline.get(property);
    if (!knownValues) {
      // User-added token (either `--ns-*` or non-`--ns-*` custom property).
      edits.push({ property, value: finalValue });
      continue;
    }
    if (!knownValues.has(finalValue)) {
      edits.push({ property, value: finalValue });
    }
  }
  return edits;
}

function applyEol(text: string, eol: '\n' | '\r\n'): string {
  return eol === '\r\n' ? text.replaceAll('\n', '\r\n') : text;
}

/**
 * Replace only the managed token block in `existingCss` with `upstreamTokensCss`, keeping all
 * app-owned CSS and legacy in-place edits outside the managed block intact, preserving original
 * line endings, and reporting token-level changes accurately.
 */
export function mergeManagedTokensCss(
  existingCss: string,
  upstreamTokensCss: string,
): ManagedTokensMergeResult {
  const eol: '\n' | '\r\n' = existingCss.includes('\r\n') ? '\r\n' : '\n';
  const normalizedExisting = existingCss.replaceAll('\r\n', '\n');
  const upstreamInner = upstreamTokensCss.replaceAll('\r\n', '\n').trimEnd();
  const managedBlock =
    `${MANAGED_TOKENS_START_MARKER}\n${upstreamInner}\n${MANAGED_TOKENS_END_MARKER}`;

  const hasStart = normalizedExisting.includes(MANAGED_TOKENS_START_MARKER);
  const hasEnd = normalizedExisting.includes(MANAGED_TOKENS_END_MARKER);
  if (hasStart || hasEnd) {
    const start = normalizedExisting.indexOf(MANAGED_TOKENS_START_MARKER);
    const end = normalizedExisting.indexOf(MANAGED_TOKENS_END_MARKER);
    if (
      start === -1 || end === -1 || end < start ||
      normalizedExisting.lastIndexOf(MANAGED_TOKENS_START_MARKER) !== start ||
      normalizedExisting.lastIndexOf(MANAGED_TOKENS_END_MARKER) !== end
    ) {
      throw new Error(
        `Malformed managed token markers in assets/tokens.css; expected matching "${MANAGED_TOKENS_START_MARKER}" and "${MANAGED_TOKENS_END_MARKER}".`,
      );
    }
    const previousManaged = normalizedExisting.slice(
      start + MANAGED_TOKENS_START_MARKER.length,
      end,
    ).trim();
    const before = normalizedExisting.slice(0, start);
    const after = normalizedExisting.slice(end + MANAGED_TOKENS_END_MARKER.length);
    const nextLf = after.length > 0
      ? `${before}${managedBlock}${after}`
      : `${before}${managedBlock}\n`;
    const nextCss = applyEol(nextLf, eol);
    const diff = computeTokenDiff(previousManaged, upstreamInner, new Set());
    return {
      css: nextCss,
      changed: nextCss !== existingCss,
      wrappedLegacyFile: false,
      preservedCustomCss: before.trim().length > 0 || after.trim().length > 0,
      ...diff,
      keptTokens: [],
    };
  }

  // Pre-marker file (either a shipped v2 tokens.css or a legacy <= 0.0.8 tokens.css).
  const { withoutBrand, brandSection } = extractBrandThemeBlock(normalizedExisting);

  // Fast-path: identical pre-marker stylesheet (with or without a brand block) is a byte-identical no-op.
  if (withoutBrand.trimEnd() === upstreamInner) {
    return {
      css: existingCss,
      changed: false,
      wrappedLegacyFile: false,
      preservedCustomCss: brandSection.length > 0,
      addedTokens: [],
      updatedTokens: [],
      removedTokens: [],
      keptTokens: [],
    };
  }

  const segments = parseTopLevelCssBlocks(withoutBrand);
  const upstreamSchema = buildUpstreamSchema(upstreamInner);
  const upstreamContext = resolveActivePresetContext(
    parseGeneratedBlock(upstreamInner, 1, 'prefix').rules,
  ).context;
  const upstreamTargets = resolveUpstreamTargetValues(upstreamInner);
  const isV2File = withoutBrand.includes('[data-flavor=') ||
    withoutBrand.includes("[data-theme='ns-one']") ||
    withoutBrand.includes('[data-theme="ns-one"]') ||
    withoutBrand.includes('[data-scheme=');

  const seenRuleCounts = new Map<string, number>();
  const managedParts: string[] = [];
  const preservedParts: string[] = [];
  const pendingComments: string[] = [];
  const extractedLightEdits: { property: string; value: string }[] = [];
  const extractedDarkEdits: { property: string; value: string }[] = [];
  const keptTokenSet = new Set<string>();

  for (const segment of segments) {
    if (segment.kind === 'comment') {
      if (!isManagedSeedHeaderComment(segment.raw)) {
        pendingComments.push(segment.raw);
      }
      continue;
    }

    if (isManagedSupportsBlock(segment, upstreamSchema.supportsConditions)) {
      pendingComments.length = 0;
      managedParts.push(segment.raw);
      continue;
    }

    if (segment.kind === 'rule' && isThemeRootSelectorList(segment.header)) {
      const headerKey = normalizeSelector(segment.header);
      const seen = seenRuleCounts.get(headerKey) ?? 0;
      const upstreamExpected = upstreamSchema.ruleCounts.get(headerKey);
      // In v2 cross-preset upgrades (e.g. ns-one -> studio-utility), accept 1 occurrence of any
      // previous preset's theme/scheme root selector block whose declarations are managed tokens.
      const expected = isV2File
        ? (upstreamExpected ?? (hasOnlyManagedDeclarations(segment.body) ? 1 : 0))
        : (headerKey === ':root' || headerKey === "[data-theme='dark']" ||
            headerKey === '[data-theme="dark"]'
          ? 1
          : 0);

      if (seen < expected) {
        seenRuleCounts.set(headerKey, seen + 1);
        pendingComments.length = 0;
        managedParts.push(segment.raw);

        if (!isV2File) {
          const scheme: 'light' | 'dark' = headerKey === ':root' ? 'light' : 'dark';
          const edits = extractLegacyInPlaceEdits(segment.body, scheme, upstreamTargets[scheme]);
          for (const edit of edits) {
            keptTokenSet.add(edit.property);
            if (scheme === 'light') extractedLightEdits.push(edit);
            else extractedDarkEdits.push(edit);
          }
        } else {
          // Preserve any non-`--ns-*` app-owned custom properties added inside a v2 managed block.
          for (const decl of parseCssDeclarations(segment.body)) {
            if (!decl.property.startsWith('--ns-') && decl.property !== 'color-scheme') {
              keptTokenSet.add(decl.property);
              const isDark = headerKey.includes("data-scheme='dark'") ||
                headerKey.includes('data-scheme="dark"') ||
                headerKey === "[data-theme='dark']" ||
                headerKey === '[data-theme="dark"]';
              if (isDark) extractedDarkEdits.push({ property: decl.property, value: decl.value });
              else extractedLightEdits.push({ property: decl.property, value: decl.value });
            }
          }
        }
        continue;
      }
    }

    if (pendingComments.length > 0) {
      preservedParts.push(...pendingComments);
      pendingComments.length = 0;
    }
    preservedParts.push(segment.raw);
    if (segment.kind === 'rule') {
      for (const decl of parseCssDeclarations(segment.body)) {
        if (decl.property.startsWith('--')) keptTokenSet.add(decl.property);
      }
    }
  }
  if (pendingComments.length > 0) {
    preservedParts.push(...pendingComments);
  }

  const formatOverrideBlock = (
    selectors: readonly string[],
    edits: readonly { readonly property: string; readonly value: string }[],
  ): string => {
    const lines = edits.map((edit) => `  ${edit.property}: ${edit.value};`);
    return `${selectors.join(',\n')} {\n${lines.join('\n')}\n}`;
  };

  if (extractedLightEdits.length > 0) {
    preservedParts.push(formatOverrideBlock(upstreamContext.lightSelectors, extractedLightEdits));
  }
  if (extractedDarkEdits.length > 0) {
    preservedParts.push(formatOverrideBlock(upstreamContext.darkSelectors, extractedDarkEdits));
  }
  if (brandSection) {
    preservedParts.push(brandSection);
  }

  const previousManagedCss = managedParts.join('\n\n');
  const diff = computeTokenDiff(previousManagedCss, upstreamInner, keptTokenSet);
  const keptTokens = [...keptTokenSet].sort();

  // If this pre-marker v2 file already matches the upstream managed blocks with no token diff and
  // no extracted in-place edits, treat re-syncing as a byte-identical no-op.
  const upstreamBlockCount =
    parseTopLevelCssBlocks(upstreamInner).filter((b) => b.kind !== 'comment').length;
  if (
    isV2File &&
    extractedLightEdits.length === 0 &&
    extractedDarkEdits.length === 0 &&
    managedParts.length === upstreamBlockCount &&
    diff.addedTokens.length === 0 &&
    diff.updatedTokens.length === 0 &&
    diff.removedTokens.length === 0
  ) {
    return {
      css: existingCss,
      changed: false,
      wrappedLegacyFile: false,
      preservedCustomCss: preservedParts.length > 0,
      addedTokens: [],
      updatedTokens: [],
      removedTokens: [],
      keptTokens,
    };
  }

  const trailing = preservedParts.length > 0 ? `\n\n${preservedParts.join('\n\n')}\n` : '\n';
  const nextLf = `${managedBlock}${trailing}`;
  const nextCss = applyEol(nextLf, eol);

  return {
    css: nextCss,
    changed: nextCss !== existingCss,
    wrappedLegacyFile: true,
    preservedCustomCss: preservedParts.length > 0,
    ...diff,
    keptTokens,
  };
}
