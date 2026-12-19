import { type LooseRow, readColumn, readNumber } from '../domain/rows.ts';
import { axisKind, placeOn, readRows } from './rows.ts';
import { layersOf, type ModelMark } from './series.ts';

/** Something in the data that a chart cannot draw as it is. */
export interface Problem {
  readonly kind: 'position' | 'repeat' | 'value';
  readonly column: string;
  /** How many rows have the problem. */
  readonly count: number;
}

/** What the chart does with a problem, and what a developer can do about it. */
export function problemText({ kind, column, count }: Problem): string {
  if (kind === 'position') {
    return `Rows without a position in "${column}": ${count}. The chart leaves them out. ` +
      'Give each row a value in this column.';
  }
  return kind === 'repeat'
    ? `Positions that repeat in "${column}": ${count}. Only the last row of each one shows. ` +
      'Add these rows up before you pass them.'
    : `Values that are not numbers in "${column}": ${count}. They show as gaps. ` +
      'Use null for a missing value.';
}

/** Look for everything that a chart cannot draw as it is. */
export function findProblems(
  data: readonly LooseRow[],
  x: string,
  marks: readonly ModelMark[],
): Problem[] {
  const kind = axisKind(data, x);
  const places = data.map((row) => placeOn(kind, readColumn(row, x)))
    .filter((place) => place !== undefined);
  const { rows } = readRows(data, x);
  const unreadable = (column: string) =>
    rows.map((row) => readColumn(row, column))
      .filter((value) => value != null && readNumber(value) === null).length;
  const problems: Problem[] = [
    { kind: 'position', column: x, count: data.length - places.length },
    { kind: 'repeat', column: x, count: places.length - rows.length },
    ...layersOf(marks).map(({ props: { y } }): Problem => (
      { kind: 'value', column: y, count: unreadable(y) }
    )),
  ];
  return problems.filter(({ count }) => count);
}
