import {
  classifyMediaQuery,
  decodeCssEscapes,
  hasImportantFlag,
  isAllowedTokenSelector,
  isCanonicalCustomPropertyName,
  isPositiveSupportsHeader,
  isSelectorConsistentWithMediaScheme,
  matchesSelector,
  normalizeSelector,
  selectorSpecificity,
  splitTopLevelSelectors,
} from './css-allowlist.ts';
import { parseCssDeclarations, parseRuleBody, parseTopLevelCssBlocks } from './css-syntax.ts';
import type {
  ActiveCssPresetContext,
  CssDeclaration,
  CssTokenScheme,
  ParsedCssRule,
  UnverifiableCssDeclaration,
} from './theme-contract.ts';

export {
  matchesSelector,
  normalizeSelector,
  parseCssDeclarations,
  parseRuleBody,
  parseTopLevelCssBlocks,
};

function parseTokensCssDetailed(css: string): {
  readonly rules: readonly ParsedCssRule[];
  readonly unverifiable: readonly UnverifiableCssDeclaration[];
} {
  const rules: ParsedCssRule[] = [];
  const unverifiable: UnverifiableCssDeclaration[] = [];
  let order = 0;

  const recordUnverifiableDecl = (
    decl: CssDeclaration,
    selector: string,
    construct: string,
  ): void => {
    const canonical = decodeCssEscapes(decl.property);
    if (!canonical.startsWith('--') && !decl.property.startsWith('--')) return;
    unverifiable.push({
      construct,
      selector,
      property: decl.property,
      canonicalProperty: canonical,
      value: decl.value,
    });
  };

  const visitNestedBlock = (body: string, selector: string, construct: string): void => {
    const parsed = parseRuleBody(body);
    for (const decl of parsed.declarations) {
      const reason = hasImportantFlag(decl.value) ? `${construct}, !important` : construct;
      recordUnverifiableDecl(decl, selector, reason);
    }
    for (const nested of parsed.nestedBlocks) {
      const nextSelector = `${selector} { ${nested.header || '(nested)'} }`;
      visitNestedBlock(nested.body, nextSelector, construct);
    }
  };

  function visit(
    source: string,
    ctx: {
      readonly insideSupports: boolean;
      readonly mediaScheme?: CssTokenScheme;
      readonly unsupportedAtRule?: string;
      readonly atPrefix?: string;
    },
  ): void {
    for (const block of parseTopLevelCssBlocks(source)) {
      if (block.kind === 'comment') continue;
      if (block.kind === 'at-rule') {
        const lower = block.header.toLowerCase();
        if (lower.startsWith('@property ')) {
          const propToken = block.header.slice('@property '.length).trim().split(/\s+/)[0] ?? '';
          const canonical = decodeCssEscapes(propToken);
          if (canonical.startsWith('--') || propToken.startsWith('--')) {
            unverifiable.push({
              construct: '@property',
              selector: block.header,
              property: propToken,
              canonicalProperty: canonical,
              value: block.body.trim(),
            });
          }
          continue;
        }
        if (!block.body) continue;

        const nextPrefix = ctx.atPrefix ? `${ctx.atPrefix} { ${block.header}` : block.header;
        if (lower.startsWith('@supports')) {
          const positive = isPositiveSupportsHeader(block.header);
          visit(block.body, {
            ...ctx,
            insideSupports: true,
            unsupportedAtRule: ctx.unsupportedAtRule ?? (positive ? undefined : block.header),
            atPrefix: nextPrefix,
          });
          continue;
        }
        if (lower.startsWith('@media')) {
          const media = classifyMediaQuery(block.header);
          const conflictingMedia = ctx.mediaScheme && media.mediaScheme &&
            ctx.mediaScheme !== media.mediaScheme;
          const nextUnsupported = ctx.unsupportedAtRule ?? media.unsupportedAtRule ??
            (conflictingMedia ? block.header : undefined);
          visit(block.body, {
            ...ctx,
            mediaScheme: nextUnsupported ? undefined : (media.mediaScheme ?? ctx.mediaScheme),
            unsupportedAtRule: nextUnsupported,
            atPrefix: nextPrefix,
          });
          continue;
        }

        // Any other block at-rule (`@scope`, `@layer`, `@container`, etc.) fails closed.
        visit(block.body, {
          ...ctx,
          mediaScheme: undefined,
          unsupportedAtRule: ctx.unsupportedAtRule ?? block.header,
          atPrefix: nextPrefix,
        });
        continue;
      }

      const selectors = splitTopLevelSelectors(block.header);
      if (selectors.length === 0) continue;
      const sourceHeader = ctx.atPrefix ? `${ctx.atPrefix} { ${block.header} }` : block.header;
      const parsedBody = parseRuleBody(block.body);

      for (const nested of parsedBody.nestedBlocks) {
        const nestedSelector = `${sourceHeader} { ${nested.header || '(nested)'} }`;
        visitNestedBlock(
          nested.body,
          nestedSelector,
          ctx.unsupportedAtRule ?? 'nested CSS rule',
        );
      }

      const disallowedSelector = selectors.find((selector) => !isAllowedTokenSelector(selector));
      const inconsistentMediaSelector = !disallowedSelector && ctx.mediaScheme
        ? selectors.find((selector) =>
          !isSelectorConsistentWithMediaScheme(selector, ctx.mediaScheme!)
        )
        : undefined;

      const ruleConstruct = ctx.unsupportedAtRule ??
        (disallowedSelector ? 'unsupported selector' : undefined) ??
        (inconsistentMediaSelector
          ? `scheme-inconsistent @media (prefers-color-scheme: ${ctx.mediaScheme})`
          : undefined);

      const nsDeclarations: Record<string, string> = {};
      const customDeclarations: Record<string, string> = {};
      for (const decl of parsedBody.declarations) {
        const canonical = decodeCssEscapes(decl.property);
        if (!canonical.startsWith('--') && !decl.property.startsWith('--')) continue;

        const isCanonical = isCanonicalCustomPropertyName(decl.property, canonical);
        const isImportant = hasImportantFlag(decl.value);
        if (ruleConstruct || !isCanonical || isImportant) {
          const parts: string[] = [];
          if (ruleConstruct) parts.push(ruleConstruct);
          if (!isCanonical) parts.push('escaped or non-canonical property name');
          if (isImportant) parts.push('!important');
          unverifiable.push({
            construct: parts.join(', '),
            selector: sourceHeader,
            property: decl.property,
            canonicalProperty: canonical,
            value: decl.value,
          });
          continue;
        }

        customDeclarations[canonical] = decl.value;
        if (canonical.startsWith('--ns-')) {
          nsDeclarations[canonical.slice('--ns-'.length)] = decl.value;
        }
      }

      if (!ruleConstruct && Object.keys(customDeclarations).length > 0) {
        rules.push({
          selectors,
          nsDeclarations,
          customDeclarations,
          insideSupports: ctx.insideSupports,
          mediaScheme: ctx.mediaScheme,
          sourceHeader,
          order: order++,
        });
      }
    }
  }

  visit(css, { insideSupports: false });
  return { rules, unverifiable };
}

