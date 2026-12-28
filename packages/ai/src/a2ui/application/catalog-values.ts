/**
 * Checks of single values: property values, function calls, actions and check rules.
 *
 * @module
 */

import { parseJsonPointer } from '../domain/json-pointer.ts';
import { isRecord } from '../domain/schema/guards.ts';
import { safeName } from '../domain/schema/safe-text.ts';
import {
  type A2uiCatalogDefinition,
  type A2uiFunctionSchema,
  isA2uiCallerAllowed,
} from '../domain/types.ts';

/** Stable code of a {@link Violation}. */
export type ViolationCode =
  | 'A2UI_UNKNOWN_CATALOG'
  | 'A2UI_UNKNOWN_COMPONENT'
  | 'A2UI_UNKNOWN_PROPERTY'
  | 'A2UI_MISSING_PROPERTY'
  | 'A2UI_INVALID_VALUE'
  | 'A2UI_FORBIDDEN_BINDING'
  | 'A2UI_FORBIDDEN_KEY'
  | 'A2UI_UNKNOWN_FUNCTION'
  | 'A2UI_UNKNOWN_ARGUMENT'
  | 'A2UI_MISSING_ARGUMENT'
  | 'A2UI_INVALID_ACTION'
  | 'A2UI_INVALID_CHECK'
  | 'A2UI_INVALID_UPDATE'
  | 'A2UI_CALLER_NOT_ALLOWED'
  | 'A2UI_TOO_DEEP'
  | 'A2UI_USER_ACTIVATION_REQUIRED'
  | 'A2UI_SECRET';

/** One broken rule. */
export interface Violation {
  /** Stable, machine-readable code. */
  readonly code: ViolationCode;
  /** Names the place and the rule, never the value. */
  readonly message: string;
}

/** Creates a {@link Violation} whose message reads as one sentence. */
export function violation(code: ViolationCode, place: string, problem: string): Violation {
  return { code, message: `${place} ${problem}.` };
}

/** Finds catalogs and functions by name, without touching inherited keys. */
export interface CatalogLookup {
  readonly catalogs: ReadonlyMap<string, A2uiCatalogDefinition>;
  findFunction(name: string, catalogId: string): A2uiFunctionSchema | undefined;
}

/** Creates a {@link CatalogLookup}. */
export function createCatalogLookup(catalogs: readonly A2uiCatalogDefinition[]): CatalogLookup {
  const byId = new Map(catalogs.map((catalog) => [catalog.catalogId, catalog]));
  return {
    catalogs: byId,
    findFunction(name, catalogId) {
      const functions = byId.get(catalogId)?.functions;
      return functions && Object.hasOwn(functions, name) ? functions[name] : undefined;
    },
  };
}

/** Where a value stands: the catalog of its surface, and who evaluates its calls. */
export interface ValueScope {
  readonly lookup: CatalogLookup;
  /** Catalog of a call that names none. Nothing when the surface has no catalog of its own. */
  readonly catalogId?: string;
  /** Who runs the call. A renderer runs everything inside a component. */
  readonly caller?: 'agent' | 'renderer';
  /** Whether the value waits for a gesture of the user, as the call of an action does. */
  readonly isAction?: boolean;
}

type PropertySchema = Readonly<Record<string, unknown>>;

/** Functions of the protocol itself, with the names of their arguments. */
export const SYSTEM_FUNCTIONS: Readonly<Record<string, readonly string[]>> = {
  '@index': ['offset'],
};

