/**
 * Outbound payload & `formatString` `${...}` interpolation scanner for A2UI macro data isolation.
 *
 * Mirrors `evalFormatString` (`../../domain/formatters.ts`) escape/nesting grammar so every
 * `@path`, interpolated pointer, nested function call, `event.context`, `event.userMessage`,
 * `functionCall.args`, `openUrl`, and undeclared remote `@call` is inspected fail-closed.
 *
 * @module
 */

import { BASIC_CATALOG_FUNCTIONS } from '../../domain/basic-catalog.ts';
import type { A2uiCatalogDefinition, A2uiComponentNode } from '../../domain/types.ts';

const MAX_INTERPOLATION_DEPTH = 8;
const FN_CALL_RE = /^(@?[\p{XID_Start}_][\p{XID_Continue}]*)\s*\(([\s\S]*)\)$/u;
const FINITE_NUMBER_RE = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;

/** Default safe local renderer functions (all Basic Catalog functions except `openUrl`, plus `@index`). */
export const DEFAULT_LOCAL_SAFE_FUNCTIONS: ReadonlySet<string> = new Set([
  '@index',
  ...Object.keys(BASIC_CATALOG_FUNCTIONS).filter((name) => name !== 'openUrl'),
]);

/** Collect all safe local renderer function names declared across active base catalogs. */
export function collectDeclaredLocalFunctions(
  baseCatalogs: readonly A2uiCatalogDefinition[],
): ReadonlySet<string> {
  const local = new Set<string>(['@index']);
  for (const cat of baseCatalogs) {
    if (!cat.functions) continue;
    for (const key of Object.keys(cat.functions)) {
      if (Object.hasOwn(cat.functions, key) && key !== 'openUrl') local.add(key);
    }
  }
  return local;
}

/** Outbound path references and opaque-template violations found on a component node. */
export interface ComponentOutboundInspection {
  /** Raw `@path` / `${...}` pointer references reachable from outbound payloads. */
  readonly rawRefs: readonly string[];
  /** Non-empty when an outbound payload uses an unanalyzable dynamic `formatString` template. */
  readonly opaqueLeakReasons: readonly string[];
}

interface ScanCtx {
  readonly rawRefs: string[];
  readonly opaqueReasons: string[];
  readonly localFns: ReadonlySet<string>;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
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

function scanArgExpr(raw: string, ctx: ScanCtx, inOutbound: boolean, depth: number): void {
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
  ctx: ScanCtx,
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
  const callOutbound = inOutbound || fnName === 'openUrl' || !ctx.localFns.has(fnName);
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

function scanFormatStringTemplate(
  template: string,
  ctx: ScanCtx,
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

/**
 * Inspect an A2UI component node for all pointer references reachable from outbound surfaces:
 * `event.context`, `event.userMessage`, `functionCall.args`, `openUrl`, `formatString` `${...}`
 * interpolations, and undeclared remote `@call` invocations (`callAgentFunction`).
 */
export function inspectComponentOutboundBindings(
  comp: A2uiComponentNode,
  localFns: ReadonlySet<string> = DEFAULT_LOCAL_SAFE_FUNCTIONS,
): ComponentOutboundInspection {
  const ctx: ScanCtx = { rawRefs: [], opaqueReasons: [], localFns };

  const visit = (value: unknown, inOutbound: boolean): void => {
    if (typeof value !== 'object' || value === null) return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item, inOutbound);
      return;
    }
    const rec = value as Record<string, unknown>;

    if (Object.hasOwn(rec, '@path') && typeof rec['@path'] === 'string' && inOutbound) {
      ctx.rawRefs.push(rec['@path']);
    }

    if (Object.hasOwn(rec, '@call') && typeof rec['@call'] === 'string') {
      const fnName = rec['@call'];
      const callOutbound = inOutbound || fnName === 'openUrl' || !localFns.has(fnName);
      if (fnName === 'formatString' && isPlainRecord(rec.args)) {
        for (const [k, v] of Object.entries(rec.args)) {
          if (k === 'value') {
            if (typeof v === 'string') scanFormatStringTemplate(v, ctx, callOutbound, 0);
            else if (v !== undefined) {
              if (callOutbound) {
                ctx.opaqueReasons.push('dynamic formatString template in outbound payload');
              }
              visit(v, callOutbound);
            }
          } else {
            visit(v, callOutbound);
          }
        }
      } else if (rec.args !== undefined) {
        visit(rec.args, callOutbound);
      }
      for (const [k, v] of Object.entries(rec)) {
        if (k !== '@call' && k !== 'args' && k !== 'catalogId' && k !== '@catalogId') {
          visit(v, callOutbound);
        }
      }
      return;
    }

    const handledEvent = Object.hasOwn(rec, 'event') && isPlainRecord(rec.event);
    if (handledEvent) {
      const ev = rec.event as Record<string, unknown>;
      if (ev.context !== undefined) visit(ev.context, true);
      if (ev.userMessage !== undefined) visit(ev.userMessage, true);
      if (ev.name !== undefined) visit(ev.name, true);
    }

    const handledFnCall = Object.hasOwn(rec, 'functionCall') && isPlainRecord(rec.functionCall);
    if (handledFnCall) visit(rec.functionCall, true);

    for (const [k, v] of Object.entries(rec)) {
      if (k === 'id' || k === 'component' || k === '@catalogId') continue;
      if ((handledEvent && k === 'event') || (handledFnCall && k === 'functionCall')) continue;
      visit(v, inOutbound);
    }
  };

  visit(comp, false);
  return { rawRefs: ctx.rawRefs, opaqueLeakReasons: ctx.opaqueReasons };
}
