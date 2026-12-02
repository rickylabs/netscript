/**
 * Component adjacency and template scope-chain helpers for A2UI macro data-isolation guards.
 *
 * Mirrors `extractDirectChildIds` (`../../application/dynamic-eval.ts`), supports arbitrarily
 * nested custom catalog `kind: 'child' | 'childList'` slots (including `itemProperties`,
 * `properties`, nested `items`, and `additionalProperties` maps, failing closed if schema nesting
 * exceeds depth 8), preserves EVERY historical component version in an epoch, and propagates
 * nested template base paths.
 *
 * @module
 */

import type { A2uiCatalogDefinition, A2uiComponentNode } from '../../domain/types.ts';
import { A2uiMacroStructuralError } from './types.ts';

const MAX_TEMPLATE_CHAIN_DEPTH = 16;
const MAX_SCHEMA_SLOT_DEPTH = 8;
const WILDCARD_MAP_SEGMENT = '*';

/** Normalize an RFC 6901 pointer string to a canonical leading-slash form. */
export function normalizeVisibilityPointer(pointer: string): string {
  if (pointer === '' || pointer === '/') return '/';
  return pointer.startsWith('/') ? pointer : `/${pointer}`;
}

/** Join a normalized base pointer with a relative pointer segment. */
export function joinVisibilityPointer(basePath: string, relativePath: string): string {
  const normBase = normalizeVisibilityPointer(basePath);
  if (relativePath === '') return normBase;
  const trimmedRel = relativePath.replace(/^\/+/, '');
  return normBase === '/' ? `/${trimmedRel}` : `${normBase}/${trimmedRel}`;
}

