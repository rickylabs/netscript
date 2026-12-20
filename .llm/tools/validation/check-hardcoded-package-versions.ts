#!/usr/bin/env -S deno run --allow-read
/**
 * Reject fixed NetScript package version literals in published framework source files.
 *
 * Published modules under `packages/` and `plugins/` (determined from each package's `deno.json`
 * publish surface, excluding `*.generated.ts[x]`, test files, and `"publish": false` packages)
 * must report their package version from release-refreshed generated metadata
 * (`package-metadata.generated.ts` / `publish-assets.generated.ts`), never from a hand-coded
 * version literal that drifts on every release (#3096, #3097).
 *
 * Three rules:
 *
 * 1. **NetScript identity object (`netscript-identity-version`)** — a runtime object literal
 *    declaring a NetScript `name` (`netscript`, `netscript-*`, `netscript.*`, `@netscript/*`)
 *    alongside a fixed SemVer `version` literal (or in-scope local string constant, including
 *    wrapped parentheses/type assertions and embedded HTML/JS template literals).
 * 2. **MCP peer/app/host info (`mcp-info-fixed-version`)** — a `clientInfo`, `hostInfo`,
 *    `appInfo`, or `serverInfo` runtime object literal carrying a fixed SemVer `version` literal
 *    (or in-scope local string constant).
 * 3. **Fixed `0.0.<n>` version property (`fixed-netscript-version-property`)** — any runtime
 *    object `version` property carrying a direct inline non-zero `0.0.x` string literal (e.g.
 *    `'0.0.1'`, `'0.0.10'`, `'0.0.12'`).
 *
 * Deliberate exceptions may use an inline `package-version-literal-ok: <reason>` marker; an empty
 * reason fails closed.
 */
import { walk } from 'jsr:@std/fs@^1/walk';
import { dirname, globToRegExp, relative } from 'jsr:@std/path@^1';

const DEFAULT_ROOTS = ['packages', 'plugins'] as const;
const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.mts']);
const TSX_EXTENSIONS = new Set(['.tsx', '.jsx']);
const ALLOW_MARKER = 'package-version-literal-ok:';

const SEMVER_LITERAL =
  /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const NONZERO_ZERO_ZERO_SEMVER = /^0\.0\.[1-9]\d*(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const NETSCRIPT_IDENTITY_NAME = /^(?:@netscript\/|netscript(?:$|[-._:\s]))/i;
const MCP_INFO_IDENT = /^(?:clientInfo|hostInfo|appInfo|serverInfo)$/;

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
  'do',
  'instanceof',
  'export',
  'default',
]);
const REGEX_PREV_PUNCT = new Set([
  '(',
  '[',
  '{',
  ',',
  ';',
  ':',
  '=',
  '=>',
  '?',
  '??',
  '||',
  '&&',
  '!',
  '~',
  '+',
  '-',
  '*',
  '/',
  '%',
  '**',
  '^',
  '&',
  '|',
  '<<',
  '>>',
  '>>>',
  '<',
  '<=',
  '>',
  '>=',
  '==',
  '!=',
  '===',
  '!==',
  '+=',
  '-=',
  '*=',
  '/=',
  '%=',
  '??=',
  '||=',
  '&&=',
  '...',
]);
const JSX_PREV_KEYWORDS = new Set([
  'return',
  'case',
  'throw',
  'yield',
  'await',
  'else',
  'default',
  'do',
  'typeof',
  'void',
  'in',
  'of',
]);
const OBJECT_LITERAL_PREV_PUNCT = new Set([
  '(',
  '[',
  ',',
  ':',
  '=',
  '?',
  '??',
  '||',
  '&&',
  '!',
  '...',
  '+',
  '-',
  '*',
  '/',
  '%',
  '==',
  '!=',
  '===',
  '!==',
  '+=',
  '-=',
  '??=',
  '||=',
  '&&=',
]);
const OBJECT_LITERAL_PREV_KEYWORDS = new Set([
  'return',
  'throw',
  'yield',
  'await',
  'case',
  'default',
  'in',
  'of',
  'typeof',
  'void',
  'delete',
  'new',
]);
const CONTROL_HEADER_KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'with']);
const PARAM_MODIFIERS = new Set(['public', 'private', 'protected', 'readonly', 'override']);
const TYPE_CONT_PREV = new Set([
  '|',
  '&',
  '=',
  ',',
  ':',
  '?',
  'extends',
  'keyof',
  'typeof',
  'readonly',
  'infer',
  'is',
  'in',
  '=>',
  '<',
  '(',
  '[',
  '{',
  'new',
  'abstract',
  'asserts',
  'unique',
]);
const TYPE_CONT_NEXT = new Set(['|', '&', 'extends', '?', ':', '[', '=>', '<', '.']);
const STMT_BOUNDARY_PREV_PUNCT = new Set([';', '{', '}']);
const STMT_BOUNDARY_PREV_KEYWORDS = new Set(['export', 'declare', 'default']);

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

type PathMatcher = (relativePath: string) => boolean;

interface PackagePublishPolicy {
  readonly dir: string;
  readonly published: boolean;
  readonly includes: readonly PathMatcher[];
  readonly excludes: readonly PathMatcher[];
  readonly explicitExports: ReadonlySet<string>;
  readonly hasExplicitPublishConfig: boolean;
}

type TokenKind =
  | 'ident'
  | 'string'
  | 'template'
  | 'tplHead'
  | 'tplMid'
  | 'tplTail'
  | 'number'
  | 'regex'
  | 'punct'
  | 'jsx';

interface Token {
  readonly kind: TokenKind;
  readonly text: string;
  readonly value?: string;
  readonly start: number;
  readonly end: number;
  readonly rawStart?: number;
  readonly rawEnd?: number;
  readonly isJsxExprOpen?: boolean;
  readonly isJsxExprClose?: boolean;
}

interface CandidateViolation {
  readonly offset: number;
  readonly rule: Exclude<HardcodedVersionRule, 'empty-allowance'>;
  readonly version: string;
  readonly message: string;
}

interface StaticStringResult {
  readonly value: string;
  readonly isDirectLiteral: boolean;
}

interface StaticStringCandidate extends StaticStringResult {
  readonly offset: number;
}

interface ScopeBinding {
  readonly exact?: string;
  readonly candidates: readonly string[];
}

interface ParsedProperty {
  readonly key: string;
  readonly candidates: readonly StaticStringCandidate[];
}

function normalized(path: string): string {
  return path.replaceAll('\\', '/');
}

function hasSourceExtension(path: string): boolean {
  for (const suffix of SOURCE_EXTENSIONS) {
    if (path.endsWith(suffix)) return true;
  }
  return false;
}

function isTsxPath(path: string): boolean {
  for (const suffix of TSX_EXTENSIONS) {
    if (path.endsWith(suffix)) return true;
  }
  return false;
}

function isAlwaysExcludedFile(path: string): boolean {
  const value = `/${normalized(path)}`;
  const name = value.slice(value.lastIndexOf('/') + 1);
  return value.includes('/node_modules/') ||
    value.includes('/.generated/') ||
    name.endsWith('_test.ts') ||
    name.endsWith('_test.tsx') ||
    name.endsWith('.test.ts') ||
    name.endsWith('.test.tsx') ||
    name.endsWith('.generated.ts') ||
    name.endsWith('.generated.tsx');
}

/**
 * Fallback exclusions used only when a file has no enclosing `deno.json` with an explicit
 * `publish` surface (for example standalone test fixtures). Intentionally does NOT exclude
 * `/testing/` because published packages ship `./testing` helper modules there.
 */
function isFallbackExcludedPath(path: string): boolean {
  const value = `/${normalized(path)}`;
  return value.includes('/tests/') ||
    value.includes('/test/') ||
    value.includes('/fixtures/') ||
    value.includes('/__fixtures__/') ||
    value.includes('/examples/') ||
    value.includes('/docs/') ||
    value.includes('/scripts/') ||
    value.includes('/e2e/');
}

function compilePublishPattern(pattern: string): PathMatcher {
  const clean = normalized(pattern).replace(/^\.\//, '');
  if (!clean) return () => false;
  if (clean.endsWith('/')) {
    const dir = clean.slice(0, -1);
    return (rel) => rel === dir || rel.startsWith(`${dir}/`);
  }
  const hasGlobMeta = /[*?[\]{}]/.test(clean);
  if (!hasGlobMeta) {
    return (rel) => rel === clean || rel.startsWith(`${clean}/`);
  }
  const re = globToRegExp(clean, { extended: true, globstar: true });
  return (rel) => re.test(rel);
}

function collectExportTargets(exportsField: unknown): Set<string> {
  const targets = new Set<string>();
  const add = (value: unknown) => {
    if (typeof value !== 'string') return;
    const clean = normalized(value).replace(/^\.\//, '');
    if (clean) targets.add(clean);
  };
  if (typeof exportsField === 'string') {
    add(exportsField);
  } else if (exportsField && typeof exportsField === 'object') {
    for (const value of Object.values(exportsField as Record<string, unknown>)) {
      add(value);
    }
  }
  return targets;
}

async function collectPackagePublishPolicies(
  roots: readonly string[],
  cwd: string,
): Promise<readonly PackagePublishPolicy[]> {
  const policies: PackagePublishPolicy[] = [];
  for (const root of roots) {
    const rootDir = `${cwd}/${root}`;
    try {
      for await (const entry of walk(rootDir, { includeDirs: false, match: [/deno\.json$/] })) {
        const rel = normalized(relative(cwd, entry.path));
        if (
          rel.includes('/tests/') ||
          rel.includes('/fixtures/') ||
          rel.includes('/__fixtures__/') ||
          rel.includes('/node_modules/')
        ) {
          continue;
        }
        try {
          const parsed = JSON.parse(await Deno.readTextFile(entry.path)) as Record<string, unknown>;
          const dir = normalized(dirname(rel));
          if (parsed.publish === false) {
            policies.push({
              dir,
              published: false,
              includes: [],
              excludes: [],
              explicitExports: new Set(),
              hasExplicitPublishConfig: true,
            });
            continue;
          }
          const publishObj = parsed.publish && typeof parsed.publish === 'object'
            ? (parsed.publish as Record<string, unknown>)
            : undefined;
          const explicitExports = collectExportTargets(parsed.exports);
          if (publishObj !== undefined) {
            const rawIncludes = Array.isArray(publishObj.include)
              ? publishObj.include.filter((item): item is string => typeof item === 'string')
              : ['**/*'];
            const rawExcludes = Array.isArray(publishObj.exclude)
              ? publishObj.exclude.filter((item): item is string => typeof item === 'string')
              : Array.isArray(parsed.exclude)
              ? parsed.exclude.filter((item): item is string => typeof item === 'string')
              : [];
            policies.push({
              dir,
              published: true,
              includes: rawIncludes.map(compilePublishPattern),
              excludes: rawExcludes.map(compilePublishPattern),
              explicitExports,
              hasExplicitPublishConfig: true,
            });
          } else if (typeof parsed.name === 'string') {
            const rawExcludes = Array.isArray(parsed.exclude)
              ? parsed.exclude.filter((item): item is string => typeof item === 'string')
              : [];
            policies.push({
              dir,
              published: true,
              includes: [() => true],
              excludes: rawExcludes.map(compilePublishPattern),
              explicitExports,
              hasExplicitPublishConfig: false,
            });
          }
        } catch {
          // Ignore unreadable or non-JSON manifests.
        }
      }
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    }
  }
  // Sort longest directory prefix first so nested package manifests match before parent roots.
  return policies.sort((a, b) => b.dir.length - a.dir.length);
}

function findEnclosingPolicy(
  path: string,
  policies: readonly PackagePublishPolicy[],
): PackagePublishPolicy | undefined {
  for (const policy of policies) {
    if (path === policy.dir || path.startsWith(`${policy.dir}/`)) {
      return policy;
    }
  }
  return undefined;
}

function isPublishedSourceFile(
  path: string,
  policies: readonly PackagePublishPolicy[],
): boolean {
  if (!hasSourceExtension(path) || isAlwaysExcludedFile(path)) return false;
  const policy = findEnclosingPolicy(path, policies);
  if (!policy) {
    return !isFallbackExcludedPath(path);
  }
  if (!policy.published) return false;
  const innerRel = path.slice(policy.dir.length + 1);
  if (policy.excludes.some((match) => match(innerRel))) return false;
  if (policy.explicitExports.has(innerRel)) return true;
  if (policy.hasExplicitPublishConfig) {
    return policy.includes.some((match) => match(innerRel));
  }
  return !isFallbackExcludedPath(innerRel);
}

function decodeQuotedString(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (ch !== '\\' || i + 1 >= raw.length) {
      out += ch;
      continue;
    }
    const next = raw[++i]!;
    switch (next) {
      case 'n':
        out += '\n';
        break;
      case 'r':
        out += '\r';
        break;
      case 't':
        out += '\t';
        break;
      case '\\':
      case "'":
      case '"':
      case '`':
        out += next;
        break;
      default:
        out += next;
        break;
    }
  }
  return out;
}

function canStartRegex(prev: Token | undefined): boolean {
  if (!prev) return true;
  if (prev.kind === 'tplHead' || prev.kind === 'tplMid' || prev.kind === 'jsx') return true;
  if (prev.kind === 'punct') return REGEX_PREV_PUNCT.has(prev.text);
  if (prev.kind === 'ident') return REGEX_PREV_KEYWORDS.has(prev.text);
  return false;
}

function tryReadRegexEnd(
  source: string,
  index: number,
  prev: Token | undefined,
): number | undefined {
  if (source[index] !== '/' || source[index + 1] === '/' || source[index + 1] === '*') {
    return undefined;
  }
  if (!canStartRegex(prev)) return undefined;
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
    if (ch === '/' && !inClass) {
      let end = cursor + 1;
      while (end < source.length && /[A-Za-z]/.test(source[end]!)) end++;
      return end;
    }
  }
  return undefined;
}

function canStartJsx(prev: Token | undefined): boolean {
  if (!prev) return true;
  if (prev.isJsxExprOpen) return true;
  if (prev.kind === 'tplHead' || prev.kind === 'tplMid' || prev.kind === 'jsx') return true;
  if (prev.kind === 'punct') {
    return prev.text !== ')' && prev.text !== ']' && prev.text !== '}' &&
      prev.text !== '++' && prev.text !== '--' && prev.text !== '.' && prev.text !== '?.' &&
      prev.text !== '>';
  }
  if (prev.kind === 'ident') return JSX_PREV_KEYWORDS.has(prev.text);
  return false;
}

function skipHorizontalAndNewlineWs(source: string, index: number): number {
  let cursor = index;
  while (cursor < source.length) {
    const ch = source[cursor]!;
    if (/\s/.test(ch)) {
      cursor++;
    } else if (ch === '/' && source[cursor + 1] === '/') {
      cursor += 2;
      while (cursor < source.length && source[cursor] !== '\n') cursor++;
    } else if (ch === '/' && source[cursor + 1] === '*') {
      cursor += 2;
      while (
        cursor + 1 < source.length && !(source[cursor] === '*' && source[cursor + 1] === '/')
      ) {
        cursor++;
      }
      cursor = Math.min(source.length, cursor + 2);
    } else {
      break;
    }
  }
  return cursor;
}

/**
 * Check if `(` at `openParen` is followed (after its matching `)`) by `=>` (possibly with a
 * return type annotation `: ... =>` in between), indicating a TS generic function type `<T>(...) =>`.
 */
function looksLikeGenericFnTypeAfterAngle(source: string, afterGt: number): boolean {
  const start = skipHorizontalAndNewlineWs(source, afterGt);
  if (source[start] !== '(') return false;
  let depth = 0;
  let quote: "'" | '"' | '`' | undefined;
  let escaped = false;
  let closeParen = -1;
  for (let i = start; i < source.length; i++) {
    const ch = source[i]!;
    if (quote) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth === 0) {
        closeParen = i;
        break;
      }
    }
  }
  if (closeParen < 0) return false;
  const afterParen = skipHorizontalAndNewlineWs(source, closeParen + 1);
  if (source.slice(afterParen, afterParen + 2) === '=>') return true;
  if (source[afterParen] === ':') {
    // Look ahead on the same statement for `=>` before `;` or `{` at depth 0.
    let pDepth = 0;
    let bDepth = 0;
    let aDepth = 0;
    for (let i = afterParen + 1; i < source.length && i < afterParen + 200; i++) {
      const ch = source[i]!;
      if (ch === '(') pDepth++;
      else if (ch === ')') pDepth = Math.max(0, pDepth - 1);
      else if (ch === '[') bDepth++;
      else if (ch === ']') bDepth = Math.max(0, bDepth - 1);
      else if (ch === '<') aDepth++;
      else if (ch === '>') {
        if (i > 0 && source[i - 1] === '=' && pDepth === 0 && bDepth === 0 && aDepth === 0) {
          return true;
        }
        aDepth = Math.max(0, aDepth - 1);
      } else if (
        (ch === ';' || ch === '{' || ch === '\n') && pDepth === 0 && bDepth === 0 && aDepth === 0
      ) {
        return false;
      }
    }
  }
  return false;
}

/**
 * Determine whether `<` at `index` in a TSX/JSX file starts a JSX element or fragment rather than
 * a `<` comparison or TypeScript generic type parameter list.
 */
function tryParseJsxTagHead(
  source: string,
  index: number,
  prev: Token | undefined,
  inJsxChildren: boolean,
):
  | { readonly kind: 'fragment' | 'tag'; readonly afterHead: number; readonly text: string }
  | undefined {
  if (!inJsxChildren && !canStartJsx(prev)) return undefined;
  const next = source[index + 1];
  if (next === '>') {
    return { kind: 'fragment', afterHead: index + 2, text: '<>' };
  }
  if (next === undefined || !/[A-Za-z_$]/.test(next)) return undefined;

  let end = index + 2;
  while (end < source.length && /[A-Za-z0-9_$.:-]/.test(source[end]!)) end++;
  const tagName = source.slice(index + 1, end);

  if (!inJsxChildren) {
    const afterWs = skipHorizontalAndNewlineWs(source, end);
    const look = source[afterWs];
    if (look === ',' || look === '=') return undefined;
    if (
      tagName === 'const' &&
      afterWs > end &&
      look !== undefined &&
      /[A-Za-z_$]/.test(look)
    ) {
      return undefined;
    }
    if (
      source.slice(afterWs, afterWs + 7) === 'extends' &&
      (afterWs + 7 >= source.length || !/[A-Za-z0-9_$]/.test(source[afterWs + 7]!))
    ) {
      return undefined;
    }
    if (look === '>' && looksLikeGenericFnTypeAfterAngle(source, afterWs + 1)) {
      return undefined;
    }
  }

  return { kind: 'tag', afterHead: end, text: `<${tagName}` };
}

type LexMode =
  | { kind: 'js' }
  | { kind: 'templateExpr'; braceDepth: number }
  | { kind: 'jsxOpeningTag' }
  | { kind: 'jsxChildren' }
  | { kind: 'jsxExpr'; braceDepth: number };

const MULTI_CHAR_PUNCTS = [
  '>>>=',
  '===',
  '!==',
  '>>>',
  '...',
  '??=',
  '||=',
  '&&=',
  '**=',
  '<<=',
  '>>=',
  '=>',
  '??',
  '||',
  '&&',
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
  '+=',
  '-=',
  '*=',
  '/=',
  '%=',
  '&=',
  '|=',
  '^=',
] as const;

