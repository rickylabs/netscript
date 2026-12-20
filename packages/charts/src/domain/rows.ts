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
  & { [Key in keyof Row]-?: HoldsNumbers<Row[Key]> extends true ? Key : never }[keyof Row]
  & string;

/** A column that is always empty has no numbers. */
type HoldsNumbers<Value> = [NonNullable<Value>] extends [never] ? false
  : NonNullable<Value> extends Amount ? true
  : false;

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
