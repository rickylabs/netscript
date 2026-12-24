/**
 * Writes A2UI v1.0 messages as an Elemental document.
 *
 * @module
 */

import { BASIC_CATALOG_DEFINITION } from '../../domain/basic-catalog.ts';
import type { AgentToRendererMessage, CallRendererFunctionMessage } from '../../domain/messages.ts';
import { isMessageTooDeep, isRecord } from '../../domain/schema/guards.ts';
import type { A2uiCatalogDefinition, A2uiComponentNode } from '../../domain/types.ts';
import { isA2uiInferenceError } from '../../inference/domain/errors.ts';
import { invalid, unrepresentable } from '../domain/errors.ts';
import { CALL_TAG, DELETE_TAG, TAG_PREFIX, toCamel, toKebab } from '../domain/names.ts';
import {
  isCallName,
  writeAttribute,
  writeName,
  writePath,
  writeScript,
} from '../domain/notation.ts';
import {
  assertActiveCatalog,
  attributeOf,
  type ComponentEntry,
  type ElementalCatalogs,
  findElement,
  findFunction,
  indexCatalogs,
} from './catalog-index.ts';
import { RESERVED_ATTRIBUTES } from './compile-components.ts';
import { ARGUMENTS_SLOT, compileElemental, type CompileElementalOptions } from './compiler.ts';
import {
  resolveOwner,
  writeChecks,
  type WriteContext,
  writeProperty,
  writeValue,
} from './decompiler-values.ts';

/** Deepest component that is written inside another. The parser counts templates as levels too. */
const MAX_NESTED = 30;

/** Messages about one surface that one `<body>` can hold. */
interface SurfaceBlock {
  readonly kind: 'surface';
  readonly surfaceId: string;
  readonly catalogId?: string;
  readonly isCreate: boolean;
  readonly components: readonly A2uiComponentNode[];
  readonly dataModel?: Readonly<Record<string, unknown>>;
  readonly writes: { readonly path: string; readonly value: unknown }[];
}

type Block =
  | SurfaceBlock
  | { readonly kind: 'delete'; readonly surfaceId: string }
  | {
    readonly kind: 'call';
    readonly call: CallRendererFunctionMessage['callRendererFunction'];
  };

/** Groups messages. A write into the data model joins the `<body>` of its surface before it. */
function groupMessages(messages: readonly AgentToRendererMessage[]): readonly Block[] {
  const blocks: Block[] = [];
  const catalogIds = new Map<string, string>();
  const openUpdate = (surfaceId: string, components: readonly A2uiComponentNode[]) => {
    const catalogId = catalogIds.get(surfaceId);
    const block: SurfaceBlock = {
      kind: 'surface',
      surfaceId,
      ...(catalogId === undefined ? {} : { catalogId }),
      isCreate: false,
      components,
      writes: [],
    };
    blocks.push(block);
    return block;
  };
  for (const message of messages) {
    if ('createSurface' in message) {
      const { surfaceId, catalogId, components = [], dataModel, sendDataModel, metadata } =
        message.createSurface;
      if (sendDataModel) throw unrepresentable('A surface that sends its data model');
      if (metadata?.extensions !== undefined) throw unrepresentable('The metadata of a surface');
      if (catalogId !== undefined) catalogIds.set(surfaceId, catalogId);
      blocks.push({
        kind: 'surface',
        surfaceId,
        ...(catalogId === undefined ? {} : { catalogId }),
        isCreate: true,
        components,
        ...(dataModel === undefined ? {} : { dataModel }),
        writes: [],
      });
    } else if ('updateComponents' in message) {
      const { surfaceId, components } = message.updateComponents;
      if (components.length > 0) openUpdate(surfaceId, components);
    } else if ('updateDataModel' in message) {
      const { surfaceId, path = '/', value = null } = message.updateDataModel;
      const last = blocks.at(-1);
      const block = last?.kind === 'surface' && last.surfaceId === surfaceId
        ? last
        : openUpdate(surfaceId, []);
      block.writes.push({ path: path.startsWith('/') ? path : `/${path}`, value });
    } else if ('deleteSurface' in message) {
      const { surfaceId } = message.deleteSurface;
      catalogIds.delete(surfaceId);
      blocks.push({ kind: 'delete', surfaceId });
    } else if ('callRendererFunction' in message) {
      blocks.push({ kind: 'call', call: message.callRendererFunction });
    } else {
      throw unrepresentable('The answer of an agent function');
    }
  }
  return blocks;
}

