/**
 * `formatString` `${...}` interpolation scanner and local-function catalog index for A2UI macro
 * outbound data-isolation checks.
 *
 * Mirrors `evalFormatString` (`../../domain/formatters.ts`) escape/nesting grammar so nested
 * interpolations, quoted literals, `openUrl`, and undeclared or foreign-catalog function calls
 * are inspected fail-closed.
 *
 * @module
 */

import { BASIC_CATALOG_FUNCTIONS } from '../../domain/basic-catalog.ts';
import { A2UI_BASIC_CATALOG_ID, type A2uiCatalogDefinition } from '../../domain/types.ts';

const MAX_INTERPOLATION_DEPTH = 8;
const FN_CALL_RE = /^(@?[\p{XID_Start}_][\p{XID_Continue}]*)\s*\(([\s\S]*)\)$/u;
const FINITE_NUMBER_RE = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;

/** Catalog-aware index of local safe renderer functions (excluding `openUrl`). */
export interface LocalFunctionCatalogIndex {
  /** Unqualified local function names allowed when `@call` omits `catalogId`. */
  readonly bareNames: ReadonlySet<string>;
  /** Qualified `${catalogId}#${name}` keys allowed when `@call` specifies `catalogId`. */
  readonly qualifiedNames: ReadonlySet<string>;
}

const DEFAULT_BARE_LOCAL_FUNCTIONS: ReadonlySet<string> = new Set([
  '@index',
  ...Object.keys(BASIC_CATALOG_FUNCTIONS).filter((name) => name !== 'openUrl'),
]);

const DEFAULT_QUALIFIED_LOCAL_FUNCTIONS: ReadonlySet<string> = new Set(
  Object.keys(BASIC_CATALOG_FUNCTIONS)
    .filter((name) => name !== 'openUrl')
    .map((name) => `${A2UI_BASIC_CATALOG_ID}#${name}`),
);

/** Default safe local renderer functions (Basic Catalog except `openUrl`, plus `@index`). */
export const DEFAULT_LOCAL_SAFE_FUNCTIONS: LocalFunctionCatalogIndex = {
  bareNames: DEFAULT_BARE_LOCAL_FUNCTIONS,
  qualifiedNames: DEFAULT_QUALIFIED_LOCAL_FUNCTIONS,
};

/** Collect all safe local renderer function names & qualified catalog pairs across base catalogs. */
export function collectDeclaredLocalFunctions(
  baseCatalogs: readonly A2uiCatalogDefinition[],
): LocalFunctionCatalogIndex {
  const bareNames = new Set<string>(['@index']);
  const qualifiedNames = new Set<string>();
  for (const cat of baseCatalogs) {
    if (!cat.functions) continue;
    for (const key of Object.keys(cat.functions)) {
      if (Object.hasOwn(cat.functions, key) && key !== 'openUrl') {
        bareNames.add(key);
        qualifiedNames.add(`${cat.catalogId}#${key}`);
      }
    }
  }
  return { bareNames, qualifiedNames };
}

/** Outbound path references and opaque-template violations found in a component or call payload. */
export interface ComponentOutboundInspection {
  /** Raw `@path` / `${...}` pointer references reachable from outbound payloads. */
  readonly rawRefs: readonly string[];
  /** Non-empty when an outbound payload uses an unanalyzable dynamic `formatString` template. */
  readonly opaqueLeakReasons: readonly string[];
}

/** Mutable accumulator passed through outbound value and interpolation scanners. */
export interface OutboundScanContext {
  readonly rawRefs: string[];
  readonly opaqueReasons: string[];
  readonly localFns: LocalFunctionCatalogIndex;
}

/** Normalize either a {@link LocalFunctionCatalogIndex} or legacy bare name set. */
export function normalizeLocalFnIndex(
  input: LocalFunctionCatalogIndex | ReadonlySet<string>,
): LocalFunctionCatalogIndex {
  if (input instanceof Set) {
    const qualified = new Set<string>();
    for (const name of input) {
      if (name !== '@index' && name !== 'openUrl') {
        qualified.add(`${A2UI_BASIC_CATALOG_ID}#${name}`);
      }
    }
    return { bareNames: input, qualifiedNames: qualified };
  }
  return input as LocalFunctionCatalogIndex;
}

/** Check whether a `@call` targets a declared local safe renderer function (never `openUrl`). */
export function isLocalFunctionCall(
  localFns: LocalFunctionCatalogIndex,
  fnName: string,
  explicitCatalogId: string | undefined,
): boolean {
  if (fnName === 'openUrl') return false;
  if (fnName === '@index') return explicitCatalogId === undefined;
  if (explicitCatalogId !== undefined) {
    return localFns.qualifiedNames.has(`${explicitCatalogId}#${fnName}`);
  }
  return localFns.bareNames.has(fnName);
}

