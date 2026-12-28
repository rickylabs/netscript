/**
 * @module kernel/adapters/database/adoption/prisma/column-resolver
 *
 * Works out one table column from a Prisma field and all of its attributes.
 */

import { normalizePgTypeName } from '../../drizzle/catalog-matcher.ts';
import { columnDefault } from './column-defaults.ts';
import {
  type ColumnType,
  enumColumnType,
  isPrismaScalar,
  scalarColumnType,
  serialColumnType,
  unsupportedColumnType,
} from './column-types.ts';
import type { ResolvedColumn, ResolvedEnum } from './resolved-schema.ts';
import { literal, quoteIdentifier, type SchemaCode } from '../drizzle/schema-code.ts';
import { readArguments, readName, type ReportProblem } from './schema-diagnostics.ts';
import type { PrismaAttribute, PrismaField, PrismaValue } from './schema-parser.ts';

/** What a column needs to know about the rest of the schema. */
export interface ColumnContext {
  readonly code: SchemaCode;
  /** Name of the datasource, which starts the name of each native type attribute. */
  readonly datasource: string;
  readonly enums: ReadonlyMap<string, ResolvedEnum>;
}

/** Attributes that other resolvers read, and `@ignore`, which only hides the field in Prisma Client. */
const HANDLED_ELSEWHERE = new Set(['id', 'unique', 'map', 'ignore']);

function nativeType(
  attribute: PrismaAttribute | undefined,
  report: ReportProblem,
): { readonly name: string; readonly args: readonly number[] } | undefined {
  if (!attribute) return undefined;
  const args = attribute.args.map(({ value }) =>
    value.kind === 'number' ? Number(value.text) : Number.NaN
  );
  if (!args.every((value) => Number.isInteger(value) && value >= 0)) {
    report(`The arguments of @${attribute.name} are not supported.`, attribute.line);
    return undefined;
  }
  return { name: attribute.name.slice(attribute.name.indexOf('.') + 1), args };
}

function resolveType(
  field: PrismaField,
  native: PrismaAttribute | undefined,
  context: ColumnContext,
  report: ReportProblem,
): { readonly type: ColumnType; readonly castType: string } | undefined {
  if (field.unsupported !== undefined) {
    const type = unsupportedColumnType(field.unsupported);
    return { type, castType: field.unsupported };
  }
  const entry = context.enums.get(field.type);
  if (entry) {
    const castType = quoteIdentifier(entry.name);
    const type = enumColumnType(
      normalizePgTypeName(castType),
      entry.symbol,
      `${entry.model}Schema`,
    );
    return { type, castType };
  }
  const type = scalarColumnType(field.type, nativeType(native, report));
  if (type === undefined) {
    report(`The type @${native?.name} is not supported for ${field.type}.`, native?.line);
    return undefined;
  }
  return { type, castType: type.sqlType };
}

/** Whether a field becomes a column. Fields with a model type are relations. */
export function isColumnField(
  field: PrismaField,
  enums: ReadonlyMap<string, ResolvedEnum>,
): boolean {
  return field.unsupported !== undefined || isPrismaScalar(field.type) || enums.has(field.type);
}

/**
 * Work out the column of a field.
 *
 * @param isKey Whether the field is part of the primary key, which is never null.
 * @returns The column, or `undefined` after at least one report.
 */
export function resolveColumn(
  field: PrismaField,
  isKey: boolean,
  context: ColumnContext,
  report: ReportProblem,
): ResolvedColumn | undefined {
  const prefix = `${context.datasource}.`;
  let native: PrismaAttribute | undefined;
  let defaultValue: PrismaValue | undefined;
  let updatedAt = false;
  for (const attribute of field.attributes) {
    if (attribute.name.startsWith(prefix)) native = attribute;
    else if (attribute.name === 'default') {
      defaultValue = readArguments(attribute, ['value'], report).get('value');
      if (!defaultValue) report('@default needs a value.', attribute.line);
    } else if (attribute.name === 'updatedAt' && attribute.args.length === 0) updatedAt = true;
    else if (!HANDLED_ELSEWHERE.has(attribute.name)) {
      report(`The attribute @${attribute.name} is not supported.`, attribute.line);
    }
  }

  const resolved = resolveType(field, native, context, report);
  if (!resolved) return undefined;
  const list = field.arity === 'list';
  const { type: base } = resolved;
  let type = base;
  let suffix = '';
  if (defaultValue?.kind === 'call' && defaultValue.text === 'autoincrement') {
    const serial = field.arity === 'required' ? serialColumnType(type) : undefined;
    if (!serial) {
      report('`autoincrement()` needs a required Int or BigInt field.');
      return undefined;
    }
    type = serial;
  } else if (defaultValue) {
    const written = columnDefault(
      defaultValue,
      {
        scalar: field.unsupported === undefined
          ? context.enums.has(field.type) ? 'enum' : field.type
          : 'Unsupported',
        type,
        castType: resolved.castType,
        list,
        labels: context.enums.get(field.type)?.labels,
      },
      context.code,
      report,
    );
    if (written === undefined) return undefined;
    suffix = written;
  }
  if (updatedAt) {
    if (field.type !== 'DateTime' || list) {
      report('@updatedAt needs a DateTime field.');
      return undefined;
    }
    suffix += type.value === 'date'
      ? '.$onUpdate(() => new Date())'
      : `.$onUpdate(() => ${context.code.sql('CURRENT_TIMESTAMP')})`;
  }

  // Prisma creates list columns without NOT NULL, unless they are part of the primary key.
  const notNull = isKey || field.arity === 'required';
  const name = readName(field.attributes, 'map', report) ?? field.name;
  const zod = list ? `z.array(${type.zod})` : type.zod;
  return {
    property: field.name,
    name,
    sqlType: normalizePgTypeName(type.sqlType) + (list ? '[]' : ''),
    build: (column, code) => type.build(literal(column), code) + (list ? '.array()' : ''),
    buildReference: (column, code) => base.build(literal(column), code),
    notNull,
    suffix,
    zod: notNull ? zod : `${zod}.nullable()`,
  };
}
