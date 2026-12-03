/**
 * AP-24 typed A2UI component registry factory keyed strictly by `(catalogId, componentName)`.
 *
 * Uses nested `Map` storage (never plain-object property lookup) so inherited `Object.prototype`
 * names (`constructor`, `toString`, `__proto__`) can never resolve to a renderer.
 *
 * @module
 */

import { isValidUax31Identifier } from '@netscript/ai/a2ui';
import type {
  A2uiComponentRegistry,
  A2uiComponentRegistryEntry,
  A2uiComponentRenderer,
} from '../domain/registry-types.ts';

const FORBIDDEN_COMPONENT_NAMES = new Set(['__proto__', 'constructor', 'prototype']);

function assertValidEntry(entry: A2uiComponentRegistryEntry): void {
  if (typeof entry.catalogId !== 'string' || entry.catalogId.trim().length === 0) {
    throw new RangeError('A2UI registry entry catalogId must be a non-empty string.');
  }
  if (
    typeof entry.componentName !== 'string' ||
    FORBIDDEN_COMPONENT_NAMES.has(entry.componentName) ||
    !isValidUax31Identifier(entry.componentName)
  ) {
    throw new RangeError(
      `Invalid A2UI registry componentName "${String(entry.componentName)}".`,
    );
  }
  if (typeof entry.renderer !== 'function') {
    throw new TypeError(
      `A2UI registry entry "${entry.catalogId}#${entry.componentName}" renderer must be a function.`,
    );
  }
}

function buildRegistryFromMap(
  source: ReadonlyMap<string, ReadonlyMap<string, A2uiComponentRenderer>>,
): A2uiComponentRegistry {
  const catalogs = new Map<string, Map<string, A2uiComponentRenderer>>();
  for (const [catalogId, entries] of source.entries()) {
    catalogs.set(catalogId, new Map(entries));
  }

  const resolve = (
    catalogId: string,
    componentName: string,
  ): A2uiComponentRenderer | undefined => {
    if (FORBIDDEN_COMPONENT_NAMES.has(componentName)) return undefined;
    return catalogs.get(catalogId)?.get(componentName);
  };

  const has = (catalogId: string, componentName: string): boolean =>
    resolve(catalogId, componentName) !== undefined;

  const list = (): readonly { readonly catalogId: string; readonly componentName: string }[] => {
    const out: { readonly catalogId: string; readonly componentName: string }[] = [];
    const sortedCatalogIds = [...catalogs.keys()].sort();
    for (const catalogId of sortedCatalogIds) {
      const names = [...(catalogs.get(catalogId)?.keys() ?? [])].sort();
      for (const componentName of names) {
        out.push(Object.freeze({ catalogId, componentName }));
      }
    }
    return Object.freeze(out);
  };

  const extend = (entries: readonly A2uiComponentRegistryEntry[]): A2uiComponentRegistry => {
    const next = new Map<string, Map<string, A2uiComponentRenderer>>();
    for (const [catalogId, map] of catalogs.entries()) {
      next.set(catalogId, new Map(map));
    }
    for (const entry of entries) {
      assertValidEntry(entry);
      let catalogMap = next.get(entry.catalogId);
      if (!catalogMap) {
        catalogMap = new Map<string, A2uiComponentRenderer>();
        next.set(entry.catalogId, catalogMap);
      }
      catalogMap.set(entry.componentName, entry.renderer);
    }
    return buildRegistryFromMap(next);
  };

  return Object.freeze({ resolve, has, list, extend });
}

/**
 * Create an immutable, prototype-safe AP-24 {@link A2uiComponentRegistry} keyed strictly by
 * `(catalogId, componentName)`.
 *
 * @param entries Initial component renderer entries.
 * @returns Immutable component registry.
 */
export function createA2uiComponentRegistry(
  entries: readonly A2uiComponentRegistryEntry[] = [],
): A2uiComponentRegistry {
  const initial = new Map<string, Map<string, A2uiComponentRenderer>>();
  for (const entry of entries) {
    assertValidEntry(entry);
    let catalogMap = initial.get(entry.catalogId);
    if (!catalogMap) {
      catalogMap = new Map<string, A2uiComponentRenderer>();
      initial.set(entry.catalogId, catalogMap);
    }
    catalogMap.set(entry.componentName, entry.renderer);
  }
  return buildRegistryFromMap(initial);
}
