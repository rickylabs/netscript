/**
 * Writes the values of A2UI messages as Elemental expressions.
 *
 * @module
 */

import {
  declaredArguments,
  defaultCheckMessage,
  takesComponentValue,
} from '../../application/catalog-values.ts';
import { isRecord } from '../../domain/schema/guards.ts';
import { A2uiElementalError, invalid, isForbiddenKey, unrepresentable } from '../domain/errors.ts';
import {
  type AttributeSource,
  isCallName,
  writeMap,
  writeNumber,
  writePath,
  writeText,
} from '../domain/notation.ts';
import {
  type ElementalCatalogs,
  findFunction,
  type FunctionEntry,
  itemSchema,
  type PropertySchema,
} from './catalog-index.ts';
import { EVENT_NAME } from './lower-values.ts';

/** What a writer needs to know about the surface of a value. */
export interface WriteContext {
  readonly catalogs: ElementalCatalogs;
  /** Catalog in which the compiler looks a name up first. */
  readonly surfaceCatalogId: string;
  /** Catalog of a component or call that names none. Nothing when the messages do not say. */
  readonly impliedCatalogId?: string;
}

type Data = Readonly<Record<string, unknown>>;

/** An entry of a catalog, and whether the document has to name the catalog. */
export type Owner<Entry> = Entry & { readonly isNamed: boolean };

/**
 * Finds the catalog that a component or a function belongs to.
 *
 * @param find Looks the name up: in one catalog, or in the order of the compiler.
 */
export function resolveOwner<Entry extends { readonly catalogId: string }>(
  label: string,
  namedCatalogId: string | undefined,
  { catalogs, impliedCatalogId }: WriteContext,
  find: (catalogId?: string) => Entry | undefined,
): Owner<Entry> {
  const catalogId = namedCatalogId ?? impliedCatalogId;
  const owners = (catalogId === undefined ? [...catalogs.elements.keys()] : [catalogId])
    .flatMap((id) => find(id) ?? []);
  const [owner] = owners;
  if (!owner) throw invalid('UNKNOWN_NAME', `The ${label} is not declared in its catalog.`);
  if (owners.length > 1) {
    throw new A2uiElementalError(
      'catalog',
      `Several catalogs declare the ${label}, and the messages do not say which one it is.`,
      { code: 'A2UI_ELEMENTAL_AMBIGUOUS_CATALOG' },
    );
  }
  return { ...owner, isNamed: find()?.catalogId !== owner.catalogId };
}

function hasOnly(value: Data, ...keys: readonly string[]): boolean {
  return Object.keys(value).every((key) => keys.includes(key));
}

function isSame(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length &&
      left.every((item, position) => isSame(item, right[position]));
  }
  if (!isRecord(left) || !isRecord(right)) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length &&
    keys.every((key) => Object.hasOwn(right, key) && isSame(left[key], right[key]));
}

/** Writes any value. A call or a path without a short form stays a map with its wire keys. */
export function writeValue(value: unknown, context: WriteContext): string {
  const write = (entry: unknown): string => writeValue(entry, context);
  if (value === null || typeof value === 'boolean') return String(value);
  if (typeof value === 'number') return writeNumber(value);
  if (typeof value === 'string') return writeText(value);
  if (Array.isArray(value)) return `[${value.map(write).join(', ')}]`;
  if (!isRecord(value)) throw unrepresentable(`A value of the type "${typeof value}"`);
  if (typeof value['@path'] === 'string' && hasOnly(value, '@path')) {
    const path = writePath(value['@path']);
    if (path !== undefined) return path;
  }
  if (typeof value['@call'] === 'string') return writeCall(value, context);
  return writeMap(value, write);
}

function writeArguments(args: Data, context: WriteContext, extra: readonly string[] = []): string {
  const written = Object.entries(args).filter(([, value]) => value !== undefined)
    .map(([name, value]) => `${name}: ${writeValue(value, context)}`);
  return `(${[...written, ...extra].join(', ')})`;
}

function findOwner(call: Data, context: WriteContext): Owner<FunctionEntry> {
  const { catalogs, surfaceCatalogId } = context;
  const name = call['@call'] as string;
  const named = typeof call.catalogId === 'string' ? call.catalogId : undefined;
  return resolveOwner(
    `function "${name}"`,
    named,
    context,
    (catalogId) => findFunction(catalogs, surfaceCatalogId, name, catalogId),
  );
}

/** Tells whether the arguments of a call have names that can stand before a ":". */
function hasPlainArguments(args: unknown): args is Data {
  return isRecord(args) &&
    Object.keys(args).every((name) =>
      isCallName(name) && name !== 'catalogId' && !isForbiddenKey(name)
    );
}

