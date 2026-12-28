/**
 * Finds the components and functions of the active catalogs under their Elemental names.
 *
 * @module
 */

import { type CatalogLookup, createCatalogLookup } from '../../application/catalog-values.ts';
import { isRecord } from '../../domain/schema/guards.ts';
import type {
  A2uiCatalogDefinition,
  A2uiComponentSchema,
  A2uiFunctionSchema,
} from '../../domain/types.ts';
import { A2uiElementalError, type SourcePosition } from '../domain/errors.ts';
import {
  actionAttribute,
  CALL_TAG,
  DELETE_TAG,
  isAttributeName,
  TAG_PREFIX,
  toKebab,
} from '../domain/names.ts';

/** Schema of a property in a catalog. */
export type PropertySchema = Readonly<Record<string, unknown>>;

/** A component with the names of its attributes. */
export interface ComponentEntry {
  readonly catalogId: string;
  /** Name on the wire. */
  readonly name: string;
  readonly schema: A2uiComponentSchema;
  /** Declared properties. */
  readonly properties: Readonly<Record<string, PropertySchema>>;
  /** Property of each attribute. */
  readonly attributes: ReadonlyMap<string, string>;
  /** Properties that hold components. */
  readonly childProperties: readonly string[];
  /** Property that takes a child without a `slot`. */
  readonly defaultChild?: string;
}

/** A function and the catalog that declares it. */
export interface FunctionEntry {
  readonly catalogId: string;
  readonly schema: A2uiFunctionSchema;
}

/** Lookup tables of the active catalogs. */
export interface ElementalCatalogs {
  /** Catalog of a surface that names none. */
  readonly defaultCatalogId: string;
  /** Lookup for the checks that all formats share. */
  readonly lookup: CatalogLookup;
  /** Elements of each catalog, by tag. */
  readonly elements: ReadonlyMap<string, ReadonlyMap<string, ComponentEntry>>;
}

function catalogError(code: string, message: string, position?: SourcePosition) {
  return new A2uiElementalError('catalog', message, {
    code: `A2UI_ELEMENTAL_${code}`,
    ...position,
  });
}

/** Adds a name and rejects one that is taken, because a document could not tell the two apart. */
function claim(names: Map<string, unknown>, name: string, value: unknown, owner: string): void {
  if (names.has(name)) {
    throw catalogError('NAME_COLLISION', `Two names of ${owner} have the notation "${name}".`);
  }
  names.set(name, value);
}

function indexComponent(
  catalogId: string,
  name: string,
  schema: A2uiComponentSchema,
): ComponentEntry {
  const properties = schema.properties ?? {};
  const owner = `component "${name}"`;
  const attributes = new Map<string, string>();
  const actions: string[] = [];
  const childProperties: string[] = [];
  for (const [property, { kind }] of Object.entries(properties)) {
    if (kind === 'checks') continue;
    if (kind === 'child' || kind === 'childList') childProperties.push(property);
    if (kind === 'action') actions.push(property);
    const attribute = kind === 'action' ? actionAttribute(property) : toKebab(property);
    // A property without an attribute still has its slot.
    if (isAttributeName(attribute)) claim(attributes, attribute, property, owner);
  }
  if (actions.length === 1 && !attributes.has('onclick')) attributes.set('onclick', actions[0]!);
  const defaultChild = childProperties.length === 1
    ? childProperties[0]
    : ['children', 'child'].find((property) => childProperties.includes(property));
  return {
    catalogId,
    name,
    schema,
    properties,
    attributes,
    childProperties,
    ...(defaultChild === undefined ? {} : { defaultChild }),
  };
}

/** Finds the attribute of a declared property. The short `onclick` goes before `on-…`. */
export function attributeOf({ attributes }: ComponentEntry, property: string): string | undefined {
  if (attributes.get('onclick') === property) return 'onclick';
  return [...attributes].find(([, name]) => name === property)?.[0];
}

/** Builds the {@link ElementalCatalogs} of a list of catalogs. */
export function indexCatalogs(
  catalogs: readonly A2uiCatalogDefinition[],
  defaultCatalogId?: string,
): ElementalCatalogs {
  const elements = new Map<string, ReadonlyMap<string, ComponentEntry>>();
  for (const { catalogId, components = {} } of catalogs) {
    const byTag = new Map<string, ComponentEntry>();
    for (const [name, schema] of Object.entries(components)) {
      const tag = `${TAG_PREFIX}${toKebab(name)}`;
      if (tag === CALL_TAG || tag === DELETE_TAG) {
        throw catalogError('NAME_COLLISION', `Elemental uses the notation "${tag}" itself.`);
      }
      claim(byTag, tag, indexComponent(catalogId, name, schema), `catalog "${catalogId}"`);
    }
    claim(elements, catalogId, byTag, 'the active catalogs');
  }
  const first = defaultCatalogId ?? catalogs[0]?.catalogId;
  if (first === undefined) {
    throw catalogError('NO_CATALOG', 'Elemental needs at least one catalog.');
  }
  if (!elements.has(first)) {
    throw catalogError('UNKNOWN_CATALOG', 'The default catalog is not one of the active catalogs.');
  }
  return { defaultCatalogId: first, lookup: createCatalogLookup(catalogs), elements };
}

/** Rejects a catalog that is not active. */
export function assertActiveCatalog(
  { elements }: ElementalCatalogs,
  catalogId: string,
  position?: SourcePosition,
): void {
  if (elements.has(catalogId)) return;
  throw catalogError(
    'UNKNOWN_CATALOG',
    'The document names a catalog that is not active.',
    position,
  );
}

/** Lists the catalogs to search: the named one, else the one of the surface before all others. */
function searchOrder(
  { elements }: ElementalCatalogs,
  surfaceCatalogId: string,
  namedCatalogId?: string,
): readonly string[] {
  return namedCatalogId === undefined
    ? [surfaceCatalogId, ...[...elements.keys()].filter((id) => id !== surfaceCatalogId)]
    : [namedCatalogId];
}

/** Finds a component by its tag. */
export function findElement(
  catalogs: ElementalCatalogs,
  surfaceCatalogId: string,
  tag: string,
  namedCatalogId?: string,
): ComponentEntry | undefined {
  for (const catalogId of searchOrder(catalogs, surfaceCatalogId, namedCatalogId)) {
    const entry = catalogs.elements.get(catalogId)?.get(tag);
    if (entry) return entry;
  }
  return undefined;
}

/** Finds a function by its name. */
export function findFunction(
  catalogs: ElementalCatalogs,
  surfaceCatalogId: string,
  name: string,
  namedCatalogId?: string,
): FunctionEntry | undefined {
  for (const catalogId of searchOrder(catalogs, surfaceCatalogId, namedCatalogId)) {
    const schema = catalogs.lookup.findFunction(name, catalogId);
    if (schema) return { catalogId, schema };
  }
  return undefined;
}

/** Returns the schema that a list declares for the entry `key` of its items. */
export function itemSchema(
  schema: PropertySchema | undefined,
  key: string,
): PropertySchema | undefined {
  const properties = schema?.itemProperties;
  const found = isRecord(properties) && Object.hasOwn(properties, key)
    ? properties[key]
    : undefined;
  return isRecord(found) ? found : undefined;
}
