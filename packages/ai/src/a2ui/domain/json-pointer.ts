/**
 * RFC 6901 JSON Pointer resolution, nested template scope chains, and immutable data model updates.
 *
 * Enforces prototype-pollution segment rejection (`__proto__`, `constructor`, `prototype`),
 * strict RFC 6901 `~1`/`~0` escape ordering, bounded array indexing (preventing sparse-array DoS),
 * and A2UI v1.0 explicit-`null` deletion semantics.
 *
 * Note: per A2UI v1.0 `updateDataModel` conventions, both `""` and `"/"` address the root data
 * model object.
 *
 * @module
 */

import { isDeeperThan, isPrototypeKey, isRecord, MAX_DATA_DEPTH } from './schema/guards.ts';

/** Template scope frame pushed when expanding a data-driven {@link A2uiTemplateChildList}. */
export interface A2uiDataScope {
  /** Absolute RFC 6901 base path of the current template item (e.g. `"/items/0"`). */
  readonly basePath: string;
  /** Zero-based index of the current template item (used by `@index`). */
  readonly index: number;
}

/**
 * Decode a single RFC 6901 JSON Pointer reference token (`~1` -> `/`, then `~0` -> `~`).
 *
 * @param token Raw escaped segment.
 * @returns Unescaped property name.
 * @example
 * ```ts
 * import { decodeJsonPointerSegment } from '@netscript/ai/a2ui';
 *
 * decodeJsonPointerSegment('a~1b~0c'); // "a/b~c"
 * decodeJsonPointerSegment('~01'); // "~1"
 * ```
 */
export function decodeJsonPointerSegment(token: string): string {
  return token.replaceAll('~1', '/').replaceAll('~0', '~');
}

/**
 * Encode a property name into a single RFC 6901 JSON Pointer reference token.
 *
 * @param segment Raw property name.
 * @returns Escaped RFC 6901 token.
 * @example
 * ```ts
 * import { encodeJsonPointerSegment } from '@netscript/ai/a2ui';
 *
 * encodeJsonPointerSegment('a/b~c'); // "a~1b~0c"
 * ```
 */
export function encodeJsonPointerSegment(segment: string): string {
  return segment.replaceAll('~', '~0').replaceAll('/', '~1');
}

/**
 * Parse an absolute or relative JSON Pointer into decoded segments while blocking prototype keys.
 *
 * @param pointer Absolute (`"/a/b"`) or relative (`"a/b"`) JSON Pointer.
 * @returns Parsed pointer metadata with decoded segments.
 * @throws {Error} When any segment is `__proto__`, `constructor`, or `prototype`, or has an invalid `~` escape.
 * @example
 * ```ts
 * import { parseJsonPointer } from '@netscript/ai/a2ui';
 *
 * parseJsonPointer('/users/0/display~1name');
 * // { absolute: true, segments: ['users', '0', 'display/name'] }
 * ```
 */
export function parseJsonPointer(
  pointer: string,
): { readonly absolute: boolean; readonly segments: readonly string[] } {
  if (pointer === '') {
    return { absolute: false, segments: [] };
  }
  const absolute = pointer.startsWith('/');
  const rawSegments = (absolute ? pointer.slice(1) : pointer).split('/');
  const segments: string[] = [];
  for (const raw of rawSegments) {
    if (/~(?![01])/.test(raw)) {
      throw new Error(`Invalid RFC 6901 escape sequence in pointer segment "${raw}".`);
    }
    const decoded = decodeJsonPointerSegment(raw);
    if (isPrototypeKey(decoded)) {
      throw new Error(`Forbidden prototype-pollution segment "${decoded}" in JSON Pointer.`);
    }
    segments.push(decoded);
  }
  return { absolute, segments };
}

function readAtSegments(root: unknown, segments: readonly string[]): unknown {
  let cursor: unknown = root;
  for (const segment of segments) {
    if (cursor === null || cursor === undefined || typeof cursor !== 'object') {
      return undefined;
    }
    if (Array.isArray(cursor)) {
      const idx = Number(segment);
      if (!Number.isInteger(idx) || idx < 0 || idx >= cursor.length || String(idx) !== segment) {
        return undefined;
      }
      cursor = cursor[idx];
      continue;
    }
    if (!Object.hasOwn(cursor, segment)) {
      return undefined;
    }
    cursor = (cursor as Record<string, unknown>)[segment];
  }
  return cursor;
}

