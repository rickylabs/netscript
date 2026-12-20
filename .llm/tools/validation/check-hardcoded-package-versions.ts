#!/usr/bin/env -S deno run --allow-read
/**
 * Reject fixed NetScript package version literals in published framework source files.
 *
 * Published modules under `packages/` and `plugins/` must report their package version from
 * release-refreshed generated metadata (`package-metadata.generated.ts` /
 * `publish-assets.generated.ts`), never from a hand-coded version literal that drifts on every
 * release (#3096, #3097).
 *
 * Three rules, one scan over published source files (excluding `*.generated.ts`, tests, testing
 * helpers, fixtures, examples, docs, and unpublished workspace members with `"publish": false`):
 *
 * 1. **NetScript identity object (`netscript-identity-version`)** — an object literal declaring a
 *    NetScript `name` (`netscript`, `netscript-*`, `netscript.*`, `@netscript/*`) alongside a
 *    fixed SemVer `version` literal (or local string constant), including inside embedded
 *    HTML/JS template strings such as MCP App inspector pages.
 * 2. **MCP peer/app/host info (`mcp-info-fixed-version`)** — a `clientInfo`, `hostInfo`,
 *    `appInfo`, or `serverInfo` object literal carrying a fixed SemVer `version` literal (or local
 *    string constant).
 * 3. **Fixed `0.0.<n>` version property (`fixed-netscript-version-property`)** — any object
 *    `version` property carrying a direct inline non-zero `0.0.x` string literal (e.g. `'0.0.1'`,
 *    `'0.0.10'`, `'0.0.12'`).
 *
 * Deliberate exceptions may use an inline `package-version-literal-ok: <reason>` marker; an empty
 * reason fails closed.
 */
import { walk } from 'jsr:@std/fs@^1/walk';
import { dirname, relative } from 'jsr:@std/path@^1';

const DEFAULT_ROOTS = ['packages', 'plugins'] as const;
const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.mts']);
const ALLOW_MARKER = 'package-version-literal-ok:';

