/**
 * Writes the values of A2UI messages as Express expressions.
 *
 * @module
 */

import {
  defaultCheckMessage,
  SYSTEM_FUNCTIONS,
  takesComponentValue,
} from '../../application/catalog-values.ts';
import { isRecord } from '../../domain/schema/guards.ts';
import type { A2uiCatalogDefinition, A2uiFunctionSchema } from '../../domain/types.ts';
import { ExpressCatalogError, ExpressValidationError } from '../domain/errors.ts';
import {
  isExpressName,
  unrepresentable,
  writeExpressKey,
  writeExpressNumber,
  writeExpressPath,
  writeExpressString,
} from '../domain/notation.ts';
import { argumentNames, takesTextAt } from './compiler-calls.ts';
import {
  type CatalogEntry,
  type ExpressCatalogIndex,
  resolveCatalogFunction,
} from './compiler-catalog.ts';
import type { PropertySchema } from './compiler-context.ts';

/** What the writer needs to know about the place of a value. */
export interface WriteContext {
  readonly index: ExpressCatalogIndex;
  /** Catalog in which the compiler looks a name up first. */
  readonly activeCatalogId: string;
  /** Catalog of a component or call that names none. Nothing when the messages do not say. */
  readonly impliedCatalogId?: string;
  /** Variable names of the components in the same scope, by component ID. */
  readonly names: ReadonlyMap<string, string>;
  /** Whether a name may stand for a component of an earlier response. */
  readonly allowsOutsideNames: boolean;
}

/** Functions that the compiler reads as something other than a catalog function. */
const HELPER_NAMES = new Set(['Event', 'Template', '_template']);

/** Finds the catalog that a component or call belongs to, and whether the source must name it. */
export function resolveOwner<Schema>(
  name: string,
  explicitCatalogId: string | undefined,
  context: WriteContext,
  resolve: (
    index: ExpressCatalogIndex,
    activeCatalogId: string,
    name: string,
    explicitCatalogId?: string,
  ) => CatalogEntry<Schema> | undefined,
  label: string,
): CatalogEntry<Schema> & { readonly isNamed: boolean } {
  const { index, activeCatalogId, impliedCatalogId } = context;
  const inCatalog = ({ catalogId }: A2uiCatalogDefinition) =>
    resolve(index, catalogId, name, catalogId);
  const catalogId = explicitCatalogId ?? impliedCatalogId;
  const owners = catalogId === undefined
    ? [...index.byId.values()].flatMap((catalog) => inCatalog(catalog) ?? [])
    : [resolve(index, catalogId, name, catalogId)].flatMap((entry) => entry ?? []);
  const [owner] = owners;
  if (owner === undefined) {
    throw new ExpressValidationError(
      `The ${label} "${name}" is not declared in ${
        catalogId === undefined ? 'an active catalog' : `catalog "${catalogId}"`
      }.`,
      { code: `A2UI_EXPRESS_UNKNOWN_${label === 'component' ? 'COMPONENT' : 'FUNCTION'}` },
    );
  }
  if (owners.length > 1) {
    throw new ExpressCatalogError(
      `Several catalogs declare the ${label} "${name}", and the messages do not say which one it is.`,
    );
  }
  return {
    ...owner,
    isNamed: resolve(index, activeCatalogId, name)?.catalogId !== owner.catalogId,
  };
}

/** Writes data that nothing evaluates, such as a data model. */
export function writeData(value: unknown): string {
  return writeLiteral(value, writeData);
}

function writeLiteral(value: unknown, write: (value: unknown) => string): string {
  if (value === null || typeof value === 'boolean') return String(value);
  if (typeof value === 'number') return writeExpressNumber(value);
  if (typeof value === 'string') return writeExpressString(value);
  if (Array.isArray(value)) return `[${value.map(write).join(', ')}]`;
  if (isRecord(value)) return writeMap(value, (_key, entry) => write(entry));
  throw unrepresentable(`A value of type "${typeof value}"`);
}

