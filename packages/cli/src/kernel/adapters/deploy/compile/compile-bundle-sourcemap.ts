/**
 * @module deploy/compile/compile-bundle-sourcemap
 *
 * Tokenizes bundled JS outputs and verifies ownership of every surviving
 * executable `new URL(..., import.meta.url)` and dynamic/destructured `import.meta`
 * reference using the emitted ECMA-426 Source Map v3 before accepting a bundle.
 */

import { dirname, fromFileUrl, isAbsolute, normalize, relative, resolve } from '@std/path';

const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const BASE64_LUT = new Int8Array(128).fill(-1);
for (let i = 0; i < BASE64_CHARS.length; i += 1) {
  BASE64_LUT[BASE64_CHARS.charCodeAt(i)] = i;
}

const REGEX_PREFIX_KEYWORDS = new Set([
  'await',
  'case',
  'delete',
  'do',
  'else',
  'in',
  'instanceof',
  'new',
  'of',
  'return',
  'throw',
  'typeof',
  'void',
  'yield',
]);

const CONTROL_PAREN_KEYWORDS = new Set(['for', 'if', 'while', 'with']);

const NON_REGEX_PUNCTUATORS = new Set([']', '}', '++', '--']);

const MULTI_CHAR_PUNCTUATORS = [
  '>>>=',
  '===',
  '!==',
  '>>>',
  '<<=',
  '>>=',
  '**=',
  '??=',
  '&&=',
  '||=',
  '...',
  '=>',
  '?.',
  '++',
  '--',
  '**',
  '<<',
  '>>',
  '<=',
  '>=',
  '==',
  '!=',
  '&&',
  '||',
  '??',
  '+=',
  '-=',
  '*=',
  '/=',
  '%=',
  '&=',
  '|=',
  '^=',
];

export type JsTokenKind =
  | 'ident'
  | 'string'
  | 'template-plain'
  | 'template-part'
  | 'regex'
  | 'number'
  | 'punct';

export interface JsToken {
  readonly kind: JsTokenKind;
  readonly text: string;
  readonly value: string;
  readonly start: number;
  readonly end: number;
}

interface SourceSegment {
  readonly genCol: number;
  readonly sourceIdx: number;
}

interface ParsedSourceMapV3 {
  readonly sourceRoot: string;
  readonly sources: readonly (string | null)[];
  readonly lines: readonly SourceSegment[][];
}

interface RelativeUrlCallsite {
  readonly start: number;
  readonly end: number;
  readonly spec: string;
  readonly cleanSpec: string;
  readonly absTarget: string;
  readonly bundleDefaultAbs: string;
}

/** Outcome of verifying and rewriting relative `import.meta` calls in a bundle. */
export type BundleMetaUrlVerificationResult =
  | { readonly ok: true; readonly content: string; readonly modified: boolean }
  | { readonly ok: false; readonly skipReason: string };

function isIdentStart(ch: number): boolean {
  return (
    (ch >= 65 && ch <= 90) ||
    (ch >= 97 && ch <= 122) ||
    ch === 95 ||
    ch === 36 ||
    ch >= 128
  );
}

function isIdentPart(ch: number): boolean {
  return isIdentStart(ch) || (ch >= 48 && ch <= 57);
}

function isDigit(ch: number): boolean {
  return ch >= 48 && ch <= 57;
}

function isWhitespace(ch: number): boolean {
  return (
    ch === 32 ||
    ch === 9 ||
    ch === 10 ||
    ch === 13 ||
    ch === 11 ||
    ch === 12 ||
    ch === 0xa0
  );
}

