/**
 * @module kernel/adapters/database/adoption/prisma/column-types
 *
 * Maps a Prisma scalar and its `@db.*` type to the PostgreSQL type that Prisma Migrate creates, and
 * to the Drizzle column that has exactly this type.
 */

import type { SchemaCode } from '../drizzle/schema-code.ts';

/** PostgreSQL type of one column, without its list brackets. */
export interface ColumnType {
  /** Type as PostgreSQL reports it, such as `timestamp(3) without time zone`. */
  readonly sqlType: string;
  /** Drizzle column. The name is a TypeScript literal. */
  readonly build: (name: string, code: SchemaCode) => string;
  /** Zod expression for a value in a response. */
  readonly zod: string;
  /** How Drizzle passes the value to the application. */
  readonly value: 'bigint' | 'boolean' | 'buffer' | 'date' | 'json' | 'number' | 'string';
}

type NativeType = (args: readonly number[]) => ColumnType | undefined;

const DATE_TIME = 'z.iso.datetime({ precision: 3 })';

function options(entries: Readonly<Record<string, number | string | true | undefined>>): string {
  const parts = Object.entries(entries).flatMap(([key, value]) =>
    value === undefined ? [] : [`${key}: ${typeof value === 'string' ? `'${value}'` : value}`]
  );
  return parts.length === 0 ? '' : `, { ${parts.join(', ')} }`;
}

/** Column of a type that takes no argument. */
function plain(type: ColumnType): NativeType {
  return (args) => args.length === 0 ? type : undefined;
}

/** Column of a type with one optional argument, such as `varchar(20)`. */
function sized(write: (size: number | undefined) => ColumnType): NativeType {
  return (args) => args.length <= 1 ? write(args[0]) : undefined;
}

const text: ColumnType = {
  sqlType: 'text',
  build: (name, code) => `${code.pg('text')}(${name})`,
  zod: 'z.string()',
  value: 'string',
};

function custom(sqlType: string, value: 'number' | 'string'): ColumnType {
  return {
    sqlType,
    build: (name, code) => `${code.customType(sqlType, value)}(${name})`,
    zod: value === 'number' ? 'z.number()' : 'z.string()',
    value,
  };
}

function integerType(name: 'integer' | 'smallint'): ColumnType {
  return {
    sqlType: name,
    build: (column, code) => `${code.pg(name)}(${column})`,
    zod: 'z.int()',
    value: 'number',
  };
}

function floatType(name: 'doublePrecision' | 'real', sqlType: string): ColumnType {
  return {
    sqlType,
    build: (column, code) => `${code.pg(name)}(${column})`,
    zod: 'z.number()',
    value: 'number',
  };
}

function decimalType(precision?: number, scale = 0): ColumnType {
  const fraction = precision === undefined
    ? '(?:\\.\\d+)?'
    : scale > 0
    ? `(?:\\.\\d{1,${scale}})?`
    : '';
  const digits = precision === undefined ? '+' : `{1,${Math.max(1, precision - scale)}}`;
  return {
    sqlType: precision === undefined ? 'numeric' : `numeric(${precision},${scale})`,
    build: (name, code) =>
      `${code.pg('numeric')}(${name}${
        options({ precision, scale: precision === undefined ? undefined : scale })
      })`,
    zod: `z.string().regex(/^-?\\d${digits}${fraction}$/)`,
    value: 'string',
  };
}

function timestampType(precision: number | undefined, zone: boolean): ColumnType {
  const size = precision === undefined ? '' : `(${precision})`;
  return {
    sqlType: `timestamp${size} ${zone ? 'with' : 'without'} time zone`,
    build: (name, code) =>
      `${code.pg('timestamp')}(${name}${options({ precision, withTimezone: zone || undefined })})`,
    zod: DATE_TIME,
    value: 'date',
  };
}

function timeType(precision: number | undefined, zone: boolean): ColumnType {
  const size = precision === undefined ? '' : `(${precision})`;
  return {
    sqlType: `time${size} ${zone ? 'with' : 'without'} time zone`,
    build: (name, code) =>
      `${code.pg('time')}(${name}${options({ precision, withTimezone: zone || undefined })})`,
    zod: 'z.string()',
    value: 'string',
  };
}

function jsonType(name: 'json' | 'jsonb'): ColumnType {
  return {
    sqlType: name,
    build: (column, code) => `${code.pg(name)}(${column})`,
    zod: 'z.unknown()',
    value: 'json',
  };
}

const varBit = (size?: number): ColumnType =>
  custom(size === undefined ? 'bit varying' : `bit varying(${size})`, 'string');