const SEMVER_LITERAL =
  /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const NONZERO_ZERO_ZERO_SEMVER = /^0\.0\.[1-9]\d*(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const NETSCRIPT_IDENTITY_NAME = /^(?:@netscript\/|netscript(?:$|[-._:\s]))/i;
const MCP_INFO_PREFIX =
  /\b(?:clientInfo|hostInfo|appInfo|serverInfo)\s*(?::|=|\?\?|\|\|)\s*(?:[A-Za-z0-9_$.]+\s*(?:\?\?|\|\|)\s*)?$/;
const REGEX_PREV_KEYWORDS = new Set([
  'return',
  'case',
  'throw',
  'in',
  'of',
  'typeof',
  'void',
  'delete',
  'new',
  'yield',
  'await',
  'else',
]);
const REGEX_PREV_PUNCT = new Set([
  '(',
  '[',
  '{',
  ',',
  ';',
  ':',
  '=',
  '!',
  '?',
  '&',
  '|',
  '^',
  '~',
  '+',
  '-',
  '*',
  '%',
  '<',
  '>',
]);

export type HardcodedVersionRule =
  | 'netscript-identity-version'
  | 'mcp-info-fixed-version'
  | 'fixed-netscript-version-property'
  | 'empty-allowance';

export interface HardcodedVersionFinding {
  readonly path: string;
  readonly line: number;
  readonly rule: HardcodedVersionRule;
  readonly version: string;
  readonly message: string;
}

export interface HardcodedVersionAllowance {
  readonly path: string;
  readonly line: number;
  readonly reason: string;
}

export interface HardcodedVersionScanResult {
  readonly scannedFiles: number;
  readonly findings: readonly HardcodedVersionFinding[];
  readonly allowances: readonly HardcodedVersionAllowance[];
}

function normalized(path: string): string {
  return path.replaceAll('\\', '/');
}

function hasSourceExtension(path: string): boolean {
  return [...SOURCE_EXTENSIONS].some((suffix) => path.endsWith(suffix));
}

function isExcludedPath(path: string): boolean {
  const value = `/${normalized(path)}`;
  const name = value.slice(value.lastIndexOf('/') + 1);
  return value.includes('/tests/') ||
    value.includes('/test/') ||
    value.includes('/testing/') ||
    value.includes('/fixtures/') ||
    value.includes('/__fixtures__/') ||
    value.includes('/examples/') ||
    value.includes('/docs/') ||
    value.includes('/scripts/') ||
    value.includes('/e2e/') ||
    value.includes('/node_modules/') ||
    value.includes('/.generated/') ||
    name.endsWith('_test.ts') ||
    name.endsWith('_test.tsx') ||
    name.endsWith('.test.ts') ||
    name.endsWith('.test.tsx') ||
    name.endsWith('.generated.ts') ||
    name.endsWith('.generated.tsx');
}

/** Return true if `/` at `slashIndex` can legally start a JS regex literal. */
function canStartRegexLiteral(source: string, slashIndex: number): boolean {
  let cursor = slashIndex - 1;
  while (cursor >= 0 && /\s/.test(source[cursor]!)) cursor--;
  if (cursor < 0) return true;
  const ch = source[cursor]!;
  // TSX closing tag `</Tag>` has `<` immediately before `/`; never a regex.
  if (
    ch === '<' && source[slashIndex + 1] !== undefined && /[A-Za-z>]/.test(source[slashIndex + 1]!)
  ) {
    return false;
  }
  if (REGEX_PREV_PUNCT.has(ch)) return true;
  if (/[A-Za-z0-9_$]/.test(ch)) {
    let start = cursor;
    while (start > 0 && /[A-Za-z0-9_$]/.test(source[start - 1]!)) start--;
    return REGEX_PREV_KEYWORDS.has(source.slice(start, cursor + 1));
  }
  return false;
}

/** If `/` at `index` starts a valid single-line regex literal, return its closing `/` index. */
function trySkipRegexLiteral(source: string, index: number): number | undefined {
  if (source[index] !== '/' || source[index + 1] === '/' || source[index + 1] === '*') {
    return undefined;
  }
  if (!canStartRegexLiteral(source, index)) return undefined;
  let inClass = false;
  let escaped = false;
  for (let cursor = index + 1; cursor < source.length; cursor++) {
    const ch = source[cursor]!;
    if (ch === '\n' || ch === '\r') return undefined;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === '[') {
      inClass = true;
      continue;
    }
    if (ch === ']') {
      inClass = false;
      continue;
    }
    if (ch === '/' && !inClass) return cursor;
  }
  return undefined;
}

function maskComments(source: string): string {
  const chars = [...source];
  let quote: "'" | '"' | '`' | undefined;
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  const templateBraceDepths: number[] = [];

  for (let index = 0; index < chars.length; index++) {
    const current = chars[index]!;
    const next = chars[index + 1];

    if (lineComment) {
      if (current === '\n') lineComment = false;
      else chars[index] = ' ';
      continue;
    }
    if (blockComment) {
      if (current === '*' && next === '/') {
        chars[index] = ' ';
        chars[index + 1] = ' ';
        blockComment = false;
        index++;
      } else if (current !== '\n') {
        chars[index] = ' ';
      }
      continue;
    }
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (current === '\\') {
        escaped = true;
      } else if ((quote === "'" || quote === '"') && (current === '\n' || current === '\r')) {
        // Single/double-quoted JS strings cannot span an unescaped newline (prevents JSX prose
        // apostrophes like `Don't` from swallowing subsequent lines).
        quote = undefined;
      } else if (quote === '`' && current === '$' && next === '{') {
        templateBraceDepths.push(1);
        quote = undefined;
        index++;
      } else if (current === quote) {
        quote = undefined;
      }
      continue;
    }
    if (templateBraceDepths.length > 0) {
      if (current === '{') {
        templateBraceDepths[templateBraceDepths.length - 1]++;
      } else if (current === '}') {
        templateBraceDepths[templateBraceDepths.length - 1]--;
        if (templateBraceDepths[templateBraceDepths.length - 1] === 0) {
          templateBraceDepths.pop();
          quote = '`';
          continue;
        }
      }
    }
    if (current === "'" || current === '"' || current === '`') {
      quote = current;
      continue;
    }
    if (current === '/' && next === '/') {
      chars[index] = ' ';
      chars[index + 1] = ' ';
      lineComment = true;
      index++;
      continue;
    }
    if (current === '/' && next === '*') {
      chars[index] = ' ';
      chars[index + 1] = ' ';
      blockComment = true;
      index++;
      continue;
    }
    if (current === '/') {
      const regexEnd = trySkipRegexLiteral(source, index);
      if (regexEnd !== undefined) {
        index = regexEnd;
      }
    }
  }
  return chars.join('');
}

