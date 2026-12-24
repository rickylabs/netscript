/**
 * Slots: the typed values that a screen shows.
 *
 * @module
 */

import { isRecord } from '../../domain/schema-primitives.ts';

/** Longest text that a slot takes, unless the slot sets another limit. */
export const DEFAULT_MAX_TEXT_LENGTH = 2_000;

/** Longest list that a slot takes, unless the slot sets another limit. */
export const DEFAULT_MAX_ITEMS = 50;

/** A field in the items of a list slot. Every item has every field. */
export type A2uiSlotField =
  | {
    readonly type: 'text';
    readonly description?: string;
    /** Longest text in characters. The default is 2,000. */
    readonly maxLength?: number;
  }
  | {
    readonly type: 'number';
    readonly description?: string;
    readonly min?: number;
    readonly max?: number;
  }
  | { readonly type: 'boolean'; readonly description?: string }
  | {
    readonly type: 'choice';
    readonly description?: string;
    /** The allowed values. */
    readonly options: readonly string[];
  };

/** A slot with items, such as the lines of an order. */
export interface A2uiListSlot {
  /** Marks a list. */
  readonly type: 'list';
  /** What the list holds. A model reads it. */
  readonly description?: string;
  /** The fields of an item. */
  readonly fields: Readonly<Record<string, A2uiSlotField>>;
  /** Longest list. The default is 50. */
  readonly maxItems?: number;
}

/** One slot of a screen. */
export type A2uiSlot = (A2uiSlotField | A2uiListSlot) & {
  /** Whether the screen makes no sense without the value. The default is `false`. */
  readonly required?: boolean;
  /**
   * JSON pointer into the facts of a decision router.
   *
   * The router then reads the value from there and asks no question about the slot.
   */
  readonly from?: string;
};

/** The slots of a screen, by name. */
export type A2uiSlots = Readonly<Record<string, A2uiSlot>>;

/** The TypeScript type of the values that a slot takes. */
export type A2uiSlotValue<Slot> = Slot extends
  { readonly type: 'list'; readonly fields: infer Fields }
  ? readonly { readonly [Name in keyof Fields]: A2uiSlotValue<Fields[Name]> }[]
  : Slot extends { readonly type: 'text' } ? string
  : Slot extends { readonly type: 'number' } ? number
  : Slot extends { readonly type: 'boolean' } ? boolean
  : Slot extends { readonly type: 'choice'; readonly options: readonly (infer Option)[] } ? Option
  : never;

/** The values of a screen. A slot without `required: true` may be missing. */
export type A2uiSlotValues<Slots extends A2uiSlots> =
  & {
    readonly [
      Name in keyof Slots as Slots[Name] extends { readonly required: true } ? Name : never
    ]: A2uiSlotValue<Slots[Name]>;
  }
  & {
    readonly [
      Name in keyof Slots as Slots[Name] extends { readonly required: true } ? never : Name
    ]?: A2uiSlotValue<Slots[Name]>;
  };

type FieldData = string | number | boolean;

/** Any value that a slot can hold. */
export type SlotData = FieldData | readonly Readonly<Record<string, FieldData>>[];

/** A value that fits, or why it does not, as the end of a sentence. */
export type SlotReading<Value = SlotData> =
  | { readonly ok: true; readonly value: Value }
  | { readonly ok: false; readonly problem: string };

function refuse(problem: string): { readonly ok: false; readonly problem: string } {
  return { ok: false, problem };
}

function readField(value: unknown, field: A2uiSlotField): SlotReading<FieldData> {
  switch (field.type) {
    case 'text':
      if (typeof value !== 'string') return refuse('is not a text');
      return value.length > (field.maxLength ?? DEFAULT_MAX_TEXT_LENGTH)
        ? refuse('is longer than the slot allows')
        : { ok: true, value };
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) return refuse('is not a number');
      return value < (field.min ?? -Infinity) || value > (field.max ?? Infinity)
        ? refuse('is outside the range of the slot')
        : { ok: true, value };
    case 'boolean':
      return typeof value === 'boolean' ? { ok: true, value } : refuse('is not true or false');
    case 'choice':
      return typeof value === 'string' && field.options.includes(value)
        ? { ok: true, value }
        : refuse('is not one of the declared options');
  }
}

/**
 * Reads a value for a slot.
 *
 * @param isOpen Whether the items of a list may have fields that the slot does not declare. The
 * result never has them.
 */
export function readSlotValue(value: unknown, slot: A2uiSlot, isOpen = false): SlotReading {
  if (slot.type !== 'list') return readField(value, slot);
  if (!Array.isArray(value)) return refuse('is not a list');
  if (value.length > (slot.maxItems ?? DEFAULT_MAX_ITEMS)) {
    return refuse('has more items than the slot allows');
  }
  const items: Record<string, FieldData>[] = [];
  for (const item of value) {
    if (!isRecord(item)) return refuse('has an item that is not a map');
    if (!isOpen && Object.keys(item).some((name) => !Object.hasOwn(slot.fields, name))) {
      return refuse('has an item with a field that the slot does not declare');
    }
    const copy: Record<string, FieldData> = {};
    for (const [name, field] of Object.entries(slot.fields)) {
      if (!Object.hasOwn(item, name)) return refuse(`has an item without the field "${name}"`);
      const reading = readField(item[name], field);
      if (!reading.ok) return refuse(`has an item whose field "${name}" ${reading.problem}`);
      copy[name] = reading.value;
    }
    items.push(copy);
  }
  return { ok: true, value: items };
}