function tokenizeTs(source: string, isTsx: boolean): Token[] {
  const tokens: Token[] = [];
  const modes: LexMode[] = [{ kind: 'js' }];
  let cursor = 0;

  const readTemplateChunk = (startOffset: number, isHead: boolean): void => {
    const rawStart = cursor;
    let escaped = false;
    while (cursor < source.length) {
      const ch = source[cursor]!;
      if (escaped) {
        escaped = false;
        cursor++;
        continue;
      }
      if (ch === '\\') {
        escaped = true;
        cursor++;
        continue;
      }
      if (ch === '$' && source[cursor + 1] === '{') {
        const rawEnd = cursor;
        const value = decodeQuotedString(source.slice(rawStart, rawEnd));
        cursor += 2;
        tokens.push({
          kind: isHead ? 'tplHead' : 'tplMid',
          text: source.slice(startOffset, cursor),
          value,
          start: startOffset,
          end: cursor,
          rawStart,
          rawEnd,
        });
        modes.push({ kind: 'templateExpr', braceDepth: 1 });
        return;
      }
      if (ch === '`') {
        const rawEnd = cursor;
        const value = decodeQuotedString(source.slice(rawStart, rawEnd));
        cursor++;
        tokens.push({
          kind: isHead ? 'template' : 'tplTail',
          text: source.slice(startOffset, cursor),
          value,
          start: startOffset,
          end: cursor,
          rawStart,
          rawEnd,
        });
        return;
      }
      cursor++;
    }
    tokens.push({
      kind: isHead ? 'template' : 'tplTail',
      text: source.slice(startOffset, cursor),
      value: decodeQuotedString(source.slice(rawStart, cursor)),
      start: startOffset,
      end: cursor,
      rawStart,
      rawEnd: cursor,
    });
  };

  while (cursor < source.length) {
    const mode = modes[modes.length - 1]!;

    if (mode.kind === 'jsxChildren') {
      const ch = source[cursor]!;
      if (ch === '{') {
        tokens.push({
          kind: 'punct',
          text: '{',
          start: cursor,
          end: cursor + 1,
          isJsxExprOpen: true,
        });
        cursor++;
        modes.push({ kind: 'jsxExpr', braceDepth: 1 });
        continue;
      }
      if (ch === '<') {
        if (source[cursor + 1] === '/') {
          const closeStart = cursor;
          cursor += 2;
          while (cursor < source.length && source[cursor] !== '>') cursor++;
          if (cursor < source.length && source[cursor] === '>') cursor++;
          tokens.push({
            kind: 'jsx',
            text: source.slice(closeStart, cursor),
            start: closeStart,
            end: cursor,
          });
          modes.pop();
          continue;
        }
        const tag = tryParseJsxTagHead(source, cursor, undefined, true);
        if (tag) {
          tokens.push({
            kind: 'jsx',
            text: tag.text,
            start: cursor,
            end: tag.afterHead,
          });
          cursor = tag.afterHead;
          if (tag.kind === 'fragment') {
            modes.push({ kind: 'jsxChildren' });
          } else {
            modes.push({ kind: 'jsxOpeningTag' });
          }
          continue;
        }
      }
      // Consume JSX text without interpreting apostrophes/quotes as JS strings.
      cursor++;
      while (cursor < source.length && source[cursor] !== '<' && source[cursor] !== '{') {
        cursor++;
      }
      continue;
    }

    if (mode.kind === 'jsxOpeningTag') {
      cursor = skipHorizontalAndNewlineWs(source, cursor);
      if (cursor >= source.length) break;
      const ch = source[cursor]!;
      if (ch === '/' && source[cursor + 1] === '>') {
        tokens.push({ kind: 'jsx', text: '/>', start: cursor, end: cursor + 2 });
        cursor += 2;
        modes.pop();
        continue;
      }
      if (ch === '>') {
        tokens.push({ kind: 'jsx', text: '>', start: cursor, end: cursor + 1 });
        cursor++;
        modes[modes.length - 1] = { kind: 'jsxChildren' };
        continue;
      }
      if (ch === '{') {
        tokens.push({
          kind: 'punct',
          text: '{',
          start: cursor,
          end: cursor + 1,
          isJsxExprOpen: true,
        });
        cursor++;
        modes.push({ kind: 'jsxExpr', braceDepth: 1 });
        continue;
      }
      if (ch === '"' || ch === "'") {
        // JSX attribute string literal: no backslash escaping; ends at matching quote.
        const quote = ch;
        cursor++;
        while (cursor < source.length && source[cursor] !== quote) cursor++;
        if (cursor < source.length) cursor++;
        continue;
      }
      if (ch === '<') {
        // Generic type arguments on a JSX component: `<Select<Foo<Bar>> ...>`.
        let depth = 1;
        cursor++;
        while (cursor < source.length && depth > 0) {
          const inner = source[cursor]!;
          if (inner === '"' || inner === "'") {
            const q = inner;
            cursor++;
            while (cursor < source.length && source[cursor] !== q) {
              if (source[cursor] === '\\') cursor++;
              cursor++;
            }
            if (cursor < source.length) cursor++;
            continue;
          }
          if (inner === '<') depth++;
          else if (inner === '>') depth--;
          cursor++;
        }
        continue;
      }
      if (/[A-Za-z_$]/.test(ch)) {
        const attrStart = cursor;
        cursor++;
        while (cursor < source.length && /[A-Za-z0-9_$:-]/.test(source[cursor]!)) cursor++;
        const attrName = source.slice(attrStart, cursor);
        const afterName = skipHorizontalAndNewlineWs(source, cursor);
        if (source[afterName] === '=') {
          const afterEq = skipHorizontalAndNewlineWs(source, afterName + 1);
          if (source[afterEq] === '{') {
            // Preserve `attrName =` before `{ ... }` so `hostInfo={{ ... }}` matches MCP prefix rules.
            tokens.push({
              kind: 'ident',
              text: attrName,
              start: attrStart,
              end: cursor,
            });
            tokens.push({
              kind: 'punct',
              text: '=',
              start: afterName,
              end: afterName + 1,
            });
            cursor = afterEq;
          } else {
            cursor = afterName + 1;
          }
        }
        continue;
      }
      cursor++;
      continue;
    }

    // JS / TS mode (`js`, `templateExpr`, `jsxExpr`).
    const ch = source[cursor]!;
    if (/\s/.test(ch)) {
      cursor++;
      continue;
    }
    if (ch === '/' && source[cursor + 1] === '/') {
      cursor += 2;
      while (cursor < source.length && source[cursor] !== '\n') cursor++;
      continue;
    }
    if (ch === '/' && source[cursor + 1] === '*') {
      cursor += 2;
      while (
        cursor + 1 < source.length && !(source[cursor] === '*' && source[cursor + 1] === '/')
      ) {
        cursor++;
      }
      cursor = Math.min(source.length, cursor + 2);
      continue;
    }
    if (ch === "'" || ch === '"') {
      const start = cursor;
      const quote = ch;
      cursor++;
      let escaped = false;
      while (cursor < source.length) {
        const current = source[cursor]!;
        if (escaped) {
          escaped = false;
          cursor++;
          continue;
        }
        if (current === '\\') {
          escaped = true;
          cursor++;
          continue;
        }
        if (current === '\n' || current === '\r') {
          break;
        }
        if (current === quote) {
          cursor++;
          break;
        }
        cursor++;
      }
      const rawEnd = cursor > start + 1 && source[cursor - 1] === quote ? cursor - 1 : cursor;
      tokens.push({
        kind: 'string',
        text: source.slice(start, cursor),
        value: decodeQuotedString(source.slice(start + 1, rawEnd)),
        start,
        end: cursor,
      });
      continue;
    }
    if (ch === '`') {
      const start = cursor;
      cursor++;
      readTemplateChunk(start, true);
      continue;
    }
    if (ch === '/') {
      const regexEnd = tryReadRegexEnd(source, cursor, tokens[tokens.length - 1]);
      if (regexEnd !== undefined) {
        tokens.push({
          kind: 'regex',
          text: source.slice(cursor, regexEnd),
          start: cursor,
          end: regexEnd,
        });
        cursor = regexEnd;
        continue;
      }
    }
    if (ch === '<' && isTsx) {
      const tag = tryParseJsxTagHead(source, cursor, tokens[tokens.length - 1], false);
      if (tag) {
        tokens.push({
          kind: 'jsx',
          text: tag.text,
          start: cursor,
          end: tag.afterHead,
        });
        cursor = tag.afterHead;
        if (tag.kind === 'fragment') {
          modes.push({ kind: 'jsxChildren' });
        } else {
          modes.push({ kind: 'jsxOpeningTag' });
        }
        continue;
      }
    }
    if (ch === '{') {
      if (mode.kind === 'templateExpr' || mode.kind === 'jsxExpr') {
        mode.braceDepth++;
      }
      tokens.push({ kind: 'punct', text: '{', start: cursor, end: cursor + 1 });
      cursor++;
      continue;
    }
    if (ch === '}') {
      if (mode.kind === 'templateExpr') {
        mode.braceDepth--;
        if (mode.braceDepth === 0) {
          modes.pop();
          const tailStart = cursor;
          cursor++;
          readTemplateChunk(tailStart, false);
          continue;
        }
      } else if (mode.kind === 'jsxExpr') {
        mode.braceDepth--;
        if (mode.braceDepth === 0) {
          modes.pop();
          tokens.push({
            kind: 'punct',
            text: '}',
            start: cursor,
            end: cursor + 1,
            isJsxExprClose: true,
          });
          cursor++;
          continue;
        }
      }
      tokens.push({ kind: 'punct', text: '}', start: cursor, end: cursor + 1 });
      cursor++;
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      const start = cursor;
      cursor++;
      while (cursor < source.length && /[A-Za-z0-9_$]/.test(source[cursor]!)) cursor++;
      tokens.push({ kind: 'ident', text: source.slice(start, cursor), start, end: cursor });
      continue;
    }
    if (/[0-9]/.test(ch)) {
      const start = cursor;
      cursor++;
      while (cursor < source.length && /[0-9A-Za-z_.]/.test(source[cursor]!)) cursor++;
      tokens.push({ kind: 'number', text: source.slice(start, cursor), start, end: cursor });
      continue;
    }
    let matchedPunct: string | undefined;
    for (const punct of MULTI_CHAR_PUNCTS) {
      if (source.startsWith(punct, cursor)) {
        matchedPunct = punct;
        break;
      }
    }
    if (matchedPunct) {
      tokens.push({
        kind: 'punct',
        text: matchedPunct,
        start: cursor,
        end: cursor + matchedPunct.length,
      });
      cursor += matchedPunct.length;
      continue;
    }
    tokens.push({ kind: 'punct', text: ch, start: cursor, end: cursor + 1 });
    cursor++;
  }

  return tokens;
}

function buildMatchTable(tokens: readonly Token[]): Int32Array {
  const match = new Int32Array(tokens.length).fill(-1);
  const parenStack: number[] = [];
  const bracketStack: number[] = [];
  const braceStack: number[] = [];
  const tplStack: number[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!;
    if (tok.kind === 'punct') {
      if (tok.text === '(') parenStack.push(i);
      else if (tok.text === ')' && parenStack.length > 0) {
        const open = parenStack.pop()!;
        match[open] = i;
        match[i] = open;
      } else if (tok.text === '[') bracketStack.push(i);
      else if (tok.text === ']' && bracketStack.length > 0) {
        const open = bracketStack.pop()!;
        match[open] = i;
        match[i] = open;
      } else if (tok.text === '{') braceStack.push(i);
      else if (tok.text === '}' && braceStack.length > 0) {
        const open = braceStack.pop()!;
        match[open] = i;
        match[i] = open;
      }
    } else if (tok.kind === 'tplHead') {
      tplStack.push(i);
    } else if (tok.kind === 'tplMid' && tplStack.length > 0) {
      const prev = tplStack.pop()!;
      match[prev] = i;
      tplStack.push(i);
    } else if (tok.kind === 'tplTail' && tplStack.length > 0) {
      const prev = tplStack.pop()!;
      match[prev] = i;
    }
  }
  return match;
}

function hasNewlineBetween(source: string, prevEnd: number, nextStart: number): boolean {
  for (let i = prevEnd; i < nextStart; i++) {
    if (source.charCodeAt(i) === 10) return true;
  }
  return false;
}

function skipBalancedAngles(
  tokens: readonly Token[],
  start: number,
  limit: number,
  matchIndex?: Int32Array,
): number {
  if (start >= limit || tokens[start]?.text !== '<') return start;
  let depth = 0;
  for (let i = start; i < limit; i++) {
    const tok = tokens[i]!;
    if (tok.kind === 'punct') {
      if (tok.text === '<') depth++;
      else if (tok.text === '>') {
        depth--;
        if (depth === 0) return i + 1;
      } else if (tok.text === '>>') {
        depth -= 2;
        if (depth <= 0) return i + 1;
      } else if (tok.text === '>>>') {
        depth -= 3;
        if (depth <= 0) return i + 1;
      } else if (
        matchIndex &&
        (tok.text === '(' || tok.text === '[' || tok.text === '{')
      ) {
        const close = matchIndex[i]!;
        if (close > i && close < limit) {
          i = close;
          continue;
        }
      } else if (tok.text === ';') {
        return start;
      }
    }
  }
  return start;
}

function findAngleClose(
  tokens: readonly Token[],
  start: number,
  limit: number,
  matchIndex?: Int32Array,
): number {
  const after = skipBalancedAngles(tokens, start, limit, matchIndex);
  return after > start && after <= limit ? after - 1 : -1;
}

/**
 * Skip a function or method return type annotation `: ReturnType` up to the body `{` or `;`,
 * allowing object type literals (e.g. `: { name: string; version: string } { ... }` and unions
 * `: Info | { ... } { ... }`) without mistaking the return type's `{` for the body `{`.
 */
function skipReturnTypeBeforeBody(
  tokens: readonly Token[],
  matchIndex: Int32Array,
  source: string,
  start: number,
  limit: number,
  extraStops: ReadonlySet<string> = new Set([';']),
): number {
  let i = start;
  let angleDepth = 0;
  while (i < limit) {
    const tok = tokens[i]!;
    if (angleDepth === 0 && tok.kind === 'punct') {
      if (extraStops.has(tok.text)) return i;
      if (tok.text === '{') {
        const prevIsContinuation = i === start || TYPE_CONT_PREV.has(tokens[i - 1]!.text);
        if (!prevIsContinuation) return i;
      }
    }
    if (
      angleDepth === 0 &&
      i > start &&
      hasNewlineBetween(source, tokens[i - 1]!.end, tok.start) &&
      !TYPE_CONT_PREV.has(tokens[i - 1]!.text) &&
      !TYPE_CONT_NEXT.has(tok.text)
    ) {
      return i;
    }
    if (tok.kind === 'punct') {
      if (tok.text === '(' || tok.text === '[' || tok.text === '{') {
        const close = matchIndex[i]!;
        if (close > i && close < limit) {
          i = close + 1;
          continue;
        }
      } else if (tok.text === '<') {
        angleDepth++;
      } else if (tok.text === '>') {
        if (angleDepth > 0) angleDepth--;
      } else if (tok.text === '>>') {
        angleDepth = Math.max(0, angleDepth - 2);
      } else if (tok.text === '>>>') {
        angleDepth = Math.max(0, angleDepth - 3);
      } else if ((tok.text === ')' || tok.text === ']' || tok.text === '}') && angleDepth === 0) {
        return i;
      }
    }
    i++;
  }
  return limit;
}

function skipTypeExpr(
  tokens: readonly Token[],
  matchIndex: Int32Array,
  source: string,
  start: number,
  limit: number,
  stopTokens: ReadonlySet<string>,
): number {
  let i = start;
  let angleDepth = 0;
  while (i < limit) {
    const tok = tokens[i]!;
    if (angleDepth === 0 && tok.kind === 'punct' && stopTokens.has(tok.text)) {
      return i;
    }
    if (
      angleDepth === 0 &&
      i > start &&
      hasNewlineBetween(source, tokens[i - 1]!.end, tok.start) &&
      !TYPE_CONT_PREV.has(tokens[i - 1]!.text) &&
      !TYPE_CONT_NEXT.has(tok.text)
    ) {
      return i;
    }
    if (tok.kind === 'punct') {
      if (tok.text === '(' || tok.text === '[' || tok.text === '{') {
        const close = matchIndex[i]!;
        if (close > i && close < limit) {
          i = close + 1;
          continue;
        }
      } else if (tok.text === '<') {
        angleDepth++;
      } else if (tok.text === '>') {
        if (angleDepth > 0) angleDepth--;
      } else if (tok.text === '>>') {
        angleDepth = Math.max(0, angleDepth - 2);
      } else if (tok.text === '>>>') {
        angleDepth = Math.max(0, angleDepth - 3);
      } else if ((tok.text === ')' || tok.text === ']' || tok.text === '}') && angleDepth === 0) {
        return i;
      }
    }
    i++;
  }
  return limit;
}

function findStatementEnd(
  tokens: readonly Token[],
  matchIndex: Int32Array,
  source: string,
  start: number,
  limit: number,
): number {
  let i = start;
  while (i < limit) {
    const tok = tokens[i]!;
    if (tok.kind === 'punct') {
      if (tok.text === ';') return i + 1;
      if (tok.text === '(' || tok.text === '[' || tok.text === '{') {
        const close = matchIndex[i]!;
        if (close > i && close < limit) {
          i = close + 1;
          continue;
        }
      }
      if (tok.text === ')' || tok.text === ']' || tok.text === '}') return i;
    }
    if (
      i > start &&
      hasNewlineBetween(source, tokens[i - 1]!.end, tok.start) &&
      (tok.kind === 'ident' &&
        (tok.text === 'import' || tok.text === 'export' || tok.text === 'const' ||
          tok.text === 'let' || tok.text === 'var' || tok.text === 'function' ||
          tok.text === 'class' || tok.text === 'type' || tok.text === 'interface' ||
          tok.text === 'declare' || tok.text === 'return' || tok.text === 'enum'))
    ) {
      return i;
    }
    i++;
  }
  return limit;
}

function findTemplateEnd(
  tokens: readonly Token[],
  matchIndex: Int32Array,
  headIdx: number,
): number {
  let cur = headIdx;
  while (cur >= 0 && cur < tokens.length && tokens[cur]!.kind !== 'tplTail') {
    const next = matchIndex[cur]!;
    if (next <= cur) return tokens.length - 1;
    cur = next;
  }
  return cur;
}

function evalStaticStringExpr(
  tokens: readonly Token[],
  matchIndex: Int32Array,
  source: string,
  start: number,
  end: number,
  resolveConst: (name: string) => string | undefined,
  fromInterpolation?: readonly boolean[],
): StaticStringResult | undefined {
  const [s, e] = unwrapStaticExprBounds(tokens, matchIndex, source, start, end);

  if (s >= e) return undefined;

  // Single-token cases.
  if (s + 1 === e) {
    const tok = tokens[s]!;
    if (tok.kind === 'string' || tok.kind === 'template') {
      const interpolated = fromInterpolation !== undefined &&
        isSpanInterpolated(fromInterpolation, tok.start, tok.end);
      return { value: tok.value ?? '', isDirectLiteral: !interpolated };
    }
    if (tok.kind === 'ident') {
      const resolved = resolveConst(tok.text);
      if (resolved !== undefined) {
        return { value: resolved, isDirectLiteral: false };
      }
    }
    return undefined;
  }

  // Template literal with interpolations: `` `0.0.${PATCH}` `` or `` `${VER}` ``.
  if (tokens[s]?.kind === 'tplHead' && findTemplateEnd(tokens, matchIndex, s) === e - 1) {
    let acc = tokens[s]!.value ?? '';
    let allDirect = true;
    let cur = s;
    while (tokens[cur]!.kind !== 'tplTail') {
      const nextChunk = matchIndex[cur]!;
      if (nextChunk <= cur || nextChunk >= e) return undefined;
      const exprStart = cur + 1;
      const exprEnd = nextChunk;
      if (exprStart + 1 === exprEnd && tokens[exprStart]!.kind === 'number') {
        acc += tokens[exprStart]!.text;
      } else {
        const inner = evalStaticStringExpr(
          tokens,
          matchIndex,
          source,
          exprStart,
          exprEnd,
          resolveConst,
          fromInterpolation,
        );
        if (!inner) return undefined;
        acc += inner.value;
        if (!inner.isDirectLiteral) allDirect = false;
      }
      acc += tokens[nextChunk]!.value ?? '';
      cur = nextChunk;
    }
    return { value: acc, isDirectLiteral: allDirect };
  }

  // Static `+` string concatenation at depth 0: `'0.0.' + '10'`.
  const plusSplits: number[] = [];
  for (let i = s; i < e; i++) {
    const tok = tokens[i]!;
    if (tok.kind === 'punct' && (tok.text === '(' || tok.text === '[' || tok.text === '{')) {
      const close = matchIndex[i]!;
      if (close > i && close < e) {
        i = close;
        continue;
      }
    }
    if (tok.kind === 'tplHead') {
      i = Math.min(e - 1, findTemplateEnd(tokens, matchIndex, i));
      continue;
    }
    if (tok.kind === 'punct' && tok.text === '+') {
      plusSplits.push(i);
    }
  }
  if (plusSplits.length > 0) {
    let acc = '';
    let allDirect = true;
    let partStart = s;
    for (const split of [...plusSplits, e]) {
      if (partStart >= split) return undefined;
      if (partStart + 1 === split && tokens[partStart]!.kind === 'number') {
        acc += tokens[partStart]!.text;
      } else {
        const part = evalStaticStringExpr(
          tokens,
          matchIndex,
          source,
          partStart,
          split,
          resolveConst,
          fromInterpolation,
        );
        if (!part) return undefined;
        acc += part.value;
        if (!part.isDirectLiteral) allDirect = false;
      }
      partStart = split + 1;
    }
    return { value: acc, isDirectLiteral: allDirect };
  }

  return undefined;
}

/**
 * Evaluate `JSON.stringify(<staticStringExpr>)` inside a template interpolation (for example
 * `` version: ${JSON.stringify(LOCAL_VERSION)} ``) into its JSON-quoted string literal.
 */
function evalStaticJsonStringify(
  tokens: readonly Token[],
  matchIndex: Int32Array,
  source: string,
  start: number,
  end: number,
  resolveConst: (name: string) => string | undefined,
  resolveCandidates: (name: string) => readonly string[],
): string | undefined {
  if (
    end - start >= 5 &&
    tokens[start]?.kind === 'ident' &&
    tokens[start]?.text === 'JSON' &&
    tokens[start + 1]?.text === '.' &&
    tokens[start + 2]?.kind === 'ident' &&
    tokens[start + 2]?.text === 'stringify' &&
    tokens[start + 3]?.text === '(' &&
    matchIndex[start + 3] === end - 1
  ) {
    const inner = evalStaticStringExpr(
      tokens,
      matchIndex,
      source,
      start + 4,
      end - 1,
      resolveConst,
    );
    if (inner) return JSON.stringify(inner.value);
    const candidates = evalStaticStringCandidates(
      tokens,
      matchIndex,
      source,
      start + 4,
      end - 1,
      resolveConst,
      resolveCandidates,
    );
    const semverCandidate = candidates.find((c) => SEMVER_LITERAL.test(c.value));
    if (semverCandidate) return JSON.stringify(semverCandidate.value);
  }
  return undefined;
}

function isSpanInterpolated(flags: readonly boolean[], start: number, end: number): boolean {
  for (let i = start; i < end && i < flags.length; i++) {
    if (flags[i]) return true;
  }
  return false;
}

const ASSERTION_TYPE_STOPS = new Set(['??', '||', '?', ':', ',', ';', ')', ']', '}']);

/**
 * Unwrap outer parentheses, non-null assertions, prefix `<Type>` casts, and whole-expression
 * trailing `as <Type>` / `satisfies <Type>` clauses around `[start, end)`.
 *
 * Crucially, an `as` / `satisfies` inside a lower-precedence branch (such as
 * `a as string | undefined ?? '0.0.10'` or `cond ? a as string : '0.0.10'`) is NOT stripped here
 * because its type ends before `end`; splitting those branches first preserves the fallback literal.
 */
function unwrapStaticExprBounds(
  tokens: readonly Token[],
  matchIndex: Int32Array,
  source: string,
  start: number,
  end: number,
): readonly [number, number] {
  let s = start;
  let e = end;
  let changed = true;
  while (changed && s < e) {
    changed = false;
    if (tokens[s]?.text === '(' && matchIndex[s] === e - 1) {
      s++;
      e--;
      changed = true;
      continue;
    }
    if (tokens[e - 1]?.kind === 'punct' && tokens[e - 1]?.text === '!') {
      e--;
      changed = true;
      continue;
    }
    if (tokens[s]?.kind === 'punct' && tokens[s]?.text === '<') {
      const gt = findAngleClose(tokens, s, e, matchIndex);
      if (gt > s && gt < e - 1) {
        // Only strip `<Type>` if it wraps the entire `[s, e)` (no lower-precedence binary/ternary
        // operator at depth 0 after the asserted operand).
        let hasTopLevelBranch = false;
        for (let j = gt + 1; j < e; j++) {
          const tok = tokens[j]!;
          if (tok.kind === 'punct' && (tok.text === '(' || tok.text === '[' || tok.text === '{')) {
            const close = matchIndex[j]!;
            if (close > j && close < e) {
              j = close;
              continue;
            }
          }
          if (tok.kind === 'tplHead') {
            j = Math.min(e - 1, findTemplateEnd(tokens, matchIndex, j));
            continue;
          }
          if (
            tok.kind === 'ident' && (tok.text === 'as' || tok.text === 'satisfies') && j > gt + 1
          ) {
            const afterType = skipTypeExpr(
              tokens,
              matchIndex,
              source,
              j + 1,
              e,
              ASSERTION_TYPE_STOPS,
            );
            j = Math.max(j, afterType - 1);
            continue;
          }
          if (
            tok.kind === 'punct' && (tok.text === '??' || tok.text === '||' || tok.text === '?')
          ) {
            hasTopLevelBranch = true;
            break;
          }
        }
        if (!hasTopLevelBranch) {
          s = gt + 1;
          changed = true;
          continue;
        }
      }
    }
    // Check for a trailing whole-expression `as <Type>` / `satisfies <Type>` (only when there are
    // no lower-precedence `??` / `||` / `?` operators at depth 0 outside type annotations).
    let hasTopLevelBranch = false;
    let trailingAssertionIdx = -1;
    for (let i = s; i < e; i++) {
      const tok = tokens[i]!;
      if (tok.kind === 'punct' && (tok.text === '(' || tok.text === '[' || tok.text === '{')) {
        const close = matchIndex[i]!;
        if (close > i && close < e) {
          i = close;
          continue;
        }
      }
      if (tok.kind === 'tplHead') {
        i = Math.min(e - 1, findTemplateEnd(tokens, matchIndex, i));
        continue;
      }
      if (tok.kind === 'ident' && (tok.text === 'as' || tok.text === 'satisfies') && i > s) {
        const afterType = skipTypeExpr(tokens, matchIndex, source, i + 1, e, ASSERTION_TYPE_STOPS);
        if (afterType >= e) {
          if (trailingAssertionIdx < 0) trailingAssertionIdx = i;
          break;
        }
        i = Math.max(i, afterType - 1);
        continue;
      }
      if (tok.kind === 'punct' && (tok.text === '??' || tok.text === '||' || tok.text === '?')) {
        hasTopLevelBranch = true;
        break;
      }
    }
    if (!hasTopLevelBranch && trailingAssertionIdx > s) {
      e = trailingAssertionIdx;
      changed = true;
    }
  }
  return [s, e] as const;
}