function writeMap(
  value: Readonly<Record<string, unknown>>,
  write: (key: string, entry: unknown) => string,
): string {
  const entries = Object.entries(value)
    .filter(([, entry]) => entry !== undefined)
    .map(([key, entry]) => `${writeExpressKey(key)}: ${write(key, entry)}`);
  return `{${entries.join(', ')}}`;
}

/** Tells whether a map has no other keys than these. */
export function hasOnly(
  value: Readonly<Record<string, unknown>>,
  ...keys: readonly string[]
): boolean {
  return Object.keys(value).every((key) => keys.includes(key));
}

/** Writes a value that the renderer evaluates: a literal, a binding or a function call. */
export function writeValue(value: unknown, context: WriteContext): string {
  const write = (entry: unknown): string => writeValue(entry, context);
  if (isRecord(value)) {
    if (typeof value['@path'] === 'string' && hasOnly(value, '@path')) {
      return writeExpressPath(value['@path']) ?? writeData(value);
    }
    if (typeof value['@call'] === 'string' && hasOnly(value, '@call', 'args', 'catalogId')) {
      return writeCall(value, context);
    }
  }
  return writeLiteral(value, write);
}

/** Writes arguments by position, with `_` for a gap, and the ones without a position by name. */
export function writeArguments(
  args: Readonly<Record<string, unknown>>,
  order: readonly string[],
  owner: string,
  write: (name: string, value: unknown) => string,
): readonly string[] {
  const isGiven = (name: string): boolean => Object.hasOwn(args, name) && args[name] !== undefined;
  const last = order.findLastIndex(isGiven);
  const positional = order.slice(0, last + 1);
  return [
    ...positional.map((name) => isGiven(name) ? write(name, args[name]) : '_'),
    ...Object.keys(args)
      .filter((name) => isGiven(name) && !positional.includes(name))
      .map((name) => writeNamed(name, args[name], owner, write)),
  ];
}

function writeNamed(
  name: string,
  value: unknown,
  owner: string,
  write: (name: string, value: unknown) => string,
): string {
  // These names have a meaning of their own, so an argument that is called the same has no notation.
  if (!isExpressName(name) || name === 'catalogId' || name === 'functionCallId') {
    throw unrepresentable(`The argument name "${name}" of ${owner}`);
  }
  return `${name}=${write(name, value)}`;
}

/** A function call of the wire, taken apart. */
interface WireCall {
  readonly name: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly catalogId?: string;
}

function readCall(value: unknown): WireCall {
  if (!isRecord(value) || typeof value['@call'] !== 'string') {
    throw unrepresentable('A check without a function call');
  }
  const { '@call': name, args = {}, catalogId } = value;
  if (
    !hasOnly(value, '@call', 'args', 'catalogId') || !isRecord(args) ||
    (catalogId !== undefined && typeof catalogId !== 'string')
  ) {
    throw new ExpressValidationError(`The call of "${name}" is malformed.`);
  }
  return { name, args, ...(catalogId !== undefined ? { catalogId } : {}) };
}

function functionOwner(
  { name, catalogId }: WireCall,
  context: WriteContext,
): CatalogEntry<A2uiFunctionSchema> & { readonly isNamed: boolean } {
  if (!isExpressName(name) || HELPER_NAMES.has(name)) {
    throw unrepresentable(`The function name "${name}"`);
  }
  return resolveOwner(name, catalogId, context, resolveCatalogFunction, 'function');
}