function lineNumberAt(source: string, offset: number): number {
  let line = 1;
  for (let index = 0; index < offset; index++) {
    if (source.charCodeAt(index) === 10) line++;
  }
  return line;
}

function sourceLine(lines: readonly string[], line: number): string {
  return lines[line - 1] ?? '';
}

function collectLocalStringConstants(masked: string): Map<string, string> {
  const constants = new Map<string, string>();
  const pattern =
    /\bconst\s+([A-Za-z_$][A-Za-z0-9_$]*)(?:\s*:\s*string)?\s*=\s*(?:'([^'\\\r\n]*)'|"([^"\\\r\n]*)"|`([^`\\$\r\n]*)`)(?:\s+as\s+const)?/g;
  for (const match of masked.matchAll(pattern)) {
    const name = match[1]!;
    const value = match[2] ?? match[3] ?? match[4] ?? '';
    if (!constants.has(name)) constants.set(name, value);
  }
  return constants;
}

interface ParsedProperty {
  readonly key: string;
  readonly stringValue?: string;
  readonly isDirectLiteral: boolean;
  readonly offset: number;
}

/** Skip a quoted string literal starting at `index`, returning the index of the closing quote. */
function skipQuotedString(source: string, index: number): number {
  const quote = source[index]!;
  let escaped = false;
  for (let cursor = index + 1; cursor < source.length; cursor++) {
    const ch = source[cursor]!;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if ((quote === "'" || quote === '"') && (ch === '\n' || ch === '\r')) {
      return cursor;
    }
    if (quote === '`' && ch === '$' && source[cursor + 1] === '{') {
      cursor = findMatchingDelimiter(source, cursor + 1, '{', '}');
      continue;
    }
    if (ch === quote) return cursor;
  }
  return source.length - 1;
}

/** Find matching closing delimiter for `open` at `start`, skipping strings, regexes, and nested pairs. */
function findMatchingDelimiter(
  source: string,
  start: number,
  open: string,
  close: string,
): number {
  let depth = 0;
  for (let cursor = start; cursor < source.length; cursor++) {
    const ch = source[cursor]!;
    if (ch === "'" || ch === '"' || ch === '`') {
      cursor = skipQuotedString(source, cursor);
      continue;
    }
    if (ch === '/') {
      const regexEnd = trySkipRegexLiteral(source, cursor);
      if (regexEnd !== undefined) {
        cursor = regexEnd;
        continue;
      }
    }
    if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return cursor;
    }
  }
  return source.length - 1;
}

/**
 * Extract direct `key: value` properties at depth 0 inside an object literal slice
 * (between `{` at `openIndex` and `}` at `closeIndex`).
 */
