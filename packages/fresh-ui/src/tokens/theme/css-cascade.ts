import { collectReferencedCustomProps } from './color-math.ts';
import {
  matchesParsedGeneratedSelector,
  parseGeneratedBlock,
  resolveActivePresetContext,
  type SegmentedTokensCss,
  segmentTokensCss,
} from './generated-blocks.ts';
import type {
  ActiveCssPresetContext,
  CssTokenScheme,
  GeneratedCssRule,
  GeneratedCssViolation,
  GeneratedSupportsLayer,
  ThemeAreaName,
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

/** One evaluated area cell pairing the resolved root map with matching area overrides. */
export interface EvaluatedAreaMatrixCell extends EvaluatedMatrixCell {
  readonly area: ThemeAreaName;
  readonly areaMap: ResolvedSchemeMap;
}

function collectCellWinners(
  rules: readonly GeneratedCssRule[],
  matchSpecs: readonly number[],
  activeSupports: ReadonlySet<GeneratedSupportsLayer>,
  roleFilter?: ReadonlySet<string>,
): ResolvedSchemeMap {
  const winners = new Map<
    string,
    { value: string; specificity: number; order: number; selector: string }
  >();

  for (let idx = 0; idx < rules.length; idx++) {
    const bestSpec = matchSpecs[idx];
    if (bestSpec < 0) continue;
    const rule = rules[idx];
    if (rule.supportsLayer && !activeSupports.has(rule.supportsLayer)) continue;
    for (const [role, value] of Object.entries(rule.nsDeclarations)) {
      if (roleFilter && !roleFilter.has(role)) continue;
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

function matchRuleSpecificities(
  rules: readonly GeneratedCssRule[],
  attrs: { readonly theme?: string; readonly flavor?: string; readonly scheme?: CssTokenScheme },
): number[] {
  const specs = new Array<number>(rules.length);
  for (let i = 0; i < rules.length; i++) {
    let bestSpec = -1;
    for (const parsed of rules[i].parsedSelectors) {
      if (matchesParsedGeneratedSelector(parsed, attrs) && parsed.specificity > bestSpec) {
        bestSpec = parsed.specificity;
      }
    }
    specs[i] = bestSpec;
  }
  return specs;
}

/**
 * Collect every `--ns-*` role that can participate in WCAG contrast checks (core surfaces/text/ring,
 * `*-fg` pairs and their candidate bases, plus their transitive `var(--ns-*)` closure across all
 * generated rules). Roles outside this set cannot affect any contrast check or resolution outcome.
 */
function collectContrastRelevantRoles(rules: readonly GeneratedCssRule[]): Set<string> {
  const seeds = new Set<string>([
    'bg',
    'fg',
    'surface',
    'card',
    'muted',
    'muted-fg',
    'ring',
    'topbar-bg',
  ]);
  const refsByRole = new Map<string, string[]>();
  for (const rule of rules) {
    for (const [role, value] of Object.entries(rule.nsDeclarations)) {
      if (role.endsWith('-fg')) {
        seeds.add(role);
        const base = role.slice(0, -'-fg'.length);
        seeds.add(base);
        seeds.add(`${base}-bg`);
        seeds.add(`${base}-hover`);
      }
      if (value.includes('var(')) {
        const refs = collectReferencedCustomProps(value);
        if (refs.length > 0) {
          let list = refsByRole.get(role);
          if (!list) {
            list = [];
            refsByRole.set(role, list);
          }
          for (const ref of refs) {
            if (ref.startsWith('--ns-')) list.push(ref.slice('--ns-'.length));
          }
        }
      }
    }
  }
  const relevant = new Set<string>(seeds);
  const queue = [...seeds];
  while (queue.length > 0) {
    const role = queue.pop()!;
    const refs = refsByRole.get(role);
    if (!refs) continue;
    for (const target of refs) {
      if (!relevant.has(target)) {
        relevant.add(target);
        queue.push(target);
      }
    }
  }
  return relevant;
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
 *
 * Prunes `@supports` layers that declare zero contrast-relevant roles (for example `linear-easing`
 * when it only sets `--ns-ease-*`) and deduplicates cells with identical effective scheme, rule
 * match vector, and active supports before materializing winner maps. Because NetScript's generated
 * grammar permits at most 3 `@supports` headers, `P(supportsLayers)` is strictly bounded (`<= 8`).
 */
export function evaluateGeneratedMatrix(
  rules: readonly GeneratedCssRule[],
  context: ActiveCssPresetContext,
): readonly EvaluatedMatrixCell[] {
  const rootRules = rules.filter((rule) => !rule.area);
  const relevantRoles = collectContrastRelevantRoles(rootRules);
  const presentLayers: GeneratedSupportsLayer[] = [];
  const layerOrder: readonly GeneratedSupportsLayer[] = [
    'oklch',
    'oklch-and-mix',
    'linear-easing',
  ];
  for (const layer of layerOrder) {
    const touchesRelevant = rootRules.some((rule) =>
      rule.supportsLayer === layer &&
      Object.keys(rule.nsDeclarations).some((role) => relevantRoles.has(role))
    );
    if (touchesRelevant) presentLayers.push(layer);
  }
  const supportSubsets = powerSet(presentLayers);
  const dataSchemes: readonly ('light' | 'dark' | 'unpinned')[] = ['light', 'dark', 'unpinned'];
  const osSchemes: readonly CssTokenScheme[] = ['light', 'dark'];
  const cells: EvaluatedMatrixCell[] = [];
  const specCache = new Map<string, readonly number[]>();
  const seenCellKeys = new Set<string>();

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
      const attrsKey = `${attrs.theme ?? ''}|${attrs.flavor ?? ''}|${attrs.scheme ?? ''}`;
      let matchSpecs = specCache.get(attrsKey);
      if (!matchSpecs) {
        matchSpecs = matchRuleSpecificities(rootRules, attrs);
        specCache.set(attrsKey, matchSpecs);
      }
      const matchSig = matchSpecs.join(',');

      for (const subset of supportSubsets) {
        const supportsLabel = subset.length > 0 ? subset.join('+') : 'no-supports';
        const cellKey = `${effectiveScheme}|${matchSig}|${supportsLabel}`;
        if (seenCellKeys.has(cellKey)) continue;
        seenCellKeys.add(cellKey);
        const supportSet = new Set(subset);
        const label = `data-scheme=${dataScheme}, os=${osScheme}, supports=${supportsLabel}`;
        cells.push({
          dataScheme,
          osScheme,
          effectiveScheme,
          activeSupports: subset,
          label,
          map: collectCellWinners(rootRules, matchSpecs, supportSet, relevantRoles),
        });
      }
    }
  }

  return cells;
}

/**
 * Evaluate area override rules (`sidebar` or `topbar`) alongside their matching root maps across
 * the `(data-scheme × prefers-color-scheme × @supports)` matrix.
 */
export function evaluateAreaMatrix(
  rules: readonly GeneratedCssRule[],
  context: ActiveCssPresetContext,
  area: ThemeAreaName,
): readonly EvaluatedAreaMatrixCell[] {
  const rootRules = rules.filter((rule) => !rule.area);
  const areaRules = rules.filter((rule) => rule.area === area);
  if (areaRules.length === 0) return [];
  const relevantRoles = collectContrastRelevantRoles([...rootRules, ...areaRules]);
  const presentLayers: GeneratedSupportsLayer[] = [];
  const layerOrder: readonly GeneratedSupportsLayer[] = [
    'oklch',
    'oklch-and-mix',
    'linear-easing',
  ];
  for (const layer of layerOrder) {
    const touchesRelevant = [...rootRules, ...areaRules].some((rule) =>
      rule.supportsLayer === layer &&
      Object.keys(rule.nsDeclarations).some((role) => relevantRoles.has(role))
    );
    if (touchesRelevant) presentLayers.push(layer);
  }
  const supportSubsets = powerSet(presentLayers);
  const dataSchemes: readonly ('light' | 'dark' | 'unpinned')[] = ['light', 'dark', 'unpinned'];
  const osSchemes: readonly CssTokenScheme[] = ['light', 'dark'];
  const cells: EvaluatedAreaMatrixCell[] = [];
  const rootSpecCache = new Map<string, readonly number[]>();
  const areaSpecCache = new Map<string, readonly number[]>();
  const seenCellKeys = new Set<string>();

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
      const attrsKey = `${attrs.theme ?? ''}|${attrs.flavor ?? ''}|${attrs.scheme ?? ''}`;
      let rootSpecs = rootSpecCache.get(attrsKey);
      if (!rootSpecs) {
        rootSpecs = matchRuleSpecificities(rootRules, attrs);
        rootSpecCache.set(attrsKey, rootSpecs);
      }
      let areaSpecs = areaSpecCache.get(attrsKey);
      if (!areaSpecs) {
        areaSpecs = matchRuleSpecificities(areaRules, attrs);
        areaSpecCache.set(attrsKey, areaSpecs);
      }
      const matchSig = `${rootSpecs.join(',')}|${areaSpecs.join(',')}`;

      for (const subset of supportSubsets) {
        const supportsLabel = subset.length > 0 ? subset.join('+') : 'no-supports';
        const cellKey = `${effectiveScheme}|${matchSig}|${supportsLabel}`;
        if (seenCellKeys.has(cellKey)) continue;
        seenCellKeys.add(cellKey);
        const supportSet = new Set(subset);
        const label = `data-scheme=${dataScheme}, os=${osScheme}, supports=${supportsLabel}`;
        cells.push({
          area,
          dataScheme,
          osScheme,
          effectiveScheme,
          activeSupports: subset,
          label,
          map: collectCellWinners(rootRules, rootSpecs, supportSet, relevantRoles),
          areaMap: collectCellWinners(areaRules, areaSpecs, supportSet, relevantRoles),
        });
      }
    }
  }

  return cells;
}

/** Resolve Light and Dark tokens from already-segmented generated blocks. */
export function resolveSegmentedSchemeTokens(
  segmented: SegmentedTokensCss,
  explicitPresetId?: string,
): {
  readonly context: ActiveCssPresetContext;
  readonly light: ResolvedSchemeMap;
  readonly dark: ResolvedSchemeMap;
  readonly violation?: GeneratedCssViolation;
} {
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

  const rootRules = segmented.generatedRules.filter((rule) => !rule.area);
  return {
    context,
    light: collectCellWinners(
      rootRules,
      matchRuleSpecificities(rootRules, lightAttrs),
      allSupports,
    ),
    dark: collectCellWinners(
      rootRules,
      matchRuleSpecificities(rootRules, darkAttrs),
      allSupports,
    ),
    ...(violation ? { violation } : {}),
  };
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
  return resolveSegmentedSchemeTokens(segmentTokensCss(css), explicitPresetId);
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

  const rootRules = parsed.rules.filter((rule) => !rule.area);
  const collectSet = (scheme: CssTokenScheme): Map<string, Set<string>> => {
    const attrs = context.language
      ? { theme: context.language, flavor: context.flavor, scheme }
      : { theme: scheme === 'dark' ? 'dark' : 'light', flavor: undefined, scheme };
    const matchSpecs = matchRuleSpecificities(rootRules, attrs);
    const base = collectCellWinners(rootRules, matchSpecs, noSupports);
    const full = collectCellWinners(rootRules, matchSpecs, allSupports);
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
