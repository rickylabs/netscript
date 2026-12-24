/**
 * Writes the literals of Express: strings, numbers, map keys, names and paths.
 *
 * @module
 */

import { isValidUax31Identifier } from '../../domain/types.ts';
import { ExpressValidationError } from './errors.ts';

const RESERVED_NAMES = new Set(['true', 'false', 'null', '_']);
const PATH_RE = /^[A-Za-z0-9_/]*$/;

/** Creates the error for something that Express has no notation for. */
export function unrepresentable(subject: string, format = 'Express'): ExpressValidationError {
  return new ExpressValidationError(`${subject} is not representable in ${format}.`, {
    code: 'A2UI_EXPRESS_DECOMPILE_UNREPRESENTABLE',
  });
}

/** Names messages that no source may stand for, because they go past a limit of the compiler. */
export const TOO_LARGE = 'A message of this size or depth';

/** Tells whether a text can stand as a variable, an argument name or a bare map key. */
export function isExpressName(name: string): boolean {
  return isValidUax31Identifier(name) && !RESERVED_NAMES.has(name);
}

/** Tells whether a text holds nothing that JSON escapes, apart from quotes and backslashes. */
function isPrintable(value: string): boolean {
  const plain = value.replace(/["\\\t\r\n]/g, '');
  return JSON.stringify(plain) === `"${plain}"`;
}

/**
 * Writes a string in the form that needs the fewest escapes.
 *
 * Code and other text of several lines stays readable in triple quotes. A raw string ends at the
 * first closing quotes, so a text that holds them is escaped instead.
 */
export function writeExpressString(value: string): string {
  if (!isPrintable(value)) return JSON.stringify(value);
  if (/[\r\n]/.test(value)) {
    if (!value.includes('"""') && !value.endsWith('"')) return `r"""${value}"""`;
    return `"""${value.replaceAll('\\', '\\\\').replace(/"(?="|$)/g, '\\"')}"""`;
  }
  if (value.includes('\\') && !/["\t]/.test(value)) return `r"${value}"`;
  return JSON.stringify(value);
}

/** Writes a finite number. The notation of ECMAScript is also valid Express. */
export function writeExpressNumber(value: number): string {
  if (!Number.isFinite(value)) throw unrepresentable(`The number ${value}`);
  return Object.is(value, -0) ? '-0' : String(value);
}

/** Writes a map key, with quotes only where the key needs them. */
export function writeExpressKey(key: string): string {
  return isExpressName(key) ? key : writeExpressString(key);
}

/** Writes a path as `$…`, or returns nothing when the path holds other characters. */
export function writeExpressPath(path: string): string | undefined {
  return PATH_RE.test(path) ? `$${path}` : undefined;
}
