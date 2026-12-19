import { type LooseRow, type Position, readColumn } from '../domain/rows.ts';

/** What the horizontal axis counts. */
export type AxisKind = 'time' | 'number' | 'name';

/** The rows of a chart in the order of the axis, with one row for each position. */
export interface ChartRows {
  readonly kind: AxisKind;
  readonly rows: readonly LooseRow[];
  /** A moment, a number, or the place of a name in the list. */
  readonly values: readonly number[];
  /** Stays the same for a position when the data or the view changes. */
  readonly keys: readonly string[];
}

/** A moment or a number as a plain number. Names have none. */
export function toNumber(position: unknown): number {
  if (position instanceof Date) return position.getTime();
  return typeof position === 'number' ? position : NaN;
}

/** The first position decides what an axis counts. */
export function axisKind(data: readonly LooseRow[], column: string): AxisKind {
  const first = data.map((row) => readColumn(row, column)).find((value) => value != null);
  return first instanceof Date ? 'time' : typeof first === 'string' ? 'name' : 'number';
}

/** The place of a position: a name, or a finite number. Other values have none. */
export function placeOn(kind: AxisKind, position: unknown): number | string | undefined {
  if (kind === 'name') return typeof position === 'string' ? position : undefined;
  const place = toNumber(position);
  return Number.isFinite(place) ? place : undefined;
}

/** Put the rows into the order of the axis. The data of the app is not changed. */
export function readRows(data: readonly LooseRow[], column: string): ChartRows {
  const kind = axisKind(data, column);
  const found = new Map<number | string, LooseRow>();
  for (const row of data) {
    const place = placeOn(kind, readColumn(row, column));
    // Of two rows with the same place, the later one applies.
    if (place !== undefined) found.set(place, row);
  }
  const entries = [...found];
  if (kind !== 'name') entries.sort(([a], [b]) => Number(a) - Number(b));
  return {
    kind,
    rows: entries.map(([, row]) => row),
    values: entries.map(([place], index) => typeof place === 'number' ? place : index),
    keys: entries.map(([place]) => String(place)),
  };
}

/** The later half of the rows, as a part of the axis. */
export function laterHalf(
  data: readonly LooseRow[],
  column: string,
): readonly [Position, Position] | undefined {
  const { rows } = readRows(data, column);
  const at = (row: number) => readColumn(rows[row], column) as Position;
  return rows.length ? [at(Math.floor(rows.length / 2)), at(rows.length - 1)] : undefined;
}
