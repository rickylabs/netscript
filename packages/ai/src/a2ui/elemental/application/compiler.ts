/**
 * Compiles A2UI Elemental into A2UI v1.0 messages and checks them against the active catalogs.
 *
 * @module
 */

import { checkRendererCall, findCatalogViolation } from '../../application/catalog-check.ts';
import { declaredArguments } from '../../application/catalog-values.ts';
import { describeIssue, safeName } from '../../domain/schema/safe-text.ts';
import { parseAgentToRendererMessage } from '../../domain/agent-message-schema.ts';
import { BASIC_CATALOG_DEFINITION } from '../../domain/basic-catalog.ts';
import type { AgentToRendererMessage } from '../../domain/messages.ts';
import { isRecord } from '../../domain/schema/guards.ts';
import { A2UI_PROTOCOL_VERSION, type A2uiCatalogDefinition } from '../../domain/types.ts';
import { stripBlockTags } from '../../inference/domain/format.ts';
import { SizeBudget } from '../../inference/domain/size-budget.ts';
import { invalid, isForbiddenKey, type SourcePosition, unreadable } from '../domain/errors.ts';
import { readAttributeValue } from '../domain/expression.ts';
import { type MarkupElement, parseMarkup } from '../domain/markup.ts';
import { CALL_TAG, DELETE_TAG, toCamel, toKebab } from '../domain/names.ts';
import {
  assertActiveCatalog,
  type ElementalCatalogs,
  findFunction,
  indexCatalogs,
} from './catalog-index.ts';
import { assertAttributes, ComponentCompiler, misplaced, readName } from './compile-components.ts';
import { readScript } from './json-script.ts';
import { type LowerContext, lowerValue } from './lower-values.ts';

/**
 * Options of {@link compileElemental}.
 *
 * @experimental A release may change or remove it.
 */
export interface CompileElementalOptions {
  /** Surface of a `<body>` without an `id`. The default is `default`. */
  readonly defaultSurfaceId?: string;
  /** Catalog of a surface that names none. The default is the first catalog. */
  readonly defaultCatalogId?: string;
  /** Start of the ID that a `<ui-call-function>` without an `id` gets. The default is `call`. */
  readonly functionCallIdPrefix?: string;
}

/** Slot of a script that holds all arguments of a call. */
export const ARGUMENTS_SLOT = 'args';

const version = A2UI_PROTOCOL_VERSION;

/** The parts of a `<body>`. */
interface BodyParts {
  readonly catalogId?: string;
  readonly components: readonly MarkupElement[];
  /** Data scripts in the order of the document. One without a path holds the whole model. */
  readonly data: readonly {
    readonly path?: string;
    readonly value: unknown;
    readonly element: MarkupElement;
  }[];
}

function readLink(link: MarkupElement, isFirst: boolean, catalogs: ElementalCatalogs): string {
  assertAttributes(link, ['rel', 'href']);
  if (link.attributes.get('rel')?.value !== 'catalog') {
    throw invalid('LINK', 'A <link> has to have rel="catalog".', link.position);
  }
  if (!isFirst) throw invalid('LINK', 'The <link> has to be first in its <body>.', link.position);
  const catalogId = readName(link, 'href');
  if (catalogId === undefined) {
    throw invalid('LINK', 'A <link> needs the ID of a catalog as its "href".', link.position);
  }
  assertActiveCatalog(catalogs, catalogId, link.position);
  return catalogId;
}

function readBody(body: MarkupElement, isUpdate: boolean, catalogs: ElementalCatalogs): BodyParts {
  let catalogId: string | undefined;
  const components: MarkupElement[] = [];
  const data: BodyParts['data'][number][] = [];
  body.children.forEach((element, index) => {
    if (element.name === 'link') {
      if (isUpdate) {
        throw invalid(
          'LINK',
          'An update cannot change the catalog of a surface.',
          element.position,
        );
      }
      catalogId = readLink(element, index === 0, catalogs);
    } else if (element.name === 'script') {
      const { target: path, value } = readScript(element, 'path');
      if (path !== undefined && !path.startsWith('/')) {
        throw invalid('SCRIPT', 'The "path" of a <script> starts with "/".', element.position);
      }
      if (path === undefined && data.some((script) => script.path === undefined)) {
        throw invalid(
          'SCRIPT',
          'Only one <script> can hold the whole data model.',
          element.position,
        );
      }
      data.push({ ...(path === undefined ? {} : { path }), value, element });
    } else components.push(element);
  });
  return { ...(catalogId === undefined ? {} : { catalogId }), components, data };
}

