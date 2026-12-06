import {
  generatedSelectorSpecificity,
  matchesGeneratedSelector,
  parseGeneratedBlock,
  resolveActivePresetContext,
  segmentTokensCss,
} from './generated-blocks.ts';
import type {
  ActiveCssPresetContext,
  CssTokenScheme,
  GeneratedCssRule,
  GeneratedCssViolation,
  GeneratedSupportsLayer,
} from './theme-contract.ts';

/** Resolved effective `--ns-*` tokens and declaration provenance for one matrix cell. */
export interface ResolvedSchemeMap {
  readonly nsTokens: Readonly<Record<string, string>>;
  readonly customProps: Readonly<Record<string, string>>;
  readonly selectors: Readonly<Record<string, string>>;
}

/** One evaluated cell in the `(dataScheme × osScheme × @supports)` contrast matrix. */
export interface EvaluatedMatrixCell {
  readonly dataScheme: 'light' | 'dark' | 'unpinned';
  readonly osScheme: CssTokenScheme;
  readonly effectiveScheme: CssTokenScheme;
  readonly activeSupports: readonly GeneratedSupportsLayer[];
  readonly label: string;
  readonly map: ResolvedSchemeMap;
}

function collectCellWinners(
  rules: readonly GeneratedCssRule[],
  attrs: { readonly theme?: string; readonly flavor?: string; readonly scheme?: CssTokenScheme },
  activeSupports: ReadonlySet<GeneratedSupportsLayer>,
): ResolvedSchemeMap {
  const winners = new Map<
    string,
    { value: string; specificity: number; order: number; selector: string }
  >();

  for (const rule of rules) {
    if (rule.supportsLayer && !activeSupports.has(rule.supportsLayer)) continue;
    let bestSpec = -1;
    for (const selector of rule.selectors) {
      if (matchesGeneratedSelector(selector, attrs)) {
        bestSpec = Math.max(bestSpec, generatedSelectorSpecificity(selector));
      }
    }
    if (bestSpec < 0) continue;
    for (const [role, value] of Object.entries(rule.nsDeclarations)) {
      const previous = winners.get(role);
      if (
        !previous || bestSpec > previous.specificity ||
        (bestSpec === previous.specificity && rule.order >= previous.order)
      ) {
        winners.set(role, {
          value,
          specificity: bestSpec,
          order: rule.order,
          selector: rule.sourceHeader,
        });
      }
    }
  }

  const nsTokens: Record<string, string> = {};
  const customProps: Record<string, string> = {};
  const selectors: Record<string, string> = {};
  for (const [role, entry] of winners) {
    const prop = `--ns-${role}`;
    nsTokens[role] = entry.value;
    customProps[prop] = entry.value;
    selectors[prop] = entry.selector;
  }
  return { nsTokens, customProps, selectors };
}

function powerSet<T>(items: readonly T[]): T[][] {
  const result: T[][] = [[]];
  for (const item of items) {
    const existingLength = result.length;
    for (let i = 0; i < existingLength; i++) {
      result.push([...result[i], item]);
    }
  }
  return result;
}

/**
 * Evaluate NetScript-generated CSS rules under the full scheme matrix:
 * `{data-scheme: light, dark, unpinned} × {prefers-color-scheme: light, dark} × P(supportsLayers)`.
 */