function extractDirectProperties(
  source: string,
  openIndex: number,
  closeIndex: number,
  localConstants: ReadonlyMap<string, string>,
): ParsedProperty[] {
  const properties: ParsedProperty[] = [];
  let cursor = openIndex + 1;

  while (cursor < closeIndex) {
    while (cursor < closeIndex && /[\s,;]/.test(source[cursor]!)) cursor++;
    if (cursor >= closeIndex) break;

    const ch = source[cursor]!;
    if (ch === '.' && source.slice(cursor, cursor + 3) === '...') {
      cursor = advanceToNextEntry(source, cursor + 3, closeIndex);
      continue;
    }

    let key: string | undefined;
    const keyStart = cursor;
    if (ch === "'" || ch === '"') {
      const endQuote = skipQuotedString(source, cursor);
      key = source.slice(cursor + 1, endQuote);
      cursor = endQuote + 1;
    } else if (/[A-Za-z_$]/.test(ch)) {
      let end = cursor + 1;
      while (end < closeIndex && /[A-Za-z0-9_$]/.test(source[end]!)) end++;
      key = source.slice(cursor, end);
      cursor = end;
    } else {
      cursor = advanceToNextEntry(source, cursor, closeIndex);
      continue;
    }

    while (cursor < closeIndex && /\s/.test(source[cursor]!)) cursor++;
    if (source[cursor] === '?') {
      cursor++;
      while (cursor < closeIndex && /\s/.test(source[cursor]!)) cursor++;
    }

    if (source[cursor] !== ':') {
      if (cursor >= closeIndex || source[cursor] === ',' || source[cursor] === '}') {
        const resolved = localConstants.get(key);
        if (resolved !== undefined) {
          properties.push({
            key,
            stringValue: resolved,
            isDirectLiteral: false,
            offset: keyStart,
          });
        }
      }
      cursor = advanceToNextEntry(source, cursor, closeIndex);
      continue;
    }

    cursor++;
    while (cursor < closeIndex && /\s/.test(source[cursor]!)) cursor++;
    const valueStart = cursor;
    const valueEnd = advanceToNextEntry(source, cursor, closeIndex);
    const rawValue = source.slice(valueStart, valueEnd).trim();
    const parsed = parseStaticStringExpression(rawValue, localConstants);
    properties.push({
      key,
      stringValue: parsed?.value,
      isDirectLiteral: parsed?.isDirectLiteral ?? false,
      offset: valueStart,
    });
    cursor = valueEnd + 1;
  }

  return properties;
}

function advanceToNextEntry(source: string, start: number, limit: number): number {
  let parenDepth = 0;
  let bracketDepth = 0;
  let braceDepth = 0;
  for (let cursor = start; cursor < limit; cursor++) {
    const ch = source[cursor]!;
    if (ch === "'" || ch === '"' || ch === '`') {
      cursor = skipQuotedString(source, cursor);
      continue;
    }
    if (ch === '/') {
      const regexEnd = trySkipRegexLiteral(source, cursor);
      if (regexEnd !== undefined) {
        cursor = regexEnd;
        continue;
      }
    }
    if (ch === '(') parenDepth++;
    else if (ch === ')') parenDepth = Math.max(0, parenDepth - 1);
    else if (ch === '[') bracketDepth++;
    else if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1);
    else if (ch === '{') braceDepth++;
    else if (ch === '}') {
      if (braceDepth === 0) return cursor;
      braceDepth--;
    } else if (
      (ch === ',' || ch === ';') && parenDepth === 0 && bracketDepth === 0 && braceDepth === 0
    ) {
      return cursor;
    }
  }
  return limit;
}

