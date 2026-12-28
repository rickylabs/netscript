import {
  asc,
  type Column,
  desc,
  getColumnTable,
  getTableName,
  getTableSchema,
  is,
  type SQL,
  sql,
} from 'drizzle-orm';
import { getTableConfig, PgColumn, PgTable, PgTimestamp } from 'drizzle-orm/pg-core';
import { z } from 'zod';

/** Non-null columns of one relation, ending in a key that makes the order total. */
export interface CursorOptions {
  /** Order from the leading sort column through the unique tie breaker. */
  readonly columns: readonly InstanceType<(typeof import('drizzle-orm'))['Column']>[];
  /** Shared sort and seek direction for all columns. */
  readonly direction: 'asc' | 'desc';
  /** Page size from 1 to 1000. */
  readonly limit: number;
  /** Result of next() for the last returned row. */
  readonly cursor?: string;
}

/** Fragments for a Drizzle select. Combine where with the caller's access predicates. */
export interface CursorPage {
  /** Exclusive lower or upper bound, absent on the first request. */
  readonly where: InstanceType<(typeof import('drizzle-orm'))['SQL']> | undefined;
  /** Expressions for orderBy, in cursor order. */
  readonly orderBy: readonly InstanceType<(typeof import('drizzle-orm'))['SQL']>[];
  /** Validated page size. */
  readonly limit: number;
  /** Encode the last row's ordered column values, using native driver types. */
  next(values: readonly unknown[]): string;
}

const maxCursor = 4096;
const maxLimit = 1000;
const maxColumns = 8;
const version = 1;
const uuid = z.guid();
const instant = z.iso.datetime({ precision: 3 });
const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function invalid(): never {
  throw new TypeError('Invalid page cursor or sort key.');
}

function encode(value: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  if (bytes.length > maxCursor) invalid();
  const token = btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  return token.length <= maxCursor ? token : invalid();
}

function read(token: string): unknown[] {
  if (typeof token !== 'string' || token.length > maxCursor || !/^[A-Za-z0-9_-]+$/.test(token)) {
    invalid();
  }
  try {
    const binary = atob(token.replaceAll('-', '+').replaceAll('_', '/'));
    const payload: unknown = JSON.parse(
      text.decode(Uint8Array.from(binary, (ch) => ch.charCodeAt(0))),
    );
    if (Array.isArray(payload) && Array.isArray(payload[2])) return payload[2];
  } catch {
    invalid();
  }
  return invalid();
}

const int16 = z.int().min(-32768).max(32767);
const int32 = z.int32();
const int53 = z.int();

function dateValue(input: unknown, decoding: boolean): Date {
  const date = decoding ? new Date(instant.parse(input)) : input;
  if (!(date instanceof Date)) invalid();
  const snapshot = new Date(Date.prototype.getTime.call(date));
  instant.parse(snapshot.toISOString());
  return snapshot;
}

function keyParser(column: Column) {
  switch (column.columnType) {
    case 'PgTimestamp':
      return dateValue;
    case 'PgUUID':
      return (input: unknown) => uuid.parse(input);
    case 'PgText':
    case 'PgVarchar':
      return (input: unknown) => {
        if (
          typeof input !== 'string' || input.length > maxCursor || input.includes('\0') ||
          text.decode(new TextEncoder().encode(input)) !== input ||
          (column.enumValues && !column.enumValues.includes(input))
        ) invalid();
        return input;
      };
    case 'PgSmallInt':
    case 'PgSmallSerial':
      return (input: unknown) => int16.parse(input);
    case 'PgSerial':
    case 'PgInteger':
      return (input: unknown) => int32.parse(input);
    case 'PgBigInt53':
    case 'PgBigSerial53':
      return (input: unknown) => int53.parse(input);
    default:
      return invalid();
  }
}

// PostgreSQL can store microseconds that a JavaScript Date cannot carry to the next page.
function truncates(column: Column): boolean {
  return is(column, PgTimestamp) && (column.precision ?? 6) > 3;
}

function validate(columns: readonly Column[]) {
  const table = getColumnTable(columns[0]);
  if (!is(table, PgTable)) invalid();
  const names = new Set<string>();
  const config = getTableConfig(table);
  for (const column of columns) {
    if (
      !is(column, PgColumn) || !config.columns.includes(column) || !column.notNull ||
      names.has(column.name)
    ) invalid();
    names.add(column.name);
  }
  const last = columns[columns.length - 1];
  if ((last.primary || last.isUnique) && !truncates(last)) return;
  // Table-level constraints use extra configuration columns. Match physical names.
  const exact = new Set(columns.filter((c) => !truncates(c)).map((c) => c.name));
  const keys = [...config.primaryKeys, ...config.uniqueConstraints];
  if (
    !keys.some((key) =>
      key.columns.some((c) => c.name === last.name) && key.columns.every((c) => exact.has(c.name))
    )
  ) invalid();
}

/**
 * Build a PostgreSQL seek without interpolating values into SQL. Include every column
 * of a composite key. Date-backed timestamps use millisecond order. Callers still
 * apply their own access predicates on every page.
 *
 * @param options Non-null key columns, direction, limit and optional prior cursor.
 * @returns Exclusive predicate, order, limit and encoder for the next page.
 * @example
 * ```ts
 * import { integer, pgTable } from 'drizzle-orm/pg-core';
 * import { cursorPage } from '@netscript/database-drizzle/dto';
 * const events = pgTable('events', { id: integer().primaryKey() });
 * const page = cursorPage({ columns: [events.id], direction: 'asc', limit: 10 });
 * const token = page.next([10]);
 * ```
 */
export function cursorPage(options: CursorOptions): CursorPage {
  const { direction, limit, cursor, columns: input } = options;
  if (
    !Array.isArray(input) || !input.length || input.length > maxColumns ||
    !Number.isSafeInteger(limit) || limit < 1 || limit > maxLimit ||
    (direction !== 'asc' && direction !== 'desc')
  ) invalid();
  const columns: Column[] = Array.from(input);
  validate(columns);
  const parsers = columns.map(keyParser);
  const table = getColumnTable(columns[0]);
  const identity = [
    getTableSchema(table) ?? null,
    getTableName(table),
    direction,
    columns.map((c) => [c.name, c.columnType, c.getSQLType()]),
  ];
  const expressions = columns.map((c) => truncates(c) ? sql`date_trunc('milliseconds', ${c})` : c);
  const orderBy = expressions.map((c) => direction === 'asc' ? asc(c) : desc(c));
  function normalize(values: readonly unknown[], decoding: boolean) {
    if (!Array.isArray(values) || values.length !== columns.length) invalid();
    try {
      return parsers.map((parse, i) => parse(values[i], decoding));
    } catch {
      return invalid();
    }
  }
  function next(values: readonly unknown[]) {
    return encode([version, identity, normalize(values, false)]);
  }
  let where: SQL | undefined;
  if (cursor !== undefined) {
    const values = normalize(read(cursor), true);
    // Re-encoding binds version, order, arity and canonical encoding in one comparison.
    if (encode([version, identity, values]) !== cursor) invalid();
    const params = columns.map((column, i) => sql.param(values[i], column));
    const operator = direction === 'asc' ? sql`>` : sql`<`;
    where = sql`(${sql.join(expressions, sql`, `)}) ${operator} (${sql.join(params, sql`, `)})`;
  }
  return { where, orderBy, limit, next };
}
