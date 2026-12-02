/**
 * Executable runtime for all 14 official A2UI Basic Catalog v1.0 functions plus `@index`.
 *
 * Enforces `allowedCallers`, `requiresUserActivation` (on `openUrl`), linear-time Thompson NFA
 * regex execution + input length caps, safe `Intl` formatting, and {@link OriginCheckedLinkPolicy}.
 *
 * @module
 */

import { BASIC_CATALOG_FUNCTIONS } from './basic-catalog.ts';
import { type A2uiDataScope, resolveJsonPointer } from './json-pointer.ts';
import { compileSafeA2uiRegex } from './safe-regex.ts';
import {
  createOriginCheckedLinkPolicy,
  type LinkProvenanceSource,
  type OriginCheckedLinkPolicy,
} from './security.ts';
import type { A2uiFunctionAllowedCaller, A2uiValidationResult } from './types.ts';

/** Context passed when evaluating a catalog function. */
export interface A2uiFunctionEvalContext {
  /** Root surface data model. */
  readonly dataModel: Readonly<Record<string, unknown>>;
  /** Active template scope chain (outermost first, innermost last). */
  readonly scopes?: readonly A2uiDataScope[];
  /** Initiating party checked against `allowedCallers` (defaults to `'renderer'`). */
  readonly caller?: Exclude<A2uiFunctionAllowedCaller, 'both'>;
  /** Whether a transient user gesture triggered this evaluation. */
  readonly userActivated?: boolean;
  /** Provenance source for URL checks (`'model'` by default; never elevate untrusted URLs). */
  readonly linkSource?: LinkProvenanceSource;
  /** Optional locale override for `Intl` formatters (defaults to `'en-US'`). */
  readonly locale?: string;
}

/** Configuration for {@link createBasicCatalogFunctionRuntime}. */
export interface BasicCatalogFunctionRuntimeOptions {
  /** Link policy enforcing `openUrl` safety (defaults to strict `http(s):` policy). */
  readonly linkPolicy?: OriginCheckedLinkPolicy;
  /** Side-effect handler invoked ONLY after `openUrl` passes user activation and `linkPolicy`. */
  readonly onOpenUrl?: (url: string) => void;
  /** Default BCP 47 locale for `Intl` formatters (`'en-US'`). */
  readonly locale?: string;
}

/** Executable runtime for A2UI Basic Catalog v1.0 functions + `@index` system function. */
export interface BasicCatalogFunctionRuntime {
  /** Invoke a Basic Catalog v1.0 function (or `@index`) with already-resolved arguments. */
  readonly invoke: (
    name: string,
    args: Readonly<Record<string, unknown>>,
    context: A2uiFunctionEvalContext,
  ) => unknown;
}

const MAX_REGEX_INPUT_LENGTH = 512;
const SIMPLE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function asFiniteNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function clampDecimals(raw: unknown): number | undefined {
  const n = asFiniteNumber(raw);
  return n === undefined ? undefined : Math.max(0, Math.min(20, Math.trunc(n)));
}

function fail(code: string, message: string): A2uiValidationResult {
  return { valid: false, code, message, severity: 'error' };
}

function evalRequired(value: unknown): A2uiValidationResult {
  const ok = value !== null && value !== undefined &&
    (typeof value !== 'string' || value.trim().length > 0) &&
    (!Array.isArray(value) || value.length > 0);
  return ok ? { valid: true } : fail('REQUIRED', 'Value is required.');
}

function evalRegex(value: unknown, pattern: unknown): A2uiValidationResult {
  if (typeof pattern !== 'string') return fail('INVALID_PATTERN', 'Pattern must be a string.');
  if (typeof value !== 'string') return fail('REGEX_MISMATCH', 'Value must be a string.');
  if (value.length > MAX_REGEX_INPUT_LENGTH) {
    return fail('INPUT_TOO_LONG', `Input exceeds max regex length (${MAX_REGEX_INPUT_LENGTH}).`);
  }
  return compileSafeA2uiRegex(pattern).test(value)
    ? { valid: true }
    : fail('REGEX_MISMATCH', 'Value does not match required pattern.');
}

