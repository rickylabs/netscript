import { TOKEN_PRESETS } from '../domain/token-presets.ts';
import type { CssDeclaration, CssTokenScheme, TopLevelCssBlock } from './theme-contract.ts';

const KNOWN_LANGUAGES = new Set<string>(TOKEN_PRESETS.map((preset) => preset.language));
const KNOWN_FLAVORS = new Set<string>(
  TOKEN_PRESETS.map((preset) => preset.flavor).filter((f): f is string => Boolean(f)),
);

/** One parsed single selector in NetScript's finite generated selector grammar. */
export interface ParsedGeneratedSelector {
  readonly raw: string;
  readonly isRoot: boolean;
  readonly theme?: string;
  readonly flavor?: string;
  readonly scheme?: CssTokenScheme;
  readonly notTheme?: boolean;
  readonly notFlavor?: boolean;
  readonly notSchemeDark?: boolean;
  readonly specificity: number;
}

/** Parse a single selector strictly against NetScript's finite emitted selector grammar. */
export function parseGeneratedSelector(selector: string): ParsedGeneratedSelector | undefined {
  const s = selector.trim();
  if (!s || /[\s\\]|\/\*/.test(s)) return undefined;
  if (s === ':root') return { raw: s, isRoot: true, specificity: 100 };

  const simpleTheme = s.match(/^\[data-theme=(['"])(light|dark)\1\]$/);
  if (simpleTheme) return { raw: s, isRoot: false, theme: simpleTheme[2], specificity: 100 };
  if (s === "[data-scheme='dark']" || s === '[data-scheme="dark"]') {
    return { raw: s, isRoot: false, scheme: 'dark', specificity: 100 };
  }
  if (
    s === "[data-scheme='dark']:not([data-theme])" ||
    s === '[data-scheme="dark"]:not([data-theme])'
  ) {
    return { raw: s, isRoot: false, scheme: 'dark', notTheme: true, specificity: 200 };
  }

  // Known preset selectors: [data-theme='<lang>'] + optional flavor / :not([data-flavor]) + scheme.
  const full = s.match(
    /^\[data-theme=(['"])([a-z0-9-]+)\1\](?:(\[data-flavor=(['"])([a-z0-9-]+)\4\])|(:not\(\[data-flavor\]\)))?(?:(\[data-scheme=(['"])dark\8\])|(:not\(\[data-scheme=(['"])dark\10\]\)))$/,
  );
  if (!full || !KNOWN_LANGUAGES.has(full[2])) return undefined;
  const flavor = full[5];
  if (flavor !== undefined && !KNOWN_FLAVORS.has(flavor)) return undefined;
  const notFlavor = Boolean(full[6]);
  const isDark = Boolean(full[7]);
  const specificity = (flavor !== undefined || notFlavor) ? 300 : 200;
  return {
    raw: s,
    isRoot: false,
    theme: full[2],
    ...(flavor ? { flavor } : {}),
    ...(notFlavor ? { notFlavor: true } : {}),
    ...(isDark ? { scheme: 'dark' as const } : { notSchemeDark: true }),
    specificity,
  };
}

/** Match a strictly parsed NetScript generated selector against concrete `<html>` attributes. */
export function matchesGeneratedSelector(
  selector: string,
  attrs: { readonly theme?: string; readonly flavor?: string; readonly scheme?: CssTokenScheme },
): boolean {
  const parsed = parseGeneratedSelector(selector);
  if (!parsed) return false;
  if (parsed.isRoot) return true;
  if (parsed.theme !== undefined && attrs.theme !== parsed.theme) return false;
  if (parsed.flavor !== undefined && attrs.flavor !== parsed.flavor) return false;
  if (parsed.scheme !== undefined && attrs.scheme !== parsed.scheme) return false;
  if (parsed.notTheme && attrs.theme !== undefined) return false;
  if (parsed.notFlavor && attrs.flavor !== undefined) return false;
  if (parsed.notSchemeDark && attrs.scheme === 'dark') return false;
  return true;
}

/** Exact Selectors Level 4 specificity for a strictly parsed NetScript generated selector. */
export function generatedSelectorSpecificity(selector: string): number {
  return parseGeneratedSelector(selector)?.specificity ?? -1;
}

/** Collapse CSS comments and whitespace in a selector or at-rule header. */
export function normalizeSelector(selector: string): string {
  return selector.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\s+/g, ' ').trim();
}

/** Parsed top-level declarations and nested `{ ... }` rule blocks inside a CSS rule body. */
export interface ParsedRuleBody {
  readonly declarations: readonly CssDeclaration[];
  readonly nestedBlocks: readonly { readonly header: string; readonly body: string }[];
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

function parseDeclarationText(raw: string): CssDeclaration | undefined {
  const trimmed = raw.replace(/\/\*[\s\S]*?\*\//g, ' ').trim();
  if (!trimmed) return undefined;
  const colon = trimmed.indexOf(':');
  if (colon === -1) return undefined;
  const property = trimmed.slice(0, colon).trim();
  const value = trimmed.slice(colon + 1).trim();
  if (!property || !value) return undefined;
  return { property, value, raw: trimmed };
}

/** Parse declarations and any nested `{ ... }` rule blocks inside a rule body. */
export function parseRuleBody(body: string): ParsedRuleBody {
  const declarations: CssDeclaration[] = [];
  const nestedBlocks: { header: string; body: string }[] = [];
  let start = 0;
  let parenDepth = 0;
  let inString: string | null = null;
  let i = 0;
  const len = body.length;

  while (i < len) {
    const ch = body[i];
    if (inString) {
      if (ch === '\\') i += 2;
      else {
        if (ch === inString) inString = null;
        i++;
      }
      continue;
    }
    if (ch === '/' && body[i + 1] === '*') {
      const close = body.indexOf('*/', i + 2);
      i = close === -1 ? len : close + 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inString = ch;
      i++;
      continue;
    }
    if (ch === '(') {
      parenDepth++;
      i++;
      continue;
    }
    if (ch === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
      i++;
      continue;
    }
    if (ch === ';' && parenDepth === 0) {
      const decl = parseDeclarationText(body.slice(start, i));
      if (decl) declarations.push(decl);
      i++;
      start = i;
      continue;
    }
    if (ch === '{' && parenDepth === 0) {
      const header = normalizeSelector(body.slice(start, i));
      const braceStart = i;
      let depth = 0;
      let nestedString: string | null = null;
      while (i < len) {
        const c = body[i];
        if (nestedString) {
          if (c === '\\') i += 2;
          else {
            if (c === nestedString) nestedString = null;
            i++;
          }
          continue;
        }
        if (c === '/' && body[i + 1] === '*') {
          const close = body.indexOf('*/', i + 2);
          i = close === -1 ? len : close + 2;
          continue;
        }
        if (c === '"' || c === "'") {
          nestedString = c;
          i++;
          continue;
        }
        if (c === '{') depth++;
        else if (c === '}') {
          depth--;
          if (depth === 0) {
            i++;
            break;
          }
        }
        i++;
      }
      const nestedBody = body.slice(braceStart + 1, Math.max(braceStart + 1, i - 1));
      nestedBlocks.push({ header, body: nestedBody });
      start = i;
      continue;
    }
    i++;
  }

  const tail = parseDeclarationText(body.slice(start));
  if (tail) declarations.push(tail);
  return { declarations, nestedBlocks };
}

/** Parse top-level declarations inside a rule body, respecting strings, comments, parens, and nested braces. */
export function parseCssDeclarations(body: string): CssDeclaration[] {
  return [...parseRuleBody(body).declarations];
}
