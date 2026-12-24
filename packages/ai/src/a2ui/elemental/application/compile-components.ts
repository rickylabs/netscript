/**
 * Compiles the components of one `<body>` into the flat list of A2UI.
 *
 * @module
 */

import { checkComponent } from '../../application/catalog-check.ts';
import { isPathBinding } from '../../application/catalog-values.ts';
import { type A2uiComponentNode, isValidUax31Identifier } from '../../domain/types.ts';
import { invalid, isForbiddenKey, type SourcePosition } from '../domain/errors.ts';
import { type Expression, readAttributeValue } from '../domain/expression.ts';
import type { MarkupAttribute, MarkupElement } from '../domain/markup.ts';
import { CALL_TAG, DELETE_TAG, TAG_PREFIX, toCamel } from '../domain/names.ts';
import { assertActiveCatalog, type ComponentEntry, findElement } from './catalog-index.ts';
import { readScript } from './json-script.ts';
import { lowerChecks, type LowerContext, lowerValue, wireCatalogId } from './lower-values.ts';

/** Attributes that never stand for a property. */
export const RESERVED_ATTRIBUTES: ReadonlySet<string> = new Set(['id', 'slot', 'catalog-id']);

/** Attributes for the envelope, unless the component declares a property of the same name. */
const ENVELOPE_ATTRIBUTES: ReadonlyMap<string, string> = new Map([
  ['metadata', '@metadata'],
  ['accessibility', '@accessibility'],
]);

/** Reads an attribute whose value is a plain text, such as an ID. */
export function readName(element: MarkupElement, name: string): string | undefined {
  const attribute = element.attributes.get(name);
  if (!attribute || attribute.value) return attribute?.value;
  throw invalid(
    'ATTRIBUTE',
    `The attribute "${name}" of <${element.name}> needs a value.`,
    attribute.position,
  );
}

/** Rejects every attribute that an element does not know. */
export function assertAttributes(element: MarkupElement, allowed: readonly string[]): void {
  for (const { name, position } of element.attributes.values()) {
    if (allowed.includes(name)) continue;
    throw invalid(
      'UNKNOWN_ATTRIBUTE',
      `The element <${element.name}> has no attribute "${name}".`,
      position,
    );
  }
}

/** Creates an error about an element that may not stand where it does. */
export function misplaced({ name, position }: MarkupElement, place: string): Error {
  return invalid(
    'MISPLACED_ELEMENT',
    `The element <${name}> is not allowed ${place}.`,
    position,
  );
}

function isComponent({ name }: MarkupElement): boolean {
  return name.startsWith(TAG_PREFIX) && name !== CALL_TAG && name !== DELETE_TAG;
}

/** Tells whether an expression has no path and no call. A renderer does not evaluate metadata. */
function isData(expression: Expression): boolean {
  if (expression.kind === 'list') return expression.items.every(isData);
  if (expression.kind === 'map') return [...expression.entries.values()].every(isData);
  return expression.kind === 'literal';
}

/** The component that is being compiled. */
interface OpenComponent {
  readonly element: MarkupElement;
  readonly entry: ComponentEntry;
  readonly node: Record<string, unknown>;
  /** Properties whose list grows with every child. */
  readonly growing: Set<string>;
}

/** Compiles the components of one surface. */
export class ComponentCompiler {
  readonly #context: LowerContext;
  readonly #isUpdate: boolean;
  readonly #components: A2uiComponentNode[] = [];
  readonly #ids = new Set<string>();
  /** IDs that the body gives anywhere. A generated ID must not take one of them. */
  readonly #givenIds: ReadonlySet<string>;
  #nextId = 0;

  /** Prepares the components below `elements`. */
  constructor(context: LowerContext, elements: readonly MarkupElement[], isUpdate: boolean) {
    this.#context = context;
    this.#isUpdate = isUpdate;
    const ids = new Set<string>();
    const collect = ({ attributes, children }: MarkupElement): void => {
      const id = attributes.get('id')?.value;
      if (id !== undefined) ids.add(id);
      children.forEach(collect);
    };
    elements.forEach(collect);
    this.#givenIds = ids;
  }

  /** The compiled components, each one before its children. */
  get components(): readonly A2uiComponentNode[] {
    return this.#components;
  }

