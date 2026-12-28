/**
 * A position on the horizontal axis: a moment, a number or a name.
 *
 * @example
 * ```ts
 * import type { Position } from '@netscript/charts';
 *
 * const start: Position = new Date('2026-05-12');
 * ```
 */
export type Position = Date | number | string;

/**
 * A number, or a decimal number as text. Text keeps its exact digits in the readout and the table.
 *
 * @example
 * ```ts
 * import type { Amount } from '@netscript/charts';
 *
 * const price: Amount = '1049.90';
 * ```
 */
export type Amount = number | `${number}`;

/**
 * The columns of a row that hold numbers. A missing value is `null`.
 *
 * @example
 * ```ts
 * import type { NumberColumn } from '@netscript/charts';
 *
 * interface Day {
 *   day: Date;
 *   invitations: number;
 *   team: string;
 * }
 * const column: NumberColumn<Day> = 'invitations';
 * ```
 */
export type NumberColumn<Row> =
  & {
    // A column that is always empty has no numbers.
    [Key in keyof Row]-?: [NonNullable<Row[Key]>] extends [never] ? never
      : NonNullable<Row[Key]> extends Amount ? Key
      : never;
  }[keyof Row]
  & string;

/**
 * The columns of a row that can stand on the horizontal axis.
 *
 * @example
 * ```ts
 * import type { PositionColumn } from '@netscript/charts';
 *
 * interface Day {
 *   day: Date;
 *   invitations: number;
 * }
 * const column: PositionColumn<Day> = 'day';
 * ```
 */
export type PositionColumn<Row> =
  & { [Key in keyof Row]-?: Row[Key] extends Position ? Key : never }[keyof Row]
  & string;

/**
 * The columns of a row that hold a name.
 *
 * @example
 * ```ts
 * import type { NameColumn } from '@netscript/charts';
 *
 * interface Source {
 *   source: string;
 *   members: number;
 * }
 * const column: NameColumn<Source> = 'source';
 * ```
 */
export type NameColumn<Row> =
  & { [Key in keyof Row]-?: Row[Key] extends string ? Key : never }[keyof Row]
  & string;

/**
 * Where a chart without a time axis finds the name of a row: a column, or a function.
 *
 * @example
 * ```ts
 * import type { RowName } from '@netscript/charts';
 *
 * const name: RowName<{ first: string; last: string }> = (row) => `${row.first} ${row.last}`;
 * ```
 */
export type RowName<Row> = NameColumn<Row> | ((row: Row) => string);

/**
 * Where a chart without a time axis finds the value of a row: a column, or a function.
 *
 * @example
 * ```ts
 * import type { RowAmount } from '@netscript/charts';
 *
 * const value: RowAmount<{ paid: number; refunded: number }> = (row) => row.paid - row.refunded;
 * ```
 */
export type RowAmount<Row> = NumberColumn<Row> | ((row: Row) => Amount | null | undefined);

/**
 * The columns of a row that hold a day.
 *
 * @example
 * ```ts
 * import type { DayColumn } from '@netscript/charts';
 *
 * interface Visit {
 *   at: Date;
 *   members: number;
 * }
 * const column: DayColumn<Visit> = 'at';
 * ```
 */
export type DayColumn<Row> =
  & { [Key in keyof Row]-?: Row[Key] extends Date ? Key : never }[keyof Row]
  & string;

/**
 * Where `Days` and `Spans` find a day of a row: a column, or a function.
 *
 * @example
 * ```ts
 * import type { RowDay } from '@netscript/charts';
 *
 * const day: RowDay<{ date: string }> = (row) => new Date(row.date);
 * ```
 */
export type RowDay<Row> = DayColumn<Row> | ((row: Row) => Date);

/**
 * A row inside the package. The types of the components have checked the columns before, so here
 * every name is a column. A value can still be anything, because rows often come from a network.
 */
export type LooseRow = Readonly<Record<string, number>>;

/** Read a column without trust in its type. */
export function readColumn(row: LooseRow, column: string): unknown {
  return row[column];
}

/** Read a number, or a decimal number as text. Everything else is a gap. */
export function readNumber(value: unknown): number | null {
  if (typeof value !== 'number' && (typeof value !== 'string' || value.trim() === '')) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/** The number in a column, or null for a gap. */
export function readAmount(row: LooseRow, column: string): number | null {
  return readNumber(readColumn(row, column));
}