/**
 * Collect every static string value reachable from a property value or `const` initializer,
 * including fallback branches (`expr ?? '0.0.10'`, `expr || '0.0.10'`), conditional branches
 * (`cond ? a : '0.0.10'`), per-branch type assertions (`a as string | undefined ?? '0.0.10'`),
 * and local `const` bindings carrying fallback candidates.
 */
function evalStaticStringCandidates(
  tokens: readonly Token[],
  matchIndex: Int32Array,
  source: string,
  start: number,
  end: number,
  resolveConst: (name: string) => string | undefined,
  resolveCandidates: (name: string) => readonly string[],
  fromInterpolation?: readonly boolean[],
): StaticStringCandidate[] {
  const [s, e] = unwrapStaticExprBounds(tokens, matchIndex, source, start, end);
  if (s >= e) return [];

  // Unwrap `String(expr)` and `expr.trim()` / `expr.toString()`.
  if (
    e - s >= 4 &&
    tokens[s]?.kind === 'ident' &&
    tokens[s]?.text === 'String' &&
    tokens[s + 1]?.text === '(' &&
    matchIndex[s + 1] === e - 1
  ) {
    return evalStaticStringCandidates(
      tokens,
      matchIndex,
      source,
      s + 2,
      e - 1,
      resolveConst,
      resolveCandidates,
      fromInterpolation,
    );
  }
  if (
    e - s >= 5 &&
    tokens[e - 4]?.text === '.' &&
    tokens[e - 3]?.kind === 'ident' &&
    (tokens[e - 3]?.text === 'trim' ||
      tokens[e - 3]?.text === 'trimStart' ||
      tokens[e - 3]?.text === 'trimEnd' ||
      tokens[e - 3]?.text === 'toString' ||
      tokens[e - 3]?.text === 'toLowerCase' ||
      tokens[e - 3]?.text === 'toUpperCase') &&
    tokens[e - 2]?.text === '(' &&
    tokens[e - 1]?.text === ')'
  ) {
    const method = tokens[e - 3]!.text;
    const inner = evalStaticStringCandidates(
      tokens,
      matchIndex,
      source,
      s,
      e - 4,
      resolveConst,
      resolveCandidates,
      fromInterpolation,
    );
    return inner.map((candidate) => ({
      ...candidate,
      value: method === 'trim'
        ? candidate.value.trim()
        : method === 'trimStart'
        ? candidate.value.trimStart()
        : method === 'trimEnd'
        ? candidate.value.trimEnd()
        : method === 'toLowerCase'
        ? candidate.value.toLowerCase()
        : method === 'toUpperCase'
        ? candidate.value.toUpperCase()
        : candidate.value,
    }));
  }

  // Single identifier: return all known static candidates bound in lexical scope.
  if (s + 1 === e && tokens[s]!.kind === 'ident') {
    const resolved = resolveCandidates(tokens[s]!.text);
    return resolved.map((value) => ({
      value,
      isDirectLiteral: false,
      offset: tokens[s]!.start,
    }));
  }

  const direct = evalStaticStringExpr(
    tokens,
    matchIndex,
    source,
    s,
    e,
    resolveConst,
    fromInterpolation,
  );
  if (direct) {
    return [{ ...direct, offset: tokens[s]!.start }];
  }

  // Template literal with interpolations: propagate candidates through `${expr}` (e.g. `` `${version}` ``).
  if (tokens[s]?.kind === 'tplHead' && findTemplateEnd(tokens, matchIndex, s) === e - 1) {
    const MAX_COMBOS = 16;
    let combos: string[] = [tokens[s]!.value ?? ''];
    let allDirect = true;
    let cur = s;
    while (tokens[cur]!.kind !== 'tplTail') {
      const nextChunk = matchIndex[cur]!;
      if (nextChunk <= cur || nextChunk >= e) return [];
      const exprStart = cur + 1;
      const exprEnd = nextChunk;
      let pieces: string[];
      if (exprStart + 1 === exprEnd && tokens[exprStart]!.kind === 'number') {
        pieces = [tokens[exprStart]!.text];
      } else {
        const inner = evalStaticStringCandidates(
          tokens,
          matchIndex,
          source,
          exprStart,
          exprEnd,
          resolveConst,
          resolveCandidates,
          fromInterpolation,
        );
        if (inner.length === 0) return [];
        if (inner.some((c) => !c.isDirectLiteral)) allDirect = false;
        pieces = [...new Set(inner.map((c) => c.value))];
      }
      const nextCombos: string[] = [];
      const suffix = tokens[nextChunk]!.value ?? '';
      for (const prefix of combos) {
        for (const piece of pieces) {
          nextCombos.push(prefix + piece + suffix);
          if (nextCombos.length >= MAX_COMBOS) break;
        }
        if (nextCombos.length >= MAX_COMBOS) break;
      }
      combos = nextCombos;
      cur = nextChunk;
    }
    return combos.map((value) => ({
      value,
      isDirectLiteral: allDirect,
      offset: tokens[s]!.start,
    }));
  }

  // Split top-level assignment (`=`/`??=`/`||=`), `? :`, `??` / `||`, and `+` while skipping
  // `<Type>` after `as`/`satisfies`.
  const fallbackSplits: number[] = [];
  const plusSplits: number[] = [];
  let assignIdx = -1;
  let qMarkIdx = -1;
  let colonIdx = -1;
  let ternaryDepth = 0;

  for (let i = s; i < e; i++) {
    const tok = tokens[i]!;
    if (tok.kind === 'punct' && (tok.text === '(' || tok.text === '[' || tok.text === '{')) {
      const close = matchIndex[i]!;
      if (close > i && close < e) {
        i = close;
        continue;
      }
    }
    if (tok.kind === 'tplHead') {
      i = Math.min(e - 1, findTemplateEnd(tokens, matchIndex, i));
      continue;
    }
    if (tok.kind === 'ident' && (tok.text === 'as' || tok.text === 'satisfies') && i > s) {
      const afterType = skipTypeExpr(tokens, matchIndex, source, i + 1, e, ASSERTION_TYPE_STOPS);
      i = Math.max(i, afterType - 1);
      continue;
    }
    if (tok.kind === 'punct') {
      if (
        ternaryDepth === 0 &&
        qMarkIdx < 0 &&
        assignIdx < 0 &&
        i > s &&
        tokens[i - 1]?.kind === 'ident' &&
        (tok.text === '=' || tok.text === '??=' || tok.text === '||=')
      ) {
        assignIdx = i;
      } else if (tok.text === '?') {
        if (ternaryDepth === 0 && qMarkIdx < 0) qMarkIdx = i;
        ternaryDepth++;
      } else if (tok.text === ':' && ternaryDepth > 0) {
        ternaryDepth--;
        if (ternaryDepth === 0 && colonIdx < 0) colonIdx = i;
      } else if (ternaryDepth === 0 && (tok.text === '??' || tok.text === '||')) {
        fallbackSplits.push(i);
      } else if (ternaryDepth === 0 && tok.text === '+') {
        plusSplits.push(i);
      }
    }
  }

  if (assignIdx > s && assignIdx < e - 1) {
    const op = tokens[assignIdx]!.text;
    const rhs = evalStaticStringCandidates(
      tokens,
      matchIndex,
      source,
      assignIdx + 1,
      e,
      resolveConst,
      resolveCandidates,
      fromInterpolation,
    );
    if (op === '=') return rhs;
    return [
      ...evalStaticStringCandidates(
        tokens,
        matchIndex,
        source,
        s,
        assignIdx,
        resolveConst,
        resolveCandidates,
        fromInterpolation,
      ),
      ...rhs,
    ];
  }

  if (qMarkIdx > s && colonIdx > qMarkIdx && colonIdx < e - 1) {
    return [
      ...evalStaticStringCandidates(
        tokens,
        matchIndex,
        source,
        qMarkIdx + 1,
        colonIdx,
        resolveConst,
        resolveCandidates,
        fromInterpolation,
      ),
      ...evalStaticStringCandidates(
        tokens,
        matchIndex,
        source,
        colonIdx + 1,
        e,
        resolveConst,
        resolveCandidates,
        fromInterpolation,
      ),
    ];
  }

  if (fallbackSplits.length > 0) {
    const results: StaticStringCandidate[] = [];
    let branchStart = s;
    for (const split of [...fallbackSplits, e]) {
      if (branchStart < split) {
        results.push(
          ...evalStaticStringCandidates(
            tokens,
            matchIndex,
            source,
            branchStart,
            split,
            resolveConst,
            resolveCandidates,
            fromInterpolation,
          ),
        );
      }
      branchStart = split + 1;
    }
    return results;
  }

  if (plusSplits.length > 0) {
    const MAX_COMBOS = 16;
    let combos: string[] = [''];
    let allDirect = true;
    let partStart = s;
    for (const split of [...plusSplits, e]) {
      if (partStart >= split) return [];
      let pieces: string[];
      if (partStart + 1 === split && tokens[partStart]!.kind === 'number') {
        pieces = [tokens[partStart]!.text];
      } else {
        const inner = evalStaticStringCandidates(
          tokens,
          matchIndex,
          source,
          partStart,
          split,
          resolveConst,
          resolveCandidates,
          fromInterpolation,
        );
        if (inner.length === 0) return [];
        if (inner.some((c) => !c.isDirectLiteral)) allDirect = false;
        pieces = [...new Set(inner.map((c) => c.value))];
      }
      const nextCombos: string[] = [];
      for (const prefix of combos) {
        for (const piece of pieces) {
          nextCombos.push(prefix + piece);
          if (nextCombos.length >= MAX_COMBOS) break;
        }
        if (nextCombos.length >= MAX_COMBOS) break;
      }
      combos = nextCombos;
      partStart = split + 1;
    }
    return combos.map((value) => ({
      value,
      isDirectLiteral: allDirect,
      offset: tokens[s]!.start,
    }));
  }

  return [];
}

function effectiveOpenIndex(index: number, prefixCasts?: ReadonlyMap<number, number>): number {
  let cur = index;
  while (prefixCasts?.has(cur)) {
    cur = prefixCasts.get(cur)!;
  }
  return cur;
}

function isMcpInfoPrefix(
  tokens: readonly Token[],
  matchIndex: Int32Array,
  openBrace: number,
  prefixCasts?: ReadonlyMap<number, number>,
): boolean {
  let target = effectiveOpenIndex(openBrace, prefixCasts);
  let idx = target - 1;
  // Unwrap wrapping `(`, JSX `{`, and prefix `<Type>` casts immediately enclosing `{ ... }`.
  while (idx >= 0) {
    if (
      (tokens[idx]!.kind === 'punct' && tokens[idx]!.text === '(') || tokens[idx]!.isJsxExprOpen
    ) {
      target = effectiveOpenIndex(idx, prefixCasts);
      idx = target - 1;
      continue;
    }
    break;
  }
  if (idx < 0) return false;

  // Handle `prop: fallback ?? { ... }` or `prop = fallback || { ... }`.
  if (tokens[idx]!.kind === 'punct' && (tokens[idx]!.text === '??' || tokens[idx]!.text === '||')) {
    const beforeOp = idx - 1;
    if (
      beforeOp >= 0 && tokens[beforeOp]!.kind === 'ident' &&
      MCP_INFO_IDENT.test(tokens[beforeOp]!.text)
    ) {
      return true;
    }
    // Walk back over simple fallback expression (e.g. `options.foo` or `getInfo()`) to see if `clientInfo:` precedes it.
    let cursor = beforeOp;
    while (cursor >= 0) {
      const tok = tokens[cursor]!;
      if (tok.kind === 'punct' && (tok.text === ')' || tok.text === ']')) {
        const open = matchIndex[cursor]!;
        if (open >= 0 && open < cursor) {
          cursor = open - 1;
          continue;
        }
        break;
      }
      if (
        tok.kind === 'ident' ||
        (tok.kind === 'punct' &&
          (tok.text === '.' || tok.text === '?.' || tok.text === '??' || tok.text === '||'))
      ) {
        cursor--;
        continue;
      }
      break;
    }
    if (
      cursor >= 1 &&
      tokens[cursor]!.kind === 'punct' &&
      (tokens[cursor]!.text === ':' || tokens[cursor]!.text === '=') &&
      tokens[cursor - 1]!.kind === 'ident' &&
      MCP_INFO_IDENT.test(tokens[cursor - 1]!.text)
    ) {
      return true;
    }
    return false;
  }

  if (tokens[idx]!.kind === 'punct' && (tokens[idx]!.text === ':' || tokens[idx]!.text === '=')) {
    const prev = idx - 1;
    if (prev >= 0 && tokens[prev]!.kind === 'ident' && MCP_INFO_IDENT.test(tokens[prev]!.text)) {
      return true;
    }
    // Support `const clientInfo: ClientInfo = { ... }`.
    if (tokens[idx]!.text === '=') {
      let cursor = prev;
      while (cursor >= 0) {
        const tok = tokens[cursor]!;
        if (tok.kind === 'punct' && (tok.text === ';' || tok.text === '{' || tok.text === ',')) {
          break;
        }
        if (tok.kind === 'punct' && tok.text === ':') {
          if (
            cursor >= 1 &&
            tokens[cursor - 1]!.kind === 'ident' &&
            MCP_INFO_IDENT.test(tokens[cursor - 1]!.text)
          ) {
            return true;
          }
          break;
        }
        cursor--;
      }
    }
  }
  return false;
}

/**
 * True when `:` at `colonIdx` terminates a `switch` clause (`case <expr>: { ... }`,
 * `default: { ... }`) or a labeled statement (`label: { ... }`) rather than an object-literal
 * property or ternary branch (`cond ? a : { ... }`).
 */
function isStatementColonBeforeBlock(
  tokens: readonly Token[],
  matchIndex: Int32Array | undefined,
  colonIdx: number,
  prefixCasts?: ReadonlyMap<number, number>,
): boolean {
  if (colonIdx <= 0) return false;
  const beforeColon = tokens[colonIdx - 1]!;
  if (beforeColon.kind === 'ident') {
    const labelIdx = colonIdx - 1;
    if (labelIdx === 0) return false;
    const beforeLabel = tokens[labelIdx - 1]!;
    if (beforeColon.text === 'default') {
      if (beforeLabel.kind === 'punct' && beforeLabel.text === ',') return false;
      if (beforeLabel.kind === 'punct' && beforeLabel.text === '{') {
        return !isObjectLiteralOpen(tokens, labelIdx - 1, prefixCasts, matchIndex);
      }
      if (
        !(beforeLabel.kind === 'punct' &&
          (beforeLabel.text === '.' || beforeLabel.text === '?.'))
      ) {
        return true;
      }
    }
    if (
      beforeLabel.kind === 'punct' &&
      (beforeLabel.text === ';' || beforeLabel.text === '}' || beforeLabel.text === ':')
    ) {
      return true;
    }
    if (beforeLabel.kind === 'punct' && beforeLabel.text === '{') {
      return !isObjectLiteralOpen(tokens, labelIdx - 1, prefixCasts, matchIndex);
    }
  }
  let cursor = colonIdx - 1;
  let ternaryDepth = 0;
  while (cursor >= 0) {
    const tok = tokens[cursor]!;
    if (tok.kind === 'punct') {
      if (tok.text === ')' || tok.text === ']' || tok.text === '}') {
        const open = matchIndex ? matchIndex[cursor]! : -1;
        if (open >= 0 && open < cursor) {
          cursor = open - 1;
          continue;
        }
        return false;
      }
      if (tok.text === ':') {
        if (
          cursor >= 1 &&
          tokens[cursor - 1]!.kind === 'ident' &&
          (cursor - 1 === 0 ||
            tokens[cursor - 2]!.text === ';' ||
            tokens[cursor - 2]!.text === '}' ||
            tokens[cursor - 2]!.text === '{' ||
            tokens[cursor - 2]!.text === ':')
        ) {
          return false;
        }
        ternaryDepth++;
      } else if (tok.text === '?') {
        if (ternaryDepth === 0) return false;
        ternaryDepth--;
      } else if (
        tok.text === ';' || tok.text === '{' || tok.text === '(' || tok.text === '[' ||
        tok.text === ',' || tok.text === '=' || tok.text === '=>'
      ) {
        return false;
      }
    } else if (
      tok.kind === 'ident' && tok.text === 'case' && ternaryDepth === 0 && cursor < colonIdx - 1
    ) {
      if (
        cursor === 0 ||
        (tokens[cursor - 1]!.text !== '.' && tokens[cursor - 1]!.text !== '?.')
      ) {
        return true;
      }
    }
    cursor--;
  }
  return false;
}

function isObjectLiteralOpen(
  tokens: readonly Token[],
  index: number,
  prefixCasts?: ReadonlyMap<number, number>,
  matchIndex?: Int32Array,
): boolean {
  const effective = effectiveOpenIndex(index, prefixCasts);
  if (effective === 0) return false;
  const prev = tokens[effective - 1]!;
  if (prev.isJsxExprOpen) return true;
  if (prev.kind === 'tplHead' || prev.kind === 'tplMid') return true;
  if (prev.kind === 'punct') {
    if (
      prev.text === ':' &&
      isStatementColonBeforeBlock(tokens, matchIndex, effective - 1, prefixCasts)
    ) {
      return false;
    }
    return OBJECT_LITERAL_PREV_PUNCT.has(prev.text);
  }
  if (prev.kind === 'ident') return OBJECT_LITERAL_PREV_KEYWORDS.has(prev.text);
  return false;
}

function isStatementBoundary(tokens: readonly Token[], index: number): boolean {
  if (index === 0) return true;
  const prev = tokens[index - 1]!;
  if (prev.kind === 'punct') return STMT_BOUNDARY_PREV_PUNCT.has(prev.text);
  if (prev.kind === 'ident') return STMT_BOUNDARY_PREV_KEYWORDS.has(prev.text);
  return false;
}

/**
 * Advance past one type-aware expression construct starting at `i` (balanced parens/brackets/braces,
 * template literals, `function` expressions, `as`/`satisfies` types, generic/typed arrows, generic
 * calls, or prefix type casts). Returns the next index `> i`, or `-1` if `tokens[i]` is ordinary.
 */
function advanceTypeAwareExprToken(
  tokens: readonly Token[],
  matchIndex: Int32Array,
  source: string,
  i: number,
  start: number,
  limit: number,
  typeStops: ReadonlySet<string>,
): number {
  const tok = tokens[i]!;
  if (tok.kind === 'punct') {
    if (tok.text === '(') {
      const arrowIdx = findArrowAfterParen(tokens, matchIndex, source, i, limit);
      if (arrowIdx >= 0) return arrowIdx + 1;
      const close = matchIndex[i]!;
      if (close > i && close < limit) return close + 1;
      return -1;
    }
    if (tok.text === '[' || tok.text === '{') {
      const close = matchIndex[i]!;
      if (close > i && close < limit) return close + 1;
      return -1;
    }
    if (tok.text === '<') {
      const afterAngles = skipBalancedAngles(tokens, i, limit, matchIndex);
      if (afterAngles > i && afterAngles < limit) {
        const next = tokens[afterAngles]!;
        if (next.text === '(') {
          const arrowIdx = findArrowAfterParen(tokens, matchIndex, source, afterAngles, limit);
          if (arrowIdx >= 0) return arrowIdx + 1;
          const prev = i > start ? tokens[i - 1] : undefined;
          if (prev?.kind === 'ident') return afterAngles;
        }
        const prev = i > start ? tokens[i - 1] : undefined;
        const isExprStart = i === start ||
          (prev?.kind === 'punct' && OBJECT_LITERAL_PREV_PUNCT.has(prev.text)) ||
          (prev?.kind === 'ident' && OBJECT_LITERAL_PREV_KEYWORDS.has(prev.text));
        if (
          isExprStart &&
          (next.text === '{' || next.text === '[' || next.text === '(' ||
            next.kind === 'ident' || next.kind === 'string' || next.kind === 'template' ||
            next.kind === 'tplHead')
        ) {
          return afterAngles;
        }
      }
      return -1;
    }
    return -1;
  }
  if (tok.kind === 'tplHead') {
    return Math.min(limit, findTemplateEnd(tokens, matchIndex, i) + 1);
  }
  if (
    tok.kind === 'ident' &&
    tok.text === 'function' &&
    (i === start || tokens[i - 1]!.text !== '.')
  ) {
    let cur = i + 1;
    if (tokens[cur]?.text === '*') cur++;
    if (tokens[cur]?.kind === 'ident') cur++;
    if (tokens[cur]?.text === '<') cur = skipBalancedAngles(tokens, cur, limit, matchIndex);
    if (cur < limit && tokens[cur]!.text === '(') {
      const closeParen = matchIndex[cur]!;
      if (closeParen > cur && closeParen < limit) {
        let bodyOpen = closeParen + 1;
        if (bodyOpen < limit && tokens[bodyOpen]!.text === ':') {
          bodyOpen = skipReturnTypeBeforeBody(
            tokens,
            matchIndex,
            source,
            bodyOpen + 1,
            limit,
            new Set([';', ',']),
          );
        }
        if (bodyOpen < limit && tokens[bodyOpen]!.text === '{') {
          const bodyClose = matchIndex[bodyOpen]!;
          if (bodyClose > bodyOpen && bodyClose < limit) return bodyClose + 1;
        }
      }
    }
    return -1;
  }
  if (
    tok.kind === 'ident' &&
    (tok.text === 'as' || tok.text === 'satisfies') &&
    i > start &&
    tokens[i - 1]!.text !== '.'
  ) {
    return skipTypeExpr(tokens, matchIndex, source, i + 1, limit, typeStops);
  }
  return -1;
}