function decodeJsStringContent(rawInner: string): string {
  if (!rawInner.includes('\\')) return rawInner;
  let out = '';
  for (let i = 0; i < rawInner.length; i += 1) {
    if (rawInner.charCodeAt(i) !== 92 || i + 1 >= rawInner.length) {
      out += rawInner[i];
      continue;
    }
    i += 1;
    const esc = rawInner[i];
    if (esc === '\n' || esc === '\r') {
      if (esc === '\r' && rawInner[i + 1] === '\n') i += 1;
      continue;
    }
    switch (esc) {
      case 'n':
        out += '\n';
        break;
      case 'r':
        out += '\r';
        break;
      case 't':
        out += '\t';
        break;
      case 'b':
        out += '\b';
        break;
      case 'f':
        out += '\f';
        break;
      case 'v':
        out += '\v';
        break;
      case '0':
        out += '\0';
        break;
      case '\\':
      case "'":
      case '"':
      case '`':
      case '/':
        out += esc;
        break;
      case 'x': {
        const hex = rawInner.slice(i + 1, i + 3);
        if (/^[0-9a-fA-F]{2}$/.test(hex)) {
          out += String.fromCharCode(parseInt(hex, 16));
          i += 2;
        } else {
          out += 'x';
        }
        break;
      }
      case 'u': {
        if (rawInner[i + 1] === '{') {
          const close = rawInner.indexOf('}', i + 2);
          if (close !== -1) {
            const hex = rawInner.slice(i + 2, close);
            if (/^[0-9a-fA-F]+$/.test(hex)) {
              const codePoint = parseInt(hex, 16);
              if (codePoint <= 0x10ffff) {
                out += String.fromCodePoint(codePoint);
                i = close;
                break;
              }
            }
          }
        }
        const hex4 = rawInner.slice(i + 1, i + 5);
        if (/^[0-9a-fA-F]{4}$/.test(hex4)) {
          out += String.fromCharCode(parseInt(hex4, 16));
          i += 4;
        } else {
          out += 'u';
        }
        break;
      }
      default:
        out += esc;
        break;
    }
  }
  return out;
}

function canPrecedingTokenStartRegex(
  tokens: readonly JsToken[],
  lastParenWasControl: boolean,
): boolean {
  if (tokens.length === 0) return true;
  const prev = tokens[tokens.length - 1];
  if (prev.kind === 'ident') {
    const before = tokens.length >= 2 ? tokens[tokens.length - 2] : undefined;
    if (before?.kind === 'punct' && before.text === '.') return false;
    return REGEX_PREFIX_KEYWORDS.has(prev.text);
  }
  if (prev.kind === 'punct') {
    if (prev.text === ')') return lastParenWasControl;
    return !NON_REGEX_PUNCTUATORS.has(prev.text);
  }
  return false;
}

function scanQuotedString(
  code: string,
  start: number,
  quoteCode: number,
): { readonly token: JsToken; readonly nextIndex: number } {
  const len = code.length;
  let i = start + 1;
  while (i < len) {
    const ch = code.charCodeAt(i);
    if (ch === 92) {
      if (
        ch === 92 && i + 1 < len && code.charCodeAt(i + 1) === 13 && i + 2 < len &&
        code.charCodeAt(i + 2) === 10
      ) {
        i += 3;
      } else {
        i += 2;
      }
    } else if (ch === quoteCode) {
      i += 1;
      break;
    } else if (ch === 10 || ch === 13) {
      break;
    } else {
      i += 1;
    }
  }
  const text = code.slice(start, i);
  const innerEnd = text.endsWith(String.fromCharCode(quoteCode)) && i > start + 1 ? i - 1 : i;
  const value = decodeJsStringContent(code.slice(start + 1, innerEnd));
  return {
    token: { kind: 'string', text, value, start, end: i },
    nextIndex: i,
  };
}

function scanTemplateSegment(
  code: string,
  start: number,
  contentStart: number,
  hasLeadingInterpolation: boolean,
): { readonly token: JsToken; readonly nextIndex: number; readonly enteredExpr: boolean } {
  const len = code.length;
  let i = contentStart;
  while (i < len) {
    const ch = code.charCodeAt(i);
    if (ch === 92) {
      i += 2;
    } else if (ch === 96) {
      const end = i + 1;
      const value = hasLeadingInterpolation
        ? ''
        : decodeJsStringContent(code.slice(contentStart, i));
      return {
        token: {
          kind: hasLeadingInterpolation ? 'template-part' : 'template-plain',
          text: code.slice(start, end),
          value,
          start,
          end,
        },
        nextIndex: end,
        enteredExpr: false,
      };
    } else if (ch === 36 && i + 1 < len && code.charCodeAt(i + 1) === 123) {
      const exprStart = i + 2;
      return {
        token: {
          kind: 'template-part',
          text: code.slice(start, exprStart),
          value: '',
          start,
          end: exprStart,
        },
        nextIndex: exprStart,
        enteredExpr: true,
      };
    } else {
      i += 1;
    }
  }
  return {
    token: {
      kind: 'template-part',
      text: code.slice(start, len),
      value: '',
      start,
      end: len,
    },
    nextIndex: len,
    enteredExpr: false,
  };
}

