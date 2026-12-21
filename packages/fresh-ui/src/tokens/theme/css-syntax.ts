import { TOKEN_PRESETS } from '../domain/token-presets.ts';
import type {
  CssDeclaration,
  CssTokenScheme,
  GeneratedCssViolation,
  ParsedGeneratedSelector,
  ThemeAreaName,
  TopLevelCssBlock,
} from './theme-contract.ts';

export type { ParsedGeneratedSelector };

/** Exact area selector suffixes permitted inside NetScript-generated brand blocks. */
export const AREA_SELECTOR_SUFFIXES: Readonly<Record<ThemeAreaName, readonly string[]>> = {
  sidebar: [
    ".ns-dashboard:not([data-sidebar-presentation='top']) > .ns-dashboard__sidebar",
    // SidebarToggle opens only the mobile drawer and closes it on a desktop resize.
    ".ns-dashboard[data-sidebar-presentation='top'] > .ns-dashboard__sidebar[data-state='open']",
    // A closing drawer is already inert while it slides out. Desktop navigation is never inert.
    ".ns-dashboard[data-sidebar-presentation='top'] > .ns-dashboard__sidebar[inert]",
  ],
  topbar: [
    '.ns-dashboard__topbar',
    ".ns-dashboard[data-sidebar-presentation='top']::before",
    ".ns-dashboard[data-sidebar-presentation='top'] > .ns-dashboard__sidebar:not([data-state='open']):not([inert])",
  ],
};

const AREA_BY_SUFFIX: ReadonlyMap<string, ThemeAreaName> = new Map(
  (Object.entries(AREA_SELECTOR_SUFFIXES) as [ThemeAreaName, readonly string[]][]).flatMap(
    ([area, suffixes]) => suffixes.map((suffix) => [suffix, area] as const),
  ),
);

const KNOWN_LANGUAGES = new Set<string>(TOKEN_PRESETS.map((preset) => preset.language));
const KNOWN_FLAVORS = new Set<string>(
  TOKEN_PRESETS.map((preset) => preset.flavor).filter((f): f is string => Boolean(f)),
);
const PARSED_SELECTOR_CACHE = new Map<string, ParsedGeneratedSelector | null>();

/** Parse a single selector strictly against NetScript's finite emitted selector grammar. */
export function parseGeneratedSelector(selector: string): ParsedGeneratedSelector | undefined {
  const cached = PARSED_SELECTOR_CACHE.get(selector);
  if (cached !== undefined) return cached ?? undefined;
  const parsed = parseGeneratedSelectorUncached(selector);
  if (PARSED_SELECTOR_CACHE.size >= 512) PARSED_SELECTOR_CACHE.clear();
  PARSED_SELECTOR_CACHE.set(selector, parsed ?? null);
  return parsed;
}

function parseRootGeneratedSelector(s: string): ParsedGeneratedSelector | undefined {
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

function parseGeneratedSelectorUncached(selector: string): ParsedGeneratedSelector | undefined {
  const s = selector.trim();
  if (!s || /[\\]|\/\*/.test(s)) return undefined;
  const space = s.indexOf(' ');
  if (space === -1) return parseRootGeneratedSelector(s);
  const rootPart = s.slice(0, space);
  const suffix = s.slice(space + 1);
  const area = AREA_BY_SUFFIX.get(suffix);
  if (!area) return undefined;
  const rootParsed = parseRootGeneratedSelector(rootPart);
  if (!rootParsed) return undefined;
  return { ...rootParsed, raw: s, area };
}

/** Match an already-parsed NetScript generated selector against concrete `<html>` attributes. */
export function matchesParsedGeneratedSelector(
  parsed: ParsedGeneratedSelector,
  attrs: { readonly theme?: string; readonly flavor?: string; readonly scheme?: CssTokenScheme },
): boolean {
  if (parsed.isRoot) return true;
  if (parsed.theme !== undefined && attrs.theme !== parsed.theme) return false;
  if (parsed.flavor !== undefined && attrs.flavor !== parsed.flavor) return false;
  if (parsed.scheme !== undefined && attrs.scheme !== parsed.scheme) return false;
  if (parsed.notTheme && attrs.theme !== undefined) return false;
  if (parsed.notFlavor && attrs.flavor !== undefined) return false;
  if (parsed.notSchemeDark && attrs.scheme === 'dark') return false;
  return true;
}

/** Match a strictly parsed NetScript generated selector against concrete `<html>` attributes. */
export function matchesGeneratedSelector(
  selector: string,
  attrs: { readonly theme?: string; readonly flavor?: string; readonly scheme?: CssTokenScheme },
): boolean {
  const parsed = parseGeneratedSelector(selector);
  return parsed ? matchesParsedGeneratedSelector(parsed, attrs) : false;
}

/** Exact Selectors Level 4 specificity for a strictly parsed NetScript generated selector. */
export function generatedSelectorSpecificity(selector: string): number {
  return parseGeneratedSelector(selector)?.specificity ?? -1;
}

/** Count LF newlines in `text.slice(start, end)` in O(end - start) time. */
export function countNewlines(text: string, start: number, end: number): number {
  let count = 0;
  const stop = Math.min(end, text.length);
  for (let i = Math.max(0, start); i < stop; i++) {
    if (text.charCodeAt(i) === 10) count++;
  }
  return count;
}

/** Compute 1-based line number for a character offset in LF-normalized text. */
export function lineAtOffset(text: string, offset: number): number {
  return 1 + countNewlines(text, 0, offset);
}

/** Skip whitespace and closed CSS comments starting at `index`, tracking 1-based `line` incrementally. */
export function skipWsAndComments(
  text: string,
  index: number,
  currentLine: number,
): { readonly index: number; readonly line: number; readonly error?: GeneratedCssViolation } {
  let i = index;
  let line = currentLine;
  const len = text.length;
  while (i < len) {
    while (i < len) {
      const code = text.charCodeAt(i);
      if (code === 10) {
        line++;
        i++;
      } else if (code === 32 || code === 9 || code === 13 || code === 12) {
        i++;
      } else {
        break;
      }
    }
    if (i + 1 < len && text.charCodeAt(i) === 47 && text.charCodeAt(i + 1) === 42) {
      const close = text.indexOf('*/', i + 2);
      if (close === -1) {
        return {
          index: len,
          line,
          error: { line, reason: `cannot verify: unclosed comment at line ${line}` },
        };
      }
      line += countNewlines(text, i + 2, close);
      i = close + 2;
      continue;
    }
    break;
  }
  return { index: i, line };
}

/** Validate preamble before the first generated block: only whitespace, comments, or `@charset`. */
export function scanAllowedPreamble(
  text: string,
  baseLine: number,
): {
  readonly endIndex: number;
  readonly endLine: number;
  readonly violation?: GeneratedCssViolation;
} {
  let i = 0;
  let line = baseLine;
  while (i < text.length) {
    const skipped = skipWsAndComments(text, i, line);
    if (skipped.error) return { endIndex: i, endLine: skipped.line, violation: skipped.error };
    i = skipped.index;
    line = skipped.line;
    if (i >= text.length) return { endIndex: i, endLine: line };
    const charset = text.slice(i).match(/^@charset\s+(?:"[^"\r\n]*"|'[^'\r\n]*')\s*;/i);
    if (charset) {
      line += countNewlines(text, i, i + charset[0].length);
      i += charset[0].length;
      continue;
    }
    return { endIndex: i, endLine: line };
  }
  return { endIndex: i, endLine: line };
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
