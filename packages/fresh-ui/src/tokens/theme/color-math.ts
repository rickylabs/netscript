import Color from 'npm:colorjs.io@0.5.2';
import type { CssTokenScheme } from './theme-contract.ts';

/** Gamut-map any Color.js value into sRGB using CSS gamut mapping. */
export function toSrgb(color: Color): Color {
  const srgb = color.to('srgb');
  srgb.toGamut({ space: 'srgb', method: 'css' });
  return srgb;
}

/** Alpha-composite a translucent foreground over an opaque background in premultiplied sRGB. */
export function sourceOver(foreground: Color, background: Color): Color {
  const alpha = Number(foreground.alpha);
  const solid = foreground.clone();
  solid.alpha = 1;
  return background.range(solid, { space: 'srgb', premultiplied: true })(alpha).to('srgb');
}

/** Render an opaque 6-digit hex string in sRGB gamut. */
export function hexOf(color: Color): string {
  return toSrgb(color).toString({ format: 'hex', collapse: false });
}

/** Render a 6-digit or 8-digit sRGB hex string preserving alpha when translucent. */
export function hexAlphaOf(color: Color): string {
  const srgb = toSrgb(color);
  const alpha = Number(srgb.alpha);
  const solid = srgb.clone();
  solid.alpha = 1;
  const base = solid.toString({ format: 'hex', collapse: false });
  if (alpha >= 1) return base;
  return base + Math.round(Math.max(0, Math.min(1, alpha)) * 255).toString(16).padStart(2, '0');
}

/** Serialize a color as CSS `oklch(...)` syntax. */
export function oklchCssOf(color: Color): string {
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

/** Interpolate two colors in premultiplied OKLab and gamut-map to sRGB. */
export function mixOklab(left: Color, right: Color, leftWeight: number): Color {
  return toSrgb(left.range(right, { space: 'oklab', premultiplied: true })(1 - leftWeight));
}

/** Apply an alpha weight to a solid sRGB color (equivalent to mixing with transparent). */
export function mixWithTransparent(color: Color, weight: number): Color {
  const srgb = toSrgb(color).clone();
  srgb.alpha = weight;
  return srgb;
}

/** Split an argument list on commas at parenthesis depth 0. */
export function splitTopLevelCommas(input: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let inString: string | null = null;
  let start = 0;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inString) {
      if (ch === '\\') i++;
      else if (ch === inString) inString = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inString = ch;
    } else if (ch === '(') {
      depth++;
    } else if (ch === ')') {
      depth--;
    } else if (ch === ',' && depth === 0) {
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

function hasBalancedOuterParens(input: string, prefix: string): boolean {
  if (!input.toLowerCase().startsWith(prefix) || !input.endsWith(')')) return false;
  let depth = 0;
  for (let i = prefix.length - 1; i < input.length; i++) {
    if (input[i] === '(') depth++;
    else if (input[i] === ')') {
      depth--;
      if (depth === 0 && i < input.length - 1) return false;
    }
  }
  return depth === 0;
}

/** Extract custom-property references (`--*`) anywhere inside a CSS expression. */
export function collectReferencedCustomProps(expression: string): readonly string[] {
  const refs = new Set<string>();
  for (const match of expression.matchAll(/var\(\s*(--[a-zA-Z0-9_-]+)/g)) {
    refs.add(match[1]);
  }
  return [...refs];
}

/**
 * Resolve a CSS color expression (`hex`, `oklch`, `rgba`, `var(--*)` with nested fallbacks,
 * `light-dark(...)`, `color-mix(...)`) to gamut-mapped sRGB.
 *
 * Returns `undefined` for cycles, undefined vars without concrete fallbacks, or unsupported
 * syntax such as relative color expressions (`rgb(from ...)`), allowing callers to fail closed.
 */
export function resolveCssColorExpression(
  expression: string,
  customProps: Readonly<Record<string, string>>,
  scheme: CssTokenScheme = 'light',
  stack: ReadonlySet<string> = new Set(),
): Color | undefined {
  const trimmed = expression.trim();
  if (!trimmed) return undefined;
  if (trimmed.toLowerCase() === 'transparent') {
    return new Color('srgb', [0, 0, 0], 0);
  }

  if (hasBalancedOuterParens(trimmed, 'var(')) {
    const inner = trimmed.slice(4, -1).trim();
    const parts = splitTopLevelCommas(inner);
    const propName = parts[0]?.trim() ?? '';
    if (!/^--[a-zA-Z0-9_-]+$/.test(propName)) return undefined;
    if (stack.has(propName)) return undefined;
    const nextStack = new Set(stack);
    nextStack.add(propName);
    const target = customProps[propName];
    if (target !== undefined) {
      return resolveCssColorExpression(target, customProps, scheme, nextStack);
    }
    if (parts.length >= 2) {
      const fallback = parts.slice(1).join(',').trim();
      return fallback
        ? resolveCssColorExpression(fallback, customProps, scheme, nextStack)
        : undefined;
    }
    return undefined;
  }

  if (hasBalancedOuterParens(trimmed, 'light-dark(')) {
    const inner = trimmed.slice('light-dark('.length, -1).trim();
    const parts = splitTopLevelCommas(inner);
    if (parts.length !== 2) return undefined;
    return resolveCssColorExpression(
      scheme === 'light' ? parts[0] : parts[1],
      customProps,
      scheme,
      stack,
    );
  }

  if (hasBalancedOuterParens(trimmed, 'color-mix(')) {
    const inner = trimmed.slice('color-mix('.length, -1).trim();
    const parts = splitTopLevelCommas(inner);
    if (parts.length !== 3) return undefined;
    const spaceMatch = parts[0].match(/^in\s+([a-z0-9-]+)/i);
    if (!spaceMatch) return undefined;
    const space = spaceMatch[1].toLowerCase();
    const arg1 = splitMixArgument(parts[1]);
    const arg2 = splitMixArgument(parts[2]);
    const c1 = resolveCssColorExpression(arg1.colorExpr, customProps, scheme, stack);
    const c2 = resolveCssColorExpression(arg2.colorExpr, customProps, scheme, stack);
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
    return toSrgb(mixed);
  }

  try {
    return toSrgb(new Color(trimmed));
  } catch {
    return undefined;
  }
}