/** Lists the IDs of the components that a property names. */
function referencesOf(value: unknown): readonly unknown[] {
  if (Array.isArray(value)) return value;
  return [isRecord(value) ? value.componentId : value];
}

/** Writes the components of one surface as nested elements. */
class ComponentWriter {
  readonly #context: WriteContext;
  readonly #nodes = new Map<string, A2uiComponentNode>();
  readonly #entries = new Map<string, ComponentEntry & { readonly isNamed: boolean }>();
  readonly #written = new Set<string>();

  constructor(context: WriteContext, components: readonly A2uiComponentNode[]) {
    this.#context = context;
    for (const node of components) {
      if (this.#nodes.has(node.id)) throw unrepresentable('A component that is given twice');
      this.#nodes.set(node.id, node);
      this.#entries.set(node.id, this.#entryOf(node));
    }
  }

  /** Writes every component once: the root, the ones that nobody names, and what is left. */
  write(): readonly string[] {
    const named = new Set<unknown>();
    for (const [id, { childProperties }] of this.#entries) {
      const node = this.#nodes.get(id)!;
      for (const property of childProperties) {
        referencesOf(node[property]).forEach((r) => named.add(r));
      }
    }
    const ids = [...this.#nodes.keys()];
    const first = ids.filter((id) => id === 'root' || !named.has(id));
    return [...first, ...ids].flatMap((id) =>
      this.#written.has(id) ? [] : this.#writeComponent(id, 1)
    );
  }

  #entryOf(node: A2uiComponentNode) {
    const { catalogs, surfaceCatalogId } = this.#context;
    const { component } = node;
    const tag = `${TAG_PREFIX}${toKebab(component)}`;
    return resolveOwner(
      `component "${component}"`,
      node['@catalogId'],
      this.#context,
      (catalogId) => {
        const entry = findElement(catalogs, surfaceCatalogId, tag, catalogId);
        return entry?.name === component || catalogId === undefined ? entry : undefined;
      },
    );
  }

  /** Tells whether all components that a property names can be written inside the element. */
  #canNest(references: readonly unknown[], level: number): boolean {
    return level < MAX_NESTED && references.length > 0 &&
      new Set(references).size === references.length &&
      references.every((id) =>
        typeof id === 'string' && id !== 'root' && this.#nodes.has(id) && !this.#written.has(id)
      );
  }

