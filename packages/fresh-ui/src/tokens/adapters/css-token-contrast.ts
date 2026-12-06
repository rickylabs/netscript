import Color from 'npm:colorjs.io@0.5.2';
import {
  CONTROL_CONTRAST_MINIMUM,
  TEXT_CONTRAST_MINIMUM,
  type TokenContrastReport,
} from '../domain/contrast-contract.ts';
import type {
  CssContrastFailure,
  CssContrastMeasurement,
  CssTokenContrastReport,
  CssTokenScheme,
} from '../domain/css-contrast-contract.ts';
import type { TokenContextOutput } from '../domain/token-output.ts';
import { evaluateTokenContrast } from '../domain/check-token-contrast.ts';
import { defaultContrastCoverage } from './default-token-quality.ts';
import { tokenContrastColor } from './contrast-color.ts';

const PACK_PREFIXES = [
  'studio',
  'bloom',
  'liquid',
  'cupertino',
  'fluent',
  'tactile',
  'pixel',
  'terminal',
] as const;

/** One parsed CSS rule block extracted from `assets/tokens.css`. */
export interface ParsedCssRule {
  /** Comma-separated selectors normalized with single spaces. */
  readonly selectors: readonly string[];
  /** `--ns-*` custom-property declarations inside this rule. */
  readonly declarations: Readonly<Record<string, string>>;
  /** Whether the rule appeared inside an `@supports` block. */
  readonly insideSupports: boolean;
  /** Monotonic declaration order for cascade tie-breaking. */
  readonly order: number;
}

/** Active preset root attributes inferred from `assets/tokens.css`. */
export interface ActiveCssPresetContext {
  /** Language value in `data-theme='...'`, or undefined for legacy `:root` + `[data-theme='dark']` files. */
  readonly language?: string;
  /** Optional Studio flavor in `data-flavor='...'`. */
  readonly flavor?: string;
  /** Best light-mode selector list found in the stylesheet. */
  readonly lightSelectors: readonly string[];
  /** Best dark-mode selector list found in the stylesheet. */
  readonly darkSelectors: readonly string[];
}

function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

/** Parse top-level and `@supports`-wrapped rules with `--ns-*` declarations in cascade order. */
export function parseTokensCssRules(css: string): readonly ParsedCssRule[] {
  const source = stripCssComments(css);
  const rules: ParsedCssRule[] = [];
  let order = 0;

  function parseSection(body: string, insideSupports: boolean): void {
    let index = 0;
    while (index < body.length) {
      while (index < body.length && /\s/.test(body[index])) index++;
      if (index >= body.length) break;
      const open = body.indexOf('{', index);
      if (open < 0) break;
      const header = body.slice(index, open).trim();
      let depth = 1;
      let cursor = open + 1;
      while (cursor < body.length && depth > 0) {
        if (body[cursor] === '{') depth++;
        else if (body[cursor] === '}') depth--;
        cursor++;
      }
      const inner = body.slice(open + 1, cursor - 1);
      index = cursor;

      if (header.startsWith('@supports')) {
        if (header.includes('animation-timing-function')) continue;
        parseSection(inner, true);
        continue;
      }
      if (header.startsWith('@')) continue;

      const selectors = header
        .split(',')
        .map((selector) => selector.trim().replace(/\s+/g, ' '))
        .filter(Boolean);
      const declarations: Record<string, string> = {};
      for (const part of inner.split(';')) {
        const trimmed = part.trim();
        if (!trimmed) continue;
        const colon = trimmed.indexOf(':');
        if (colon < 0) continue;
        const prop = trimmed.slice(0, colon).trim();
        const val = trimmed.slice(colon + 1).trim();
        if (prop.startsWith('--ns-') && val.length > 0) {
          declarations[prop.slice('--ns-'.length)] = val;
        }
      }
      if (selectors.length > 0 && Object.keys(declarations).length > 0) {
        rules.push({ selectors, declarations, insideSupports, order: order++ });
      }
    }
  }

  parseSection(source, false);
  return rules;
}

