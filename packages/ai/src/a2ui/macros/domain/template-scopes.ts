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

function collectCatalogChildPropKeys(
  catalogs: readonly A2uiCatalogDefinition[] | undefined,
): ReadonlySet<string> {
  const keys = new Set<string>([
    'child',
    'trigger',
    'content',
    'entryPointChild',
    'contentChild',
    'children',
  ]);
  if (!catalogs) return keys;
  for (const cat of catalogs) {
    if (!cat.components) continue;
    for (const comp of Object.values(cat.components)) {
      if (!comp.properties) continue;
      for (const [propName, schema] of Object.entries(comp.properties)) {
        if (typeof schema === 'object' && schema !== null && !Array.isArray(schema)) {
          const kind = (schema as Record<string, unknown>).kind;
          if (kind === 'child' || kind === 'childList') keys.add(propName);
        }
      }
    }
  }
  return keys;
}

/** Extract direct child component IDs referenced by a flat A2UI component node. */
export function extractDirectChildIds(
  comp: A2uiComponentNode,
  childPropKeys?: ReadonlySet<string>,
): string[] {
  const ids: string[] = [];
  const keys = childPropKeys ?? collectCatalogChildPropKeys(undefined);
  for (const key of keys) {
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
  if (Array.isArray(comp.tabs)) {
    for (const tab of comp.tabs) {
      if (typeof tab === 'object' && tab !== null && !Array.isArray(tab)) {
        const c = (tab as Record<string, unknown>).child;
        if (typeof c === 'string') ids.push(c);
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

/** Extract `{ componentId, path }` template edges from a component node. */
export function extractTemplateChildren(comp: A2uiComponentNode): readonly TemplateChildEdge[] {
  const out: TemplateChildEdge[] = [];
  for (const [k, v] of Object.entries(comp)) {
    if (k === 'id' || k === 'component' || k === '@catalogId') continue;
    if (typeof v === 'object' && v !== null && !Array.isArray(v)) {
      const rec = v as Record<string, unknown>;
      if (typeof rec.componentId === 'string' && typeof rec.path === 'string') {
        out.push({ componentId: rec.componentId, path: rec.path });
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
  const childPropKeys = collectCatalogChildPropKeys(catalogs);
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
    for (const tpl of extractTemplateChildren(comp)) {
      enqueue(tpl.componentId, tpl.path);
    }
  }

  for (let head = 0; head < queue.length; head++) {
    const { id, basePath } = queue[head]!;
    const nodes = byId.get(id);
    if (!nodes) continue;
    for (const node of nodes) {
      for (const childId of extractDirectChildIds(node, childPropKeys)) {
        enqueue(childId, basePath);
      }
      for (const tpl of extractTemplateChildren(node)) {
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