function scanRegexLiteral(
  code: string,
  start: number,
): { readonly token: JsToken; readonly nextIndex: number } {
  const len = code.length;
  let i = start + 1;
  let inCharClass = false;
  while (i < len) {
    const ch = code.charCodeAt(i);
    if (ch === 92) {
      i += 2;
    } else if (ch === 91) {
      inCharClass = true;
      i += 1;
    } else if (ch === 93 && inCharClass) {
      inCharClass = false;
      i += 1;
    } else if (ch === 47 && !inCharClass) {
      i += 1;
      while (i < len && isIdentPart(code.charCodeAt(i))) {
        i += 1;
      }
      break;
    } else if (ch === 10 || ch === 13) {
      break;
    } else {
      i += 1;
    }
  }
  return {
    token: { kind: 'regex', text: code.slice(start, i), value: '', start, end: i },
    nextIndex: i,
  };
}

/**
 * Lightweight JS/TS lexer that distinguishes executable identifiers, strings,
 * plain templates, comments, and regex literals cleanly.
 */
export function tokenizeJs(code: string, options?: { readonly jsx?: boolean }): JsToken[] {
  const tokens: JsToken[] = [];
  const len = code.length;
  let i = 0;
  let braceDepth = 0;
  const templateBraceStack: number[] = [];
  const parenControlStack: boolean[] = [];
  let lastParenWasControl = false;

  while (i < len) {
    const ch = code.charCodeAt(i);
    if (isWhitespace(ch)) {
      i += 1;
      continue;
    }

    if (ch === 47 && i + 1 < len) {
      const next = code.charCodeAt(i + 1);
      if (next === 47) {
        i += 2;
        while (i < len && code.charCodeAt(i) !== 10 && code.charCodeAt(i) !== 13) i += 1;
        continue;
      }
      if (next === 42) {
        i += 2;
        while (i + 1 < len && !(code.charCodeAt(i) === 42 && code.charCodeAt(i + 1) === 47)) i += 1;
        i = i + 1 < len ? i + 2 : len;
        continue;
      }
    }

    if (ch === 39 || ch === 34) {
      const res = scanQuotedString(code, i, ch);
      tokens.push(res.token);
      i = res.nextIndex;
      continue;
    }

    if (ch === 96) {
      const res = scanTemplateSegment(code, i, i + 1, false);
      tokens.push(res.token);
      i = res.nextIndex;
      if (res.enteredExpr) {
        templateBraceStack.push(braceDepth);
        braceDepth += 1;
      }
      continue;
    }

    const prevToken = tokens.length > 0 ? tokens[tokens.length - 1] : undefined;
    const isJsxNonRegexSlash = Boolean(options?.jsx) &&
      prevToken?.kind === 'punct' &&
      (prevToken.text === '<' || prevToken.text === '>');

    if (
      ch === 47 && !isJsxNonRegexSlash && canPrecedingTokenStartRegex(tokens, lastParenWasControl)
    ) {
      const res = scanRegexLiteral(code, i);
      tokens.push(res.token);
      i = res.nextIndex;
      continue;
    }

    if (isIdentStart(ch)) {
      const start = i;
      i += 1;
      while (i < len && isIdentPart(code.charCodeAt(i))) i += 1;
      const text = code.slice(start, i);
      tokens.push({ kind: 'ident', text, value: text, start, end: i });
      continue;
    }

    if (isDigit(ch) || (ch === 46 && i + 1 < len && isDigit(code.charCodeAt(i + 1)))) {
      const start = i;
      i += 1;
      while (i < len) {
        const nc = code.charCodeAt(i);
        if (isIdentPart(nc) || nc === 46) {
          i += 1;
        } else if (
          (nc === 43 || nc === 45) &&
          (code.charCodeAt(i - 1) === 101 || code.charCodeAt(i - 1) === 69)
        ) {
          i += 1;
        } else {
          break;
        }
      }
      const text = code.slice(start, i);
      tokens.push({ kind: 'number', text, value: text, start, end: i });
      continue;
    }

    if (ch === 123) {
      braceDepth += 1;
      tokens.push({ kind: 'punct', text: '{', value: '{', start: i, end: i + 1 });
      i += 1;
      continue;
    }

    if (ch === 125) {
      if (braceDepth > 0) braceDepth -= 1;
      tokens.push({ kind: 'punct', text: '}', value: '}', start: i, end: i + 1 });
      i += 1;
      if (
        templateBraceStack.length > 0 &&
        braceDepth === templateBraceStack[templateBraceStack.length - 1]
      ) {
        templateBraceStack.pop();
        const res = scanTemplateSegment(code, i, i, true);
        tokens.push(res.token);
        i = res.nextIndex;
        if (res.enteredExpr) {
          templateBraceStack.push(braceDepth);
          braceDepth += 1;
        }
      }
      continue;
    }

    if (ch === 40) {
      const prev = tokens.length > 0 ? tokens[tokens.length - 1] : undefined;
      const beforePrev = tokens.length >= 2 ? tokens[tokens.length - 2] : undefined;
      const isControl = prev?.kind === 'ident' &&
        CONTROL_PAREN_KEYWORDS.has(prev.text) &&
        beforePrev?.text !== '.';
      parenControlStack.push(Boolean(isControl));
      tokens.push({ kind: 'punct', text: '(', value: '(', start: i, end: i + 1 });
      i += 1;
      continue;
    }

    if (ch === 41) {
      lastParenWasControl = parenControlStack.pop() ?? false;
      tokens.push({ kind: 'punct', text: ')', value: ')', start: i, end: i + 1 });
      i += 1;
      continue;
    }

    let matchedPunct = code[i];
    for (const candidate of MULTI_CHAR_PUNCTUATORS) {
      if (code.startsWith(candidate, i)) {
        matchedPunct = candidate;
        break;
      }
    }
    tokens.push({
      kind: 'punct',
      text: matchedPunct,
      value: matchedPunct,
      start: i,
      end: i + matchedPunct.length,
    });
    i += matchedPunct.length;
  }

  return tokens;
}