function compileBody(
  body: MarkupElement,
  catalogs: ElementalCatalogs,
  options: CompileElementalOptions,
  budget: LowerContext['budget'],
): readonly AgentToRendererMessage[] {
  assertAttributes(body, ['id', 'update']);
  const surfaceId = readName(body, 'id') ?? options.defaultSurfaceId ?? 'default';
  const update = body.attributes.get('update');
  if (update?.value !== undefined) {
    throw invalid('ATTRIBUTE', 'The attribute "update" takes no value.', update.position);
  }
  const isUpdate = update !== undefined;
  const { catalogId, components: elements, data } = readBody(body, isUpdate, catalogs);
  const context: LowerContext = {
    catalogs,
    surfaceCatalogId: catalogId ?? catalogs.defaultCatalogId,
    namesEveryCatalog: isUpdate && catalogs.elements.size > 1,
    budget,
  };
  const compiler = new ComponentCompiler(context, elements, isUpdate);
  for (const element of elements) compiler.compile(element);
  const { components } = compiler;
  for (const { path = '/', value, element } of data) {
    if (path === '/' && value !== null) assertDataModel(value, element);
  }
  const writes = (scripts: BodyParts['data']): readonly AgentToRendererMessage[] =>
    scripts.map(({ path = '/', value }) => ({
      version,
      updateDataModel: { surfaceId, path, value },
    }));

  // Data alone changes a surface. A catalog says that the surface is new.
  if (isUpdate || (components.length === 0 && catalogId === undefined)) {
    if (components.length === 0 && data.length === 0) {
      throw invalid('EMPTY', 'A <body> needs a component or a data script.', body.position);
    }
    return [
      ...(components.length > 0 ? [{ version, updateComponents: { surfaceId, components } }] : []),
      ...writes(data),
    ];
  }
  if (components.length > 0 && !components.some(({ id }) => id === 'root')) {
    throw invalid('NO_ROOT', 'A new surface needs a component with id="root".', body.position);
  }
  const model = data.find(({ path }) => path === undefined);
  if (model) assertDataModel(model.value, model.element);
  return [
    {
      version,
      createSurface: {
        surfaceId,
        catalogId: context.surfaceCatalogId,
        ...(components.length > 0 ? { components } : {}),
        ...(model ? { dataModel: model.value as Readonly<Record<string, unknown>> } : {}),
      },
    },
    ...writes(data.filter((script) => script !== model)),
  ];
}

function assertDataModel(value: unknown, { position }: MarkupElement): void {
  if (!isRecord(value)) {
    throw invalid('SCRIPT', 'The data model of a surface has to be a map.', position);
  }
}

function compileDelete(element: MarkupElement): AgentToRendererMessage {
  // Upstream also gives this element an `id`. A message has no place for it.
  assertAttributes(element, ['id', 'surface-id']);
  const surfaceId = readName(element, 'surface-id');
  if (surfaceId === undefined || element.children.length > 0) {
    throw invalid(
      'DELETE',
      `<${DELETE_TAG}> needs a "surface-id" and has no content.`,
      element.position,
    );
  }
  return { version, deleteSurface: { surfaceId } };
}