function parseStaticStringExpression(
  raw: string,
  localConstants: ReadonlyMap<string, string>,
): { readonly value: string; readonly isDirectLiteral: boolean } | undefined {
  const cleaned = raw.replace(/\s+as\s+const\s*$/, '').trim();
  if (cleaned.length >= 2) {
    const first = cleaned[0]!;
    const last = cleaned[cleaned.length - 1]!;
    if ((first === "'" || first === '"') && last === first) {
      const inner = cleaned.slice(1, -1);
      if (!inner.includes(first) && !inner.includes('${')) {
        return { value: inner, isDirectLiteral: true };
      }
      return undefined;
    }
    if (first === '`' && last === '`') {
      const inner = cleaned.slice(1, -1);
      if (!inner.includes('`') && !inner.includes('${')) {
        return { value: inner, isDirectLiteral: true };
      }
      return undefined;
    }
  }
  if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(cleaned)) {
    const resolved = localConstants.get(cleaned);
    if (resolved !== undefined) {
      return { value: resolved, isDirectLiteral: false };
    }
  }
  return undefined;
}

interface TemplateExtract {
  readonly textSegments: Array<{ readonly text: string; readonly baseOffset: number }>;
  readonly exprSegments: Array<{ readonly text: string; readonly baseOffset: number }>;
}

/**
 * Extract both static template literal text segments (with `${...}` replaced by an equal-length
 * non-semver placeholder so `${PKG_VERSION}` is never misread as a fixed literal) and inner
 * `${...}` expression slices so embedded JS/HTML and interpolated objects are both scanned.
 */
function extractTemplateSegments(
  masked: string,
  baseOffset = 0,
  out: TemplateExtract = { textSegments: [], exprSegments: [] },
): TemplateExtract {
  for (let cursor = 0; cursor < masked.length; cursor++) {
    const ch = masked[cursor]!;
    if (ch === "'" || ch === '"') {
      cursor = skipQuotedString(masked, cursor);
      continue;
    }
    if (ch === '/') {
      const regexEnd = trySkipRegexLiteral(masked, cursor);
      if (regexEnd !== undefined) {
        cursor = regexEnd;
        continue;
      }
    }
    if (ch !== '`') continue;

    const start = cursor + 1;
    const end = skipQuotedString(masked, cursor);
    if (end <= start) {
      cursor = end;
      continue;
    }

    const chars = [...masked.slice(start, end)];
    let escaped = false;
    let hasObjectSyntax = false;
    for (let index = 0; index < chars.length; index++) {
      const current = chars[index]!;
      if (escaped) {
        escaped = false;
        continue;
      }
      if (current === '\\') {
        escaped = true;
        continue;
      }
      if (current === '$' && chars[index + 1] === '{') {
        const exprOpen = start + index + 1;
        const exprClose = findMatchingDelimiter(masked, exprOpen, '{', '}');
        const exprText = masked.slice(exprOpen + 1, exprClose);
        const exprBase = baseOffset + exprOpen + 1;
        if (exprText.includes('{')) {
          out.exprSegments.push({ text: exprText, baseOffset: exprBase });
        }
        if (exprText.includes('`')) {
          extractTemplateSegments(exprText, exprBase, out);
        }
        const localEnd = exprClose - start;
        for (let fill = index; fill <= localEnd && fill < chars.length; fill++) {
          if (chars[fill] !== '\n' && chars[fill] !== '\r') {
            chars[fill] = fill === index ? 'X' : ' ';
          }
        }
        index = localEnd;
        continue;
      }
      if (current === '{') hasObjectSyntax = true;
    }
    if (hasObjectSyntax) {
      out.textSegments.push({ text: chars.join(''), baseOffset: baseOffset + start });
    }
    cursor = end;
  }
  return out;
}

interface CandidateViolation {
  readonly offset: number;
  readonly rule: Exclude<HardcodedVersionRule, 'empty-allowance'>;
  readonly version: string;
  readonly message: string;
}

