/**
 * @module kernel/adapters/database/adoption/prisma/column-defaults
 *
 * Writes the default of a column. A default that Prisma keeps in the database is written with the SQL
 * text that Prisma Migrate uses, so both databases report the same expression.
 */

import type { ColumnType } from './column-types.ts';
import { literal, type SchemaCode, sqlLiteral } from '../drizzle/schema-code.ts';
import type { ReportProblem } from './schema-diagnostics.ts';
import type { PrismaValue } from './schema-parser.ts';

/** Column for which a default is written. */
export interface DefaultTarget {
  /** Prisma scalar, `enum`, or `Unsupported`. */
  readonly scalar: string;
  readonly type: ColumnType;
  /** SQL name of the type, as in a cast. */
  readonly castType: string;
  readonly list: boolean;
  /** Database label of each enum value. */
  readonly labels?: ReadonlyMap<string, string>;
}

const NUMBERS = new Set(['Int', 'BigInt', 'Float', 'Decimal']);
const DATE_TIME = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/;

/** Write a date as Prisma Migrate does, such as `2020-01-02 03:04:05.100 +00:00`. */
function dateText(text: string): string | undefined {
  const match = DATE_TIME.exec(text);
  if (!match || Number.isNaN(Date.parse(text))) return undefined;
  const [, day, time, fraction = '', zone] = match;
  const digits = fraction.replace(/0+$/, '');
  const width = Math.ceil(digits.length / 3) * 3;
  return `${day} ${time}${width === 0 ? '' : `.${digits.padEnd(width, '0')}`} ${
    zone === 'Z' ? '+00:00' : zone
  }`;
}

function hexText(base64: string): string | undefined {
  try {
    const hex = Array.from(
      atob(base64),
      (char) => char.charCodeAt(0).toString(16).padStart(2, '0'),
    );
    return `\\x${hex.join('')}`;
  } catch {
    return undefined;
  }
}

function jsonText(text: string): string | undefined {
  try {
    JSON.parse(text);
    return text;
  } catch {
    return undefined;
  }
}

/** Write one constant as SQL. Returns `undefined` when the value does not fit the scalar. */
function sqlConstant(value: PrismaValue, target: DefaultTarget): string | undefined {
  const quote = (text: string | undefined): string | undefined =>
    text === undefined ? undefined : sqlLiteral(text);
  if (value.kind === 'number') return NUMBERS.has(target.scalar) ? value.text : undefined;
  if (value.kind === 'name') {
    if (target.scalar === 'enum') return quote(target.labels?.get(value.text));
    return target.scalar === 'Boolean' && /^(?:true|false)$/.test(value.text)
      ? value.text
      : undefined;
  }
  if (value.kind !== 'string') return undefined;
  switch (target.scalar) {
    case 'String':
      return quote(value.text);
    case 'DateTime':
      return quote(dateText(value.text));
    case 'Bytes':
      return quote(hexText(value.text));
    case 'Json':
      return quote(jsonText(value.text));
    default:
      return undefined;
  }
}

/** Constants that read better as a TypeScript value and have the same SQL. */
function typedConstant(value: PrismaValue, target: DefaultTarget): string | undefined {
  if (value.kind === 'number' && target.type.value === 'number') return value.text;
  if (value.kind === 'number' && target.scalar === 'BigInt') return `${value.text}n`;
  if (value.kind === 'name' && target.scalar === 'Boolean') return value.text;
  // Drizzle Kit doubles a backslash in a text default, and leaves an SQL literal as it is.
  if (value.kind === 'string' && target.scalar === 'String' && !value.text.includes('\\')) {
    return literal(value.text);
  }
  if (value.kind === 'name' && target.scalar === 'enum') {
    const label = target.labels?.get(value.text);
    return label === undefined ? undefined : literal(label);
  }
  return undefined;
}

/** Put an expression that ends in a cast in brackets, because Drizzle Kit removes an open cast. */
function keepCast(expression: string): string {
  return /::[^']+$/.test(expression) ? `(${expression})` : expression;
}

function functionDefault(
  value: Extract<PrismaValue, { kind: 'call' }>,
  target: DefaultTarget,
  code: SchemaCode,
): string | undefined {
  const [argument, ...rest] = value.args;
  if (rest.length > 0 || argument?.name !== undefined) return undefined;
  const setting = argument?.value;
  const text = target.scalar === 'String';
  switch (value.text) {
    case 'now':
      return target.scalar === 'DateTime' && !setting
        ? `.default(${code.sql('CURRENT_TIMESTAMP')})`
        : undefined;
    case 'dbgenerated':
      return setting?.kind === 'string' && setting.text.trim() !== ''
        ? `.default(${code.sql(keepCast(setting.text.trim()))})`
        : undefined;
    case 'uuid':
      if (!text) return undefined;
      if (setting?.kind === 'number' && setting.text === '7') {
        return `.$defaultFn(${code.runtimeDefault('uuid7')})`;
      }
      return !setting || (setting.kind === 'number' && setting.text === '4')
        ? '.$defaultFn(() => crypto.randomUUID())'
        : undefined;
    case 'cuid':
      if (!text) return undefined;
      if (setting?.kind === 'number' && setting.text === '2') {
        return `.$defaultFn(${code.runtimeDefault('cuid2')})`;
      }
      return !setting || (setting.kind === 'number' && setting.text === '1')
        ? `.$defaultFn(${code.runtimeDefault('cuid')})`
        : undefined;
    case 'ulid':
      return text && !setting ? `.$defaultFn(${code.runtimeDefault('ulid')})` : undefined;
    case 'nanoid':
      if (!text || (setting && setting.kind !== 'number')) return undefined;
      return setting
        ? `.$defaultFn(() => ${code.runtimeDefault('nanoid')}(${setting.text}))`
        : `.$defaultFn(() => ${code.runtimeDefault('nanoid')}())`;
    default:
      return undefined;
  }
}

/**
 * Write the default of a column, without `autoincrement()`, which changes the column type.
 *
 * @returns Code to append to the column, or `undefined` after a report.
 */
export function columnDefault(
  value: PrismaValue,
  target: DefaultTarget,
  code: SchemaCode,
  report: ReportProblem,
): string | undefined {
  let written: string | undefined;
  if (value.kind === 'call') {
    written = functionDefault(value, target, code);
    if (written === undefined) {
      report(
        value.text === 'dbgenerated'
          ? '`dbgenerated()` hides the default. Write its SQL as text, such as `dbgenerated("now()")`.'
          : `The default "${value.text}()" is not supported for this type.`,
      );
    }
    return written;
  }
  if (value.kind === 'list' && target.list) {
    const items = value.items.map((item) => sqlConstant(item, target));
    if (items.every((item) => item !== undefined)) {
      written = code.sql(`ARRAY[${items.join(', ')}]::${target.castType}[]`);
    }
  } else if (!target.list) {
    const constant = sqlConstant(value, target);
    if (constant !== undefined) written = typedConstant(value, target) ?? code.sql(constant);
  }
  if (written === undefined) {
    report('The default does not fit the type of the field.');
    return undefined;
  }
  return `.default(${written})`;
}