function writeCall(call: Data, context: WriteContext): string {
  const { '@call': name, args = {} } = call;
  if (typeof name !== 'string' || !hasOnly(call, '@call', 'args', 'catalogId')) {
    throw unrepresentable('A malformed function call');
  }
  if (name.startsWith('@')) {
    return Object.keys(args as Data).length === 0
      ? name
      : `${name}${writeArguments(args as Data, context)}`;
  }
  const { catalogId, isNamed } = findOwner(call, context);
  if (!isCallName(name) || name === EVENT_NAME || !hasPlainArguments(args)) {
    // The map says the same with the keys of the wire.
    const entries = { ...call, ...(isNamed ? { catalogId } : {}) };
    return writeMap(
      entries,
      (entry, key) =>
        key === 'args' && isRecord(entry)
          ? writeMap(entry, (value) => writeValue(value, context))
          : writeValue(entry, context),
    );
  }
  return `${name}${
    writeArguments(args, context, isNamed ? [`catalogId: ${writeText(catalogId)}`] : [])
  }`;
}

function writeAction(action: Data, context: WriteContext): string {
  const { event, functionCall } = action;
  if (hasOnly(action, 'functionCall') && isRecord(functionCall)) {
    const written = writeCall(functionCall, context);
    return written.startsWith('{') ? `{functionCall: ${written}}` : written;
  }
  if (
    !hasOnly(action, 'event') || !isRecord(event) || typeof event.name !== 'string' ||
    !hasOnly(event, 'name', 'context', 'userMessage')
  ) throw unrepresentable('An action that is not one event or one function call');
  const { name, context: data, userMessage } = event;
  if (userMessage !== undefined) return `${EVENT_NAME}${writeArguments(event, context)}`;
  return `${EVENT_NAME}(${writeText(name)}${
    data === undefined ? '' : `, ${writeValue(data, context)}`
  })`;
}

function writeItem(item: unknown, schema: PropertySchema, context: WriteContext): string {
  if (!isRecord(item)) return writeValue(item, context);
  const isShort = schema.kind === 'options' && hasOnly(item, 'label', 'value') &&
    typeof item.label === 'string' && item.label === item.value;
  return isShort
    ? writeText(item.label as string)
    : writeMap(item, (value, key) => writeDeclared(value, itemSchema(schema, key), context));
}

function writeDeclared(
  value: unknown,
  schema: PropertySchema | undefined,
  context: WriteContext,
): string {
  if (schema?.kind === 'action' && isRecord(value)) return writeAction(value, context);
  return isRecord(schema?.itemProperties) && Array.isArray(value)
    ? `[${value.map((item) => writeItem(item, schema, context)).join(', ')}]`
    : writeValue(value, context);
}

/** Writes the value of a property in the short form that its schema allows. */
export function writeProperty(
  value: unknown,
  schema: PropertySchema | undefined,
  context: WriteContext,
): AttributeSource {
  return typeof value === 'string'
    ? { text: value }
    : { expression: writeDeclared(value, schema, context) };
}

/**
 * Writes the rules of a component as the list of the attribute `checks`.
 *
 * The compiler fills in the value of the component and a standard message, so both are left out
 * where they are the same.
 */
export function writeChecks(
  rules: readonly unknown[],
  componentValue: unknown,
  context: WriteContext,
): string {
  return `[${rules.map((rule) => writeCheck(rule, componentValue, context)).join(', ')}]`;
}

function writeCheck(rule: unknown, componentValue: unknown, context: WriteContext): string {
  if (!isRecord(rule) || !hasOnly(rule, 'condition', 'message')) {
    throw unrepresentable('A malformed check');
  }
  const { condition, message } = rule;
  const call = isRecord(condition) && typeof condition['@call'] === 'string'
    ? condition
    : undefined;
  const name = call?.['@call'] as string | undefined;
  const isShort = call !== undefined && name !== undefined && isCallName(name) &&
    name !== EVENT_NAME && hasPlainArguments(call.args ?? {}) && typeof message === 'string';
  if (!isShort) return writeMap(rule, (value) => writeValue(value, context));
  const { schema, catalogId, isNamed } = findOwner(call, context);
  const declared = declaredArguments(schema);
  const args = (call.args ?? {}) as Data;
  const takesValue = takesComponentValue(schema) && componentValue !== undefined;
  // The compiler would add a value that is missing here, and read the message as an argument.
  if ((takesValue && args.value === undefined) || declared?.has('message') || 'message' in args) {
    return writeMap(rule, (value) => writeValue(value, context));
  }
  const isImplicit = takesValue && isSame(args.value, componentValue);
  const given = Object.fromEntries(
    Object.entries(args).filter(([key]) => !isImplicit || key !== 'value'),
  );
  return `${name}${
    writeArguments(given, context, [
      ...(message === defaultCheckMessage(name) ? [] : [`message: ${writeText(message)}`]),
      ...(isNamed ? [`catalogId: ${writeText(catalogId)}`] : []),
    ])
  }`;
}
