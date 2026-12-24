/**
 * Lowers function calls, checks, events and templates of an Express program.
 *
 * @module
 */

import { declaredArguments } from '../../application/catalog-values.ts';
import type { A2uiFunctionCall, A2uiFunctionSchema } from '../../domain/types.ts';
import type {
  ExpressCallArgNode,
  ExpressCallNode,
  ExpressCheckNode,
  ExpressSpan,
} from '../domain/ast.ts';
import { ExpressValidationError, ParseError } from '../domain/errors.ts';
import { type CatalogEntry, resolveCatalogFunction } from './compiler-catalog.ts';
import {
  assertNotAssigned,
  assertSafeExpressKey,
  assertSafeExpressReadPath,
  type InlineSlot,
  type LoweringContext,
  wireCatalogId,
} from './compiler-context.ts';

/** Arguments of the functions that the protocol defines. */
export const SYSTEM_FUNCTIONS: Readonly<Record<string, readonly string[]>> = {
  '@index': ['offset'],
};

/** Tells whether a call names one of the reserved helpers, such as `Event`. */
export function isHelperCall(call: ExpressCallNode, ...names: readonly string[]): boolean {
  return !call.isSystem && names.includes(call.callee);
}

/** Tells whether an argument is the placeholder `_`. */
export function isSkippedArg(arg: ExpressCallArgNode): boolean {
  return arg.value.kind === 'variable' && arg.value.isSkipped;
}

