/**
 * Checks that the components of a screen form one tree and read only its slots.
 *
 * @module
 */

import { findCatalogViolation } from '../../application/catalog-check.ts';
import { isCallExpression, isPathBinding } from '../../application/catalog-values.ts';
import { parseAgentToRendererMessage } from '../../domain/agent-message-schema.ts';
import { isRecord } from '../../domain/schema-primitives.ts';
import {
  A2UI_PROTOCOL_VERSION,
  type A2uiCatalogDefinition,
  type A2uiComponentNode,
} from '../../domain/types.ts';
import type { A2uiListSlot, A2uiSlots } from '../domain/slots.ts';

type PropertySchemas = Readonly<Record<string, unknown>>;

/** A child of a component, and the list whose items it shows when it is a template. */
interface ChildReference {
  readonly id: string;
  readonly listPath?: string;
}

interface Layout {
  readonly catalogs: readonly A2uiCatalogDefinition[];
  readonly slots: A2uiSlots;
  readonly nodes: ReadonlyMap<string, A2uiComponentNode>;
}

function propertiesOf(node: A2uiComponentNode, { catalogs }: Layout): PropertySchemas {
  const catalogId = node['@catalogId'] ?? catalogs[0]!.catalogId;
  const components = catalogs.find((catalog) => catalog.catalogId === catalogId)?.components ?? {};
  return Object.hasOwn(components, node.component)
    ? components[node.component]!.properties ?? {}
    : {};
}

function childrenOf(values: Readonly<Record<string, unknown>>, schemas: PropertySchemas) {
  const children: ChildReference[] = [];
  for (const [name, schema] of Object.entries(schemas)) {
    const value = Object.hasOwn(values, name) ? values[name] : undefined;
    if (value === undefined || !isRecord(schema)) continue;
    if (schema.kind === 'child' && typeof value === 'string') children.push({ id: value });
    if (schema.kind === 'childList') {
      if (Array.isArray(value)) children.push(...value.map((id) => ({ id: String(id) })));
      else if (isRecord(value)) {
        children.push({ id: String(value.componentId), listPath: String(value.path) });
      }
    }
    if (isRecord(schema.itemProperties) && Array.isArray(value)) {
      for (const item of value) {
        if (isRecord(item)) children.push(...childrenOf(item, schema.itemProperties));
      }
    }
  }
  return children;
}

/** Collects the paths of all bindings in the properties of a component. */
function pathsIn(value: unknown): readonly string[] {
  if (value === null || typeof value !== 'object') return [];
  if (isPathBinding(value)) return [value['@path']];
  return Object.values(isCallExpression(value) ? value.args ?? {} : value).flatMap(pathsIn);
}

/** Returns the slot that an absolute path names, or nothing when it names none. */
function slotAt(path: string, slots: A2uiSlots) {
  const name = path.slice(1);
  return path.startsWith('/') && Object.hasOwn(slots, name) ? slots[name] : undefined;
}

function treeProblem(
  id: string,
  layout: Layout,
  list: A2uiListSlot | undefined,
  parents: ReadonlySet<string>,
): string | undefined {
  const node = layout.nodes.get(id);
  if (!node) return `has no component "${id}"`;
  if (parents.has(id)) return `has a component "${id}" that contains itself`;
  for (const path of pathsIn(node)) {
    const isKnown = path.startsWith('/')
      ? slotAt(path, layout.slots) !== undefined
      : list !== undefined && Object.hasOwn(list.fields, path);
    if (!isKnown) return `has a component "${id}" that reads "${path}", which is no slot or field`;
  }
  const inside = new Set([...parents, id]);
  for (const child of childrenOf(node, propertiesOf(node, layout))) {
    let scope = list;
    if (child.listPath !== undefined) {
      const slot = slotAt(child.listPath, layout.slots);
      if (slot?.type !== 'list') {
        return `has a list in "${id}" that repeats "${child.listPath}", which is no list slot`;
      }
      scope = slot;
    }
    const problem = treeProblem(child.id, layout, scope, inside);
    if (problem) return problem;
  }
  return undefined;
}

/** Returns why a list of components is no valid layout, as the end of a sentence, or nothing. */
export function layoutProblem(
  components: readonly A2uiComponentNode[],
  catalogs: readonly A2uiCatalogDefinition[],
  slots: A2uiSlots,
): string | undefined {
  const parsed = parseAgentToRendererMessage({
    version: A2UI_PROTOCOL_VERSION,
    createSurface: { surfaceId: 'screen', catalogId: catalogs[0]!.catalogId, components },
  });
  if (!parsed.ok) return `is not valid A2UI: ${parsed.issues[0]?.message ?? 'schema error'}`;
  const violation = findCatalogViolation([parsed.value], catalogs);
  if (violation) return `breaks its catalog: ${violation.message}`;
  const nodes = new Map(components.map((node) => [node.id, node]));
  if (nodes.size !== components.length) return 'has two components with the same ID';
  return treeProblem('root', { catalogs, slots, nodes }, undefined, new Set());
}