const EXPR_COMMA_TYPE_STOPS = new Set([',', ')', ']', '}', ';', '??', '||', '&&', '?', ':']);

/**
 * Find the end of a comma-delimited expression (top-level `,` or closing delimiter) without
 * splitting on commas inside generic type annotations, arrow return types, generic calls, or
 * `as`/`satisfies` clauses.
 */
function findExprCommaEnd(
  tokens: readonly Token[],
  matchIndex: Int32Array,
  source: string,
  start: number,
  limit: number,
): number {
  let i = start;
  while (i < limit) {
    const tok = tokens[i]!;
    if (
      tok.kind === 'punct' &&
      (tok.text === ',' || tok.text === ')' || tok.text === ']' || tok.text === '}')
    ) {
      return i;
    }
    const jumped = advanceTypeAwareExprToken(
      tokens,
      matchIndex,
      source,
      i,
      start,
      limit,
      EXPR_COMMA_TYPE_STOPS,
    );
    if (jumped > i) {
      i = jumped;
      continue;
    }
    i++;
  }
  return limit;
}

interface ParsedObjectMethod {
  readonly isGetter: boolean;
  readonly nameTokenIdx: number;
  readonly computedKeyStart: number;
  readonly computedKeyEnd: number;
  readonly openParen: number;
  readonly closeParen: number;
  readonly bodyOpen: number;
  readonly bodyClose: number;
}

/**
 * True when `tokens[idx + 1]` can start a method/member name (or generator `*` after `async`),
 * ensuring contextual keywords like `get`, `set`, `async`, or `static` are treated as method
 * names rather than modifiers when followed by `<`, `(`, `:`, `,`, `?`, `!`, `=`, `;`, or `}`.
 */
function canFollowMemberModifier(
  tokens: readonly Token[],
  idx: number,
  limit: number,
  allowStar: boolean,
  allowPrivateHash = false,
): boolean {
  if (idx + 1 >= limit) return false;
  const next = tokens[idx + 1]!;
  if (next.kind === 'ident' || next.kind === 'string' || next.kind === 'number') return true;
  if (next.kind === 'punct') {
    if (next.text === '[') return true;
    if (allowStar && next.text === '*') return true;
    if (allowPrivateHash && next.text === '#') return true;
  }
  return false;
}

/**
 * Shared parser for object-literal methods, getters, setters, async methods, generator methods,
 * and computed methods: `[async | get | set] [*] (name | [expr]) [<...>] (params) [: Ret] { body }`.
 * Used identically by member splitting, assignment propagation, and object inspection.
 */
function parseObjectMethod(
  tokens: readonly Token[],
  matchIndex: Int32Array,
  source: string,
  start: number,
  limit: number,
): ParsedObjectMethod | undefined {
  let head = start;
  let isGetter = false;
  const first = tokens[head];
  if (
    first?.kind === 'ident' &&
    (first.text === 'async' || first.text === 'get' || first.text === 'set') &&
    canFollowMemberModifier(tokens, head, limit, first.text === 'async')
  ) {
    isGetter = first.text === 'get';
    head++;
  }
  if (head < limit && tokens[head]!.text === '*') {
    isGetter = false;
    head++;
  }
  if (head >= limit) return undefined;

  let nameTokenIdx = -1;
  let computedKeyStart = -1;
  let computedKeyEnd = -1;
  let afterName = -1;
  if (tokens[head]!.kind === 'punct' && tokens[head]!.text === '[') {
    const closeBracket = matchIndex[head]!;
    if (closeBracket <= head || closeBracket >= limit) return undefined;
    if (tokens[closeBracket + 1]?.kind === 'punct' && tokens[closeBracket + 1]?.text === ':') {
      return undefined;
    }
    computedKeyStart = head + 1;
    computedKeyEnd = closeBracket;
    afterName = closeBracket + 1;
  } else if (
    tokens[head]!.kind === 'ident' ||
    tokens[head]!.kind === 'string' ||
    tokens[head]!.kind === 'number'
  ) {
    nameTokenIdx = head;
    afterName = head + 1;
  } else {
    return undefined;
  }

  let p = afterName;
  if (p < limit && tokens[p]!.text === '<') {
    p = skipBalancedAngles(tokens, p, limit, matchIndex);
  }
  if (p >= limit || tokens[p]!.text !== '(') return undefined;
  const openParen = p;
  const closeParen = matchIndex[openParen]!;
  if (closeParen <= openParen || closeParen >= limit) return undefined;

  let bodyOpen = closeParen + 1;
  if (bodyOpen < limit && tokens[bodyOpen]!.text === ':') {
    bodyOpen = skipReturnTypeBeforeBody(
      tokens,
      matchIndex,
      source,
      bodyOpen + 1,
      limit,
      new Set([',']),
    );
  }
  if (bodyOpen >= limit || tokens[bodyOpen]!.text !== '{') return undefined;
  const bodyClose = matchIndex[bodyOpen]!;
  if (bodyClose <= bodyOpen || bodyClose >= limit) return undefined;

  return {
    isGetter,
    nameTokenIdx,
    computedKeyStart,
    computedKeyEnd,
    openParen,
    closeParen,
    bodyOpen,
    bodyClose,
  };
}

/**
 * Find the end of one object-literal member (`...spread`, method/getter/setter with optional
 * generic type constraints and return type, computed property, `key: value`, or shorthand `ident`)
 * without splitting on commas inside inline generic types.
 */
function findObjectMemberEnd(
  tokens: readonly Token[],
  matchIndex: Int32Array,
  source: string,
  start: number,
  closeBrace: number,
): number {
  if (start >= closeBrace) return closeBrace;
  const first = tokens[start]!;
  if (first.kind === 'punct' && first.text === '...') {
    return findExprCommaEnd(tokens, matchIndex, source, start + 1, closeBrace);
  }

  const method = parseObjectMethod(tokens, matchIndex, source, start, closeBrace);
  if (method) return method.bodyClose + 1;

  if (first.kind === 'punct' && first.text === '[') {
    const closeBracket = matchIndex[start]!;
    if (
      closeBracket > start &&
      closeBracket < closeBrace &&
      tokens[closeBracket + 1]?.kind === 'punct' &&
      tokens[closeBracket + 1]?.text === ':'
    ) {
      return findExprCommaEnd(tokens, matchIndex, source, closeBracket + 2, closeBrace);
    }
  } else if (
    (first.kind === 'ident' || first.kind === 'string' || first.kind === 'number') &&
    tokens[start + 1]?.kind === 'punct' &&
    tokens[start + 1]?.text === ':'
  ) {
    return findExprCommaEnd(tokens, matchIndex, source, start + 2, closeBrace);
  }

  return findExprCommaEnd(tokens, matchIndex, source, start, closeBrace);
}

function findInitializerEnd(
  tokens: readonly Token[],
  matchIndex: Int32Array,
  source: string,
  start: number,
  limit: number,
): number {
  let i = start;
  while (i < limit) {
    const tok = tokens[i]!;
    if (tok.kind === 'punct') {
      if (tok.text === ',' || tok.text === ';') return i;
      if (tok.text === ')' || tok.text === ']' || tok.text === '}') return i;
    }
    if (
      i > start &&
      hasNewlineBetween(source, tokens[i - 1]!.end, tok.start) &&
      !isExprContinuationPrev(tokens[i - 1]!) &&
      !isExprContinuationNext(tok)
    ) {
      return i;
    }
    const jumped = advanceTypeAwareExprToken(
      tokens,
      matchIndex,
      source,
      i,
      start,
      limit,
      EXPR_COMMA_TYPE_STOPS,
    );
    if (jumped > i) {
      i = jumped;
      continue;
    }
    i++;
  }
  return limit;
}

const EXPR_CONT_PREV_PUNCT = new Set([
  '=',
  '+',
  '-',
  '*',
  '/',
  '%',
  '**',
  '?',
  ':',
  '??',
  '||',
  '&&',
  '.',
  '?.',
  '(',
  '[',
  '{',
  ',',
  '=>',
  '!',
  '~',
  '<',
  '>',
  '<=',
  '>=',
  '==',
  '!=',
  '===',
  '!==',
]);
const EXPR_CONT_PREV_KEYWORDS = new Set([
  'return',
  'await',
  'yield',
  'typeof',
  'void',
  'new',
  'as',
  'satisfies',
  'in',
  'of',
  'instanceof',
]);
const EXPR_CONT_NEXT_PUNCT = new Set([
  '.',
  '?.',
  '?',
  ':',
  '??',
  '||',
  '&&',
  '+',
  '-',
  '*',
  '/',
  '%',
  '(',
  '[',
]);
const EXPR_CONT_NEXT_KEYWORDS = new Set(['as', 'satisfies', 'instanceof', 'in']);

function isExprContinuationPrev(tok: Token): boolean {
  if (tok.kind === 'punct') return EXPR_CONT_PREV_PUNCT.has(tok.text);
  if (tok.kind === 'ident') return EXPR_CONT_PREV_KEYWORDS.has(tok.text);
  return false;
}

function isExprContinuationNext(tok: Token): boolean {
  if (tok.kind === 'punct') return EXPR_CONT_NEXT_PUNCT.has(tok.text);
  if (tok.kind === 'ident') return EXPR_CONT_NEXT_KEYWORDS.has(tok.text);
  return false;
}

const CLASS_MEMBER_MODIFIERS = new Set([
  'public',
  'private',
  'protected',
  'readonly',
  'static',
  'abstract',
  'override',
  'declare',
  'accessor',
  'async',
]);

/**
 * Split a function/arrow/catch parameter list `(openParen .. closeParen)` into top-level
 * `[start, end)` parameter slices without splitting at commas inside generic type annotations
 * (such as `opts: Record<string, string> = {}`) or generic default expressions.
 */
function splitParamList(
  tokens: readonly Token[],
  matchIndex: Int32Array,
  source: string,
  openParen: number,
  closeParen: number,
): Array<readonly [number, number]> {
  const params: Array<readonly [number, number]> = [];
  let cur = openParen + 1;
  while (cur < closeParen) {
    while (cur < closeParen && tokens[cur]!.kind === 'punct' && tokens[cur]!.text === ',') {
      cur++;
    }
    if (cur >= closeParen) break;
    let p = cur;
    if (tokens[p]!.kind === 'punct' && tokens[p]!.text === '...') p++;
    while (p < closeParen && tokens[p]!.kind === 'ident' && PARAM_MODIFIERS.has(tokens[p]!.text)) {
      p++;
    }
    const head = tokens[p];
    if (!head) break;
    if (head.kind === 'ident') {
      p++;
    } else if (head.kind === 'punct' && (head.text === '{' || head.text === '[')) {
      const close = matchIndex[p]!;
      if (close > p && close < closeParen) {
        p = close + 1;
      } else {
        p = findExprCommaEnd(tokens, matchIndex, source, cur, closeParen);
        params.push([cur, p]);
        cur = p + 1;
        continue;
      }
    } else {
      p = findExprCommaEnd(tokens, matchIndex, source, cur, closeParen);
      params.push([cur, p]);
      cur = p + 1;
      continue;
    }
    if (p < closeParen && tokens[p]!.kind === 'punct' && tokens[p]!.text === '?') p++;
    if (p < closeParen && tokens[p]!.kind === 'punct' && tokens[p]!.text === ':') {
      p = skipTypeExpr(tokens, matchIndex, source, p + 1, closeParen, new Set(['=', ',']));
    }
    if (p < closeParen && tokens[p]!.kind === 'punct' && tokens[p]!.text === '=') {
      p = findExprCommaEnd(tokens, matchIndex, source, p + 1, closeParen);
    } else if (p < closeParen && tokens[p]!.text !== ',') {
      p = findExprCommaEnd(tokens, matchIndex, source, p, closeParen);
    }
    params.push([cur, p]);
    cur = p < closeParen && tokens[p]!.text === ',' ? p + 1 : p;
  }
  return params;
}

/**
 * Check if the tokens inside `(openParen .. closeParen)` can legally be an arrow function
 * parameter list (rejects parenthesized object/call expressions such as `({ name: 'a' })`),
 * using type-aware parameter splitting so commas inside generic parameter types like
 * `Record<string, string>` are handled identically to binding and walking.
 */
function canBeArrowParamList(
  tokens: readonly Token[],
  matchIndex: Int32Array,
  source: string,
  openParen: number,
  closeParen: number,
): boolean {
  const params = splitParamList(tokens, matchIndex, source, openParen, closeParen);
  for (const [cur, paramEnd] of params) {
    let p = cur;
    if (tokens[p]!.kind === 'punct' && tokens[p]!.text === '...') p++;
    while (p < paramEnd && tokens[p]!.kind === 'ident' && PARAM_MODIFIERS.has(tokens[p]!.text)) {
      p++;
    }
    const head = tokens[p];
    if (!head) return false;
    let afterHead: number;
    if (head.kind === 'ident') {
      afterHead = p + 1;
    } else if (head.kind === 'punct' && (head.text === '{' || head.text === '[')) {
      const close = matchIndex[p]!;
      if (close <= p || close >= paramEnd) return false;
      // In object destructuring `{ k: binding }`, a literal value after `:` is illegal JS/TS syntax.
      if (head.text === '{') {
        let k = p + 1;
        while (k < close) {
          const itemEnd = findExprCommaEnd(tokens, matchIndex, source, k, close);
          if (k + 2 < itemEnd && tokens[k + 1]!.text === ':') {
            const bound = tokens[k + 2]!;
            if (
              bound.kind !== 'ident' &&
              !(bound.kind === 'punct' && (bound.text === '{' || bound.text === '['))
            ) {
              return false;
            }
          }
          k = itemEnd + 1;
        }
      }
      afterHead = close + 1;
    } else {
      return false;
    }
    if (
      afterHead < paramEnd && tokens[afterHead]!.kind === 'punct' && tokens[afterHead]!.text === '?'
    ) {
      afterHead++;
    }
    if (
      afterHead < paramEnd && tokens[afterHead]!.kind === 'punct' && tokens[afterHead]!.text === ':'
    ) {
      afterHead = skipTypeExpr(tokens, matchIndex, source, afterHead + 1, paramEnd, new Set(['=']));
    }
    if (afterHead < paramEnd) {
      const next = tokens[afterHead]!;
      if (!(next.kind === 'punct' && next.text === '=')) {
        return false;
      }
    }
  }
  return true;
}

/**
 * Check if `(` at `openParen` is the parameter list of an arrow function `(...) [: ReturnType] =>`.
 * Returns the token index of `=>` if so, or `-1`.
 */
function findArrowAfterParen(
  tokens: readonly Token[],
  matchIndex: Int32Array,
  source: string,
  openParen: number,
  limit: number,
): number {
  const closeParen = matchIndex[openParen]!;
  if (closeParen <= openParen || closeParen >= limit) return -1;
  if (!canBeArrowParamList(tokens, matchIndex, source, openParen, closeParen)) return -1;
  const cursor = closeParen + 1;
  if (cursor < limit && tokens[cursor]!.kind === 'punct' && tokens[cursor]!.text === '=>') {
    return cursor;
  }
  if (cursor < limit && tokens[cursor]!.kind === 'punct' && tokens[cursor]!.text === ':') {
    let typeCur = cursor + 1;
    // A return type may itself be a function type `(...) => Ret` before the arrow's own `=>`.
    while (typeCur < limit) {
      const afterType = skipTypeExpr(
        tokens,
        matchIndex,
        source,
        typeCur,
        limit,
        new Set(['=>', ';', ',', ')', ']', '}']),
      );
      if (
        afterType >= limit || tokens[afterType]!.kind !== 'punct' ||
        tokens[afterType]!.text !== '=>'
      ) {
        return -1;
      }
      // If `typeCur` started with `(` whose matching `)` is directly before `=>`, this `=>` belongs
      // to a function-type annotation (or a ternary branch `: () => expr`), not to `openParen`.
      if (tokens[typeCur]?.text === '(' && matchIndex[typeCur] === afterType - 1) {
        typeCur = afterType + 1;
        continue;
      }
      return afterType;
    }
  }
  return -1;
}

/**
 * Scan a JS/TS/TSX token stream with lexical scoping, type-only skipping, template interpolation
 * resolution, and embedded `<script>` scanning.
 */