/** Index of direct and arbitrarily nested child-slot property paths collected from catalogs. */
export interface CatalogChildSlotIndex {
  readonly directKeys: ReadonlySet<string>;
  readonly nestedSlotPaths: readonly (readonly string[])[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Collect direct (`kind: 'child'|'childList'`) and nested child slot paths; fails closed past depth 8. */
export function collectCatalogChildSlots(
  catalogs: readonly A2uiCatalogDefinition[] | undefined,
): CatalogChildSlotIndex {
  const directKeys = new Set<string>([
    'child',
    'trigger',
    'content',
    'entryPointChild',
    'contentChild',
    'children',
  ]);
  const pathKeys = new Set<string>(['tabs\0child']);
  const nestedSlotPaths: (readonly string[])[] = [['tabs', 'child']];

  const recordPath = (path: readonly string[]): void => {
    if (path.length === 1 && path[0] !== WILDCARD_MAP_SEGMENT) {
      directKeys.add(path[0]!);
      return;
    }
    const key = path.join('\0');
    if (pathKeys.has(key)) return;
    pathKeys.add(key);
    nestedSlotPaths.push(path);
  };

  const scanSchemaNode = (
    schema: Record<string, unknown>,
    path: readonly string[],
    depth: number,
  ): void => {
    if (depth > MAX_SCHEMA_SLOT_DEPTH) {
      throw new A2uiMacroStructuralError(
        `Catalog component property schema exceeds maximum nesting depth (${MAX_SCHEMA_SLOT_DEPTH}).`,
        'A2UI_MACRO_SCHEMA_DEPTH_EXCEEDED',
      );
    }
    if (schema.kind === 'child' || schema.kind === 'childList') {
      recordPath(path);
    }
    if (isPlainObject(schema.itemProperties)) {
      scanPropMap(schema.itemProperties, path, depth + 1);
    }
    if (isPlainObject(schema.properties)) {
      scanPropMap(schema.properties, path, depth + 1);
    }
    if (isPlainObject(schema.items)) {
      scanSchemaNode(schema.items, path, depth + 1);
    }
    if (isPlainObject(schema.additionalProperties)) {
      scanSchemaNode(schema.additionalProperties, [...path, WILDCARD_MAP_SEGMENT], depth + 1);
    }
  };

  const scanPropMap = (
    props: Record<string, unknown>,
    prefix: readonly string[],
    depth: number,
  ): void => {
    for (const [propName, schema] of Object.entries(props)) {
      if (!isPlainObject(schema)) continue;
      scanSchemaNode(schema, [...prefix, propName], depth);
    }
  };

  if (catalogs) {
    for (const cat of catalogs) {
      if (!cat.components) continue;
      for (const comp of Object.values(cat.components)) {
        if (comp.properties) scanPropMap(comp.properties as Record<string, unknown>, [], 0);
      }
    }
  }
  return { directKeys, nestedSlotPaths };
}

function collectValuesAlongPath(
  root: unknown,
  path: readonly string[],
  idx: number,
  out: unknown[],
): void {
  if (root === null || root === undefined) return;
  if (Array.isArray(root)) {
    for (const item of root) collectValuesAlongPath(item, path, idx, out);
    return;
  }
  if (idx >= path.length) {
    out.push(root);
    return;
  }
  if (!isPlainObject(root)) return;
  const seg = path[idx]!;
  if (seg === WILDCARD_MAP_SEGMENT) {
    for (const v of Object.values(root)) collectValuesAlongPath(v, path, idx + 1, out);
    return;
  }
  if (!Object.hasOwn(root, seg)) return;
  collectValuesAlongPath(root[seg], path, idx + 1, out);
}

/** Extract direct child component IDs referenced by a flat A2UI component node. */
export function extractDirectChildIds(
  comp: A2uiComponentNode,
  slots?: CatalogChildSlotIndex,
): string[] {
  const ids: string[] = [];
  const index = slots ?? collectCatalogChildSlots(undefined);
  const pushIds = (val: unknown): void => {
    if (typeof val === 'string') {
      ids.push(val);
    } else if (Array.isArray(val)) {
      for (const item of val) pushIds(item);
    }
  };
  for (const key of index.directKeys) {
    if (Object.hasOwn(comp, key)) pushIds((comp as Record<string, unknown>)[key]);
  }
  for (const path of index.nestedSlotPaths) {
    const vals: unknown[] = [];
    collectValuesAlongPath(comp, path, 0, vals);
    for (const v of vals) pushIds(v);
  }
  return ids;
}

/** Template binding edge (`{ componentId, path }`) declared on a component property. */
export interface TemplateChildEdge {
  readonly componentId: string;
  readonly path: string;
}

/** Extract `{ componentId, path }` template edges from top-level and nested child slots. */
export function extractTemplateChildren(
  comp: A2uiComponentNode,
  slots?: CatalogChildSlotIndex,
): readonly TemplateChildEdge[] {
  const out: TemplateChildEdge[] = [];
  const pushIfTemplate = (value: unknown): void => {
    if (
      isPlainObject(value) && typeof value.componentId === 'string' &&
      typeof value.path === 'string'
    ) {
      out.push({ componentId: value.componentId, path: value.path });
    }
  };
  for (const [k, v] of Object.entries(comp)) {
    if (k === 'id' || k === 'component' || k === '@catalogId') continue;
    pushIfTemplate(v);
  }
  const index = slots ?? collectCatalogChildSlots(undefined);
  for (const key of index.directKeys) {
    if (!Object.hasOwn(comp, key)) continue;
    const vals: unknown[] = [];
    collectValuesAlongPath((comp as Record<string, unknown>)[key], [], 0, vals);
    for (const v of vals) pushIfTemplate(v);
  }
  for (const path of index.nestedSlotPaths) {
    const vals: unknown[] = [];
    collectValuesAlongPath(comp, path, 0, vals);
    for (const v of vals) pushIfTemplate(v);
  }
  return out;
}

/**
 * Build a map from component ID to all enclosing template data base paths on a surface.
 *
 * Retains every version of each component ID in `surfaceComponents` so a renderer-rejected
 * overwrite can never mask a still-active container or template edge.
 */
export function buildTemplateScopeMap(
  surfaceComponents: readonly A2uiComponentNode[],
  catalogs?: readonly A2uiCatalogDefinition[],
): ReadonlyMap<string, readonly string[]> {
  const childSlots = collectCatalogChildSlots(catalogs);
  const byId = new Map<string, A2uiComponentNode[]>();
  for (const c of surfaceComponents) {
    let list = byId.get(c.id);
    if (!list) {
      list = [];
      byId.set(c.id, list);
    }
    list.push(c);
  }

  const scopes = new Map<string, Set<string>>();
  const queue: Array<{ readonly id: string; readonly basePath: string }> = [];

  const enqueue = (id: string, rawBasePath: string): void => {
    const normalized = normalizeVisibilityPointer(rawBasePath);
    const depth = normalized === '/' ? 0 : normalized.slice(1).split('/').length;
    const bounded = depth > MAX_TEMPLATE_CHAIN_DEPTH ? '/' : normalized;
    let set = scopes.get(id);
    if (!set) {
      set = new Set();
      scopes.set(id, set);
    }
    if (set.has(bounded)) return;
    set.add(bounded);
    queue.push({ id, basePath: bounded });
  };

  for (const comp of surfaceComponents) {
    for (const tpl of extractTemplateChildren(comp, childSlots)) {
      enqueue(tpl.componentId, tpl.path);
    }
  }

  for (let head = 0; head < queue.length; head++) {
    const { id, basePath } = queue[head]!;
    const nodes = byId.get(id);
    if (!nodes) continue;
    for (const node of nodes) {
      for (const childId of extractDirectChildIds(node, childSlots)) {
        enqueue(childId, basePath);
      }
      for (const tpl of extractTemplateChildren(node, childSlots)) {
        enqueue(tpl.componentId, basePath);
        if (!tpl.path.startsWith('/')) {
          enqueue(tpl.componentId, joinVisibilityPointer(basePath, tpl.path));
        }
      }
    }
  }

  const out = new Map<string, readonly string[]>();
  for (const [id, set] of scopes.entries()) out.set(id, [...set]);
  return out;
}
