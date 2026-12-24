/**
 * Writes A2UI v1.0 messages as Express that compiles back to the same surfaces.
 *
 * @module
 */

import { BASIC_CATALOG_DEFINITION } from '../../domain/basic-catalog.ts';
import type { AgentToRendererMessage, CallRendererFunctionMessage } from '../../domain/messages.ts';
import { isMessageTooDeep, isRecord } from '../../domain/schema/guards.ts';
import {
  type A2uiCatalogDefinition,
  type A2uiComponentNode,
  type A2uiComponentSchema,
  isValidUax31Identifier,
} from '../../domain/types.ts';
import { isA2uiInferenceError } from '../../inference/domain/errors.ts';
import { ExpressCatalogError, ExpressValidationError } from '../domain/errors.ts';
import {
  isExpressName,
  TOO_LARGE,
  unrepresentable,
  writeExpressPath,
  writeExpressString,
} from '../domain/notation.ts';
import {
  buildExpressCatalogIndex,
  type ExpressCatalogIndex,
  resolveCatalogComponent,
} from './compiler-catalog.ts';
import { compileExpress, type CompileExpressOptions } from './compiler.ts';
import { type DecompileBlock, groupMessages, type SurfaceBlock } from '../domain/message-blocks.ts';
import {
  hasOnly,
  resolveOwner,
  writeArguments,
  writeCall,
  writeCheckRule,
  type WriteContext,
  writeData,
  writeProperty,
} from './decompiler-values.ts';

/** Calls that have a meaning of their own as a statement. */
const STATEMENT_NAMES: ReadonlySet<string> = new Set(['surface', 'deleteSurface']);

const ENVELOPE_NAMES: ReadonlySet<string> = new Set([
  'accessibility',
  'catalogId',
  'checks',
  'metadata',
]);

/** Values of a component that are no properties. */
interface NodeEnvelope {
  readonly checks?: unknown;
  readonly metadata?: unknown;
  readonly accessibility?: unknown;
}

/** Names every component. An ID that is a reserved word gets a name of its own. */
function assignNames(components: readonly A2uiComponentNode[]): ReadonlyMap<string, string> {
  const names = new Map<string, string>();
  for (const { id } of components) {
    if (!isValidUax31Identifier(id)) {
      throw new ExpressValidationError(`Component id "${id}" is not a valid UAX 31 identifier.`);
    }
    if (isExpressName(id)) names.set(id, id);
  }
  const taken = new Set(names.values());
  for (const { id } of components) {
    if (names.has(id)) continue;
    let name = `_${id}`;
    while (taken.has(name)) name = `_${name}`;
    names.set(id, name);
    taken.add(name);
  }
  return names;
}

/** Names that an argument of a component has for itself, so no undeclared property can use them. */
const RESERVED_NAMES: ReadonlySet<string> = new Set([
  'accessibility',
  'catalogId',
  'checks',
  'extensions',
]);

/**
 * Tells whether a value under a bare name belongs to the envelope.
 *
 * Messages from before the `@` prefix used these names. A component that declares no properties can
 * have an ordinary property of the same name, so the value has to look like the envelope.
 */
function isEarlierEnvelope(name: string, value: unknown, isOpen: boolean): boolean {
  switch (name) {
    case 'catalogId':
      return typeof value === 'string';
    case 'checks':
      return Array.isArray(value) && (value.length > 0 || !isOpen);
    case 'accessibility':
      return isRecord(value) && (!isOpen ||
        (Object.keys(value).length > 0 &&
          hasOnly(value, 'label', 'description', 'live', 'hidden')));
    case 'metadata':
      return isRecord(value) && isRecord(value.extensions) && hasOnly(value, 'extensions');
    default:
      return false;
  }
}

/** Splits the envelope from the properties. */
function readNodeEnvelope(node: A2uiComponentNode, schema: A2uiComponentSchema): {
  readonly envelope: NodeEnvelope;
  readonly properties: Readonly<Record<string, unknown>>;
} {
  const declared = schema.properties ?? {};
  const isOpen = Object.keys(declared).length === 0;
  const envelope: Record<string, unknown> = {};
  const properties: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === 'id' || key === 'component' || value === undefined) continue;
    const name = key.replace(/^@/, '');
    if (Object.hasOwn(declared, key) && declared[key]!.kind !== 'checks') {
      properties[key] = value;
    } else if (
      key === name
        ? !Object.hasOwn(node, `@${name}`) && isEarlierEnvelope(name, value, isOpen)
        : ENVELOPE_NAMES.has(name)
    ) {
      envelope[name] = value;
    } else if (key === name && isOpen) {
      if (RESERVED_NAMES.has(name)) {
        throw unrepresentable(`The property "${name}" of component "${node.component}"`);
      }
      properties[key] = value;
    } else {
      throw new ExpressValidationError(
        `Property "${key}" is not a valid property of component "${node.component}".`,
        { code: 'A2UI_EXPRESS_UNKNOWN_PROPERTY' },
      );
    }
  }
  return { envelope, properties };
}

