/**
 * Lowers expressions to the values that A2UI messages carry.
 *
 * @module
 */

import {
  declaredArguments,
  defaultCheckMessage,
  SYSTEM_FUNCTIONS,
  takesComponentValue,
} from '../../application/catalog-values.ts';
import type { A2uiFunctionCall } from '../../domain/types.ts';
import { safeName } from '../../domain/schema/safe-text.ts';
import { type SizeBudget, sizeOfData } from '../../inference/domain/size-budget.ts';
import { invalid, type SourcePosition } from '../domain/errors.ts';
import type { Expression, ExpressionArgument } from '../domain/expression.ts';
import {
  assertActiveCatalog,
  type ElementalCatalogs,
  findFunction,
  type FunctionEntry,
  itemSchema,
  type PropertySchema,
} from './catalog-index.ts';

/** What an expression needs to know about its surface. */
export interface LowerContext {
  readonly catalogs: ElementalCatalogs;
  /** Catalog in which a name is looked up first. */
  readonly surfaceCatalogId: string;
  /**
   * Whether components and calls always name their catalog.
   *
   * An update has no place for the catalog of its surface, so nothing can be left out when several
   * catalogs are active.
   */
  readonly namesEveryCatalog: boolean;
  /** Limits what the document may repeat. */
  readonly budget: SizeBudget<SourcePosition>;
}

type CallExpression = Extract<Expression, { readonly kind: 'call' }>;

/** Name of the call that describes an event instead of a function. */
export const EVENT_NAME = 'Event';
const EVENT_ARGUMENTS = ['name', 'context', 'userMessage'] as const;

/** Schema of a value that no catalog describes, such as an argument. */
const UNDESCRIBED: PropertySchema = {};

/** Returns the catalog ID that the wire needs, or nothing when the surface implies it. */
export function wireCatalogId(context: LowerContext, catalogId: string): string | undefined {
  return context.namesEveryCatalog || catalogId !== context.surfaceCatalogId
    ? catalogId
    : undefined;
}

function assignArguments(
  args: readonly ExpressionArgument[],
  order: readonly string[],
  owner: string,
  position?: SourcePosition,
): ReadonlyMap<string, Expression> {
  if (args.length > order.length && args.some(({ name }) => name === undefined)) {
    throw invalid('ARGUMENTS', `${owner} takes no argument without a name here.`, position);
  }
  return new Map(args.map(({ name, value }, index) => [name ?? order[index]!, value]));
}

function lowerArguments(
  args: ReadonlyMap<string, Expression>,
  context: LowerContext,
  position?: SourcePosition,
): Readonly<Record<string, unknown>> {
  return Object.fromEntries(
    [...args].map(([name, value]) => [name, lowerValue(value, UNDESCRIBED, context, position)]),
  );
}

function writeCall(
  name: string,
  args: Readonly<Record<string, unknown>>,
  catalogId?: string,
): A2uiFunctionCall {
  return {
    '@call': name,
    ...(Object.keys(args).length > 0 ? { args } : {}),
    ...(catalogId === undefined ? {} : { catalogId }),
  };
}

/** Splits `catalogId: '…'` from the arguments, and finds the function. */
function resolveCall(
  { name, args }: CallExpression,
  context: LowerContext,
  position?: SourcePosition,
): FunctionEntry & { readonly rest: readonly ExpressionArgument[] } {
  const named = args.find((arg) => arg.name === 'catalogId')?.value;
  const catalogId = named?.kind === 'literal' ? named.value : undefined;
  if (named && typeof catalogId !== 'string') {
    throw invalid(
      'ARGUMENTS',
      `The "catalogId" of "${safeName(name)}" has to be a text.`,
      position,
    );
  }
  if (typeof catalogId === 'string') assertActiveCatalog(context.catalogs, catalogId, position);
  const entry = findFunction(
    context.catalogs,
    context.surfaceCatalogId,
    name,
    catalogId as string | undefined,
  );
  if (!entry) {
    throw invalid(
      'UNKNOWN_FUNCTION',
      `No active catalog declares the function "${safeName(name)}".`,
      position,
    );
  }
  return { ...entry, rest: args.filter((arg) => arg.name !== 'catalogId') };
}

/** Lists the arguments of a function in their order. */
function argumentOrder({ schema }: FunctionEntry): readonly string[] {
  return schema.argOrder ?? schema.requiredArgs ?? [];
}