function unquoteLiteral(raw: string): string {
  return raw.slice(1, -1).replace(
    /\\(['"\\nrt])/g,
    (_m, ch: string) => ch === 'n' ? '\n' : ch === 'r' ? '\r' : ch === 't' ? '\t' : ch,
  );
}

function isQuotedLiteral(s: string): boolean {
  return s.length >= 2 &&
    ((s.startsWith("'") && s.endsWith("'")) || (s.startsWith('"') && s.endsWith('"')));
}

function walkTopLevel(input: string, stopAt: ',' | ':'): number[] {
  const indices: number[] = [];
  let paren = 0;
  let brace = 0;
  let quote: string | undefined;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === "'" || ch === '"') quote = ch;
    else if (ch === '(') paren++;
    else if (ch === ')' && paren > 0) paren--;
    else if (ch === '{') brace++;
    else if (ch === '}' && brace > 0) brace--;
    else if (ch === stopAt && paren === 0 && brace === 0) {
      indices.push(i);
      if (stopAt === ':') return indices;
    }
  }
  return indices;
}

function splitTopLevelArgs(input: string): string[] {
  const parts: string[] = [];
  let start = 0;
  for (const idx of walkTopLevel(input, ',')) {
    parts.push(input.slice(start, idx));
    start = idx + 1;
  }
  const tail = input.slice(start).trim();
  if (tail.length > 0) parts.push(tail);
  return parts;
}

function scanArgExpr(
  raw: string,
  ctx: OutboundScanContext,
  inOutbound: boolean,
  depth: number,
): void {
  const trimmed = raw.trim();
  if (
    trimmed.length === 0 || isQuotedLiteral(trimmed) || trimmed === 'true' ||
    trimmed === 'false' || trimmed === 'null' || FINITE_NUMBER_RE.test(trimmed)
  ) {
    return;
  }
  if (trimmed.startsWith('${') && trimmed.endsWith('}')) {
    scanInterpolationExpr(trimmed.slice(2, -1), ctx, inOutbound, depth + 1);
    return;
  }
  if (FN_CALL_RE.test(trimmed)) {
    scanInterpolationExpr(trimmed, ctx, inOutbound, depth + 1);
    return;
  }
  if (inOutbound) ctx.rawRefs.push(trimmed);
}

function scanInterpolationExpr(
  expr: string,
  ctx: OutboundScanContext,
  inOutbound: boolean,
  depth: number,
): void {
  if (depth > MAX_INTERPOLATION_DEPTH) {
    if (inOutbound) {
      ctx.opaqueReasons.push(
        `formatString interpolation exceeds max depth (${MAX_INTERPOLATION_DEPTH})`,
      );
    }
    return;
  }
  const trimmed = expr.trim();
  const fnMatch = FN_CALL_RE.exec(trimmed);
  if (!fnMatch) {
    if (inOutbound) ctx.rawRefs.push(trimmed);
    return;
  }
  const fnName = fnMatch[1]!;
  const argsBody = fnMatch[2]!.trim();
  const callOutbound = inOutbound || !isLocalFunctionCall(ctx.localFns, fnName, undefined);
  if (argsBody.length === 0) return;

  for (const part of splitTopLevelArgs(argsBody)) {
    const colonIdx = walkTopLevel(part, ':')[0] ?? -1;
    if (colonIdx === -1) continue;
    const key = part.slice(0, colonIdx).trim();
    const rawVal = part.slice(colonIdx + 1).trim();
    if (fnName === 'formatString' && key === 'value') {
      if (isQuotedLiteral(rawVal)) {
        scanFormatStringTemplate(unquoteLiteral(rawVal), ctx, callOutbound, depth + 1);
      } else {
        if (callOutbound) {
          ctx.opaqueReasons.push('dynamic formatString template in outbound payload');
        }
        scanArgExpr(rawVal, ctx, callOutbound, depth + 1);
      }
      continue;
    }
    scanArgExpr(rawVal, ctx, callOutbound, depth + 1);
  }
}

/** Scan a `formatString` template string for `${...}` path and function call references. */
export function scanFormatStringTemplate(
  template: string,
  ctx: OutboundScanContext,
  inOutbound: boolean,
  depth: number,
): void {
  for (let i = 0; i < template.length; i++) {
    if (template[i] === '\\' && template[i + 1] === '$' && template[i + 2] === '{') {
      i += 2;
      continue;
    }
    if (template[i] === '$' && template[i + 1] === '{') {
      let braceDepth = 1;
      let quote: string | undefined;
      let j = i + 2;
      for (; j < template.length && braceDepth > 0; j++) {
        const ch = template[j]!;
        if (quote) {
          if (ch === '\\') j++;
          else if (ch === quote) quote = undefined;
          continue;
        }
        if (ch === "'" || ch === '"') quote = ch;
        else if (ch === '{') braceDepth++;
        else if (ch === '}') braceDepth--;
      }
      if (braceDepth === 0) {
        scanInterpolationExpr(template.slice(i + 2, j - 1), ctx, inOutbound, depth);
        i = j - 1;
      }
    }
  }
}
