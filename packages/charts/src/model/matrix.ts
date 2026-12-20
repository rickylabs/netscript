import { between, rangeOf, readBy } from './figure-rows.ts';
import { readNumber } from '../domain/rows.ts';

/** A column, or a function that reads the row. The types of the components have checked it. */
type Reader<Row> = string | ((row: Row) => unknown);

/** One value for each pair of a row and a column. */
export interface Matrix {
  readonly rows: readonly string[];
  readonly columns: readonly {
    readonly key: string;
    readonly name: string;
    /** The second place of a name, for an hour that a clock change repeats. */
    readonly again: boolean;
  }[];
  readonly raw: readonly (readonly unknown[])[];
  readonly values: readonly (readonly (number | null)[])[];
  /** How many rows of the data have no place, because a later one has it. */
  readonly replaced: number;
  readonly highest: number;
  /** The only place with the highest value. */
  readonly peak?: readonly [row: number, column: number];
}

/** The steps from the lightest color to the strongest one. */
const TINTS = 7;

/**
 * Put the values into rows and columns, in the order in which the data names them.
 *
 * @param repeats A name that occurs twice in one row has two columns next to each other.
 */
export function readMatrix<Row>(
  data: readonly Row[],
  { row, column, value }: {
    readonly row: Reader<Row>;
    readonly column: Reader<Row>;
    readonly value: Reader<Row>;
  },
  repeats: boolean,
): Matrix {
  const rows = new Map<string, Map<string, unknown>>();
  const names = new Map<string, boolean>();
  let replaced = 0;
  for (const item of data) {
    const [name, head] = [row, column].map((by) => String(readBy(item, by) ?? ''));
    const cells = rows.get(name) ?? new Map<string, unknown>();
    rows.set(name, cells);
    const again = repeats && cells.has(`0 ${head}`);
    const key = `${again ? 1 : 0} ${head}`;
    if (cells.has(key)) replaced++;
    cells.set(key, readBy(item, value));
    names.set(head, names.get(head) || again);
  }
  const columns = [...names].flatMap(([name, twice]) =>
    [false, true].slice(0, twice ? 2 : 1)
      .map((again) => ({ key: `${again ? 1 : 0} ${name}`, name, again }))
  );
  const raw = [...rows.values()].map((cells) => columns.map(({ key }) => cells.get(key)));
  const values = raw.map((cells) => cells.map(readNumber));
  const all = values.flat();
  const [, highest] = rangeOf(all);
  const first = all.indexOf(highest);
  return {
    rows: [...rows.keys()],
    columns,
    raw,
    values,
    replaced,
    highest,
    peak: highest > 0 && first >= 0 && all.lastIndexOf(highest) === first
      ? [Math.floor(first / columns.length), first % columns.length]
      : undefined,
  };
}

/** The step of a color, from 1 for the start of the scale to 7 for its end. */
export function tintOf(value: number, low: number, high: number): number {
  return 1 + Math.min(TINTS - 1, Math.floor(between(value, low, high) * TINTS));
}
