/**
 * Helpers for reading and reporting untrusted contribution input. Internal to the package; not
 * part of the published surface.
 *
 * @module
 */

/**
 * Describe an untrusted value for an error message without converting it: strings are quoted,
 * other primitives are printed, and objects, functions and symbols are named by type. No
 * `toString`, `valueOf` or `Symbol.toPrimitive` ever runs, so a hostile value cannot break or
 * hijack error reporting.
 *
 * @param value Any value.
 * @returns A short, safe description.
 */
export function describeValue(value: unknown): string {
  switch (typeof value) {
    case 'string':
      return JSON.stringify(value);
    case 'number':
    case 'boolean':
    case 'bigint':
    case 'undefined':
      return String(value);
    case 'symbol':
      return 'a symbol';
    case 'function':
      return 'a function';
    default:
      if (value === null) return 'null';
      return Array.isArray(value) ? 'an array' : 'an object';
  }
}

/**
 * Report whether a value is a plain record: a non-array object whose prototype is
 * `Object.prototype` or `null`.
 *
 * @param value The value to test.
 * @returns `true` for a plain record.
 */
export function isPlainRecord(value: unknown): value is object {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