  /** Compiles a component directly in the body. */
  compile(element: MarkupElement): void {
    if (!isComponent(element)) throw misplaced(element, 'in <body>');
    const slot = element.attributes.get('slot');
    if (slot) {
      throw invalid('SLOT', 'A "slot" needs a component around it.', slot.position);
    }
    this.#compileComponent(element);
  }

  #compileComponent(element: MarkupElement): string {
    const { name, position } = element;
    const { catalogs, surfaceCatalogId } = this.#context;
    const namedCatalogId = readName(element, 'catalog-id');
    if (namedCatalogId !== undefined) assertActiveCatalog(catalogs, namedCatalogId, position);
    const entry = findElement(catalogs, surfaceCatalogId, name, namedCatalogId);
    if (!entry) {
      throw invalid('UNKNOWN_COMPONENT', `No active catalog declares <${name}>.`, position);
    }
    const id = this.#claimId(element);
    const catalogId = wireCatalogId(this.#context, entry.catalogId);
    const node: Record<string, unknown> = {
      id,
      component: entry.name,
      ...(catalogId === undefined ? {} : { '@catalogId': catalogId }),
    };
    this.#components.push(node as A2uiComponentNode);
    const component: OpenComponent = { element, entry, node, growing: new Set() };
    const checks = this.#compileAttributes(component);
    this.#compileContent(component);
    if (checks) {
      node['@checks'] = lowerChecks(
        this.#read(element, checks),
        node.value,
        this.#context,
        checks.position,
      );
    }
    const found = checkComponent(node as A2uiComponentNode, surfaceCatalogId, catalogs.lookup);
    if (found) throw invalid(found.code, found.message, position);
    return id;
  }

  #claimId(element: MarkupElement): string {
    const { position } = element;
    let id = readName(element, 'id');
    if (id === undefined) {
      if (this.#isUpdate) {
        throw invalid(
          'MISSING_ID',
          `The element <${element.name}> needs an "id", because the surface may use a generated one.`,
          position,
        );
      }
      do id = `comp_${this.#nextId++}`; while (this.#givenIds.has(id));
    }
    if (!isValidUax31Identifier(id)) {
      throw invalid(
        'INVALID_ID',
        `The "id" of <${element.name}> may have letters, digits and "_" only.`,
        position,
      );
    }
    if (this.#ids.has(id)) {
      throw invalid('DUPLICATE_ID', `Two components have the ID "${id}".`, position);
    }
    this.#ids.add(id);
    return id;
  }