/** Types that each Prisma scalar can have. The first one is the default of Prisma. */
const SCALARS: Readonly<Record<string, Readonly<Record<string, NativeType>>>> = {
  String: {
    Text: plain(text),
    Char: sized((length = 1) => ({
      ...text,
      sqlType: `character(${length})`,
      build: (name, code) => `${code.pg('char')}(${name}${options({ length })})`,
    })),
    VarChar: sized((length) => ({
      ...text,
      sqlType: length === undefined ? 'character varying' : `character varying(${length})`,
      build: (name, code) => `${code.pg('varchar')}(${name}${options({ length })})`,
    })),
    Bit: sized((dimensions = 1) => ({
      ...text,
      sqlType: `bit(${dimensions})`,
      build: (name, code) => `${code.pg('bit')}(${name}${options({ dimensions })})`,
    })),
    VarBit: sized(varBit),
    Uuid: plain({
      ...text,
      sqlType: 'uuid',
      build: (name, code) => `${code.pg('uuid')}(${name})`,
      zod: 'z.guid()',
    }),
    Xml: plain(custom('xml', 'string')),
    Inet: plain({
      ...text,
      sqlType: 'inet',
      build: (name, code) => `${code.pg('inet')}(${name})`,
    }),
    Citext: plain(custom('citext', 'string')),
  },
  Int: {
    Integer: plain(integerType('integer')),
    SmallInt: plain(integerType('smallint')),
    Oid: plain(custom('oid', 'number')),
  },
  BigInt: {
    BigInt: plain({
      sqlType: 'bigint',
      build: (name, code) => `${code.pg('bigint')}(${name}, { mode: 'bigint' })`,
      zod: 'z.bigint()',
      value: 'bigint',
    }),
  },
  Float: {
    DoublePrecision: plain(floatType('doublePrecision', 'double precision')),
    Real: plain(floatType('real', 'real')),
  },
  Decimal: {
    Decimal: (args) => args.length <= 2 ? decimalType(args[0], args[1]) : undefined,
    Money: plain(custom('money', 'string')),
  },
  Boolean: {
    Boolean: plain({
      sqlType: 'boolean',
      build: (name, code) => `${code.pg('boolean')}(${name})`,
      zod: 'z.boolean()',
      value: 'boolean',
    }),
  },
  DateTime: {
    Timestamp: sized((precision) => timestampType(precision, false)),
    Timestamptz: sized((precision) => timestampType(precision, true)),
    Date: plain({
      sqlType: 'date',
      build: (name, code) => `${code.pg('date')}(${name}, { mode: 'date' })`,
      zod: DATE_TIME,
      value: 'date',
    }),
    Time: sized((precision) => timeType(precision, false)),
    Timetz: sized((precision) => timeType(precision, true)),
  },
  Json: {
    JsonB: plain(jsonType('jsonb')),
    Json: plain(jsonType('json')),
  },
  Bytes: {
    ByteA: plain({
      sqlType: 'bytea',
      build: (name, code) => `${code.pg('bytea')}(${name})`,
      zod: 'z.string()',
      value: 'buffer',
    }),
  },
};

/** Arguments that Prisma uses when a field has no `@db.*` attribute. */
const DEFAULT_ARGUMENTS: Readonly<Record<string, readonly number[]>> = {
  Decimal: [65, 30],
  DateTime: [3],
};

/** Whether a field type is a Prisma scalar. */
export function isPrismaScalar(type: string): boolean {
  return Object.hasOwn(SCALARS, type);
}

/**
 * Find the column type of a scalar field.
 *
 * @param scalar Prisma scalar, such as `DateTime`.
 * @param native Name and arguments of its `@db.*` attribute.
 * @returns The type, or `undefined` when the scalar cannot have it.
 */
export function scalarColumnType(
  scalar: string,
  native?: { readonly name: string; readonly args: readonly number[] },
): ColumnType | undefined {
  const types = SCALARS[scalar];
  if (native) {
    return Object.hasOwn(types, native.name) ? types[native.name](native.args) : undefined;
  }
  return Object.values(types)[0](DEFAULT_ARGUMENTS[scalar] ?? []);
}

/** Column type of an `Unsupported("...")` field, which has its PostgreSQL type as text. */
export function unsupportedColumnType(sqlType: string): ColumnType {
  return { ...custom(sqlType, 'string'), zod: 'z.unknown()' };
}

/** Column type of an enum. */
export function enumColumnType(
  sqlType: string,
  symbol: string,
  zod: string,
): ColumnType {
  return { sqlType, build: (name) => `${symbol}(${name})`, zod, value: 'string' };
}

/** Drizzle column that takes its values from a sequence. */
export function serialColumnType(type: ColumnType): ColumnType | undefined {
  const serial = {
    integer: ['serial', ''],
    smallint: ['smallserial', ''],
    bigint: ['bigserial', `, { mode: 'bigint' }`],
  } as const;
  if (!Object.hasOwn(serial, type.sqlType)) return undefined;
  const [name, config] = serial[type.sqlType as keyof typeof serial];
  return { ...type, build: (column, code) => `${code.pg(name)}(${column}${config})` };
}