interface LiteralMetaUrlTokenMatch {
  readonly spec: string;
  readonly callStartOffset: number;
  readonly callEndOffset: number;
  readonly importTokenIdx: number;
  readonly importStartOffset: number;
}

function findLiteralMetaUrlTokens(tokens: readonly JsToken[]): LiteralMetaUrlTokenMatch[] {
  const matches: LiteralMetaUrlTokenMatch[] = [];
  for (let k = 0; k + 10 < tokens.length; k += 1) {
    if (
      tokens[k].kind !== 'ident' ||
      tokens[k].text !== 'new' ||
      tokens[k - 1]?.text === '.' ||
      tokens[k + 1].kind !== 'ident' ||
      tokens[k + 1].text !== 'URL' ||
      tokens[k + 2].kind !== 'punct' ||
      tokens[k + 2].text !== '('
    ) {
      continue;
    }
    const specTok = tokens[k + 3];
    if (specTok.kind !== 'string' && specTok.kind !== 'template-plain') {
      continue;
    }
    if (
      tokens[k + 4].kind !== 'punct' ||
      tokens[k + 4].text !== ',' ||
      tokens[k + 5].kind !== 'ident' ||
      tokens[k + 5].text !== 'import' ||
      tokens[k + 6].kind !== 'punct' ||
      tokens[k + 6].text !== '.' ||
      tokens[k + 7].kind !== 'ident' ||
      tokens[k + 7].text !== 'meta' ||
      tokens[k + 8].kind !== 'punct' ||
      tokens[k + 8].text !== '.' ||
      tokens[k + 9].kind !== 'ident' ||
      tokens[k + 9].text !== 'url'
    ) {
      continue;
    }
    const closeIdx = tokens[k + 10]?.text === ')'
      ? k + 10
      : tokens[k + 10]?.text === ',' && tokens[k + 11]?.text === ')'
      ? k + 11
      : -1;
    if (closeIdx === -1) continue;

    matches.push({
      spec: specTok.value,
      callStartOffset: tokens[k].start,
      callEndOffset: tokens[closeIdx].end,
      importTokenIdx: k + 5,
      importStartOffset: tokens[k + 5].start,
    });
  }
  return matches;
}