function evalLength(value: unknown, min: unknown, max: unknown): A2uiValidationResult {
  const len = typeof value === 'string'
    ? Array.from(value).length
    : Array.isArray(value)
    ? value.length
    : undefined;
  if (len === undefined) return fail('INVALID_TYPE', 'Value must be a string or array.');
  const minN = asFiniteNumber(min);
  const maxN = asFiniteNumber(max);
  if (minN !== undefined && len < minN) return fail('TOO_SHORT', `Length must be >= ${minN}.`);
  if (maxN !== undefined && len > maxN) return fail('TOO_LONG', `Length must be <= ${maxN}.`);
  return { valid: true };
}

function evalNumeric(value: unknown, min: unknown, max: unknown): A2uiValidationResult {
  const n = asFiniteNumber(value);
  if (n === undefined) return fail('NOT_NUMERIC', 'Value must be a finite number.');
  const minN = asFiniteNumber(min);
  const maxN = asFiniteNumber(max);
  if (minN !== undefined && n < minN) return fail('BELOW_MIN', `Value must be >= ${minN}.`);
  if (maxN !== undefined && n > maxN) return fail('ABOVE_MAX', `Value must be <= ${maxN}.`);
  return { valid: true };
}

function evalEmail(value: unknown): A2uiValidationResult {
  return typeof value === 'string' && value.length <= 320 && SIMPLE_EMAIL_RE.test(value)
    ? { valid: true }
    : fail('INVALID_EMAIL', 'Value must be a valid email address.');
}

function evalFormatString(template: unknown, context: A2uiFunctionEvalContext): string {
  const raw = typeof template === 'string' ? template : String(template ?? '');
  return raw.replace(/\$\{([^}]+)\}/g, (_match, expr: string) => {
    const resolved = resolveJsonPointer(context.dataModel, expr.trim(), context.scopes);
    return resolved === undefined || resolved === null ? '' : String(resolved);
  });
}

function evalFormatDate(value: unknown, format: unknown, locale: string): string {
  const date = value instanceof Date
    ? value
    : typeof value === 'number' || typeof value === 'string'
    ? new Date(value)
    : undefined;
  if (!date || Number.isNaN(date.getTime())) return '';
  const fmt = typeof format === 'string' ? format : 'yyyy-MM-dd';
  if (fmt === 'ISO') return date.toISOString();
  if (fmt === 'short' || fmt === 'medium' || fmt === 'long' || fmt === 'full') {
    try {
      return new Intl.DateTimeFormat(locale, { dateStyle: fmt, timeZone: 'UTC' }).format(date);
    } catch {
      return date.toISOString();
    }
  }
  const pad2 = (n: number): string => String(n).padStart(2, '0');
  return fmt
    .replaceAll('yyyy', String(date.getUTCFullYear()))
    .replaceAll('MM', pad2(date.getUTCMonth() + 1))
    .replaceAll('dd', pad2(date.getUTCDate()))
    .replaceAll('HH', pad2(date.getUTCHours()))
    .replaceAll('mm', pad2(date.getUTCMinutes()))
    .replaceAll('ss', pad2(date.getUTCSeconds()));
}

function evalPluralize(args: Readonly<Record<string, unknown>>, locale: string): string {
  const n = asFiniteNumber(args.value) ?? 0;
  const other = typeof args.other === 'string' ? args.other : '';
  if (n === 0 && typeof args.zero === 'string') return args.zero;
  let cat: string;
  try {
    cat = new Intl.PluralRules(locale).select(n);
  } catch {
    return other;
  }
  const selected = Object.hasOwn(args, cat) ? args[cat] : undefined;
  return typeof selected === 'string' ? selected : other;
}