/** Returns the catalog that a component names, also under the bare key of earlier messages. */
function namedCatalog(node: A2uiComponentNode, { index, impliedCatalogId }: WriteContext) {
  if (node['@catalogId'] !== undefined) return node['@catalogId'];
  if (typeof node.catalogId !== 'string') return undefined;
  const active = impliedCatalogId ?? index.defaultCatalogId;
  const home = resolveCatalogComponent(index, active, node.component)?.schema.properties ?? {};
  return Object.hasOwn(home, 'catalogId') ? undefined : node.catalogId;
}

function writeEnvelope(
  { metadata, accessibility }: NodeEnvelope,
  declared: Readonly<Record<string, unknown>>,
  owner: string,
  context: WriteContext,
): readonly string[] {
  const args: string[] = [];
  const push = (name: string, text: string): void => {
    if (Object.hasOwn(declared, name)) {
      throw unrepresentable(`"@${name}" next to the property "${name}" of ${owner}`);
    }
    args.push(`${name}=${text}`);
  };
  if (metadata !== undefined) {
    const extensions = isRecord(metadata) && hasOnly(metadata, 'extensions')
      ? metadata.extensions
      : undefined;
    if (!isRecord(extensions)) throw unrepresentable(`The metadata of ${owner}`);
    push('extensions', writeData(extensions));
  }
  if (accessibility !== undefined) {
    push('accessibility', writeProperty(accessibility, undefined, context));
  }
  return args;
}

function writeComponent(node: A2uiComponentNode, context: WriteContext): string {
  const { id, component } = node;
  const owner = `component "${component}"`;
  if (!isExpressName(component)) throw unrepresentable(`The name of ${owner}`);
  const { schema, catalogId, isNamed } = resolveOwner(
    component,
    namedCatalog(node, context),
    context,
    resolveCatalogComponent,
    'component',
  );
  const declared = schema.properties ?? {};
  const { envelope, properties } = readNodeEnvelope(node, schema);
  const order = Object.keys(declared).filter((name) => declared[name]!.kind !== 'checks');
  const { checks: rules = [] } = envelope;
  if (!Array.isArray(rules)) throw unrepresentable(`The checks of ${owner}`);
  const checks = rules.map((rule) => writeCheckRule(rule, node.value, context));
  const name = context.names.get(id)!;
  const args = [
    ...writeArguments(
      properties,
      order,
      owner,
      (key, value) => writeProperty(value, declared[key], context),
    ),
    ...(checks.length > 1 ? [`[${checks.join(', ')}]`] : checks),
    ...(isNamed ? [`catalogId=${writeExpressString(catalogId)}`] : []),
    ...(name !== id ? [`id=${writeExpressString(id)}`] : []),
    ...writeEnvelope(envelope, declared, owner, context),
  ];
  return `${name} = ${component}(${args.join(', ')})`;
}

function writeSurface(block: SurfaceBlock, index: ExpressCatalogIndex): readonly string[] {
  const { surfaceId, isCreate, sendDataModel, extensions, components, data } = block;
  const { defaultCatalogId, byId } = index;
  if (block.catalogId !== undefined && !byId.has(block.catalogId)) {
    throw new ExpressCatalogError(`Unknown catalogId "${block.catalogId}".`);
  }
  const catalogId = block.catalogId ?? (isCreate || byId.size === 1 ? defaultCatalogId : undefined);
  const hasRoot = components.some(({ id }) => id === 'root');
  // The line must say what the compiler cannot see: another catalog, or a surface without a root.
  const namesCatalog = catalogId !== undefined &&
    (catalogId !== defaultCatalogId ||
      (isCreate ? !hasRoot && sendDataModel === undefined : byId.size > 1));
  const header = [
    writeExpressString(surfaceId),
    ...(namesCatalog ? [`catalogId=${writeExpressString(catalogId)}`] : []),
    ...(sendDataModel !== undefined ? [`sendDataModel=${sendDataModel}`] : []),
    ...(extensions !== undefined ? [`extensions=${writeData(extensions)}`] : []),
    ...(!isCreate && (hasRoot || namesCatalog) ? ['update=true'] : []),
  ];
  const context: WriteContext = {
    index,
    activeCatalogId: catalogId ?? defaultCatalogId,
    ...(catalogId !== undefined ? { impliedCatalogId: catalogId } : {}),
    names: assignNames(components),
    allowsOutsideNames: !isCreate || !hasRoot,
  };
  return [
    `surface(${header.join(', ')})`,
    ...components.map((node) => writeComponent(node, context)),
    ...data.map(({ path, value }) => {
      const target = writeExpressPath(path);
      if (target === undefined) throw unrepresentable(`The data path "${path}"`);
      return `${target} = ${writeData(value)}`;
    }),
  ];
}