function decodeVlqSegment(segment: string): number[] | null {
  const values: number[] = [];
  let index = 0;
  while (index < segment.length) {
    let result = 0;
    let shift = 0;
    while (true) {
      if (index >= segment.length) return null;
      const code = segment.charCodeAt(index);
      index += 1;
      const digit = code < 128 ? BASE64_LUT[code] : -1;
      if (digit < 0) return null;
      result |= (digit & 31) << shift;
      shift += 5;
      if ((digit & 32) === 0) break;
    }
    const negative = (result & 1) === 1;
    const magnitude = result >> 1;
    values.push(negative ? -magnitude : magnitude);
  }
  return values.length > 0 ? values : null;
}

function parseSourceMapV3(jsonText: string): ParsedSourceMapV3 | null {
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (!Array.isArray(record.sources) || typeof record.mappings !== 'string') {
    return null;
  }

  const sources: (string | null)[] = record.sources.map((entry) =>
    typeof entry === 'string' ? entry : null
  );
  const sourceRoot = typeof record.sourceRoot === 'string' ? record.sourceRoot : '';
  const rawLines = record.mappings.split(';');
  const lines: SourceSegment[][] = [];
  let sourceIdx = 0;

  for (const rawLine of rawLines) {
    let genCol = 0;
    const segments: SourceSegment[] = [];
    if (rawLine.length > 0) {
      for (const rawSegment of rawLine.split(',')) {
        if (rawSegment.length === 0) continue;
        const fields = decodeVlqSegment(rawSegment);
        if (!fields) return null;
        genCol += fields[0];
        if (fields.length >= 4) {
          sourceIdx += fields[1];
          segments.push({ genCol, sourceIdx });
        } else {
          segments.push({ genCol, sourceIdx: -1 });
        }
      }
    }
    lines.push(segments);
  }

  return { sourceRoot, sources, lines };
}

function computeLineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) {
      starts.push(i + 1);
    }
  }
  return starts;
}

function offsetToLineCol(
  lineStarts: readonly number[],
  offset: number,
): { readonly line: number; readonly col: number } {
  let lo = 0;
  let hi = lineStarts.length - 1;
  let best = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineStarts[mid] <= offset) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return { line: best, col: offset - lineStarts[best] };
}

function lookupSourceAt(map: ParsedSourceMapV3, line: number, col: number): string | null {
  if (line < 0 || line >= map.lines.length) return null;
  const segments = map.lines[line];
  let lo = 0;
  let hi = segments.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (segments[mid].genCol <= col) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (best === -1) return null;
  const idx = segments[best].sourceIdx;
  if (idx < 0 || idx >= map.sources.length) return null;
  const src = map.sources[idx];
  if (!src) return null;
  if (map.sourceRoot && !/^[a-z][a-z0-9+.-]*:/i.test(src) && !src.startsWith('/')) {
    return `${map.sourceRoot}${src}`;
  }
  return src;
}

function resolveLocalSourcePath(bundleDir: string, sourceRef: string): string | null {
  if (sourceRef.startsWith('file://')) {
    try {
      return resolve(fromFileUrl(sourceRef));
    } catch {
      return null;
    }
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(sourceRef)) {
    return null;
  }
  return resolve(bundleDir, sourceRef);
}

function lookupRawSourceAtOffset(
  map: ParsedSourceMapV3,
  lineStarts: readonly number[],
  offset: number,
): string | null {
  const pos = offsetToLineCol(lineStarts, offset);
  return lookupSourceAt(map, pos.line, pos.col);
}

async function fileExists(path: string): Promise<boolean> {
  try {
    const stat = await Deno.stat(path);
    return stat.isFile;
  } catch {
    return false;
  }
}

// Only permit a dynamic base at a worker callsite we can identify, after
// verifying that its source directory equals the emitted bundle directory.
function isDynamicWorkerBase(tokens: readonly JsToken[], idx: number): boolean {
  if (
    tokens[idx - 1]?.text !== ',' || tokens[idx + 3]?.text !== '.' ||
    tokens[idx + 4]?.text !== 'url' || tokens[idx + 5]?.text !== ')'
  ) return false;
  let depth = 0;
  for (let i = idx - 2; i >= 0; i--) {
    if (tokens[i].text === ')') depth++;
    if (tokens[i].text !== '(') continue;
    if (depth-- > 0) continue;
    return tokens[i - 1]?.text === 'URL' && tokens[i - 2]?.text === 'new' &&
      ((tokens[i - 3]?.text === '(' && tokens[i - 4]?.text === 'Worker' &&
        tokens[i - 5]?.text === 'new') ||
        (tokens[i - 3]?.text === ':' && tokens[i - 4]?.text === 'workerUrl'));
  }
  return false;
}

