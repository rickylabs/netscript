/**
 * Deterministic multi-catalog composition (`composeA2uiCatalogs`) with cycle-safe canonical
 * structural equality checks across Basic, Fresh-UI, MCP, and app-local catalogs.
 *
 * @module
 */

import type { A2uiCatalogLike } from './types.ts';

function canonicalDeepEqual(
  a: unknown,
  b: unknown,
  depth = 0,
  seenA: WeakSet<object> = new WeakSet(),
  seenB: WeakSet<object> = new WeakSet(),
): boolean {
  if (Object.is(a, b)) return true;
  if (depth > 32) return false;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (typeof a === 'object') {
    const objA = a as object;
    const objB = b as object;
    if (seenA.has(objA) || seenB.has(objB)) return false;
    seenA.add(objA);
    seenB.add(objB);
    try {
      if (Array.isArray(a) || Array.isArray(b)) {
        if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
        for (let i = 0; i < a.length; i++) {
          if (!canonicalDeepEqual(a[i], b[i], depth + 1, seenA, seenB)) return false;
        }
        return true;
      }
      const recA = a as Record<string, unknown>;
      const recB = b as Record<string, unknown>;
      const keysA = Object.keys(recA);
      const keysB = Object.keys(recB);
      if (keysA.length !== keysB.length) return false;
      for (const k of keysA) {
        if (
          !Object.hasOwn(recB, k) || !canonicalDeepEqual(recA[k], recB[k], depth + 1, seenA, seenB)
        ) {
          return false;
        }
      }
      return true;
    } finally {
      seenA.delete(objA);
      seenB.delete(objB);
    }
  }
  return false;
}

/**
 * Compose multiple A2UI v1.0 catalogs (e.g. Basic + Fresh-UI + MCP + app-local) in deterministic
 * order, deduplicating identical catalog IDs and rejecting conflicting duplicate catalog IDs.
 */
export function composeA2uiCatalogs<T extends A2uiCatalogLike>(
  ...catalogs: readonly (T | undefined | null)[]
): readonly T[] {
  const byId = new Map<string, T>();
  const ordered: T[] = [];
  for (const catalog of catalogs) {
    if (!catalog) continue;
    const existing = byId.get(catalog.catalogId);
    if (existing) {
      if (!canonicalDeepEqual(existing, catalog)) {
        throw new Error(
          `Conflicting duplicate A2UI catalog definitions for catalogId "${catalog.catalogId}".`,
        );
      }
      continue;
    }
    byId.set(catalog.catalogId, catalog);
    ordered.push(catalog);
  }
  return Object.freeze(ordered);
}
