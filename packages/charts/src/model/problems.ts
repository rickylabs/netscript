import { readAmount, readColumn, readNumber } from '../domain/rows.ts';
import type { ModelOptions } from './chart-model.ts';
import { axisKind, placeOn, readRows } from './rows.ts';
import { layersOf, type ModelMark, propsOf } from './series.ts';

/** Something in the data that a chart cannot draw as it is. */
export interface Problem {
  readonly kind: 'position' | 'repeat' | 'value' | 'scale' | 'many' | 'dots';
  readonly column: string;
  /** How many rows have the problem. */
  readonly count: number;
}

/** From this number on, a bar has less than 2 px on a phone, and a line is easier to read. */
const MANY = 150;

/** What the chart does with a problem, and what a developer can do about it. */
export function problemText({ kind, column, count }: Problem): string {
  if (kind === 'scale') {
    return 'A stack cannot have a logarithmic scale, because its parts add up. The chart uses a ' +
      "linear one. Leave out scale='log', or draw lines in place of the stack.";
  }
  if (kind === 'many') {
    return `The chart shows ${count} rows as bars. From ${MANY} rows on, a line is easier to read. ` +
      'Draw a line or an area, add the rows up to weeks or months, or show fewer rows with view.';
  }
  if (kind === 'dots') {
    return `Values below zero in "${column}": ${count}. Dots only show amounts, so the chart draws ` +
      'bars. Leave out units for this series.';
  }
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

/**
 * Look for everything that a chart cannot draw as it is, or only so that nobody can read it.
 *
 * @param shown How many rows the chart shows.
 */
export function findProblems(
  { data, x, scale }: Pick<ModelOptions, 'data' | 'x' | 'scale'>,
  marks: readonly ModelMark[],
  shown: number,
): Problem[] {
  const kind = axisKind(data, x);
  const places = data.map((row) => placeOn(kind, readColumn(row, x)))
    .filter((place) => place !== undefined);
  const { rows } = readRows(data, x);
  const unreadable = (column: string) =>
    rows.map((row) => readColumn(row, column))
      .filter((value) => value != null && readNumber(value) === null).length;
  const layers = layersOf(marks);
  const columns = new Set([
    ...layers.flatMap(({ props: { y, before } }) => [y, before?.y]),
    ...propsOf(marks, 'strip').map(({ y }) => y),
    ...propsOf(marks, 'groups').map(({ total }) => total),
  ]);
  const stacks = layers.filter(({ stack }) => stack).length;
  const many = shown >= MANY && layers.some((layer) => layer.kind === 'bar');
  const problems: Problem[] = [
    { kind: 'many', column: x, count: many ? shown : 0 },
    { kind: 'scale', column: x, count: scale === 'log' ? stacks : 0 },
    { kind: 'position', column: x, count: data.length - places.length },
    { kind: 'repeat', column: x, count: places.length - rows.length },
    ...layers.filter(({ props }) => props.units).map(({ props: { y } }): Problem => ({
      kind: 'dots',
      column: y,
      count: rows.filter((row) => Number(readAmount(row, y)) < 0).length,
    })),
    ...[...columns].filter((column) => column !== undefined)
      .map((column): Problem => ({ kind: 'value', column, count: unreadable(column) })),
  ];
  return problems.filter(({ count }) => count);
}