function scanObjectLiteralsInSegment(
  segment: string,
  baseOffset: number,
  localConstants: ReadonlyMap<string, string>,
  sink: CandidateViolation[],
): void {
  for (let cursor = 0; cursor < segment.length; cursor++) {
    const ch = segment[cursor]!;
    if (ch === "'" || ch === '"' || ch === '`') {
      cursor = skipQuotedString(segment, cursor);
      continue;
    }
    if (ch === '/') {
      const regexEnd = trySkipRegexLiteral(segment, cursor);
      if (regexEnd !== undefined) {
        cursor = regexEnd;
        continue;
      }
    }
    if (ch !== '{') continue;

    const closeIndex = findMatchingDelimiter(segment, cursor, '{', '}');
    if (closeIndex <= cursor) continue;

    const properties = extractDirectProperties(segment, cursor, closeIndex, localConstants);
    const versionProp = properties.find((prop) => prop.key === 'version');
    if (versionProp?.stringValue !== undefined && SEMVER_LITERAL.test(versionProp.stringValue)) {
      const nameProp = properties.find((prop) => prop.key === 'name');
      const prefixWindow = segment.slice(Math.max(0, cursor - 80), cursor);

      if (
        nameProp?.stringValue !== undefined &&
        NETSCRIPT_IDENTITY_NAME.test(nameProp.stringValue)
      ) {
        sink.push({
          offset: baseOffset + versionProp.offset,
          rule: 'netscript-identity-version',
          version: versionProp.stringValue,
          message:
            `NetScript identity "${nameProp.stringValue}" hardcodes version "${versionProp.stringValue}"; import the package's generated version constant instead`,
        });
      } else if (MCP_INFO_PREFIX.test(prefixWindow)) {
        sink.push({
          offset: baseOffset + versionProp.offset,
          rule: 'mcp-info-fixed-version',
          version: versionProp.stringValue,
          message:
            `MCP identity object hardcodes version "${versionProp.stringValue}"; import the package's generated version constant instead`,
        });
      } else if (
        versionProp.isDirectLiteral &&
        NONZERO_ZERO_ZERO_SEMVER.test(versionProp.stringValue)
      ) {
        sink.push({
          offset: baseOffset + versionProp.offset,
          rule: 'fixed-netscript-version-property',
          version: versionProp.stringValue,
          message:
            `published source hardcodes NetScript-like version "${versionProp.stringValue}"; import the package's generated version constant instead`,
        });
      }
    }
  }
}

async function collectUnpublishedDirectories(
  roots: readonly string[],
  cwd: string,
): Promise<Set<string>> {
  const unpublished = new Set<string>();
  for (const root of roots) {
    const rootDir = `${cwd}/${root}`;
    try {
      for await (const entry of walk(rootDir, { includeDirs: false, match: [/deno\.json$/] })) {
        const rel = normalized(relative(cwd, entry.path));
        if (
          rel.includes('/tests/') || rel.includes('/fixtures/') || rel.includes('/node_modules/')
        ) {
          continue;
        }
        try {
          const parsed = JSON.parse(await Deno.readTextFile(entry.path)) as Record<string, unknown>;
          if (parsed.publish === false) {
            unpublished.add(normalized(dirname(rel)));
          }
        } catch {
          // Ignore unreadable or non-JSON manifests.
        }
      }
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    }
  }
  return unpublished;
}

function isUnderUnpublishedDirectory(path: string, unpublished: ReadonlySet<string>): boolean {
  for (const dir of unpublished) {
    if (path === dir || path.startsWith(`${dir}/`)) return true;
  }
  return false;
}

const RULE_PRIORITY: Readonly<Record<HardcodedVersionRule, number>> = {
  'empty-allowance': 0,
  'netscript-identity-version': 1,
  'mcp-info-fixed-version': 2,
  'fixed-netscript-version-property': 3,
};