  #writeComponent(id: string, level: number, slot = ''): readonly string[] {
    const node = this.#nodes.get(id)!;
    const entry = this.#entries.get(id)!;
    this.#written.add(id);
    const tag = `${TAG_PREFIX}${toKebab(entry.name)}`;
    const start = `<${tag}${writeName('id', id)}${
      entry.isNamed ? writeName('catalog-id', entry.catalogId) : ''
    }${slot}`;
    const attributes: string[] = [];
    const content: string[] = [];
    for (const [name, value] of Object.entries(node)) {
      if (value === undefined || ['id', 'component', '@catalogId'].includes(name)) continue;
      if (name.startsWith('@')) attributes.push(this.#writeEnvelope(name, value, node, entry));
      else if (this.#writeChildren(name, value, entry, level, attributes, content)) continue;
      else this.#writeProperty(name, value, entry, attributes, content);
    }
    const opening = `${start}${attributes.join('')}`;
    if (content.length === 0) return [`${opening} />`];
    return [`${opening}>`, ...content.map((line) => `  ${line}`), `</${tag}>`];
  }

  #writeEnvelope(
    name: string,
    value: unknown,
    node: A2uiComponentNode,
    { properties }: ComponentEntry,
  ): string {
    const attribute = name.slice(1);
    if (
      !['checks', 'metadata', 'accessibility'].includes(attribute) ||
      (Object.hasOwn(properties, attribute) && properties[attribute]!.kind !== 'checks')
    ) throw unrepresentable(`"${name}" of the component "${node.component}"`);
    const expression = attribute === 'checks' && Array.isArray(value)
      ? writeChecks(value, node.value, this.#context)
      : writeValue(value, this.#context);
    return writeAttribute(attribute, { expression });
  }

  /** Writes the components of a property as elements. Returns `false` when it cannot. */
  #writeChildren(
    name: string,
    value: unknown,
    { properties, childProperties, defaultChild }: ComponentEntry,
    level: number,
    attributes: string[],
    content: string[],
  ): boolean {
    if (!childProperties.includes(name)) return false;
    const references = referencesOf(value);
    if (!this.#canNest(references, level)) return false;
    const slot = name === defaultChild ? '' : writeName('slot', name);
    if (!isRecord(value)) {
      // Claimed first, so that a child cannot take one of its siblings as its own child.
      references.forEach((id) => this.#written.add(id as string));
      for (const id of references) {
        content.push(...this.#writeComponent(id as string, level + 1, slot));
      }
      return true;
    }
    const path = typeof value.path === 'string' ? writePath(value.path) : undefined;
    if (path === undefined || Object.keys(value).length !== 2) return false;
    const list = writeAttribute('path', { expression: path });
    // The attribute belongs to the list, unless the component has another use for it.
    const isShort = !Object.hasOwn(properties, 'path') && childProperties.length === 1;
    if (isShort) attributes.push(list);
    content.push(
      `<template${isShort ? '' : list}${slot}>`,
      ...this.#writeComponent(value.componentId as string, level + 1).map((line) => `  ${line}`),
      '</template>',
    );
    return true;
  }

  #writeProperty(
    name: string,
    value: unknown,
    entry: ComponentEntry,
    attributes: string[],
    content: string[],
  ): void {
    const isOpen = Object.keys(entry.properties).length === 0;
    const declared = Object.hasOwn(entry.properties, name) ? entry.properties[name] : undefined;
    if (!isOpen && !declared) {
      throw invalid(
        'A2UI_UNKNOWN_PROPERTY',
        `The component "${entry.name}" does not declare the property "${name}".`,
      );
    }
    const attribute = isOpen ? openAttribute(name) : attributeOf(entry, name);
    if (attribute === undefined || RESERVED_ATTRIBUTES.has(attribute)) {
      content.push(writeScript(value, writeName('slot', name), ''));
      return;
    }
    attributes.push(writeAttribute(attribute, writeProperty(value, declared, this.#context)));
  }
}

/** Finds the attribute of a property that no catalog declares. */
function openAttribute(property: string): string | undefined {
  const attribute = toKebab(property);
  const isTaken = ['checks', 'metadata', 'accessibility', 'path'].includes(attribute);
  return isCallName(property) && !isTaken && toCamel(attribute) === property
    ? attribute
    : undefined;
}

function writeSurface(block: SurfaceBlock, catalogs: ElementalCatalogs): readonly string[] {
  const { surfaceId, isCreate, components, dataModel, writes } = block;
  const { defaultCatalogId, elements } = catalogs;
  if (block.catalogId !== undefined) assertActiveCatalog(catalogs, block.catalogId);
  if (isCreate && components.length > 0 && !components.some(({ id }) => id === 'root')) {
    throw unrepresentable('A new surface with components and without a root');
  }
  const impliedCatalogId = block.catalogId ??
    (isCreate || elements.size === 1 ? defaultCatalogId : undefined);
  const surfaceCatalogId = isCreate ? block.catalogId ?? defaultCatalogId : defaultCatalogId;
  const context: WriteContext = {
    catalogs,
    surfaceCatalogId,
    ...(impliedCatalogId === undefined ? {} : { impliedCatalogId }),
  };
  // Without components, the link is what tells a new surface from a change of its data.
  const isLinked = isCreate && (surfaceCatalogId !== defaultCatalogId || components.length === 0);
  const lines = [
    ...(isLinked ? [`<link rel="catalog"${writeName('href', surfaceCatalogId)} />`] : []),
    ...(dataModel === undefined ? [] : [writeScript(dataModel, '', '')]),
    ...new ComponentWriter(context, components).write(),
    ...writes.map(({ path, value }, index) => {
      const isWhole = !isCreate && path === '/' &&
        !writes.slice(0, index).some((w) => w.path === '/');
      return writeScript(value, isWhole ? '' : writeName('path', path), '');
    }),
  ];
  return [
    `<body${writeName('id', surfaceId)}${isCreate ? '' : ' update'}>`,
    ...lines.map((line) => `  ${line}`),
    '</body>',
  ];
}

function writeRendererCall(
  { surfaceId, functionCallId, callFunction }: CallRendererFunctionMessage['callRendererFunction'],
  catalogs: ElementalCatalogs,
  defaultCallId: string,
): readonly string[] {
  if (surfaceId !== undefined) throw unrepresentable('A call that names a surface');
  const { '@call': name, args = {}, catalogId } = callFunction;
  assertActiveCatalog(catalogs, catalogId);
  const context: WriteContext = {
    catalogs,
    surfaceCatalogId: catalogId,
    impliedCatalogId: catalogId,
  };
  const { isNamed } = resolveOwner(
    `function "${name}"`,
    catalogId,
    { ...context, surfaceCatalogId: catalogs.defaultCatalogId },
    (id) => findFunction(catalogs, catalogs.defaultCatalogId, name, id),
  );
  const start = `<${CALL_TAG}${
    functionCallId === defaultCallId ? '' : writeName('id', functionCallId)
  }${writeName('name', name)}${isNamed ? writeName('catalog-id', catalogId) : ''}`;
  const entries = Object.entries(args).filter(([, value]) => value !== undefined);
  const hasAttributes = entries.every(([key]) =>
    isCallName(key) && toCamel(toKebab(key)) === key && !['id', 'name'].includes(key) &&
    key !== 'catalogId'
  );
  if (hasAttributes) {
    const written = entries.map(([key, value]) =>
      writeAttribute(toKebab(key), writeProperty(value, undefined, context))
    );
    return [`${start}${written.join('')} />`];
  }
  return [
    `${start}>`,
    writeScript(args, writeName('slot', ARGUMENTS_SLOT), '  '),
    `</${CALL_TAG}>`,
  ];
}

/** Limits of the compiler. Messages can be larger than anything that a document may stand for. */
const LIMIT_CODES: ReadonlySet<string> = new Set([
  'A2UI_ELEMENTAL_TOO_DEEP',
  'A2UI_ELEMENTAL_TOO_MANY',
  'A2UI_ELEMENTAL_TOO_LONG',
  'A2UI_ELEMENTAL_EXPANSION_EXCEEDED',
]);

const TOO_LARGE = 'A message of this size or depth';

/** Rejects a document that no compiler reads. Messages that break another rule keep theirs. */
function assertWithinLimits(compile: () => unknown): void {
  try {
    compile();
  } catch (error) {
    if (!isA2uiInferenceError(error) || !LIMIT_CODES.has(error.code)) return;
    throw unrepresentable(TOO_LARGE);
  }
}

/**
 * Writes A2UI messages as an Elemental document that compiles back to messages with the same effect.
 *
 * A component stands inside the one that names it. The order of the components can therefore change,
 * which has no meaning in A2UI.
 *
 * @experimental It follows a proposal for A2UI. A release may change or remove it.
 * @param messages Messages to write.
 * @param catalogs Catalogs that the messages use.
 * @param options The options of the compiler that will read the document.
 * @throws {A2uiElementalError} When a message uses something that Elemental has no notation for, such
 * as `sendDataModel`, names something that no catalog declares, or goes past a limit of the compiler.
 * @example Write a surface
 * ```ts
 * import { compileElemental, decompileToElemental } from '@netscript/ai/a2ui/elemental';
 *
 * const messages = compileElemental('<body id="note"><ui-text id="root" text="Saved" /></body>');
 * decompileToElemental(messages).startsWith('<body id="note">'); // true
 * ```
 */
export function decompileToElemental(
  messages: readonly AgentToRendererMessage[],
  catalogs: readonly A2uiCatalogDefinition[] = [BASIC_CATALOG_DEFINITION],
  options: CompileElementalOptions = {},
): string {
  if (messages.some(isMessageTooDeep)) throw unrepresentable(TOO_LARGE);
  const index = indexCatalogs(catalogs, options.defaultCatalogId);
  let calls = 0;
  const source = groupMessages(messages).flatMap((block): readonly string[] => {
    switch (block.kind) {
      case 'surface':
        return writeSurface(block, index);
      case 'delete':
        return [`<${DELETE_TAG}${writeName('surface-id', block.surfaceId)} />`];
      case 'call':
        calls++;
        return writeRendererCall(
          block.call,
          index,
          `${options.functionCallIdPrefix ?? 'call'}_${calls}`,
        );
    }
  }).join('\n');
  assertWithinLimits(() => compileElemental(source, catalogs, options));
  return source;
}
