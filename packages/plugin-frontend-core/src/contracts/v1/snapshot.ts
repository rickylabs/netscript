/**
 * Internal authoring snapshots. `defineFrontend` and `defineAppDescriptor` copy every authored
 * value into frozen data before validating it, so later edits to the authored objects never reach
 * an envelope. Standard Schema instances are opaque: they are kept by reference, never copied or
 * frozen. Not part of the public surface.
 *
 * @module
 */

import { ContributionContractError } from '@netscript/devtools-core';

/** Raised inside the copier; converted to a contract error at the boundary. */
class NotPortable extends Error {}

/**
 * Report whether `value` carries a well-formed Standard Schema v1 discriminator: a `~standard`
 * object with `version: 1`, a string `vendor`, and a `validate` function.
 *
 * @param value Any candidate schema.
 * @returns `true` for a well-formed Standard Schema.
 */
export function isStandardSchema(value: unknown): boolean {
  if ((typeof value !== 'object' && typeof value !== 'function') || value === null) return false;
  if (!('~standard' in value)) return false;
  const standard: unknown = (value as { readonly '~standard': unknown })['~standard'];
  if (typeof standard !== 'object' || standard === null) return false;
  const props = standard as { readonly version?: unknown; readonly vendor?: unknown };
  return props.version === 1 && typeof props.vendor === 'string' && 'validate' in standard &&
    typeof standard.validate === 'function';
}

/**
 * Copy authored data into frozen plain data. Plain objects, arrays, strings, booleans, `null`,
 * finite numbers, and `undefined` property values are copied; a well-formed Standard Schema is
 * kept by reference. Accessors, cycles, symbol keys, functions, and any other object (a `Map`, a
 * `Date`, a class instance) are rejected.
 *
 * @param value The authored value.
 * @param subject The contribution or plugin the value belongs to, named in the error.
 * @returns A frozen copy.
 * @throws {ContributionContractError} With code `invalid-contribution`.
 */
export function snapshotAuthoring<T>(value: T, subject: string): T {
  try {
    return copy(value, new Set()) as T;
  } catch (error) {
    if (!(error instanceof NotPortable)) throw error;
    throw new ContributionContractError(
      'invalid-contribution',
      `"${subject}" holds a value that is not portable authoring data`,
      subject,
    );
  }
}

/**
 * Report whether a snapshotted value is portable JSON: no `undefined` anywhere and no Standard
 * Schema reference. Run on output of {@linkcode snapshotAuthoring}, which already excludes every
 * other non-JSON value.
 *
 * @param value A snapshotted value.
 * @returns `true` when the value is portable JSON.
 */
export function isPortableJson(value: unknown): boolean {
  if (value === undefined || typeof value === 'function') return false;
  if (typeof value !== 'object' || value === null) return true;
  if ('~standard' in value) return false;
  return Object.values(value).every(isPortableJson);
}

function copy(value: unknown, ancestors: Set<object>): unknown {
  if (value === undefined || value === null) return value;
  if (typeof value === 'boolean' || typeof value === 'string') return value;
  if (typeof value === 'number') {
    if (Number.isFinite(value)) return value;
    throw new NotPortable();
  }
  if (typeof value === 'function') {
    if ('~standard' in value && isStandardSchema(value)) return value;
    throw new NotPortable();
  }
  if (typeof value !== 'object') throw new NotPortable();
  if ('~standard' in value) {
    if (isStandardSchema(value)) return value;
    throw new NotPortable();
  }
  if (ancestors.has(value)) throw new NotPortable();
  ancestors.add(value);
  try {
    return Array.isArray(value) ? copyArray(value, ancestors) : copyRecord(value, ancestors);
  } finally {
    ancestors.delete(value);
  }
}

function copyArray(value: readonly unknown[], ancestors: Set<object>): readonly unknown[] {
  if (Object.getPrototypeOf(value) !== Array.prototype) throw new NotPortable();
  if (Reflect.ownKeys(value).length !== value.length + 1) throw new NotPortable();
  const items: unknown[] = [];
  for (let index = 0; index < value.length; index++) {
    items.push(copy(readData(value, String(index)), ancestors));
  }
  return Object.freeze(items);
}

function copyRecord(value: object, ancestors: Set<object>): Readonly<Record<string, unknown>> {
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) throw new NotPortable();
  const record: Record<string, unknown> = {};
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string') throw new NotPortable();
    // defineProperty, not assignment: an authored `__proto__` key must stay an ordinary key.
    Object.defineProperty(record, key, {
      value: copy(readData(value, key), ancestors),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return Object.freeze(record);
}

/** Read an own enumerable data property; accessors and hidden properties are not data. */
function readData(value: object, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  if (descriptor === undefined || !('value' in descriptor) || !descriptor.enumerable) {
    throw new NotPortable();
  }
  return descriptor.value;
}