function analyzeSourceSegment(
  source: string,
  isTsx: boolean,
  mapOffset: (localOffset: number) => number,
  sink: CandidateViolation[],
  fromInterpolation?: readonly boolean[],
  initialScopes?: readonly ReadonlyMap<string, ScopeBinding | null>[],
): void {
  const tokens = tokenizeTs(source, isTsx);
  const matchIndex = buildMatchTable(tokens);
  const prefixCastStartByTarget = new Map<number, number>();

  interface ScopeFrame {
    readonly kind: 'function' | 'block';
    readonly bindings: Map<string, ScopeBinding | null>;
  }

  const scopes: ScopeFrame[] = initialScopes
    ? initialScopes.map((frame, idx) => ({
      kind: idx === 0 ? 'function' : 'block',
      bindings: new Map(frame),
    }))
    : [{ kind: 'function', bindings: new Map() }];

  const pushScope = (kind: 'function' | 'block' = 'block'): void => {
    scopes.push({ kind, bindings: new Map() });
  };
  const popScope = (): void => {
    if (scopes.length > 1) scopes.pop();
  };
  const currentFunctionScope = (): ScopeFrame => {
    for (let i = scopes.length - 1; i >= 0; i--) {
      if (scopes[i]!.kind === 'function') return scopes[i]!;
    }
    return scopes[0]!;
  };
  const bindStaticConst = (
    name: string,
    exact: string | undefined,
    candidates: readonly string[],
  ): void => {
    const frame = scopes[scopes.length - 1]!.bindings;
    if (exact === undefined && candidates.length === 0) {
      frame.set(name, null);
      return;
    }
    const deduped = [...new Set(exact !== undefined ? [exact, ...candidates] : candidates)];
    frame.set(name, { exact, candidates: deduped });
  };
  const bindDynamic = (name: string): void => {
    scopes[scopes.length - 1]!.bindings.set(name, null);
  };
  const ensureBoundDynamic = (
    name: string,
    frame: ScopeFrame = scopes[scopes.length - 1]!,
  ): void => {
    if (!frame.bindings.has(name)) {
      frame.bindings.set(name, null);
    }
  };
  const mergeDeclaredBinding = (
    name: string,
    exact: string | undefined,
    candidates: readonly string[],
    allowExact: boolean,
  ): number => {
    const depth = scopes.length - 1;
    const frame = scopes[depth]!.bindings;
    const existing = frame.get(name);
    const existingCandidates = existing?.candidates ?? [];
    const incoming = exact !== undefined ? [exact, ...candidates] : candidates;
    const merged = [...new Set([...existingCandidates, ...incoming])];
    const nextExact = allowExact ? (exact ?? existing?.exact) : undefined;
    if (nextExact === undefined && merged.length === 0) {
      return Infinity;
    }
    if (merged.length === existingCandidates.length && nextExact === existing?.exact) {
      return Infinity;
    }
    frame.set(name, { exact: nextExact, candidates: merged });
    return depth;
  };
  const mergeAssignedCandidates = (
    name: string,
    candidates: readonly string[],
    targetDepth?: number,
  ): number => {
    if (candidates.length === 0) return Infinity;
    let depth = targetDepth ?? -1;
    if (depth < 0) {
      for (let i = scopes.length - 1; i >= 0; i--) {
        if (scopes[i]!.bindings.has(name)) {
          depth = i;
          break;
        }
      }
    }
    if (depth < 0 || depth >= scopes.length) return Infinity;
    const frame = scopes[depth]!.bindings;
    const existing = frame.get(name);
    const existingCandidates = existing?.candidates ?? [];
    const merged = [...new Set([...existingCandidates, ...candidates])];
    if (merged.length === existingCandidates.length && existing?.exact === undefined) {
      return Infinity;
    }
    frame.set(name, { exact: undefined, candidates: merged });
    return merged.length > existingCandidates.length ? depth : Infinity;
  };
  const resolveConst = (name: string): string | undefined => {
    for (let i = scopes.length - 1; i >= 0; i--) {
      const frame = scopes[i]!.bindings;
      if (frame.has(name)) {
        return frame.get(name)?.exact;
      }
    }
    return undefined;
  };
  const resolveCandidates = (name: string): readonly string[] => {
    for (let i = scopes.length - 1; i >= 0; i--) {
      const frame = scopes[i]!.bindings;
      if (frame.has(name)) {
        return frame.get(name)?.candidates ?? [];
      }
    }
    return [];
  };

  interface PrecollectedDecl {
    readonly name: string;
    readonly initStart: number;
    readonly initEnd: number;
    readonly allowExact: boolean;
  }

  /**
   * Collect every variable identifier declared inside a destructuring pattern as dynamic (`null`)
   * in `bindTarget` (or leave bindings untouched when `bindTarget === null`) and record any default
   * initializers (`{ version = '0.0.10' }`, `[version = '0.0.10']`) so their fixed fallback
   * candidates are preserved (with `allowExact: false`).
   */
  const collectPatternIdentifiersAndDefaults = (
    start: number,
    end: number,
    decls: PrecollectedDecl[],
    bindTarget: ScopeFrame | null = scopes[scopes.length - 1]!,
  ): void => {
    let i = start;
    while (i < end) {
      const tok = tokens[i]!;
      if (tok.kind === 'punct' && tok.text === '...') {
        i++;
        continue;
      }
      if (
        tok.kind === 'ident' && PARAM_MODIFIERS.has(tok.text) && tokens[i + 1]?.kind === 'ident'
      ) {
        i++;
        continue;
      }
      if (tok.kind === 'punct' && (tok.text === '{' || tok.text === '[')) {
        const close = matchIndex[i]!;
        if (close > i && close < end) {
          if (tok.text === '{') {
            let cur = i + 1;
            while (cur < close) {
              const itemEnd = findExprCommaEnd(tokens, matchIndex, source, cur, close);
              if (cur < itemEnd) {
                let p = cur;
                if (tokens[p]!.text === '...') p++;
                if (tokens[p]?.text === '[') {
                  const closeBracket = matchIndex[p]!;
                  if (
                    closeBracket > p &&
                    closeBracket < itemEnd &&
                    tokens[closeBracket + 1]?.text === ':'
                  ) {
                    collectPatternIdentifiersAndDefaults(
                      closeBracket + 2,
                      itemEnd,
                      decls,
                      bindTarget,
                    );
                  }
                } else if (tokens[p]?.kind === 'ident' || tokens[p]?.kind === 'string') {
                  if (tokens[p + 1]?.text === ':') {
                    collectPatternIdentifiersAndDefaults(p + 2, itemEnd, decls, bindTarget);
                  } else if (tokens[p]!.kind === 'ident') {
                    const name = tokens[p]!.text;
                    if (bindTarget) ensureBoundDynamic(name, bindTarget);
                    if (tokens[p + 1]?.text === '=' && p + 2 < itemEnd) {
                      decls.push({
                        name,
                        initStart: p + 2,
                        initEnd: itemEnd,
                        allowExact: false,
                      });
                    }
                  }
                }
              }
              cur = itemEnd + 1;
            }
          } else {
            let cur = i + 1;
            while (cur < close) {
              const itemEnd = findExprCommaEnd(tokens, matchIndex, source, cur, close);
              if (cur < itemEnd) {
                collectPatternIdentifiersAndDefaults(cur, itemEnd, decls, bindTarget);
              }
              cur = itemEnd + 1;
            }
          }
          return;
        }
      }
      if (tok.kind === 'ident') {
        const name = tok.text;
        if (bindTarget) ensureBoundDynamic(name, bindTarget);
        let cur = i + 1;
        if (cur < end && tokens[cur]!.text === '?') cur++;
        if (cur < end && tokens[cur]!.text === ':') {
          cur = skipTypeExpr(tokens, matchIndex, source, cur + 1, end, new Set(['=', ',', ';']));
        }
        if (cur < end && tokens[cur]!.text === '=' && cur + 1 < end) {
          decls.push({ name, initStart: cur + 1, initEnd: end, allowExact: false });
        }
        return;
      }
      i++;
    }
  };

  /** Bind parameter identifiers and default candidates into the current (newly pushed) frame. */
  const prebindParamList = (openParen: number, closeParen: number): void => {
    const paramDecls: PrecollectedDecl[] = [];
    for (
      const [cur, paramEnd] of splitParamList(tokens, matchIndex, source, openParen, closeParen)
    ) {
      collectPatternIdentifiersAndDefaults(cur, paramEnd, paramDecls, scopes[scopes.length - 1]!);
    }
    for (const decl of paramDecls) {
      const candidates = evalStaticStringCandidates(
        tokens,
        matchIndex,
        source,
        decl.initStart,
        decl.initEnd,
        resolveConst,
        resolveCandidates,
        fromInterpolation,
      );
      mergeDeclaredBinding(
        decl.name,
        undefined,
        candidates.map((c) => c.value),
        false,
      );
    }
  };

  /**
   * Hoist `var` declarations from `[rangeStart, rangeEnd)` and any nested statement blocks /
   * `for (var ...)` headers into `fnFrame` without crossing nested function/arrow/class boundaries.
   */
  const hoistVarDeclarationsInFunction = (
    rangeStart: number,
    rangeEnd: number,
    fnFrame: ScopeFrame,
  ): void => {
    const scratchDecls: PrecollectedDecl[] = [];
    let k = rangeStart;
    while (k < rangeEnd) {
      const t = tokens[k]!;
      if (
        t.kind === 'ident' &&
        (t.text === 'declare' || t.text === 'interface' || t.text === 'type' ||
          t.text === 'import') &&
        isStatementBoundary(tokens, k)
      ) {
        if (
          t.text === 'declare' ||
          (t.text === 'import' && tokens[k + 1]?.text !== '(' && tokens[k + 1]?.text !== '.')
        ) {
          k = findStatementEnd(tokens, matchIndex, source, k + 1, rangeEnd);
          continue;
        }
        if (t.text === 'interface' && tokens[k + 1]?.kind === 'ident') {
          let cur = k + 2;
          while (cur < rangeEnd && tokens[cur]!.text !== '{' && tokens[cur]!.text !== ';') cur++;
          if (cur < rangeEnd && tokens[cur]!.text === '{') {
            const close = matchIndex[cur]!;
            k = close > cur ? close + 1 : cur + 1;
            continue;
          }
          k = cur + 1;
          continue;
        }
        if (t.text === 'type' && tokens[k + 1]?.kind === 'ident') {
          let cur = k + 2;
          if (cur < rangeEnd && tokens[cur]!.text === '<') {
            cur = skipBalancedAngles(tokens, cur, rangeEnd, matchIndex);
          }
          if (cur < rangeEnd && tokens[cur]!.text === '=') {
            const afterType = skipTypeExpr(
              tokens,
              matchIndex,
              source,
              cur + 1,
              rangeEnd,
              new Set([';']),
            );
            k = afterType < rangeEnd && tokens[afterType]!.text === ';' ? afterType + 1 : afterType;
            continue;
          }
        }
      }
      if (
        t.kind === 'ident' &&
        t.text === 'function' &&
        (k === rangeStart || tokens[k - 1]!.text !== '.')
      ) {
        let cur = k + 1;
        if (tokens[cur]?.text === '*') cur++;
        if (tokens[cur]?.kind === 'ident') cur++;
        if (tokens[cur]?.text === '<') cur = skipBalancedAngles(tokens, cur, rangeEnd, matchIndex);
        if (cur < rangeEnd && tokens[cur]!.text === '(') {
          const closeParen = matchIndex[cur]!;
          if (closeParen > cur && closeParen < rangeEnd) {
            let bodyStart = closeParen + 1;
            if (bodyStart < rangeEnd && tokens[bodyStart]!.text === ':') {
              bodyStart = skipReturnTypeBeforeBody(
                tokens,
                matchIndex,
                source,
                bodyStart + 1,
                rangeEnd,
              );
            }
            if (bodyStart < rangeEnd && tokens[bodyStart]!.text === '{') {
              const bodyClose = matchIndex[bodyStart]!;
              k = bodyClose > bodyStart ? bodyClose + 1 : bodyStart + 1;
              continue;
            }
            k = bodyStart < rangeEnd && tokens[bodyStart]!.text === ';' ? bodyStart + 1 : bodyStart;
            continue;
          }
        }
      }
      if (
        t.kind === 'ident' && t.text === 'class' &&
        (k === rangeStart || tokens[k - 1]!.text !== '.')
      ) {
        let cur = k + 1;
        while (cur < rangeEnd && tokens[cur]!.text !== '{' && tokens[cur]!.text !== ';') {
          if (tokens[cur]!.text === '<') {
            cur = skipBalancedAngles(tokens, cur, rangeEnd, matchIndex);
            continue;
          }
          cur++;
        }
        if (cur < rangeEnd && tokens[cur]!.text === '{') {
          const close = matchIndex[cur]!;
          k = close > cur ? close + 1 : cur + 1;
          continue;
        }
      }
      if (t.kind === 'punct' && t.text === '<') {
        const gt = findAngleClose(tokens, k, rangeEnd, matchIndex);
        if (
          gt > k &&
          gt + 1 < rangeEnd &&
          tokens[gt + 1]!.text === '(' &&
          findArrowAfterParen(tokens, matchIndex, source, gt + 1, rangeEnd) >= 0
        ) {
          k = gt + 1;
          continue;
        }
      }
      if (t.kind === 'punct' && t.text === '(') {
        const arrowIdx = findArrowAfterParen(tokens, matchIndex, source, k, rangeEnd);
        if (arrowIdx >= 0) {
          const bodyStart = arrowIdx + 1;
          if (bodyStart < rangeEnd && tokens[bodyStart]!.text === '{') {
            const close = matchIndex[bodyStart]!;
            k = close > bodyStart ? close + 1 : bodyStart + 1;
          } else {
            k = findInitializerEnd(tokens, matchIndex, source, bodyStart, rangeEnd);
          }
          continue;
        }
      }
      if (t.kind === 'ident' && k + 1 < rangeEnd && tokens[k + 1]!.text === '=>') {
        const bodyStart = k + 2;
        if (bodyStart < rangeEnd && tokens[bodyStart]!.text === '{') {
          const close = matchIndex[bodyStart]!;
          k = close > bodyStart ? close + 1 : bodyStart + 1;
        } else {
          k = findInitializerEnd(tokens, matchIndex, source, bodyStart, rangeEnd);
        }
        continue;
      }
      if (t.kind === 'tplHead') {
        k = Math.min(rangeEnd, findTemplateEnd(tokens, matchIndex, k) + 1);
        continue;
      }
      if (t.kind === 'punct' && t.text === '{') {
        const close = matchIndex[k]!;
        if (close > k && close < rangeEnd) {
          if (
            !t.isJsxExprOpen &&
            !isObjectLiteralOpen(tokens, k, prefixCastStartByTarget, matchIndex)
          ) {
            hoistVarDeclarationsInFunction(k + 1, close, fnFrame);
          }
          k = close + 1;
          continue;
        }
      }
      if (
        t.kind === 'ident' &&
        t.text === 'var' &&
        (k === rangeStart ||
          (tokens[k - 1]!.text !== '.' && tokens[k - 1]!.text !== 'as' &&
            tokens[k - 1]!.text !== '<')) &&
        tokens[k + 1]?.text !== ':'
      ) {
        let cur = k + 1;
        while (cur < rangeEnd) {
          const target = tokens[cur];
          if (!target) break;
          if (target.kind === 'ident') {
            ensureBoundDynamic(target.text, fnFrame);
            cur++;
            if (cur < rangeEnd && tokens[cur]!.text === '!') cur++;
            if (cur < rangeEnd && tokens[cur]!.text === ':') {
              cur = skipTypeExpr(
                tokens,
                matchIndex,
                source,
                cur + 1,
                rangeEnd,
                new Set(['=', ',', ';']),
              );
            }
            if (cur < rangeEnd && tokens[cur]!.text === '=') {
              cur = findInitializerEnd(tokens, matchIndex, source, cur + 1, rangeEnd);
            }
          } else if (target.kind === 'punct' && (target.text === '{' || target.text === '[')) {
            const close = matchIndex[cur]!;
            if (close > cur && close < rangeEnd) {
              scratchDecls.length = 0;
              collectPatternIdentifiersAndDefaults(cur, close + 1, scratchDecls, fnFrame);
              cur = close + 1;
              if (cur < rangeEnd && tokens[cur]!.text === ':') {
                cur = skipTypeExpr(
                  tokens,
                  matchIndex,
                  source,
                  cur + 1,
                  rangeEnd,
                  new Set(['=', ',', ';']),
                );
              }
              if (cur < rangeEnd && tokens[cur]!.text === '=') {
                cur = findInitializerEnd(tokens, matchIndex, source, cur + 1, rangeEnd);
              }
            } else {
              break;
            }
          } else {
            break;
          }
          if (cur < rangeEnd && tokens[cur]!.text === ',') {
            cur++;
            continue;
          }
          break;
        }
        k = cur < rangeEnd && tokens[cur]!.text === ';' ? cur + 1 : cur;
        continue;
      }
      k++;
    }
  };

  /**
   * Pre-collect direct bindings for a lexical scope `[rangeStart, rangeEnd)` (depth 0 only),
   * hoisting `var` declarations into function scope and running monotone fixed-point propagation
   * across declarations and reassignments (including nested control-flow blocks, `catch`, `for`,
   * and nested function/arrow closures).
   *
   * Returns the shallowest enclosing scope depth mutated below the current frame (or `Infinity`).
   */
  const precollectScopeBindings = (rangeStart: number, rangeEnd: number): number => {
    const ownDepth = scopes.length - 1;
    const ownFrame = scopes[ownDepth]!;
    if (ownFrame.kind === 'function') {
      hoistVarDeclarationsInFunction(rangeStart, rangeEnd, ownFrame);
    }

    const precollectedDecls: PrecollectedDecl[] = [];

    let i = rangeStart;
    while (i < rangeEnd) {
      const tok = tokens[i]!;
      if (tok.kind === 'punct' && (tok.text === '(' || tok.text === '[' || tok.text === '{')) {
        const close = matchIndex[i]!;
        if (close > i && close < rangeEnd) {
          i = close + 1;
          continue;
        }
      }
      if (tok.kind === 'tplHead') {
        i = Math.min(rangeEnd, findTemplateEnd(tokens, matchIndex, i) + 1);
        continue;
      }
      if (tok.kind === 'ident' && tok.text === 'import' && isStatementBoundary(tokens, i)) {
        if (tokens[i + 1]?.text !== '(' && tokens[i + 1]?.text !== '.') {
          const stmtEnd = findStatementEnd(tokens, matchIndex, source, i + 1, rangeEnd);
          for (let j = i + 1; j < stmtEnd; j++) {
            if (tokens[j]!.kind === 'ident' && tokens[j]!.text === 'from') break;
            if (
              tokens[j]!.kind === 'ident' &&
              tokens[j]!.text !== 'type' &&
              tokens[j]!.text !== 'as' &&
              tokens[j + 1]?.text !== 'as'
            ) {
              ensureBoundDynamic(tokens[j]!.text, ownFrame);
            }
          }
          i = stmtEnd;
          continue;
        }
      }
      if (
        tok.kind === 'ident' &&
        (tok.text === 'declare' || tok.text === 'interface' || tok.text === 'type') &&
        isStatementBoundary(tokens, i)
      ) {
        if (tok.text === 'declare') {
          i = findStatementEnd(tokens, matchIndex, source, i + 1, rangeEnd);
          continue;
        }
        if (tok.text === 'interface' && tokens[i + 1]?.kind === 'ident') {
          let cur = i + 2;
          while (cur < rangeEnd && tokens[cur]!.text !== '{' && tokens[cur]!.text !== ';') cur++;
          if (cur < rangeEnd && tokens[cur]!.text === '{') {
            const close = matchIndex[cur]!;
            i = close > cur ? close + 1 : cur + 1;
            continue;
          }
          i = cur + 1;
          continue;
        }
        if (tok.text === 'type' && tokens[i + 1]?.kind === 'ident') {
          let cur = i + 2;
          if (cur < rangeEnd && tokens[cur]!.text === '<') {
            cur = skipBalancedAngles(tokens, cur, rangeEnd, matchIndex);
          }
          if (cur < rangeEnd && tokens[cur]!.text === '=') {
            const afterType = skipTypeExpr(
              tokens,
              matchIndex,
              source,
              cur + 1,
              rangeEnd,
              new Set([';']),
            );
            i = afterType < rangeEnd && tokens[afterType]!.text === ';' ? afterType + 1 : afterType;
            continue;
          }
        }
      }
      if (
        tok.kind === 'ident' &&
        tok.text === 'function' &&
        (i === rangeStart || tokens[i - 1]!.text !== '.')
      ) {
        let cur = i + 1;
        if (tokens[cur]?.text === '*') cur++;
        if (tokens[cur]?.kind === 'ident') {
          ensureBoundDynamic(tokens[cur]!.text, ownFrame);
          cur++;
        }
        if (tokens[cur]?.text === '<') cur = skipBalancedAngles(tokens, cur, rangeEnd, matchIndex);
        if (cur < rangeEnd && tokens[cur]!.text === '(') {
          const closeParen = matchIndex[cur]!;
          if (closeParen > cur && closeParen < rangeEnd) {
            let bodyStart = closeParen + 1;
            if (bodyStart < rangeEnd && tokens[bodyStart]!.text === ':') {
              bodyStart = skipReturnTypeBeforeBody(
                tokens,
                matchIndex,
                source,
                bodyStart + 1,
                rangeEnd,
              );
            }
            if (bodyStart < rangeEnd && tokens[bodyStart]!.text === '{') {
              const bodyClose = matchIndex[bodyStart]!;
              i = bodyClose > bodyStart ? bodyClose + 1 : bodyStart + 1;
              continue;
            }
          }
        }
      }
      if (
        tok.kind === 'ident' &&
        (tok.text === 'const' || tok.text === 'let' || tok.text === 'var') &&
        (i === rangeStart ||
          (tokens[i - 1]!.text !== 'as' && tokens[i - 1]!.text !== '.' &&
            tokens[i - 1]!.text !== '<')) &&
        tokens[i + 1]?.text !== ':'
      ) {
        if (
          tok.text === 'const' && tokens[i + 1]?.kind === 'ident' && tokens[i + 1]!.text === 'enum'
        ) {
          i++;
          continue;
        }
        const declKind = tok.text;
        let cur = i + 1;
        while (cur < rangeEnd) {
          const target = tokens[cur];
          if (!target) break;
          if (target.kind === 'ident') {
            const varName = target.text;
            if (declKind !== 'var') {
              ensureBoundDynamic(varName, ownFrame);
            } else {
              ensureBoundDynamic(varName, currentFunctionScope());
            }
            cur++;
            if (cur < rangeEnd && tokens[cur]!.text === '!') cur++;
            if (cur < rangeEnd && tokens[cur]!.text === ':') {
              cur = skipTypeExpr(
                tokens,
                matchIndex,
                source,
                cur + 1,
                rangeEnd,
                new Set(['=', ',', ';']),
              );
            }
            if (cur < rangeEnd && tokens[cur]!.text === '=') {
              const initStart = cur + 1;
              const initEnd = findInitializerEnd(tokens, matchIndex, source, initStart, rangeEnd);
              if (declKind !== 'var') {
                precollectedDecls.push({
                  name: varName,
                  initStart,
                  initEnd,
                  allowExact: declKind === 'const',
                });
              }
              cur = initEnd;
            }
          } else if (target.kind === 'punct' && (target.text === '{' || target.text === '[')) {
            const close = matchIndex[cur]!;
            if (close > cur && close < rangeEnd) {
              if (declKind !== 'var') {
                collectPatternIdentifiersAndDefaults(cur, close + 1, precollectedDecls, ownFrame);
              } else {
                const ignoredDefaults: PrecollectedDecl[] = [];
                collectPatternIdentifiersAndDefaults(
                  cur,
                  close + 1,
                  ignoredDefaults,
                  currentFunctionScope(),
                );
              }
              cur = close + 1;
              if (cur < rangeEnd && tokens[cur]!.text === ':') {
                cur = skipTypeExpr(
                  tokens,
                  matchIndex,
                  source,
                  cur + 1,
                  rangeEnd,
                  new Set(['=', ',', ';']),
                );
              }
              if (cur < rangeEnd && tokens[cur]!.text === '=') {
                const initStart = cur + 1;
                cur = findInitializerEnd(tokens, matchIndex, source, initStart, rangeEnd);
              }
            } else {
              break;
            }
          } else {
            break;
          }
          if (cur < rangeEnd && tokens[cur]!.text === ',') {
            cur++;
            continue;
          }
          break;
        }
        i = cur < rangeEnd && tokens[cur]!.text === ';' ? cur + 1 : cur;
        continue;
      }
      i++;
    }

    const resolvePrecollectedDecls = (): number => {
      let shallowest = Infinity;
      for (const decl of precollectedDecls) {
        const exact = decl.allowExact
          ? evalStaticStringExpr(
            tokens,
            matchIndex,
            source,
            decl.initStart,
            decl.initEnd,
            resolveConst,
            fromInterpolation,
          )
          : undefined;
        const candidates = evalStaticStringCandidates(
          tokens,
          matchIndex,
          source,
          decl.initStart,
          decl.initEnd,
          resolveConst,
          resolveCandidates,
          fromInterpolation,
        );
        const mutated = mergeDeclaredBinding(
          decl.name,
          exact?.value,
          candidates.map((c) => c.value),
          decl.allowExact,
        );
        if (mutated < shallowest) shallowest = mutated;
      }
      return shallowest;
    };

    // Walk reassignments (`=`, `??=`, `||=`) and `var` initializers in this block and nested
    // control-flow blocks, `catch` clauses, `for` loops, and closures while keeping lexical
    // scope ownership accurate (`let`/`const`/`catch` stay block-scoped, `var` stays function-scoped).
    const resolveAssignmentsInBlock = (bStart: number, bEnd: number): number => {
      let shallowest = Infinity;
      const recordMutation = (depth: number): void => {
        if (depth < shallowest) shallowest = depth;
      };
      let k = bStart;
      while (k < bEnd) {
        const t = tokens[k]!;
        if (
          t.kind === 'ident' &&
          (t.text === 'declare' || t.text === 'interface' || t.text === 'type' ||
            t.text === 'import') &&
          isStatementBoundary(tokens, k)
        ) {
          if (
            t.text === 'declare' ||
            (t.text === 'import' && tokens[k + 1]?.text !== '(' && tokens[k + 1]?.text !== '.')
          ) {
            k = findStatementEnd(tokens, matchIndex, source, k + 1, bEnd);
            continue;
          }
          if (t.text === 'interface' && tokens[k + 1]?.kind === 'ident') {
            let cur = k + 2;
            while (cur < bEnd && tokens[cur]!.text !== '{' && tokens[cur]!.text !== ';') cur++;
            if (cur < bEnd && tokens[cur]!.text === '{') {
              const close = matchIndex[cur]!;
              k = close > cur ? close + 1 : cur + 1;
              continue;
            }
            k = cur + 1;
            continue;
          }
          if (t.text === 'type' && tokens[k + 1]?.kind === 'ident') {
            let cur = k + 2;
            if (cur < bEnd && tokens[cur]!.text === '<') {
              cur = skipBalancedAngles(tokens, cur, bEnd, matchIndex);
            }
            if (cur < bEnd && tokens[cur]!.text === '=') {
              const afterType = skipTypeExpr(
                tokens,
                matchIndex,
                source,
                cur + 1,
                bEnd,
                new Set([';']),
              );
              k = afterType < bEnd && tokens[afterType]!.text === ';' ? afterType + 1 : afterType;
              continue;
            }
          }
        }
        if (
          t.kind === 'ident' &&
          (t.text === 'const' || t.text === 'let' || t.text === 'var') &&
          (k === bStart ||
            (tokens[k - 1]!.text !== 'as' && tokens[k - 1]!.text !== '.' &&
              tokens[k - 1]!.text !== '<')) &&
          tokens[k + 1]?.text !== ':'
        ) {
          if (
            t.text === 'const' && tokens[k + 1]?.kind === 'ident' && tokens[k + 1]!.text === 'enum'
          ) {
            k++;
            continue;
          }
          const declKind = t.text;
          let cur = k + 1;
          while (cur < bEnd) {
            const target = tokens[cur];
            if (!target) break;
            if (target.kind === 'ident') {
              const varName = target.text;
              cur++;
              if (cur < bEnd && tokens[cur]!.text === '!') cur++;
              if (cur < bEnd && tokens[cur]!.text === ':') {
                cur = skipTypeExpr(
                  tokens,
                  matchIndex,
                  source,
                  cur + 1,
                  bEnd,
                  new Set(['=', ',', ';']),
                );
              }
              if (cur < bEnd && tokens[cur]!.text === '=') {
                const initStart = cur + 1;
                const initEnd = findInitializerEnd(tokens, matchIndex, source, initStart, bEnd);
                if (declKind === 'var') {
                  ensureBoundDynamic(varName, currentFunctionScope());
                  const candidates = evalStaticStringCandidates(
                    tokens,
                    matchIndex,
                    source,
                    initStart,
                    initEnd,
                    resolveConst,
                    resolveCandidates,
                    fromInterpolation,
                  );
                  recordMutation(
                    mergeAssignedCandidates(varName, candidates.map((c) => c.value)),
                  );
                }
                recordMutation(resolveAssignmentsInBlock(initStart, initEnd));
                cur = initEnd;
              }
            } else if (target.kind === 'punct' && (target.text === '{' || target.text === '[')) {
              const close = matchIndex[cur]!;
              if (close > cur && close < bEnd) {
                if (declKind === 'var') {
                  const varDefaults: PrecollectedDecl[] = [];
                  collectPatternIdentifiersAndDefaults(
                    cur,
                    close + 1,
                    varDefaults,
                    currentFunctionScope(),
                  );
                  for (const def of varDefaults) {
                    const candidates = evalStaticStringCandidates(
                      tokens,
                      matchIndex,
                      source,
                      def.initStart,
                      def.initEnd,
                      resolveConst,
                      resolveCandidates,
                      fromInterpolation,
                    );
                    recordMutation(
                      mergeAssignedCandidates(def.name, candidates.map((c) => c.value)),
                    );
                  }
                }
                cur = close + 1;
                if (cur < bEnd && tokens[cur]!.text === ':') {
                  cur = skipTypeExpr(
                    tokens,
                    matchIndex,
                    source,
                    cur + 1,
                    bEnd,
                    new Set(['=', ',', ';']),
                  );
                }
                if (cur < bEnd && tokens[cur]!.text === '=') {
                  const initStart = cur + 1;
                  const initEnd = findInitializerEnd(tokens, matchIndex, source, initStart, bEnd);
                  recordMutation(resolveAssignmentsInBlock(initStart, initEnd));
                  cur = initEnd;
                }
              } else {
                break;
              }
            } else {
              break;
            }
            if (cur < bEnd && tokens[cur]!.text === ',') {
              cur++;
              continue;
            }
            break;
          }
          k = cur < bEnd && tokens[cur]!.text === ';' ? cur + 1 : cur;
          continue;
        }
        if (
          t.kind === 'ident' &&
          t.text === 'function' &&
          (k === bStart || tokens[k - 1]!.text !== '.')
        ) {
          let cur = k + 1;
          if (tokens[cur]?.text === '*') cur++;
          if (tokens[cur]?.kind === 'ident') cur++;
          if (tokens[cur]?.text === '<') cur = skipBalancedAngles(tokens, cur, bEnd, matchIndex);
          if (cur < bEnd && tokens[cur]!.text === '(') {
            const closeParen = matchIndex[cur]!;
            if (closeParen > cur && closeParen < bEnd) {
              let bodyStart = closeParen + 1;
              if (bodyStart < bEnd && tokens[bodyStart]!.text === ':') {
                bodyStart = skipReturnTypeBeforeBody(
                  tokens,
                  matchIndex,
                  source,
                  bodyStart + 1,
                  bEnd,
                );
              }
              if (bodyStart < bEnd && tokens[bodyStart]!.text === '{') {
                const bodyClose = matchIndex[bodyStart]!;
                if (bodyClose > bodyStart && bodyClose < bEnd) {
                  pushScope('function');
                  prebindParamList(cur, closeParen);
                  recordMutation(precollectScopeBindings(bodyStart + 1, bodyClose));
                  popScope();
                  k = bodyClose + 1;
                  continue;
                }
              }
              k = bodyStart < bEnd && tokens[bodyStart]!.text === ';' ? bodyStart + 1 : bodyStart;
              continue;
            }
          }
        }
        if (
          t.kind === 'ident' && t.text === 'class' &&
          (k === bStart || tokens[k - 1]!.text !== '.')
        ) {
          let cur = k + 1;
          while (cur < bEnd && tokens[cur]!.text !== '{' && tokens[cur]!.text !== ';') {
            if (tokens[cur]!.text === '<') {
              cur = skipBalancedAngles(tokens, cur, bEnd, matchIndex);
              continue;
            }
            cur++;
          }
          if (cur < bEnd && tokens[cur]!.text === '{') {
            const close = matchIndex[cur]!;
            if (close > cur && close < bEnd) {
              recordMutation(resolveAssignmentsInClassBody(cur, close));
              k = close + 1;
              continue;
            }
          }
          k = cur + 1;
          continue;
        }
        if (
          t.kind === 'ident' && t.text === 'catch' &&
          (k === bStart || tokens[k - 1]!.text !== '.')
        ) {
          let cur = k + 1;
          let openParen = -1;
          let closeParen = -1;
          if (cur < bEnd && tokens[cur]!.text === '(') {
            openParen = cur;
            closeParen = matchIndex[cur]!;
            if (closeParen > cur && closeParen < bEnd) cur = closeParen + 1;
          }
          if (cur < bEnd && tokens[cur]!.text === '{') {
            const bodyClose = matchIndex[cur]!;
            if (bodyClose > cur && bodyClose < bEnd) {
              pushScope('block');
              if (openParen >= 0 && closeParen > openParen) {
                prebindParamList(openParen, closeParen);
              }
              recordMutation(precollectScopeBindings(cur + 1, bodyClose));
              popScope();
              k = bodyClose + 1;
              continue;
            }
          }
        }
        if (
          t.kind === 'ident' && t.text === 'for' &&
          (k === bStart || tokens[k - 1]!.text !== '.')
        ) {
          let cur = k + 1;
          if (tokens[cur]?.kind === 'ident' && tokens[cur]!.text === 'await') cur++;
          if (cur < bEnd && tokens[cur]!.text === '(') {
            const closeParen = matchIndex[cur]!;
            if (closeParen > cur && closeParen < bEnd) {
              const afterParen = closeParen + 1;
              pushScope('block');
              const forDepth = scopes.length - 1;
              const headerMut = precollectScopeBindings(cur + 1, closeParen);
              if (headerMut < forDepth) recordMutation(headerMut);
              if (afterParen < bEnd && tokens[afterParen]!.text === '{') {
                const bodyClose = matchIndex[afterParen]!;
                if (bodyClose > afterParen && bodyClose < bEnd) {
                  pushScope('block');
                  const bodyMut = precollectScopeBindings(afterParen + 1, bodyClose);
                  popScope();
                  if (bodyMut < forDepth) recordMutation(bodyMut);
                  popScope();
                  k = bodyClose + 1;
                  continue;
                }
              }
              const stmtEnd = findStatementEnd(tokens, matchIndex, source, afterParen, bEnd);
              const bodyMut = resolveAssignmentsInBlock(afterParen, stmtEnd);
              if (bodyMut < forDepth) recordMutation(bodyMut);
              popScope();
              k = stmtEnd;
              continue;
            }
          }
        }
        if (t.kind === 'punct' && t.text === '<') {
          const gt = findAngleClose(tokens, k, bEnd, matchIndex);
          if (
            gt > k &&
            gt + 1 < bEnd &&
            tokens[gt + 1]!.text === '(' &&
            findArrowAfterParen(tokens, matchIndex, source, gt + 1, bEnd) >= 0
          ) {
            k = gt + 1;
            continue;
          }
        }
        if (t.kind === 'punct' && t.text === '(') {
          const arrowIdx = findArrowAfterParen(tokens, matchIndex, source, k, bEnd);
          if (arrowIdx >= 0) {
            const closeParen = matchIndex[k]!;
            const bodyStart = arrowIdx + 1;
            pushScope('function');
            const fnDepth = scopes.length - 1;
            prebindParamList(k, closeParen);
            if (bodyStart < bEnd && tokens[bodyStart]!.text === '{') {
              const close = matchIndex[bodyStart]!;
              if (close > bodyStart && close < bEnd) {
                const bodyMut = precollectScopeBindings(bodyStart + 1, close);
                if (bodyMut < fnDepth) recordMutation(bodyMut);
                popScope();
                k = close + 1;
                continue;
              }
            }
            const exprEnd = findInitializerEnd(tokens, matchIndex, source, bodyStart, bEnd);
            const exprMut = resolveAssignmentsInBlock(bodyStart, exprEnd);
            if (exprMut < fnDepth) recordMutation(exprMut);
            popScope();
            k = exprEnd;
            continue;
          }
          k++;
          continue;
        }
        if (t.kind === 'ident' && k + 1 < bEnd && tokens[k + 1]!.text === '=>') {
          const bodyStart = k + 2;
          pushScope('function');
          const fnDepth = scopes.length - 1;
          bindDynamic(t.text);
          if (bodyStart < bEnd && tokens[bodyStart]!.text === '{') {
            const close = matchIndex[bodyStart]!;
            if (close > bodyStart && close < bEnd) {
              const bodyMut = precollectScopeBindings(bodyStart + 1, close);
              if (bodyMut < fnDepth) recordMutation(bodyMut);
              popScope();
              k = close + 1;
              continue;
            }
          }
          const exprEnd = findInitializerEnd(tokens, matchIndex, source, bodyStart, bEnd);
          const exprMut = resolveAssignmentsInBlock(bodyStart, exprEnd);
          if (exprMut < fnDepth) recordMutation(exprMut);
          popScope();
          k = exprEnd;
          continue;
        }
        if (t.kind === 'tplHead') {
          k = Math.min(bEnd, findTemplateEnd(tokens, matchIndex, k) + 1);
          continue;
        }
        if (t.kind === 'punct' && t.text === '{') {
          const close = matchIndex[k]!;
          if (close > k && close < bEnd) {
            if (
              !t.isJsxExprOpen &&
              !isObjectLiteralOpen(tokens, k, prefixCastStartByTarget, matchIndex)
            ) {
              pushScope('block');
              recordMutation(precollectScopeBindings(k + 1, close));
              popScope();
            } else if (
              !t.isJsxExprOpen &&
              close + 1 < bEnd &&
              tokens[close + 1]!.kind === 'punct' &&
              tokens[close + 1]!.text === '='
            ) {
              const assignDefaults: PrecollectedDecl[] = [];
              collectPatternIdentifiersAndDefaults(k, close + 1, assignDefaults, null);
              for (const def of assignDefaults) {
                const candidates = evalStaticStringCandidates(
                  tokens,
                  matchIndex,
                  source,
                  def.initStart,
                  def.initEnd,
                  resolveConst,
                  resolveCandidates,
                  fromInterpolation,
                );
                recordMutation(
                  mergeAssignedCandidates(def.name, candidates.map((c) => c.value)),
                );
              }
            } else if (!t.isJsxExprOpen) {
              recordMutation(resolveAssignmentsInObjectLiteral(k, close));
            }
            k = close + 1;
            continue;
          }
        }
        if (
          t.kind === 'ident' &&
          (k === bStart || tokens[k - 1]!.text !== '.') &&
          k + 1 < bEnd &&
          tokens[k + 1]!.kind === 'punct' &&
          (tokens[k + 1]!.text === '=' || tokens[k + 1]!.text === '??=' ||
            tokens[k + 1]!.text === '||=') &&
          !tokens[k + 2]?.isJsxExprOpen
        ) {
          const rhsStart = k + 2;
          const rhsEnd = findInitializerEnd(tokens, matchIndex, source, rhsStart, bEnd);
          const candidates = evalStaticStringCandidates(
            tokens,
            matchIndex,
            source,
            rhsStart,
            rhsEnd,
            resolveConst,
            resolveCandidates,
            fromInterpolation,
          );
          recordMutation(mergeAssignedCandidates(t.text, candidates.map((c) => c.value)));
          recordMutation(resolveAssignmentsInBlock(rhsStart, rhsEnd));
          k = rhsEnd;
          continue;
        }
        k++;
      }
      return shallowest;
    };

    /**
     * Propagate assignments inside an object literal's methods (`{ applyFallback() { ... } }`),
     * computed methods, getters/setters, spread expressions, and property value expressions while
     * isolating each method's own function/parameter scope.
     */
    const resolveAssignmentsInObjectLiteral = (openBrace: number, closeBrace: number): number => {
      let shallowest = Infinity;
      const recordMutation = (depth: number): void => {
        if (depth < shallowest) shallowest = depth;
      };
      let cur = openBrace + 1;
      while (cur < closeBrace) {
        while (cur < closeBrace && tokens[cur]!.kind === 'punct' && tokens[cur]!.text === ',') {
          cur++;
        }
        if (cur >= closeBrace) break;

        const entryEnd = findObjectMemberEnd(tokens, matchIndex, source, cur, closeBrace);
        const first = tokens[cur]!;

        if (first.kind === 'punct' && first.text === '...') {
          recordMutation(resolveAssignmentsInBlock(cur + 1, entryEnd));
          cur = entryEnd + 1;
          continue;
        }

        // Object method / getter / setter / async / generator (including computed `[expr](...) { ... }`).
        const method = parseObjectMethod(tokens, matchIndex, source, cur, entryEnd);
        if (method) {
          if (method.computedKeyStart >= 0) {
            recordMutation(
              resolveAssignmentsInBlock(method.computedKeyStart, method.computedKeyEnd),
            );
          }
          pushScope('function');
          const fnDepth = scopes.length - 1;
          prebindParamList(method.openParen, method.closeParen);
          const bodyMut = precollectScopeBindings(method.bodyOpen + 1, method.bodyClose);
          popScope();
          if (bodyMut < fnDepth) recordMutation(bodyMut);
          cur = entryEnd + 1;
          continue;
        }

        // Computed property `[expr]: value`.
        if (first.kind === 'punct' && first.text === '[') {
          const closeBracket = matchIndex[cur]!;
          if (
            closeBracket > cur &&
            closeBracket < entryEnd &&
            tokens[closeBracket + 1]?.kind === 'punct' &&
            tokens[closeBracket + 1]?.text === ':'
          ) {
            recordMutation(resolveAssignmentsInBlock(cur + 1, closeBracket));
            recordMutation(resolveAssignmentsInBlock(closeBracket + 2, entryEnd));
            cur = entryEnd + 1;
            continue;
          }
        }

        // Standard `key: value` property.
        if (
          (first.kind === 'ident' || first.kind === 'string' || first.kind === 'number') &&
          cur + 1 < entryEnd &&
          tokens[cur + 1]!.kind === 'punct' &&
          tokens[cur + 1]!.text === ':'
        ) {
          recordMutation(resolveAssignmentsInBlock(cur + 2, entryEnd));
          cur = entryEnd + 1;
          continue;
        }

        cur = entryEnd + 1;
      }
      return shallowest;
    };

    /**
     * Propagate assignments inside class methods, constructors, getters/setters, `static {}` blocks,
     * and field initializer expressions (never treating class field names as local variable writes).
     */
    const resolveAssignmentsInClassBody = (openBrace: number, closeBrace: number): number => {
      let shallowest = Infinity;
      const recordMutation = (depth: number): void => {
        if (depth < shallowest) shallowest = depth;
      };
      pushScope('block');
      const classDepth = scopes.length - 1;
      let cur = openBrace + 1;
      while (cur < closeBrace) {
        const t = tokens[cur]!;
        if (t.kind === 'punct' && t.text === ';') {
          cur++;
          continue;
        }
        if (t.kind === 'ident' && t.text === 'static' && tokens[cur + 1]?.text === '{') {
          const bodyOpen = cur + 1;
          const bodyClose = matchIndex[bodyOpen]!;
          if (bodyClose > bodyOpen && bodyClose < closeBrace) {
            pushScope('function');
            const fnDepth = scopes.length - 1;
            const bodyMut = precollectScopeBindings(bodyOpen + 1, bodyClose);
            popScope();
            if (bodyMut < fnDepth) recordMutation(bodyMut);
            cur = bodyClose + 1;
            continue;
          }
        }
        let isAmbient = false;
        while (
          cur < closeBrace &&
          tokens[cur]!.kind === 'ident' &&
          CLASS_MEMBER_MODIFIERS.has(tokens[cur]!.text) &&
          canFollowMemberModifier(
            tokens,
            cur,
            closeBrace,
            tokens[cur]!.text === 'async' || tokens[cur]!.text === 'public' ||
              tokens[cur]!.text === 'private' || tokens[cur]!.text === 'protected' ||
              tokens[cur]!.text === 'static' || tokens[cur]!.text === 'override',
            true,
          )
        ) {
          if (tokens[cur]!.text === 'declare' || tokens[cur]!.text === 'abstract') {
            isAmbient = true;
          }
          cur++;
        }
        if (
          cur < closeBrace &&
          tokens[cur]!.kind === 'ident' &&
          (tokens[cur]!.text === 'get' || tokens[cur]!.text === 'set') &&
          canFollowMemberModifier(tokens, cur, closeBrace, false, true)
        ) {
          cur++;
        }
        if (cur < closeBrace && tokens[cur]!.text === '*') cur++;
        if (cur >= closeBrace) break;

        if (isAmbient) {
          cur = findStatementEnd(tokens, matchIndex, source, cur, closeBrace);
          continue;
        }

        let afterName = -1;
        if (tokens[cur]!.text === '#' && tokens[cur + 1]?.kind === 'ident') {
          afterName = cur + 2;
        } else if (tokens[cur]!.kind === 'punct' && tokens[cur]!.text === '[') {
          const closeBracket = matchIndex[cur]!;
          if (closeBracket > cur && closeBracket < closeBrace) {
            recordMutation(resolveAssignmentsInBlock(cur + 1, closeBracket));
            afterName = closeBracket + 1;
          }
        } else if (
          tokens[cur]!.kind === 'ident' ||
          tokens[cur]!.kind === 'string' ||
          tokens[cur]!.kind === 'number'
        ) {
          afterName = cur + 1;
        }

        if (afterName < 0) {
          cur++;
          continue;
        }
        if (afterName < closeBrace && tokens[afterName]!.text === '<') {
          afterName = skipBalancedAngles(tokens, afterName, closeBrace, matchIndex);
        }
        if (afterName < closeBrace && tokens[afterName]!.text === '(') {
          const closeParen = matchIndex[afterName]!;
          if (closeParen > afterName && closeParen < closeBrace) {
            let bodyOpen = closeParen + 1;
            if (bodyOpen < closeBrace && tokens[bodyOpen]!.text === ':') {
              bodyOpen = skipReturnTypeBeforeBody(
                tokens,
                matchIndex,
                source,
                bodyOpen + 1,
                closeBrace,
              );
            }
            if (bodyOpen < closeBrace && tokens[bodyOpen]!.text === '{') {
              const bodyClose = matchIndex[bodyOpen]!;
              if (bodyClose > bodyOpen && bodyClose < closeBrace) {
                pushScope('function');
                const fnDepth = scopes.length - 1;
                prebindParamList(afterName, closeParen);
                const bodyMut = precollectScopeBindings(bodyOpen + 1, bodyClose);
                popScope();
                if (bodyMut < fnDepth) recordMutation(bodyMut);
                cur = bodyClose + 1;
                continue;
              }
            }
            cur = bodyOpen < closeBrace && tokens[bodyOpen]!.text === ';' ? bodyOpen + 1 : bodyOpen;
            continue;
          }
        }

        // Class field declaration `name [!?] [: Type] [= init] [;]`.
        if (
          afterName < closeBrace &&
          (tokens[afterName]!.text === '!' || tokens[afterName]!.text === '?')
        ) {
          afterName++;
        }
        if (afterName < closeBrace && tokens[afterName]!.text === ':') {
          afterName = skipTypeExpr(
            tokens,
            matchIndex,
            source,
            afterName + 1,
            closeBrace,
            new Set(['=', ';']),
          );
        }
        if (afterName < closeBrace && tokens[afterName]!.text === '=') {
          const initStart = afterName + 1;
          const initEnd = findInitializerEnd(tokens, matchIndex, source, initStart, closeBrace);
          recordMutation(resolveAssignmentsInBlock(initStart, initEnd));
          cur = initEnd < closeBrace && tokens[initEnd]!.text === ';' ? initEnd + 1 : initEnd;
          continue;
        }
        cur = afterName < closeBrace && tokens[afterName]!.text === ';'
          ? afterName + 1
          : Math.max(cur + 1, afterName);
      }
      popScope();
      return shallowest < classDepth ? shallowest : Infinity;
    };

    let shallowestOverall = Infinity;
    for (let pass = 0; pass < 4; pass++) {
      const declMut = resolvePrecollectedDecls();
      if (declMut < shallowestOverall) shallowestOverall = declMut;
      if (declMut === Infinity) break;
    }
    for (let iter = 0; iter < 6; iter++) {
      const assignMut = resolveAssignmentsInBlock(rangeStart, rangeEnd);
      if (assignMut < shallowestOverall) shallowestOverall = assignMut;
      if (assignMut === Infinity) break;
      for (let pass = 0; pass < 4; pass++) {
        const declMut = resolvePrecollectedDecls();
        if (declMut < shallowestOverall) shallowestOverall = declMut;
        if (declMut === Infinity) break;
      }
    }
    return shallowestOverall < ownDepth ? shallowestOverall : Infinity;
  };
  precollectScopeBindings(0, tokens.length);

  /** Bind all variable identifiers declared in a destructuring/parameter pattern, walking default expressions. */
  const bindPatternAndWalkDefaults = (
    start: number,
    end: number,
    declKind: 'param' | 'const' | 'let' | 'var' = 'param',
  ): void => {
    const bindOrPreserve = (bindingName: string, defaultCandidates?: readonly string[]): void => {
      if (declKind === 'param') {
        if (defaultCandidates && defaultCandidates.length > 0) {
          bindStaticConst(bindingName, undefined, defaultCandidates);
        } else {
          bindDynamic(bindingName);
        }
        return;
      }
      if (declKind === 'var') {
        ensureBoundDynamic(bindingName, currentFunctionScope());
        if (defaultCandidates && defaultCandidates.length > 0) {
          mergeAssignedCandidates(bindingName, defaultCandidates);
        }
        return;
      }
      ensureBoundDynamic(bindingName);
      if (defaultCandidates && defaultCandidates.length > 0) {
        mergeDeclaredBinding(bindingName, undefined, defaultCandidates, false);
      }
    };

    let i = start;
    while (i < end) {
      const tok = tokens[i]!;
      if (tok.kind === 'punct' && tok.text === '...') {
        i++;
        continue;
      }
      if (
        tok.kind === 'ident' && PARAM_MODIFIERS.has(tok.text) && tokens[i + 1]?.kind === 'ident'
      ) {
        i++;
        continue;
      }
      if (tok.kind === 'punct' && (tok.text === '{' || tok.text === '[')) {
        const close = matchIndex[i]!;
        if (close > i && close < end) {
          if (tok.text === '{') {
            let cur = i + 1;
            while (cur < close) {
              const itemEnd = findExprCommaEnd(tokens, matchIndex, source, cur, close);
              if (cur < itemEnd) {
                let p = cur;
                if (tokens[p]!.text === '...') p++;
                if (tokens[p]?.text === '[') {
                  const closeBracket = matchIndex[p]!;
                  if (
                    closeBracket > p &&
                    closeBracket < itemEnd &&
                    tokens[closeBracket + 1]?.text === ':'
                  ) {
                    walkRange(p + 1, closeBracket);
                    bindPatternAndWalkDefaults(closeBracket + 2, itemEnd, declKind);
                  }
                } else if (tokens[p]?.kind === 'ident' || tokens[p]?.kind === 'string') {
                  if (tokens[p + 1]?.text === ':') {
                    // `{ key: localBinding = defaultVal }`
                    bindPatternAndWalkDefaults(p + 2, itemEnd, declKind);
                  } else {
                    if (tokens[p]!.kind === 'ident') {
                      const bindingName = tokens[p]!.text;
                      if (tokens[p + 1]?.text === '=' && p + 2 < itemEnd) {
                        const defaultCandidates = evalStaticStringCandidates(
                          tokens,
                          matchIndex,
                          source,
                          p + 2,
                          itemEnd,
                          resolveConst,
                          resolveCandidates,
                          fromInterpolation,
                        );
                        bindOrPreserve(
                          bindingName,
                          defaultCandidates.map((c) => c.value),
                        );
                      } else {
                        bindOrPreserve(bindingName);
                      }
                    }
                    if (tokens[p + 1]?.text === '=') {
                      walkRange(p + 2, itemEnd);
                    }
                  }
                }
              }
              cur = itemEnd + 1;
            }
          } else {
            let cur = i + 1;
            while (cur < close) {
              const itemEnd = findExprCommaEnd(tokens, matchIndex, source, cur, close);
              if (cur < itemEnd) bindPatternAndWalkDefaults(cur, itemEnd, declKind);
              cur = itemEnd + 1;
            }
          }
          i = close + 1;
          if (i < end && tokens[i]!.text === '?') i++;
          if (i < end && tokens[i]!.text === ':') {
            i = skipTypeExpr(tokens, matchIndex, source, i + 1, end, new Set(['=', ',', ';']));
          }
          if (i < end && tokens[i]!.text === '=') {
            walkRange(i + 1, end);
            return;
          }
          continue;
        }
      }
      if (tok.kind === 'ident') {
        const bindingName = tok.text;
        i++;
        if (i < end && tokens[i]!.text === '?') i++;
        if (i < end && tokens[i]!.text === ':') {
          i = skipTypeExpr(tokens, matchIndex, source, i + 1, end, new Set(['=', ',', ';']));
        }
        if (i < end && tokens[i]!.text === '=') {
          const defaultCandidates = evalStaticStringCandidates(
            tokens,
            matchIndex,
            source,
            i + 1,
            end,
            resolveConst,
            resolveCandidates,
            fromInterpolation,
          );
          bindOrPreserve(
            bindingName,
            defaultCandidates.map((c) => c.value),
          );
          walkRange(i + 1, end);
          return;
        }
        bindOrPreserve(bindingName);
        continue;
      }
      i++;
    }
  };

  /** Parse parameter list inside `(openParen .. closeParen)` into the current (pushed) scope. */
  const bindFunctionParams = (openParen: number, closeParen: number): void => {
    for (
      const [cur, paramEnd] of splitParamList(tokens, matchIndex, source, openParen, closeParen)
    ) {
      bindPatternAndWalkDefaults(cur, paramEnd);
    }
  };

  /**
   * Collect static string candidates from `return <expr>` statements directly owned by a getter
   * body (descending into nested control-flow blocks with their own block scopes while skipping
   * nested functions, arrows, classes, and object literals).
   */
  const collectDirectReturnCandidates = (
    rangeStart: number,
    rangeEnd: number,
  ): StaticStringCandidate[] => {
    const collected: StaticStringCandidate[] = [];
    let k = rangeStart;
    while (k < rangeEnd) {
      const t = tokens[k]!;
      if (
        t.kind === 'ident' &&
        (t.text === 'declare' || t.text === 'interface' || t.text === 'type' ||
          t.text === 'import') &&
        isStatementBoundary(tokens, k)
      ) {
        if (
          t.text === 'declare' ||
          (t.text === 'import' && tokens[k + 1]?.text !== '(' && tokens[k + 1]?.text !== '.')
        ) {
          k = findStatementEnd(tokens, matchIndex, source, k + 1, rangeEnd);
          continue;
        }
        if (t.text === 'interface' && tokens[k + 1]?.kind === 'ident') {
          let cur = k + 2;
          while (cur < rangeEnd && tokens[cur]!.text !== '{' && tokens[cur]!.text !== ';') cur++;
          if (cur < rangeEnd && tokens[cur]!.text === '{') {
            const close = matchIndex[cur]!;
            k = close > cur ? close + 1 : cur + 1;
            continue;
          }
          k = cur + 1;
          continue;
        }
        if (t.text === 'type' && tokens[k + 1]?.kind === 'ident') {
          let cur = k + 2;
          if (cur < rangeEnd && tokens[cur]!.text === '<') {
            cur = skipBalancedAngles(tokens, cur, rangeEnd, matchIndex);
          }
          if (cur < rangeEnd && tokens[cur]!.text === '=') {
            const afterType = skipTypeExpr(
              tokens,
              matchIndex,
              source,
              cur + 1,
              rangeEnd,
              new Set([';']),
            );
            k = afterType < rangeEnd && tokens[afterType]!.text === ';' ? afterType + 1 : afterType;
            continue;
          }
        }
      }
      if (
        t.kind === 'ident' && t.text === 'function' &&
        (k === rangeStart || tokens[k - 1]!.text !== '.')
      ) {
        let cur = k + 1;
        if (tokens[cur]?.text === '*') cur++;
        if (tokens[cur]?.kind === 'ident') cur++;
        if (tokens[cur]?.text === '<') cur = skipBalancedAngles(tokens, cur, rangeEnd, matchIndex);
        if (cur < rangeEnd && tokens[cur]!.text === '(') {
          const closeParen = matchIndex[cur]!;
          if (closeParen > cur && closeParen < rangeEnd) {
            let bodyOpen = closeParen + 1;
            if (bodyOpen < rangeEnd && tokens[bodyOpen]!.text === ':') {
              bodyOpen = skipReturnTypeBeforeBody(
                tokens,
                matchIndex,
                source,
                bodyOpen + 1,
                rangeEnd,
              );
            }
            if (bodyOpen < rangeEnd && tokens[bodyOpen]!.text === '{') {
              const bodyClose = matchIndex[bodyOpen]!;
              k = bodyClose > bodyOpen ? bodyClose + 1 : bodyOpen + 1;
              continue;
            }
            k = bodyOpen < rangeEnd && tokens[bodyOpen]!.text === ';' ? bodyOpen + 1 : bodyOpen;
            continue;
          }
        }
      }
      if (
        t.kind === 'ident' && t.text === 'class' &&
        (k === rangeStart || tokens[k - 1]!.text !== '.')
      ) {
        let cur = k + 1;
        while (cur < rangeEnd && tokens[cur]!.text !== '{' && tokens[cur]!.text !== ';') {
          if (tokens[cur]!.text === '<') {
            cur = skipBalancedAngles(tokens, cur, rangeEnd, matchIndex);
            continue;
          }
          cur++;
        }
        if (cur < rangeEnd && tokens[cur]!.text === '{') {
          const close = matchIndex[cur]!;
          k = close > cur ? close + 1 : cur + 1;
          continue;
        }
      }
      if (
        t.kind === 'ident' && t.text === 'catch' &&
        (k === rangeStart || tokens[k - 1]!.text !== '.')
      ) {
        let cur = k + 1;
        let openParen = -1;
        let closeParen = -1;
        if (cur < rangeEnd && tokens[cur]!.text === '(') {
          openParen = cur;
          closeParen = matchIndex[cur]!;
          if (closeParen > cur && closeParen < rangeEnd) cur = closeParen + 1;
        }
        if (cur < rangeEnd && tokens[cur]!.text === '{') {
          const bodyClose = matchIndex[cur]!;
          if (bodyClose > cur && bodyClose < rangeEnd) {
            pushScope('block');
            if (openParen >= 0 && closeParen > openParen) prebindParamList(openParen, closeParen);
            precollectScopeBindings(cur + 1, bodyClose);
            collected.push(...collectDirectReturnCandidates(cur + 1, bodyClose));
            popScope();
            k = bodyClose + 1;
            continue;
          }
        }
      }
      if (
        t.kind === 'ident' && t.text === 'for' &&
        (k === rangeStart || tokens[k - 1]!.text !== '.')
      ) {
        let cur = k + 1;
        if (tokens[cur]?.kind === 'ident' && tokens[cur]!.text === 'await') cur++;
        if (cur < rangeEnd && tokens[cur]!.text === '(') {
          const closeParen = matchIndex[cur]!;
          if (closeParen > cur && closeParen < rangeEnd) {
            const afterParen = closeParen + 1;
            pushScope('block');
            precollectScopeBindings(cur + 1, closeParen);
            if (afterParen < rangeEnd && tokens[afterParen]!.text === '{') {
              const bodyClose = matchIndex[afterParen]!;
              if (bodyClose > afterParen && bodyClose < rangeEnd) {
                pushScope('block');
                precollectScopeBindings(afterParen + 1, bodyClose);
                collected.push(...collectDirectReturnCandidates(afterParen + 1, bodyClose));
                popScope();
                popScope();
                k = bodyClose + 1;
                continue;
              }
            }
            const stmtEnd = findStatementEnd(tokens, matchIndex, source, afterParen, rangeEnd);
            collected.push(...collectDirectReturnCandidates(afterParen, stmtEnd));
            popScope();
            k = stmtEnd;
            continue;
          }
        }
      }
      if (t.kind === 'punct' && t.text === '<') {
        const gt = findAngleClose(tokens, k, rangeEnd, matchIndex);
        if (
          gt > k &&
          gt + 1 < rangeEnd &&
          tokens[gt + 1]!.text === '(' &&
          findArrowAfterParen(tokens, matchIndex, source, gt + 1, rangeEnd) >= 0
        ) {
          k = gt + 1;
          continue;
        }
      }
      if (t.kind === 'punct' && t.text === '(') {
        const arrowIdx = findArrowAfterParen(tokens, matchIndex, source, k, rangeEnd);
        if (arrowIdx >= 0) {
          const bodyStart = arrowIdx + 1;
          if (bodyStart < rangeEnd && tokens[bodyStart]!.text === '{') {
            const close = matchIndex[bodyStart]!;
            k = close > bodyStart ? close + 1 : bodyStart + 1;
          } else {
            k = findInitializerEnd(tokens, matchIndex, source, bodyStart, rangeEnd);
          }
          continue;
        }
        const close = matchIndex[k]!;
        if (close > k && close < rangeEnd) {
          k = close + 1;
          continue;
        }
      }
      if (t.kind === 'ident' && k + 1 < rangeEnd && tokens[k + 1]!.text === '=>') {
        const bodyStart = k + 2;
        if (bodyStart < rangeEnd && tokens[bodyStart]!.text === '{') {
          const close = matchIndex[bodyStart]!;
          k = close > bodyStart ? close + 1 : bodyStart + 1;
        } else {
          k = findInitializerEnd(tokens, matchIndex, source, bodyStart, rangeEnd);
        }
        continue;
      }
      if (t.kind === 'tplHead') {
        k = Math.min(rangeEnd, findTemplateEnd(tokens, matchIndex, k) + 1);
        continue;
      }
      if (t.kind === 'punct' && t.text === '{') {
        const close = matchIndex[k]!;
        if (close > k && close < rangeEnd) {
          if (
            !t.isJsxExprOpen &&
            !isObjectLiteralOpen(tokens, k, prefixCastStartByTarget, matchIndex)
          ) {
            pushScope('block');
            precollectScopeBindings(k + 1, close);
            collected.push(...collectDirectReturnCandidates(k + 1, close));
            popScope();
          }
          k = close + 1;
          continue;
        }
      }
      if (
        t.kind === 'ident' &&
        t.text === 'return' &&
        (k === rangeStart || tokens[k - 1]!.text !== '.')
      ) {
        const next = k + 1 < rangeEnd ? tokens[k + 1] : undefined;
        if (
          !next ||
          next.text === ';' ||
          next.text === '}' ||
          hasNewlineBetween(source, t.end, next.start)
        ) {
          k++;
          continue;
        }
        const stmtEnd = findStatementEnd(tokens, matchIndex, source, k + 1, rangeEnd);
        const exprEnd = stmtEnd > k + 1 && tokens[stmtEnd - 1]?.text === ';'
          ? stmtEnd - 1
          : stmtEnd;
        collected.push(
          ...evalStaticStringCandidates(
            tokens,
            matchIndex,
            source,
            k + 1,
            exprEnd,
            resolveConst,
            resolveCandidates,
            fromInterpolation,
          ),
        );
        k = stmtEnd;
        continue;
      }
      k++;
    }
    return collected;
  };

  /** Inspect direct properties of a runtime object literal `{ openBrace .. closeBrace }` and recurse into values. */
  const inspectObjectLiteral = (openBrace: number, closeBrace: number): void => {
    const properties: ParsedProperty[] = [];
    let cur = openBrace + 1;

    while (cur < closeBrace) {
      while (cur < closeBrace && tokens[cur]!.kind === 'punct' && tokens[cur]!.text === ',') {
        cur++;
      }
      if (cur >= closeBrace) break;

      const entryEnd = findObjectMemberEnd(tokens, matchIndex, source, cur, closeBrace);
      const first = tokens[cur]!;

      // Spread `...expr`.
      if (first.kind === 'punct' && first.text === '...') {
        walkRange(cur + 1, entryEnd);
        cur = entryEnd + 1;
        continue;
      }

      // Object method / getter / setter / async / generator (including computed `[expr](...) { ... }`).
      const method = parseObjectMethod(tokens, matchIndex, source, cur, entryEnd);
      if (method) {
        const getterKeys: string[] = [];
        if (method.isGetter) {
          if (method.computedKeyStart >= 0) {
            const parsedKeys = evalStaticStringCandidates(
              tokens,
              matchIndex,
              source,
              method.computedKeyStart,
              method.computedKeyEnd,
              resolveConst,
              resolveCandidates,
              fromInterpolation,
            );
            for (const keyName of new Set(parsedKeys.map((k) => k.value))) {
              getterKeys.push(keyName);
            }
          } else if (method.nameTokenIdx >= 0) {
            const nameTok = tokens[method.nameTokenIdx]!;
            getterKeys.push(nameTok.kind === 'string' ? (nameTok.value ?? '') : nameTok.text);
          }
        }
        if (method.computedKeyStart >= 0) {
          walkRange(method.computedKeyStart, method.computedKeyEnd);
        }
        pushScope('function');
        bindFunctionParams(method.openParen, method.closeParen);
        precollectScopeBindings(method.bodyOpen + 1, method.bodyClose);
        if (getterKeys.length > 0) {
          const returnCandidates = collectDirectReturnCandidates(
            method.bodyOpen + 1,
            method.bodyClose,
          );
          if (returnCandidates.length > 0) {
            for (const keyName of getterKeys) {
              properties.push({ key: keyName, candidates: returnCandidates });
            }
          }
        }
        walkRange(method.bodyOpen + 1, method.bodyClose);
        popScope();
        cur = entryEnd + 1;
        continue;
      }

      // Computed property `[expr]: value`.
      if (first.kind === 'punct' && first.text === '[') {
        const closeBracket = matchIndex[cur]!;
        if (
          closeBracket > cur &&
          closeBracket < entryEnd &&
          tokens[closeBracket + 1]?.kind === 'punct' &&
          tokens[closeBracket + 1]?.text === ':'
        ) {
          const parsedKeys = evalStaticStringCandidates(
            tokens,
            matchIndex,
            source,
            cur + 1,
            closeBracket,
            resolveConst,
            resolveCandidates,
            fromInterpolation,
          );
          const valStart = closeBracket + 2;
          if (parsedKeys.length > 0 && valStart < entryEnd) {
            const candidates = evalStaticStringCandidates(
              tokens,
              matchIndex,
              source,
              valStart,
              entryEnd,
              resolveConst,
              resolveCandidates,
              fromInterpolation,
            );
            for (const keyName of new Set(parsedKeys.map((k) => k.value))) {
              properties.push({ key: keyName, candidates });
            }
          }
          walkRange(cur + 1, closeBracket);
          if (valStart < entryEnd) walkRange(valStart, entryEnd);
          cur = entryEnd + 1;
          continue;
        }
        walkRange(cur, entryEnd);
        cur = entryEnd + 1;
        continue;
      }

      // Standard `key: value` or shorthand `key`.
      if (first.kind === 'ident' || first.kind === 'string') {
        const key = first.kind === 'string' ? (first.value ?? '') : first.text;
        const second = cur + 1 < entryEnd ? tokens[cur + 1] : undefined;

        if (!second) {
          // Shorthand `{ version }`.
          if (first.kind === 'ident') {
            const resolved = resolveCandidates(key);
            if (resolved.length > 0) {
              properties.push({
                key,
                candidates: resolved.map((value) => ({
                  value,
                  isDirectLiteral: false,
                  offset: first.start,
                })),
              });
            }
          }
          cur = entryEnd + 1;
          continue;
        }

        if (second.kind === 'punct' && second.text === ':') {
          const valStart = cur + 2;
          if (valStart < entryEnd) {
            const candidates = evalStaticStringCandidates(
              tokens,
              matchIndex,
              source,
              valStart,
              entryEnd,
              resolveConst,
              resolveCandidates,
              fromInterpolation,
            );
            properties.push({ key, candidates });
            walkRange(valStart, entryEnd);
          }
          cur = entryEnd + 1;
          continue;
        }
      }

      walkRange(cur, entryEnd);
      cur = entryEnd + 1;
    }

    const versionCandidates = properties
      .filter((prop) => prop.key === 'version')
      .flatMap((prop) => prop.candidates)
      .filter((candidate) => SEMVER_LITERAL.test(candidate.value));

    if (versionCandidates.length > 0) {
      const netscriptName = properties
        .filter((prop) => prop.key === 'name')
        .flatMap((prop) => prop.candidates)
        .find((candidate) => NETSCRIPT_IDENTITY_NAME.test(candidate.value));
      const mcpInfo = isMcpInfoPrefix(tokens, matchIndex, openBrace, prefixCastStartByTarget);

      for (const versionProp of versionCandidates) {
        if (netscriptName) {
          sink.push({
            offset: mapOffset(versionProp.offset),
            rule: 'netscript-identity-version',
            version: versionProp.value,
            message:
              `NetScript identity "${netscriptName.value}" hardcodes version "${versionProp.value}"; import the package's generated version constant instead`,
          });
        } else if (mcpInfo) {
          sink.push({
            offset: mapOffset(versionProp.offset),
            rule: 'mcp-info-fixed-version',
            version: versionProp.value,
            message:
              `MCP identity object hardcodes version "${versionProp.value}"; import the package's generated version constant instead`,
          });
        } else if (
          versionProp.isDirectLiteral &&
          NONZERO_ZERO_ZERO_SEMVER.test(versionProp.value)
        ) {
          sink.push({
            offset: mapOffset(versionProp.offset),
            rule: 'fixed-netscript-version-property',
            version: versionProp.value,
            message:
              `published source hardcodes NetScript-like version "${versionProp.value}"; import the package's generated version constant instead`,
          });
        }
      }
    }
  };

  /** Assemble and scan a template literal (plain or interpolated) using the active lexical scopes. */
  const inspectTemplateLiteral = (headIdx: number): number => {
    const head = tokens[headIdx]!;
    const chars: string[] = [];
    const offsets: number[] = [];
    const interpFlags: boolean[] = [];

    const appendRawSlice = (rawStart: number, rawEnd: number): void => {
      for (let pos = rawStart; pos < rawEnd; pos++) {
        const ch = source[pos]!;
        if (ch === '\\' && pos + 1 < rawEnd) {
          const next = source[pos + 1]!;
          if (next === '`' || next === '$' || next === '\\') {
            chars.push(next);
            offsets.push(mapOffset(pos));
            interpFlags.push(false);
            pos++;
            continue;
          }
        }
        chars.push(ch);
        offsets.push(mapOffset(pos));
        interpFlags.push(false);
      }
    };

    const appendSynthetic = (text: string, sourceOffset: number): void => {
      const mapped = mapOffset(sourceOffset);
      for (let k = 0; k < text.length; k++) {
        chars.push(text[k]!);
        offsets.push(mapped);
        interpFlags.push(true);
      }
    };

    let endIdx = headIdx;
    if (head.kind === 'template') {
      appendRawSlice(head.rawStart ?? head.start + 1, head.rawEnd ?? head.end - 1);
    } else {
      appendRawSlice(head.rawStart ?? head.start + 1, head.rawEnd ?? head.end - 2);
      let cur = headIdx;
      while (tokens[cur]!.kind !== 'tplTail') {
        const nextChunk = matchIndex[cur]!;
        if (nextChunk <= cur) {
          endIdx = tokens.length - 1;
          break;
        }
        const exprStart = cur + 1;
        const exprEnd = nextChunk;
        // Walk the interpolation expression itself in normal JS/TS mode.
        walkRange(exprStart, exprEnd);

        // Substitute static local constant values directly into the template text; mask dynamic
        // values (such as imported generated metadata constants) with a non-semver placeholder.
        const exprSourceOffset = exprStart < exprEnd ? tokens[exprStart]!.start : tokens[cur]!.end;
        const staticVal = evalStaticStringExpr(
          tokens,
          matchIndex,
          source,
          exprStart,
          exprEnd,
          resolveConst,
          fromInterpolation,
        );
        if (staticVal !== undefined) {
          appendSynthetic(staticVal.value, exprSourceOffset);
        } else {
          const staticJson = evalStaticJsonStringify(
            tokens,
            matchIndex,
            source,
            exprStart,
            exprEnd,
            resolveConst,
            resolveCandidates,
          );
          if (staticJson !== undefined) {
            appendSynthetic(staticJson, exprSourceOffset);
          } else {
            const candidates = evalStaticStringCandidates(
              tokens,
              matchIndex,
              source,
              exprStart,
              exprEnd,
              resolveConst,
              resolveCandidates,
              fromInterpolation,
            );
            const semverCandidate = candidates.find((c) => SEMVER_LITERAL.test(c.value));
            if (semverCandidate) {
              appendSynthetic(semverCandidate.value, exprSourceOffset);
            } else {
              appendSynthetic('__DYNAMIC__', exprSourceOffset);
            }
          }
        }

        const chunk = tokens[nextChunk]!;
        appendRawSlice(chunk.rawStart ?? chunk.start + 1, chunk.rawEnd ?? chunk.end - 1);
        cur = nextChunk;
        endIdx = nextChunk;
      }
    }

    const assembled = chars.join('');
    if (/<script\b/i.test(assembled)) {
      // Extract only `<script ...>...</script>` bodies so HTML prose apostrophes (even on the same
      // line before `<script>`) never poison JS lexing.
      const scriptPattern = /<script\b[^>]*>([\s\S]*?)(?:<\/script>|$)/gi;
      for (const match of assembled.matchAll(scriptPattern)) {
        const body = match[1] ?? '';
        if (!body.includes('{') || !body.includes('version')) continue;
        const fullMatchStart = match.index ?? 0;
        const bodyOffset = fullMatchStart + match[0]!.indexOf('>') + 1;
        const bodyInterp = interpFlags.slice(bodyOffset, bodyOffset + body.length);
        analyzeSourceSegment(
          body,
          false,
          (localOffset) => {
            const idx = Math.min(offsets.length - 1, Math.max(0, bodyOffset + localOffset));
            return offsets[idx] ?? mapOffset(head.start);
          },
          sink,
          bodyInterp,
        );
      }
    } else if (assembled.includes('{') && assembled.includes('version')) {
      analyzeSourceSegment(
        assembled,
        false,
        (localOffset) => {
          const idx = Math.min(offsets.length - 1, Math.max(0, localOffset));
          return offsets[idx] ?? mapOffset(head.start);
        },
        sink,
        interpFlags,
      );
    }

    return endIdx;
  };

  /** Walk tokens `[start, end)` with full lexical scoping and type-only context skipping. */
  const walkRange = (start: number, end: number, inClassBody = false): void => {
    let i = start;
    while (i < end) {
      const tok = tokens[i]!;

      // 1. `import` / `export` clauses.
      if (tok.kind === 'ident' && tok.text === 'import' && isStatementBoundary(tokens, i)) {
        // Skip dynamic `import(...)` and `import.meta`.
        if (tokens[i + 1]?.text !== '(' && tokens[i + 1]?.text !== '.') {
          const stmtEnd = findStatementEnd(tokens, matchIndex, source, i + 1, end);
          // Mark imported identifiers as dynamic so they cannot be mistaken for local literals.
          for (let j = i + 1; j < stmtEnd; j++) {
            if (tokens[j]!.kind === 'ident' && tokens[j]!.text === 'from') break;
            if (
              tokens[j]!.kind === 'ident' &&
              tokens[j]!.text !== 'type' &&
              tokens[j]!.text !== 'as' &&
              tokens[j + 1]?.text !== 'as'
            ) {
              bindDynamic(tokens[j]!.text);
            }
          }
          i = stmtEnd;
          continue;
        }
      }

      if (tok.kind === 'ident' && tok.text === 'export' && isStatementBoundary(tokens, i)) {
        const next = tokens[i + 1];
        if (next?.kind === 'ident' && next.text === 'type') {
          if (tokens[i + 2]?.text === '{' || tokens[i + 2]?.text === '*') {
            i = findStatementEnd(tokens, matchIndex, source, i + 2, end);
            continue;
          }
          // `export type Foo = ...` falls through to `type` alias handling at `i + 1`.
          i++;
          continue;
        }
        if (next?.text === '{' || next?.text === '*') {
          i = findStatementEnd(tokens, matchIndex, source, i + 1, end);
          continue;
        }
        i++;
        continue;
      }

      // 2. Ambient `declare` declarations (type-only; no runtime object literals).
      if (tok.kind === 'ident' && tok.text === 'declare' && isStatementBoundary(tokens, i)) {
        i = findStatementEnd(tokens, matchIndex, source, i + 1, end);
        continue;
      }

      // 3. `interface Name [<...>] [extends ...] { ... }` (type-only).
      if (
        tok.kind === 'ident' &&
        tok.text === 'interface' &&
        isStatementBoundary(tokens, i) &&
        tokens[i + 1]?.kind === 'ident'
      ) {
        let cur = i + 2;
        while (cur < end && tokens[cur]!.text !== '{' && tokens[cur]!.text !== ';') cur++;
        if (cur < end && tokens[cur]!.text === '{') {
          const close = matchIndex[cur]!;
          i = close > cur ? close + 1 : cur + 1;
          continue;
        }
        i = cur + 1;
        continue;
      }

      // 4. `type Name [<...>] = <Type>` (type-only).
      if (
        tok.kind === 'ident' &&
        tok.text === 'type' &&
        isStatementBoundary(tokens, i) &&
        tokens[i + 1]?.kind === 'ident'
      ) {
        let cur = i + 2;
        if (cur < end && tokens[cur]!.text === '<') {
          cur = skipBalancedAngles(tokens, cur, end);
        }
        if (cur < end && tokens[cur]!.text === '=') {
          const afterType = skipTypeExpr(tokens, matchIndex, source, cur + 1, end, new Set([';']));
          i = afterType < end && tokens[afterType]!.text === ';' ? afterType + 1 : afterType;
          continue;
        }
      }

      // 5. `enum Name { ... }` (and `const enum Name { ... }`).
      if (
        tok.kind === 'ident' &&
        tok.text === 'enum' &&
        tokens[i + 1]?.kind === 'ident' &&
        tokens[i + 2]?.text === '{'
      ) {
        const close = matchIndex[i + 2]!;
        i = close > i + 2 ? close + 1 : i + 3;
        continue;
      }

      // 6. `const` / `let` / `var` variable declarations.
      if (
        tok.kind === 'ident' &&
        (tok.text === 'const' || tok.text === 'let' || tok.text === 'var') &&
        (i === start ||
          (tokens[i - 1]!.text !== 'as' && tokens[i - 1]!.text !== '.' &&
            tokens[i - 1]!.text !== '<')) &&
        tokens[i + 1]?.text !== ':'
      ) {
        if (
          tok.text === 'const' && tokens[i + 1]?.kind === 'ident' && tokens[i + 1]!.text === 'enum'
        ) {
          i++;
          continue;
        }
        const declKind = tok.text as 'const' | 'let' | 'var';
        let cur = i + 1;
        while (cur < end) {
          const target = tokens[cur];
          if (!target) break;
          if (target.kind === 'ident') {
            const varName = target.text;
            cur++;
            if (cur < end && tokens[cur]!.text === '!') cur++;
            if (cur < end && tokens[cur]!.text === ':') {
              cur = skipTypeExpr(
                tokens,
                matchIndex,
                source,
                cur + 1,
                end,
                new Set(['=', ',', ';']),
              );
            }
            if (cur < end && tokens[cur]!.text === '=') {
              const initStart = cur + 1;
              const initEnd = findInitializerEnd(tokens, matchIndex, source, initStart, end);
              if (declKind === 'const') {
                ensureBoundDynamic(varName);
                const exact = evalStaticStringExpr(
                  tokens,
                  matchIndex,
                  source,
                  initStart,
                  initEnd,
                  resolveConst,
                  fromInterpolation,
                );
                const candidates = evalStaticStringCandidates(
                  tokens,
                  matchIndex,
                  source,
                  initStart,
                  initEnd,
                  resolveConst,
                  resolveCandidates,
                  fromInterpolation,
                );
                mergeDeclaredBinding(
                  varName,
                  exact?.value,
                  candidates.map((c) => c.value),
                  true,
                );
              } else if (declKind === 'var') {
                ensureBoundDynamic(varName, currentFunctionScope());
                const candidates = evalStaticStringCandidates(
                  tokens,
                  matchIndex,
                  source,
                  initStart,
                  initEnd,
                  resolveConst,
                  resolveCandidates,
                  fromInterpolation,
                );
                mergeAssignedCandidates(varName, candidates.map((c) => c.value));
              } else {
                ensureBoundDynamic(varName);
                const candidates = evalStaticStringCandidates(
                  tokens,
                  matchIndex,
                  source,
                  initStart,
                  initEnd,
                  resolveConst,
                  resolveCandidates,
                  fromInterpolation,
                );
                mergeAssignedCandidates(
                  varName,
                  candidates.map((c) => c.value),
                  scopes.length - 1,
                );
              }
              walkRange(initStart, initEnd);
              cur = initEnd;
            } else if (declKind === 'var') {
              ensureBoundDynamic(varName, currentFunctionScope());
            } else {
              ensureBoundDynamic(varName);
            }
          } else if (target.kind === 'punct' && (target.text === '{' || target.text === '[')) {
            const close = matchIndex[cur]!;
            if (close > cur && close < end) {
              bindPatternAndWalkDefaults(cur, close + 1, declKind);
              cur = close + 1;
              if (cur < end && tokens[cur]!.text === ':') {
                cur = skipTypeExpr(
                  tokens,
                  matchIndex,
                  source,
                  cur + 1,
                  end,
                  new Set(['=', ',', ';']),
                );
              }
              if (cur < end && tokens[cur]!.text === '=') {
                const initStart = cur + 1;
                const initEnd = findInitializerEnd(tokens, matchIndex, source, initStart, end);
                walkRange(initStart, initEnd);
                cur = initEnd;
              }
            } else {
              break;
            }
          } else {
            break;
          }
          if (cur < end && tokens[cur]!.text === ',') {
            cur++;
            continue;
          }
          break;
        }
        i = cur < end && tokens[cur]!.text === ';' ? cur + 1 : cur;
        continue;
      }

      // 6b. Reassignment `ident = <expr>`, `ident ??= <expr>`, or `ident ||= <expr>` to a bound local
      // (never treat class field declarations `version = '0.0.10'` as outer local variable writes).
      if (
        !inClassBody &&
        tok.kind === 'ident' &&
        (i === start || tokens[i - 1]!.text !== '.') &&
        i + 1 < end &&
        tokens[i + 1]!.kind === 'punct' &&
        (tokens[i + 1]!.text === '=' || tokens[i + 1]!.text === '??=' ||
          tokens[i + 1]!.text === '||=') &&
        !tokens[i + 2]?.isJsxExprOpen
      ) {
        const rhsStart = i + 2;
        const rhsEnd = findInitializerEnd(tokens, matchIndex, source, rhsStart, end);
        const candidates = evalStaticStringCandidates(
          tokens,
          matchIndex,
          source,
          rhsStart,
          rhsEnd,
          resolveConst,
          resolveCandidates,
          fromInterpolation,
        );
        mergeAssignedCandidates(tok.text, candidates.map((c) => c.value));
        walkRange(rhsStart, rhsEnd);
        i = rhsEnd;
        continue;
      }

      // 7. `function [*] [name] [<...>] (params) [: ReturnType] { body }`.
      if (
        tok.kind === 'ident' && tok.text === 'function' &&
        (i === start || tokens[i - 1]!.text !== '.')
      ) {
        let cur = i + 1;
        if (tokens[cur]?.text === '*') cur++;
        if (tokens[cur]?.kind === 'ident') cur++;
        if (tokens[cur]?.text === '<') cur = skipBalancedAngles(tokens, cur, end, matchIndex);
        if (cur < end && tokens[cur]!.text === '(') {
          const closeParen = matchIndex[cur]!;
          if (closeParen > cur && closeParen < end) {
            let bodyStart = closeParen + 1;
            if (bodyStart < end && tokens[bodyStart]!.text === ':') {
              bodyStart = skipReturnTypeBeforeBody(
                tokens,
                matchIndex,
                source,
                bodyStart + 1,
                end,
              );
            }
            if (bodyStart < end && tokens[bodyStart]!.text === '{') {
              const bodyClose = matchIndex[bodyStart]!;
              if (bodyClose > bodyStart && bodyClose < end) {
                pushScope('function');
                bindFunctionParams(cur, closeParen);
                precollectScopeBindings(bodyStart + 1, bodyClose);
                walkRange(bodyStart + 1, bodyClose);
                popScope();
                i = bodyClose + 1;
                continue;
              }
            }
            i = bodyStart < end && tokens[bodyStart]!.text === ';' ? bodyStart + 1 : bodyStart;
            continue;
          }
        }
      }

      // 8. `catch (err [: Type]) { body }`.
      if (
        tok.kind === 'ident' && tok.text === 'catch' && (i === start || tokens[i - 1]!.text !== '.')
      ) {
        let cur = i + 1;
        let openParen = -1;
        let closeParen = -1;
        if (cur < end && tokens[cur]!.text === '(') {
          openParen = cur;
          closeParen = matchIndex[cur]!;
          if (closeParen > cur && closeParen < end) cur = closeParen + 1;
        }
        if (cur < end && tokens[cur]!.text === '{') {
          const bodyClose = matchIndex[cur]!;
          if (bodyClose > cur && bodyClose < end) {
            pushScope('block');
            if (openParen >= 0 && closeParen > openParen) {
              bindFunctionParams(openParen, closeParen);
            }
            precollectScopeBindings(cur + 1, bodyClose);
            walkRange(cur + 1, bodyClose);
            popScope();
            i = bodyClose + 1;
            continue;
          }
        }
      }

      // 9. `for (...) { body }` (keeps loop-variable declarations scoped to the loop).
      if (
        tok.kind === 'ident' && tok.text === 'for' && (i === start || tokens[i - 1]!.text !== '.')
      ) {
        let cur = i + 1;
        if (tokens[cur]?.kind === 'ident' && tokens[cur]!.text === 'await') cur++;
        if (cur < end && tokens[cur]!.text === '(') {
          const closeParen = matchIndex[cur]!;
          if (closeParen > cur && closeParen < end) {
            const afterParen = closeParen + 1;
            if (afterParen < end && tokens[afterParen]!.text === '{') {
              const bodyClose = matchIndex[afterParen]!;
              if (bodyClose > afterParen && bodyClose < end) {
                pushScope('block');
                precollectScopeBindings(cur + 1, closeParen);
                walkRange(cur + 1, closeParen);
                pushScope('block');
                precollectScopeBindings(afterParen + 1, bodyClose);
                walkRange(afterParen + 1, bodyClose);
                popScope();
                popScope();
                i = bodyClose + 1;
                continue;
              }
            }
            const stmtEnd = findStatementEnd(tokens, matchIndex, source, afterParen, end);
            pushScope('block');
            precollectScopeBindings(cur + 1, closeParen);
            walkRange(cur + 1, closeParen);
            walkRange(afterParen, stmtEnd);
            popScope();
            i = stmtEnd;
            continue;
          }
        }
      }

      // 10. Parenthesized arrow function `(params) [: ReturnType] => ...`.
      if (tok.kind === 'punct' && tok.text === '(') {
        const arrowIdx = findArrowAfterParen(tokens, matchIndex, source, i, end);
        if (arrowIdx >= 0) {
          const closeParen = matchIndex[i]!;
          pushScope('function');
          bindFunctionParams(i, closeParen);
          const bodyStart = arrowIdx + 1;
          if (bodyStart < end && tokens[bodyStart]!.text === '{') {
            const bodyClose = matchIndex[bodyStart]!;
            if (bodyClose > bodyStart && bodyClose < end) {
              precollectScopeBindings(bodyStart + 1, bodyClose);
              walkRange(bodyStart + 1, bodyClose);
              popScope();
              i = bodyClose + 1;
              continue;
            }
          }
          const exprEnd = findInitializerEnd(tokens, matchIndex, source, bodyStart, end);
          walkRange(bodyStart, exprEnd);
          popScope();
          i = exprEnd;
          continue;
        }
      }

      // 11. Single-parameter arrow function `ident => ...`.
      if (tok.kind === 'ident' && i + 1 < end && tokens[i + 1]!.text === '=>') {
        pushScope('function');
        bindDynamic(tok.text);
        const bodyStart = i + 2;
        if (bodyStart < end && tokens[bodyStart]!.text === '{') {
          const bodyClose = matchIndex[bodyStart]!;
          if (bodyClose > bodyStart && bodyClose < end) {
            precollectScopeBindings(bodyStart + 1, bodyClose);
            walkRange(bodyStart + 1, bodyClose);
            popScope();
            i = bodyClose + 1;
            continue;
          }
        }
        const exprEnd = findInitializerEnd(tokens, matchIndex, source, bodyStart, end);
        walkRange(bodyStart, exprEnd);
        popScope();
        i = exprEnd;
        continue;
      }

      // 11b. `class [Name] [<...>] [extends ...] [implements ...] { body }`.
      if (
        tok.kind === 'ident' && tok.text === 'class' && (i === start || tokens[i - 1]!.text !== '.')
      ) {
        let cur = i + 1;
        while (cur < end && tokens[cur]!.text !== '{' && tokens[cur]!.text !== ';') {
          if (tokens[cur]!.text === '<') {
            cur = skipBalancedAngles(tokens, cur, end, matchIndex);
            continue;
          }
          cur++;
        }
        if (cur < end && tokens[cur]!.text === '{') {
          const bodyClose = matchIndex[cur]!;
          if (bodyClose > cur && bodyClose < end) {
            pushScope('block');
            walkRange(cur + 1, bodyClose, true);
            popScope();
            i = bodyClose + 1;
            continue;
          }
        }
      }

      // 12. Class method `(name | 'name' | [expr]) [<...>] (params) [: ReturnType] { body }`.
      if (
        inClassBody &&
        ((tok.kind === 'ident' &&
          !CONTROL_HEADER_KEYWORDS.has(tok.text) &&
          tok.text !== 'class') ||
          tok.kind === 'string' ||
          (tok.kind === 'punct' && tok.text === '[')) &&
        (i === start || tokens[i - 1]!.text !== '.')
      ) {
        let computedKeyEnd = -1;
        let afterName = i + 1;
        if (tok.kind === 'punct' && tok.text === '[') {
          const closeBracket = matchIndex[i]!;
          if (closeBracket > i && closeBracket < end) {
            computedKeyEnd = closeBracket;
            afterName = closeBracket + 1;
          } else {
            afterName = -1;
          }
        }
        if (afterName > 0 && afterName < end && tokens[afterName]!.text === '<') {
          const afterAngles = skipBalancedAngles(tokens, afterName, end, matchIndex);
          if (tokens[afterAngles]?.text === '(') afterName = afterAngles;
        }
        if (afterName > 0 && afterName < end && tokens[afterName]!.text === '(') {
          const closeParen = matchIndex[afterName]!;
          if (closeParen > afterName && closeParen < end) {
            let bodyStart = closeParen + 1;
            if (bodyStart < end && tokens[bodyStart]!.text === ':') {
              bodyStart = skipReturnTypeBeforeBody(
                tokens,
                matchIndex,
                source,
                bodyStart + 1,
                end,
                new Set([';', '=>']),
              );
            }
            if (
              bodyStart < end &&
              tokens[bodyStart]!.text === '{' &&
              (tokens[closeParen + 1]!.text !== ':' || bodyStart > closeParen + 2)
            ) {
              const bodyClose = matchIndex[bodyStart]!;
              if (bodyClose > bodyStart && bodyClose < end) {
                if (computedKeyEnd > i) walkRange(i + 1, computedKeyEnd);
                pushScope('function');
                bindFunctionParams(afterName, closeParen);
                precollectScopeBindings(bodyStart + 1, bodyClose);
                walkRange(bodyStart + 1, bodyClose);
                popScope();
                i = bodyClose + 1;
                continue;
              }
            }
          }
        }
      }

      // 13. Postfix `as <Type>` and `satisfies <Type>` in expressions (skip object type literals).
      if (
        tok.kind === 'ident' &&
        (tok.text === 'as' || tok.text === 'satisfies') &&
        i > start &&
        tokens[i - 1]!.text !== '.' &&
        tokens[i + 1]?.text !== ':'
      ) {
        if (tokens[i + 1]?.kind === 'ident' && tokens[i + 1]!.text === 'const') {
          i += 2;
          continue;
        }
        i = skipTypeExpr(
          tokens,
          matchIndex,
          source,
          i + 1,
          end,
          new Set([',', ';', ')', ']', '}', '=', '??', '||', '&&', '?', ':']),
        );
        continue;
      }

      // 13b. Generic arrow `<T>(...) =>` (in TS and TSX) and prefix angle-bracket type assertion
      // `<Type>expr` (non-TSX only).
      if (
        tok.kind === 'punct' &&
        tok.text === '<' &&
        (i === start || isObjectLiteralOpen(tokens, i, prefixCastStartByTarget, matchIndex))
      ) {
        const gt = findAngleClose(tokens, i, end, matchIndex);
        const afterGt = gt + 1;
        if (gt > i && afterGt < end) {
          const target = tokens[afterGt]!;
          if (
            target.text === '(' &&
            findArrowAfterParen(tokens, matchIndex, source, afterGt, end) >= 0
          ) {
            i = afterGt;
            continue;
          }
          if (
            !isTsx &&
            (target.text === '{' ||
              target.text === '(' ||
              target.text === '[' ||
              target.text === '<' ||
              target.kind === 'string' ||
              target.kind === 'template' ||
              target.kind === 'tplHead' ||
              target.kind === 'ident')
          ) {
            prefixCastStartByTarget.set(
              afterGt,
              prefixCastStartByTarget.get(i) ?? i,
            );
            i = afterGt;
            continue;
          }
        }
      }

      // 14. Template literals (plain or interpolated).
      if (tok.kind === 'template' || tok.kind === 'tplHead') {
        i = inspectTemplateLiteral(i) + 1;
        continue;
      }

      // 15. Braces `{ ... }`: JSX expression wrapper, runtime object literal, destructuring
      // assignment target `({ ... } = expr)`, or statement block.
      if (tok.kind === 'punct' && tok.text === '{') {
        const close = matchIndex[i]!;
        if (close > i && close < end) {
          if (tok.isJsxExprOpen) {
            walkRange(i + 1, close);
          } else if (isObjectLiteralOpen(tokens, i, prefixCastStartByTarget, matchIndex)) {
            if (
              close + 1 < end &&
              tokens[close + 1]!.kind === 'punct' &&
              tokens[close + 1]!.text === '='
            ) {
              walkRange(i + 1, close);
            } else {
              inspectObjectLiteral(i, close);
            }
          } else {
            pushScope('block');
            precollectScopeBindings(i + 1, close);
            walkRange(i + 1, close);
            popScope();
          }
          i = close + 1;
          continue;
        }
      }

      i++;
    }
  };

  walkRange(0, tokens.length);
}