/** Scan published source files under `roots` for fixed NetScript package version literals. */
export async function scanHardcodedPackageVersions(
  roots: readonly string[] = DEFAULT_ROOTS,
  cwd: string = Deno.cwd(),
): Promise<HardcodedVersionScanResult> {
  const findings: HardcodedVersionFinding[] = [];
  const allowances: HardcodedVersionAllowance[] = [];
  const unpublished = await collectUnpublishedDirectories(roots, cwd);
  let scannedFiles = 0;

  for (const root of roots) {
    const rootDir = `${cwd}/${root}`;
    let entries;
    try {
      await Deno.stat(rootDir);
      entries = walk(rootDir, { includeDirs: false });
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) continue;
      throw error;
    }
    for await (const entry of entries) {
      const path = normalized(relative(cwd, entry.path));
      if (
        isExcludedPath(path) ||
        isUnderUnpublishedDirectory(path, unpublished) ||
        !hasSourceExtension(path)
      ) {
        continue;
      }
      scannedFiles++;
      const source = await Deno.readTextFile(entry.path);
      const lines = source.split(/\r?\n/);

      const lineAllowances = new Map<number, string>();
      for (const [index, lineText] of lines.entries()) {
        const markerIndex = lineText.indexOf(ALLOW_MARKER);
        if (markerIndex < 0) continue;
        const line = index + 1;
        const reason = lineText.slice(markerIndex + ALLOW_MARKER.length).trim();
        if (!reason) {
          findings.push({
            path,
            line,
            rule: 'empty-allowance',
            version: '',
            message: `${ALLOW_MARKER} suppression requires a non-empty reason`,
          });
        } else {
          lineAllowances.set(line, reason);
        }
      }

      const masked = maskComments(source);
      const localConstants = collectLocalStringConstants(masked);
      const candidates: CandidateViolation[] = [];
      scanObjectLiteralsInSegment(masked, 0, localConstants, candidates);
      const templates = extractTemplateSegments(masked);
      for (const segment of templates.textSegments) {
        scanObjectLiteralsInSegment(segment.text, segment.baseOffset, localConstants, candidates);
      }
      for (const segment of templates.exprSegments) {
        scanObjectLiteralsInSegment(segment.text, segment.baseOffset, localConstants, candidates);
      }

      const bestByLine = new Map<number, CandidateViolation>();
      for (const candidate of candidates) {
        const line = lineNumberAt(source, candidate.offset);
        const existing = bestByLine.get(line);
        if (!existing || RULE_PRIORITY[candidate.rule] < RULE_PRIORITY[existing.rule]) {
          bestByLine.set(line, candidate);
        }
      }

      for (const [line, candidate] of bestByLine) {
        const reason = lineAllowances.get(line);
        if (reason !== undefined) {
          allowances.push({ path, line, reason });
          continue;
        }
        const lineText = sourceLine(lines, line);
        if (lineText.includes(ALLOW_MARKER)) continue;
        findings.push({
          path,
          line,
          rule: candidate.rule,
          version: candidate.version,
          message: candidate.message,
        });
      }
    }
  }

  const byLocation = <T extends { path: string; line: number }>(a: T, b: T) =>
    a.path.localeCompare(b.path) || a.line - b.line;
  return {
    scannedFiles,
    findings: findings.sort(byLocation),
    allowances: allowances.sort(byLocation),
  };
}

function printResult(result: HardcodedVersionScanResult, pretty: boolean): void {
  if (!pretty) {
    console.log(JSON.stringify({ ok: result.findings.length === 0, ...result }));
    return;
  }
  for (const finding of result.findings) {
    console.error(
      `FAIL PACKAGE-VERSION-LITERAL [${finding.rule}] ${finding.path}:${finding.line} — ${finding.message}`,
    );
  }
  for (const allowance of result.allowances) {
    console.log(
      `ALLOW PACKAGE-VERSION-LITERAL ${allowance.path}:${allowance.line} — ${allowance.reason}`,
    );
  }
  console.log(
    `Published package-version literal guard: scanned=${result.scannedFiles} ` +
      `allowances=${result.allowances.length} failures=${result.findings.length}`,
  );
}

if (import.meta.main) {
  const result = await scanHardcodedPackageVersions();
  printResult(result, Deno.args.includes('--pretty'));
  if (result.findings.length > 0) Deno.exit(1);
}
