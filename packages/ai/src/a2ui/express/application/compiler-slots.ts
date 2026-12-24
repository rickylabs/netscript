/**
 * Derives the schema of a place inside a property, and fits a value to the schema of its place.
 *
 * @module
 */

import { isRecord } from '../../domain/schema-primitives.ts';
import type { InlineSlot, PropertySchema } from './compiler-context.ts';

const CHILD_SCHEMA: PropertySchema = { type: 'string', kind: 'child', allowBinding: false };

function itemProperties(schema: PropertySchema | undefined): PropertySchema | undefined {
  return isRecord(schema?.itemProperties) ? schema.itemProperties : undefined;
}

/** Returns the place of a list element. An element of a child list is a component. */
export function itemSlot(slot: InlineSlot | null, position: number): InlineSlot | null {
  if (slot === null) return null;
  const { schema } = slot;
  return {
    inlineId: `${slot.inlineId}_${position}`,
    schema: schema?.kind === 'childList' ? CHILD_SCHEMA : schema,
    deferred: slot.deferred,
  };
}

/** Returns the place of a map entry, with the schema that the catalog declares for the key. */
export function propertySlot(slot: InlineSlot | null, key: string): InlineSlot | null {
  if (slot === null) return null;
  const properties = itemProperties(slot.schema);
  const schema = properties && Object.hasOwn(properties, key) ? properties[key] : undefined;
  return {
    inlineId: `${slot.inlineId}_${key}`,
    ...(isRecord(schema) ? { schema } : {}),
    deferred: slot.deferred,
  };
}

/**
 * Turns the short forms of Express into the shape that the catalog declares.
 *
 * A function call in an action slot becomes `{ functionCall }`, and a text in a list of options
 * becomes `{ label, value }`. It works on the value, so a variable gets the same treatment.
 */
export function fitValueToSlot(value: unknown, schema: PropertySchema | undefined): unknown {
  if (schema?.kind === 'action' && isRecord(value) && typeof value['@call'] === 'string') {
    return { functionCall: value };
  }
  const properties = itemProperties(schema);
  if (!Array.isArray(value) || properties === undefined) return value;
  return value.map((item) => {
    if (typeof item === 'string' && schema?.kind === 'options') return { label: item, value: item };
    if (!isRecord(item)) return item;
    return Object.fromEntries(
      Object.entries(item).map(([key, entry]) => {
        const entrySchema = Object.hasOwn(properties, key) ? properties[key] : undefined;
        return [key, isRecord(entrySchema) ? fitValueToSlot(entry, entrySchema) : entry];
      }),
    );
  });
}
