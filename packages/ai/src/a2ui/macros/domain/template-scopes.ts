/**
 * Component adjacency and template scope-chain helpers for A2UI macro data-isolation guards.
 *
 * Mirrors `extractDirectChildIds` (`../../application/dynamic-eval.ts`), supports custom catalog
 * `kind: 'child' | 'childList'` slots, preserves EVERY historical component version in an epoch
 * (so a renderer-rejected overwrite never erases a live template edge), and propagates nested
 * template base paths.
 *
 * @module
 */

import type { A2uiCatalogDefinition, A2uiComponentNode } from '../../domain/types.ts';

const MAX_TEMPLATE_CHAIN_DEPTH = 16;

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

/** Index of direct and array-item child slot property names collected from catalogs. */
export interface CatalogChildSlotIndex {
  readonly directKeys: ReadonlySet<string>;
  readonly arrayItemChildKeys: ReadonlyMap<string, ReadonlySet<string>>;
}

/** Collect direct (`kind: 'child'|'childList'`) and array-item child slot keys across catalogs. */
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
  const arrayItemChildKeys = new Map<string, Set<string>>([['tabs', new Set(['child'])]]);
  if (!catalogs) return { directKeys, arrayItemChildKeys };

  for (const cat of catalogs) {
    if (!cat.components) continue;
    for (const comp of Object.values(cat.components)) {
      if (!comp.properties) continue;
      for (const [propName, schema] of Object.entries(comp.properties)) {
        if (typeof schema !== 'object' || schema === null || Array.isArray(schema)) continue;
        const rec = schema as Record<string, unknown>;
        if (rec.kind === 'child' || rec.kind === 'childList') directKeys.add(propName);
        if (
          typeof rec.itemProperties === 'object' && rec.itemProperties !== null &&
          !Array.isArray(rec.itemProperties)
        ) {
          for (const [itemKey, itemSchema] of Object.entries(rec.itemProperties)) {
            if (
              typeof itemSchema !== 'object' || itemSchema === null || Array.isArray(itemSchema)
            ) {
              continue;
            }
            const itemKind = (itemSchema as Record<string, unknown>).kind;
            if (itemKind === 'child' || itemKind === 'childList') {
              let set = arrayItemChildKeys.get(propName);
              if (!set) {
                set = new Set();
                arrayItemChildKeys.set(propName, set);
              }
              set.add(itemKey);
            }
          }
        }
      }
    }
  }
  return { directKeys, arrayItemChildKeys };
}

/** Extract direct child component IDs referenced by a flat A2UI component node. */
export function extractDirectChildIds(
  comp: A2uiComponentNode,
  slots?: CatalogChildSlotIndex,
): string[] {
  const ids: string[] = [];
  const index = slots ?? collectCatalogChildSlots(undefined);
  for (const key of index.directKeys) {
    if (!Object.hasOwn(comp, key)) continue;
    const val = (comp as Record<string, unknown>)[key];
    if (typeof val === 'string') {
      ids.push(val);
    } else if (Array.isArray(val)) {
      for (const item of val) {
        if (typeof item === 'string') ids.push(item);
      }
    }
  }
  for (const [arrayProp, itemKeys] of index.arrayItemChildKeys.entries()) {
    if (!Object.hasOwn(comp, arrayProp)) continue;
    const arr = (comp as Record<string, unknown>)[arrayProp];
    if (!Array.isArray(arr)) continue;
    for (const item of arr) {
      if (typeof item !== 'object' || item === null || Array.isArray(item)) continue;
      const itemRec = item as Record<string, unknown>;
      for (const itemKey of itemKeys) {
        if (!Object.hasOwn(itemRec, itemKey)) continue;
        const c = itemRec[itemKey];
        if (typeof c === 'string') ids.push(c);
        else if (Array.isArray(c)) {
          for (const sub of c) {
            if (typeof sub === 'string') ids.push(sub);
          }
        }
      }
    }
  }
  return ids;
}

/** Template binding edge (`{ componentId, path }`) declared on a component property. */
export interface TemplateChildEdge {
  readonly componentId: string;
  readonly path: string;
}

/** Extract `{ componentId, path }` template edges from top-level and array-item child slots. */
export function extractTemplateChildren(
  comp: A2uiComponentNode,
  slots?: CatalogChildSlotIndex,
): readonly TemplateChildEdge[] {
  const out: TemplateChildEdge[] = [];
  const pushIfTemplate = (value: unknown): void => {
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      const rec = value as Record<string, unknown>;
      if (typeof rec.componentId === 'string' && typeof rec.path === 'string') {
        out.push({ componentId: rec.componentId, path: rec.path });
      }
    }
  };
  for (const [k, v] of Object.entries(comp)) {
    if (k === 'id' || k === 'component' || k === '@catalogId') continue;
    pushIfTemplate(v);
  }
  const index = slots ?? collectCatalogChildSlots(undefined);
  for (const [arrayProp, itemKeys] of index.arrayItemChildKeys.entries()) {
    if (!Object.hasOwn(comp, arrayProp)) continue;
    const arr = (comp as Record<string, unknown>)[arrayProp];
    if (!Array.isArray(arr)) continue;
    for (const item of arr) {
      if (typeof item !== 'object' || item === null || Array.isArray(item)) continue;
      const itemRec = item as Record<string, unknown>;
      for (const itemKey of itemKeys) {
        if (Object.hasOwn(itemRec, itemKey)) pushIfTemplate(itemRec[itemKey]);
      }
    }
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