function lineNumberAt(source: string, offset: number): number {
  let line = 1;
  for (let index = 0; index < offset && index < source.length; index++) {
    if (source.charCodeAt(index) === 10) line++;
  }
  return line;
}

function sourceLine(lines: readonly string[], line: number): string {
  return lines[line - 1] ?? '';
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
  const policies = await collectPackagePublishPolicies(roots, cwd);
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
      if (!isPublishedSourceFile(path, policies)) {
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

      const candidates: CandidateViolation[] = [];
      analyzeSourceSegment(source, isTsxPath(path), (offset) => offset, candidates);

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

if (import.meta.main) {
  const pretty = Deno.args.includes('--pretty');
  const roots: string[] = [];
  for (let index = 0; index < Deno.args.length; index++) {
    const arg = Deno.args[index]!;
    if (arg === '--root' && Deno.args[index + 1]) {
      roots.push(Deno.args[++index]!);
    }
  }

  const result = await scanHardcodedPackageVersions(roots.length > 0 ? roots : DEFAULT_ROOTS);
  const ok = result.findings.length === 0;
  if (pretty) {
    if (ok) {
      console.log(
        `OK: ${result.scannedFiles} published source files scanned, no hardcoded NetScript package versions (${result.allowances.length} documented allowances).`,
      );
    } else {
      console.error(
        `FAIL: ${result.findings.length} hardcoded package version finding(s) across ${result.scannedFiles} published source files:`,
      );
      for (const finding of result.findings) {
        console.error(`  - ${finding.path}:${finding.line} [${finding.rule}] ${finding.message}`);
      }
    }
  } else {
    console.log(JSON.stringify({ ok, ...result }, null, 2));
  }
  if (!ok) Deno.exit(1);
}
