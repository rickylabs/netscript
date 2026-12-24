/**
 * Defines screens and checks them before a model can choose one.
 *
 * @module
 */

import { BASIC_CATALOG_DEFINITION } from '../../domain/basic-catalog.ts';
import { parseJsonPointer } from '../../domain/json-pointer.ts';
import { type A2uiComponentNode, isValidUax31Identifier } from '../../domain/types.ts';
import { A2uiInferenceError } from '../../inference/domain/errors.ts';
import type { A2uiScreen, A2uiScreenDefinition } from '../domain/screen.ts';
import type { A2uiSlot, A2uiSlotField, A2uiSlots, A2uiSlotValues } from '../domain/slots.ts';
import { layoutProblem } from './layout-check.ts';

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const FORBIDDEN_NAMES = new Set(['__proto__', 'constructor', 'prototype']);

/** Answer of a decision model when no option fits. No screen can have this ID. */
export const NO_OPTION = 'none';

function isLimit(value: number | undefined): boolean {
  return value === undefined || (Number.isSafeInteger(value) && value > 0);
}

function fieldProblem(field: A2uiSlotField): string | undefined {
  switch (field.type) {
    case 'text':
      return isLimit(field.maxLength) ? undefined : 'needs a positive "maxLength"';
    case 'choice':
      return field.options.length === 0 || new Set(field.options).size !== field.options.length
        ? 'needs options that differ'
        : undefined;
    case 'number':
      return (field.min ?? -Infinity) <= (field.max ?? Infinity)
        ? undefined
        : 'has a "min" above its "max"';
    case 'boolean':
      return undefined;
    default:
      return 'has an unknown type';
  }
}

function slotDefinitionProblem(slot: A2uiSlot): string | undefined {
  if (slot.from !== undefined) {
    try {
      if (!parseJsonPointer(slot.from).absolute) return 'needs an absolute pointer as "from"';
    } catch {
      return 'needs a valid JSON pointer as "from"';
    }
  }
  if (slot.type !== 'list') return fieldProblem(slot);
  if (!isLimit(slot.maxItems)) return 'needs a positive "maxItems"';
  const fields = Object.entries(slot.fields);
  if (fields.length === 0) return 'needs at least one field';
  for (const [name, field] of fields) {
    if (!isName(name)) return `has a field "${name}" that is not an identifier`;
    const problem = fieldProblem(field);
    if (problem) return `has a field "${name}" that ${problem}`;
  }
  return undefined;
}

function isName(name: string): boolean {
  return isValidUax31Identifier(name) && !FORBIDDEN_NAMES.has(name);
}

function invalid(id: string, problem: string): A2uiInferenceError {
  return new A2uiInferenceError('validation', `The screen "${id}" ${problem}.`, {
    code: 'A2UI_SCREEN_INVALID',
  });
}

/**
 * Defines a screen that a decision model or a language model can choose.
 *
 * The components, the slots and every path between them are checked here, so a mistake in a layout
 * fails when the module loads and not in front of a user. A layout that is a function is checked
 * each time it runs.
 *
 * @throws {A2uiInferenceError} With the code `A2UI_SCREEN_INVALID`.
 * @example Define the state of an order
 * ```ts
 * import { defineA2uiScreen } from '@netscript/ai/a2ui/decision';
 *
 * const orderStatus = defineA2uiScreen({
 *   id: 'order-status',
 *   description: 'The state of one order: its number and its status.',
 *   slots: {
 *     number: { type: 'text', description: 'Order number', required: true },
 *     status: { type: 'choice', options: ['open', 'shipped', 'delivered'], required: true },
 *   },
 *   components: [
 *     { id: 'root', component: 'Column', children: ['number', 'status'] },
 *     { id: 'number', component: 'Text', text: { '@path': '/number' } },
 *     { id: 'status', component: 'Text', text: { '@path': '/status' }, variant: 'caption' },
 *   ],
 * });
 * orderStatus.isFixed; // true
 * ```
 */
export function defineA2uiScreen<const Slots extends A2uiSlots>(
  definition: A2uiScreenDefinition<Slots>,
): A2uiScreen<Slots> {
  const { id, description, slots, components } = definition;
  const catalogs = definition.catalogs ?? [BASIC_CATALOG_DEFINITION];
  if (!ID_PATTERN.test(id) || id === NO_OPTION || FORBIDDEN_NAMES.has(id)) {
    throw new A2uiInferenceError(
      'validation',
      `The ID of a screen has letters, digits, "-", "_" or ".", and is not "${NO_OPTION}" or a prototype key.`,
      { code: 'A2UI_SCREEN_INVALID' },
    );
  }
  if (description.trim() === '') throw invalid(id, 'needs a description');
  if (catalogs.length === 0) throw invalid(id, 'needs a catalog');
  for (const [name, slot] of Object.entries(slots)) {
    if (!isName(name)) throw invalid(id, `has a slot "${name}" that is not an identifier`);
    const problem = slotDefinitionProblem(slot);
    if (problem) throw invalid(id, `has a slot "${name}" that ${problem}`);
  }

  const isFixed = typeof components !== 'function';
  if (isFixed) {
    const problem = layoutProblem(components, catalogs, slots);
    if (problem) throw invalid(id, problem);
  }
  return Object.freeze({
    id,
    description,
    catalogs,
    slots,
    isFixed,
    layout(values: A2uiSlotValues<Slots>): readonly A2uiComponentNode[] {
      // A copy, so that a change to one surface cannot reach the next one.
      if (typeof components !== 'function') return structuredClone(components);
      const nodes = components(values);
      const problem = layoutProblem(nodes, catalogs, slots);
      if (problem === undefined) return structuredClone(nodes);
      // The layout can copy a value into an ID or a path, so the details stay in the cause.
      throw new A2uiInferenceError('validation', `The layout of "${id}" is not valid.`, {
        code: 'A2UI_SCREEN_INVALID',
        cause: invalid(id, problem),
      });
    },
  });
}
