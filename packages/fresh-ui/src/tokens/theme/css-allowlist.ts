import type { CssTokenScheme } from './theme-contract.ts';

const QUOTED_ATTR_ATOM = String
  .raw`\[(?:data-theme|data-flavor|data-scheme)(?:=(?:'[^'\\]*'|"[^"\\]*"))?\]`;
const NOT_QUOTED_ATTR_ATOM = String.raw`:not\(\s*${QUOTED_ATTR_ATOM}\s*\)`;
const ATTR_OR_NOT_ATOM = `(?:${QUOTED_ATTR_ATOM}|${NOT_QUOTED_ATTR_ATOM})`;

/**
 * Strict allowlist of root selectors modeled exactly by the CSS contrast cascade:
 * `:root`, `html`, or a single compound of quoted `data-theme`/`data-flavor`/`data-scheme`
 * attribute selectors (and `:not([...])` negations of those) on `:root` or `html`.
 */
const ALLOWED_SELECTOR_RE = new RegExp(
  `^(?:(?:html|:root)(?:${ATTR_OR_NOT_ATOM})*|${ATTR_OR_NOT_ATOM}+)$`,
);

/** Collapse CSS comments and whitespace in a selector or at-rule header. */
export function normalizeSelector(selector: string): string {
  return selector.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\s+/g, ' ').trim();
}

/** Decode CSS Syntax Level 3 escape sequences (e.g. `--ns-primary-f\67` -> `--ns-primary-fg`). */
export function decodeCssEscapes(input: string): string {
  return input.replace(/\\([0-9a-fA-F]{1,6}[ \t\r\n\f]?|.)/g, (_match, seq: string) => {
    if (/^[0-9a-fA-F]/.test(seq)) {
      const codePoint = Number.parseInt(seq.trim(), 16);
      if (
        !Number.isFinite(codePoint) || codePoint === 0 || codePoint > 0x10ffff ||
        (codePoint >= 0xd800 && codePoint <= 0xdfff)
      ) {
        return '\ufffd';
      }
      return String.fromCodePoint(codePoint);
    }
    return seq;
  });
}

/** True when a custom property name uses canonical unescaped ASCII identifier characters. */
export function isCanonicalCustomPropertyName(raw: string, canonical: string): boolean {
  return raw === canonical && /^--[a-zA-Z0-9_-]+$/.test(raw);
}

/** True when a declaration value carries a CSS `!important` flag (including escaped forms). */
export function hasImportantFlag(value: string): boolean {
  let inString: string | null = null;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (inString) {
      if (ch === '\\') i++;
      else if (ch === inString) inString = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inString = ch;
      continue;
    }
    if (ch === '!') {
      const tail = decodeCssEscapes(value.slice(i + 1)).trim();
      if (/^important\b/i.test(tail)) return true;
    }
  }
  return false;
}

/** Split a CSS selector list on top-level commas, preserving commas inside `(...)`, `[...]`, or quotes. */
export function splitTopLevelSelectors(header: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  let inString: string | null = null;
  for (let i = 0; i < header.length; i++) {
    const ch = header[i];
    if (inString) {
      if (ch === '\\') i++;
      else if (ch === inString) inString = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inString = ch;
      continue;
    }
    if (ch === '(') parenDepth++;
    else if (ch === ')') parenDepth = Math.max(0, parenDepth - 1);
    else if (ch === '[') bracketDepth++;
    else if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1);
    else if (ch === ',' && parenDepth === 0 && bracketDepth === 0) {
      const part = header.slice(start, i).trim().replace(/\s+/g, ' ');
      if (part) parts.push(part);
      start = i + 1;
    }
  }
  const tail = header.slice(start).trim().replace(/\s+/g, ' ');
  if (tail) parts.push(tail);
  return parts;
}

/** True only for `:root`, `html`, or a single compound of quoted theme/scheme attribute selectors. */
export function isAllowedTokenSelector(selector: string): boolean {
  return ALLOWED_SELECTOR_RE.test(selector.trim());
}

/**
 * True only for positive `@supports` feature queries composed of `(property: value)` clauses
 * joined strictly by `and` (rejecting `not`, `or`, `selector(...)`, etc.).
 */