/** Text of a check that names none. A decompiler leaves the same text out. */
export function defaultCheckMessage(name: string): string {
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} check failed`;
}

const CALL_KEYS = new Set(['@call', 'catalogId', 'args']);
const EVENT_KEYS = new Set(['name', 'userMessage', 'context']);
const TEMPLATE_KEYS = new Set(['componentId', 'path']);
const CHECK_KEYS = new Set(['condition', 'message']);

/** Matches a key that the protocol keeps for itself: one leading `@`. A double `@@` is escaped. */
const RESERVED_KEY_RE = /^@(?!@)/;

/** Tells whether a value is a data binding. An object with more keys than `@path` is data. */
export function isPathBinding(value: unknown): value is { readonly '@path': string } {
  return isRecord(value) && typeof value['@path'] === 'string' && Object.keys(value).length === 1;
}

/** Tells whether a renderer would treat a value as a function call. */
export function isCallExpression(
  value: unknown,
): value is { readonly '@call': string; readonly args?: unknown; readonly catalogId?: unknown } {
  return isRecord(value) && typeof value['@call'] === 'string';
}

function isDynamic(value: unknown): boolean {
  return isPathBinding(value) || isCallExpression(value);
}

function hasOnlyKeys(value: Readonly<Record<string, unknown>>, allowed: ReadonlySet<string>) {
  return Object.keys(value).every((key) => allowed.has(key));
}

/** Tells whether a value has a declared JSON type. An unknown or missing type takes any value. */
export function matchesType(value: unknown, type: unknown): boolean {
  switch (type) {
    case 'string':
      return typeof value === 'string';
    case 'boolean':
      return typeof value === 'boolean';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'integer':
      return Number.isInteger(value);
    case 'array':
      return Array.isArray(value);
    case 'object':
      return isRecord(value);
    case 'null':
      return value === null;
    default:
      return true;
  }
}

/**
 * Lists the arguments that a function takes.
 *
 * A function that declares a list is closed, also when the list is empty. Without a list, nothing is
 * known about its arguments, so every one is allowed.
 *
 * @internal
 */
export function declaredArguments(schema: A2uiFunctionSchema): ReadonlySet<string> | undefined {
  const { argOrder, requiredArgs } = schema;
  return argOrder || requiredArgs ? new Set([...argOrder ?? [], ...requiredArgs ?? []]) : undefined;
}

/**
 * Tells whether a check gives the value of its component to a function that is not given one.
 *
 * @internal
 */
export function takesComponentValue(schema: A2uiFunctionSchema): boolean {
  return declaredArguments(schema)?.has('value') ?? true;
}

/** Checks a function call with its arguments, at any depth. */
export function checkFunctionCall(
  call: { readonly '@call': string; readonly args?: unknown; readonly catalogId?: unknown },
  scope: ValueScope,
  place: string,
): Violation | undefined {
  const name = call['@call'];
  const at = `${place.replace(/,$/, '')}, function "${safeName(name)}",`;
  if (!hasOnlyKeys(call, CALL_KEYS)) {
    return violation('A2UI_UNKNOWN_ARGUMENT', at, 'has a key that a call does not allow');
  }
  if (call.args !== undefined && !isRecord(call.args)) {
    return violation('A2UI_INVALID_VALUE', at, 'needs a map of arguments');
  }
  const args = call.args ?? {};
  let allowed: ReadonlySet<string> | undefined;
  let required: readonly string[] = [];
  let types: Readonly<Record<string, unknown>> = {};
  if (name.startsWith('@')) {
    if (!Object.hasOwn(SYSTEM_FUNCTIONS, name) || call.catalogId !== undefined) {
      return violation('A2UI_UNKNOWN_FUNCTION', at, 'is not a system function');
    }
    if (scope.caller === 'agent') {
      return violation('A2UI_CALLER_NOT_ALLOWED', at, 'works only inside a list of a surface');
    }
    allowed = new Set(SYSTEM_FUNCTIONS[name]);
  } else {
    const catalogId = call.catalogId ?? scope.catalogId;
    const schema = typeof catalogId === 'string'
      ? scope.lookup.findFunction(name, catalogId)
      : undefined;
    if (!schema) return violation('A2UI_UNKNOWN_FUNCTION', at, 'is not declared in its catalog');
    const caller = scope.caller ?? 'renderer';
    if (!isA2uiCallerAllowed(schema.allowedCallers, caller)) {
      return violation('A2UI_CALLER_NOT_ALLOWED', at, `may not be called by the ${caller}`);
    }
    if (schema.requiresUserActivation && !scope.isAction) {
      return violation('A2UI_USER_ACTIVATION_REQUIRED', at, 'needs a gesture of the user');
    }
    required = schema.requiredArgs ?? [];
    allowed = declaredArguments(schema);
    types = schema.argTypes ?? {};
  }
  for (const [key, value] of Object.entries(args)) {
    if (allowed && !allowed.has(key)) {
      return violation(
        'A2UI_UNKNOWN_ARGUMENT',
        `${at} argument "${safeName(key)}"`,
        'is not declared',
      );
    }
    if (Object.hasOwn(types, key) && !isDynamic(value) && !matchesType(value, types[key])) {
      return violation(
        'A2UI_INVALID_VALUE',
        `${at} argument "${key}"`,
        `is not of the type ${String(types[key])}`,
      );
    }
    const found = checkDynamicContent(value, scope, at);
    if (found) return found;
  }
  for (const key of required) {
    if (!Object.hasOwn(args, key) || args[key] === undefined) {
      return violation('A2UI_MISSING_ARGUMENT', `${at} argument "${key}"`, 'is required');
    }
  }
  return undefined;
}

/**
 * Checks every binding and call inside a value that may hold them.
 *
 * @param isPlainMap Whether the catalog declares the value as a map of its own, whose keys are data.
 */
export function checkDynamicContent(
  value: unknown,
  scope: ValueScope,
  place: string,
  isPlainMap = false,
): Violation | undefined {
  if (value === null || typeof value !== 'object') return undefined;
  if (isCallExpression(value)) return checkFunctionCall(value, scope, place);
  if (isPathBinding(value)) return checkPath(value['@path'], place);
  if (
    !isPlainMap && isRecord(value) && Object.keys(value).some((key) => RESERVED_KEY_RE.test(key))
  ) {
    return violation('A2UI_INVALID_VALUE', place, 'has a key with "@" that A2UI does not define');
  }
  for (const item of Object.values(value)) {
    const found = checkDynamicContent(item, scope, place, isPlainMap);
    if (found) return found;
  }
  return undefined;
}

function checkPath(path: string, place: string): Violation | undefined {
  try {
    parseJsonPointer(path);
    return undefined;
  } catch {
    return violation('A2UI_FORBIDDEN_KEY', place, 'binds to a path that is not allowed');
  }
}

/** Checks the value of a property against its declaration in the catalog. */
export function checkDeclaredValue(
  value: unknown,
  schema: PropertySchema,
  scope: ValueScope,
  place: string,
): Violation | undefined {
  if (schema.kind === 'action') return checkActionValue(value, scope, place);
  if (schema.kind === 'checks') return checkCheckRules(value, scope, place);
  if (schema.kind === 'childList') return checkChildList(value, place);
  return checkPropertyValue(value, schema, scope, place);
}

function checkPropertyValue(
  value: unknown,
  schema: PropertySchema,
  scope: ValueScope,
  place: string,
): Violation | undefined {
  if (isDynamic(value)) {
    return schema.allowBinding === false
      ? violation('A2UI_FORBIDDEN_BINDING', place, 'takes a literal value, not a binding or a call')
      : checkDynamicContent(value, scope, place);
  }
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    return violation('A2UI_INVALID_VALUE', place, 'is not one of the declared values');
  }
  if (!matchesType(value, schema.type)) {
    return violation('A2UI_INVALID_VALUE', place, `is not of the type ${String(schema.type)}`);
  }
  const itemProperties = isRecord(schema.itemProperties) ? schema.itemProperties : undefined;
  if (itemProperties && Array.isArray(value)) {
    return checkItems(value, itemProperties, scope, place);
  }
  return schema.allowBinding === false && holdsDynamic(value)
    ? violation('A2UI_FORBIDDEN_BINDING', place, 'takes a literal value, not a binding or a call')
    : checkDynamicContent(value, scope, place, schema.type === 'object');
}

/** Checks a child list: the IDs of components, or a template with the path of its items. */
export function checkChildList(value: unknown, place: string): Violation | undefined {
  if (Array.isArray(value) && value.every((id) => typeof id === 'string')) return undefined;
  const isTemplate = isRecord(value) && hasOnlyKeys(value, TEMPLATE_KEYS) &&
    typeof value.componentId === 'string' && typeof value.path === 'string';
  if (isTemplate) return checkPath(value.path as string, place);
  return holdsDynamic(value)
    ? violation('A2UI_FORBIDDEN_BINDING', place, 'takes components, not a binding or a call')
    : violation('A2UI_INVALID_VALUE', place, 'needs a list of component IDs or a template');
}

function holdsDynamic(value: unknown): boolean {
  if (value === null || typeof value !== 'object') return false;
  return isDynamic(value) || Object.values(value).some(holdsDynamic);
}

function checkItems(
  items: readonly unknown[],
  properties: Readonly<Record<string, unknown>>,
  scope: ValueScope,
  place: string,
): Violation | undefined {
  for (const item of items) {
    if (!isRecord(item) || isDynamic(item)) {
      return violation('A2UI_INVALID_VALUE', place, 'has an item that is not a map');
    }
    for (const [key, value] of Object.entries(item)) {
      const at = `${place.replace(/,$/, '')}, item property "${safeName(key)}",`;
      const schema = Object.hasOwn(properties, key) ? properties[key] : undefined;
      if (!isRecord(schema)) return violation('A2UI_UNKNOWN_PROPERTY', at, 'is not declared');
      const found = checkDeclaredValue(value, schema, scope, at);
      if (found) return found;
    }
  }
  return undefined;
}

/** Checks an action: exactly one event or one function call. */
function checkActionValue(
  value: unknown,
  outer: ValueScope,
  place: string,
): Violation | undefined {
  const scope = { ...outer, isAction: true };
  const keys = isRecord(value) ? Object.keys(value) : [];
  if (!isRecord(value) || keys.length !== 1) {
    return violation('A2UI_INVALID_ACTION', place, 'needs one event or one function call');
  }
  const { event, functionCall } = value;
  if (isCallExpression(functionCall)) return checkFunctionCall(functionCall, scope, place);
  if (!isRecord(event) || typeof event.name !== 'string' || event.name === '') {
    return violation(
      'A2UI_INVALID_ACTION',
      place,
      'needs an event with a name, or a function call',
    );
  }
  if (!hasOnlyKeys(event, EVENT_KEYS)) {
    return violation('A2UI_INVALID_ACTION', place, 'has an event key that is not declared');
  }
  if (event.context !== undefined && (!isRecord(event.context) || isDynamic(event.context))) {
    return violation('A2UI_INVALID_ACTION', place, 'needs a map as the context of its event');
  }
  if (
    event.userMessage !== undefined && typeof event.userMessage !== 'string' &&
    !isDynamic(event.userMessage)
  ) {
    return violation('A2UI_INVALID_ACTION', place, 'needs a text as the user message of its event');
  }
  return checkDynamicContent(event.context, scope, place) ??
    checkDynamicContent(event.userMessage, scope, place);
}

/** Checks a list of check rules. */
export function checkCheckRules(
  value: unknown,
  scope: ValueScope,
  place: string,
): Violation | undefined {
  if (!Array.isArray(value)) {
    return violation('A2UI_INVALID_CHECK', place, 'is not a list of rules');
  }
  for (const rule of value) {
    if (!isRecord(rule) || !hasOnlyKeys(rule, CHECK_KEYS) || !isDynamic(rule.condition)) {
      return violation('A2UI_INVALID_CHECK', place, 'has a rule without a binding or a call');
    }
    if (rule.message !== undefined && typeof rule.message !== 'string') {
      return violation('A2UI_INVALID_CHECK', place, 'has a rule whose message is not a text');
    }
    const found = checkDynamicContent(rule.condition, scope, place);
    if (found) return found;
  }
  return undefined;
}
