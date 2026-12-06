import type {
  ActiveCssPresetContext,
  CssDeclaration,
  CssTokenScheme,
  ParsedCssRule,
  TopLevelCssBlock,
} from './theme-contract.ts';

/** Collapse CSS comments and whitespace in a selector or at-rule header. */
export function normalizeSelector(selector: string): string {
  return selector.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').trim();
}

/** Parse top-level comments, rules, and at-rules without breaking on strings or nested braces. */
export function parseTopLevelCssBlocks(css: string): TopLevelCssBlock[] {
  const blocks: TopLevelCssBlock[] = [];
  let i = 0;
  const len = css.length;

  while (i < len) {
    while (i < len && /\s/.test(css[i])) i++;
    if (i >= len) break;

    if (css[i] === '/' && css[i + 1] === '*') {
      const start = i;
      const close = css.indexOf('*/', i + 2);
      i = close === -1 ? len : close + 2;
      blocks.push({ kind: 'comment', raw: css.slice(start, i), header: '', body: '' });
      continue;
    }

    const start = i;
    let inString: string | null = null;
    let braceStart = -1;
    while (i < len) {
      const ch = css[i];
      if (inString) {
        if (ch === '\\') i += 2;
        else {
          if (ch === inString) inString = null;
          i++;
        }
        continue;
      }
      if (ch === '/' && css[i + 1] === '*') {
        const close = css.indexOf('*/', i + 2);
        i = close === -1 ? len : close + 2;
        continue;
      }
      if (ch === '"' || ch === "'") {
        inString = ch;
        i++;
        continue;
      }
      if (ch === '{') {
        braceStart = i;
        break;
      }
      if (ch === ';') {
        i++;
        blocks.push({
          kind: 'at-rule',
          raw: css.slice(start, i),
          header: normalizeSelector(css.slice(start, i)),
          body: '',
        });
        braceStart = -2;
        break;
      }
      i++;
    }
    if (braceStart === -2) continue;
    if (braceStart === -1) {
      const raw = css.slice(start).trim();
      if (raw) blocks.push({ kind: 'rule', raw, header: normalizeSelector(raw), body: '' });
      break;
    }

    const header = normalizeSelector(css.slice(start, braceStart));
    let depth = 0;
    inString = null;
    while (i < len) {
      const ch = css[i];
      if (inString) {
        if (ch === '\\') i += 2;
        else {
          if (ch === inString) inString = null;
          i++;
        }
        continue;
      }
      if (ch === '/' && css[i + 1] === '*') {
        const close = css.indexOf('*/', i + 2);
        i = close === -1 ? len : close + 2;
        continue;
      }
      if (ch === '"' || ch === "'") {
        inString = ch;
        i++;
        continue;
      }
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          i++;
          break;
        }
      }
      i++;
    }
    const raw = css.slice(start, i);
    const body = css.slice(braceStart + 1, i - 1);
    blocks.push({
      kind: header.startsWith('@') ? 'at-rule' : 'rule',
      raw,
      header,
      body,
    });
  }
  return blocks;
}

