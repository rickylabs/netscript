/**
 * Immutable updates of the data model of a surface.
 *
 * Enforces a limit of the nesting, prototype-pollution key rejection, bounded array indexing
 * (preventing sparse-array DoS), and A2UI v1.0 explicit-`null` deletion semantics.
 *
 * @module
 */

import { parseJsonPointer } from '../json-pointer.ts';
import { isDeeperThan, isPrototypeKey, isRecord, MAX_DATA_DEPTH } from './guards.ts';

/** The data model would nest deeper than {@link MAX_DATA_DEPTH} levels. */
export class DataModelDepthError extends Error {
  constructor() {
    super(`The data model would nest deeper than ${MAX_DATA_DEPTH} levels.`);
  }
}

/**
 * Verify that `value` nests at most {@link MAX_DATA_DEPTH} levels and carries no prototype-pollution
 * key (`__proto__`, `constructor`, `prototype`). `depth` counts the levels that hold the value.
 */
export function assertSafeDataModelValue(value: unknown, depth = 0): void {
  if (depth > MAX_DATA_DEPTH || isDeeperThan(value, MAX_DATA_DEPTH, depth)) {
    throw new DataModelDepthError();
  }
  assertNoPrototypeKeys(value, new WeakSet());
}

function assertNoPrototypeKeys(value: unknown, seen: WeakSet<object>): void {
  if (value === null || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) assertNoPrototypeKeys(item, seen);
    return;
  }
  for (const key of Object.getOwnPropertyNames(value)) {
    if (isPrototypeKey(key)) {
      throw new Error(`Forbidden prototype-pollution key "${key}" in data model value.`);
    }
    assertNoPrototypeKeys((value as Record<string, unknown>)[key], seen);
  }
}

/** What a write into a data model needs to know about the data that is there. */
export interface DataWriteContext {
  /** Parts of the data model that belong to the caller, so a write changes them in place. */
  readonly owned: WeakSet<object>;
  /** Whether the surface may hold data that the given model lacks. */
  readonly isPartial?: boolean;
}

/** Creates the container for a missing parent. The segment `0` starts a list, any other key a map. */
function emptyContainer(nextSegment: string | undefined, { isPartial }: DataWriteContext): unknown {
  // The list may be there already, with more entries than anybody here knows. A map takes them all.
  return nextSegment === '0' && !isPartial ? [] : {};
}

/** Returns the list itself when an earlier write already copied it, and a copy otherwise. */
function ownedList(node: readonly unknown[], owned: WeakSet<object>): unknown[] {
  if (owned.has(node)) return node as unknown[];
  const copy = [...node];
  owned.add(copy);
  return copy;
}

/** Returns the map itself when an earlier write already copied it, and a copy otherwise. */
function ownedMap(node: unknown, owned: WeakSet<object>): Record<string, unknown> {
  if (isRecord(node) && owned.has(node)) return node;
  const copy: Record<string, unknown> = isRecord(node) ? { ...node } : {};
  owned.add(copy);
  return copy;
}

function setOrDeleteRecursive(
  node: unknown,
  segments: readonly string[],
  depth: number,
  value: unknown,
  context: DataWriteContext,
): unknown {
  const { owned } = context;
  const segment = segments[depth];
  if (segment === undefined) return value;
  const isLeaf = depth === segments.length - 1;

  if (Array.isArray(node)) {
    // Allow RFC 6901 "-" append token on leaf array writes (not deletes).
    if (isLeaf && segment === '-') {
      if (value === null) {
        throw new Error('Cannot delete using RFC 6901 "-" array append token.');
      }
      const list = ownedList(node, owned);
      list.push(value);
      return list;
    }
    const idx = Number(segment);
    if (!Number.isInteger(idx) || idx < 0 || String(idx) !== segment) {
      throw new Error('Invalid array index in JSON Pointer update.');
    }
    const copy = ownedList(node, owned);
    if (isLeaf) {
      if (value === null) {
        if (idx >= copy.length) {
          throw new Error(`Array index ${idx} out of bounds for delete (length ${copy.length}).`);
        }
        copy.splice(idx, 1);
      } else {
        if (idx > copy.length) {
          throw new Error(
            `Sparse array index ${idx} exceeds array length ${copy.length}; append using index ${copy.length} or "-".`,
          );
        }
        copy[idx] = value;
      }
      return copy;
    }
    if (idx > copy.length || (idx === copy.length && value === null)) {
      throw new Error(
        `Intermediate array index ${idx} out of bounds (length ${copy.length}).`,
      );
    }
    copy[idx] = setOrDeleteRecursive(
      idx < copy.length ? copy[idx] : emptyContainer(segments[depth + 1], context),
      segments,
      depth + 1,
      value,
      context,
    );
    return copy;
  }

  if (!isRecord(node)) {
    if (value === null) return node;
  }
  const baseObj = ownedMap(node, owned);
  if (isLeaf) {
    if (value === null) {
      delete baseObj[segment];
    } else {
      baseObj[segment] = value;
    }
    return baseObj;
  }
  if (value === null && !Object.hasOwn(baseObj, segment)) {
    return baseObj;
  }
  const existingChild = Object.hasOwn(baseObj, segment)
    ? baseObj[segment]
    : emptyContainer(segments[depth + 1], context);
  baseObj[segment] = setOrDeleteRecursive(existingChild, segments, depth + 1, value, context);
  return baseObj;
}

/**
 * Apply an A2UI v1.0 `updateDataModel` operation immutably with deep-cloned input values and
 * bounded array indexing (rejecting sparse-array DoS indices `idx > length`).
 *
 * Per A2UI v1.0, setting `value` explicitly to `null` deletes the target key or array entry
 * (or resets the root data model to `{}` when `path` is omitted or `"/"`).
 *
 * @param dataModel Current root surface data model.
 * @param path Optional RFC 6901 pointer (omitted or `"/"` updates the root object).
 * @param value Value to assign, or `null` to delete at `path`.
 * @returns New root data model object with the update applied.
 * @throws {Error} On forbidden prototype keys, sparse/invalid array indices, or non-object root replacement.
 * @example
 * ```ts
 * import { applyDataModelUpdate } from '@netscript/ai/a2ui';
 *
 * const next = applyDataModelUpdate({ user: { name: 'Ada', draft: 'tmp' } }, '/user/draft', null);
 * // { user: { name: 'Ada' } }
 * ```
 */
export function applyDataModelUpdate(
  dataModel: Readonly<Record<string, unknown>>,
  path: string | undefined,
  value: unknown,
): Readonly<Record<string, unknown>> {
  return writeToDataModel(dataModel, path, value, { owned: new WeakSet() });
}

/**
 * Applies one of many updates to a data model that the caller builds.
 *
 * A write changes the parts in `owned` in place. Every other part is copied once and added to
 * `owned`. A copy with each write would cost quadratic time.
 */
export function writeToDataModel(
  dataModel: Readonly<Record<string, unknown>>,
  path: string | undefined,
  value: unknown,
  context: DataWriteContext,
): Readonly<Record<string, unknown>> {
  const segments = path === undefined || path === '/' ? [] : parseJsonPointer(path).segments;
  assertSafeDataModelValue(value, segments.length);
  const clonedValue = value === undefined ? undefined : structuredClone(value);
  if (segments.length === 0) {
    if (clonedValue === null) return {};
    if (!isRecord(clonedValue)) {
      throw new Error('Root data model update value must be a plain object or null.');
    }
    return clonedValue;
  }
  const updated = setOrDeleteRecursive(dataModel, segments, 0, clonedValue, context);
  return isRecord(updated) ? updated : {};
}