export function isPositiveSupportsHeader(header: string): boolean {
  const normalized = normalizeSelector(header);
  if (!/^@supports\s+/i.test(normalized)) return false;
  const condition = normalized.replace(/^@supports\s+/i, '').trim();
  if (!condition.startsWith('(')) return false;

  let i = 0;
  let clauseCount = 0;
  while (i < condition.length) {
    while (i < condition.length && /\s/.test(condition[i])) i++;
    if (i >= condition.length) break;
    if (clauseCount > 0) {
      const rest = condition.slice(i);
      const andMatch = rest.match(/^and(?=\s*\()/i);
      if (!andMatch) return false;
      i += andMatch[0].length;
      while (i < condition.length && /\s/.test(condition[i])) i++;
    }
    if (condition[i] !== '(') return false;
    const start = i;
    let depth = 0;
    let inString: string | null = null;
    while (i < condition.length) {
      const ch = condition[i];
      if (inString) {
        if (ch === '\\') i += 2;
        else {
          if (ch === inString) inString = null;
          i++;
        }
        continue;
      }
      if (ch === '"' || ch === "'") {
        inString = ch;
        i++;
        continue;
      }
      if (ch === '(') depth++;
      else if (ch === ')') {
        depth--;
        if (depth === 0) {
          i++;
          break;
        }
      }
      i++;
    }
    if (depth !== 0) return false;
    const inner = condition.slice(start + 1, i - 1).trim();
    if (!inner.includes(':')) return false;
    if (/(?:^|[\s(])(?:not|or)(?=[\s(]|$)/i.test(inner)) return false;
    if (/\b(?:selector|font-tech|font-format)\s*\(/i.test(inner)) return false;
    clauseCount++;
  }
  return clauseCount > 0;
}

/** Classify `@media` queries into modeled `prefers-color-scheme` or unsupported at-rule. */
export function classifyMediaQuery(header: string): {
  readonly mediaScheme?: CssTokenScheme;
  readonly unsupportedAtRule?: string;
} {
  const normalized = normalizeSelector(header);
  const match = normalized.match(
    /^@media\s+(?:(?:screen|all)\s+and\s+)?\(\s*prefers-color-scheme\s*:\s*(light|dark)\s*\)$/i,
  );
  if (match) {
    return { mediaScheme: match[1].toLowerCase() as CssTokenScheme };
  }
  return { unsupportedAtRule: normalized };
}

/**
 * True when an allowlisted selector inside `@media (prefers-color-scheme: mediaScheme)` does not
 * target the opposite color scheme (which can activate when OS preference differs from `data-scheme`).
 */
export function isSelectorConsistentWithMediaScheme(
  selector: string,
  mediaScheme: CssTokenScheme,
): boolean {
  const opposite: CssTokenScheme = mediaScheme === 'light' ? 'dark' : 'light';
  const negations = [...selector.matchAll(/:not\(\s*([^)]+)\s*\)/g)].map((m) => m[1].trim());
  const positive = selector.replace(/:not\(\s*[^)]+\s*\)/g, '');

  for (const [, name, expected] of positive.matchAll(/\[([a-z-]+)(?:=['"]([^'"]+)['"])?\]/g)) {
    if ((name === 'data-scheme' || name === 'data-theme') && expected === opposite) {
      return false;
    }
  }
  for (const negated of negations) {
    const match = negated.match(/^\[([a-z-]+)(?:=['"]([^'"]+)['"])?\]$/);
    if (!match) continue;
    const [, name, expected] = match;
    if ((name === 'data-scheme' || name === 'data-theme') && expected === mediaScheme) {
      return false;
    }
  }
  return true;
}

/** Exact Selectors Level 4 specificity `(0, b, c)` encoded as `b * 100 + c` for allowlisted selectors. */
export function selectorSpecificity(selector: string): number {
  let b = 0;
  let c = 0;
  const normalized = selector.replace(/:not\(([^)]+)\)/g, (_m, inner: string) => {
    b += (inner.match(/\[[^\]]+\]/g) ?? []).length;
    return '';
  });
  if (normalized.startsWith('html')) c += 1;
  if (normalized.includes(':root')) b += 1;
  b += (normalized.match(/\[[^\]]+\]/g) ?? []).length;
  return b * 100 + c;
}

/** Match an allowlisted root selector against active preset attributes for one scheme. */
export function matchesSelector(
  selector: string,
  attrs: { readonly theme?: string; readonly flavor?: string; readonly scheme: CssTokenScheme },
): boolean {
  const s = selector.trim();
  if (!isAllowedTokenSelector(s)) return false;
  if (s === ':root' || s === 'html') return true;

  const negations = [...s.matchAll(/:not\(\s*([^)]+)\s*\)/g)].map((match) => match[1].trim());
  const positive = s.replace(/:not\(\s*[^)]+\s*\)/g, '');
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
    if (!attrMatch) return false;
    if (checkAttr(attrMatch[1], attrMatch[2])) return false;
  }

  return true;
}