/** Writes a function call, with `extra` arguments behind its own. */
export function writeCall(
  value: unknown,
  context: WriteContext,
  extra: readonly string[] = [],
): string {
  const call = readCall(value);
  const { name, args } = call;
  const owner = `function "${name}"`;
  const write = (_name: string, arg: unknown): string => writeValue(arg, context);
  if (name.startsWith('@')) {
    const order = Object.hasOwn(SYSTEM_FUNCTIONS, name) ? SYSTEM_FUNCTIONS[name]! : undefined;
    if (!order || call.catalogId !== undefined) {
      throw new ExpressValidationError(
        order
          ? `The protocol defines "${name}", so it takes no catalogId.`
          : `Unknown protocol system function "${name}".`,
        { code: 'A2UI_EXPRESS_UNKNOWN_FUNCTION' },
      );
    }
    return `${name}(${writeArguments(args, order, owner, write).join(', ')})`;
  }
  const { schema, catalogId, isNamed } = functionOwner(call, context);
  const written = [
    ...writeArguments(args, argumentNames(schema).order, owner, write),
    ...(isNamed ? [`catalogId=${writeExpressString(catalogId)}`] : []),
    ...extra,
  ];
  return `${name}(${written.join(', ')})`;
}

function isSameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, position) => isSameValue(item, b[position]));
  }
  if (!isRecord(a) || !isRecord(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && isSameValue(a[key], b[key]));
}

function namesCatalog(value: Readonly<Record<string, unknown>>): boolean {
  return hasOnly(value, 'catalogId') && value.catalogId !== undefined;
}

/** Writes the text of a check at the first place that takes no string, with `_` before it. */
function writeTextByPlace(
  text: string,
  places: readonly string[],
  schema: A2uiFunctionSchema,
  named: Readonly<Record<string, unknown>>,
): readonly string[] {
  const place = places.findIndex((key) =>
    !takesTextAt(text, key, schema, (name) => named[name] !== undefined)
  );
  const gaps = place === -1 ? places.length : place;
  return [...Array.from({ length: gaps }, () => '_'), writeExpressString(text)];
}

/**
 * Writes a check rule as `?name(…)`.
 *
 * The compiler fills in the value of the component and a standard message, so both are left out
 * where they are the same.
 */
export function writeCheckRule(
  rule: unknown,
  componentValue: unknown,
  context: WriteContext,
): string {
  const { condition, message, ...rest } = isRecord(rule) ? rule : {};
  const isMessage = message === undefined || typeof message === 'string';
  if (!isMessage || Object.keys(rest).length > 0) {
    throw unrepresentable('A check that is not one condition and its message');
  }
  const call = readCall(condition);
  const { name, args } = call;
  const { schema, catalogId, isNamed } = functionOwner(call, context);
  const owner = `check "?${name}"`;
  const { order, known } = argumentNames(schema);
  // `message=` is the text of the check, unless the function declares an argument of that name.
  if (args.message !== undefined && !known?.has('message')) {
    throw unrepresentable(`The argument name "message" of ${owner}`);
  }
  const takesValue = takesComponentValue(schema) && componentValue !== undefined;
  const isImplicit = takesValue && isSameValue(args.value, componentValue);
  const positions = isImplicit ? order.filter((position) => position !== 'value') : order;
  const given = isImplicit
    ? Object.fromEntries(Object.entries(args).filter(([key]) => key !== 'value'))
    : args;
  const write = (_name: string, arg: unknown): string => writeValue(arg, context);
  const text = message === defaultCheckMessage(name) ? undefined : message;
  const isInOrder = Object.keys(given).every((key) => positions.includes(key));
  // The text has no name when the function declares an argument `message`, so the arguments have one.
  const needsNames = text !== undefined && !isInOrder && known?.has('message') === true;

  let written = [...writeArguments(given, positions, owner, write)];
  // The compiler reads a path in the first place as the value to check, and a map with nothing but
  // `catalogId` in any place as the catalog of the check.
  const startsWithPath = written[0]?.startsWith('$') === true;
  const hasCatalogMap = Object.values(given).some((arg) => isRecord(arg) && namesCatalog(arg));
  const isPositional = !hasCatalogMap && !needsNames && (!takesValue ||
    (isImplicit ? !startsWithPath : startsWithPath && positions[0] === 'value'));
  if (!isPositional) {
    const isLeftOut = takesValue && args.value === undefined;
    written = [
      ...(isLeftOut ? ['value=_'] : []),
      ...Object.entries(given)
        .filter(([, value]) => value !== undefined)
        .map(([key, value]) => writeNamed(key, value, owner, write)),
    ];
  }
  if (text !== undefined && isPositional && isInOrder) {
    while (written.length < positions.length) written.push('_');
    written.push(writeExpressString(text));
  } else if (text !== undefined && known?.has('message')) {
    // Every argument stands here by its name, so the places before them are free.
    const places = takesValue || given.value !== undefined
      ? order.filter((key) => key !== 'value')
      : order;
    written.unshift(...writeTextByPlace(text, places, schema, given));
  } else if (text !== undefined) {
    written.push(`message=${writeExpressString(text)}`);
  }
  if (isNamed) written.push(`{catalogId: ${writeExpressString(catalogId)}}`);
  return written.length > 0 ? `?${name}(${written.join(', ')})` : `?${name}`;
}

