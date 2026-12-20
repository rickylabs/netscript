import { readNumber } from '../domain/rows.ts';

/** A column, or a function that reads the row. The types of the components have checked it. */
type Reader<Row> = string | ((row: Row) => unknown);

/** The rows of a chart without a time axis. They keep the order of the data. */
export interface FigureRows {
  /** The name of each row. Two rows can have the same one. */
  readonly names: readonly string[];
  /** A name that differs for each row and stays the same when the data changes. */
  readonly keys: readonly string[];
  /** The values as the app has them, so a decimal number as text keeps its digits. */
  readonly raw: readonly unknown[];
  /** The values as numbers, with `null` for a gap. */
  readonly values: readonly (number | null)[];
}

/** Read one value of a row. */
export function readBy<Row>(row: Row, by: Reader<Row>): unknown {
  return typeof by === 'function' ? by(row) : (row as Readonly<Record<string, unknown>>)[by];
}

/** Read one value of every row. */
export function readValues<Row>(
  data: readonly Row[],
  by: Reader<Row>,
): Pick<FigureRows, 'raw' | 'values'> {
  const raw = data.map((row) => readBy(row, by));
  return { raw, values: raw.map(readNumber) };
}

/** Read the rows of a chart. The same name twice stays two rows. */
export function readFigureRows<Row>(
  data: readonly Row[],
  name: Reader<Row>,
  value: Reader<Row>,
): FigureRows {
  const seen = new Map<string, number>();
  const names = data.map((row) => String(readBy(row, name) ?? ''));
  const keys = names.map((own) => {
    const before = seen.get(own) ?? 0;
    seen.set(own, before + 1);
    return `${before} ${own}`;
  });
  return { names, keys, ...readValues(data, value) };
}

/** A value inside the range from 0 to 1. */
export function within(value: number): number {
  return Math.min(Math.max(value, 0), 1);
}

/** The sum of the values. A gap adds nothing. */
export function sumOf(values: readonly (number | null)[]): number {
  return values.reduce((sum: number, value) => sum + (value ?? 0), 0);
}

/** Each part of the sum of all parts. A negative value or a gap has no area. */
export function sharesOf(values: readonly (number | null)[]): number[] {
  const areas = values.map((value) => Math.max(value ?? 0, 0));
  const sum = sumOf(areas);
  return areas.map((area) => sum ? area / sum : 0);
}