export function evaluateGeneratedMatrix(
  rules: readonly GeneratedCssRule[],
  context: ActiveCssPresetContext,
): readonly EvaluatedMatrixCell[] {
  const presentLayers: GeneratedSupportsLayer[] = [];
  const layerOrder: readonly GeneratedSupportsLayer[] = [
    'oklch',
    'oklch-and-mix',
    'linear-easing',
  ];
  for (const layer of layerOrder) {
    if (rules.some((rule) => rule.supportsLayer === layer)) {
      presentLayers.push(layer);
    }
  }
  const supportSubsets = powerSet(presentLayers);
  const dataSchemes: readonly ('light' | 'dark' | 'unpinned')[] = ['light', 'dark', 'unpinned'];
  const osSchemes: readonly CssTokenScheme[] = ['light', 'dark'];
  const cells: EvaluatedMatrixCell[] = [];

  for (const dataScheme of dataSchemes) {
    for (const osScheme of osSchemes) {
      const effectiveScheme: CssTokenScheme = dataScheme === 'unpinned'
        ? (context.language ? 'light' : osScheme)
        : dataScheme;
      const attrs = context.language
        ? {
          theme: context.language,
          flavor: context.flavor,
          scheme: dataScheme === 'unpinned' ? undefined : dataScheme,
        }
        : {
          theme: effectiveScheme === 'dark' ? 'dark' : 'light',
          flavor: undefined,
          scheme: dataScheme === 'unpinned' ? undefined : dataScheme,
        };

      for (const subset of supportSubsets) {
        const supportSet = new Set(subset);
        const supportsLabel = subset.length > 0 ? subset.join('+') : 'no-supports';
        const label = `data-scheme=${dataScheme}, os=${osScheme}, supports=${supportsLabel}`;
        cells.push({
          dataScheme,
          osScheme,
          effectiveScheme,
          activeSupports: subset,
          label,
          map: collectCellWinners(rules, attrs, supportSet),
        });
      }
    }
  }

  return cells;
}

/** Resolve Light and Dark tokens strictly from NetScript's generated blocks (never app CSS). */
export function resolveCssSchemeTokens(
  css: string,
  explicitPresetId?: string,
): {
  readonly context: ActiveCssPresetContext;
  readonly light: ResolvedSchemeMap;
  readonly dark: ResolvedSchemeMap;
  readonly violation?: GeneratedCssViolation;
} {
  const segmented = segmentTokensCss(css);
  const { context, violation } = resolveActivePresetContext(
    segmented.generatedRules,
    explicitPresetId,
  );
  const allSupports = new Set<GeneratedSupportsLayer>(['oklch', 'oklch-and-mix', 'linear-easing']);
  const lightAttrs = context.language
    ? { theme: context.language, flavor: context.flavor, scheme: 'light' as const }
    : { theme: 'light', flavor: undefined, scheme: 'light' as const };
  const darkAttrs = context.language
    ? { theme: context.language, flavor: context.flavor, scheme: 'dark' as const }
    : { theme: 'dark', flavor: undefined, scheme: 'dark' as const };

  return {
    context,
    light: collectCellWinners(segmented.generatedRules, lightAttrs, allSupports),
    dark: collectCellWinners(segmented.generatedRules, darkAttrs, allSupports),
    ...(violation ? { violation } : {}),
  };
}

/** Normalize a CSS declaration value for exact equality checks against upstream targets. */
export function normalizeCssDeclarationValue(value: string): string {
  return value.replace(/\s+/g, ' ').trim().replace(
    /#[0-9a-fA-F]{3,8}\b/g,
    (hex) => hex.toLowerCase(),
  );
}

/** Resolve winning base and full-cascade `--ns-*` values per scheme in an upstream stylesheet. */
export function resolveUpstreamTargetValues(upstreamCss: string): {
  readonly light: ReadonlyMap<string, ReadonlySet<string>>;
  readonly dark: ReadonlyMap<string, ReadonlySet<string>>;
} {
  const parsed = parseGeneratedBlock(upstreamCss.replaceAll('\r\n', '\n'), 1, 'prefix');
  const { context } = resolveActivePresetContext(parsed.rules);
  const allSupports = new Set<GeneratedSupportsLayer>(['oklch', 'oklch-and-mix', 'linear-easing']);
  const noSupports = new Set<GeneratedSupportsLayer>();

  const collectSet = (scheme: CssTokenScheme): Map<string, Set<string>> => {
    const attrs = context.language
      ? { theme: context.language, flavor: context.flavor, scheme }
      : { theme: scheme === 'dark' ? 'dark' : 'light', flavor: undefined, scheme };
    const base = collectCellWinners(parsed.rules, attrs, noSupports);
    const full = collectCellWinners(parsed.rules, attrs, allSupports);
    const map = new Map<string, Set<string>>();
    for (const source of [base.customProps, full.customProps]) {
      for (const [prop, value] of Object.entries(source)) {
        const set = map.get(prop) ?? new Set<string>();
        set.add(normalizeCssDeclarationValue(value));
        map.set(prop, set);
      }
    }
    return map;
  };
  return { light: collectSet('light'), dark: collectSet('dark') };
}
