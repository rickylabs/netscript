import type { AppCssConflict } from './theme-contract.ts';

function isIdentChar(ch: string | undefined): boolean {
  if (!ch) return false;
  const code = ch.charCodeAt(0);
  return (code >= 48 && code <= 57) || // 0-9
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    code === 45 || // -
    code === 95 || // _
    code >= 128;
}

function decodeCssEscapes(input: string): string {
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

function readIdentWithEscapes(
  text: string,
  start: number,
): {
  readonly raw: string;
  readonly hasEscape: boolean;
  readonly end: number;
  readonly newlines: number;
} {
  let i = start;
  let hasEscape = false;
  let newlines = 0;
  const len = text.length;
  while (i < len) {
    const ch = text[i];
    if (ch === '\\') {
      hasEscape = true;
      i++;
      if (i >= len) break;
      if (/[0-9a-fA-F]/.test(text[i])) {
        let hexCount = 0;
        while (i < len && hexCount < 6 && /[0-9a-fA-F]/.test(text[i])) {
          i++;
          hexCount++;
        }
        if (i < len && (text[i] === ' ' || text[i] === '\t' || text[i] === '\n')) {
          if (text[i] === '\n') newlines++;
          i++;
        }
      } else {
        if (text[i] === '\n') newlines++;
        i++;
      }
      continue;
    }
    if (isIdentChar(ch)) {
      i++;
      continue;
    }
    break;
  }
  return { raw: text.slice(start, i), hasEscape, end: i, newlines };
}

function skipWsAndComments(
  text: string,
  start: number,
): { readonly end: number; readonly newlines: number; readonly unclosedComment: boolean } {
  let i = start;
  let newlines = 0;
  const len = text.length;
  while (i < len) {
    const ch = text[i];
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\f') {
      i++;
      continue;
    }
    if (ch === '\n') {
      newlines++;
      i++;
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      const close = text.indexOf('*/', i + 2);
      if (close === -1) return { end: len, newlines, unclosedComment: true };
      for (let k = i + 2; k < close; k++) {
        if (text[k] === '\n') newlines++;
      }
      i = close + 2;
      continue;
    }
    break;
  }
  return { end: i, newlines, unclosedComment: false };
}

/** Look ahead from after an `@keyword` to determine whether the at-rule is body-less (`;`/EOF) or has a block (`{`). */
function isBodylessAtRule(text: string, start: number): boolean {
  let i = start;
  const len = text.length;
  let paren = 0;
  let bracket = 0;
  let inString: string | null = null;
  while (i < len) {
    const ch = text[i];
    if (inString) {
      if (ch === '\\') i += 2;
      else if (ch === '\n') {
        inString = null;
        i++;
      } else {
        if (ch === inString) inString = null;
        i++;
      }
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      const close = text.indexOf('*/', i + 2);
      if (close === -1) return true;
      i = close + 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inString = ch;
      i++;
      continue;
    }
    if (ch === '(') paren++;
    else if (ch === ')') paren = Math.max(0, paren - 1);
    else if (ch === '[') bracket++;
    else if (ch === ']') bracket = Math.max(0, bracket - 1);
    else if (paren === 0 && bracket === 0) {
      if (ch === ';') return true;
      if (ch === '{') return false;
      if (ch === '}') return true;
    }
    i++;
  }
  return true;
}

/**
 * Conservative lexical conflict detector for app-owned CSS outside NetScript's generated blocks.
 *
 * Flags:
 * - any occurrence of a checked token name outside the first argument of a valid `var(...)` call;
 * - any backslash escape inside a `--`-prefixed identifier (including escaped leading dashes);
 * - any `@import`, any backslash-escaped at-keyword, and any body-less at-rule other than
 *   `@charset` and `@layer`;
 * - unclosed comments or unclosed string literals.
 *
 * Ordinary component CSS that consumes tokens via `var(--ns-*)` and declares app-owned custom
 * properties (such as `--brand-hero`) is never flagged.
 */