/** Parse declarations inside a rule body, respecting strings, comments, and parentheses. */
export function parseCssDeclarations(body: string): CssDeclaration[] {
  const cleaned = body.replace(/\/\*[\s\S]*?\*\//g, '');
  const declarations: CssDeclaration[] = [];
  let start = 0;
  let depth = 0;
  let inString: string | null = null;
  for (let i = 0; i <= cleaned.length; i++) {
    const ch = cleaned[i];
    if (i < cleaned.length) {
      if (inString) {
        if (ch === '\\') i++;
        else if (ch === inString) inString = null;
        continue;
      }
      if (ch === '"' || ch === "'") {
        inString = ch;
        continue;
      }
      if (ch === '(') depth++;
      else if (ch === ')') depth = Math.max(0, depth - 1);
      if (ch !== ';' || depth > 0) continue;
    }
    const raw = cleaned.slice(start, i).trim();
    start = i + 1;
    if (!raw) continue;
    const colon = raw.indexOf(':');
    if (colon === -1) continue;
    const property = raw.slice(0, colon).trim();
    const value = raw.slice(colon + 1).trim();
    if (property && value) declarations.push({ property, value, raw });
  }
  return declarations;
}

function classifyMediaQuery(header: string): {
  readonly mediaScheme?: CssTokenScheme;
  readonly unsupportedMedia?: string;
} {
  const normalized = header.replace(/\s+/g, ' ').trim();
  const match = normalized.match(
    /^@media\s+(?:(?:screen|all)\s+and\s+)?\(\s*prefers-color-scheme\s*:\s*(light|dark)\s*\)$/i,
  );
  if (match) {
    return { mediaScheme: match[1].toLowerCase() as CssTokenScheme };
  }
  return { unsupportedMedia: normalized };
}

/** Parse top-level, `@supports`, and `@media` CSS rules in cascade order. */
export function parseTokensCssRules(css: string): readonly ParsedCssRule[] {
  const rules: ParsedCssRule[] = [];
  let order = 0;

  function visit(
    source: string,
    ctx: {
      readonly insideSupports: boolean;
      readonly mediaScheme?: CssTokenScheme;
      readonly unsupportedMedia?: string;
      readonly atPrefix?: string;
    },
  ): void {
    for (const block of parseTopLevelCssBlocks(source)) {
      if (block.kind === 'comment') continue;
      if (block.kind === 'at-rule') {
        const lower = block.header.toLowerCase();
        if (lower.startsWith('@supports')) {
          if (lower.includes('animation-timing-function')) continue;
          visit(block.body, {
            ...ctx,
            insideSupports: true,
            atPrefix: ctx.atPrefix ? `${ctx.atPrefix} { ${block.header}` : block.header,
          });
          continue;
        }
        if (lower.startsWith('@media')) {
          const media = classifyMediaQuery(block.header);
          const nextUnsupported = ctx.unsupportedMedia ?? media.unsupportedMedia;
          const nextScheme = nextUnsupported
            ? undefined
            : ctx.mediaScheme && media.mediaScheme && ctx.mediaScheme !== media.mediaScheme
            ? undefined
            : media.mediaScheme ?? ctx.mediaScheme;
          visit(block.body, {
            ...ctx,
            mediaScheme: nextScheme,
            unsupportedMedia: nextUnsupported ??
              (ctx.mediaScheme && media.mediaScheme && ctx.mediaScheme !== media.mediaScheme
                ? block.header
                : undefined),
            atPrefix: ctx.atPrefix ? `${ctx.atPrefix} { ${block.header}` : block.header,
          });
          continue;
        }
        continue;
      }

      const selectors = block.header
        .split(',')
        .map((selector) => selector.trim().replace(/\s+/g, ' '))
        .filter(Boolean);
      const nsDeclarations: Record<string, string> = {};
      const customDeclarations: Record<string, string> = {};
      for (const decl of parseCssDeclarations(block.body)) {
        if (!decl.property.startsWith('--')) continue;
        customDeclarations[decl.property] = decl.value;
        if (decl.property.startsWith('--ns-')) {
          nsDeclarations[decl.property.slice('--ns-'.length)] = decl.value;
        }
      }
      if (selectors.length > 0 && Object.keys(customDeclarations).length > 0) {
        const sourceHeader = ctx.atPrefix ? `${ctx.atPrefix} { ${block.header} }` : block.header;
        rules.push({
          selectors,
          nsDeclarations,
          customDeclarations,
          insideSupports: ctx.insideSupports,
          mediaScheme: ctx.mediaScheme,
          unsupportedMedia: ctx.unsupportedMedia,
          sourceHeader,
          order: order++,
        });
      }
    }
  }

  visit(css, { insideSupports: false });
  return rules;
}

/** Infer the active preset identity and matching Light/Dark selectors from `assets/tokens.css`. */
export function detectActiveCssPreset(rules: readonly ParsedCssRule[]): ActiveCssPresetContext {
  let language: string | undefined;
  let flavor: string | undefined;
  let lightSelectors: readonly string[] = [':root'];
  let darkSelectors: readonly string[] = ["[data-theme='dark']", "[data-scheme='dark']"];

  for (const rule of rules) {
    if (rule.insideSupports || rule.mediaScheme || rule.unsupportedMedia) continue;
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
      if (rule.insideSupports || rule.mediaScheme || rule.unsupportedMedia) continue;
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

function selectorSpecificity(selector: string): number {
  let count = 0;
  const normalized = selector.replace(/:not\(([^)]+)\)/g, (_m, inner: string) => {
    count += (inner.match(/\[[^\]]+\]/g) ?? []).length;
    return '';
  });
  if (normalized.includes(':root')) count += 1;
  count += (normalized.match(/\[[^\]]+\]/g) ?? []).length;
  count += (normalized.match(/\.[a-zA-Z_-][\w-]*/g) ?? []).length;
  return count;
}

