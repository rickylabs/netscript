/**
 * Internal authoring snapshots. `defineFrontend` and `defineAppDescriptor` copy every authored
 * value into frozen plain data before validating it, so later edits to the authored objects never
 * reach an envelope. The only exception is a Standard Schema in one of a descriptor's three schema
 * slots (`schema`, and each tab's `inputSchema` and `outputSchema`): it is opaque and kept by
 * reference, never copied or frozen. Not part of the public surface.
 *
 * @module
 */

import { ContributionContractError } from '@netscript/devtools-core';

/** Raised inside the copier; converted to a contract error at the boundary. */
class NotPortable extends Error {}

/**
 * Report whether a path names a schema slot, so a Standard Schema found there is kept by
 * reference. Array indices appear in a path as `'*'`.
 */
export type SchemaSlotPredicate = (path: readonly string[]) => boolean;

/**
 * Report whether a path, relative to one descriptor, names one of its three schema slots:
 * `schema`, or a tab's `inputSchema` or `outputSchema`.
 *
 * @param path The keys from the descriptor to the value, with `'*'` for an array index.
 * @returns `true` for a schema slot.
 */
export function isDescriptorSchemaSlot(path: readonly string[]): boolean {
  if (path.length === 1) return path[0] === 'schema';
  return path.length === 3 && path[0] === 'tabs' && path[1] === '*' &&
    (path[2] === 'inputSchema' || path[2] === 'outputSchema');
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

/**
 * Read an own data property without invoking an accessor.
 *
 * @param value The object to read.
 * @param key The property name.
 * @returns The property's value, or `undefined` when it is missing or an accessor.
 */
export function ownField(value: object, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor !== undefined && 'value' in descriptor ? descriptor.value : undefined;
}

/**
 * Report whether `value` is a well-formed Standard Schema v1: a `~standard` object whose own data
 * properties are `version: 1`, a string `vendor`, and a `validate` function.
 *
 * A plain record must hold `~standard` as an own data property; an own accessor is never invoked
 * and is not a schema. A class instance or a function, such as a Zod schema, may inherit
 * `~standard` from its prototype, so that read goes through the library's own accessor.
 *
 * @param value Any candidate schema.
 * @returns `true` for a well-formed Standard Schema.
 */
export function isStandardSchema(value: unknown): boolean {
  if ((typeof value !== 'object' && typeof value !== 'function') || value === null) return false;
  const own = Object.getOwnPropertyDescriptor(value, '~standard');
  let standard: unknown;
  if (own !== undefined) {
    if (!('value' in own)) return false;
    standard = own.value;
  } else {
    if (isPlainRecord(value) || !('~standard' in value)) return false;
    standard = Reflect.get(value, '~standard');
  }
  if (typeof standard !== 'object' || standard === null) return false;
  return ownField(standard, 'version') === 1 &&
    typeof ownField(standard, 'vendor') === 'string' &&
    typeof ownField(standard, 'validate') === 'function';
}

/**
 * Copy authored data into frozen plain data. Plain records, arrays, strings, booleans, `null`,
 * finite numbers, and `undefined` property values are copied. Accessors, non-enumerable or
 * symbol keys, cycles, functions, and any other object (a `Map`, a `Date`, a class instance) are
 * rejected. A `~standard` key is ordinary data: only a well-formed Standard Schema at a path the
 * predicate names a schema slot is kept by reference.
 *
 * @param value The authored value.
 * @param subject The contribution or plugin the value belongs to, named in the error.
 * @param isSchemaSlot Names the paths where a Standard Schema is kept by reference.
 * @returns A frozen copy.
 * @throws {ContributionContractError} With code `invalid-contribution`.
 */
export function snapshotAuthoring<T>(
  value: T,
  subject: string,
  isSchemaSlot: SchemaSlotPredicate = () => false,
): T {
  try {
    return copy(value, { ancestors: new Set(), isSchemaSlot }, []) as T;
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
 * Report whether a value is portable JSON: `null`, a string, a boolean, a finite number, or an
 * array or plain record of portable JSON held in own data properties.
 *
 * @param value The value to test.
 * @returns `true` when the value is portable JSON.
 */
export function isPortableJson(value: unknown): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype) return false;
    if (Reflect.ownKeys(value).length !== value.length + 1) return false;
    return value.every((_, index) => isPortableJson(ownField(value, String(index))));
  }
  if (!isPlainRecord(value)) return false;
  return Reflect.ownKeys(value).every((key) =>
    typeof key === 'string' && hasDataField(value, key) && isPortableJson(ownField(value, key))
  );
}

interface CopyContext {
  readonly ancestors: Set<object>;
  readonly isSchemaSlot: SchemaSlotPredicate;
}

function copy(value: unknown, context: CopyContext, path: readonly string[]): unknown {
  if (value === undefined || value === null) return value;
  if (typeof value === 'boolean' || typeof value === 'string') return value;
  if (typeof value === 'number') {
    if (Number.isFinite(value)) return value;
    throw new NotPortable();
  }
  if (context.isSchemaSlot(path) && isStandardSchema(value)) return value;
  if (typeof value !== 'object') throw new NotPortable();
  if (context.ancestors.has(value)) throw new NotPortable();
  context.ancestors.add(value);
  try {
    return Array.isArray(value)
      ? copyArray(value, context, path)
      : copyRecord(value, context, path);
  } finally {
    context.ancestors.delete(value);
  }
}

function copyArray(
  value: readonly unknown[],
  context: CopyContext,
  path: readonly string[],
): readonly unknown[] {
  if (Object.getPrototypeOf(value) !== Array.prototype) throw new NotPortable();
  if (Reflect.ownKeys(value).length !== value.length + 1) throw new NotPortable();
  const itemPath = [...path, '*'];
  const items: unknown[] = [];
  for (let index = 0; index < value.length; index++) {
    items.push(copy(readData(value, String(index)), context, itemPath));
  }
  return Object.freeze(items);
}

function copyRecord(
  value: object,
  context: CopyContext,
  path: readonly string[],
): Readonly<Record<string, unknown>> {
  if (!isPlainRecord(value)) throw new NotPortable();
  const record: Record<string, unknown> = {};
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string') throw new NotPortable();
    // defineProperty, not assignment: an authored `__proto__` key must stay an ordinary key.
    Object.defineProperty(record, key, {
      value: copy(readData(value, key), context, [...path, key]),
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

function hasDataField(value: object, key: string): boolean {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor !== undefined && 'value' in descriptor;
}