/**
 * Verify every surviving executable `import.meta` occurrence in `rawContent` against the
 * emitted Source Map v3, ignoring string/template/comment text, rejecting ambiguous,
 * unverified, or cross-directory non-literal/destructured usages, and rewriting unambiguous
 * relative `new URL(..., import.meta.url)` calls relative to `bundleDir`.
 */
export async function verifyAndRewriteBundleMetaUrls(
  rawContent: string,
  sourceMapJson: string | null,
  bundleDir: string,
  service?: {
    readonly declaredWorkers: boolean;
    readonly workerBundles: ReadonlyMap<string, string>;
  },
): Promise<BundleMetaUrlVerificationResult> {
  if (!rawContent.includes('import') || !rawContent.includes('meta')) {
    return { ok: true, content: rawContent, modified: false };
  }

  const tokens = tokenizeJs(rawContent);
  const importMetaTokenIndices: number[] = [];
  for (let i = 0; i + 2 < tokens.length; i += 1) {
    if (
      tokens[i].kind === 'ident' &&
      tokens[i].text === 'import' &&
      tokens[i - 1]?.text !== '.' &&
      tokens[i + 1].kind === 'punct' &&
      tokens[i + 1].text === '.' &&
      tokens[i + 2].kind === 'ident' &&
      tokens[i + 2].text === 'meta'
    ) {
      importMetaTokenIndices.push(i);
    }
  }

  if (importMetaTokenIndices.length === 0) {
    return { ok: true, content: rawContent, modified: false };
  }

  if (!sourceMapJson) {
    return {
      ok: false,
      skipReason: 'missing source map to verify import.meta ownership in bundle output',
    };
  }
  const sourceMap = parseSourceMapV3(sourceMapJson);
  if (!sourceMap) {
    return {
      ok: false,
      skipReason: 'invalid source map to verify import.meta ownership in bundle output',
    };
  }

  const resolvedBundleDir = resolve(bundleDir);
  const lineStarts = computeLineStarts(rawContent);
  const handledImportMetaTokens = new Set<number>();
  const targetsBySpec = new Map<string, Set<string>>();
  const callsites: RelativeUrlCallsite[] = [];

  for (const match of findLiteralMetaUrlTokens(tokens)) {
    const trimmedSpec = match.spec.trim();
    const hasWhitespaceOrControl = match.spec !== trimmedSpec || /[\r\n\t]/.test(match.spec);
    if (hasWhitespaceOrControl) continue;
    const isRelativeFileScheme = /^file:(?!\/\/)/i.test(trimmedSpec);
    if (/^[a-z][a-z0-9+.-]*:/i.test(trimmedSpec) && !isRelativeFileScheme) {
      handledImportMetaTokens.add(match.importTokenIdx);
      continue;
    }
    if (isRelativeFileScheme || trimmedSpec.includes('\\')) continue;

    const cleanSpec = trimmedSpec.split('?')[0].split('#')[0];
    if (!cleanSpec || cleanSpec.includes('%')) continue;

    handledImportMetaTokens.add(match.importTokenIdx);

    const startSrc = lookupRawSourceAtOffset(sourceMap, lineStarts, match.callStartOffset);
    const metaSrc = lookupRawSourceAtOffset(sourceMap, lineStarts, match.importStartOffset);
    const startOrigin = startSrc ? resolveLocalSourcePath(resolvedBundleDir, startSrc) : null;
    const metaOrigin = metaSrc ? resolveLocalSourcePath(resolvedBundleDir, metaSrc) : null;
    if (!startOrigin || !metaOrigin || dirname(startOrigin) !== dirname(metaOrigin)) {
      return {
        ok: false,
        skipReason: 'unverified relative import.meta.url ownership in bundle output',
      };
    }

    const originDir = dirname(startOrigin);
    const absTarget = isAbsolute(cleanSpec) ? normalize(cleanSpec) : resolve(originDir, cleanSpec);
    const bundleDefaultAbs = isAbsolute(cleanSpec)
      ? normalize(cleanSpec)
      : resolve(resolvedBundleDir, cleanSpec);

    let targets = targetsBySpec.get(match.spec);
    if (!targets) {
      targets = new Set<string>();
      targetsBySpec.set(match.spec, targets);
    }
    targets.add(absTarget);
    callsites.push({
      start: match.callStartOffset,
      end: match.callEndOffset,
      spec: match.spec,
      cleanSpec,
      absTarget,
      bundleDefaultAbs,
    });
  }

  for (const idx of importMetaTokenIndices) {
    if (handledImportMetaTokens.has(idx)) continue;
    if (
      tokens[idx + 3]?.kind === 'punct' &&
      tokens[idx + 3].text === '.' &&
      tokens[idx + 4]?.kind === 'ident' &&
      tokens[idx + 4].text === 'main'
    ) {
      continue;
    }

    const importSrc = lookupRawSourceAtOffset(sourceMap, lineStarts, tokens[idx].start);
    const metaSrc = lookupRawSourceAtOffset(sourceMap, lineStarts, tokens[idx + 2].start);
    if (
      !importSrc &&
      tokens[idx - 2]?.kind === 'ident' &&
      tokens[idx - 2].text === '__deno_internal_createRequire' &&
      tokens[idx - 1]?.text === '(' &&
      tokens[idx + 3]?.text === '.' &&
      tokens[idx + 4]?.kind === 'ident' &&
      tokens[idx + 4].text === 'url' &&
      tokens[idx + 5]?.text === ')'
    ) {
      continue;
    }

    const importOrigin = importSrc ? resolveLocalSourcePath(resolvedBundleDir, importSrc) : null;
    const metaOrigin = metaSrc ? resolveLocalSourcePath(resolvedBundleDir, metaSrc) : null;
    if (!importOrigin || !metaOrigin || dirname(importOrigin) !== dirname(metaOrigin)) {
      return {
        ok: false,
        skipReason: 'unverified import.meta usage in bundle output',
      };
    }
    if (dirname(importOrigin) !== resolvedBundleDir) {
      return {
        ok: false,
        skipReason: 'cross-directory import.meta usage in bundle output',
      };
    }
    const isDirnameAccess = tokens[idx + 3]?.kind === 'punct' &&
      tokens[idx + 3].text === '.' &&
      tokens[idx + 4]?.kind === 'ident' &&
      tokens[idx + 4].text === 'dirname';
    const declaredWorkerBase = service?.declaredWorkers && isDynamicWorkerBase(tokens, idx);
    if (!isDirnameAccess && !declaredWorkerBase) {
      return {
        ok: false,
        skipReason: 'filename-sensitive import.meta usage in bundle output',
      };
    }
  }

  for (const targets of targetsBySpec.values()) {
    if (targets.size > 1) {
      return {
        ok: false,
        skipReason: 'ambiguous worker import.meta.url references in bundle output',
      };
    }
  }

  const replacements: Array<
    { readonly start: number; readonly end: number; readonly text: string }
  > = [];
  for (const site of callsites) {
    const target = service?.workerBundles.get(site.absTarget) ?? site.absTarget;
    if (!service && target === site.bundleDefaultAbs) continue;
    if (!(await fileExists(target))) {
      return {
        ok: false,
        skipReason: service
          ? `Missing asset ${site.spec}. Provide --include <path> or --worker <path>.`
          : 'unverified relative import.meta.url target in bundle output',
      };
    }
    if (target === site.bundleDefaultAbs) continue;
    let rel = relative(resolvedBundleDir, target).replaceAll('\\', '/');
    if (rel === '') {
      rel = '.';
    } else if (rel !== '.' && !rel.startsWith('./') && !rel.startsWith('../')) {
      rel = `./${rel}`;
    }
    if (/[#?%]/.test(rel)) {
      return {
        ok: false,
        skipReason: 'special-character path in relative import.meta.url target',
      };
    }
    const suffix = site.spec.slice(site.cleanSpec.length);
    replacements.push({
      start: site.start,
      end: site.end,
      text: `new URL(${JSON.stringify(`${rel}${suffix}`)},import.meta.url)`,
    });
  }

  if (replacements.length === 0) {
    return { ok: true, content: rawContent, modified: false };
  }

  let updated = rawContent;
  for (let i = replacements.length - 1; i >= 0; i -= 1) {
    const rep = replacements[i];
    updated = `${updated.slice(0, rep.start)}${rep.text}${updated.slice(rep.end)}`;
  }
  return { ok: true, content: updated, modified: true };
}
