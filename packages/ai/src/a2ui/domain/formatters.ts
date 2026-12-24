/**
 * Normative A2UI Basic Catalog v1.0 `formatString` (balanced `${...}` path & function
 * interpolation with `\${` escaping) and TR35 `formatDate` formatters.
 *
 * @module
 */

import { type A2uiDataScope, resolveJsonPointer } from './json-pointer.ts';
import { safeName } from './schema/safe-text.ts';

const MAX_INTERPOLATION_DEPTH = 8;
const FORBIDDEN_ARG_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const FN_CALL_RE = /^(@?[\p{XID_Start}_][\p{XID_Continue}]*)\s*\(([\s\S]*)\)$/u;
const TR35_TOKEN_RE = /'(?:''|[^'])*'|yyyy|yy|MMMM|MMM|MM|M|EEEE|E|dd|d|HH|H|hh|h|mm|ss|a/g;

const FALLBACK_MONTH_SHORT = 'Jan,Feb,Mar,Apr,May,Jun,Jul,Aug,Sep,Oct,Nov,Dec'.split(',');
const FALLBACK_MONTH_LONG =
  'January,February,March,April,May,June,July,August,September,October,November,December'.split(
    ',',
  );
const FALLBACK_WEEKDAY_SHORT = 'Sun,Mon,Tue,Wed,Thu,Fri,Sat'.split(',');
const FALLBACK_WEEKDAY_LONG = 'Sunday,Monday,Tuesday,Wednesday,Thursday,Friday,Saturday'.split(',');

/** Minimal data scope view needed by `formatString` interpolation. */
export interface FormatStringEvalContext {
  /** Root surface data model. */
  readonly dataModel: Readonly<Record<string, unknown>>;
  /** Active template scope chain. */
  readonly scopes?: readonly A2uiDataScope[];
}

function unquoteLiteral(raw: string): string {
  const inner = raw.slice(1, -1);
  return inner.replace(/\\(['"\\nrt])/g, (_m, ch: string) => {
    if (ch === 'n') return '\n';
    if (ch === 'r') return '\r';
    if (ch === 't') return '\t';
    return ch;
  });
}

function splitTopLevelArgs(input: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let parenDepth = 0;
  let braceDepth = 0;
  let quote: string | undefined;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === "'" || ch === '"') quote = ch;
    else if (ch === '(') parenDepth++;
    else if (ch === ')' && parenDepth > 0) parenDepth--;
    else if (ch === '{') braceDepth++;
    else if (ch === '}' && braceDepth > 0) braceDepth--;
    else if (ch === ',' && parenDepth === 0 && braceDepth === 0) {
      parts.push(input.slice(start, i));
      start = i + 1;
    }
  }
  const tail = input.slice(start).trim();
  if (tail.length > 0) parts.push(tail);
  return parts;
}

function findTopLevelColon(entry: string): number {
  let parenDepth = 0;
  let braceDepth = 0;
  let quote: string | undefined;
  for (let i = 0; i < entry.length; i++) {
    const ch = entry[i]!;
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === "'" || ch === '"') quote = ch;
    else if (ch === '(') parenDepth++;
    else if (ch === ')' && parenDepth > 0) parenDepth--;
    else if (ch === '{') braceDepth++;
    else if (ch === '}' && braceDepth > 0) braceDepth--;
    else if (ch === ':' && parenDepth === 0 && braceDepth === 0) return i;
  }
  return -1;
}