function lowerCall(
  call: CallExpression,
  context: LowerContext,
  position?: SourcePosition,
): A2uiFunctionCall {
  const owner = `The function "${call.name}"`;
  if (call.name.startsWith('@')) {
    const order = Object.hasOwn(SYSTEM_FUNCTIONS, call.name)
      ? SYSTEM_FUNCTIONS[call.name]
      : undefined;
    if (!order) throw invalid('UNKNOWN_FUNCTION', `${owner} is not one of A2UI.`, position);
    const args = assignArguments(call.args, order, owner, position);
    return writeCall(call.name, lowerArguments(args, context, position));
  }
  const entry = resolveCall(call, context, position);
  const args = assignArguments(entry.rest, argumentOrder(entry), owner, position);
  return writeCall(
    call.name,
    lowerArguments(args, context, position),
    wireCatalogId(context, entry.catalogId),
  );
}

function lowerEvent(
  { args }: CallExpression,
  context: LowerContext,
  position?: SourcePosition,
): Readonly<Record<string, unknown>> {
  const event = lowerArguments(
    assignArguments(args, EVENT_ARGUMENTS, `"${EVENT_NAME}"`, position),
    context,
    position,
  );
  return { event };
}

/**
 * Lowers an expression to a value.
 *
 * @param schema Declaration of the place in its catalog. Nothing when the component declares none,
 * so that any value may stand there.
 */
export function lowerValue(
  expression: Expression,
  schema: PropertySchema | undefined,
  context: LowerContext,
  position?: SourcePosition,
): unknown {
  const lower = (value: Expression, place: PropertySchema = UNDESCRIBED): unknown =>
    lowerValue(value, place, context, position);
  switch (expression.kind) {
    case 'literal':
      return expression.value;
    case 'path':
      return { '@path': expression.path };
    case 'list':
      return expression.items.map((item) => {
        if (item.kind === 'map') {
          return Object.fromEntries(
            [...item.entries].map(([key, value]) => [key, lower(value, itemSchema(schema, key))]),
          );
        }
        // A list of options may hold texts. Each one is both the label and the value.
        const isOption = schema?.kind === 'options' && item.kind === 'literal' &&
          typeof item.value === 'string';
        return isOption ? { label: item.value, value: item.value } : lower(item);
      });
    case 'map':
      return Object.fromEntries([...expression.entries].map(([key, value]) => [key, lower(value)]));
    case 'call':
      if (expression.name === EVENT_NAME) {
        if (schema !== undefined && schema.kind !== 'action') {
          throw invalid(
            'MISPLACED_EVENT',
            'An "Event" belongs into the attribute of an action.',
            position,
          );
        }
        return lowerEvent(expression, context, position);
      }
      return schema?.kind === 'action'
        ? { functionCall: lowerCall(expression, context, position) }
        : lowerCall(expression, context, position);
  }
}

/** Lowers one call of the attribute `checks`. */
function lowerCheck(
  call: CallExpression,
  componentValue: unknown,
  context: LowerContext,
  position?: SourcePosition,
): Readonly<Record<string, unknown>> {
  const entry = resolveCall(call, context, position);
  const declared = declaredArguments(entry.schema);
  const message = declared?.has('message')
    ? undefined
    : entry.rest.find(({ name }) => name === 'message')?.value;
  const rest = message ? entry.rest.filter(({ value }) => value !== message) : entry.rest;
  const hasNames = rest.some(({ name }) => name !== undefined);
  const isValueGiven = hasNames
    ? rest.some(({ name }) => name === 'value')
    : rest[0]?.value.kind === 'path';
  const takesValue = takesComponentValue(entry.schema) && componentValue !== undefined &&
    !isValueGiven;
  if (takesValue) context.budget.copy(sizeOfData(componentValue), position);
  const order = argumentOrder(entry).filter((name) => !takesValue || name !== 'value');
  const args = assignArguments(rest, order, `The check "${call.name}"`, position);
  return {
    condition: writeCall(call.name, {
      ...(takesValue ? { value: componentValue } : {}),
      ...lowerArguments(args, context, position),
    }, wireCatalogId(context, entry.catalogId)),
    message: message
      ? lowerValue(message, UNDESCRIBED, context, position)
      : defaultCheckMessage(call.name),
  };
}

/**
 * Lowers the attribute `checks` to a list of rules.
 *
 * A call takes the value of its component where the function has an argument `value` and the call
 * does not give it. A map `{condition: …, message: '…'}` stays as it is.
 */
export function lowerChecks(
  expression: Expression,
  componentValue: unknown,
  context: LowerContext,
  position?: SourcePosition,
): readonly unknown[] {
  if (expression.kind !== 'list') {
    throw invalid(
      'CHECKS',
      'The attribute "checks" takes a list, such as "{[required()]}".',
      position,
    );
  }
  return expression.items.map((item) =>
    item.kind === 'call'
      ? lowerCheck(item, componentValue, context, position)
      : lowerValue(item, UNDESCRIBED, context, position)
  );
}