/** Parse allowlisted top-level, positive `@supports`, and consistent `@media` CSS rules in cascade order. */
export function parseTokensCssRules(css: string): readonly ParsedCssRule[] {
  return parseTokensCssDetailed(css).rules;
}

/** Infer the active preset identity and matching Light/Dark selectors from `assets/tokens.css`. */
export function detectActiveCssPreset(rules: readonly ParsedCssRule[]): ActiveCssPresetContext {
  let language: string | undefined;
  let flavor: string | undefined;
  let lightSelectors: readonly string[] = [':root'];
  let darkSelectors: readonly string[] = ["[data-theme='dark']", "[data-scheme='dark']"];

  for (const rule of rules) {
    if (rule.insideSupports || rule.mediaScheme) continue;
    if (!rule.selectors.includes(':root')) continue;
    const themeSelector = rule.selectors.find((selector) => /\[data-theme=['"]/.test(selector));
    if (!themeSelector) continue;
    const themeMatch = themeSelector.match(/\[data-theme=['"]([^'"]+)['"]\]/);
    const flavorMatch = themeSelector.match(/\[data-flavor=['"]([^'"]+)['"]\]/);
    if (themeMatch && themeMatch[1] !== 'light' && themeMatch[1] !== 'dark') {
      language = themeMatch[1];
      flavor = flavorMatch?.[1];
      lightSelectors = rule.selectors;
    }
  }

  if (language) {
    for (const rule of rules) {
      if (rule.insideSupports || rule.mediaScheme) continue;
      const matchesLanguage = rule.selectors.some((selector) => {
        const positive = selector.replace(/:not\([^)]*\)/g, '');
        const hasTheme = positive.includes(`[data-theme='${language}']`) ||
          positive.includes(`[data-theme="${language}"]`);
        const hasDark = positive.includes(`[data-scheme='dark']`) ||
          positive.includes(`[data-scheme="dark"]`);
        const hasFlavor = !flavor || positive.includes(`[data-flavor='${flavor}']`) ||
          positive.includes(`[data-flavor="${flavor}"]`);
        return hasTheme && hasDark && hasFlavor;
      });
      if (matchesLanguage) {
        darkSelectors = rule.selectors;
        break;
      }
    }
  }

  return { language, flavor, lightSelectors, darkSelectors };
}

/** Resolved effective custom properties and declaration provenance for one color scheme. */
export interface ResolvedSchemeMap {
  readonly nsTokens: Readonly<Record<string, string>>;
  readonly customProps: Readonly<Record<string, string>>;
  readonly selectors: Readonly<Record<string, string>>;
}

function collectSchemeWinners(
  rules: readonly ParsedCssRule[],
  context: ActiveCssPresetContext,
  scheme: CssTokenScheme,
  options: {
    readonly includeSupports: boolean;
    readonly includeMediaScheme: boolean;
    readonly allowMediaRootOverride: boolean;
  },
): ResolvedSchemeMap {
  const attrs = context.language
    ? { theme: context.language, flavor: context.flavor, scheme }
    : { theme: scheme === 'dark' ? 'dark' : 'light', flavor: undefined, scheme };
  const winners = new Map<
    string,
    { value: string; specificity: number; order: number; selector: string }
  >();

  for (const rule of rules) {
    if (!options.includeSupports && rule.insideSupports) continue;
    if (rule.mediaScheme && (!options.includeMediaScheme || rule.mediaScheme !== scheme)) continue;
    let bestSpec = -1;
    for (const selector of rule.selectors) {
      if (matchesSelector(selector, attrs)) {
        const spec = selectorSpecificity(selector);
        const effectiveSpec = options.allowMediaRootOverride && rule.mediaScheme === scheme
          ? Math.max(spec, 1000)
          : spec;
        bestSpec = Math.max(bestSpec, effectiveSpec);
      }
    }
    if (bestSpec < 0) continue;
    for (const [prop, value] of Object.entries(rule.customDeclarations)) {
      const previous = winners.get(prop);
      if (
        !previous || bestSpec > previous.specificity ||
        (bestSpec === previous.specificity && rule.order >= previous.order)
      ) {
        winners.set(prop, {
          value,
          specificity: bestSpec,
          order: rule.order,
          selector: rule.sourceHeader,
        });
      }
    }
  }

  const customProps: Record<string, string> = {};
  const nsTokens: Record<string, string> = {};
  const selectors: Record<string, string> = {};
  for (const [prop, entry] of winners) {
    customProps[prop] = entry.value;
    selectors[prop] = entry.selector;
    if (prop.startsWith('--ns-')) {
      nsTokens[prop.slice('--ns-'.length)] = entry.value;
    }
  }
  return { nsTokens, customProps, selectors };
}

/** Resolve effective Light and Dark tokens, `prefers-color-scheme` variants, and unverifiable declarations. */
export function resolveCssSchemeTokens(css: string): {
  readonly context: ActiveCssPresetContext;
  readonly light: ResolvedSchemeMap;
  readonly dark: ResolvedSchemeMap;
  readonly lightMediaVariant?: ResolvedSchemeMap;
  readonly darkMediaVariant?: ResolvedSchemeMap;
  readonly unverifiableDeclarations: readonly UnverifiableCssDeclaration[];
} {
  const { rules, unverifiable } = parseTokensCssDetailed(css);
  const context = detectActiveCssPreset(rules);
  const light = collectSchemeWinners(rules, context, 'light', {
    includeSupports: true,
    includeMediaScheme: true,
    allowMediaRootOverride: false,
  });
  const dark = collectSchemeWinners(rules, context, 'dark', {
    includeSupports: true,
    includeMediaScheme: true,
    allowMediaRootOverride: false,
  });
  const hasLightMedia = rules.some((rule) => rule.mediaScheme === 'light');
  const hasDarkMedia = rules.some((rule) => rule.mediaScheme === 'dark');

  return {
    context,
    light,
    dark,
    ...(hasLightMedia
      ? {
        lightMediaVariant: collectSchemeWinners(rules, context, 'light', {
          includeSupports: true,
          includeMediaScheme: true,
          allowMediaRootOverride: true,
        }),
      }
      : {}),
    ...(hasDarkMedia
      ? {
        darkMediaVariant: collectSchemeWinners(rules, context, 'dark', {
          includeSupports: true,
          includeMediaScheme: true,
          allowMediaRootOverride: true,
        }),
      }
      : {}),
    unverifiableDeclarations: unverifiable,
  };
}

/** Normalize a CSS declaration value for exact equality checks against upstream targets. */
export function normalizeCssDeclarationValue(value: string): string {
  return value.replace(/\s+/g, ' ').trim().replace(
    /#[0-9a-fA-F]{3,8}\b/g,
    (hex) => hex.toLowerCase(),
  );
}

/** Resolve winning base and full-cascade custom property values per scheme in an upstream stylesheet. */
export function resolveUpstreamTargetValues(upstreamCss: string): {
  readonly light: ReadonlyMap<string, ReadonlySet<string>>;
  readonly dark: ReadonlyMap<string, ReadonlySet<string>>;
} {
  const rules = parseTokensCssRules(upstreamCss);
  const context = detectActiveCssPreset(rules);
  const collectSet = (scheme: CssTokenScheme): Map<string, Set<string>> => {
    const base = collectSchemeWinners(rules, context, scheme, {
      includeSupports: false,
      includeMediaScheme: false,
      allowMediaRootOverride: false,
    });
    const full = collectSchemeWinners(rules, context, scheme, {
      includeSupports: true,
      includeMediaScheme: false,
      allowMediaRootOverride: false,
    });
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
