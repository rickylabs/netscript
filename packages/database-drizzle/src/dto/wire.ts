import { z } from 'zod';

/** A closed JSON representation of a column or nested JSONB member. */
export type WireField =
  & {
    /** Accept an explicit null. */
    readonly nullable?: boolean;
    /** Permit an absent property, for example an optional JSONB member. */
    readonly optional?: boolean;
  }
  & (
    | { readonly kind: 'string'; readonly min: number; readonly max: number }
    | { readonly kind: 'integer' | 'boolean' | 'uuid' | 'date' | 'timestamp' }
    | { readonly kind: 'decimal'; readonly precision: number; readonly scale: number }
    | { readonly kind: 'enum'; readonly values: readonly string[] }
    | { readonly kind: 'object'; readonly fields: WireFields }
    | { readonly kind: 'array'; readonly items: WireField }
  );

/** Named fields for a strict DTO. JSONB needs an explicit object or array description. */
export interface WireFields {
  /** Property name in the wire representation. */
  readonly [name: string]: WireField;
}

const maxDepth = 16;
const maxFields = 512;
const flags = { nullable: z.boolean().optional(), optional: z.boolean().optional() };
const size = z.int().nonnegative();
const description = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('string'), min: size, max: size, ...flags }),
  z.strictObject({ kind: z.enum(['integer', 'boolean', 'uuid', 'date', 'timestamp']), ...flags }),
  z.strictObject({
    kind: z.literal('decimal'),
    precision: z.int().min(1).max(1000),
    scale: size,
    ...flags,
  }),
  z.strictObject({ kind: z.literal('enum'), values: z.array(z.string()).min(1), ...flags }),
  z.strictObject({ kind: z.literal('array'), items: z.unknown(), ...flags }),
  z.strictObject({ kind: z.literal('object'), fields: z.unknown(), ...flags }),
]);

function record(value: unknown): Record<string, unknown> {
  if (
    !value || typeof value !== 'object' ||
    (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)
  ) {
    throw new TypeError('Expected a data record.');
  }
  const result: Record<string, unknown> = Object.create(null);
  for (const name of Reflect.ownKeys(value)) {
    const prop = Object.getOwnPropertyDescriptor(value, name);
    if (
      typeof name !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ||
      Object.hasOwn(Object.prototype, name) || name === 'prototype' ||
      !prop?.enumerable || !('value' in prop)
    ) {
      throw new TypeError('Invalid DTO property.');
    }
    result[name] = prop.value;
  }
  return result;
}

// Both validators and emitters consume the same bounded, canonical field tree.
export function normalizeFields(fields: WireFields): WireFields {
  let remaining = maxFields;
  function object(value: unknown, depth: number): WireFields {
    const entries = Object.entries(record(value)).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
    if (!entries.length) throw new TypeError('Expected explicit DTO fields.');
    return Object.fromEntries(entries.map(([key, child]) => [key, parse(child, depth)]));
  }
  function parse(value: unknown, depth: number): WireField {
    if (depth > maxDepth || --remaining < 0) throw new TypeError('DTO exceeds structural limits.');
    const field = description.parse(record(value));
    switch (field.kind) {
      case 'object':
        return { ...field, fields: object(field.fields, depth + 1) };
      case 'array': {
        const items = parse(field.items, depth + 1);
        if (items.optional) throw new TypeError('Array items cannot be absent.');
        return { ...field, items };
      }
      case 'string':
        if (field.max < field.min) throw new TypeError('Invalid string bounds.');
        break;
      case 'decimal':
        if (field.scale > field.precision) throw new TypeError('Invalid decimal scale.');
        break;
      case 'enum':
        if (new Set(field.values).size !== field.values.length) {
          throw new TypeError('Duplicate enum label.');
        }
        break;
    }
    return field;
  }
  return object(fields, 1);
}

// No exponent, leading plus, whitespace, implicit rounding or floating-point conversion.
export function decimalPattern(precision: number, scale: number): string {
  const digits = precision - scale;
  const whole = digits === 0 ? '0' : `(?:0|[1-9][0-9]{0,${digits - 1}})`;
  const fraction = scale === 0 ? '' : `(?:[.][0-9]{1,${scale}})?`;
  return `^-?${whole}${fraction}$`;
}

function scalar(field: WireField, storage: boolean): z.ZodType {
  switch (field.kind) {
    case 'string':
      return z.string().min(field.min).max(field.max);
    case 'integer':
      return z.int();
    case 'boolean':
      return z.boolean();
    case 'uuid':
      return z.uuid();
    case 'decimal':
      return z.string().regex(new RegExp(decimalPattern(field.precision, field.scale)));
    case 'enum':
      return z.enum(field.values);
    case 'date': {
      const date = z.iso.date();
      return storage
        ? z.codec(date, z.date().refine((d) => d.toISOString().endsWith('T00:00:00.000Z')), {
          decode: (s) => new Date(s),
          encode: (d) => d.toISOString().slice(0, 10),
        })
        : date;
    }
    case 'timestamp': {
      const time = z.iso.datetime({ precision: 3 });
      return storage
        ? z.codec(time, z.date(), {
          decode: (s) => new Date(s),
          encode: (d) => d.toISOString(),
        })
        : time;
    }
    case 'object':
      return buildObject(field.fields, false);
    case 'array':
      return z.array(buildField(field.items, false));
  }
}

function buildField(field: WireField, storage: boolean): z.ZodType {
  const schema = scalar(field, storage);
  const value = field.nullable ? schema.nullable() : schema;
  return field.optional ? value.exactOptional() : value;
}

function buildObject(fields: WireFields, storage: boolean) {
  return z.strictObject(Object.fromEntries(
    Object.entries(fields).map(([key, field]) => [key, buildField(field, storage)]),
  ));
}

/** A schema for decoding wire input and encoding database rows. */
export interface WireCodec {
  /** Validate a DTO and return the storage row. */
  parse(input: unknown): Record<string, unknown>;
  /** Validate a DTO and retain the error for malformed inputs. */
  safeParse(
    input: unknown,
  ): { success: true; data: Record<string, unknown> } | { success: false; error: Error };
  /** Validate and encode a storage row into a DTO. */
  encode(row: Record<string, unknown>): Record<string, unknown>;
}

/**
 * Parse wire values into storage rows and encode rows with the returned schema's encode method.
 * Top-level dates use UTC Date objects. JSONB dates remain strings. Timestamps use UTC milliseconds.
 *
 * @param fields Wire format for each projected property.
 * @returns Validator for decoding a DTO and encoding a storage row.
 * @example
 * ```ts
 * import { wireCodec } from '@netscript/database-drizzle/dto';
 * const day = wireCodec({ posted: { kind: 'date' } });
 * const row = day.parse({ posted: '2024-02-29' });
 * day.encode(row);
 * ```
 */
export function wireCodec(
  fields: WireFields,
): WireCodec {
  return buildObject(normalizeFields(fields), true);
}
