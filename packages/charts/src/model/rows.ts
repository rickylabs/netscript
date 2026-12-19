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

function axisKind(data: readonly LooseRow[], column: string): AxisKind {
  const first = data.map((row) => readColumn(row, column)).find((value) => value != null);
  return first instanceof Date ? 'time' : typeof first === 'string' ? 'name' : 'number';
}

/**
 * Put the rows into the order of the axis. The data of the app is not changed.
 *
 * @param problems Receives a text for each kind of row that the chart cannot draw as it is.
 */
export function readRows(
  data: readonly LooseRow[],
  column: string,
  problems: string[] = [],
): ChartRows {
  const kind = axisKind(data, column);
  const found = new Map<number | string, LooseRow>();
  let ordered = true;
  let last = -Infinity;
  let without = 0;
  for (const row of data) {
    const value = readColumn(row, column);
    const place = kind === 'name' ? value : toNumber(value);
    if (typeof place === 'string') found.set(place, row);
    else if (typeof place === 'number' && Number.isFinite(place)) {
      ordered &&= place >= last;
      last = place;
      found.set(place, row);
    } else without++;
  }
  const repeated = data.length - without - found.size;
  if (without) {
    problems.push(
      `Rows without a position in "${column}": ${without}. The chart leaves them out. ` +
        'Give each row a value in this column.',
    );
  }
  if (repeated) {
    problems.push(
      `Positions that repeat in "${column}": ${repeated}. Only the last row of each one shows. ` +
        'Add these rows up before you pass them.',
    );
  }
  const entries = [...found];
  if (kind !== 'name' && !ordered) entries.sort(([a], [b]) => Number(a) - Number(b));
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
  const { kind, keys, values } = readRows(data, column);
  if (!keys.length) return undefined;
  const at = (index: number): Position =>
    kind === 'name' ? keys[index] : kind === 'time' ? new Date(values[index]) : values[index];
  return [at(Math.floor(keys.length / 2)), at(keys.length - 1)];
}
