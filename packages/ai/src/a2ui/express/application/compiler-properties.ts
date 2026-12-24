/**
 * Assigns the arguments of a component call to the properties that its catalog declares.
 *
 * @module
 */

import type { A2uiComponentSchema } from '../../domain/types.ts';
import type {
  ExpressCallArgNode,
  ExpressCallNode,
  ExpressCheckNode,
  ExpressExpressionNode,
} from '../domain/ast.ts';
import { ExpressValidationError } from '../domain/errors.ts';
import { isSkippedArg } from './compiler-calls.ts';
import {
  assertNotAssigned,
  assertSafeExpressKey,
  type PropertySchema,
} from './compiler-context.ts';

/** Arguments that set the envelope of a component instead of a property. */
export type EnvelopeKey = 'id' | 'catalogId' | 'extensions' | 'accessibility';

const ENVELOPE_KEYS: ReadonlySet<string> = new Set<EnvelopeKey>([
  'id',
  'catalogId',
  'extensions',
  'accessibility',
]);

/** Arguments of a component call, sorted by what they set. */
export interface ComponentArguments {
  /** Values of the envelope. */
  readonly envelope: ReadonlyMap<EnvelopeKey, ExpressCallArgNode>;
  /** Values of the declared properties, in the order of the source. */
  readonly properties: ReadonlyMap<string, ExpressCallArgNode>;
  /** Check rules, from any position. */
  readonly checks: readonly ExpressCheckNode[];
}

/**
 * Splits the envelope from the other arguments.
 *
 * A declared property of the same name goes first, except for `catalogId=`, which decides what is
 * declared. A property called `catalogId` can only be given by position.
 */
export function readEnvelope(
  call: ExpressCallNode,
  schema?: A2uiComponentSchema,
): {
  readonly envelope: ReadonlyMap<EnvelopeKey, ExpressCallArgNode>;
  readonly rest: readonly ExpressCallArgNode[];
} {
  const declared = schema?.properties ?? {};
  const envelope = new Map<EnvelopeKey, ExpressCallArgNode>();
  const rest: ExpressCallArgNode[] = [];
  for (const arg of call.args) {
    const { name } = arg;
    const isProperty = name !== undefined && name !== 'catalogId' && Object.hasOwn(declared, name);
    if (name === undefined || !ENVELOPE_KEYS.has(name) || isProperty) {
      rest.push(arg);
      continue;
    }
    assertNotAssigned(envelope, name, `component "${call.callee}"`, arg.span);
    envelope.set(name as EnvelopeKey, arg);
  }
  return { envelope, rest };
}

/** Returns the checks that an argument holds, or `undefined` when it is an ordinary value. */
function checksOf({ value }: ExpressCallArgNode): readonly ExpressCheckNode[] | undefined {
  if (value.kind === 'check') return [value];
  if (value.kind !== 'array' || value.elements.length === 0) return undefined;
  const checks = value.elements.filter((element) => element.kind === 'check');
  return checks.length === value.elements.length ? checks : undefined;
}

function acceptsNumber(schema: PropertySchema): boolean {
  if (Array.isArray(schema.enum)) return schema.enum.some((value) => typeof value === 'number');
  return schema.kind === undefined &&
    (schema.type === undefined || schema.type === 'number' || schema.type === 'integer');
}

function isNumber(expr: ExpressExpressionNode): boolean {
  return expr.kind === 'literal' && typeof expr.value === 'number';
}

/**
 * Finds the property for a number that the source gives as the last argument.
 *
 * Models write `Row(children, 2)` for `Row(children, justify?, align?, gap?)`. The number skips
 * optional enums, but only when exactly one later property takes a number.
 */
function skipOptionalEnums(
  start: number,
  order: readonly string[],
  schema: A2uiComponentSchema,
  named: ReadonlySet<string | undefined>,
): number {
  const properties = schema.properties ?? {};
  const required = new Set(schema.requiredProps ?? []);
  const current = order[start];
  if (current === undefined || acceptsNumber(properties[current]!)) return start;
  const numeric = order.flatMap((name, position) =>
    position > start && !named.has(name) && acceptsNumber(properties[name]!) ? [position] : []
  );
  const [target] = numeric;
  if (target === undefined || numeric.length > 1) return start;
  const isSkippable = order.slice(start, target)
    .every((name) => !required.has(name) && Array.isArray(properties[name]!.enum));
  return isSkippable ? target : start;
}

/** Assigns positional and named arguments, and rejects what the catalog does not declare. */
export function assignComponentArguments(
  call: ExpressCallNode,
  schema: A2uiComponentSchema,
): ComponentArguments {
  const owner = `component "${call.callee}"`;
  const declared = schema.properties ?? {};
  const isOpen = Object.keys(declared).length === 0;
  const order = Object.keys(declared).filter((name) => declared[name]!.kind !== 'checks');
  const { envelope, rest } = readEnvelope(call, schema);
  const names = new Set(rest.map((arg) => arg.name));
  const checks: ExpressCheckNode[] = [];
  const values: ExpressCallArgNode[] = [];
  for (const arg of rest) {
    const found = checksOf(arg);
    if (!found) values.push(arg);
    for (const check of found ?? []) checks.push(check);
  }

  const properties = new Map<string, ExpressCallArgNode>();
  const lastPositional = values.findLast((arg) => arg.name === undefined);
  let position = 0;
  for (const arg of values) {
    let { name } = arg;
    if (name === undefined) {
      if (arg === lastPositional && isNumber(arg.value)) {
        position = skipOptionalEnums(position, order, schema, names);
      }
      name = order[position++];
      // A gap past the last property leaves nothing out.
      if (name === undefined && isSkippedArg(arg)) continue;
      if (name === undefined) {
        throw new ExpressValidationError(
          `The ${owner} takes at most ${order.length} positional arguments.`,
          { code: 'A2UI_EXPRESS_TOO_MANY_ARGS', ...arg.span },
        );
      }
    }
    assertSafeExpressKey(name, `${owner} property`, arg.span);
    if (name === 'component') {
      throw new ExpressValidationError(`"component" is reserved for the name of the ${owner}.`, {
        ...arg.span,
      });
    }
    // `checks` is a list of rules, unless the catalog declares another property of that name.
    if (name === 'checks' && (declared.checks === undefined || declared.checks.kind === 'checks')) {
      if (arg.value.kind === 'array' && arg.value.elements.length === 0) continue;
      throw new ExpressValidationError(`The checks of ${owner} must be ?check rules.`, {
        code: 'A2UI_EXPRESS_INVALID_CHECK_TARGET',
        ...arg.span,
      });
    }
    if (!isOpen && !Object.hasOwn(declared, name)) {
      throw new ExpressValidationError(
        `Property "${name}" is not a valid property of ${owner}.`,
        { code: 'A2UI_EXPRESS_UNKNOWN_PROPERTY', ...arg.span },
      );
    }
    if (isSkippedArg(arg)) continue;
    assertNotAssigned(properties, name, owner, arg.span);
    properties.set(name, arg);
  }
  return { envelope, properties, checks };
}