function writeRendererCall(
  { surfaceId, functionCallId, callFunction }: CallRendererFunctionMessage['callRendererFunction'],
  index: ExpressCatalogIndex,
  activeCatalogId: string,
  defaultCallId: string,
): string {
  if (surfaceId !== undefined) throw unrepresentable('A call that names a surface');
  // A call inside another belongs to the catalog of the outer one.
  const context: WriteContext = {
    index,
    activeCatalogId,
    impliedCatalogId: callFunction.catalogId ?? activeCatalogId,
    names: new Map(),
    allowsOutsideNames: false,
  };
  const name = callFunction['@call'];
  if (name.startsWith('@') || STATEMENT_NAMES.has(name)) {
    throw unrepresentable(`A statement that calls "${name}"`);
  }
  return writeCall(
    callFunction,
    context,
    functionCallId === defaultCallId
      ? []
      : [`functionCallId=${writeExpressString(functionCallId)}`],
  );
}

/** Limits of the compiler. Messages can be larger than anything that a source may stand for. */
const LIMIT_CODES: ReadonlySet<string> = new Set([
  'A2UI_EXPRESS_DEPTH_EXCEEDED',
  'A2UI_EXPRESS_EXPANSION_EXCEEDED',
]);

/** Rejects a source that no compiler reads. Messages that break another rule keep their source. */
function assertWithinLimits(compile: () => unknown): void {
  try {
    compile();
  } catch (error) {
    if (!isA2uiInferenceError(error) || !LIMIT_CODES.has(error.code)) return;
    throw unrepresentable(TOO_LARGE);
  }
}

/**
 * Decompile A2UI v1.0 {@link AgentToRendererMessage}s into Express source.
 *
 * The source compiles back to messages with the same effect. Messages about one surface that follow
 * each other become one scope. Unknown catalogs, components and functions, and messages that Express
 * has no notation for, throw an {@link ExpressCatalogError} or an {@link ExpressValidationError}. So
 * do messages that go past a limit of the compiler.
 *
 * @param messages Messages to write.
 * @param catalogs Catalogs that the messages use.
 * @param options The options of the compiler that will read the source.
 */
export function decompileToExpress(
  messages: readonly AgentToRendererMessage[],
  catalogs: readonly A2uiCatalogDefinition[] = [BASIC_CATALOG_DEFINITION],
  options: CompileExpressOptions = {},
): string {
  if (messages.some(isMessageTooDeep)) throw unrepresentable(TOO_LARGE);
  const index = buildExpressCatalogIndex(catalogs, options.defaultCatalogId);
  const blocks = groupMessages(messages);
  const catalogOf = (block: DecompileBlock | undefined): string =>
    (block?.kind === 'surface' ? block.catalogId : undefined) ?? index.defaultCatalogId;
  // A call before the first surface() line belongs to the scope of that line.
  let activeCatalogId = catalogOf(blocks.find((block) => block.kind === 'surface'));
  let calls = 0;
  const source = blocks.flatMap((block): readonly string[] => {
    switch (block.kind) {
      case 'surface':
        activeCatalogId = catalogOf(block);
        return writeSurface(block, index);
      case 'delete':
        return [`deleteSurface(${writeExpressString(block.surfaceId)})`];
      case 'call':
        calls++;
        return [
          writeRendererCall(
            block.call,
            index,
            activeCatalogId,
            `${options.functionCallIdPrefix ?? 'fc'}-${calls}`,
          ),
        ];
    }
  }).join('\n');
  assertWithinLimits(() => compileExpress(source, catalogs, options));
  return source;
}