/**
 * Resolve an absolute or template-relative JSON Pointer against a surface data model.
 *
 * Relative pointers resolve from the innermost {@link A2uiDataScope} outward so nested templates
 * can read both local item properties and outer ancestor properties, falling back to root.
 * An empty relative pointer `""` resolves to the innermost scope item (or root if unscoped).
 *
 * @param dataModel Root surface data model object.
 * @param pointer Absolute (`"/a/b"`) or relative (`"name"`, `"child/title"`) pointer.
 * @param scopes Optional nested template scope stack (outermost first, innermost last).
 * @returns Resolved value, or `undefined` when missing.
 * @example
 * ```ts
 * import { resolveJsonPointer } from '@netscript/ai/a2ui';
 *
 * const model = { groups: [{ items: [{ title: 'Ready' }] }] };
 * resolveJsonPointer(model, 'title', [
 *   { basePath: '/groups/0', index: 0 },
 *   { basePath: '/groups/0/items/0', index: 0 },
 * ]); // "Ready"
 * ```
 */
export function resolveJsonPointer(
  dataModel: Readonly<Record<string, unknown>>,
  pointer: string,
  scopes: readonly A2uiDataScope[] = [],
): unknown {
  const parsed = parseJsonPointer(pointer);
  if (parsed.absolute) {
    return readAtSegments(dataModel, parsed.segments);
  }
  for (let i = scopes.length - 1; i >= 0; i--) {
    const scope = scopes[i];
    if (!scope) continue;
    const base = parseJsonPointer(scope.basePath);
    const scopedValue = readAtSegments(dataModel, [...base.segments, ...parsed.segments]);
    if (scopedValue !== undefined) {
      return scopedValue;
    }
  }
  return readAtSegments(dataModel, parsed.segments);
}

/** Verify no nested object inside `value` carries prototype-pollution keys (`__proto__`, `constructor`, `prototype`). */
export function assertSafeDataModelValue(
  value: unknown,
  seen: WeakSet<object> = new WeakSet(),
): void {
  if (value === null || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) assertSafeDataModelValue(item, seen);
    return;
  }
  for (const key of Object.getOwnPropertyNames(value)) {
    if (isPrototypeKey(key)) {
      throw new Error(`Forbidden prototype-pollution key "${key}" in data model value.`);
    }
    assertSafeDataModelValue((value as Record<string, unknown>)[key], seen);
  }
}

/** Creates the container for a missing parent. The segment `0` starts a list, any other key a map. */
function emptyContainer(nextSegment: string | undefined): unknown {
  return nextSegment === '0' ? [] : {};
}

function setOrDeleteRecursive(
  node: unknown,
  segments: readonly string[],
  depth: number,
  value: unknown,
): unknown {
  const segment = segments[depth];
  if (segment === undefined) return value;
  const isLeaf = depth === segments.length - 1;

  if (Array.isArray(node)) {
    // Allow RFC 6901 "-" append token on leaf array writes (not deletes).
    if (isLeaf && segment === '-') {
      if (value === null) {
        throw new Error('Cannot delete using RFC 6901 "-" array append token.');
      }
      return [...node, value];
    }
    const idx = Number(segment);
    if (!Number.isInteger(idx) || idx < 0 || String(idx) !== segment) {
      throw new Error(`Invalid array index "${segment}" in JSON Pointer update.`);
    }
    const copy = [...node];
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
      copy[idx] ?? emptyContainer(segments[depth + 1]),
      segments,
      depth + 1,
      value,
    );
    return copy;
  }

  if (!isRecord(node)) {
    if (value === null) return node;
  }
  const baseObj: Record<string, unknown> = isRecord(node) ? { ...node } : {};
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
    : emptyContainer(segments[depth + 1]);
  baseObj[segment] = setOrDeleteRecursive(existingChild, segments, depth + 1, value);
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
  assertSafeDataModelValue(value);
  const clonedValue = value === undefined ? undefined : structuredClone(value);
  if (path === undefined || path === '' || path === '/') {
    if (clonedValue === null) return {};
    if (!isRecord(clonedValue)) {
      throw new Error('Root data model update value must be a plain object or null.');
    }
    return clonedValue;
  }
  const parsed = parseJsonPointer(path);
  const { length } = parsed.segments;
  if (length > MAX_DATA_DEPTH || isDeeperThan(clonedValue, MAX_DATA_DEPTH, length)) {
    throw new Error(`The data model would nest deeper than ${MAX_DATA_DEPTH} levels.`);
  }
  const updated = setOrDeleteRecursive(dataModel, parsed.segments, 0, clonedValue);
  return isRecord(updated) ? updated : {};
}
