/**
 * Design-system-agnostic A2UI component builder primitives and tree flattener.
 *
 * Downstream design-system adapters (such as `@netscript/fresh-ui/a2ui`) construct typed
 * builders via {@link createComponentBuilder} without coupling `@netscript/ai/a2ui/macros`
 * to any UI library.
 *
 * @module
 */

import {
  type A2uiAction,
  type A2uiComponentNode,
  type A2uiDataBinding,
  type A2uiDynamicValue,
  type A2uiTemplateChildList,
  isValidUax31Identifier,
} from '../../domain/types.ts';

/** Private brand distinguishing builder nodes from plain data records. */
export const BUILDER_NODE_BRAND: unique symbol = Symbol('netscript.a2ui.builderNode');

/** Declarative component builder node returned by macro `expand()` functions. */
export interface A2uiBuilderNode {
  /** Internal builder node brand. */
  readonly [BUILDER_NODE_BRAND]: true;
  /** Owning A2UI catalog identifier URI. */
  readonly catalogId: string;
  /** UAX 31 component type name (or nested macro name). */
  readonly component: string;
  /** Optional explicit UAX 31 component ID override. */
  readonly id?: string;
  /** Component properties (may include nested {@link A2uiBuilderNode}s in child slots). */
  readonly props: Readonly<Record<string, unknown>>;
}

/** Single child input accepted by component builders: nested builder node or existing component ID. */
export type A2uiChildInput = A2uiBuilderNode | string;

/** Multi-child input accepted by layout builders: array of child inputs or template child list. */
export type A2uiChildrenInput = readonly A2uiChildInput[] | A2uiTemplateChildList;

/** Type guard checking whether a value is an {@link A2uiBuilderNode}. */
export function isA2uiBuilderNode(value: unknown): value is A2uiBuilderNode {
  return typeof value === 'object' && value !== null && BUILDER_NODE_BRAND in value;
}

/**
 * Create a catalog-stamped {@link A2uiBuilderNode} for any component in any A2UI v1.0 catalog.
 */
export function createComponentBuilder<TProps extends Readonly<Record<string, unknown>>>(
  catalogId: string,
  component: string,
): (props: TProps & { readonly id?: string }) => A2uiBuilderNode {
  return (props: TProps & { readonly id?: string }): A2uiBuilderNode => {
    const { id, ...rest } = props;
    const cleaned: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rest)) {
      if (v !== undefined) cleaned[k] = v;
    }
    return {
      [BUILDER_NODE_BRAND]: true,
      catalogId,
      component,
      ...(id !== undefined ? { id } : {}),
      props: cleaned,
    };
  };
}

/** Construct a typed RFC 6901 {@link A2uiDataBinding} (`{ '@path': pointer }`). */
export function dataPath(pointer: string): A2uiDataBinding {
  const normalized = pointer === '' || pointer === '/'
    ? '/'
    : pointer.startsWith('/')
    ? pointer
    : `/${pointer}`;
  return { '@path': normalized };
}

/** Construct an A2UI v1.0 event {@link A2uiAction}. */
export function eventAction(
  name: string,
  context?: Readonly<Record<string, A2uiDynamicValue>>,
): A2uiAction {
  return context !== undefined ? { event: { name, context } } : { event: { name } };
}

/** Construct a dynamic {@link A2uiTemplateChildList} bound to a data-model array pointer. */
export function templateList(componentId: string, path: string): A2uiTemplateChildList {
  return { componentId, path: path.startsWith('/') ? path : `/${path}` };
}

/** Longest ID that the generated IDs below it repeat in full. */
const MAX_PREFIX_LENGTH = 128;

/**
 * Returns the start of the IDs below a component. A long ID is shortened and gets a checksum, so
 * that thousands of generated IDs do not each repeat it.
 */
function prefixOf(id: string): string {
  if (id.length <= MAX_PREFIX_LENGTH) return id;
  let checksum = 0x811c9dc5;
  for (let index = 0; index < id.length; index++) {
    checksum = Math.imul(checksum ^ id.charCodeAt(index), 0x01000193);
  }
  // The cut must not leave half of a character behind.
  const start = id.slice(0, MAX_PREFIX_LENGTH).replace(/[\uD800-\uDBFF]$/, '');
  return `${start}_${(checksum >>> 0).toString(36)}`;
}

/**
 * Flatten a nested {@link A2uiBuilderNode} tree into a flat A2UI v1.0 `A2uiComponentNode[]`
 * adjacency list, stamping owning `@catalogId` onto nodes outside `defaultCatalogId`.
 */
export function flattenBuilderTree(
  root: A2uiBuilderNode,
  rootId: string,
  defaultCatalogId: string,
  usedIds: Set<string>,
): readonly A2uiComponentNode[] {
  const out: A2uiComponentNode[] = [];
  let seq = 0;

  const allocId = (preferred: string | undefined, hint: string): string => {
    const candidate = preferred && isValidUax31Identifier(preferred) ? preferred : hint;
    if (!usedIds.has(candidate)) {
      usedIds.add(candidate);
      return candidate;
    }
    let next = `${candidate}_${++seq}`;
    while (usedIds.has(next)) next = `${candidate}_${++seq}`;
    usedIds.add(next);
    return next;
  };

  const lowerValue = (val: unknown, parentId: string, propKey: string): unknown => {
    if (isA2uiBuilderNode(val)) {
      return lowerNode(val, allocId(val.id, `${parentId}_${propKey}`));
    }
    if (Array.isArray(val)) {
      return val.map((item, i) => lowerValue(item, parentId, `${propKey}_${i}`));
    }
    if (typeof val === 'object' && val !== null) {
      const copy: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(val)) {
        copy[k] = lowerValue(v, parentId, `${propKey}_${k}`);
      }
      return copy;
    }
    return val;
  };

  const lowerNode = (builder: A2uiBuilderNode, assignedId: string): string => {
    const node: Record<string, unknown> = {
      id: assignedId,
      component: builder.component,
    };
    if (builder.catalogId !== defaultCatalogId) {
      node['@catalogId'] = builder.catalogId;
    }
    const index = out.length;
    out.push(node as A2uiComponentNode);
    const prefix = prefixOf(assignedId);
    for (const [k, v] of Object.entries(builder.props)) {
      node[k] = lowerValue(v, prefix, k);
    }
    out[index] = node as A2uiComponentNode;
    return assignedId;
  };

  usedIds.add(rootId);
  lowerNode(root, rootId);
  return out;
}
