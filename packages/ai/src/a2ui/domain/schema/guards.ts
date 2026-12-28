/**
 * Small guards that the wire schemas and the catalog checks share.
 *
 * @module
 */

const PROTOTYPE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** Deepest nesting of the data in a message. It bounds every recursive walk. */
export const MAX_DATA_DEPTH = 100;

/** Levels that a message adds around its data. */
const ENVELOPE_DEPTH = 8;

/** Type guard for non-array plain object records. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Type guard for non-empty strings. */
export function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

/** Tells whether a name is a prototype key, which cannot be the key of a plain object. */
export function isPrototypeKey(name: string): boolean {
  return PROTOTYPE_KEYS.has(name);
}

/** Tells whether a value nests deeper than a limit. A value that contains itself does. */
export function isDeeperThan(
  value: unknown,
  limit: number,
  depth = 0,
  seen: Map<object, number> = new Map(),
): boolean {
  if (value === null || typeof value !== 'object') return false;
  if (depth >= limit) return true;
  if ((seen.get(value) ?? -1) >= depth) return false;
  seen.set(value, depth);
  return Object.values(value).some((item) => isDeeperThan(item, limit, depth + 1, seen));
}

/** Tells whether a message nests so deep that no part of it may be walked. */
export function isMessageTooDeep(message: unknown): boolean {
  return isDeeperThan(message, MAX_DATA_DEPTH + ENVELOPE_DEPTH);
}