export function scanAppRegionConflicts(
  text: string,
  startLine: number,
  checkedTokens: ReadonlySet<string>,
): readonly AppCssConflict[] {
  const conflicts: AppCssConflict[] = [];
  let i = 0;
  let line = startLine;
  const len = text.length;
  let prevWasIdent = false;

  while (i < len) {
    const ch = text[i];

    if (ch === '\n') {
      line++;
      i++;
      prevWasIdent = false;
      continue;
    }
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\f') {
      i++;
      prevWasIdent = false;
      continue;
    }

    // Comments
    if (ch === '/' && text[i + 1] === '*') {
      const commentLine = line;
      const close = text.indexOf('*/', i + 2);
      if (close === -1) {
        conflicts.push({
          line: commentLine,
          token: 'comment',
          reason: `cannot verify: unclosed comment in app CSS at line ${commentLine}`,
        });
        break;
      }
      for (let k = i + 2; k < close; k++) {
        if (text[k] === '\n') line++;
      }
      i = close + 2;
      prevWasIdent = false;
      continue;
    }

    // Quoted strings
    if (ch === '"' || ch === "'") {
      const quote = ch;
      const stringLine = line;
      i++;
      let closed = false;
      while (i < len) {
        const c = text[i];
        if (c === '\\') {
          if (text[i + 1] === '\n') line++;
          i += 2;
          continue;
        }
        if (c === '\n') {
          // Unescaped newline breaks a CSS string token.
          break;
        }
        if (c === quote) {
          closed = true;
          i++;
          break;
        }
        i++;
      }
      if (!closed) {
        conflicts.push({
          line: stringLine,
          token: 'string',
          reason: `cannot verify: unclosed string in app CSS at line ${stringLine}`,
        });
      }
      prevWasIdent = false;
      continue;
    }

    // At-rules: flag @import, escaped at-keywords, and body-less at-rules other than @charset/@layer.
    if (ch === '@') {
      const atLine = line;
      const ident = readIdentWithEscapes(text, i + 1);
      line += ident.newlines;
      if (ident.raw.length > 0) {
        const decoded = decodeCssEscapes(ident.raw).toLowerCase();
        if (ident.hasEscape) {
          conflicts.push({
            line: atLine,
            token: `@${ident.raw}`,
            reason:
              `cannot verify: backslash escape in at-rule "@${ident.raw}" in app CSS at line ${atLine}`,
          });
        } else if (decoded === 'import') {
          conflicts.push({
            line: atLine,
            token: '@import',
            reason: `cannot verify: @import in app CSS at line ${atLine}`,
          });
        } else if (
          decoded !== 'charset' && decoded !== 'layer' && isBodylessAtRule(text, ident.end)
        ) {
          conflicts.push({
            line: atLine,
            token: `@${decoded}`,
            reason: `cannot verify: body-less at-rule @${decoded} in app CSS at line ${atLine}`,
          });
        }
        i = ident.end;
      } else {
        i++;
      }
      prevWasIdent = false;
      continue;
    }

    // Recognize unescaped `var(` consuming a `--` custom property as its first argument.
    if (
      !prevWasIdent &&
      (ch === 'v' || ch === 'V') &&
      (text[i + 1] === 'a' || text[i + 1] === 'A') &&
      (text[i + 2] === 'r' || text[i + 2] === 'R') &&
      text[i + 3] === '('
    ) {
      i += 4;
      const afterOpen = skipWsAndComments(text, i);
      line += afterOpen.newlines;
      if (afterOpen.unclosedComment) {
        conflicts.push({
          line,
          token: 'comment',
          reason: `cannot verify: unclosed comment inside var() in app CSS at line ${line}`,
        });
        break;
      }
      i = afterOpen.end;

      // Consume the first argument custom-property reference if well-formed and unescaped.
      if (i < len && (text[i] === '-' || text[i] === '\\')) {
        const argLine = line;
        const arg = readIdentWithEscapes(text, i);
        line += arg.newlines;
        const decodedArg = arg.hasEscape ? decodeCssEscapes(arg.raw) : arg.raw;
        if (arg.hasEscape && (arg.raw.startsWith('--') || decodedArg.startsWith('--'))) {
          conflicts.push({
            line: argLine,
            token: decodedArg,
            reason:
              `cannot verify ${decodedArg} at line ${argLine} (backslash escape in custom property "${arg.raw}")`,
          });
          i = arg.end;
          prevWasIdent = true;
          continue;
        }
        const afterArg = skipWsAndComments(text, arg.end);
        if (afterArg.unclosedComment) {
          line += afterArg.newlines;
          conflicts.push({
            line: argLine,
            token: 'comment',
            reason: `cannot verify: unclosed comment inside var() in app CSS at line ${argLine}`,
          });
          break;
        }
        const delimiter = text[afterArg.end];
        if (arg.raw.startsWith('--') && (delimiter === ')' || delimiter === ',')) {
          // Valid `var(--prop)` or `var(--prop, fallback)` reference: allowed.
          line += afterArg.newlines;
          i = afterArg.end + 1;
          prevWasIdent = false;
          continue;
        }
        // Not a closed/valid `var(--prop)` reference — flag if it is a checked token.
        if (arg.raw.startsWith('--') && checkedTokens.has(arg.raw)) {
          conflicts.push({
            line: argLine,
            token: arg.raw,
            reason:
              `cannot verify ${arg.raw} at line ${argLine} (malformed var() or occurrence outside var() in app CSS)`,
          });
        }
        i = arg.end;
        prevWasIdent = true;
        continue;
      }
      prevWasIdent = false;
      continue;
    }

    // Identifiers (including custom properties and backslash-escaped leading dashes like `\2d\2d...`)
    if (isIdentChar(ch) || ch === '\\') {
      const identLine = line;
      const ident = readIdentWithEscapes(text, i);
      line += ident.newlines;
      if (ident.raw.length > 0) {
        const decoded = ident.hasEscape ? decodeCssEscapes(ident.raw) : ident.raw;
        if (ident.hasEscape && (ident.raw.startsWith('--') || decoded.startsWith('--'))) {
          conflicts.push({
            line: identLine,
            token: decoded,
            reason:
              `cannot verify ${decoded} at line ${identLine} (backslash escape in custom property "${ident.raw}")`,
          });
        } else if (ident.raw.startsWith('--') && checkedTokens.has(ident.raw)) {
          conflicts.push({
            line: identLine,
            token: ident.raw,
            reason:
              `cannot verify ${ident.raw} at line ${identLine} (referenced or declared outside var() in app CSS)`,
          });
        }
        i = ident.end;
        prevWasIdent = true;
        continue;
      }
    }

    i++;
    prevWasIdent = false;
  }

  return conflicts;
}