  #assign({ element, node }: OpenComponent, name: string, value: unknown, at: SourcePosition) {
    if (Object.hasOwn(node, name)) {
      throw invalid('DUPLICATE_PROPERTY', `<${element.name}> has "${name}" twice.`, at);
    }
    node[name] = value;
  }

  /** Compiles all attributes but `checks`. The rules may need a value that a script gives. */
  #compileAttributes(component: OpenComponent): MarkupAttribute | undefined {
    const { element, entry, node } = component;
    const { attributes, children } = element;
    const listPath = children.some(({ name, attributes }) =>
      name === 'template' && !attributes.has('path')
    );
    let checks: MarkupAttribute | undefined;
    for (const attribute of attributes.values()) {
      const { name, position } = attribute;
      if (RESERVED_ATTRIBUTES.has(name) || (name === 'path' && listPath)) continue;
      const property = this.#propertyOf(entry, name);
      if (property === undefined && name === 'checks') {
        checks = attribute;
        node['@checks'] = [];
      } else if (property === undefined && !ENVELOPE_ATTRIBUTES.has(name)) {
        throw invalid(
          'UNKNOWN_ATTRIBUTE',
          `<${element.name}> has no attribute "${name}".`,
          position,
        );
      } else {
        const target = property ?? ENVELOPE_ATTRIBUTES.get(name)!;
        this.#assign(
          component,
          target,
          this.#readProperty(component, attribute, property),
          position,
        );
      }
    }
    return checks;
  }

  /** Finds the property of an attribute. A component that declares nothing takes every one. */
  #propertyOf(entry: ComponentEntry, name: string): string | undefined {
    const isOpen = Object.keys(entry.properties).length === 0;
    if (!isOpen) return entry.attributes.get(name);
    const property = toCamel(name);
    const isEnvelope = name === 'checks' || ENVELOPE_ATTRIBUTES.has(name);
    return isEnvelope || property === 'component' || isForbiddenKey(property)
      ? undefined
      : property;
  }

  #read(element: MarkupElement, { name, value, position }: MarkupAttribute): Expression {
    if (value !== undefined) return readAttributeValue(value, position);
    throw invalid(
      'ATTRIBUTE',
      `The attribute "${name}" of <${element.name}> needs a value.`,
      position,
    );
  }

  #readProperty({ element, entry }: OpenComponent, attribute: MarkupAttribute, property?: string) {
    const schema = property === undefined || !Object.hasOwn(entry.properties, property)
      ? undefined
      : entry.properties[property];
    if (attribute.value === undefined && schema?.type === 'boolean') return true;
    const expression = this.#read(element, attribute);
    if (property === undefined && attribute.name === 'metadata' && !isData(expression)) {
      throw invalid(
        'METADATA',
        'The "metadata" of an element can hold data only.',
        attribute.position,
      );
    }
    const place = property === undefined ? {} : schema;
    return lowerValue(expression, place, this.#context, attribute.position);
  }

  #compileContent(component: OpenComponent): void {
    const { element } = component;
    for (const child of element.children) {
      if (child.name === 'script') this.#compileScript(component, child);
      else if (child.name === 'template') this.#compileTemplate(component, child);
      else if (isComponent(child)) this.#compileChild(component, child);
      else throw misplaced(child, 'in a component');
    }
  }

  #compileScript(component: OpenComponent, script: MarkupElement): void {
    const { element, entry } = component;
    const { target, value } = readScript(script, 'slot');
    const isOpen = Object.keys(entry.properties).length === 0;
    const isKnown = target !== undefined && target !== 'component' && target !== 'id' &&
      !target.startsWith('@') && !isForbiddenKey(target) &&
      (isOpen || Object.hasOwn(entry.properties, target));
    if (!isKnown) {
      throw invalid(
        'SLOT',
        `A <script> in <${element.name}> needs a "slot" with the name of a property.`,
        script.position,
      );
    }
    this.#assign(component, target, value, script.position);
  }

  /** Finds the property that a child goes to. */
  #childProperty({ element, entry }: OpenComponent, child: MarkupElement): string {
    const slot = readName(child, 'slot');
    const property = slot ?? entry.defaultChild;
    if (property !== undefined && entry.childProperties.includes(property)) return property;
    const problem = entry.childProperties.length === 0
      ? 'takes no elements'
      : `takes elements in the slots ${
        entry.childProperties.map((name) => `"${name}"`).join(', ')
      }`;
    throw invalid('SLOT', `<${element.name}> ${problem}.`, child.position);
  }

  #compileChild(component: OpenComponent, child: MarkupElement): void {
    const { element, entry, node, growing } = component;
    const property = this.#childProperty(component, child);
    if (entry.properties[property]!.kind === 'child') {
      if (Object.hasOwn(node, property)) {
        throw invalid(
          'SLOT',
          `<${element.name}> takes one element as "${property}".`,
          child.position,
        );
      }
      // The property has its place before the child is compiled, so its order is the one written.
      node[property] = '';
      node[property] = this.#compileComponent(child);
      return;
    }
    if (!growing.has(property)) {
      this.#assign(component, property, [], child.position);
      growing.add(property);
    }
    (node[property] as string[]).push(this.#compileComponent(child));
  }

  #compileTemplate(component: OpenComponent, template: MarkupElement): void {
    const { element, entry } = component;
    const { position } = template;
    assertAttributes(template, ['path', 'slot']);
    const property = this.#childProperty(component, template);
    if (entry.properties[property]!.kind !== 'childList') {
      throw invalid(
        'TEMPLATE',
        `"${property}" of <${element.name}> takes no <template>.`,
        position,
      );
    }
    const [item, extra] = template.children;
    if (!item || extra || !isComponent(item)) {
      throw invalid('TEMPLATE', 'A <template> holds exactly one component.', position);
    }
    const slot = item.attributes.get('slot');
    if (slot) {
      throw invalid('SLOT', 'The "slot" belongs to the <template>.', slot.position);
    }
    const attribute = template.attributes.get('path') ?? element.attributes.get('path');
    const binding = attribute &&
      lowerValue(this.#read(element, attribute), {}, this.#context, attribute.position);
    if (!isPathBinding(binding)) {
      throw invalid('TEMPLATE', 'A <template> needs a "path" such as "{$/items}".', position);
    }
    const list = { componentId: '', path: binding['@path'] };
    this.#assign(component, property, list, position);
    list.componentId = this.#compileComponent(item);
  }
}