function writeAction(action: Readonly<Record<string, unknown>>, context: WriteContext): string {
  if (hasOnly(action, 'functionCall')) return writeCall(action.functionCall, context);
  const { event } = action;
  if (
    !hasOnly(action, 'event') || !isRecord(event) || typeof event.name !== 'string' ||
    !hasOnly(event, 'name', 'userMessage', 'context')
  ) {
    throw unrepresentable('An action that is not one event or one function call');
  }
  const args = [
    writeExpressString(event.name),
    ...(event.context !== undefined ? [writeValue(event.context, context)] : []),
    ...(event.userMessage !== undefined
      ? [`userMessage=${writeValue(event.userMessage, context)}`]
      : []),
  ];
  return `Event(${args.join(', ')})`;
}

function writeReference(
  id: string,
  { names, allowsOutsideNames }: WriteContext,
): string {
  const name = names.get(id);
  if (name !== undefined) return name;
  const isFree = isExpressName(id) && ![...names.values()].includes(id);
  return allowsOutsideNames && isFree ? id : writeExpressString(id);
}

function writeItem(item: unknown, schema: PropertySchema, context: WriteContext): string {
  if (!isRecord(item)) return writeValue(item, context);
  const { label, value } = item;
  if (
    schema.kind === 'options' && hasOnly(item, 'label', 'value') && typeof label === 'string' &&
    label === value
  ) return writeExpressString(label);
  const properties = schema.itemProperties as PropertySchema;
  return writeMap(item, (key, entry) => {
    const entrySchema = Object.hasOwn(properties, key) ? properties[key] : undefined;
    return writeProperty(entry, isRecord(entrySchema) ? entrySchema : undefined, context);
  });
}

/** Writes the value of a property in the short form that its schema allows. */
export function writeProperty(
  value: unknown,
  schema: PropertySchema | undefined,
  context: WriteContext,
): string {
  const { kind, itemProperties } = schema ?? {};
  if (kind === 'action' && isRecord(value)) return writeAction(value, context);
  if (kind === 'child' && typeof value === 'string') return writeReference(value, context);
  if (kind === 'childList') {
    if (Array.isArray(value)) {
      const ids = value.map((id) =>
        typeof id === 'string' ? writeReference(id, context) : writeValue(id, context)
      );
      return `[${ids.join(', ')}]`;
    }
    if (
      isRecord(value) && hasOnly(value, 'componentId', 'path') &&
      typeof value.componentId === 'string' && typeof value.path === 'string'
    ) {
      const path = writeExpressPath(value.path) ?? writeExpressString(value.path);
      return `_template(${path}, ${writeReference(value.componentId, context)})`;
    }
  }
  if (isRecord(itemProperties) && Array.isArray(value)) {
    return `[${value.map((item) => writeItem(item, schema!, context)).join(', ')}]`;
  }
  return writeValue(value, context);
}