function evalArgExpression(
  raw: string,
  context: FormatStringEvalContext,
  invokeFn: (name: string, args: Readonly<Record<string, unknown>>) => unknown,
  depth: number,
): unknown {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return undefined;
  if (
    (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
  ) {
    return unquoteLiteral(trimmed);
  }
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (trimmed === 'null') return null;
  if (/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(trimmed)) return Number(trimmed);
  if (trimmed.startsWith('${') && trimmed.endsWith('}')) {
    return evalInterpolationExpression(trimmed.slice(2, -1), context, invokeFn, depth + 1);
  }
  if (FN_CALL_RE.test(trimmed)) {
    return evalInterpolationExpression(trimmed, context, invokeFn, depth + 1);
  }
  return resolveJsonPointer(context.dataModel, trimmed, context.scopes);
}

function evalInterpolationExpression(
  expr: string,
  context: FormatStringEvalContext,
  invokeFn: (name: string, args: Readonly<Record<string, unknown>>) => unknown,
  depth: number,
): unknown {
  if (depth > MAX_INTERPOLATION_DEPTH) {
    throw new Error(`formatString interpolation exceeds max depth (${MAX_INTERPOLATION_DEPTH}).`);
  }
  const trimmed = expr.trim();
  const fnMatch = FN_CALL_RE.exec(trimmed);
  if (!fnMatch) {
    return resolveJsonPointer(context.dataModel, trimmed, context.scopes);
  }
  const fnName = fnMatch[1]!;
  const argsBody = fnMatch[2]!.trim();
  const args: Record<string, unknown> = Object.create(null);
  if (argsBody.length > 0) {
    for (const part of splitTopLevelArgs(argsBody)) {
      const colonIdx = findTopLevelColon(part);
      if (colonIdx === -1) continue;
      const key = part.slice(0, colonIdx).trim();
      if (!key || FORBIDDEN_ARG_KEYS.has(key)) {
        throw new Error(`Invalid argument key "${safeName(key)}" in formatString call.`);
      }
      args[key] = evalArgExpression(part.slice(colonIdx + 1), context, invokeFn, depth + 1);
    }
  }
  return invokeFn(fnName, args);
}

/**
 * Evaluate A2UI Basic Catalog v1.0 `formatString` template with escaped `\${`, balanced nested
 * `${...}` blocks, JSON Pointer paths, and named-argument catalog function calls.
 */
export function evalFormatString(
  template: unknown,
  context: FormatStringEvalContext,
  invokeFn: (name: string, args: Readonly<Record<string, unknown>>) => unknown,
): string {
  const raw = typeof template === 'string' ? template : String(template ?? '');
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === '\\' && raw[i + 1] === '$' && raw[i + 2] === '{') {
      out += '${';
      i += 2;
      continue;
    }
    if (raw[i] === '$' && raw[i + 1] === '{') {
      let depth = 1;
      let quote: string | undefined;
      let j = i + 2;
      for (; j < raw.length && depth > 0; j++) {
        const ch = raw[j]!;
        if (quote) {
          if (ch === '\\') j++;
          else if (ch === quote) quote = undefined;
          continue;
        }
        if (ch === "'" || ch === '"') quote = ch;
        else if (ch === '{') depth++;
        else if (ch === '}') depth--;
      }
      if (depth === 0) {
        const inner = raw.slice(i + 2, j - 1);
        const resolved = evalInterpolationExpression(inner, context, invokeFn, 0);
        if (resolved !== undefined && resolved !== null) {
          out += typeof resolved === 'object' ? JSON.stringify(resolved) : String(resolved);
        }
        i = j - 1;
        continue;
      }
    }
    out += raw[i]!;
  }
  return out;
}

function formatLocalePart(
  date: Date,
  locale: string,
  options: Intl.DateTimeFormatOptions,
  fallback: string,
): string {
  try {
    return new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' }).format(date);
  } catch {
    return fallback;
  }
}

/**
 * Evaluate A2UI Basic Catalog v1.0 `formatDate` supporting ISO, Intl presets (`short`, `medium`,
 * `long`, `full`), and single-pass Unicode TR35 tokens (`yy`/`yyyy`, `M`..`MMMM`, `d`/`dd`,
 * `E`/`EEEE`, `H`/`HH`, `h`/`hh`, `mm`, `ss`, `a`, and `'...'` literals).
 */
export function evalFormatDate(value: unknown, format: unknown, locale: string): string {
  const date = value instanceof Date
    ? value
    : typeof value === 'number' || typeof value === 'string'
    ? new Date(value)
    : undefined;
  if (!date || Number.isNaN(date.getTime())) return '';
  const fmt = typeof format === 'string' ? format : 'yyyy-MM-dd';
  if (fmt === 'ISO') return date.toISOString();
  if (fmt === 'short' || fmt === 'medium' || fmt === 'long' || fmt === 'full') {
    return formatLocalePart(date, locale, { dateStyle: fmt }, date.toISOString());
  }
  const year = date.getUTCFullYear();
  const monthIdx = date.getUTCMonth();
  const day = date.getUTCDate();
  const weekdayIdx = date.getUTCDay();
  const hour24 = date.getUTCHours();
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  const pad2 = (n: number): string => String(n).padStart(2, '0');

  return fmt.replace(TR35_TOKEN_RE, (token) => {
    if (token.startsWith("'")) return token.slice(1, -1).replaceAll("''", "'");
    switch (token) {
      case 'yyyy':
        return String(year).padStart(4, '0');
      case 'yy':
        return String(year % 100).padStart(2, '0');
      case 'MMMM':
        return formatLocalePart(date, locale, { month: 'long' }, FALLBACK_MONTH_LONG[monthIdx]!);
      case 'MMM':
        return formatLocalePart(date, locale, { month: 'short' }, FALLBACK_MONTH_SHORT[monthIdx]!);
      case 'MM':
        return pad2(monthIdx + 1);
      case 'M':
        return String(monthIdx + 1);
      case 'EEEE':
        return formatLocalePart(
          date,
          locale,
          { weekday: 'long' },
          FALLBACK_WEEKDAY_LONG[weekdayIdx]!,
        );
      case 'E':
        return formatLocalePart(
          date,
          locale,
          { weekday: 'short' },
          FALLBACK_WEEKDAY_SHORT[weekdayIdx]!,
        );
      case 'dd':
        return pad2(day);
      case 'd':
        return String(day);
      case 'HH':
        return pad2(hour24);
      case 'H':
        return String(hour24);
      case 'hh':
        return pad2(hour12);
      case 'h':
        return String(hour12);
      case 'mm':
        return pad2(date.getUTCMinutes());
      case 'ss':
        return pad2(date.getUTCSeconds());
      case 'a':
        return hour24 < 12 ? 'AM' : 'PM';
      default:
        return token;
    }
  });
}