function matchesSelector(
  selector: string,
  attrs: { readonly theme?: string; readonly flavor?: string; readonly scheme: CssTokenScheme },
): boolean {
  const s = selector.trim();
  if (s === ':root' || s === 'html') return true;
  if (/\s/.test(s)) return false;

  const negations = [...s.matchAll(/:not\(([^)]+)\)/g)].map((match) => match[1].trim());
  const positive = s.replace(/:not\([^)]+\)/g, '');
  const positiveAttrs = [...positive.matchAll(/\[([a-z-]+)(?:=['"]([^'"]+)['"])?\]/g)];

  const checkAttr = (name: string, expected: string | undefined): boolean => {
    const actual = name === 'data-theme'
      ? attrs.theme
      : name === 'data-flavor'
      ? attrs.flavor
      : name === 'data-scheme'
      ? attrs.scheme
      : undefined;
    if (expected === undefined) return actual !== undefined;
    return actual === expected;
  };

  for (const [, name, expected] of positiveAttrs) {
    if (!checkAttr(name, expected)) return false;
  }
  for (const negated of negations) {
    const attrMatch = negated.match(/^\[([a-z-]+)(?:=['"]([^'"]+)['"])?\]$/);
    if (!attrMatch) continue;
    if (checkAttr(attrMatch[1], attrMatch[2])) return false;
  }

  return positiveAttrs.length > 0 || negations.length > 0 || positive.includes(':root');
}

/** Resolved effective custom properties and declaration provenance for one color scheme. */
export interface ResolvedSchemeMap {
  readonly nsTokens: Readonly<Record<string, string>>;
  readonly customProps: Readonly<Record<string, string>>;
  readonly selectors: Readonly<Record<string, string>>;
}

/** One custom property redefined inside an unsupported `@media` block. */
export interface UnsupportedMediaOverride {
  readonly media: string;
  readonly selector: string;
  readonly property: string;
  readonly value: string;
}

/** Resolve effective Light and Dark tokens, `prefers-color-scheme` variants, and unsupported `@media` overrides. */
export function resolveCssSchemeTokens(css: string): {
  readonly context: ActiveCssPresetContext;
  readonly light: ResolvedSchemeMap;
  readonly dark: ResolvedSchemeMap;
  readonly lightMediaVariant?: ResolvedSchemeMap;
  readonly darkMediaVariant?: ResolvedSchemeMap;
  readonly unsupportedMediaOverrides: readonly UnsupportedMediaOverride[];
} {
  const rules = parseTokensCssRules(css);
  const context = detectActiveCssPreset(rules);

  const collect = (
    scheme: CssTokenScheme,
    includeMediaScheme: boolean,
    allowMediaRootOverride: boolean,
  ): ResolvedSchemeMap => {
    const attrs = context.language
      ? { theme: context.language, flavor: context.flavor, scheme }
      : { theme: scheme === 'dark' ? 'dark' : 'light', flavor: undefined, scheme };
    const winners = new Map<
      string,
      { value: string; specificity: number; order: number; selector: string }
    >();

    for (const rule of rules) {
      if (rule.unsupportedMedia) continue;
      if (rule.mediaScheme && (!includeMediaScheme || rule.mediaScheme !== scheme)) continue;
      let bestSpec = -1;
      for (const selector of rule.selectors) {
        if (matchesSelector(selector, attrs)) {
          const spec = selectorSpecificity(selector);
          // In OS prefers-color-scheme mode without explicit theme attrs, media :root overrides apply.
          const effectiveSpec = allowMediaRootOverride && rule.mediaScheme === scheme
            ? Math.max(spec, 100)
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
  };

  const light = collect('light', true, false);
  const dark = collect('dark', true, false);
  const hasLightMedia = rules.some((rule) => rule.mediaScheme === 'light');
  const hasDarkMedia = rules.some((rule) => rule.mediaScheme === 'dark');

  const unsupportedMediaOverrides: UnsupportedMediaOverride[] = [];
  for (const rule of rules) {
    if (!rule.unsupportedMedia) continue;
    for (const [property, value] of Object.entries(rule.customDeclarations)) {
      unsupportedMediaOverrides.push({
        media: rule.unsupportedMedia,
        selector: rule.selectors.join(', '),
        property,
        value,
      });
    }
  }

  return {
    context,
    light,
    dark,
    ...(hasLightMedia ? { lightMediaVariant: collect('light', true, true) } : {}),
    ...(hasDarkMedia ? { darkMediaVariant: collect('dark', true, true) } : {}),
    unsupportedMediaOverrides,
  };
}
