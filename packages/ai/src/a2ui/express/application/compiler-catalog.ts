/**
 * Finds components and functions of the active catalogs by name.
 *
 * @module
 */

import type {
  A2uiCatalogDefinition,
  A2uiComponentSchema,
  A2uiFunctionSchema,
} from '../../domain/types.ts';
import { type CatalogLookup, createCatalogLookup } from '../../application/catalog-values.ts';
import { ExpressCatalogError } from '../domain/errors.ts';

/** A schema and the catalog that declares it. */
export interface CatalogEntry<Schema> {
  /** Catalog that declares the name. */
  readonly catalogId: string;
  /** Declaration of the component or the function. */
  readonly schema: Schema;
}

/** Lookup tables of the active catalogs. The first catalog that declares a name wins. */
export interface ExpressCatalogIndex {
  /** Catalogs by ID. */
  readonly byId: ReadonlyMap<string, A2uiCatalogDefinition>;
  /** Catalog of a surface that names none. */
  readonly defaultCatalogId: string;
  /** Lookup for the checks that all formats share. */
  readonly lookup: CatalogLookup;
}

/** Builds an {@link ExpressCatalogIndex} and rejects an empty list and a repeated catalog. */
export function buildExpressCatalogIndex(
  catalogs: readonly A2uiCatalogDefinition[],
  defaultCatalogId?: string,
): ExpressCatalogIndex {
  if (catalogs.length === 0) {
    throw new ExpressCatalogError('At least one A2UI catalog definition is required.');
  }
  const byId = new Map<string, A2uiCatalogDefinition>();
  for (const catalog of catalogs) {
    if (byId.has(catalog.catalogId)) {
      throw new ExpressCatalogError(`Duplicate catalogId "${catalog.catalogId}".`);
    }
    byId.set(catalog.catalogId, catalog);
  }
  const resolvedDefault = defaultCatalogId ?? catalogs[0]!.catalogId;
  if (!byId.has(resolvedDefault)) {
    throw new ExpressCatalogError(`Default catalogId "${resolvedDefault}" is not registered.`);
  }
  return { byId, defaultCatalogId: resolvedDefault, lookup: createCatalogLookup(catalogs) };
}

function resolveEntry<Schema>(
  index: ExpressCatalogIndex,
  activeCatalogId: string,
  explicitCatalogId: string | undefined,
  find: (catalog: A2uiCatalogDefinition) => Schema | undefined,
): CatalogEntry<Schema> | undefined {
  const entryOf = (catalog: A2uiCatalogDefinition | undefined) => {
    const schema = catalog && find(catalog);
    return catalog && schema ? { catalogId: catalog.catalogId, schema } : undefined;
  };
  if (explicitCatalogId !== undefined) {
    const catalog = index.byId.get(explicitCatalogId);
    if (!catalog) throw new ExpressCatalogError(`Unknown catalogId "${explicitCatalogId}".`);
    return entryOf(catalog);
  }
  const active = entryOf(index.byId.get(activeCatalogId));
  if (active) return active;
  for (const catalog of index.byId.values()) {
    const entry = entryOf(catalog);
    if (entry) return entry;
  }
  return undefined;
}

/** Finds a component: in the named catalog, else in the catalog of the surface, else in any. */
export function resolveCatalogComponent(
  index: ExpressCatalogIndex,
  activeCatalogId: string,
  name: string,
  explicitCatalogId?: string,
): CatalogEntry<A2uiComponentSchema> | undefined {
  return resolveEntry(
    index,
    activeCatalogId,
    explicitCatalogId,
    ({ components }) =>
      components && Object.hasOwn(components, name) ? components[name] : undefined,
  );
}

/** Finds a function: in the named catalog, else in the catalog of the surface, else in any. */
export function resolveCatalogFunction(
  index: ExpressCatalogIndex,
  activeCatalogId: string,
  name: string,
  explicitCatalogId?: string,
): CatalogEntry<A2uiFunctionSchema> | undefined {
  return resolveEntry(
    index,
    activeCatalogId,
    explicitCatalogId,
    ({ functions }) => functions && Object.hasOwn(functions, name) ? functions[name] : undefined,
  );
}