/** Infer the active preset identity and matching Light/Dark selectors from `assets/tokens.css`. */
export function detectActiveCssPreset(rules: readonly ParsedCssRule[]): ActiveCssPresetContext {
  let language: string | undefined;
  let flavor: string | undefined;
  let lightSelectors: readonly string[] = [':root'];
  let darkSelectors: readonly string[] = ["[data-theme='dark']", "[data-scheme='dark']"];

  for (const rule of rules) {
    if (rule.insideSupports) continue;
    const hasRoot = rule.selectors.includes(':root');
    if (!hasRoot) continue;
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
      if (rule.insideSupports) continue;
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

  // Reject compound selectors targeting descendants or unrelated elements.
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

/** Resolve the effective Light and Dark `--ns-*` variable maps for an app's `assets/tokens.css`. */
export function resolveCssSchemeTokens(
  css: string,
): {
  readonly context: ActiveCssPresetContext;
  readonly light: Readonly<Record<string, string>>;
  readonly dark: Readonly<Record<string, string>>;
} {
  const rules = parseTokensCssRules(css);
  const context = detectActiveCssPreset(rules);

  const collect = (scheme: CssTokenScheme): Record<string, string> => {
    const attrs = context.language
      ? { theme: context.language, flavor: context.flavor, scheme }
      : { theme: scheme === 'dark' ? 'dark' : 'light', flavor: undefined, scheme };
    const winners = new Map<string, { value: string; specificity: number; order: number }>();

    for (const rule of rules) {
      let bestSpec = -1;
      for (const selector of rule.selectors) {
        if (matchesSelector(selector, attrs)) {
          bestSpec = Math.max(bestSpec, selectorSpecificity(selector));
        }
      }
      if (bestSpec < 0) continue;
      for (const [name, value] of Object.entries(rule.declarations)) {
        const previous = winners.get(name);
        if (
          !previous || bestSpec > previous.specificity ||
          (bestSpec === previous.specificity && rule.order >= previous.order)
        ) {
          winners.set(name, { value, specificity: bestSpec, order: rule.order });
        }
      }
    }

    return Object.fromEntries([...winners.entries()].map(([k, v]) => [k, v.value]));
  };

  return { context, light: collect('light'), dark: collect('dark') };
}

function splitTopLevelCommas(input: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (ch === ',' && depth === 0) {
      parts.push(input.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(input.slice(start).trim());
  return parts;
}

function splitMixArgument(arg: string): { colorExpr: string; percent?: number } {
  const trimmed = arg.trim();
  const trailing = trimmed.match(/^(.*?)\s+([\d.]+)%$/);
  if (trailing) {
    return { colorExpr: trailing[1].trim(), percent: Number.parseFloat(trailing[2]) };
  }
  const leading = trimmed.match(/^([\d.]+)%\s+(.*)$/);
  if (leading) {
    return { colorExpr: leading[2].trim(), percent: Number.parseFloat(leading[1]) };
  }
  return { colorExpr: trimmed };
}

function toSrgbGamut(color: Color): Color {
  const srgb = color.to('srgb');
  srgb.toGamut({ space: 'srgb', method: 'css' });
  return srgb;
}

function sourceOver(foreground: Color, background: Color): Color {
  const alpha = Number(foreground.alpha);
  const solid = foreground.clone();
  solid.alpha = 1;
  return background.range(solid, { space: 'srgb', premultiplied: true })(alpha).to('srgb');
}

/** Resolve a CSS color expression (hex, oklch, rgba, `var(--ns-*)`, `color-mix(...)`) to sRGB. */
export function resolveCssColorExpression(
  expression: string,
  tokens: Readonly<Record<string, string>>,
  stack: ReadonlySet<string> = new Set(),
): Color | undefined {
  const trimmed = expression.trim();
  if (!trimmed) return undefined;
  if (trimmed.toLowerCase() === 'transparent') {
    return new Color('srgb', [0, 0, 0], 0);
  }

  const varMatch = trimmed.match(/^var\(\s*--ns-([a-z0-9-]+)(?:\s*,\s*([^)]+))?\s*\)$/);
  if (varMatch) {
    const name = varMatch[1];
    if (stack.has(name)) return undefined;
    const nextStack = new Set(stack);
    nextStack.add(name);
    const target = tokens[name];
    if (target !== undefined) return resolveCssColorExpression(target, tokens, nextStack);
    return varMatch[2] ? resolveCssColorExpression(varMatch[2], tokens, nextStack) : undefined;
  }

  if (trimmed.startsWith('color-mix(') && trimmed.endsWith(')')) {
    const inner = trimmed.slice('color-mix('.length, -1).trim();
    const parts = splitTopLevelCommas(inner);
    if (parts.length !== 3) return undefined;
    const spaceMatch = parts[0].match(/^in\s+([a-z0-9-]+)/i);
    if (!spaceMatch) return undefined;
    const space = spaceMatch[1].toLowerCase();
    const arg1 = splitMixArgument(parts[1]);
    const arg2 = splitMixArgument(parts[2]);
    const c1 = resolveCssColorExpression(arg1.colorExpr, tokens, stack);
    const c2 = resolveCssColorExpression(arg2.colorExpr, tokens, stack);
    if (!c1 || !c2) return undefined;

    const p1 = arg1.percent ?? (arg2.percent === undefined ? 50 : 100 - arg2.percent);
    const p2 = arg2.percent ?? (arg1.percent === undefined ? 50 : 100 - arg1.percent);
    const sum = p1 + p2;
    if (sum <= 0) return undefined;
    const alphaMultiplier = sum < 100 ? sum / 100 : 1;
    const norm2 = p2 / sum;
    const mixed = c1.range(c2, { space, premultiplied: true })(norm2);
    if (alphaMultiplier < 1) {
      mixed.alpha = Number(mixed.alpha) * alphaMultiplier;
    }
    return toSrgbGamut(mixed);
  }

  try {
    return toSrgbGamut(new Color(trimmed));
  } catch {
    return undefined;
  }
}

function ownedCssRole(name: string, scheme: CssTokenScheme, language?: string): boolean {
  const schemeMarker = name.match(/(?:^|-)(l|d)-/);
  if (schemeMarker && schemeMarker[1] !== (scheme === 'light' ? 'l' : 'd')) return false;
  if (name.startsWith('component-key-') && language !== 'terminal') return false;
  if (/^(?:state-disabled-.+|.+-disabled)$/.test(name)) return false;
  const pack = PACK_PREFIXES.find((prefix) => name.startsWith(`${prefix}-`));
  return !pack || pack === language;
}

function hexString(color: Color): string {
  return toSrgbGamut(color).toString({ format: 'hex', collapse: false });
}

/**
 * Evaluate WCAG AA contrast directly against an application's `assets/tokens.css`.
 *
 * Checks every active `*-fg` token against its base (and hover when present) at >= 4.5:1,
 * and checks the focus ring (`--ns-ring`) against both Light and Dark `bg` and `surface`
 * (plus `card` when present) at >= 3:1.
 */
export function checkTokensCssContrast(css: string): CssTokenContrastReport {
  const resolved = resolveCssSchemeTokens(css);
  const results: CssContrastMeasurement[] = [];
  const failures: CssContrastFailure[] = [];

  for (const scheme of ['light', 'dark'] as const) {
    const tokens = resolved[scheme];
    const ground = resolveCssColorExpression(tokens.bg ?? '', tokens);
    if (!ground || Number(ground.alpha) < 1) {
      throw new Error(`Cannot check ${scheme} contrast: missing opaque --ns-bg token.`);
    }

    const seenPairs = new Set<string>();
    const measurePair = (
      foregroundRole: string,
      backgroundRole: string,
      minimum: number,
    ): void => {
      const pair = `${foregroundRole}/${backgroundRole}`;
      if (seenPairs.has(pair)) return;
      seenPairs.add(pair);
      const fgRaw = resolveCssColorExpression(tokens[foregroundRole] ?? '', tokens);
      const bgRaw = resolveCssColorExpression(tokens[backgroundRole] ?? '', tokens);
      if (!fgRaw || !bgRaw) return;
      const paintedBg = sourceOver(bgRaw, ground);
      const paintedFg = sourceOver(fgRaw, paintedBg);
      const ratio = Color.contrast(paintedBg, paintedFg, 'WCAG21');
      const passed = ratio >= minimum;
      const entry: CssContrastMeasurement = {
        scheme,
        pair,
        foregroundRole,
        backgroundRole,
        foreground: hexString(paintedFg),
        background: hexString(paintedBg),
        ratio,
        minimum,
        passed,
      };
      results.push(entry);
      if (!passed) {
        failures.push({
          scheme,
          pair,
          foregroundRole,
          backgroundRole,
          foreground: entry.foreground,
          background: entry.background,
          ratio,
          minimum,
        });
      }
    };

    // Core page foregrounds
    if (tokens.fg) {
      for (const bg of ['bg', 'surface', 'card']) {
        if (tokens[bg]) measurePair('fg', bg, TEXT_CONTRAST_MINIMUM);
      }
    }
    if (tokens['muted-fg']) {
      for (const bg of ['bg', 'surface', 'card', 'muted']) {
        if (tokens[bg]) measurePair('muted-fg', bg, TEXT_CONTRAST_MINIMUM);
      }
    }

    // Every active `*-fg` token paired against its base (`<base>` or `<base>-bg`) and hover.
    for (const name of Object.keys(tokens).sort()) {
      if (!name.endsWith('-fg') || name === 'muted-fg') continue;
      if (!ownedCssRole(name, scheme, resolved.context.language)) continue;
      const base = name.slice(0, -'-fg'.length);
      if (tokens[base]) measurePair(name, base, TEXT_CONTRAST_MINIMUM);
      if (tokens[`${base}-bg`]) measurePair(name, `${base}-bg`, TEXT_CONTRAST_MINIMUM);
      if (tokens[`${base}-hover`]) measurePair(name, `${base}-hover`, TEXT_CONTRAST_MINIMUM);
    }

    // Focus ring against both backgrounds (`bg` and `surface`, plus `card` when present).
    if (!tokens.ring || !resolveCssColorExpression(tokens.ring, tokens)) {
      failures.push({
        scheme,
        pair: 'ring/bg',
        foregroundRole: 'ring',
        backgroundRole: 'bg',
        foreground: tokens.ring ?? '(missing)',
        background: hexString(ground),
        ratio: 0,
        minimum: CONTROL_CONTRAST_MINIMUM,
      });
    } else {
      for (const bg of ['bg', 'surface', 'card']) {
        if (tokens[bg]) measurePair('ring', bg, CONTROL_CONTRAST_MINIMUM);
      }
    }
  }

  return {
    checks: results.length,
    passed: results.length - failures.length,
    results,
    failures,
  };
}

/** Throw a clear, actionable diagnostic when `checkTokensCssContrast` reports any AA failure. */
export function assertTokensCssContrast(report: CssTokenContrastReport): void {
  if (report.failures.length === 0) return;
  const details = report.failures.slice(0, 12).map((failure) =>
    `  - [${failure.scheme}] --ns-${failure.foregroundRole} (${failure.foreground}) on --ns-${failure.backgroundRole} (${failure.background}): ${
      failure.ratio.toFixed(2)
    }:1 < ${failure.minimum}:1`
  );
  throw new Error(
    `WCAG AA contrast check failed (${report.failures.length} of ${report.checks} pairs):\n${
      details.join('\n')
    }`,
  );
}

/**
 * Check contrast over built DTCG token contexts using the canonical shipped pair contract.
 * Optionally restricts evaluation to a single preset id (in both Light and Dark schemes).
 */
export function checkTokenContrast(
  contexts: readonly TokenContextOutput[],
  options?: { readonly preset?: string },
): TokenContrastReport {
  const selected = options?.preset
    ? contexts.filter((context) => context.preset.id === options.preset)
    : contexts;
  if (selected.length === 0) {
    throw new Error(
      options?.preset
        ? `No token contexts matched preset "${options.preset}".`
        : 'No token contexts supplied for contrast check.',
    );
  }
  const coverage = defaultContrastCoverage();
  const scopedCoverage = options?.preset
    ? {
      ...coverage,
      pairs: coverage.pairs.filter((pair) =>
        !pair.presets || pair.presets.includes(options.preset!)
      ),
    }
    : coverage;
  return evaluateTokenContrast(selected, scopedCoverage, [], tokenContrastColor);
}