/**
 * Create the built-in runtime executing all 14 official A2UI Basic Catalog v1.0 functions plus
 * the `@index` system function.
 *
 * @param options Optional link policy, `onOpenUrl` handler, and default locale.
 * @returns Executable Basic Catalog v1.0 function runtime.
 * @example
 * ```ts
 * import { createBasicCatalogFunctionRuntime } from '@netscript/ai/a2ui';
 *
 * const rt = createBasicCatalogFunctionRuntime();
 * rt.invoke('formatCurrency', { value: 42.5, currency: 'USD' }, { dataModel: {} }); // "$42.50"
 * ```
 */
export function createBasicCatalogFunctionRuntime(
  options: BasicCatalogFunctionRuntimeOptions = {},
): BasicCatalogFunctionRuntime {
  const linkPolicy = options.linkPolicy ?? createOriginCheckedLinkPolicy();
  const defaultLocale = options.locale ?? 'en-US';

  return {
    invoke(name, args, context): unknown {
      if (name === '@index') {
        const current = context.scopes?.at(-1);
        return (current?.index ?? 0) + (asFiniteNumber(args.offset) ?? 0);
      }
      if (!Object.hasOwn(BASIC_CATALOG_FUNCTIONS, name)) {
        throw new Error(`Unknown Basic Catalog function "${name}".`);
      }
      const schema = BASIC_CATALOG_FUNCTIONS[name]!;
      const caller = context.caller ?? 'renderer';
      if (
        schema.allowedCallers && schema.allowedCallers !== 'both' &&
        schema.allowedCallers !== caller
      ) {
        throw new Error(`Function "${name}" is not allowed for caller "${caller}".`);
      }
      if (schema.requiresUserActivation && context.userActivated !== true) {
        throw new Error(`Function "${name}" requires transient user activation.`);
      }

      const locale = context.locale ?? defaultLocale;
      switch (name) {
        case 'required':
          return evalRequired(args.value);
        case 'regex':
          return evalRegex(args.value, args.pattern);
        case 'length':
          return evalLength(args.value, args.min, args.max);
        case 'numeric':
          return evalNumeric(args.value, args.min, args.max);
        case 'email':
          return evalEmail(args.value);
        case 'formatString':
          return evalFormatString(args.value, context);
        case 'formatNumber': {
          const n = asFiniteNumber(args.value);
          if (n === undefined) return '';
          const decimals = clampDecimals(args.decimals);
          try {
            return new Intl.NumberFormat(locale, {
              useGrouping: typeof args.grouping === 'boolean' ? args.grouping : true,
              minimumFractionDigits: decimals,
              maximumFractionDigits: decimals,
            }).format(n);
          } catch {
            return '';
          }
        }
        case 'formatCurrency': {
          const n = asFiniteNumber(args.value);
          if (n === undefined) return '';
          const decimals = clampDecimals(args.decimals);
          const currency = typeof args.currency === 'string' ? args.currency : 'USD';
          try {
            return new Intl.NumberFormat(locale, {
              style: 'currency',
              currency,
              useGrouping: typeof args.grouping === 'boolean' ? args.grouping : true,
              minimumFractionDigits: decimals,
              maximumFractionDigits: decimals,
            }).format(n);
          } catch {
            return '';
          }
        }
        case 'formatDate':
          return evalFormatDate(args.value, args.format, locale);
        case 'pluralize':
          return evalPluralize(args, locale);
        case 'openUrl': {
          const decision = linkPolicy.evaluate({
            url: typeof args.url === 'string' ? args.url : '',
            source: context.linkSource ?? 'model',
            userActivated: context.userActivated,
            requireUserActivation: true,
          });
          if (!decision.allowed) throw new Error(`openUrl rejected (${decision.reason}).`);
          options.onOpenUrl?.(decision.url);
          return undefined;
        }
        case 'and':
          return (Array.isArray(args.values) ? args.values : []).every(Boolean);
        case 'or':
          return (Array.isArray(args.values) ? args.values : []).some(Boolean);
        case 'not':
          return !args.value;
        default:
          throw new Error(`Unhandled Basic Catalog function "${name}".`);
      }
    },
  };
}