function compileCall(
  element: MarkupElement,
  catalogs: ElementalCatalogs,
  defaultCallId: string,
  budget: LowerContext['budget'],
): AgentToRendererMessage {
  const { position } = element;
  const name = readName(element, 'name');
  if (name === undefined) {
    throw invalid('CALL', `<${CALL_TAG}> needs the "name" of a function.`, position);
  }
  const namedCatalogId = readName(element, 'catalog-id');
  if (namedCatalogId !== undefined) assertActiveCatalog(catalogs, namedCatalogId, position);
  const entry = findFunction(catalogs, catalogs.defaultCatalogId, name, namedCatalogId);
  if (!entry) {
    throw invalid(
      'UNKNOWN_FUNCTION',
      `No active catalog declares the function "${safeName(name)}".`,
      position,
    );
  }
  // A call inside an argument belongs to the catalog of the call around it.
  const context: LowerContext = {
    catalogs,
    surfaceCatalogId: entry.catalogId,
    namesEveryCatalog: false,
    budget,
  };
  const names = new Map(
    [...declaredArguments(entry.schema) ?? []].map((key) => [toKebab(key), key]),
  );
  const args: Record<string, unknown> = {};
  const assign = (key: string, value: unknown): void => {
    if (isForbiddenKey(key)) throw invalid('ARGUMENTS', 'An argument is not allowed.', position);
    if (Object.hasOwn(args, key)) {
      throw invalid('ARGUMENTS', `The argument "${safeName(key)}" is given twice.`, position);
    }
    args[key] = value;
  };
  for (const attribute of element.attributes.values()) {
    if (['id', 'name', 'catalog-id'].includes(attribute.name)) continue;
    if (attribute.value === undefined) {
      throw invalid(
        'ATTRIBUTE',
        `The attribute "${attribute.name}" of <${CALL_TAG}> needs a value.`,
        attribute.position,
      );
    }
    const expression = readAttributeValue(attribute.value, attribute.position);
    const key = names.get(attribute.name) ?? toCamel(attribute.name);
    assign(key, lowerValue(expression, {}, context, attribute.position));
  }
  for (const child of element.children) {
    if (child.name !== 'script') throw misplaced(child, `in <${CALL_TAG}>`);
    const { target, value } = readScript(child, 'slot');
    if (target === undefined || (target === ARGUMENTS_SLOT && !isRecord(value))) {
      throw invalid(
        'SLOT',
        `A <script> in <${CALL_TAG}> needs a "slot": "${ARGUMENTS_SLOT}" for a map of arguments, or the name of one.`,
        child.position,
      );
    }
    if (target !== ARGUMENTS_SLOT) assign(target, value);
    else for (const [key, entry] of Object.entries(value as object)) assign(key, entry);
  }
  const callRendererFunction = {
    functionCallId: readName(element, 'id') ?? defaultCallId,
    callFunction: {
      '@call': name,
      ...(Object.keys(args).length > 0 ? { args } : {}),
      catalogId: entry.catalogId,
    },
  };
  const found = checkRendererCall(callRendererFunction, catalogs.lookup);
  if (found) throw invalid(found.code, found.message, position);
  return { version, callRendererFunction };
}

function compileDocument(
  source: string,
  catalogs: ElementalCatalogs,
  options: CompileElementalOptions,
  budget: LowerContext['budget'],
): readonly AgentToRendererMessage[] {
  let calls = 0;
  return parseMarkup(source).flatMap((element): readonly AgentToRendererMessage[] => {
    switch (element.name) {
      case 'body':
        return compileBody(element, catalogs, options, budget);
      case DELETE_TAG:
        return [compileDelete(element)];
      case CALL_TAG:
        calls++;
        return [
          compileCall(
            element,
            catalogs,
            `${options.functionCallIdPrefix ?? 'call'}_${calls}`,
            budget,
          ),
        ];
      default:
        throw misplaced(element, 'at the top of a document');
    }
  });
}

/**
 * Compiles an Elemental document into checked A2UI messages.
 *
 * The parser is strict: an unclosed or crossed element, text between elements, a script that is not
 * JSON, and every name that no catalog declares are errors. Nothing is repaired.
 *
 * @experimental It follows a proposal for A2UI. A release may change or remove it.
 * @param source The document. The `<a2ui>` tags around it are optional.
 * @param catalogs Active catalogs. The first one is the default.
 * @throws {A2uiElementalError} When the document or its values are invalid.
 * @example Compile a surface
 * ```ts
 * import { compileElemental } from '@netscript/ai/a2ui/elemental';
 *
 * const messages = compileElemental(`
 *   <body id="profile">
 *     <ui-card id="root">
 *       <ui-text text="{$/user/name}" />
 *     </ui-card>
 *   </body>
 * `);
 * messages.length; // 1
 * ```
 */
export function compileElemental(
  source: string,
  catalogs: readonly A2uiCatalogDefinition[] = [BASIC_CATALOG_DEFINITION],
  options: CompileElementalOptions = {},
): readonly AgentToRendererMessage[] {
  const index = indexCatalogs(catalogs, options.defaultCatalogId);
  const budget = new SizeBudget<SourcePosition>(
    source.length,
    (message, position) => invalid('EXPANSION_EXCEEDED', message, position),
  );
  const messages = compileDocument(stripBlockTags(source), index, options, budget);
  if (messages.length === 0) throw unreadable('EMPTY', 'The document has no elements.');
  budget.assertFits(messages);
  for (const message of messages) {
    const parsed = parseAgentToRendererMessage(message);
    if (!parsed.ok) {
      throw invalid(
        'INVALID_MESSAGE',
        `The document gives an invalid message: ${describeIssue(parsed.issues)}`,
      );
    }
  }
  const violation = findCatalogViolation(messages, catalogs);
  if (violation) throw invalid(violation.code, violation.message);
  return messages;
}