/** Text of a check that names none. The decompiler leaves the same text out. */
export function defaultCheckMessage(name: string): string {
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} check failed`;
}

function readString(
  arg: ExpressCallArgNode,
  label: string,
  { evaluate }: LoweringContext,
): string {
  const value = evaluate(arg.value, null);
  if (typeof value !== 'string' || value.length === 0) {
    throw new ExpressValidationError(`${label} must be a non-empty string.`, arg.span);
  }
  return value;
}

/** Splits the named argument `key` from the others. */
export function takeNamedString(
  args: readonly ExpressCallArgNode[],
  key: string,
  label: string,
  context: LoweringContext,
): { readonly value?: string; readonly rest: readonly ExpressCallArgNode[] } {
  const named = args.filter((arg) => arg.name === key);
  if (named.length === 0) return { rest: args };
  if (named.length > 1) assertNotAssigned({ [key]: true }, key, label, named[1]!.span);
  return {
    value: readString(named[0]!, `${label} "${key}"`, context),
    rest: args.filter((arg) => arg.name !== key),
  };
}

function assignArguments(
  args: readonly ExpressCallArgNode[],
  order: readonly string[],
  known: ReadonlySet<string> | undefined,
  owner: string,
  { evaluate }: LoweringContext,
): Record<string, unknown> {
  const assigned: Record<string, unknown> = {};
  let position = 0;
  for (const arg of args) {
    if (arg.name === undefined && position >= order.length) {
      throw new ExpressValidationError(`Too many positional arguments for ${owner}.`, {
        code: 'A2UI_EXPRESS_TOO_MANY_ARGS',
        ...arg.span,
      });
    }
    const name = arg.name ?? order[position++]!;
    assertSafeExpressKey(name, `${owner} argument`, arg.span);
    if (known && !known.has(name)) {
      throw new ExpressValidationError(`Unknown argument "${name}" for ${owner}.`, {
        code: 'A2UI_EXPRESS_UNKNOWN_ARG',
        ...arg.span,
      });
    }
    if (isSkippedArg(arg)) continue;
    assertNotAssigned(assigned, name, owner, arg.span);
    assigned[name] = evaluate(arg.value, null);
  }
  return assigned;
}

/** Lists the arguments of a function in their order, and all that the catalog knows. */
export function argumentNames(schema: A2uiFunctionSchema): {
  readonly order: readonly string[];
  readonly known?: ReadonlySet<string>;
} {
  const known = declaredArguments(schema);
  return { order: schema.argOrder ?? schema.requiredArgs ?? [], ...(known ? { known } : {}) };
}

function withArgs(
  name: string,
  args: Record<string, unknown>,
  entry?: CatalogEntry<A2uiFunctionSchema>,
  context?: LoweringContext,
): A2uiFunctionCall {
  const catalogId = entry && context && wireCatalogId(context, entry.catalogId);
  return {
    '@call': name,
    ...(Object.keys(args).length > 0 ? { args } : {}),
    ...(catalogId !== undefined ? { catalogId } : {}),
  };
}

/** Lowers a call of a catalog function or of a system function such as `@index`. */
export function lowerFunctionCall(
  call: ExpressCallNode,
  context: LoweringContext,
): { readonly call: A2uiFunctionCall; readonly catalogId: string } {
  const owner = `function "${call.callee}"`;
  if (call.isSystem) {
    const order = Object.hasOwn(SYSTEM_FUNCTIONS, call.callee)
      ? SYSTEM_FUNCTIONS[call.callee]!
      : undefined;
    if (!order) {
      throw new ExpressValidationError(`Unknown protocol system function "${call.callee}".`, {
        code: 'A2UI_EXPRESS_UNKNOWN_FUNCTION',
        ...call.span,
      });
    }
    const args = assignArguments(call.args, order, new Set(order), owner, context);
    return { call: withArgs(call.callee, args), catalogId: context.catalogId };
  }

  const { value: named, rest } = takeNamedString(call.args, 'catalogId', owner, context);
  const entry = resolveCatalogFunction(context.index, context.catalogId, call.callee, named);
  if (!entry) {
    throw new ExpressValidationError(`Unknown function "${call.callee}".`, {
      code: 'A2UI_EXPRESS_UNKNOWN_FUNCTION',
      ...call.span,
    });
  }
  const { order, known } = argumentNames(entry.schema);
  const args = assignArguments(rest, order, known, owner, context);
  for (const required of entry.schema.requiredArgs ?? []) {
    if (args[required] === undefined) {
      throw new ExpressValidationError(
        `Function "${call.callee}" is missing required argument "${required}".`,
        { code: 'A2UI_EXPRESS_MISSING_ARG', ...call.span },
      );
    }
  }
  return { call: withArgs(call.callee, args, entry, context), catalogId: entry.catalogId };
}

/** Splits `{ catalogId: "…" }` from the arguments of a check. */
function takeCheckCatalog(
  check: ExpressCheckNode,
  context: LoweringContext,
): { readonly value?: string; readonly rest: readonly ExpressCallArgNode[] } {
  const isOptions = (arg: ExpressCallArgNode): boolean =>
    arg.name === undefined && arg.value.kind === 'map' && arg.value.entries.length === 1 &&
    arg.value.entries[0]!.key === 'catalogId';
  const args = check.args.map((arg): ExpressCallArgNode =>
    isOptions(arg) && arg.value.kind === 'map'
      ? { name: 'catalogId', value: arg.value.entries[0]!.value, span: arg.span }
      : arg
  );
  return takeNamedString(args, 'catalogId', `check "?${check.name}"`, context);
}

/** Finds the text of a check: `message=`, or a string that no argument of the function takes. */
function takeCheckMessage(
  args: readonly ExpressCallArgNode[],
  order: readonly string[],
  schema: A2uiFunctionSchema,
  owner: string,
  context: LoweringContext,
): { readonly value?: string; readonly rest: readonly ExpressCallArgNode[] } {
  const named = takeNamedString(args, 'message', owner, context);
  if (named.value !== undefined) return named;
  const positional = args.filter((arg) => arg.name === undefined);
  const last = positional.at(-1);
  if (last?.value.kind !== 'literal' || typeof last.value.value !== 'string') return { rest: args };
  const target = order[positional.length - 1];
  const type = target === undefined ? undefined : schema.argTypes?.[target];
  const isArgument = target !== undefined && (type === undefined || type === 'string');
  return isArgument
    ? { rest: args }
    : { value: last.value.value, rest: args.filter((arg) => arg !== last) };
}

/**
 * Lowers `?name(…)` into a check rule.
 *
 * The value of the component is the `value` argument, unless the check starts with a path.
 */
export function lowerCheckRule(
  check: ExpressCheckNode,
  componentValue: unknown,
  context: LoweringContext,
): Readonly<Record<string, unknown>> {
  const owner = `check "?${check.name}"`;
  const catalog = takeCheckCatalog(check, context);
  const entry = resolveCatalogFunction(
    context.index,
    context.catalogId,
    check.name,
    catalog.value,
  );
  if (!entry) {
    throw new ExpressValidationError(`Unknown validation check function "${check.name}".`, {
      code: 'A2UI_EXPRESS_UNKNOWN_FUNCTION',
      ...check.span,
    });
  }
  const { order, known } = argumentNames(entry.schema);
  const names = new Set(catalog.rest.map((arg) => arg.name));
  const startsWithPath = catalog.rest[0]?.name === undefined &&
    catalog.rest[0]?.value.kind === 'path';
  const takesComponentValue = known?.has('value') === true && componentValue !== undefined &&
    !names.has('value') && !startsWithPath;
  const positions = takesComponentValue ? order.filter((name) => name !== 'value') : order;
  const { value: message, rest } = takeCheckMessage(
    catalog.rest,
    positions,
    entry.schema,
    owner,
    context,
  );
  const args = {
    ...(takesComponentValue ? { value: componentValue } : {}),
    ...assignArguments(rest, positions, known, owner, context),
  };
  return {
    condition: withArgs(check.name, args, entry, context),
    message: message ?? defaultCheckMessage(check.name),
  };
}

const EVENT_ARGS = ['name', 'context', 'userMessage'] as const;

/** Lowers `Event(name, context?, userMessage=?)` into an event action. */
export function lowerEventCall(
  call: ExpressCallNode,
  context: LoweringContext,
): Readonly<Record<string, unknown>> {
  const fail = (message: string, span: ExpressSpan = call.span): never => {
    throw new ExpressValidationError(message, { code: 'A2UI_EXPRESS_INVALID_EVENT', ...span });
  };
  const args = assignArguments(
    call.args,
    ['name', 'context'],
    new Set(EVENT_ARGS),
    'Event',
    context,
  );
  const { name, context: eventContext, userMessage } = args;
  if (typeof name !== 'string' || name.length === 0) {
    return fail('Event requires a non-empty string name.');
  }
  const isMap = (value: unknown): value is Readonly<Record<string, unknown>> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);
  const isDynamic = (value: unknown): boolean =>
    isMap(value) && (Object.hasOwn(value, '@path') || Object.hasOwn(value, '@call'));
  if (eventContext !== undefined && (!isMap(eventContext) || isDynamic(eventContext))) {
    return fail('Event context must be a map object.');
  }
  if (userMessage !== undefined && typeof userMessage !== 'string' && !isDynamic(userMessage)) {
    return fail('Event userMessage must be a string, a path or a function call.');
  }
  return {
    event: {
      name,
      ...(userMessage !== undefined ? { userMessage } : {}),
      ...(eventContext !== undefined ? { context: eventContext } : {}),
    },
  };
}

/** Lowers `Template(component, path)` and `_template(path, component)` into a template child list. */
export function lowerTemplateCall(
  call: ExpressCallNode,
  slot: InlineSlot | null,
  { evaluate }: LoweringContext,
): Readonly<Record<string, unknown>> {
  const order = call.callee === '_template' ? ['path', 'componentId'] : ['componentId', 'path'];
  const args = new Map<string, unknown>();
  let position = 0;
  for (const arg of call.args) {
    const name = arg.name === 'component' ? 'componentId' : arg.name ?? order[position++];
    if (name !== 'componentId' && name !== 'path') {
      throw new ExpressValidationError(
        `Unknown ${call.callee} argument "${name ?? call.args.length}".`,
        arg.span,
      );
    }
    assertNotAssigned(args, name, call.callee, arg.span);
    args.set(
      name,
      evaluate(
        arg.value,
        slot && name === 'componentId' ? { ...slot, inlineId: `${slot.inlineId}_item` } : null,
      ),
    );
  }
  const componentId = args.get('componentId');
  const binding = args.get('path');
  const path = typeof binding === 'object' && binding !== null
    ? (binding as Readonly<Record<string, unknown>>)['@path']
    : binding;
  if (typeof componentId !== 'string' || typeof path !== 'string') {
    throw new ParseError(`${call.callee} requires a component and a data path.`, {
      code: 'A2UI_EXPRESS_INVALID_TEMPLATE',
      ...call.span,
    });
  }
  return { componentId, path: assertSafeExpressReadPath(path, call.span) };
}
